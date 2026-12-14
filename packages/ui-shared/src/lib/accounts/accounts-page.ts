import { NgTemplateOutlet } from '@angular/common';
import { Component, DestroyRef, OnInit, computed, effect, inject, signal, untracked } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router } from '@angular/router';
import { filter } from 'rxjs';
import { ERROR_CODES, type Account, type AccountUsage, type HolderType, type SavingsBox } from '@gefinc/core-models';
import { formatBRL, fromCents, invoiceDueDate, toCents, todayIso } from '@gefinc/utils';
import { ActionMenu, type ActionMenuItem } from '../action-menu/action-menu';
import { AccountsApi, BalancesApi, InvoicesApi, SavingsBoxesApi, DATA_FRESHNESS, NoticeService, formatSyncedAt, isOfflineProblem, messageFor, toProblem } from '../api';
import { BalanceValue } from '../balances/balance-value';
import { Icon } from '../icons/icon';
import { ConfirmDialog } from '../layout/confirm-dialog';
import { Sheet } from '../layout/sheet';
import { EmptyView, ErrorView, LoadingView } from '../state-views/state-views';
import { SavingsBoxForm } from '../savings/savings-box-form';
import { SavingsBoxList, type SavingsBoxAction } from '../savings/savings-box-list';
import { TransferForm, type TransferMode } from '../transfers/transfer-form';
import { Viewport } from '../viewport/viewport';
import { AccountBadge } from './account-badge';
import { ACCOUNT_TYPE_LABELS, AccountForm, HOLDER_LABELS } from './account-form';
import { canTransfer, holdsBalance, transferableAccounts } from './account-rules';
import { blockedAccountMessage } from './account-usage';

