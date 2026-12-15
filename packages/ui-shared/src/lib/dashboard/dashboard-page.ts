import { DOCUMENT } from '@angular/common';
import { Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { Balances, Dashboard } from '@gefinc/core-models';
import { BalancesApi, DATA_FRESHNESS, DashboardApi, NoticeService, ReferenceData, formatSyncedAt, isOfflineProblem, messageFor, toProblem } from '../api';
import { BalancePanel } from '../balances/balance-panel';
import { CardBars } from '../charts/card-bars';
import { Icon } from '../icons/icon';
import { CategoryDonut } from '../charts/category-donut';
import { ChartSlice } from '../charts/chart-slice';
import { APP_PATHS } from '../layout/app-paths';
import { accountImage } from '../accounts/bank-logos';
import { MonthPicker } from '../month-picker/month-picker';
import { EmptyView, ErrorView, LoadingView } from '../state-views/state-views';
import { currentMonth, formatBRL, fromCents, toCents } from '@gefinc/utils';

const CARD_COLORS = ['#ff5a36', '#ff9a3c', '#ffcfb8', '#f59e0b', '#f43f5e'];

/** Painel: saldo das contas (global, até hoje) e, por data de vencimento do mês, indicadores, gastos por categoria e distribuição por cartão (FR-029, FR-030). */
@Component({
  selector: 'gef-dashboard-page',
  imports: [BalancePanel, Icon, CardBars, CategoryDonut, EmptyView, ErrorView, LoadingView, MonthPicker, RouterLink],
  template: `
    <section class="space-y-6">
      <header class="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <h1 class="text-title-lg font-bold">Painel do mês</h1>
        <gef-month-picker [(value)]="month" />
      </header>

      @if (balancesLoading()) {
        <div role="status" aria-live="polite">
          <div class="gef-skeleton h-28" aria-hidden="true"></div>
          <span class="sr-only">Carregando o saldo…</span>
        </div>
      } @else if (balancesError()) {
        <div class="gef-alert-error flex flex-wrap items-center justify-between gap-3" role="alert" data-testid="balances-error">
          <span>{{ balancesError() }}</span>
          <button type="button" class="gef-btn-secondary" (click)="loadBalances()">Tentar novamente</button>
        </div>
      } @else if (balances(); as b) {
        <gef-balance-panel [data]="b" [accounts]="accounts()" />
      }

      <section class="space-y-3" aria-labelledby="month-heading">
        <h2 id="month-heading" class="text-title-md font-semibold">Neste mês</h2>
        <p class="-mt-2 text-caption text-gefinc-muted">Toque em um quadro para ver os lançamentos.</p>
        @if (loading()) {
          <gef-loading variant="cards" message="Carregando o painel…" />
        } @else if (error()) {
          <gef-error [message]="error()!" [variant]="offline() ? 'offline' : 'error'" (retry)="load()" />
        } @else if (data(); as d) {
          @if (isEmpty(d)) {
            <gef-empty icon="dashboard" [title]="emptyTitle()" [hint]="emptyHint()">
              <a class="gef-btn-secondary inline-block" [routerLink]="paths.transactions">Ir para lançamentos</a>
            </gef-empty>
          } @else {
            <div class="grid grid-cols-2 gap-2 sm:grid-cols-4">
              <a class="gef-kpi gef-kpi-link gef-card p-3" data-indicator="to-due" [routerLink]="paths.transactions" [queryParams]="{ month: month(), kind: 'EXPENSE', status: 'UPCOMING' }">
                <p class="flex items-center gap-1.5 text-caption text-gefinc-muted"><gef-icon name="clock" [size]="14" />A pagar</p>
                <p class="financial-value text-title-md font-extrabold text-gefinc-warning">{{ money(d.totalToDue) }}</p>
              </a>
              <a class="gef-kpi gef-kpi-link gef-card p-3" data-indicator="paid" [routerLink]="paths.transactions" [queryParams]="{ month: month(), kind: 'EXPENSE', status: 'PAID' }">
                <p class="flex items-center gap-1.5 text-caption text-gefinc-muted"><gef-icon name="check" [size]="14" />Pago</p>
                <p class="financial-value text-title-md font-extrabold text-gefinc-primary">{{ money(d.totalPaid) }}</p>
              </a>
              <a class="gef-kpi gef-kpi-link gef-card p-3" [class.border-gefinc-danger]="d.overdueTotal !== '0.00'" data-indicator="overdue" [routerLink]="paths.transactions" [queryParams]="{ month: month(), kind: 'EXPENSE', status: 'OVERDUE' }">
                <p class="flex items-center gap-1.5 text-caption text-gefinc-muted"><gef-icon name="alert" [size]="14" />Atrasado</p>
                <p class="financial-value text-title-md font-extrabold" [class.text-gefinc-danger]="d.overdueTotal !== '0.00'">{{ money(d.overdueTotal) }}</p>
              </a>
              <a class="gef-kpi gef-kpi-link gef-card p-3" data-indicator="to-receive" [routerLink]="paths.transactions" [queryParams]="{ month: month(), kind: 'INCOME', status: 'PENDING' }">
                <p class="flex items-center gap-1.5 text-caption text-gefinc-muted"><gef-icon name="arrow-up" [size]="14" />A receber</p>
                <p class="financial-value text-title-md font-extrabold">{{ money(toReceive(d)) }}</p>
              </a>
            </div>
            <div class="flex flex-wrap items-center justify-between gap-2">
              <p class="text-caption text-gefinc-muted" data-indicator="total-month">
                Total do mês <span class="financial-value font-semibold text-gefinc-text">{{ money(d.totalMonth) }}</span>
              </p>
              @if (paths.compare; as compare) {
                <a class="gef-btn-secondary gef-btn-inline" data-testid="compare-link" [routerLink]="compare" [queryParams]="{ b: month() }">
                  <gef-icon name="cashflow" [size]="16" />Comparar com o mês anterior
                </a>
              }
            </div>

              <div class="grid gap-6 lg:grid-cols-2">
                <div class="gef-card p-4">
                  <h2 class="mb-3 text-title-md font-semibold">Gastos por categoria</h2>
                  @if (categorySlices().length > 0) {
                    @defer (on viewport) {
                      <gef-category-donut [slices]="categorySlices()" />
                    } @placeholder {
                      <div class="h-48 rounded-lg bg-gefinc-border/70" data-testid="chart-placeholder" aria-hidden="true"></div>
                    } @error {
                      <gef-error message="Não foi possível carregar o gráfico." (retry)="reloadPage()" />
                    }
                  }
                </div>
                <div class="gef-card p-4">
                  <h2 class="mb-3 text-title-md font-semibold">Distribuição por cartão</h2>
                  @if (cardSlices().length > 0) {
                    @defer (on viewport) {
                      <gef-card-bars [slices]="cardSlices()" />
                    } @placeholder {
                      <div class="h-32 rounded-lg bg-gefinc-border/70" data-testid="chart-placeholder" aria-hidden="true"></div>
                    } @error {
                      <gef-error message="Não foi possível carregar o gráfico." (retry)="reloadPage()" />
                    }
                  } @else {
                    <p class="text-body-base text-gefinc-muted">Nenhum gasto em cartão neste mês.</p>
                  }
                </div>
                <div class="gef-card p-4">
                  <h2 class="mb-3 text-title-md font-semibold">Distribuição por crediário</h2>
                  @if (storeCreditSlices().length > 0) {
                    @defer (on viewport) {
                      <gef-card-bars
                        [slices]="storeCreditSlices()"
                        listLabel="Legenda do gráfico por crediário"
                        totalLabel="Total nos crediários"
                        barAriaSuffix="do total em crediários"
                        defaultIcon="shopping-bag"
                        defaultTileTone="text-gefinc-secondary"
                        testId="store-credit-share"
                      />
                    } @placeholder {
                      <div class="h-32 rounded-lg bg-gefinc-border/70" data-testid="chart-placeholder" aria-hidden="true"></div>
                    } @error {
                      <gef-error message="Não foi possível carregar o gráfico." (retry)="reloadPage()" />
                    }
                  } @else {
                    <p class="text-body-base text-gefinc-muted">Nenhum gasto em crediário neste mês.</p>
                  }
                </div>
              </div>
          }
        }
      </section>
    </section>
  `,
})
export class DashboardPage {
  private readonly api = inject(DashboardApi);
  private readonly balancesApi = inject(BalancesApi);
  private readonly notices = inject(NoticeService);
  private readonly reference = inject(ReferenceData);
  private readonly freshness = inject(DATA_FRESHNESS);
  private readonly document = inject(DOCUMENT);
  protected readonly paths = inject(APP_PATHS);

  protected readonly month = signal(currentMonth());
  protected readonly data = signal<Dashboard | null>(null);
  protected readonly loading = signal(true);
  protected readonly error = signal<string | null>(null);
  /** O erro é falta de conexão (e não uma falha do servidor): a tela mostra o aviso de "Sem conexão". */
  protected readonly offline = signal(false);
  /** De quando são os dados do mês, se vieram da cópia local do aparelho (`null`: do servidor). */
  private readonly staleAt = signal<Date | null>(null);
  protected readonly emptyTitle = computed(() => {
    const since = this.staleAt();
    return since ? `Sem lançamentos na última sincronização (${formatSyncedAt(since)})` : 'Sem lançamentos neste mês';
  });
  protected readonly emptyHint = computed(() =>
    this.staleAt()
      ? 'Estes são os dados salvos neste aparelho; podem estar desatualizados. Conecte-se para atualizar.'
      : 'Cadastre uma receita ou despesa para ver os indicadores e os gráficos.',
  );

  /** Saldo das contas: carga própria, para a falha dele não apagar o painel do mês (e vice-versa). */
  protected readonly balances = signal<Balances | null>(null);
  protected readonly balancesLoading = signal(true);
  protected readonly balancesError = signal<string | null>(null);
  protected readonly accounts = this.reference.accounts;

  protected readonly categorySlices = computed<ChartSlice[]>(() =>
    (this.data()?.byCategory ?? []).map((c) => ({ label: c.name, value: c.amount, color: c.colorHex })),
  );
  protected readonly cardSlices = computed<ChartSlice[]>(() =>
    (this.data()?.byCard ?? []).map((c, i) => {
      const account = this.reference.account(c.accountId);
      return {
        label: c.name,
        value: c.amount,
        color: CARD_COLORS[i % CARD_COLORS.length],
        icon: account?.icon ?? 'card',
        colorHex: account?.colorHex ?? null,
        imageData: account ? accountImage(account) : null,
      };
    }),
  );
  protected readonly storeCreditSlices = computed<ChartSlice[]>(() =>
    (this.data()?.byStoreCredit ?? []).map((c, i) => {
      const account = this.reference.account(c.accountId);
      return {
        label: c.name,
        value: c.amount,
        color: CARD_COLORS[i % CARD_COLORS.length],
        icon: account?.icon ?? 'shopping-bag',
        colorHex: account?.colorHex ?? null,
        imageData: account ? accountImage(account) : null,
      };
    }),
  );

  constructor() {
    this.reference.refresh();
    this.loadBalances();
    effect(() => {
      this.month();
      untracked(() => this.load());
    });
    // Operações pendentes enviadas (app móvel): recarrega o painel e o saldo com os valores atuais.
    effect(() => {
      if (this.notices.dataChangedCount() > 0) {
        untracked(() => {
          this.load();
          this.loadBalances();
        });
      }
    });
  }

  protected loadBalances(): void {
    this.balancesLoading.set(this.balances() === null);
    this.balancesError.set(null);
    this.balancesApi.get().subscribe({
      next: (balances) => {
        this.balances.set(balances);
        this.balancesLoading.set(false);
      },
      error: (e: unknown) => {
        this.balancesError.set(messageFor(toProblem(e)));
        this.balancesLoading.set(false);
      },
    });
  }

  protected load(): void {
    this.loading.set(true);
    this.error.set(null);
    this.api.dashboard(this.month()).subscribe({
      next: (data) => {
        this.data.set(data);
        this.staleAt.set(this.freshness());
        this.loading.set(false);
      },
      error: (e: unknown) => {
        const problem = toProblem(e);
        this.error.set(messageFor(problem));
        this.offline.set(isOfflineProblem(problem));
        this.loading.set(false);
      },
    });
  }

  /**
   * "Tentar novamente" dos gráficos: o Angular guarda a falha do `@defer` por template (não por instância), então
   * recriar o bloco não refaz o carregamento. Recarregar a tela é o caminho seguro: refaz o pedido do trecho de
   * código e os dados vêm do servidor (a fila de pendências do app móvel fica em armazenamento persistente).
   */
  protected reloadPage(): void {
    this.document.defaultView?.location.reload();
  }

  protected isEmpty(d: Dashboard): boolean {
    return d.totalMonth === '0.00' && d.totalPaid === '0.00' && d.totalIncome === '0.00' && d.byCategory.length === 0;
  }

  /** Receitas do mês que ainda não foram recebidas. */
  protected toReceive(d: Dashboard): string {
    return fromCents(toCents(d.totalIncome) - toCents(d.totalReceived));
  }

  protected money(value: string): string {
    return formatBRL(value);
  }
}
