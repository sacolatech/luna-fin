package com.jvtech.gefinc.common.mail;

import static org.assertj.core.api.Assertions.assertThat;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.jvtech.gefinc.common.config.AppProperties;
import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import java.io.InputStream;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.security.KeyStore;
import java.security.cert.Certificate;
import java.security.cert.CertificateFactory;
import java.time.Duration;
import java.util.List;
import javax.net.ssl.SSLContext;
import javax.net.ssl.SSLSocketFactory;
import javax.net.ssl.TrustManagerFactory;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.boot.autoconfigure.AutoConfigurations;
import org.springframework.boot.autoconfigure.mail.MailSenderAutoConfiguration;
import org.springframework.boot.test.context.ConfigDataApplicationContextInitializer;
import org.springframework.boot.test.context.runner.ApplicationContextRunner;
import org.springframework.mail.javamail.JavaMailSenderImpl;
import org.testcontainers.containers.GenericContainer;
import org.testcontainers.containers.wait.strategy.Wait;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.utility.MountableFile;

/**
 * Teste de integração positivo e negativo de STARTTLS obrigatório contra um servidor SMTP real
 * (Mailpit) que exige STARTTLS antes da autenticação. Usa o {@code application.yml} real via {@link
 * ApplicationContextRunner}.
 *
 * <p>O par {@code tls/test-cert.pem} e {@code tls/test-key.pem} é exclusivo para testes locais.
 */
@Testcontainers
class MailStartTlsIT {

  private static final int SMTP_PORT = 1025;
  private static final int HTTP_PORT = 8025;
  private static final String DESTINATARIO = "ana.starttls@example.com";
  private static final String REMETENTE = "nao-responda@mail.example.com";

  @Container
  private static final GenericContainer<?> MAILPIT =
      new GenericContainer<>("axllent/mailpit:v1.31.6")
          .withExposedPorts(SMTP_PORT, HTTP_PORT)
          .withCopyFileToContainer(
              MountableFile.forClasspathResource("tls/test-cert.pem"), "/tls/cert.pem")
          .withCopyFileToContainer(
              MountableFile.forClasspathResource("tls/test-key.pem"), "/tls/key.pem")
          .withEnv("MP_SMTP_TLS_CERT", "/tls/cert.pem")
          .withEnv("MP_SMTP_TLS_KEY", "/tls/key.pem")
          .withEnv("MP_SMTP_AUTH_ACCEPT_ANY", "true")
          .withEnv("MP_SMTP_REQUIRE_STARTTLS", "true")
          .waitingFor(Wait.forHttp("/api/v1/messages").forPort(HTTP_PORT).forStatusCode(200));

  private final HttpClient http = HttpClient.newHttpClient();
  private final ObjectMapper objectMapper = new ObjectMapper();

  @BeforeEach
  void clearMailpit() throws Exception {
    HttpRequest delete =
        HttpRequest.newBuilder(URI.create(mailpitApi("/api/v1/messages"))).DELETE().build();
    http.send(delete, HttpResponse.BodyHandlers.discarding());
  }

  private String mailpitApi(String path) {
    return "http://" + MAILPIT.getHost() + ":" + MAILPIT.getMappedPort(HTTP_PORT) + path;
  }

  private JsonNode fetchMessages() throws Exception {
    HttpRequest request =
        HttpRequest.newBuilder(URI.create(mailpitApi("/api/v1/messages"))).GET().build();
    HttpResponse<String> response = http.send(request, HttpResponse.BodyHandlers.ofString());
    assertThat(response.statusCode()).isEqualTo(200);
    return objectMapper.readTree(response.body());
  }

  private static SSLSocketFactory trustTestCert() throws Exception {
    try (InputStream in = MailStartTlsIT.class.getResourceAsStream("/tls/test-cert.pem")) {
      assertThat(in).as("certificado de teste em classpath").isNotNull();
      Certificate cert = CertificateFactory.getInstance("X.509").generateCertificate(in);
      KeyStore trustStore = KeyStore.getInstance(KeyStore.getDefaultType());
      trustStore.load(null, null);
      trustStore.setCertificateEntry("mailpit-test", cert);
      TrustManagerFactory tmf =
          TrustManagerFactory.getInstance(TrustManagerFactory.getDefaultAlgorithm());
      tmf.init(trustStore);
      SSLContext ssl = SSLContext.getInstance("TLS");
      ssl.init(null, tmf.getTrustManagers(), null);
      return ssl.getSocketFactory();
    }
  }

  private MailOutcome sendWithStartTls(boolean trustCert) throws Exception {
    MailOutcome[] result = new MailOutcome[1];
    new ApplicationContextRunner()
        .withInitializer(new ConfigDataApplicationContextInitializer())
        .withConfiguration(AutoConfigurations.of(MailSenderAutoConfiguration.class))
        .withPropertyValues(
            "SMTP_HOST=" + MAILPIT.getHost(),
            "SMTP_PORT=" + MAILPIT.getMappedPort(SMTP_PORT),
            "SMTP_USER=usuario-smtp-teste",
            "SMTP_PASSWORD=senha-smtp-teste",
            "SMTP_AUTH=true",
            "SMTP_STARTTLS=true")
        .run(
            context -> {
              assertThat(context).hasNotFailed();
              JavaMailSenderImpl sender = context.getBean(JavaMailSenderImpl.class);
              assertThat(sender.getJavaMailProperties())
                  .containsEntry("mail.smtp.auth", "true")
                  .containsEntry("mail.smtp.starttls.enable", "true")
                  .containsEntry("mail.smtp.starttls.required", "true");
              if (trustCert) {
                try {
                  sender
                      .getJavaMailProperties()
                      .put("mail.smtp.ssl.socketFactory", trustTestCert());
                  sender.getJavaMailProperties().put("mail.smtp.ssl.checkserveridentity", "true");
                } catch (Exception e) {
                  throw new IllegalStateException(e);
                }
              }
              MailService service =
                  new MailService(
                      sender,
                      new AppProperties(
                          "America/Sao_Paulo",
                          "http://localhost:4200",
                          REMETENTE,
                          null,
                          null,
                          null),
                      1,
                      Duration.ofMillis(10),
                      new MailMetrics(new SimpleMeterRegistry()),
                      List.of());
              result[0] =
                  service.send(
                      new OutgoingMail(
                          MailKind.TEST,
                          DESTINATARIO,
                          "Luna Fin: teste STARTTLS",
                          "Mensagem enviada com STARTTLS obrigatório.",
                          null),
                      DeliveryMode.SYNC_ONCE);
            });
    return result[0];
  }

  @Test
  void entregaEmailComStartTlsObrigatorioEAutenticacaoQuandoCertificadoEhConfiavel()
      throws Exception {
    MailOutcome outcome = sendWithStartTls(true);

    assertThat(outcome).isEqualTo(MailOutcome.sent(1));
    JsonNode body = fetchMessages();
    assertThat(body.get("total").asInt()).isEqualTo(1);
    JsonNode message = body.get("messages").get(0);
    assertThat(message.get("Subject").asText()).isEqualTo("Luna Fin: teste STARTTLS");
    assertThat(message.get("To").get(0).get("Address").asText()).isEqualTo(DESTINATARIO);
  }

  @Test
  void falhaQuandoCertificadoDoServidorNaoEhConfiavelENaoEntregaMensagem() throws Exception {
    MailOutcome outcome = sendWithStartTls(false);

    assertThat(outcome.sent()).isFalse();
    assertThat(outcome.reason()).isNotNull();
    JsonNode body = fetchMessages();
    assertThat(body.get("total").asInt()).isZero();
  }
}