/** Cadastro de contas bancárias, dinheiro e cartões de crédito (FR-011 a FR-013). */
@Component({
  selector: 'gef-accounts-page',
  imports: [AccountBadge, AccountForm, ActionMenu, BalanceValue, ConfirmDialog, EmptyView, ErrorView, Icon, LoadingView, NgTemplateOutlet, SavingsBoxForm, SavingsBoxList, Sheet, TransferForm],
  template: `
    <section class="space-y-4">
      @if (selected(); as acc) {
        <div class="space-y-4" data-testid="account-detail">
          <button
            type="button"
            class="gef-hit-area -ml-1 inline-flex items-center gap-1 text-body-base font-semibold text-gefinc-primary"
            data-testid="back-to-accounts"
            (click)="closeAccount()"
          >
            <gef-icon name="chevron-left" [size]="18" />Contas e cartões
          </button>

          @if (message(); as text) {
            <p class="gef-alert-error" role="alert">{{ text }}</p>
          }

          <div class="gef-card p-4 sm:p-5" data-testid="account-hero">
            <div class="flex items-start justify-between gap-3">
              <div class="min-w-0">
                <h1 class="sr-only">{{ acc.name }}</h1>
                <gef-account-badge [account]="acc" [showBank]="true" />
                <p class="mt-1 text-caption text-gefinc-muted">
                  {{ labels[acc.type] }}
                  @if (!acc.active) {
                    · Inativa
                  }
                </p>
              </div>
              <ng-container *ngTemplateOutlet="actionsTpl; context: { $implicit: acc }" />
            </div>
            <div class="mt-4" data-testid="account-balance">
              <p class="text-caption text-gefinc-muted">{{ boxesOf(acc).length > 0 ? 'Saldo livre na conta' : 'Saldo atual' }}</p>
              @if (balanceOf(acc); as value) {
                <gef-balance-value class="text-title-lg font-bold" [value]="value" />
              } @else {
                <span class="text-gefinc-muted" data-testid="balance-pending">{{ balancesLoading() ? 'Carregando…' : '—' }}</span>
              }
            </div>
            @if (savedOf(acc); as total) {
              <div class="mt-3 grid grid-cols-2 gap-3 border-t border-gefinc-border pt-3">
                <p data-testid="account-saved">
                  <span class="block text-caption text-gefinc-muted">Guardado em caixinhas</span>
                  <span class="financial-value font-semibold text-gefinc-primary">{{ money(savedIn(acc)) }}</span>
                </p>
                <p data-testid="account-total">
                  <span class="block text-caption text-gefinc-muted">Total no banco</span>
                  <span class="financial-value font-semibold">{{ money(total) }}</span>
                </p>
              </div>
            }
            @if (excludedFromBalance(acc)) {
              <span class="gef-badge mt-3 border-gefinc-border text-gefinc-muted" data-testid="excluded-from-balance">Fora do Saldo Geral</span>
            }
          </div>

          @if (canTransferFrom(acc) || canCreateBox(acc) || canAddCard(acc)) {
            <div class="grid grid-cols-3 gap-2 md:max-w-xl" data-testid="account-quick-actions">
              @if (canTransferFrom(acc)) {
                <button type="button" class="gef-btn-secondary flex h-auto flex-col items-center gap-1 px-1 py-3 text-caption" data-testid="detail-transfer" (click)="startTransfer(acc)">
                  <gef-icon name="transfer" [size]="20" />Transferir
                </button>
              }
              @if (canCreateBox(acc)) {
                <button type="button" class="gef-btn-secondary flex h-auto flex-col items-center gap-1 px-1 py-3 text-caption" data-testid="detail-new-box" (click)="startCreateBox(acc)">
                  <gef-icon name="piggy" [size]="20" />Nova caixinha
                </button>
              }
              @if (canAddCard(acc)) {
                <button type="button" class="gef-btn-secondary flex h-auto flex-col items-center gap-1 px-1 py-3 text-caption" data-testid="detail-new-card" (click)="startCreateCard(acc)">
                  <gef-icon name="card" [size]="20" />Novo cartão
                </button>
              }
            </div>
          }

          @if (acc.type === 'CHECKING') {
            <div class="flex gap-2 md:max-w-xl" role="radiogroup" aria-label="O que ver nesta conta" data-testid="account-tabs">
              <label class="gef-segment">
                <input type="radio" name="accountTab" [checked]="tab() === 'boxes'" (change)="tab.set('boxes')" />
                <gef-icon name="piggy" [size]="16" /><span>Caixinhas ({{ boxesOf(acc).length }})</span>
              </label>
              <label class="gef-segment">
                <input type="radio" name="accountTab" [checked]="tab() === 'cards'" (change)="tab.set('cards')" />
                <gef-icon name="card" [size]="16" /><span>Cartões ({{ cardsOf(acc).length }})</span>
              </label>
            </div>
          }

          @if (tab() === 'cards' && acc.type === 'CHECKING') {
            <section aria-label="Cartões de crédito" data-testid="bank-cards">
              @if (cardsOf(acc).length > 0) {
                <ul class="grid gap-2 md:grid-cols-2">
                  @for (card of cardsOf(acc); track card.id) {
                    <li class="gef-card p-4" data-testid="bank-card">
                      <div class="flex items-start justify-between gap-3">
                        <div class="min-w-0">
                          <gef-account-badge [account]="card" />
                          <p class="mt-1 text-caption text-gefinc-muted">
                            Fecha dia {{ card.closingDay }} · vence dia {{ card.dueDay }}
                            @if (!card.active) {
                              · Inativo
                            }
                          </p>
                        </div>
                        <ng-container *ngTemplateOutlet="actionsTpl; context: { $implicit: card }" />
                      </div>
                      <ng-container *ngTemplateOutlet="invoiceTpl; context: { $implicit: card }" />
                    </li>
                  }
                </ul>
              } @else {
                <p class="gef-card p-4 text-caption text-gefinc-muted" data-testid="no-cards">
                  Nenhum cartão de crédito neste banco. Adicione o cartão para acompanhar a fatura, o fechamento e o vencimento.
                </p>
              }
              @if (canAddCard(acc)) {
                <button type="button" class="gef-hit-area mt-3 inline-flex items-center gap-1 text-body-base font-semibold text-gefinc-primary" data-testid="add-card" (click)="startCreateCard(acc)">
                  <gef-icon name="plus" [size]="16" />Adicionar cartão de crédito
                </button>
              }
            </section>
          } @else {
            <gef-savings-box-list
              [wide]="true"
              [boxes]="boxesOf(acc)"
              [accountName]="acc.name"
              [canCreate]="canCreateBox(acc)"
              [canMove]="acc.active"
              (create)="startCreateBox(acc)"
              (action)="onBoxAction($event.box, $event.action)"
            />
          }
        </div>
      } @else {
      <header class="space-y-3">
        <div class="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <h1 class="text-title-lg font-bold">Contas e cartões</h1>
          <div class="flex flex-wrap items-stretch justify-end gap-2 sm:items-center sm:justify-end" data-testid="accounts-header-actions">
            <button
              type="button"
              class="gef-btn-secondary inline-flex flex-1 basis-[8.5rem] items-center justify-center text-center sm:flex-none sm:basis-auto"
              data-testid="transfer-button"
              [disabled]="!canTransferAny()"
              [attr.aria-describedby]="canTransferAny() ? null : 'transfer-hint'"
              (click)="startTransfer()"
            >Transferir</button>
            <button
              type="button"
              class="gef-btn-secondary inline-flex flex-1 basis-[8.5rem] items-center justify-center text-center sm:flex-none sm:basis-auto"
              (click)="startCreate()"
            >Nova conta</button>
          </div>
        </div>
        @if (!loading() && !loadError() && !canTransferAny()) {
          <p id="transfer-hint" class="text-caption text-gefinc-muted" data-testid="transfer-hint">Para transferir, cadastre pelo menos duas contas bancárias ou de dinheiro ativas.</p>
        }
      </header>

      <div class="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <label class="gef-switch-row self-start sm:self-auto">
          <input type="checkbox" class="gef-switch" [checked]="showInactive()" (change)="toggleInactive($event)" />
          <span>Mostrar inativas</span>
        </label>
        @if (showHolderFilter()) {
          <div class="flex gap-2" role="radiogroup" aria-label="Filtrar por titular" data-field="holderFilter">
            @for (option of holderFilters; track option.value) {
              <label class="gef-segment px-2 text-center text-caption leading-tight sm:text-body-base">
                <input type="radio" name="holderFilter" [checked]="holderFilter() === option.value" (change)="holderFilter.set(option.value)" />
                <span>{{ option.label }}</span>
              </label>
            }
          </div>
        }
      </div>

      @if (message(); as text) {
        <p class="gef-alert-error" role="alert">{{ text }}</p>
      }
      @if (balancesError(); as text) {
        <div class="gef-alert-error flex flex-wrap items-center justify-between gap-3" role="alert" data-testid="balances-error">
          <span>{{ text }}</span>
          <button type="button" class="gef-btn-secondary" (click)="loadBalances()">Tentar novamente</button>
        </div>
      }

      @if (loading()) {
        <gef-loading variant="list" message="Carregando contas…" />
      } @else if (loadError()) {
        <gef-error [message]="loadError()!" [variant]="loadOffline() ? 'offline' : 'error'" (retry)="load()" />
      } @else if (accounts().length === 0) {
        <gef-empty
          icon="accounts"
          [title]="staleAt() ? 'Nenhuma conta na última sincronização (' + sync(staleAt()!) + ')' : 'Nenhuma conta cadastrada'"
          [hint]="staleAt() ? 'Estes são os dados salvos neste aparelho; podem estar desatualizados. Conecte-se para atualizar.' : 'Cadastre uma conta, o dinheiro em espécie ou um cartão de crédito para começar.'"
        >
          <button type="button" class="gef-btn-secondary" (click)="startCreate()">Nova conta</button>
        </gef-empty>
      } @else {
        <ul class="grid gap-3 md:grid-cols-2 xl:grid-cols-3" data-testid="account-list">
          @for (account of listed(); track account.id) {
            <li
              data-testid="account-card"
              class="gef-card relative flex flex-col p-4 transition-colors"
              [class.hover:border-gefinc-primary]="openable(account)"
              [class.opacity-70]="!account.active"
            >
              <div class="flex items-start justify-between gap-3">
                @if (openable(account)) {
                  <button
                    type="button"
                    class="min-w-0 flex-1 text-left after:absolute after:inset-0 after:rounded-[inherit] after:content-['']"
                    data-testid="open-account"
                    [attr.aria-label]="'Abrir ' + account.name"
                    (click)="openAccount(account)"
                  >
                    <gef-account-badge [account]="account" [showBank]="true" />
                  </button>
                } @else {
                  <div class="min-w-0 flex-1"><gef-account-badge [account]="account" [showBank]="true" /></div>
                }
                <div class="relative z-10 flex items-center gap-1">
                  @if (!account.active) {
                    <span class="gef-badge border-gefinc-border text-gefinc-muted">Inativa</span>
                  }
                  <ng-container *ngTemplateOutlet="actionsTpl; context: { $implicit: account }" />
                </div>
              </div>
              <p class="mt-1 text-caption text-gefinc-muted">
                {{ labels[account.type] }}
                @if (account.closingDay) {
                  · Fecha dia {{ account.closingDay }} · vence dia {{ account.dueDay }}
                }
              </p>
              @if (hasBalance(account)) {
                <p class="mt-3 flex items-end justify-between gap-3" data-testid="account-balance">
                  <span class="text-caption text-gefinc-muted">{{ boxesOf(account).length > 0 ? 'Saldo livre' : 'Saldo atual' }}</span>
                  @if (balanceOf(account); as value) {
                    <gef-balance-value class="text-body-lg font-bold" [value]="value" />
                  } @else {
                    <span class="text-gefinc-muted" data-testid="balance-pending">{{ balancesLoading() ? 'Carregando…' : '—' }}</span>
                  }
                </p>
                @if (excludedFromBalance(account)) {
                  <span class="gef-badge mt-2 self-start border-gefinc-border text-gefinc-muted" data-testid="excluded-from-balance">Fora do Saldo Geral</span>
                }
              }
              <ng-container *ngTemplateOutlet="invoiceTpl; context: { $implicit: account }" />
              @if (openable(account)) {
                <div class="mt-3 flex items-center gap-3 border-t border-gefinc-border pt-2 text-caption text-gefinc-muted" data-testid="account-summary">
                  <span class="inline-flex min-w-0 items-center gap-1">
                    <gef-icon name="piggy" [size]="14" />
                    @if (boxesOf(account).length > 0) {
                      {{ boxesOf(account).length }} {{ boxesOf(account).length === 1 ? 'caixinha' : 'caixinhas' }} · {{ money(savedIn(account)) }}
                    } @else {
                      Sem caixinhas
                    }
                  </span>
                  @if (account.type === 'CHECKING') {
                    <span class="inline-flex min-w-0 items-center gap-1">
                      <gef-icon name="card" [size]="14" />
                      @if (cardsOf(account).length > 0) {
                        {{ cardsOf(account).length }} {{ cardsOf(account).length === 1 ? 'cartão' : 'cartões' }}
                      } @else {
                        Sem cartão
                      }
                    </span>
                  }
                  <gef-icon class="ml-auto shrink-0 text-gefinc-primary" name="chevron-right" [size]="18" />
                </div>
              }
            </li>
          }
        </ul>
      }
      }
      <ng-template #invoiceTpl let-account>
        @if (invoiceOf(account); as inv) {
          <div class="mt-3 border-t border-gefinc-border pt-2" data-testid="card-invoice">
            <p class="flex items-center justify-between gap-3">
              <span class="text-caption text-gefinc-muted">Fatura atual · vence {{ inv.due }}</span>
              <span class="financial-value font-semibold">{{ money(inv.open) }}</span>
            </p>
            @if (inv.closed) {
              <p
                class="mt-1 flex items-center justify-between gap-3 text-caption"
                [class]="inv.overdue ? 'text-gefinc-danger' : 'text-gefinc-warning'"
                data-testid="card-invoice-closed"
              >
                <span>{{ inv.overdue ? 'Fatura vencida' : 'Fatura fechada a pagar' }}</span>
                <span class="font-semibold">{{ money(inv.closed) }}</span>
              </p>
            }
          </div>
        }
      </ng-template>
      <ng-template #actionsTpl let-account>
        <gef-action-menu
          [label]="'Ações para ' + account.name"
          [heading]="account.name"
          [items]="menuItemsFor(account)"
          (selected)="onMenuAction(account, $event)"
        />
      </ng-template>
    </section>
    <gef-sheet [heading]="formHeading()" [open]="formOpen()" (closed)="closeForm()">
      @if (formOpen()) {
        <gef-account-form
          [account]="editing()"
          [cardFor]="cardBank()"
          [banks]="banks()"
          [resetToken]="formKey()"
          (saved)="onSaved()"
          (cancelled)="closeForm()"
          (newBankRequested)="newBank()"
        />
      }
    </gef-sheet>
    <gef-sheet [heading]="transferTitle()" [open]="transferOpen()" (closed)="closeTransfer()">
      @if (transferOpen()) {
        <gef-transfer-form
          [accounts]="accounts()"
          [boxes]="boxes()"
          [mode]="transferMode()"
          [initialFromId]="transferFrom()"
          [initialToId]="transferTo()"
          [initialFromBoxId]="transferFromBox()"
          [initialToBoxId]="transferToBox()"
          [resetToken]="transferKey()"
          (saved)="onTransferred()"
          (cancelled)="closeTransfer()"
        />
      }
    </gef-sheet>
    <gef-sheet [heading]="editingBox() ? 'Editar caixinha' : 'Nova caixinha'" [open]="boxFormOpen()" (closed)="closeBoxForm()">
      @if (boxFormOpen()) {
        <gef-savings-box-form
          [box]="editingBox()"
          [accountId]="boxAccount()?.id ?? null"
          [accountName]="boxAccount()?.name ?? ''"
          [resetToken]="boxFormKey()"
          (saved)="onBoxSaved()"
          (cancelled)="closeBoxForm()"
        />
      }
    </gef-sheet>
    <gef-confirm-dialog
      [open]="!!deletingBox()"
      [heading]="boxDeleteBlocked() ? 'Caixinha com dinheiro' : 'Excluir caixinha'"
      [confirmLabel]="'Excluir caixinha'"
      [busy]="boxDeleteBusy()"
      [error]="boxDeleteError()"
      [blocked]="boxDeleteBlocked()"
      (confirmed)="confirmDeleteBox()"
      (cancelled)="closeDeleteBox()"
    >
      @if (deletingBox(); as box) {
        <p>A caixinha "{{ box.name }}" será excluída. O histórico de guardar e resgatar continua nas transferências.</p>
      }
      @if (boxDeleteBlocked() && deletingBox(); as box) {
        <button type="button" gefConfirmExtra class="gef-btn-secondary min-h-11 whitespace-normal text-center" (click)="withdrawAllInstead(box)">Resgatar o dinheiro</button>
      }
    </gef-confirm-dialog>
    <gef-confirm-dialog
      [open]="!!deleting()"
      [heading]="deleteBlocked() ? 'Conta não pode ser excluída' : 'Excluir conta'"
      [confirmLabel]="deleteLabel()"
      [busy]="deleteBusy()"
      [error]="deleteError()"
      [blocked]="deleteBlocked()"
      (confirmed)="confirmDelete()"
      (cancelled)="closeDelete()"
    >
      @if (deleting(); as pending) {
        <p>A conta "{{ pending.account.name }}" será excluída definitivamente. Esta ação não pode ser desfeita.</p>
      }
      @if (deleteBlocked() && deleting()?.account?.active) {
        <button type="button" gefConfirmExtra class="gef-btn-secondary min-h-11 whitespace-normal text-center" data-testid="confirm-inactivate" (click)="inactivateInstead(deleting()!.account)">Inativar conta</button>
      }
    </gef-confirm-dialog>
    <gef-sheet heading="Inativar conta com cartões" [open]="!!confirming()" (closed)="confirming.set(null)">
      @if (confirming(); as bank) {
        <p class="mb-2 text-body-base">
          {{ bank.name }} tem {{ cardsOf(bank).length === 1 ? 'um cartão vinculado' : cardsOf(bank).length + ' cartões vinculados' }}:
          <strong>{{ cardNames(bank) }}</strong>.
        </p>
        <p class="mb-4 text-body-base text-gefinc-muted">
          Os cartões continuam funcionando e o histórico é preservado, mas esta conta deixa de ser oferecida para novos cartões.
        </p>
        <div class="gef-sheet-actions flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
          <button type="button" class="gef-btn-secondary w-full sm:w-auto" (click)="confirming.set(null)">Voltar</button>
          <button type="button" class="gef-btn-danger sm:w-auto" (click)="confirmInactivate()">Inativar mesmo assim</button>
        </div>
      }
    </gef-sheet>
  `,
})
export class AccountsPage implements OnInit {
  private readonly api = inject(AccountsApi);
  private readonly balancesApi = inject(BalancesApi);
  private readonly notices = inject(NoticeService);
  private readonly freshness = inject(DATA_FRESHNESS);
  protected readonly viewport = inject(Viewport);
  private readonly router = inject(Router, { optional: true });
  private readonly destroyRef = inject(DestroyRef);

