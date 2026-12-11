import { NgTemplateOutlet } from '@angular/common';
import { Component, DestroyRef, OnInit, computed, effect, inject, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute } from '@angular/router';
import { type Observable, type Subscription, TimeoutError, timeout } from 'rxjs';
import type {
  CategoryType,
  GroupImpact,
  Transaction,
  TransactionGroupInput,
  TransactionStatus,
} from '@gefinc/core-models';
import { DATA_FRESHNESS, NoticeService, ReferenceData, TRANSACTIONS_PAGE_SIZE, TransactionsApi, formatSyncedAt, isOfflineProblem, messageFor, toProblem } from '../api';
import { ActionMenu, type ActionMenuItem } from '../action-menu/action-menu';
import { AccountBadge, type AccountLike } from '../accounts/account-badge';
import { AccountPicker } from '../accounts/account-picker';
import { transferableAccounts } from '../accounts/account-rules';
import { Icon } from '../icons/icon';
import { DateField } from '../date-field/date-field';
import { ConfirmDialog } from '../layout/confirm-dialog';
import { Sheet } from '../layout/sheet';
import { MoneyInput } from '../money-input/money-input';
import { MonthPicker } from '../month-picker/month-picker';
import { Select, type SelectOption } from '../select/select';
import { EmptyView, ErrorView, LoadingView } from '../state-views/state-views';
import { Viewport } from '../viewport/viewport';
import { currentMonth, formatBRL, isoToBR, todayIso } from '@gefinc/utils';
import { GroupForm } from './group-form';
import { incomeDateHint } from './income-hint';
import { OFFLINE_WRITES, PENDING_CHANGE, PENDING_MARKER } from './pending-marker';

type Panel =
  | { kind: 'pay'; tx: Transaction }
  | { kind: 'edit'; tx: Transaction }
  | { kind: 'amount'; tx: Transaction };

/**
 * Ações destrutivas que pedem confirmação num diálogo modal (nos dois formatos de tela). `impact` é nulo quando
 * não deu para consultá-lo: `offline` (sem conexão: a exclusão fica guardada para ser enviada depois) ou `slow`
 * (rede conectada que não respondeu a tempo: a exclusão é enviada agora e, se a rede falhar, guardada).
 */
type Confirming =
  | { kind: 'delete'; tx: Transaction; impact: GroupImpact | null; unavailable?: 'offline' | 'slow' }
  | { kind: 'end'; tx: Transaction };

const PAGE_SIZE = TRANSACTIONS_PAGE_SIZE;
const SEARCH_DEBOUNCE_MS = 300;
const MAX_DESCRIPTION_LENGTH = 120;

/** Quanto esperar o impacto da exclusão no app móvel antes de seguir sem ele (rede "conectada" que não responde). */
export const IMPACT_WAIT_MS = 3_000;

/** Tabela analítica de lançamentos por mês de vencimento, com filtros e ações (FR-018 a FR-027). */
/** Valores do filtro de status (`UPCOMING`/`OVERDUE` são pendentes separados pelo vencimento). */
const STATUS_FILTERS = ['PENDING', 'PAID', 'UPCOMING', 'OVERDUE'] as const;
type StatusFilter = (typeof STATUS_FILTERS)[number] | '';

/** Rótulos do aviso "Mostrando…" quando a tela abre filtrada (ex.: toque num quadro do painel). */
const STATUS_TITLES: Record<Exclude<StatusFilter, ''>, { expense: string; any: string }> = {
  PENDING: { expense: 'despesas pendentes', any: 'lançamentos pendentes' },
  PAID: { expense: 'despesas pagas', any: 'lançamentos pagos' },
  UPCOMING: { expense: 'despesas a pagar (a vencer)', any: 'lançamentos a vencer' },
  OVERDUE: { expense: 'despesas atrasadas', any: 'lançamentos atrasados' },
};

function statusQuery(value: StatusFilter): { status?: TransactionStatus; due?: 'OVERDUE' | 'UPCOMING' } {
  if (value === 'UPCOMING' || value === 'OVERDUE') {
    return { due: value };
  }
  return value ? { status: value } : {};
}

