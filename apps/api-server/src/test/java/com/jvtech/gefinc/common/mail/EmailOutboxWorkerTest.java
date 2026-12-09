package com.jvtech.gefinc.common.mail;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import com.jvtech.gefinc.auth.PasswordResetService;
import com.jvtech.gefinc.common.config.AppProperties;
import com.jvtech.gefinc.support.MutableClock;
import com.jvtech.gefinc.user.User;
import com.jvtech.gefinc.user.UserRepository;
import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import jakarta.mail.internet.AddressException;
import jakarta.mail.internet.InternetAddress;
import java.lang.reflect.Field;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.function.IntFunction;
import org.eclipse.angus.mail.smtp.SMTPAddressFailedException;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.mail.MailAuthenticationException;
import org.springframework.mail.MailException;
import org.springframework.mail.MailSendException;
import org.springframework.mail.SimpleMailMessage;
import org.springframework.mail.javamail.JavaMailSenderImpl;
import org.springframework.transaction.support.TransactionOperations;

class EmailOutboxWorkerTest {

  private static final Instant START = Instant.parse("2026-04-01T12:00:00Z");
  private static final String EMAIL = "ana@example.com";
  private static final String REMETENTE = "nao-responda@mail.example.com";

  private EmailOutboxRepository outbox;
  private UserRepository users;
  private PasswordResetService passwordResetService;
  private SimpleMeterRegistry registry;
  private MailMetrics metrics;
  private MutableClock clock;
  private RecordingListener listener;
  private User ana;

  @BeforeEach
  void init() throws Exception {
    outbox = mock(EmailOutboxRepository.class);
    users = mock(UserRepository.class);
    passwordResetService = mock(PasswordResetService.class);
    registry = new SimpleMeterRegistry();
    metrics = new MailMetrics(registry);
    clock = new MutableClock(START);
    listener = new RecordingListener();
    ana = mock(User.class);
    when(ana.getId()).thenReturn(10L);
    when(ana.getEmail()).thenReturn(EMAIL);
    when(users.findById(10L)).thenReturn(Optional.of(ana));
    when(passwordResetService.prepareResetMail(ana))
        .thenReturn(
            new OutgoingMail(
                MailKind.PASSWORD_RESET,
                EMAIL,
                "Luna Fin: redefinição de senha",
                "Corpo com link",
                10L));
  }

  private EmailOutboxWorker worker(ScriptedSender sender) {
    return worker(sender, REMETENTE, EmailOutboxProperties.defaults());
  }

  private EmailOutboxWorker worker(
      ScriptedSender sender, String from, EmailOutboxProperties properties) {
    MailService mailService =
        new MailService(
            sender,
            new AppProperties("America/Sao_Paulo", "http://localhost:4200", from, null, null, null),
            3,
            Duration.ofMillis(1),
            metrics,
            List.of(listener));
    return new EmailOutboxWorker(
        outbox,
        users,
        passwordResetService,
        mailService,
        metrics,
        properties,
        clock,
        TransactionOperations.withoutTransaction(),
        () -> 0.0);
  }

  private static EmailOutbox item(long id, long userId, int attempts, Instant expiresAt)
      throws Exception {
    EmailOutbox row =
        new EmailOutbox(MailKind.PASSWORD_RESET, userId, START, expiresAt, (short) attempts, START);
    Field idField = EmailOutbox.class.getDeclaredField("id");
    idField.setAccessible(true);
    idField.set(row, id);
    Field leaseField = EmailOutbox.class.getDeclaredField("lockedUntil");
    leaseField.setAccessible(true);
    leaseField.set(row, START.plusSeconds(60));
    return row;
  }

  private static MailSendException rejectedWith(int code) {
    try {
      SMTPAddressFailedException cause =
          new SMTPAddressFailedException(new InternetAddress(EMAIL), "RCPT TO", code, "rejeitado");
      return new MailSendException("falha", cause);
    } catch (AddressException e) {
      throw new IllegalStateException(e);
    }
  }

  private double counter(String name, String... tags) {
    var c = registry.find(name).tags(tags).counter();
    return c == null ? 0 : c.count();
  }

  @Test
  void sucessoApagaLinhaENotificaOuvinteUmaUnicaVez() throws Exception {
    EmailOutbox row = item(1L, 10L, 1, START.plus(Duration.ofMinutes(30)));
    when(outbox.claimBatch(eq(START), eq(START.plusSeconds(60)), eq(10))).thenReturn(List.of(row));
    ScriptedSender sender = new ScriptedSender(n -> null);

    int claimed = worker(sender).drainOnce();

    assertThat(claimed).isEqualTo(1);
    assertThat(sender.attempts).hasValue(1);
    verify(outbox).deleteByIdAndLease(1L, START.plusSeconds(60));
    verify(outbox, never()).reschedule(eq(1L), any(), any(), any());
    assertThat(listener.outcomes).containsExactly(MailOutcome.sent(1));
    assertThat(registry.find(MailMetrics.FAILED).counters()).isEmpty();
  }