  /** Conta aberta (a "página" da conta, como num app de banco); `null`: a lista de contas. */
  protected readonly selectedId = signal<number | null>(null);
  protected readonly selected = computed(() => {
    const id = this.selectedId();
    return id === null ? null : (this.accounts().find((a) => a.id === id && holdsBalance(a)) ?? null);
  });
  /** Aba da conta aberta: caixinhas ou cartões de crédito do banco. */
  protected readonly tab = signal<'boxes' | 'cards'>('boxes');
  /** A conta foi aberta por um toque nesta tela (então "voltar" é o voltar do navegador). */
  private openedHere = false;
  /** Banco do cartão sendo cadastrado pela página da conta. */
  protected readonly cardBank = signal<Account | null>(null);
  protected readonly formHeading = computed(() =>
    this.editing() ? (this.editing()!.type === 'CREDIT_CARD' ? 'Editar cartão' : 'Editar conta') : this.cardBank() ? 'Novo cartão de crédito' : 'Nova conta',
  );

  protected readonly labels = ACCOUNT_TYPE_LABELS;
  protected readonly accounts = signal<Account[]>([]);
  protected readonly loading = signal(true);
  protected readonly loadError = signal<string | null>(null);
  /** O erro é falta de conexão (e não uma falha do servidor): a tela mostra o aviso de "Sem conexão". */
  protected readonly loadOffline = signal(false);
  /** De quando é a lista, se veio da cópia local do aparelho (`null`: do servidor). */
  protected readonly staleAt = signal<Date | null>(null);
  protected readonly message = signal<string | null>(null);
  /** Saldo atual por conta (id -> valor): carga e erro próprios, para não bloquear a lista de contas. */
  protected readonly balances = signal<Map<number, string> | null>(null);
  /** Total da conta (livre + caixinhas), só para as contas que têm algo guardado. */
  protected readonly totals = signal<Map<number, string>>(new Map());
  /** Caixinhas ativas de todas as contas. */
  protected readonly boxes = signal<SavingsBox[]>([]);
  private readonly boxesApi = inject(SavingsBoxesApi);
  protected readonly boxFormOpen = signal(false);
  protected readonly boxFormKey = signal(0);
  protected readonly editingBox = signal<SavingsBox | null>(null);
  protected readonly boxAccount = signal<Account | null>(null);
  protected readonly deletingBox = signal<SavingsBox | null>(null);
  protected readonly boxDeleteBusy = signal(false);
  protected readonly boxDeleteError = signal<string | null>(null);
  /** A caixinha tem dinheiro: o servidor recusaria; o diálogo explica e oferece resgatar. */
  protected readonly boxDeleteBlocked = computed(() => {
    const box = this.deletingBox();
    return box && toCents(box.balance) !== 0n
      ? `A caixinha "${box.name}" ainda tem ${formatBRL(box.balance)}. Resgate o dinheiro antes de excluir.`
      : null;
  });
  protected readonly transferTo = signal<number | null>(null);
  protected readonly transferFromBox = signal<number | null>(null);
  protected readonly transferToBox = signal<number | null>(null);
  protected readonly transferMode = signal<TransferMode>('transfer');
  protected readonly transferTitle = computed(() => {
    const mode = this.transferMode();
    const box = this.boxes().find((b) => b.id === (mode === 'deposit' ? this.transferToBox() : this.transferFromBox()));
    if (mode === 'deposit') return box ? `Guardar em ${box.name}` : 'Guardar na caixinha';
    if (mode === 'withdraw') return box ? `Resgatar de ${box.name}` : 'Resgatar da caixinha';
    return 'Nova transferência';
  });
  protected readonly balancesLoading = signal(true);
  protected readonly balancesError = signal<string | null>(null);
  protected readonly showInactive = signal(false);
  protected readonly formOpen = signal(false);
  protected readonly editing = signal<Account | null>(null);
  protected readonly formKey = signal(0);
  protected readonly confirming = signal<Account | null>(null);
  protected readonly transferOpen = signal(false);
  /** Origem pré-selecionada do formulário de transferência (ação "Transferir" de uma conta). */
  protected readonly transferFrom = signal<number | null>(null);
  protected readonly transferKey = signal(0);
  /** Exclusão em confirmação: a conta e a prévia do que a impede (GET usage). */
  protected readonly deleting = signal<{ account: Account; usage: AccountUsage } | null>(null);
  protected readonly deleteBusy = signal(false);
  protected readonly deleteError = signal<string | null>(null);
  private readonly usageLoading = signal(false);
  protected readonly deleteBlocked = computed(() => {
    const pending = this.deleting();
    return pending && !pending.usage.canDelete ? blockedAccountMessage(pending.account.name, pending.usage) : null;
  });
  protected readonly deleteLabel = computed(() => `Excluir conta "${this.deleting()?.account.name ?? ''}"`);
  protected readonly holderFilter = signal<HolderType | 'ALL'>('ALL');
  protected readonly holderFilters: { value: HolderType | 'ALL'; label: string }[] = [
    { value: 'ALL', label: 'Todas' },
    { value: 'PF', label: HOLDER_LABELS.PF },
    { value: 'PJ', label: HOLDER_LABELS.PJ },
  ];