@Component({
  selector: 'gef-transactions-page',
  imports: [AccountBadge, AccountPicker, ActionMenu, ConfirmDialog, DateField, FormsModule, Icon, NgTemplateOutlet, EmptyView, ErrorView, GroupForm, LoadingView, MoneyInput, MonthPicker, Select, Sheet],
  template: `
    <section class="space-y-4">
      <header class="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
        <h1 class="text-title-lg font-bold">Lançamentos</h1>
        <div class="flex flex-col gap-3 md:flex-row md:items-center md:justify-end">
          @if (!periodActive()) {
            <gef-month-picker [(value)]="month" />
          }
          <div class="flex flex-wrap justify-end gap-3">
            @if (viewport.compact()) {
              <button type="button" class="gef-btn-secondary flex shrink-0 items-center gap-2 whitespace-nowrap" (click)="filtersOpen.set(true)">
                <gef-icon name="filter" [size]="18" />Filtros@if (activeFilters() > 0) {
                  ({{ activeFilters() }})
                }
              </button>
            }
            <button type="button" class="gef-btn-primary flex w-auto flex-1 basis-auto items-center justify-center gap-2 md:flex-none md:w-auto" (click)="openNew()">
              <gef-icon name="plus" [size]="18" />Novo lançamento
            </button>
          </div>
        </div>
      </header>
      @if (statusTitle(); as title) {
        <div
          class="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-gefinc-primary/40 bg-gefinc-primary/10 px-3 py-2 text-body-base font-semibold"
          data-testid="status-chip"
        >
          <span class="flex items-center gap-2"><gef-icon name="filter" [size]="16" />{{ title }}</span>
          <button type="button" class="gef-btn-sm" (click)="clearStatus()">Mostrar todos</button>
        </div>
      }

      @if (viewport.compact()) {
        <gef-sheet [heading]="editing() ? 'Editar lançamento' : 'Novo lançamento'" [open]="formOpen()" (closed)="closeForm()">
          @if (formOpen()) {
            <gef-group-form
              [showTitle]="false"
              [initial]="editInitial()"
              [editing]="editing()"
              (saved)="onCreated()"
              (cancelled)="closeForm()"
            />
          }
        </gef-sheet>
        <gef-sheet heading="Filtros" [open]="filtersOpen()" (closed)="filtersOpen.set(false)">
          @if (filtersOpen()) {
            <ng-container *ngTemplateOutlet="filtersTpl" />
            <button type="button" class="gef-btn-primary mt-4" (click)="filtersOpen.set(false)">Aplicar</button>
          }
        </gef-sheet>
      } @else {
        @if (formOpen()) {
          <gef-group-form [initial]="editInitial()" [editing]="editing()" (saved)="onCreated()" (cancelled)="closeForm()" />
        }
        <ng-container *ngTemplateOutlet="filtersTpl" />
      }

      <div class="relative">
        <gef-icon class="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-gefinc-muted" name="search" [size]="18" />
        <input
          type="search"
          class="gef-input pl-10"
          [class.pr-11]="searchInput().length > 0"
          maxlength="120"
          aria-label="Pesquisar por descrição"
          placeholder="Pesquisar por descrição…"
          [ngModel]="searchInput()"
          (ngModelChange)="onSearchInput($event)"
        />
        @if (searchInput().length > 0) {
          <button
            type="button"
            class="gef-icon-btn absolute right-0 top-1/2 -translate-y-1/2"
            aria-label="Limpar busca"
            (click)="clearSearch()"
          >
            <gef-icon name="close" [size]="16" />
          </button>
        }
      </div>

      <ng-template #filtersTpl>
        <div class="space-y-3">
          <div class="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <gef-select ariaLabel="Natureza" [options]="kindOptions" [ngModel]="kind()" (ngModelChange)="kind.set($event)" />
            <gef-select ariaLabel="Status" [options]="statusOptions()" [ngModel]="status()" (ngModelChange)="status.set($event)" />
            <gef-select ariaLabel="Conta" [options]="accountOptions()" [ngModel]="accountId()" (ngModelChange)="accountId.set(+$event)" />
            <gef-select ariaLabel="Categoria" [options]="categoryOptions()" [ngModel]="categoryId()" (ngModelChange)="categoryId.set(+$event)" />
          </div>
          <div
            class="grid grid-cols-1 items-end gap-3"
            [class]="periodActive() ? 'sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]' : 'sm:grid-cols-2'"
            role="group"
            aria-label="Período de vencimento"
          >
            <gef-date-field inputId="dateFrom" label="De" [ngModel]="dateFrom()" (ngModelChange)="dateFrom.set($event)" />
            <gef-date-field inputId="dateTo" label="Até" [ngModel]="dateTo()" (ngModelChange)="dateTo.set($event)" />
            @if (periodActive()) {
              <button type="button" class="gef-btn-secondary w-full sm:w-auto" (click)="clearPeriod()">Limpar período</button>
            }
          </div>
          @if (periodActive() && !periodError()) {
            <p class="text-caption text-gefinc-muted">Com um período escolhido, o mês acima não é usado.</p>
          }
        </div>
      </ng-template>

      @if (message(); as text) {
        <p class="gef-alert-error" role="alert">{{ text }}</p>
      }

      <ng-template #panelErrorTpl>
        @if (panelError(); as text) {
          <p id="panel-error" class="gef-field-error" role="alert">{{ text }}</p>
        }
      </ng-template>

      <ng-template #panelTpl let-p>
        @switch (p.kind) {
          @case ('pay') {
            @if (isIncome(p.tx) && isFuture(p.tx)) {
              <p>Antecipar o recebimento de <strong>{{ p.tx.description }}</strong>? O valor entra na conta agora e a receita deixa de ficar a receber até {{ br(p.tx.dueDate) }}.</p>
            } @else {
              <p>Registrar o {{ isIncome(p.tx) ? 'recebimento' : 'pagamento' }} de <strong>{{ p.tx.description }}</strong>?</p>
            }
            <div>
              <gef-date-field
                inputId="paymentDate"
                [label]="'Data do ' + (isIncome(p.tx) ? 'recebimento' : 'pagamento')"
                [describedBy]="panelError() ? 'panel-error' : null"
                [ngModel]="paymentDate"
                (ngModelChange)="paymentDate = $event; panelError.set(null)"
              />
            </div>
            @if (isStoreCredit(p.tx)) {
              <div data-field="paidFromAccountId">
                <gef-account-picker
                  label="Pagar com a conta"
                  placeholder="Escolha a conta…"
                  [accounts]="payerAccounts()"
                  emptyMessage="Cadastre uma conta bancária ou de dinheiro ativa para registrar o pagamento."
                  [ngModel]="paidFromAccountId()"
                  (ngModelChange)="paidFromAccountId.set($event); panelError.set(null)"
                />
              </div>
            }
            <ng-container *ngTemplateOutlet="panelErrorTpl" />
            <div class="flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
              <button type="button" class="gef-btn-secondary w-full sm:w-auto" (click)="panel.set(null)">Cancelar</button>
              <button type="button" class="gef-btn-primary sm:w-auto" (click)="confirmPay(p.tx)">Confirmar</button>
            </div>
          }
          @case ('edit') {
            <p>Editar <strong>{{ p.tx.description }}</strong></p>
            <div>
              <label class="gef-label" for="editDescription">Descrição</label>
              <input
                id="editDescription"
                type="text"
                maxlength="120"
                class="gef-input"
                [attr.aria-describedby]="panelError() ? 'panel-error' : null"
                [ngModel]="editDescription"
                (ngModelChange)="editDescription = $event; panelError.set(null)"
              />
              @if (p.tx.recurrenceType !== 'VARIABLE') {
                <p class="mt-1 text-caption text-gefinc-muted">A descrição é atualizada em todas as ocorrências deste lançamento.</p>
              }
            </div>
            @if (canEditFinancial(p.tx)) {
              <div class="grid gap-3 sm:grid-cols-2">
                <gef-money-input label="Valor" [ngModel]="editAmount()" (ngModelChange)="editAmount.set($event)" />
                @if (!isCard(p.tx)) {
                  <div>
                    <gef-date-field
                      inputId="editDue"
                      [label]="isIncome(p.tx) ? 'Data do recebimento' : 'Vencimento'"
                      [describedBy]="panelError() ? 'panel-error' : null"
                      [ngModel]="editDueDate"
                      (ngModelChange)="editDueDate = $event; panelError.set(null)"
                    />
                    @if (isIncome(p.tx) && editDueDate) {
                      <p class="mt-1 text-caption text-gefinc-muted" aria-live="polite">{{ incomeHint(editDueDate) }}</p>
                    }
                  </div>
                }
              </div>
            }
            <ng-container *ngTemplateOutlet="panelErrorTpl" />
            <div class="flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
              <button type="button" class="gef-btn-secondary w-full sm:w-auto" (click)="panel.set(null)">Cancelar</button>
              <button type="button" class="gef-btn-primary sm:w-auto" (click)="confirmEdit(p.tx)">Salvar</button>
            </div>
          }
          @case ('amount') {
            <p>
              Novo valor mensal de <strong>{{ p.tx.description }}</strong> a partir de
              {{ p.tx.dueDate.slice(0, 7) }} (meses anteriores e já pagos não mudam):
            </p>
            <gef-money-input label="Novo valor" [ngModel]="editAmount()" (ngModelChange)="editAmount.set($event)" />
            <ng-container *ngTemplateOutlet="panelErrorTpl" />
            <div class="flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
              <button type="button" class="gef-btn-secondary w-full sm:w-auto" (click)="panel.set(null)">Cancelar</button>
              <button type="button" class="gef-btn-primary sm:w-auto" (click)="confirmAmount(p.tx)">Aplicar</button>
            </div>
          }
        }
      </ng-template>
      @if (panel(); as p) {
        @if (viewport.compact()) {
          <gef-sheet heading="Ação no lançamento" [open]="true" (closed)="panel.set(null)">
            <div class="space-y-3"><ng-container *ngTemplateOutlet="panelTpl; context: { $implicit: p }" /></div>
          </gef-sheet>
        } @else {
          <div class="space-y-3 gef-card p-4" role="dialog" aria-label="Ação no lançamento">
            <ng-container *ngTemplateOutlet="panelTpl; context: { $implicit: p }" />
          </div>
        }
      }
      <gef-confirm-dialog
        [open]="!!confirming()"
        [heading]="confirming()?.kind === 'end' ? 'Encerrar lançamento' : 'Excluir lançamento'"
        [confirmLabel]="confirmLabel()"
        [busyLabel]="confirming()?.kind === 'end' ? 'Encerrando…' : 'Excluindo…'"
        [busy]="acting()"
        [error]="confirmError()"
        (confirmed)="confirmAction()"
        (cancelled)="closeConfirm()"
      >
        @if (confirming(); as c) {
          @if (c.kind === 'end') {
            <p>
              Encerrar <strong>{{ c.tx.description }}</strong> em {{ endMonthLabel(c.tx) }}? As ocorrências pendentes depois deste mês serão removidas; as já pagas e as anteriores
              permanecem.
            </p>
          } @else if (settlesByDate(c.tx) && c.tx.recurrenceType === 'VARIABLE') {
            <p>
              Excluir <strong>{{ c.tx.description }}</strong>?
              @if (c.tx.status === 'PAID') {
                O valor de <span class="financial-value">{{ money(c.tx.amount) }}</span> sai do saldo da conta.
              } @else {
                A receita ainda não entrou no saldo e será removida.
              }
            </p>
          } @else if (c.impact) {
            <p>
              Excluir <strong>{{ c.tx.description }}</strong>? Serão removidos {{ c.impact.pendingCount }} lançamento(s) pendente(s); {{ c.impact.paidCount }} já
              {{ isIncome(c.tx) ? 'recebido(s)' : 'pago(s)' }} serão preservados.
            </p>
          } @else {
            <p>
              Excluir <strong>{{ c.tx.description }}</strong>? Os lançamentos pendentes serão removidos; os já {{ isIncome(c.tx) ? 'recebidos' : 'pagos' }} serão preservados.
            </p>
          }
          @if (c.kind === 'delete' && !c.impact) {
            <p class="mt-2 text-caption text-gefinc-warning" data-testid="delete-offline-note">
              @if (c.unavailable === 'slow') {
                A conexão está lenta e não deu para calcular quantos lançamentos serão removidos. A exclusão será enviada agora; se a conexão falhar, será
                aplicada quando ela voltar.
              } @else {
                Sem conexão: não dá para calcular quantos lançamentos serão removidos. A exclusão será aplicada quando a conexão voltar.
              }
            </p>
          }
        }
      </gef-confirm-dialog>

      @if (loading()) {
        <gef-loading variant="list" message="Carregando lançamentos…" />
      } @else if (loadError()) {
        <gef-error [message]="loadError()!" [variant]="loadOffline() ? 'offline' : 'error'" (retry)="load()" />
      } @else if (periodError(); as text) {
        <p class="gef-alert-error" role="alert">{{ text }}</p>
      } @else if (items().length === 0) {
        <gef-empty icon="list" [title]="emptyTitle()" [hint]="emptyHint()">
          @if (searchQuery()) {
            <button type="button" class="gef-btn-secondary" (click)="clearSearch()">Limpar busca</button>
          } @else {
            <button type="button" class="gef-btn-secondary" (click)="openNew()">Novo lançamento</button>
          }
        </gef-empty>
      } @else if (cardList()) {
        <ul class="space-y-3 md:grid md:grid-cols-2 md:items-start md:gap-3 md:space-y-0">
          @for (tx of items(); track tx.id) {
            <li data-testid="transaction-card" class="gef-card p-4">
              <div class="flex flex-wrap items-start justify-between gap-x-3 gap-y-2">
                <div class="min-w-[9rem] flex-1 break-words">
                  <p class="font-semibold">{{ tx.description }}</p>
                  <p class="text-caption text-gefinc-muted">
                    {{ br(tx.dueDate) }}
                    @if (installmentLabel(tx) !== '—') {
                      · {{ installmentLabel(tx) }}
                    }
                  </p>
                  <p class="mt-1 flex items-center gap-2 text-caption text-gefinc-muted">
                    <span class="h-3 w-3 shrink-0 rounded-full" [style.background]="reference.category(tx.categoryId)?.colorHex" aria-hidden="true"></span>
                    {{ reference.category(tx.categoryId)?.name }}
                  </p>
                </div>
                <div class="shrink-0 text-right">
                  <p class="financial-value flex items-center justify-end gap-1 font-bold" [class.text-gefinc-primary]="isIncome(tx)" [class.text-gefinc-danger]="!isIncome(tx)" [attr.data-kind]="isIncome(tx) ? 'income' : 'expense'">
                    <gef-icon [name]="isIncome(tx) ? 'arrow-up' : 'arrow-down'" [size]="14" />{{ signed(tx) }}
                  </p>
                  <span class="inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-micro font-bold uppercase" [class]="badge(tx).css"><gef-icon [name]="badge(tx).icon" [size]="12" />{{ badge(tx).label }}</span>
                </div>
              </div>
              <!-- Conta em linha inteira: no celular o nome não fica espremido ao lado do valor. -->
              <gef-account-badge class="mt-2" [account]="accountOf(tx)" [showHolder]="false" />
              @if (tx.status === 'PAID' && tx.paidFromAccountId) {
                <p class="mt-1 text-caption text-gefinc-muted" data-testid="paid-from">Pago via {{ reference.accountName(tx.paidFromAccountId) }}</p>
              }
              @if (isLocal(tx)) {
                <p class="mt-2 border-t border-gefinc-border pt-2 text-caption text-gefinc-warning">Pendente de envio</p>
              } @else {
                <div class="mt-2 flex flex-wrap items-center justify-end gap-2 border-t border-gefinc-border pt-2">
                  @if (hasPendingChange(tx)) {
                    <span class="mr-auto"><ng-container *ngTemplateOutlet="pendingChangeTpl" /></span>
                  }
                  <ng-container *ngTemplateOutlet="actionsTpl; context: { $implicit: tx }" />
                </div>
              }
            </li>
          }
        </ul>
        <ng-container *ngTemplateOutlet="paginationTpl" />
      } @else {
        <div class="overflow-x-auto rounded-xl border border-gefinc-border">
          <table class="w-full text-left text-body-base">
            <thead class="bg-gefinc-surface text-caption uppercase text-gefinc-muted">
              <tr>
                <th class="px-3 py-3">Vencimento</th>
                <th class="px-3 py-3">Descrição</th>
                <th class="px-3 py-3">Categoria</th>
                <th class="px-3 py-3">Conta</th>
                <th class="px-3 py-3 text-right">Valor</th>
                <th class="px-3 py-3">Status</th>
                <th class="px-3 py-3 text-right">Ações</th>
              </tr>
            </thead>
            <tbody>
              @for (tx of items(); track tx.id) {
                <tr class="border-t border-gefinc-border">
                  <td class="whitespace-nowrap px-3 py-3">{{ br(tx.dueDate) }}</td>
                  <td class="min-w-40 px-3 py-3">
                    <span class="font-medium">{{ tx.description }}</span>
                    @if (installmentLabel(tx) !== '—') {
                      <span class="block text-caption text-gefinc-muted">{{ installmentLabel(tx) }}</span>
                    }
                  </td>
                  <td class="px-3 py-3">
                    <span class="flex items-center gap-2">
                      <span class="h-3 w-3 rounded-full" [style.background]="reference.category(tx.categoryId)?.colorHex" aria-hidden="true"></span>
                      {{ reference.category(tx.categoryId)?.name }}
                    </span>
                  </td>
                  <td class="max-w-52 px-3 py-3">
                    <gef-account-badge [account]="accountOf(tx)" [showHolder]="false" />
                    @if (tx.status === 'PAID' && tx.paidFromAccountId) {
                      <p class="mt-0.5 text-caption text-gefinc-muted" data-testid="paid-from">Pago via {{ reference.accountName(tx.paidFromAccountId) }}</p>
                    }
                  </td>
                  <td class="financial-value whitespace-nowrap px-3 py-3 text-right" [class.text-gefinc-primary]="isIncome(tx)" [class.text-gefinc-danger]="!isIncome(tx)" [attr.data-kind]="isIncome(tx) ? 'income' : 'expense'">
                    <span class="inline-flex items-center justify-end gap-1"><gef-icon [name]="isIncome(tx) ? 'arrow-up' : 'arrow-down'" [size]="14" />{{ signed(tx) }}</span>
                  </td>
                  <td class="px-3 py-3">
                    <span class="inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-micro font-bold uppercase" [class]="badge(tx).css"><gef-icon [name]="badge(tx).icon" [size]="12" />{{ badge(tx).label }}</span>
                  </td>
                  <td class="px-3 py-2"><div class="flex flex-wrap justify-end gap-2">
                    @if (isLocal(tx)) {
                      <span class="text-caption text-gefinc-warning">Pendente de envio</span>
                    } @else {
                      @if (hasPendingChange(tx)) {
                        <ng-container *ngTemplateOutlet="pendingChangeTpl" />
                      }
                      <ng-container *ngTemplateOutlet="actionsTpl; context: { $implicit: tx }" />
                    }
                  </div></td>
                </tr>
              }
            </tbody>
          </table>
        </div>
        <ng-container *ngTemplateOutlet="paginationTpl" />
      }
      <ng-template #pendingChangeTpl>
        <span class="inline-flex items-center gap-1 text-caption text-gefinc-warning" data-testid="pending-change"><gef-icon name="clock" [size]="12" />Pendente de envio</span>
      </ng-template>
      <ng-template #actionsTpl let-tx>
        <gef-action-menu
          [label]="'Ações para ' + tx.description"
          [heading]="tx.description"
          [items]="menuItemsFor(tx)"
          (selected)="onMenuAction(tx, $event)"
        />
      </ng-template>
      <ng-template #paginationTpl>
        <nav class="flex flex-wrap items-center justify-between gap-2 text-body-base text-gefinc-muted" aria-label="Paginação">
          <span class="whitespace-nowrap">{{ total() }} lançamento(s)</span>
          <span class="flex gap-3">
            <button type="button" class="gef-btn-secondary" [disabled]="page() === 0" (click)="goTo(page() - 1)">Anterior</button>
            <button type="button" class="gef-btn-secondary" [disabled]="(page() + 1) * pageSize >= total()" (click)="goTo(page() + 1)">Próxima</button>
          </span>
        </nav>
      </ng-template>
    </section>
  `,
})
export class TransactionsPage implements OnInit {
  private readonly api = inject(TransactionsApi);
  private readonly notices = inject(NoticeService);
  protected readonly reference = inject(ReferenceData);
  protected readonly viewport = inject(Viewport);
  /** Cartões no celular, no tablet e no notebook pequeno; tabela só em tela larga (1280 px ou mais). */
  protected cardList(): boolean {
    return this.viewport.compact() || (this.viewport.cards?.() ?? false);
  }
  protected readonly isLocal = inject(PENDING_MARKER);
  protected readonly hasPendingChange = inject(PENDING_CHANGE);
  private readonly offlineWrites = inject(OFFLINE_WRITES);
  private readonly route = inject(ActivatedRoute, { optional: true });
  private readonly freshness = inject(DATA_FRESHNESS);