  @Test
  void falhaTransitoriaReagendaComBackoffExponencialEContaRetried() throws Exception {
    EmailOutbox row1 = item(1L, 10L, 1, START.plus(Duration.ofMinutes(30)));
    EmailOutbox row2 = item(1L, 10L, 2, START.plus(Duration.ofMinutes(30)));
    EmailOutbox row3 = item(1L, 10L, 3, START.plus(Duration.ofMinutes(30)));
    when(outbox.claimBatch(any(), any(), anyInt()))
        .thenReturn(List.of(row1))
        .thenReturn(List.of(row2))
        .thenReturn(List.of(row3));
    ScriptedSender sender = new ScriptedSender(n -> new MailSendException("conexao recusada"));
    EmailOutboxWorker w = worker(sender);

    w.drainOnce();
    w.drainOnce();
    w.drainOnce();

    Instant expectedLease = START.plusSeconds(60);
    verify(outbox)
        .reschedule(
            1L, expectedLease, START.plusSeconds(30), MailFailureReason.TRANSIENT_EXHAUSTED.name());
    verify(outbox)
        .reschedule(
            1L, expectedLease, START.plusSeconds(60), MailFailureReason.TRANSIENT_EXHAUSTED.name());
    verify(outbox)
        .reschedule(
            1L,
            expectedLease,
            START.plusSeconds(120),
            MailFailureReason.TRANSIENT_EXHAUSTED.name());
    verify(outbox, never()).deleteByIdAndLease(eq(1L), any());
    assertThat(listener.outcomes).isEmpty();
    assertThat(counter(MailMetrics.OUTBOX_RETRIED, "reason", "transient_exhausted")).isEqualTo(3);
    assertThat(registry.find(MailMetrics.FAILED).counters()).isEmpty();
  }

  @Test
  void backoffRespeitaOTetoMaximo() {
    EmailOutboxProperties props =
        new EmailOutboxProperties(
            Duration.ofSeconds(5),
            10,
            10,
            Duration.ofSeconds(30),
            Duration.ofMinutes(2),
            Duration.ofSeconds(60),
            Duration.ofMinutes(30));
    EmailOutboxWorker w = worker(new ScriptedSender(n -> null), REMETENTE, props);

    assertThat(w.computeBackoff(1)).isEqualTo(Duration.ofSeconds(30));
    assertThat(w.computeBackoff(2)).isEqualTo(Duration.ofSeconds(60));
    assertThat(w.computeBackoff(3)).isEqualTo(Duration.ofSeconds(120));
    assertThat(w.computeBackoff(4)).isEqualTo(Duration.ofSeconds(120));
    assertThat(w.computeBackoff(50)).isEqualTo(Duration.ofSeconds(120));
  }

  @Test
  void esgotarTentativasApagaLinhaRegistraFailedEContaRetriesExhausted() throws Exception {
    EmailOutbox row = item(1L, 10L, 5, START.plus(Duration.ofMinutes(30)));
    when(outbox.claimBatch(any(), any(), anyInt())).thenReturn(List.of(row));
    ScriptedSender sender = new ScriptedSender(n -> new MailSendException("indisponivel"));

    worker(sender).drainOnce();

    verify(outbox).deleteByIdAndLease(1L, START.plusSeconds(60));
    verify(outbox, never()).reschedule(eq(1L), any(), any(), any());
    assertThat(counter(MailMetrics.FAILED, "reason", "retries_exhausted")).isEqualTo(1);
    assertThat(listener.outcomes)
        .containsExactly(MailOutcome.failed(MailFailureReason.TRANSIENT_EXHAUSTED, 5));
  }

  @Test
  void falhaDeAutenticacaoERejeicaoPermanenteNaoReagendam() throws Exception {
    EmailOutbox authRow = item(1L, 10L, 1, START.plus(Duration.ofMinutes(30)));
    EmailOutbox permRow = item(2L, 10L, 1, START.plus(Duration.ofMinutes(30)));
    when(outbox.claimBatch(any(), any(), anyInt())).thenReturn(List.of(authRow, permRow));
    ScriptedSender sender =
        new ScriptedSender(
            n -> n == 1 ? new MailAuthenticationException("chave invalida") : rejectedWith(550));

    worker(sender).drainOnce();

    verify(outbox).deleteByIdAndLease(1L, START.plusSeconds(60));
    verify(outbox).deleteByIdAndLease(2L, START.plusSeconds(60));
    verify(outbox, never()).reschedule(any(Long.class), any(), any(), any());
    assertThat(counter(MailMetrics.FAILED, "reason", "authentication")).isEqualTo(1);
    assertThat(counter(MailMetrics.FAILED, "reason", "permanent_rejection")).isEqualTo(1);
    assertThat(listener.outcomes)
        .containsExactly(
            MailOutcome.failed(MailFailureReason.AUTHENTICATION, 1),
            MailOutcome.failed(MailFailureReason.PERMANENT_REJECTION, 1));
  }