  /**
   * O que aparece na lista: contas e cartões, menos os cartões de um banco que está na lista (esses ficam
   * dentro da página do banco, na aba Cartões).
   */
  protected readonly listed = computed(() => {
    const ids = new Set(this.accounts().filter((a) => a.type !== 'CREDIT_CARD').map((a) => a.id));
    return this.visible().filter((a) => !(a.type === 'CREDIT_CARD' && a.bankAccountId && ids.has(a.bankAccountId)));
  });

  /** Contas bancárias que um cartão pode usar. */
  protected readonly banks = computed(() => this.accounts().filter((a) => a.type === 'CHECKING'));
  /** Transferir exige ao menos duas contas bancárias ou de dinheiro ativas (cartão nunca participa). */
  protected readonly canTransferAny = computed(() => transferableAccounts(this.accounts()).length >= 2);
  /** O filtro PF/PJ só aparece quando há os dois tipos de titular (FR-004). */
  protected readonly showHolderFilter = computed(() => {
    const holders = new Set(this.accounts().map((a) => a.holderType).filter(Boolean));
    return holders.size > 1;
  });
  protected readonly visible = computed(() => {
    const filter = this.holderFilter();
    return filter === 'ALL' || !this.showHolderFilter()
      ? this.accounts()
      : this.accounts().filter((a) => a.holderType === filter);
  });