  protected readonly pageSize = PAGE_SIZE;
  /** Filtros iniciais vindos da rota (ex.: toque em um lembrete): `month`, `status` e `kind`. */
  private readonly initial = this.route?.snapshot.queryParamMap;
  private readonly initialMonth = this.initial?.get('month') ?? '';
  private readonly initialKind = this.initial?.get('kind') ?? '';
  private readonly initialStatus = this.initial?.get('status') ?? '';
  protected readonly month = signal(/^\d{4}-(0[1-9]|1[0-2])$/.test(this.initialMonth) ? this.initialMonth : currentMonth());
  protected readonly kind = signal<CategoryType | ''>(this.initialKind === 'EXPENSE' || this.initialKind === 'INCOME' ? this.initialKind : '');
  /** Filtro de status da tela: além de pendente e pago, "a vencer" e "atrasado" (pendentes separados pelo vencimento). */
  protected readonly status = signal<StatusFilter>(
    (STATUS_FILTERS as readonly string[]).includes(this.initialStatus) ? (this.initialStatus as StatusFilter) : '',
  );
  protected readonly accountId = signal(0);
  protected readonly categoryId = signal(0);
  /** Período de vencimento (`AAAA-MM-DD`, inclusivo); vazio é sem limite. Com algum limite preenchido, o mês não é usado. */
  protected readonly dateFrom = signal('');
  protected readonly dateTo = signal('');
  protected readonly searchInput = signal('');
  protected readonly searchQuery = signal('');
  protected readonly periodActive = computed(() => this.dateFrom() !== '' || this.dateTo() !== '');
  protected readonly periodError = computed(() =>
    this.dateFrom() && this.dateTo() && this.dateFrom() > this.dateTo() ? 'A data inicial não pode ser após a final.' : null,
  );
  protected readonly page = signal(0);

