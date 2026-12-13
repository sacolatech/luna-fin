import { Component, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { FormBuilder, ReactiveFormsModule } from '@angular/forms';
import type { Account, SavingsBox, Transfer, TransferInput } from '@gefinc/core-models';
import { addMoney, formatBRL, fromCents, isoToBR, subMoney, toCents, todayIso } from '@gefinc/utils';
import { AccountPicker } from '../accounts/account-picker';
import { transferableAccounts } from '../accounts/account-rules';
import { BalancesApi, TransfersApi, messageFor, toProblem } from '../api';
import { DateField } from '../date-field/date-field';
import { Icon } from '../icons/icon';
import { MoneyInput } from '../money-input/money-input';
import { Select, type SelectOption } from '../select/select';

/** Faixa de datas aceita pelo servidor (anos de 1900 a 2200). */
const MIN_TRANSFER_DATE = '1900-01-01';
const MAX_TRANSFER_DATE = '2200-12-31';

/** Valor do seletor "de onde sai / para onde vai" que representa o saldo livre da conta (fora das caixinhas). */
const FREE = 0;

/** Como o formulário foi aberto: muda só os textos (título do botão), nunca as regras. */
export type TransferMode = 'transfer' | 'deposit' | 'withdraw';

/** Saldo de uma das contas antes e depois da transferência, para a prévia do formulário. */
interface PreviewRow {
  id: string;
  /** Nome do lugar: a conta, ou a caixinha com a conta entre parênteses. */
  label: string;
  /** O lugar é uma caixinha: ela não pode ficar negativa (o servidor recusa). */
  box: boolean;
  before: string | null;
  after: string | null;
  negative: boolean;
}

/**
 * Formulário de transferência entre contas (criar e editar), para um `gef-sheet`. Origem e destino só
 * aceitam contas bancárias e de dinheiro ativas (cartão nunca); o destino não oferece a origem. A prévia
 * mostra o saldo resultante das duas contas e avisa, com ícone e texto, quando algum ficar negativo; saldo
 * insuficiente não bloqueia (mesma política das despesas). Exige conexão: sem ela o servidor (ou o
 * interceptor) devolve o aviso e o formulário o exibe sem perder o que foi digitado.
 */
@Component({
  selector: 'gef-transfer-form',
  host: { class: 'block' },
  imports: [ReactiveFormsModule, AccountPicker, DateField, Icon, MoneyInput, Select],
  template: `
    <form [formGroup]="form" (ngSubmit)="submit()" class="space-y-4" novalidate>
      @if (error(); as message) {
        <p class="gef-alert-error" role="alert" data-testid="transfer-error">{{ message }}</p>
      }
      @if (fixedBox('from'); as box) {
        <div class="flex items-center gap-3 rounded-xl bg-gefinc-primary/10 p-3" data-testid="fixed-from">
          <span class="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gefinc-primary/15 text-gefinc-primary"><gef-icon name="piggy" [size]="18" /></span>
          <span class="min-w-0">
            <span class="block text-caption text-gefinc-muted">Sai da caixinha</span>
            <span class="block truncate font-semibold">{{ box.name }} · {{ money(box.balance) }}</span>
          </span>
        </div>
      }
      <div data-field="fromAccountId" [hidden]="!!fixedBox('from')">
        <gef-account-picker
          [label]="mode() === 'deposit' ? 'Sai da conta' : 'Conta de origem'"
          placeholder="Escolha a conta de origem"
          formControlName="fromAccountId"
          [accounts]="eligible()"
          emptyMessage="Cadastre uma conta bancária ou de dinheiro ativa para transferir."
        />
        @if (submitted() && !form.controls.fromAccountId.value) {
          <p class="gef-field-error">Escolha a conta de origem.</p>
        }
        @if (serverErrors()['fromAccountId']; as message) {
          <p class="gef-field-error">{{ message }}</p>
        }
        @if (fromPlaces().length > 1 && mode() !== 'deposit') {
          <div class="mt-3" data-field="fromBoxId">
            <gef-select label="Sai de" [options]="fromPlaces()" formControlName="fromBoxId" />
            @if (serverErrors()['fromBoxId']; as message) {
              <p class="gef-field-error">{{ message }}</p>
            }
          </div>
        }
        @if (!(fromPlaces().length > 1 && mode() !== 'deposit') && placeBalance('from'); as balance) {
          <p class="mt-1.5 text-caption text-gefinc-muted" data-testid="from-balance">
            Disponível agora: <span class="font-semibold text-gefinc-text">{{ money(balance) }}</span>
          </p>
        }
      </div>
      @if (fixedBox('to'); as box) {
        <div class="flex items-center gap-3 rounded-xl bg-gefinc-primary/10 p-3" data-testid="fixed-to">
          <span class="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gefinc-primary/15 text-gefinc-primary"><gef-icon name="piggy" [size]="18" /></span>
          <span class="min-w-0">
            <span class="block text-caption text-gefinc-muted">Vai para a caixinha</span>
            <span class="block truncate font-semibold">{{ box.name }} · {{ money(box.balance) }}</span>
          </span>
        </div>
      }
      @if (returnAccount(); as account) {
        <div class="rounded-xl bg-gefinc-primary/10 p-3" data-testid="fixed-return">
          <span class="block text-caption text-gefinc-muted">Volta para a conta</span>
          <span class="block truncate font-semibold">{{ account.name }}</span>
          @if (placeBalance('to'); as balance) {
            <span class="block text-caption text-gefinc-muted" data-testid="to-balance">
              Tem agora: <span class="font-semibold text-gefinc-text">{{ money(balance) }}</span>
            </span>
          }
          <span class="mt-1 block text-caption text-gefinc-muted">
            O dinheiro da caixinha volta para a conta do mesmo banco. Depois, se quiser, transfira para outro banco.
          </span>
        </div>
      }
      <div data-field="toAccountId" [hidden]="!!fixedBox('to') || !!returnAccount()">
        <gef-account-picker
          [label]="mode() === 'withdraw' ? 'Vai para a conta' : 'Conta de destino'"
          placeholder="Escolha a conta de destino"
          formControlName="toAccountId"
          [accounts]="destinations()"
          emptyMessage="Não há outra conta bancária ou de dinheiro ativa para receber."
        />
        @if (submitted() && !form.controls.toAccountId.value) {
          <p class="gef-field-error">Escolha a conta de destino.</p>
        }
        @if (serverErrors()['toAccountId']; as message) {
          <p class="gef-field-error">{{ message }}</p>
        }
        @if (toPlaces().length > 1 && mode() !== 'withdraw' && !returnAccount()) {
          <div class="mt-3" data-field="toBoxId">
            <gef-select label="Vai para" [options]="toPlaces()" formControlName="toBoxId" />
            @if (serverErrors()['toBoxId']; as message) {
              <p class="gef-field-error">{{ message }}</p>
            }
          </div>
        }
        @if (!returnAccount() && !(toPlaces().length > 1 && mode() !== 'withdraw') && placeBalance('to'); as balance) {
          <p class="mt-1.5 text-caption text-gefinc-muted" data-testid="to-balance">
            Tem agora: <span class="font-semibold text-gefinc-text">{{ money(balance) }}</span>
          </p>
        }
        @if (submitted() && samePlace()) {
          <p class="gef-field-error" data-testid="same-place">Escolha um lugar diferente da origem.</p>
        }
      </div>
      <div data-field="amount">
        <gef-money-input label="Valor" formControlName="amount" />
        @if (quickAmounts().length > 0) {
          <div class="mt-2 flex flex-wrap gap-2" role="group" aria-label="Valores rápidos" data-testid="quick-amounts">
            @for (q of quickAmounts(); track q.label) {
              <button
                type="button"
                class="min-w-16"
                [class]="values().amount === q.value ? 'gef-btn-sm gef-btn-sm-primary min-w-16' : 'gef-btn-sm min-w-16'"
                [attr.aria-pressed]="values().amount === q.value"
                (click)="setAmount(q.value)"
              >
                {{ q.label }}
              </button>
            }
          </div>
        }
        @if (submitted() && !amountValid()) {
          <p class="gef-field-error">Informe um valor maior que zero.</p>
        }
        @if (serverErrors()['amount']; as message) {
          <p class="gef-field-error">{{ message }}</p>
        }
      </div>
      <div data-field="transferDate">
        <gef-date-field inputId="transferDate" label="Data" formControlName="transferDate" [min]="minDate" [max]="maxDate" />
        @if (submitted() && !form.controls.transferDate.value) {
          <p class="gef-field-error">Informe a data.</p>
        }
        @if (serverErrors()['transferDate']; as message) {
          <p class="gef-field-error">{{ message }}</p>
        }
      </div>
      <div data-field="description">
        <label class="gef-label" for="transferDescription">Descrição (opcional)</label>
        <input id="transferDescription" class="gef-input" formControlName="description" maxlength="120" autocomplete="off" />
        @if (serverErrors()['description']; as message) {
          <p class="gef-field-error">{{ message }}</p>
        }
      </div>

      @if (rows().length > 0) {
        <section class="rounded-lg border border-gefinc-border p-3" aria-label="Prévia dos saldos" aria-live="polite" data-testid="transfer-preview">
          <h3 class="mb-2 text-caption font-semibold uppercase text-gefinc-muted">{{ mode() === 'deposit' ? 'Saldo depois de guardar' : mode() === 'withdraw' ? 'Saldo depois de resgatar' : 'Saldo após a transferência' }}</h3>
          <ul class="space-y-2">
            @for (row of rows(); track row.id) {
              <li class="flex flex-wrap items-center justify-between gap-x-3 gap-y-1" [attr.data-row]="row.id">
                <span class="min-w-0 truncate font-medium">{{ row.label }}</span>
                <span class="financial-value whitespace-nowrap" [class.text-gefinc-danger]="row.negative" data-testid="preview-after">
                  @if (row.before !== null && row.after !== null) {
                    <span class="text-gefinc-muted">{{ money(row.before) }}</span> → {{ money(row.after) }}
                  } @else {
                    <span class="text-gefinc-muted" data-testid="preview-unavailable">Saldo indisponível</span>
                  }
                </span>
              </li>
              @if (row.negative && row.box) {
                <li class="gef-alert-error flex items-start gap-2" data-testid="box-insufficient">
                  <gef-icon name="alert" [size]="16" class="mt-0.5 shrink-0" />
                  <span>{{ row.label }} não tem esse valor guardado (tem {{ money(row.before!) }}).</span>
                </li>
              } @else if (row.negative) {
                <li class="gef-alert-warning flex items-start gap-2" data-testid="negative-warning">
                  <gef-icon name="alert" [size]="16" class="mt-0.5 shrink-0" />
                  <span>O saldo de {{ row.label }} ficará negativo ({{ money(row.after!) }}). A transferência é permitida mesmo assim.</span>
                </li>
              }
            }
          </ul>
          @if (scheduledNote(); as note) {
            <p class="mt-2 text-caption text-gefinc-muted" data-testid="scheduled-note">{{ note }}</p>
          }
        </section>
      }

      <div class="gef-sheet-actions flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
        <button type="button" class="gef-btn-secondary w-full sm:w-auto" (click)="cancelled.emit()">Cancelar</button>
        <button type="submit" class="gef-btn-primary sm:w-auto" [disabled]="busy()">{{ busy() ? 'Salvando…' : submitLabel() }}</button>
      </div>
    </form>
  `,
})
export class TransferForm {
  private readonly fb = inject(FormBuilder);
  private readonly api = inject(TransfersApi);
  private readonly balancesApi = inject(BalancesApi);

  /** Transferência em edição; `null` cria uma nova. */
  readonly transfer = input<Transfer | null>(null);
  /** Todas as contas do usuário; o formulário oferece só as bancárias e de dinheiro ativas. */
  readonly accounts = input.required<Account[]>();
  /** Origem pré-selecionada (ação "Transferir" de uma conta). */
  readonly initialFromId = input<number | null>(null);
  /** Destino pré-selecionado (ex.: "Guardar" de uma caixinha). */
  readonly initialToId = input<number | null>(null);
  /** Caixinha de origem pré-selecionada ("Resgatar"). */
  readonly initialFromBoxId = input<number | null>(null);
  /** Caixinha de destino pré-selecionada ("Guardar"). */
  readonly initialToBoxId = input<number | null>(null);
  /** Caixinhas do usuário (as arquivadas só aparecem quando a transferência em edição já as usa). */
  readonly boxes = input<SavingsBox[]>([]);
  readonly mode = input<TransferMode>('transfer');
  /** Muda para recomeçar o formulário do zero. */
  readonly resetToken = input(0);
  readonly saved = output<Transfer>();
  readonly cancelled = output<void>();

  protected readonly form = this.fb.group({
    fromAccountId: this.fb.control<number | null>(null),
    toAccountId: this.fb.control<number | null>(null),
    fromBoxId: this.fb.nonNullable.control<number>(FREE),
    toBoxId: this.fb.nonNullable.control<number>(FREE),
    amount: this.fb.control<string | null>(null),
    transferDate: this.fb.nonNullable.control(todayIso()),
    description: this.fb.nonNullable.control(''),
  });
  protected readonly minDate = MIN_TRANSFER_DATE;
  protected readonly maxDate = MAX_TRANSFER_DATE;
  protected readonly error = signal<string | null>(null);
  protected readonly serverErrors = signal<Record<string, string>>({});
  protected readonly busy = signal(false);
  /** Os erros de campo só aparecem depois de uma tentativa de salvar (o painel não cresce no meio do toque). */
  protected readonly submitted = signal(false);
  /** Saldo atual por conta (`null` enquanto não carregou ou se falhou: a prévia diz "indisponível", sem bloquear). */
  private readonly balances = signal<Map<number, string> | null>(null);

  protected readonly values = toSignal(this.form.valueChanges, { initialValue: this.form.getRawValue() });
  protected readonly eligible = computed(() => transferableAccounts(this.accounts()));
  /** A própria origem só aparece no destino quando tem caixinha (aí o dinheiro pode mudar de lugar dentro dela). */
  protected readonly destinations = computed(() =>
    this.eligible().filter((a) => a.id !== this.values().fromAccountId || this.boxesOf(a.id).length > 0),
  );
  protected readonly fromPlaces = computed(() => this.placesOf(this.values().fromAccountId));
  protected readonly toPlaces = computed(() => this.placesOf(this.values().toAccountId));

  /**
   * Saldo atual do lugar escolhido numa ponta (saldo livre da conta ou caixinha), sem o efeito da transferência
   * em edição. `null` enquanto não há conta escolhida ou o saldo não carregou.
   */
  protected placeBalance(side: 'from' | 'to'): string | null {
    const v = this.values();
    const accountId = side === 'from' ? v.fromAccountId : v.toAccountId;
    const boxId = (side === 'from' ? v.fromBoxId : v.toBoxId) || null;
    if (accountId == null) return null;
    if (side === 'from' && this.fixedBox('from')) return null;
    if (side === 'to' && this.fixedBox('to')) return null;
    const box = boxId ? this.boxes().find((b) => b.id === boxId) : undefined;
    const current = box ? box.balance : this.balances()?.get(accountId);
    return current === undefined ? null : this.baseBalance(TransferForm.key(accountId, boxId), current);
  }

  /** Atalhos de valor a partir do que há na origem (como nos bancos): um quarto, metade e tudo. */
  protected readonly quickAmounts = computed(() => {
    const v = this.values();
    if (v.fromAccountId == null) return [];
    const box = v.fromBoxId ? this.boxes().find((b) => b.id === v.fromBoxId) : undefined;
    const current = box ? box.balance : this.balances()?.get(v.fromAccountId);
    if (current === undefined) return [];
    const cents = toCents(this.baseBalance(TransferForm.key(v.fromAccountId, v.fromBoxId || null), current));
    if (cents <= 0n) return [];
    const options = [
      { label: '25%', value: fromCents(cents / 4n) },
      { label: 'Metade', value: fromCents(cents / 2n) },
      { label: 'Tudo', value: fromCents(cents) },
    ];
    return options.filter((o) => toCents(o.value) > 0n);
  });

  protected setAmount(value: string): void {
    this.form.controls.amount.setValue(value);
    this.form.controls.amount.markAsDirty();
  }
  /**
   * Tirando dinheiro de uma caixinha, o destino é sempre o saldo livre da própria conta (regra do servidor, como nos
   * bancos): a tela mostra a conta fixa em vez dos seletores de destino.
   */
  protected readonly returnAccount = computed(() => {
    const v = this.values();
    if (!v.fromBoxId || v.fromAccountId == null) return null;
    return this.eligible().find((a) => a.id === v.fromAccountId) ?? null;
  });
  /** Mesma conta e mesmo lugar nas duas pontas: nada mudaria de lugar. */
  protected readonly samePlace = computed(() => {
    const v = this.values();
    return v.fromAccountId != null && v.fromAccountId === v.toAccountId && (v.fromBoxId ?? FREE) === (v.toBoxId ?? FREE);
  });
  /**
   * Guardar fixa a caixinha de destino e Resgatar a de origem: o formulário mostra a caixinha num resumo e
   * só pergunta a outra ponta (de qual conta sai / para qual conta vai), sem seletores a mais.
   */
  protected fixedBox(side: 'from' | 'to'): SavingsBox | null {
    const v = this.values();
    const id = side === 'to' ? (this.mode() === 'deposit' ? v.toBoxId : null) : this.mode() === 'withdraw' ? v.fromBoxId : null;
    return id ? (this.boxes().find((b) => b.id === id) ?? null) : null;
  }

  protected readonly submitLabel = computed(() => {
    const v = this.values();
    if (v.toBoxId && !v.fromBoxId) return 'Guardar';
    if (v.fromBoxId && !v.toBoxId && v.fromAccountId === v.toAccountId) return 'Resgatar';
    return this.mode() === 'deposit' ? 'Guardar' : this.mode() === 'withdraw' ? 'Resgatar' : 'Transferir';
  });

  /** Chave de idempotência da tentativa: reutilizada no reenvio do mesmo corpo, nova quando algo muda. */
  private attempt: { key: string; fingerprint: string } | null = null;

  protected readonly amountValid = computed(() => {
    const amount = this.values().amount;
    return !!amount && toCents(amount) > 0n;
  });

  protected readonly rows = computed<PreviewRow[]>(() => {
    const v = this.values();
    const from = this.eligible().find((a) => a.id === v.fromAccountId);
    const to = this.eligible().find((a) => a.id === v.toAccountId);
    if (!from || !to || !this.amountValid() || this.samePlace()) {
      return [];
    }
    const amount = v.amount as string;
    const balances = this.balances();
    return [
      this.row('from', from, v.fromBoxId || null, balances, (before) => subMoney(before, amount)),
      this.row('to', to, v.toBoxId || null, balances, (before) => addMoney(before, amount)),
    ];
  });

  protected readonly scheduledNote = computed(() => {
    const date = this.values().transferDate;
    return this.rows().length > 0 && date && date > todayIso()
      ? `Transferência agendada: os saldos só mudam em ${isoToBR(date)}. A prévia considera o saldo de hoje.`
      : null;
  });

  constructor() {
    effect(() => {
      const transfer = this.transfer();
      this.resetToken();
      // As contas só valem na abertura: recarregá-las (ex.: depois de um conflito) não pode apagar o que foi digitado.
      const eligible = untracked(() => this.eligible());
      const usable = (id: number | null | undefined) => (id != null && eligible.some((a) => a.id === id) ? id : null);
      const boxes = untracked(() => this.boxes());
      const usableBox = (id: number | null | undefined, accountId: number | null) =>
        id != null && accountId !== null && boxes.some((b) => b.id === id && b.accountId === accountId) ? id : FREE;
      const fromId = usable(transfer ? transfer.fromAccountId : this.initialFromId());
      const toId = usable(transfer ? transfer.toAccountId : this.initialToId());
      this.submitted.set(false);
      this.error.set(null);
      this.serverErrors.set({});
      this.attempt = null;
      this.form.reset({
        fromAccountId: fromId,
        toAccountId: toId,
        fromBoxId: usableBox(transfer ? transfer.fromBoxId : this.initialFromBoxId(), fromId),
        toBoxId: usableBox(transfer ? transfer.toBoxId : this.initialToBoxId(), toId),
        amount: transfer?.amount ?? null,
        transferDate: transfer?.transferDate ?? todayIso(),
        description: transfer?.description ?? '',
      });
    });
    // Origem e destino só coincidem em conta com caixinha: escolher como origem o destino sem caixinha limpa o destino.
    // Trocar de conta volta o lugar para o saldo livre (a caixinha escolhida era da outra conta).
    this.form.controls.fromAccountId.valueChanges.subscribe((from) => {
      if (!this.boxesOf(from).some((b) => b.id === this.form.controls.fromBoxId.value)) {
        this.form.controls.fromBoxId.setValue(FREE);
      }
      if (from !== null && from === this.form.controls.toAccountId.value && this.boxesOf(from).length === 0) {
        this.form.controls.toAccountId.setValue(null);
      }
    });
    this.form.controls.fromBoxId.valueChanges.subscribe((box) => {
      if (box) {
        this.form.patchValue({ toAccountId: this.form.controls.fromAccountId.value, toBoxId: FREE });
      }
    });
    this.form.controls.toAccountId.valueChanges.subscribe((to) => {
      if (!this.boxesOf(to).some((b) => b.id === this.form.controls.toBoxId.value)) {
        this.form.controls.toBoxId.setValue(FREE);
      }
    });
    this.loadBalances();
  }

  private loadBalances(): void {
    this.balancesApi.get().subscribe({
      next: (data) => this.balances.set(new Map(data.accounts.map((a) => [a.accountId, a.balance]))),
      error: () => this.balances.set(null),
    });
  }

  /**
   * Caixinhas que podem ser escolhidas numa conta: as ativas, mais a que a transferência em edição já usa
   * (mesmo arquivada, para editar valor ou data sem trocar a caixinha).
   */
  private boxesOf(accountId: number | null | undefined): SavingsBox[] {
    if (accountId == null) return [];
    const original = this.transfer();
    const kept = new Set([original?.fromBoxId, original?.toBoxId].filter((id): id is number => id != null));
    return this.boxes().filter((b) => b.accountId === accountId && (b.active || kept.has(b.id)));
  }

  private placesOf(accountId: number | null | undefined): SelectOption[] {
    const boxes = this.boxesOf(accountId);
    if (boxes.length === 0 || accountId == null) return [];
    const free = this.balances()?.get(accountId);
    return [
      { value: FREE, label: free === undefined ? 'Saldo livre da conta' : `Saldo livre da conta · ${formatBRL(free)}` },
      ...boxes.map((b) => ({ value: b.id, label: `Caixinha ${b.name} · ${formatBRL(b.balance)}` })),
    ];
  }

  /** Lugar do dinheiro: a caixinha (`b<id>`) ou o saldo livre da conta (`a<id>`). */
  private static key(accountId: number, boxId: number | null | undefined): string {
    return boxId ? `b${boxId}` : `a${accountId}`;
  }

  /**
   * Saldo atual do lugar sem o efeito da transferência em edição (já aplicada ao saldo quando a data não é futura),
   * para a prévia não contar a mesma transferência duas vezes.
   */
  private baseBalance(key: string, current: string): string {
    const original = this.transfer();
    if (!original || original.transferDate > todayIso()) {
      return current;
    }
    let value = current;
    if (TransferForm.key(original.fromAccountId, original.fromBoxId) === key) {
      value = addMoney(value, original.amount);
    }
    if (TransferForm.key(original.toAccountId, original.toBoxId) === key) {
      value = subMoney(value, original.amount);
    }
    return value;
  }

  private row(
    id: 'from' | 'to',
    account: Account,
    boxId: number | null,
    balances: Map<number, string> | null,
    apply: (before: string) => string,
  ): PreviewRow {
    const box = boxId ? this.boxes().find((b) => b.id === boxId) : undefined;
    const label = box ? `Caixinha ${box.name} (${account.name})` : account.name;
    const current = box ? box.balance : balances?.get(account.id);
    if (current === undefined || (!box && balances === null)) {
      return { id, label, box: !!box, before: null, after: null, negative: false };
    }
    const before = this.baseBalance(TransferForm.key(account.id, boxId), current);
    const after = apply(before);
    return { id, label, box: !!box, before, after, negative: toCents(after) < 0n };
  }

  protected money(value: string): string {
    return formatBRL(value);
  }

  private keyFor(body: object): string {
    const fingerprint = JSON.stringify(body);
    if (!this.attempt || this.attempt.fingerprint !== fingerprint) {
      this.attempt = { key: crypto.randomUUID(), fingerprint };
    }
    return this.attempt.key;
  }

  protected submit(): void {
    if (this.busy()) {
      return;
    }
    const raw = this.form.getRawValue();
    if (raw.fromAccountId === null || raw.toAccountId === null || !this.amountValid() || !raw.transferDate || this.samePlace()) {
      this.submitted.set(true);
      return;
    }
    const short = this.rows().find((r) => r.box && r.negative);
    if (short) {
      this.error.set(`${short.label} não tem esse valor guardado.`);
      return;
    }
    const description = raw.description.trim();
    const input: TransferInput = {
      fromAccountId: raw.fromAccountId,
      toAccountId: raw.toAccountId,
      ...(raw.fromBoxId ? { fromBoxId: raw.fromBoxId } : {}),
      ...(raw.toBoxId ? { toBoxId: raw.toBoxId } : {}),
      amount: raw.amount as string,
      transferDate: raw.transferDate,
      ...(description ? { description } : {}),
    };
    const original = this.transfer();
    const body = original ? { ...input, version: original.version } : input;
    const key = this.keyFor(body);
    this.error.set(null);
    this.serverErrors.set({});
    this.busy.set(true);
    const request = original ? this.api.update(original.id, { ...input, version: original.version }, key) : this.api.create(input, key);
    request.subscribe({
      next: (saved) => {
        this.busy.set(false);
        this.attempt = null;
        this.saved.emit(saved);
      },
      error: (e: unknown) => {
        this.busy.set(false);
        const problem = toProblem(e);
        // Resposta definitiva (4xx): a mesma chave repetiria o erro guardado; o reenvio precisa de chave nova.
        if (problem.status >= 400 && problem.status < 500) {
          this.attempt = null;
        }
        this.serverErrors.set(problem.fieldErrors);
        this.error.set(messageFor(problem));
      },
    });
  }
}