  @Test
  void itemExpiradoEhApagadoSemEnviarEContaExpired() throws Exception {
    EmailOutbox expired = item(1L, 10L, 1, START.minusSeconds(1));
    when(outbox.claimBatch(any(), any(), anyInt())).thenReturn(List.of(expired));
    ScriptedSender sender = new ScriptedSender(n -> null);

    worker(sender).drainOnce();

    verify(outbox).deleteByIdAndLease(1L, START.plusSeconds(60));
    verifyNoInteractions(passwordResetService);
    assertThat(sender.attempts).hasValue(0);
    assertThat(listener.outcomes).isEmpty();
    assertThat(counter(MailMetrics.OUTBOX_EXPIRED)).isEqualTo(1);
  }

  @Test
  void usuarioExcluidoApagaLinhaSemEnviarEContaExpired() throws Exception {
    EmailOutbox orphan = item(1L, 999L, 1, START.plus(Duration.ofMinutes(30)));
    when(outbox.claimBatch(any(), any(), anyInt())).thenReturn(List.of(orphan));
    when(users.findById(999L)).thenReturn(Optional.empty());
    ScriptedSender sender = new ScriptedSender(n -> null);

    worker(sender).drainOnce();

    verify(outbox).deleteByIdAndLease(1L, START.plusSeconds(60));
    assertThat(sender.attempts).hasValue(0);
    assertThat(listener.outcomes).isEmpty();
    assertThat(counter(MailMetrics.OUTBOX_EXPIRED)).isEqualTo(1);
  }

  @Test
  void excecaoInesperadaEmUmaLinhaNaoDerrubaORestanteDoLote() throws Exception {
    EmailOutbox broken = item(1L, 20L, 1, START.plus(Duration.ofMinutes(30)));
    EmailOutbox ok = item(2L, 10L, 1, START.plus(Duration.ofMinutes(30)));
    when(outbox.claimBatch(any(), any(), anyInt())).thenReturn(List.of(broken, ok));
    when(users.findById(20L)).thenThrow(new IllegalStateException("falha inesperada no banco"));
    ScriptedSender sender = new ScriptedSender(n -> null);

    int claimed = worker(sender).drainOnce();

    assertThat(claimed).isEqualTo(2);
    verify(outbox).deleteByIdAndLease(2L, START.plusSeconds(60));
    assertThat(listener.outcomes).containsExactly(MailOutcome.sent(1));
  }

  @Test
  void limpaItensExpiradosViaDeleteExpiredEIncrementaMetrica() {
    when(outbox.deleteExpired(START)).thenReturn(2);
    when(outbox.claimBatch(any(), any(), anyInt())).thenReturn(List.of());
    ScriptedSender sender = new ScriptedSender(n -> null);

    int claimed = worker(sender).drainOnce();

    assertThat(claimed).isZero();
    verify(outbox).deleteExpired(START);
    assertThat(counter(MailMetrics.OUTBOX_EXPIRED)).isEqualTo(2);
  }

  @Test
  void paradaGraciosaImpedeReivindicarNovasLinhas() {
    ScriptedSender sender = new ScriptedSender(n -> null);
    EmailOutboxWorker w = worker(sender);

    w.stop();

    assertThat(w.isRunning()).isFalse();
    assertThat(w.drainOnce()).isZero();
    verifyNoInteractions(outbox);
  }

  private static final class RecordingListener implements MailDeliveryListener {
    final List<MailOutcome> outcomes = new ArrayList<>();

    @Override
    public void onDelivery(OutgoingMail mail, MailOutcome outcome) {
      outcomes.add(outcome);
    }
  }

  private static final class ScriptedSender extends JavaMailSenderImpl {
    final AtomicInteger attempts = new AtomicInteger();
    private final IntFunction<MailException> failureFor;

    ScriptedSender(IntFunction<MailException> failureFor) {
      this.failureFor = failureFor;
    }

    @Override
    public void send(SimpleMailMessage message) {
      MailException failure = failureFor.apply(attempts.incrementAndGet());
      if (failure != null) {
        throw failure;
      }
    }
  }
}