  protected readonly items = signal<Transaction[]>([]);
  protected readonly total = signal(0);
  protected readonly loading = signal(true);
  protected readonly loadError = signal<string | null>(null);
  /** O erro é falta de conexão (e não uma falha do servidor): a tela mostra o aviso de "Sem conexão". */
  protected readonly loadOffline = signal(false);
  /** De quando é a lista, se veio da cópia local do aparelho (`null`: do servidor). */
  private readonly staleAt = signal<Date | null>(null);
  protected readonly emptyTitle = computed(() => {
    const since = this.staleAt();
    if (since) {
      return `Nenhum lançamento na última sincronização (${formatSyncedAt(since)})`;
    }
    if (this.searchQuery()) {
      return 'Nenhum lançamento encontrado';
    }
    return this.periodActive() ? 'Nenhum lançamento no período' : 'Nenhum lançamento neste mês';
  });
  protected readonly emptyHint = computed(() => {
    if (this.staleAt()) {
      return 'Estes são os dados salvos neste aparelho; podem estar desatualizados. Conecte-se para atualizar.';
    }
    const q = this.searchQuery();
    if (q) {
      return `Nenhum lançamento corresponde a "${q}".`;
    }
    return this.periodActive() ? 'Cadastre um lançamento ou ajuste o período.' : 'Cadastre um lançamento ou escolha outro mês.';
  });
  protected readonly message = signal<string | null>(null);
  protected readonly formOpen = signal(false);
  /** Edição completa aberta no formulário de lançamento (dados atuais e versão do lançamento). */
  protected readonly editInitial = signal<TransactionGroupInput | null>(null);
  protected readonly editing = signal<{ groupId: number; version: number; paid: boolean } | null>(null);
  protected readonly filtersOpen = signal(false);
  protected readonly kindOptions: SelectOption[] = [
    { value: '', label: 'Receitas e despesas' },
    { value: 'EXPENSE', label: 'Despesas' },
    { value: 'INCOME', label: 'Receitas' },
  ];
  protected readonly statusOptions = computed<SelectOption[]>(() => {
    const income = this.kind() === 'INCOME';
    return [
      { value: '', label: 'Todos os status' },
      { value: 'PENDING', label: income ? 'A receber' : 'Pendentes (todos)' },
      ...(income
        ? []
        : [
            { value: 'UPCOMING', label: 'A pagar (a vencer)' },
            { value: 'OVERDUE', label: 'Atrasados' },
          ]),
      { value: 'PAID', label: income ? 'Recebidas' : 'Pagos' },
    ];
  });
  protected readonly accountOptions = computed<SelectOption[]>(() => [
    { value: 0, label: 'Todas as contas' },
    ...this.reference.accounts().map((a) => ({ value: a.id, label: a.name })),
  ]);
  protected readonly categoryOptions = computed<SelectOption[]>(() => [
    { value: 0, label: 'Todas as categorias' },
    ...this.reference.categories().map((c) => ({ value: c.id, label: c.name })),
  ]);
  protected readonly activeFilters = computed(
    () => [this.kind() !== '', this.status() !== '', this.accountId() !== 0, this.categoryId() !== 0, this.periodActive()].filter(Boolean).length,
  );
  protected readonly panel = signal<Panel | null>(null);
  /** Ação do painel em andamento: toques repetidos não registram a operação de novo. */
  protected readonly acting = signal(false);
  protected readonly confirming = signal<Confirming | null>(null);
  protected readonly confirmError = signal<string | null>(null);