  constructor() {
    // Conflito de edição entre dispositivos: recarrega a lista com a versão mais recente.
    effect(() => {
      if (this.notices.staleVersionCount() > 0) {
        untracked(() => this.load());
      }
    });
  }

  ngOnInit(): void {
    this.readSelection(this.router?.url ?? '');
    this.router?.events
      .pipe(
        filter((e): e is NavigationEnd => e instanceof NavigationEnd),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe((e) => this.readSelection(e.urlAfterRedirects));
    this.load();
  }

  /** A conta aberta vem do endereço (`?conta=ID`): o voltar do celular e do navegador fecha a conta. */
  private readSelection(url: string): void {
    if (!this.router || !url) return;
    const raw = this.router.parseUrl(url).queryParams['conta'];
    const id = raw ? Number(raw) : null;
    if (id !== this.selectedId()) {
      this.selectedId.set(Number.isInteger(id) ? id : null);
      this.tab.set('boxes');
      if (id === null) this.openedHere = false;
    }
  }

  private writeSelection(id: number | null, replace = false): void {
    if (!this.router) return;
    const tree = this.router.parseUrl(this.router.url);
    const params = { ...tree.queryParams };
    if (id === null) delete params['conta'];
    else params['conta'] = String(id);
    tree.queryParams = params;
    this.router.navigateByUrl(tree, { replaceUrl: replace }).catch(() => undefined);
  }

  /** Só conta bancária e dinheiro têm página (saldo, caixinhas e cartões); cartão e crediário ficam na lista. */
  protected openable(account: Account): boolean {
    return holdsBalance(account);
  }

  protected openAccount(account: Account): void {
    this.message.set(null);
    this.selectedId.set(account.id);
    this.tab.set('boxes');
    this.openedHere = true;
    this.writeSelection(account.id);
    if (typeof window !== 'undefined' && typeof window.scrollTo === 'function') {
      try {
        window.scrollTo({ top: 0 });
      } catch {
        /* jsdom */
      }
    }
  }

  protected closeAccount(): void {
    this.message.set(null);
    this.selectedId.set(null);
    if (this.openedHere && typeof history !== 'undefined' && history.length > 1 && this.router) {
      this.openedHere = false;
      history.back();
    } else {
      this.writeSelection(null, true);
    }
  }

  /** Cartão novo só em conta bancária ativa. */
  protected canAddCard(account: Account): boolean {
    return account.type === 'CHECKING' && account.active;
  }

  /** Soma das caixinhas da conta. */
  protected savedIn(account: Account): string {
    const total = this.boxesOf(account).reduce((sum, b) => sum + toCents(b.balance), 0n);
    return fromCents(total);
  }

  protected startCreateCard(bank: Account): void {
    this.editing.set(null);
    this.cardBank.set(bank);
    this.formKey.update((k) => k + 1);
    this.formOpen.set(true);
  }

  protected hasBalance(account: Account): boolean {
    return holdsBalance(account);
  }

  protected excludedFromBalance(account: Account): boolean {
    return holdsBalance(account) && account.active && account.includeInBalance === false;
  }

  /**
   * Saldo da conta bancária ou de dinheiro; `null` enquanto não carregou ou se falhou. Conta inativa
   * com saldo zero não vem em `/balances` e vale `0.00`. Cartão e crediário não têm saldo.
   */
  protected balanceOf(account: Account): string | null {
    const map = this.balances();
    if (!holdsBalance(account) || map === null) {
      return null;
    }
    return map.get(account.id) ?? '0.00';
  }

  protected loadBalances(): void {
    this.balancesLoading.set(true);
    this.balancesError.set(null);
    this.balancesApi.get().subscribe({
      next: (data) => {
        this.balances.set(new Map(data.accounts.map((a) => [a.accountId, a.balance])));
        this.totals.set(
          new Map(
            data.accounts
              .filter((a) => a.savedBalance && toCents(a.savedBalance) !== 0n)
              .map((a) => [a.accountId, a.totalBalance ?? a.balance]),
          ),
        );
        this.balancesLoading.set(false);
      },
      error: () => {
        this.balancesError.set('Não foi possível carregar os saldos das contas.');
        this.balancesLoading.set(false);
      },
    });
  }

  /**
   * Fatura dos cartões de crédito ativos: a atual (onde entra uma compra feita hoje) e, se houver, a anterior já
   * fechada que ainda falta pagar. Vem da projeção de faturas (uma chamada para todos os cartões).
   */
  protected readonly invoices = signal<Map<number, { open: string; closed: string | null; overdue: boolean; due: string }>>(new Map());
  private readonly invoicesApi = inject(InvoicesApi);

  private static shiftMonth(month: string, delta: number): string {
    const [y, m] = month.split('-').map(Number);
    const d = new Date(Date.UTC(y, m - 1 + delta, 1));
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
  }

  protected loadInvoices(list: Account[]): void {
    const today = todayIso();
    const cards = list
      .filter((a) => a.type === 'CREDIT_CARD' && a.active && a.closingDay && a.dueDay)
      .map((a) => ({ account: a, dueDate: invoiceDueDate(today, a.closingDay!, a.dueDay!) }));
    if (cards.length === 0) {
      this.invoices.set(new Map());
      return;
    }
    const months = cards.map((c) => c.dueDate.slice(0, 7)).sort();
    const from = AccountsPage.shiftMonth(months[0], -1);
    const span = 2 + (months[months.length - 1] > months[0] ? 1 : 0);
    this.invoicesApi.projection(from, span).subscribe({
      next: (projection) => {
        const map = new Map<number, { open: string; closed: string | null; overdue: boolean; due: string }>();
        for (const { account, dueDate } of cards) {
          const found = projection.cards.find((c) => c.accountId === account.id);
          if (!found) continue;
          const openMonth = dueDate.slice(0, 7);
          const open = found.invoices.find((i) => i.month === openMonth)?.remaining ?? '0.00';
          const prevMonth = AccountsPage.shiftMonth(openMonth, -1);
          const prev = found.invoices.find((i) => i.month === prevMonth)?.remaining;
          const [, m, d] = dueDate.split('-');
          // A fechada vence no mês anterior ao da atual; passou do dia sem pagar, está vencida.
          const [py, pm] = prevMonth.split('-').map(Number);
          const prevDay = Math.min(account.dueDay!, new Date(Date.UTC(py, pm, 0)).getUTCDate());
          const prevDue = `${prevMonth}-${String(prevDay).padStart(2, '0')}`;
          map.set(account.id, {
            open,
            closed: prev && toCents(prev) > 0n ? prev : null,
            overdue: prevDue < today,
            due: `${d}/${m}`,
          });
        }
        this.invoices.set(map);
      },
      error: () => this.invoices.set(new Map()),
    });
  }

  protected invoiceOf(account: Account) {
    return this.invoices().get(account.id) ?? null;
  }

  protected loadBoxes(): void {
    this.boxesApi.list().subscribe({ next: (list) => this.boxes.set(list), error: () => undefined });
  }

  protected boxesOf(account: Account): SavingsBox[] {
    return this.boxes().filter((b) => b.accountId === account.id);
  }

  /** Caixinha só em conta bancária ou de dinheiro ativa. */
  protected canCreateBox(account: Account): boolean {
    return holdsBalance(account) && account.active;
  }

  /** Total da conta (livre + caixinhas) quando há dinheiro guardado; `null` sem caixinha com saldo. */
  protected savedOf(account: Account): string | null {
    return this.totals().get(account.id) ?? null;
  }

  protected money(value: string): string {
    return formatBRL(value);
  }

  protected startCreateBox(account: Account): void {
    this.editingBox.set(null);
    this.boxAccount.set(account);
    this.boxFormKey.update((k) => k + 1);
    this.boxFormOpen.set(true);
  }

  protected closeBoxForm(): void {
    this.boxFormOpen.set(false);
    this.editingBox.set(null);
  }

  protected onBoxSaved(): void {
    const created = !this.editingBox();
    this.closeBoxForm();
    this.loadBoxes();
    this.notices.toast(created ? 'Caixinha criada.' : 'Caixinha atualizada.');
  }

  protected onBoxAction(box: SavingsBox, action: SavingsBoxAction): void {
    switch (action) {
      case 'deposit':
        this.openTransfer('deposit', { from: box.accountId, to: box.accountId, toBox: box.id });
        break;
      case 'withdraw':
        this.openTransfer('withdraw', { from: box.accountId, to: box.accountId, fromBox: box.id });
        break;
      case 'edit':
        this.editingBox.set(box);
        this.boxAccount.set(this.accounts().find((a) => a.id === box.accountId) ?? null);
        this.boxFormKey.update((k) => k + 1);
        this.boxFormOpen.set(true);
        break;
      case 'delete':
        this.boxDeleteError.set(null);
        this.deletingBox.set(box);
        break;
    }
  }

  protected closeDeleteBox(): void {
    if (!this.boxDeleteBusy()) {
      this.deletingBox.set(null);
      this.boxDeleteError.set(null);
    }
  }

  protected withdrawAllInstead(box: SavingsBox): void {
    this.closeDeleteBox();
    this.onBoxAction(box, 'withdraw');
  }

  protected confirmDeleteBox(): void {
    const box = this.deletingBox();
    if (!box || this.boxDeleteBusy() || this.boxDeleteBlocked()) {
      return;
    }
    this.boxDeleteBusy.set(true);
    this.boxDeleteError.set(null);
    this.boxesApi.remove(box.id).subscribe({
      next: () => {
        this.boxDeleteBusy.set(false);
        this.deletingBox.set(null);
        this.loadBoxes();
        this.notices.toast('Caixinha excluída.');
      },
      error: (e: unknown) => {
        this.boxDeleteBusy.set(false);
        const problem = toProblem(e);
        if (problem.status === 404) {
          this.deletingBox.set(null);
          this.loadBoxes();
        } else {
          this.boxDeleteError.set(messageFor(problem));
        }
      },
    });
  }

  protected load(): void {
    this.loadBalances();
    this.loadBoxes();
    this.loading.set(true);
    this.loadError.set(null);
    this.api.list(this.showInactive()).subscribe({
      next: (list) => {
        this.accounts.set(list);
        this.loadInvoices(list);
        this.staleAt.set(this.freshness());
        this.loading.set(false);
      },
      error: (e: unknown) => {
        const problem = toProblem(e);
        this.loadError.set(messageFor(problem));
        this.loadOffline.set(isOfflineProblem(problem));
        this.loading.set(false);
      },
    });
  }

  protected sync(date: Date): string {
    return formatSyncedAt(date);
  }

  protected toggleInactive(event: Event): void {
    this.showInactive.set((event.target as HTMLInputElement).checked);
    this.load();
  }

  protected startCreate(): void {
    this.editing.set(null);
    this.cardBank.set(null);
    this.formKey.update((k) => k + 1);
    this.formOpen.set(true);
  }

  /** Atalho do formulário de cartão sem conta bancária: recomeça o formulário como conta bancária. */
  protected newBank(): void {
    this.startCreate();
  }

  protected startEdit(account: Account): void {
    this.cardBank.set(null);
    this.editing.set(account);
    this.formOpen.set(true);
  }

  protected closeForm(): void {
    this.formOpen.set(false);
    this.editing.set(null);
    this.cardBank.set(null);
  }

  protected onSaved(): void {
    const created = !this.editing();
    const card = this.cardBank() !== null || this.editing()?.type === 'CREDIT_CARD';
    this.closeForm();
    if (card && this.selected()) this.tab.set('cards');
    this.load();
    this.notices.toast(card ? (created ? 'Cartão cadastrado.' : 'Cartão atualizado.') : created ? 'Conta cadastrada.' : 'Conta atualizada.');
  }

  /** A ação "Transferir" por conta só existe onde há com quem trocar saldo e a conta pode ser origem. */
  protected canTransferFrom(account: Account): boolean {
    return canTransfer(account) && this.canTransferAny();
  }

  protected menuItemsFor(account: Account): ActionMenuItem[] {
    const items: ActionMenuItem[] = [{ id: 'edit', label: 'Editar', icon: 'edit' }];
    if (this.canTransferFrom(account)) {
      items.push({ id: 'transfer', label: 'Transferir', icon: 'transfer' });
    }
    if (this.canCreateBox(account)) {
      items.push({ id: 'box', label: 'Nova caixinha', icon: 'piggy' });
    }
    if (this.canAddCard(account)) {
      items.push({ id: 'card', label: 'Novo cartão de crédito', icon: 'card' });
    }
    items.push({
      id: 'toggle',
      label: account.active ? 'Inativar' : 'Reativar',
      icon: account.active ? 'close' : 'undo',
    });
    items.push({ id: 'delete', label: 'Excluir', icon: 'trash', tone: 'danger' });
    return items;
  }

  protected onMenuAction(account: Account, actionId: string): void {
    switch (actionId) {
      case 'edit':
        this.startEdit(account);
        break;
      case 'transfer':
        this.startTransfer(account);
        break;
      case 'box':
        this.startCreateBox(account);
        break;
      case 'card':
        this.startCreateCard(account);
        break;
      case 'toggle':
        this.toggleActive(account);
        break;
      case 'delete':
        this.askDelete(account);
        break;
    }
  }

  protected startTransfer(from?: Account): void {
    this.openTransfer('transfer', { from: from?.id ?? null });
  }

  private openTransfer(
    mode: TransferMode,
    places: { from?: number | null; to?: number | null; fromBox?: number | null; toBox?: number | null },
  ): void {
    this.transferMode.set(mode);
    this.transferFrom.set(places.from ?? null);
    this.transferTo.set(places.to ?? null);
    this.transferFromBox.set(places.fromBox ?? null);
    this.transferToBox.set(places.toBox ?? null);
    this.transferKey.update((k) => k + 1);
    this.transferOpen.set(true);
  }

  protected closeTransfer(): void {
    this.transferOpen.set(false);
    this.transferFrom.set(null);
  }

  /** Recarrega as contas e os saldos (a transferência muda o saldo das duas contas). */
  protected onTransferred(): void {
    const mode = this.transferMode();
    this.closeTransfer();
    this.load();
    this.notices.toast(mode === 'deposit' ? 'Dinheiro guardado.' : mode === 'withdraw' ? 'Dinheiro resgatado.' : 'Transferência registrada.');
  }

  protected cardsOf(bank: Account): Account[] {
    return this.accounts().filter((a) => a.bankAccountId === bank.id);
  }

  protected cardNames(bank: Account): string {
    return this.cardsOf(bank)
      .map((c) => c.name)
      .join(', ');
  }

  protected toggleActive(account: Account): void {
    this.message.set(null);
    if (account.active && this.cardsOf(account).length > 0) {
      this.confirming.set(account);
      return;
    }
    this.sendActive(account);
  }

  protected confirmInactivate(): void {
    const bank = this.confirming();
    this.confirming.set(null);
    if (bank) {
      this.sendActive(bank);
    }
  }

  private sendActive(account: Account): void {
    this.api
      .update(account.id, {
        name: account.name,
        type: account.type,
        closingDay: account.closingDay,
        dueDay: account.dueDay,
        ...(account.type === 'CHECKING' && account.holderType ? { holderType: account.holderType } : {}),
        ...(account.icon ? { icon: account.icon } : {}),
        ...(account.colorHex ? { colorHex: account.colorHex } : {}),
        ...(account.type === 'CREDIT_CARD' && account.bankAccountId ? { bankAccountId: account.bankAccountId } : {}),
        active: !account.active,
        version: account.version,
      })
      .subscribe({
        next: (updated) => {
          this.load();
          this.notices.toast(account.active ? 'Conta inativada.' : 'Conta reativada.', {
            undo: () => this.sendActive({ ...account, active: !account.active, version: updated.version }),
          });
        },
        error: (e: unknown) => this.message.set(messageFor(toProblem(e))),
      });
  }

  /** Consulta o uso da conta e abre a confirmação: nada é excluído sem o usuário confirmar. */
  protected askDelete(account: Account): void {
    if (this.usageLoading()) {
      return;
    }
    this.message.set(null);
    this.usageLoading.set(true);
    this.api.usage(account.id).subscribe({
      next: (usage) => {
        this.usageLoading.set(false);
        this.deleteError.set(null);
        this.deleting.set({ account, usage });
      },
      error: (e: unknown) => {
        this.usageLoading.set(false);
        const problem = toProblem(e);
        if (problem.status === 404) {
          this.load();
        }
        this.message.set(messageFor(problem));
      },
    });
  }

  protected closeDelete(): void {
    if (!this.deleteBusy()) {
      this.deleting.set(null);
      this.deleteError.set(null);
    }
  }

  protected inactivateInstead(account: Account): void {
    this.closeDelete();
    this.toggleActive(account);
  }

  protected confirmDelete(): void {
    const pending = this.deleting();
    if (!pending || this.deleteBusy() || this.deleteBlocked()) {
      return;
    }
    this.deleteBusy.set(true);
    this.deleteError.set(null);
    this.api.remove(pending.account.id).subscribe({
      next: () => {
        this.deleteBusy.set(false);
        this.deleting.set(null);
        this.load();
        this.notices.toast('Conta excluída.');
      },
      error: (e: unknown) => {
        this.deleteBusy.set(false);
        const problem = toProblem(e);
        if (problem.status === 404) {
          this.deleting.set(null);
          this.load();
          this.notices.toast('A conta já havia sido excluída.');
        } else if (problem.code === ERROR_CODES.accountInUse) {
          this.refreshUsage(pending.account, messageFor(problem));
        } else {
          this.deleteError.set(messageFor(problem));
        }
      },
    });
  }

  /** O servidor recusou: atualiza a prévia (mostra o bloqueio atual) e mantém o diálogo aberto. */
  private refreshUsage(account: Account, detail: string): void {
    this.api.usage(account.id).subscribe({
      next: (usage) => {
        this.deleting.set({ account, usage });
        this.deleteError.set(usage.canDelete ? detail : null);
      },
      error: () => this.deleteError.set(detail),
    });
  }
}