  /** Aviso das ações do painel (pagar, editar, novo valor): aparece dentro do painel, pois o aviso da página fica atrás do fundo do painel. */
  protected readonly panelError = signal<string | null>(null);
  protected paymentDate = todayIso();
  protected readonly paidFromAccountId = signal<number | null>(null);
  protected readonly payerAccounts = computed(() => transferableAccounts(this.reference.accounts()));
  protected editDescription = '';
  protected editDueDate = '';
  protected readonly editAmount = signal<string | null>(null);

  private searchTimer: ReturnType<typeof setTimeout> | null = null;
  private loadSub: Subscription | null = null;
  private loadSeq = 0;

  private readonly incomeIds = computed(
    () => new Set(this.reference.categories().filter((c) => c.type === 'INCOME').map((c) => c.id)),
  );

  constructor() {
    inject(DestroyRef).onDestroy(() => {
      this.clearSearchTimer();
      this.loadSub?.unsubscribe();
    });
    // Qualquer mudança de mês, busca ou filtro volta à primeira página e recarrega.
    effect(() => {
      this.month();
      this.kind();
      this.status();
      this.accountId();
      this.categoryId();
      this.dateFrom();
      this.dateTo();
      this.searchQuery();
      untracked(() => {
        this.page.set(0);
        this.load();
      });
    });
    // Conflito de edição entre dispositivos: recarrega com a versão mais recente.
    effect(() => {
      if (this.notices.staleVersionCount() > 0 || this.notices.dataChangedCount() > 0) {
        untracked(() => this.load());
      }
    });
  }

  ngOnInit(): void {
    this.reference.refresh();
  }

  /** Texto do aviso de status ativo: "Despesas atrasadas", "Receitas a receber"… */
  protected statusTitle(): string {
    const status = this.status();
    if (!status) {
      return '';
    }
    const kind = this.kind();
    if (kind === 'INCOME') {
      return status === 'PAID' ? 'Mostrando: receitas recebidas' : 'Mostrando: receitas a receber';
    }
    return `Mostrando: ${STATUS_TITLES[status][kind === 'EXPENSE' ? 'expense' : 'any']}`;
  }

  protected clearStatus(): void {
    this.status.set('');
    this.kind.set('');
  }

  /** Limpa o período e volta ao mês atual. */
  protected clearPeriod(): void {
    this.dateFrom.set('');
    this.dateTo.set('');
    this.month.set(currentMonth());
  }

  protected onSearchInput(value: string): void {
    this.searchInput.set(value);
    this.clearSearchTimer();
    const trimmed = value.trim();
    if (trimmed === this.searchQuery()) {
      return;
    }
    this.searchTimer = setTimeout(() => {
      this.searchTimer = null;
      this.searchQuery.set(trimmed);
    }, SEARCH_DEBOUNCE_MS);
  }

  protected clearSearch(): void {
    this.clearSearchTimer();
    this.searchInput.set('');
    this.searchQuery.set('');
  }

  private clearSearchTimer(): void {
    if (this.searchTimer !== null) {
      clearTimeout(this.searchTimer);
      this.searchTimer = null;
    }
  }

  protected load(): void {
    this.loadSub?.unsubscribe();
    this.loadSub = null;
    if (this.periodError()) {
      // Período invertido: a tela avisa em vez de chamar o servidor.
      this.loading.set(false);
      this.loadError.set(null);
      this.items.set([]);
      this.total.set(0);
      return;
    }
    this.loading.set(true);
    this.loadError.set(null);
    const seq = ++this.loadSeq;
    this.loadSub = this.api
      .list({
        month: this.periodActive() ? undefined : this.month(),
        dateFrom: this.dateFrom() || undefined,
        dateTo: this.dateTo() || undefined,
        kind: this.kind() || undefined,
        ...statusQuery(this.status()),
        accountId: this.accountId() || undefined,
        categoryId: this.categoryId() || undefined,
        q: this.searchQuery() || undefined,
        page: this.page(),
        size: PAGE_SIZE,
      })
      .subscribe({
        next: (result) => {
          if (seq !== this.loadSeq) {
            return;
          }
          this.items.set(result.content);
          this.total.set(result.totalElements);
          this.staleAt.set(this.freshness());
          this.loading.set(false);
        },
        error: (e: unknown) => {
          if (seq !== this.loadSeq) {
            return;
          }
          const problem = toProblem(e);
          this.loadError.set(messageFor(problem));
          this.loadOffline.set(isOfflineProblem(problem));
          this.loading.set(false);
        },
      });
  }

  protected goTo(page: number): void {
    this.page.set(page);
    this.load();
  }

  protected onCreated(): void {
    const edited = this.editing() !== null;
    this.closeForm();
    this.load();
    this.notices.toast(edited ? 'Lançamento atualizado.' : 'Lançamento registrado.');
  }

  protected openNew(): void {
    this.editInitial.set(null);
    this.editing.set(null);
    this.formOpen.set(true);
  }

  protected closeForm(): void {
    this.formOpen.set(false);
    this.editInitial.set(null);
    this.editing.set(null);
  }

  /** Abre o formulário completo já preenchido com o lançamento, para mudar o que quiser (como relançar). */
  protected openEditAll(tx: Transaction): void {
    this.api.getGroup(tx.groupId).subscribe({
      next: (group) => {
        const first = group.transactions[0];
        this.formOpen.set(false);
        this.editInitial.set({
          description: group.description,
          recurrenceType: group.recurrenceType,
          totalAmount: group.totalAmount,
          ...(group.recurrenceType === 'INSTALLMENT' ? { totalInstallments: group.totalInstallments } : {}),
          accountId: group.accountId,
          categoryId: group.categoryId,
          purchaseDate: group.purchaseDate,
          ...(first ? { firstDueDate: first.dueDate } : {}),
        });
        this.editing.set({ groupId: group.id, version: group.version, paid: first?.status === 'PAID' });
        // Fecha e reabre (no próximo ciclo) para o formulário nascer com os dados do lançamento.
        setTimeout(() => {
          this.formOpen.set(true);
          if (!this.viewport.compact() && typeof document !== 'undefined') {
            setTimeout(() => document.querySelector('gef-group-form')?.scrollIntoView?.({ behavior: 'smooth', block: 'start' }));
          }
        });
      },
      error: (e: unknown) => this.message.set(messageFor(toProblem(e))),
    });
  }

  protected br(iso: string): string {
    return isoToBR(iso);
  }

  protected money(value: string): string {
    return formatBRL(value);
  }

  protected isCard(tx: Transaction): boolean {
    return this.reference.accounts().find((a) => a.id === tx.accountId)?.type === 'CREDIT_CARD';
  }

  protected isStoreCredit(tx: Transaction): boolean {
    return this.reference.accounts().find((a) => a.id === tx.accountId)?.type === 'STORE_CREDIT';
  }

  /** Conta do lançamento para o selo; sem a conta carregada ainda mostra um traço. */
  protected accountOf(tx: Transaction): AccountLike {
    return this.reference.account(tx.accountId) ?? { name: '—', type: 'CHECKING' };
  }

  protected isIncome(tx: Transaction): boolean {
    return this.incomeIds().has(tx.categoryId);
  }

  protected incomeHint(date: string): string {
    return incomeDateHint(date, todayIso());
  }

  protected isFuture(tx: Transaction): boolean {
    return tx.dueDate > todayIso();
  }

  /** Receber só vale para receita ainda pendente (futura); "Antecipar" enquanto a data não chegou. */
  protected payLabel(tx: Transaction): string {
    if (!this.isIncome(tx)) {
      return 'Pagar';
    }
    if (this.isCard(tx)) {
      return 'Receber';
    }
    return this.isFuture(tx) ? 'Antecipar recebimento' : 'Receber';
  }

  /** Receita liquidada pela data: só a receita fora de cartão. Em cartão (legado) vale a regra de despesa. */
  protected settlesByDate(tx: Transaction): boolean {
    return this.isIncome(tx) && !this.isCard(tx) && !this.isStoreCredit(tx);
  }

  /** Despesa (e receita legada em cartão) só edita valor/vencimento pendente; receita fora de cartão também depois de recebida. */
  protected canEditFinancial(tx: Transaction): boolean {
    return this.settlesByDate(tx) || tx.status === 'PENDING';
  }

  /** Receita já na conta (data de hoje ou anterior) não volta a pendente: só a antecipada (data futura) desfaz. */
  protected canUndo(tx: Transaction): boolean {
    return tx.status === 'PAID' && (!this.settlesByDate(tx) || this.isFuture(tx));
  }

  protected menuItemsFor(tx: Transaction): ActionMenuItem[] {
    const actions: ActionMenuItem[] = [];
    if (tx.status === 'PENDING') {
      actions.push({ id: 'pay', label: this.payLabel(tx), icon: 'check', tone: 'primary' });
    }
    actions.push({ id: 'editAll', label: 'Editar', icon: 'edit' });
    if (tx.recurrenceType !== 'VARIABLE') {
      actions.push({ id: 'edit', label: 'Editar só este mês', icon: 'edit' });
    }
    if (this.canUndo(tx)) {
      actions.push({ id: 'unpay', label: 'Desfazer', icon: 'undo' });
    }
    if (tx.recurrenceType === 'FIXED' && tx.status === 'PENDING') {
      actions.push({ id: 'amount', label: 'Alterar valor daqui', icon: 'edit' });
      actions.push({ id: 'end', label: 'Encerrar aqui', icon: 'close' });
    }
    actions.push({ id: 'delete', label: 'Excluir', icon: 'trash', tone: 'danger' });
    return actions;
  }

  protected onMenuAction(tx: Transaction, actionId: string): void {
    switch (actionId) {
      case 'pay':
        this.openPay(tx);
        break;
      case 'editAll':
        this.openEditAll(tx);
        break;
      case 'edit':
        this.openEdit(tx);
        break;
      case 'unpay':
        this.unpay(tx);
        break;
      case 'amount':
        this.openAmount(tx);
        break;
      case 'end':
        this.askEnd(tx);
        break;
      case 'delete':
        this.openDelete(tx);
        break;
    }
  }

  protected installmentLabel(tx: Transaction): string {
    if (tx.recurrenceType === 'INSTALLMENT') {
      return `${tx.installmentNumber}/${tx.totalInstallments}`;
    }
    return tx.recurrenceType === 'FIXED' ? 'Fixo' : '—';
  }

  /** Selo de status conforme o manual de identidade visual (pendente, pago, vencido). */
  protected badge(tx: Transaction): { label: string; css: string; icon: string } {
    const income = this.isIncome(tx);
    if (tx.status === 'PAID') {
      return { label: income ? 'Recebido' : 'Pago', icon: 'check', css: 'border-gefinc-primary/25 bg-gefinc-primary/10 text-gefinc-primary' };
    }
    if (tx.overdue && !income) {
      return { label: 'Vencido', icon: 'alert', css: 'border-gefinc-danger/25 bg-gefinc-danger/10 text-gefinc-danger' };
    }
    return { label: income ? 'A receber' : 'Pendente', icon: 'clock', css: 'border-gefinc-warning/25 bg-gefinc-warning/10 text-gefinc-warning' };
  }

  /** Valor com sinal: receita com "+" e despesa com "−", para não depender só da cor. */
  protected signed(tx: Transaction): string {
    return `${this.isIncome(tx) ? '+' : '\u2212'} ${this.money(tx.amount)}`;
  }

  protected openPay(tx: Transaction): void {
    this.paymentDate = todayIso();
    const payers = this.payerAccounts();
    this.paidFromAccountId.set(this.isStoreCredit(tx) && payers.length === 1 ? payers[0].id : null);
    this.panelError.set(null);
    this.panel.set({ kind: 'pay', tx });
  }

  protected openEdit(tx: Transaction): void {
    this.editDescription = tx.description;
    this.editAmount.set(tx.amount);
    this.editDueDate = tx.dueDate;
    this.panelError.set(null);
    this.panel.set({ kind: 'edit', tx });
  }

  protected openAmount(tx: Transaction): void {
    this.editAmount.set(tx.amount);
    this.panelError.set(null);
    this.panel.set({ kind: 'amount', tx });
  }

  protected openDelete(tx: Transaction): void {
    const impact$ = this.offlineWrites ? this.api.groupImpact(tx.groupId).pipe(timeout({ first: IMPACT_WAIT_MS })) : this.api.groupImpact(tx.groupId);
    impact$.subscribe({
      next: (impact) => {
        this.confirmError.set(null);
        this.confirming.set({ kind: 'delete', tx, impact });
      },
      error: (e: unknown) => {
        // App móvel: sem conexão (ou rede que não responde) a exclusão ainda é possível, sem o impacto calculado;
        // fica guardada e o servidor a aplica ao reconectar, preservando o que já foi pago.
        if (this.offlineWrites && (e instanceof TimeoutError || isOfflineProblem(toProblem(e)))) {
          this.confirmError.set(null);
          this.confirming.set({ kind: 'delete', tx, impact: null, unavailable: e instanceof TimeoutError ? 'slow' : 'offline' });
          return;
        }
        this.message.set(messageFor(toProblem(e)));
      },
    });
  }

  protected confirmPay(tx: Transaction): void {
    const income = this.isIncome(tx);
    if (!this.paymentDate) {
      this.panelError.set('Informe uma data válida (dd/mm/aaaa).');
      return;
    }
    const storeCredit = this.isStoreCredit(tx);
    const paidFrom = storeCredit ? this.paidFromAccountId() : null;
    if (storeCredit && !paidFrom) {
      this.panelError.set('Escolha de qual conta o pagamento saiu.');
      return;
    }
    this.run(
      this.api.pay(tx.id, this.paymentDate, undefined, paidFrom ?? undefined),
      income ? 'Recebimento registrado.' : 'Pagamento registrado.',
      () => this.unpay(tx, false),
    );
  }

  protected unpay(tx: Transaction, announce = true): void {
    this.run(this.api.unpay(tx.id), announce ? (this.isIncome(tx) ? 'Recebimento desfeito.' : 'Pagamento desfeito.') : undefined);
  }

  protected confirmEdit(tx: Transaction): void {
    const description = this.editDescription.trim();
    if (!description) {
      this.panelError.set('Informe a descrição.');
      return;
    }
    if (description.length > MAX_DESCRIPTION_LENGTH) {
      this.panelError.set('Descrição muito longa.');
      return;
    }
    const financial = this.canEditFinancial(tx);
    const amount = financial ? this.editAmount() : null;
    if (financial && !amount) {
      return;
    }
    if (financial && !this.isCard(tx) && !this.editDueDate) {
      this.panelError.set('Informe uma data válida (dd/mm/aaaa).');
      return;
    }
    this.run(
      this.api.patch(tx.id, {
        description,
        ...(financial && amount ? { amount } : {}),
        ...(financial && !this.isCard(tx) ? { dueDate: this.editDueDate } : {}),
        version: tx.version,
      }),
      'Lançamento atualizado.',
    );
  }

  protected confirmAmount(tx: Transaction): void {
    const amount = this.editAmount();
    if (amount) {
      this.run(this.api.changeAmount(tx.groupId, tx.dueDate.slice(0, 7), amount), 'Valor atualizado.');
    }
  }

  protected askEnd(tx: Transaction): void {
    this.confirmError.set(null);
    this.confirming.set({ kind: 'end', tx });
  }

  protected endMonthLabel(tx: Transaction): string {
    const [year, month] = tx.dueDate.slice(0, 7).split('-');
    return `${month}/${year}`;
  }

  protected confirmLabel(): string {
    const c = this.confirming();
    if (!c) {
      return 'Excluir';
    }
    return c.kind === 'end' ? 'Encerrar lançamento' : `Excluir "${c.tx.description}"`;
  }

  protected closeConfirm(): void {
    if (!this.acting()) {
      this.confirming.set(null);
      this.confirmError.set(null);
    }
  }

  protected confirmAction(): void {
    const c = this.confirming();
    if (!c || this.acting()) {
      return;
    }
    this.acting.set(true);
    this.confirmError.set(null);
    const request: Observable<unknown> = c.kind === 'end' ? this.api.endGroup(c.tx.groupId, c.tx.dueDate.slice(0, 7)) : this.api.deleteGroup(c.tx.groupId);
    request.subscribe({
      next: (result) => {
        this.acting.set(false);
        this.confirming.set(null);
        this.load();
        // `true` na exclusão: só foi guardada (sem conexão); o texto diz o que de fato aconteceu.
        this.notices.toast(
          c.kind === 'end'
            ? 'Lançamento encerrado.'
            : result === true
              ? 'Exclusão registrada. Será aplicada quando a conexão voltar.'
              : 'Lançamento excluído.',
        );
      },
      error: (e: unknown) => {
        this.acting.set(false);
        this.confirmError.set(messageFor(toProblem(e)));
      },
    });
  }

  private run(
    request: { subscribe: (observer: { next: () => void; error: (e: unknown) => void }) => unknown },
    success?: string,
    undo?: () => void,
  ): void {
    if (this.acting()) {
      return;
    }
    this.acting.set(true);
    this.message.set(null);
    this.panelError.set(null);
    request.subscribe({
      next: () => {
        this.acting.set(false);
        this.panel.set(null);
        this.load();
        if (success) {
          this.notices.toast(success, { undo });
        }
      },
      error: (e: unknown) => {
        this.acting.set(false);
        // com o painel aberto o erro fica dentro dele (o da página estaria atrás do fundo do painel)
        const text = messageFor(toProblem(e));
        if (this.panel()) {
          this.panelError.set(text);
        } else {
          this.message.set(text);
        }
      },
    });
  }
}
