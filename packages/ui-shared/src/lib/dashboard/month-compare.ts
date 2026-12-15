import { Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import type { Dashboard } from '@gefinc/core-models';
import { forkJoin } from 'rxjs';
import { currentMonth, formatBRL, fromCents, monthLabelBR, toCents } from '@gefinc/utils';
import { DashboardApi, messageFor, toProblem } from '../api';
import { MonthPicker } from '../month-picker/month-picker';
import { ErrorView, LoadingView } from '../state-views/state-views';

/** "2026-12" e -1 → "2026-11". */
export function shiftMonth(month: string, delta: number): string {
  const [y, m] = month.split('-').map(Number);
  const d = new Date(y, m - 1 + delta, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

const isMonth = (v: string | null | undefined): v is string => !!v && /^\d{4}-(0[1-9]|1[0-2])$/.test(v);

export interface CompareRow {
  key: string;
  name: string;
  color: string;
  a: bigint;
  b: bigint;
}

/** Linhas por categoria (união dos dois meses), da maior diferença para a menor. */
export function categoryRows(a: Dashboard, b: Dashboard): CompareRow[] {
  const rows = new Map<string, CompareRow>();
  const put = (d: Dashboard, side: 'a' | 'b') => {
    for (const c of d.byCategory) {
      const key = String(c.categoryId);
      const row = rows.get(key) ?? { key, name: c.name, color: c.colorHex, a: 0n, b: 0n };
      row[side] = toCents(c.amount);
      rows.set(key, row);
    }
  };
  put(a, 'a');
  put(b, 'b');
  const abs = (x: bigint) => (x < 0n ? -x : x);
  return [...rows.values()].sort((x, y) => {
    const dx = abs(x.b - x.a);
    const dy = abs(y.b - y.a);
    return dx === dy ? x.name.localeCompare(y.name, 'pt-BR') : dy > dx ? 1 : -1;
  });
}

/** Compara dois meses: receitas, despesas, o que sobrou e cada categoria de gasto, com a diferença entre eles. */
@Component({
  selector: 'gef-month-compare',
  imports: [MonthPicker, ErrorView, LoadingView, RouterLink],
  template: `
    <section class="space-y-6">
      <header class="space-y-1">
        <a class="inline-flex min-h-11 items-center text-body-base text-gefinc-primary underline-offset-2 hover:underline" routerLink="/">← Painel</a>
        <h1 class="text-title-lg font-bold">Comparar meses</h1>
        <p class="text-caption text-gefinc-muted">Escolha dois meses para ver o que mudou nas receitas e nos gastos.</p>
      </header>

      <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div class="gef-card p-3" data-testid="pick-a">
          <p class="mb-2 text-caption font-semibold text-gefinc-muted">Mês de referência</p>
          <gef-month-picker [(value)]="monthA" />
        </div>
        <div class="gef-card p-3" data-testid="pick-b">
          <p class="mb-2 text-caption font-semibold text-gefinc-muted">Comparar com</p>
          <gef-month-picker [(value)]="monthB" />
        </div>
      </div>

      @if (loading()) {
        <gef-loading variant="cards" message="Comparando os meses…" />
      } @else if (error()) {
        <gef-error [message]="error()!" (retry)="load()" />
      } @else if (pair(); as p) {
        @if (summary(); as s) {
          <p class="gef-card p-4 text-body-base" data-testid="compare-summary">{{ s }}</p>
        }

        <div class="grid grid-cols-1 gap-3 sm:grid-cols-3">
          @for (k of kpis(); track k.key) {
            <div class="gef-card p-4" [attr.data-kpi]="k.key">
              <p class="text-caption text-gefinc-muted">{{ k.label }}</p>
              <div class="mt-1 flex items-baseline justify-between gap-2">
                <span class="text-caption text-gefinc-muted">{{ labelA() }}</span>
                <span class="financial-value font-semibold">{{ brl(k.a) }}</span>
              </div>
              <div class="flex items-baseline justify-between gap-2">
                <span class="text-caption text-gefinc-muted">{{ labelB() }}</span>
                <span class="financial-value font-semibold">{{ brl(k.b) }}</span>
              </div>
              <p class="mt-2 text-caption font-semibold" [class]="tone(k.b - k.a, k.goodWhenUp)" data-testid="kpi-diff">{{ diff(k.b - k.a) }}{{ pct(k.a, k.b) }}</p>
            </div>
          }
        </div>

        <div class="gef-card p-4">
          <h2 class="mb-3 text-title-md font-semibold">Gastos por categoria</h2>
          @if (rows().length === 0) {
            <p class="text-body-base text-gefinc-muted">Nenhum gasto nos dois meses.</p>
          } @else {
            <ul class="space-y-3" data-testid="compare-categories">
              @for (r of rows(); track r.key) {
                <li class="space-y-1" data-testid="compare-row">
                  <div class="flex items-center justify-between gap-2">
                    <span class="flex min-w-0 items-center gap-2 font-medium">
                      <span class="h-2.5 w-2.5 shrink-0 rounded-full" [style.background]="r.color" aria-hidden="true"></span>
                      <span class="truncate">{{ r.name }}</span>
                    </span>
                    <span class="shrink-0 text-caption font-semibold" [class]="tone(r.b - r.a, false)">{{ diff(r.b - r.a) }}</span>
                  </div>
                  <div class="grid grid-cols-[4.5rem_1fr_auto] items-center gap-2 text-caption">
                    <span class="text-gefinc-muted">{{ labelA() }}</span>
                    <span class="h-2 rounded-full bg-gefinc-border"><span class="block h-2 rounded-full bg-gefinc-muted" [style.width.%]="width(r.a)"></span></span>
                    <span class="financial-value">{{ brl(r.a) }}</span>
                    <span class="text-gefinc-muted">{{ labelB() }}</span>
                    <span class="h-2 rounded-full bg-gefinc-border"><span class="block h-2 rounded-full bg-gefinc-primary-fill" [style.width.%]="width(r.b)"></span></span>
                    <span class="financial-value">{{ brl(r.b) }}</span>
                  </div>
                </li>
              }
            </ul>
          }
        </div>
      }
    </section>
  `,
})
export class MonthCompare {
  private readonly api = inject(DashboardApi);
  private readonly route = inject(ActivatedRoute, { optional: true });

  protected readonly monthB = signal(currentMonth());
  protected readonly monthA = signal(shiftMonth(currentMonth(), -1));
  protected readonly pair = signal<{ a: Dashboard; b: Dashboard } | null>(null);
  protected readonly loading = signal(true);
  protected readonly error = signal<string | null>(null);

  protected readonly labelA = computed(() => monthLabelBR(this.monthA()));
  protected readonly labelB = computed(() => monthLabelBR(this.monthB()));
  protected readonly rows = computed(() => {
    const p = this.pair();
    return p ? categoryRows(p.a, p.b) : [];
  });
  private readonly maxValue = computed(() => this.rows().reduce((m, r) => (r.a > m ? r.a : r.b > m ? r.b : m), 0n));

  protected readonly kpis = computed(() => {
    const p = this.pair();
    if (!p) return [];
    const inc = (d: Dashboard) => toCents(d.totalIncome);
    const exp = (d: Dashboard) => toCents(d.totalMonth);
    return [
      { key: 'income', label: 'Receitas', a: inc(p.a), b: inc(p.b), goodWhenUp: true },
      { key: 'expense', label: 'Despesas', a: exp(p.a), b: exp(p.b), goodWhenUp: false },
      { key: 'left', label: 'Sobrou (receitas − despesas)', a: inc(p.a) - exp(p.a), b: inc(p.b) - exp(p.b), goodWhenUp: true },
    ];
  });

  /** Frase curta com o resumo do que mudou nos gastos. */
  protected readonly summary = computed(() => {
    const k = this.kpis().find((x) => x.key === 'expense');
    if (!k) return null;
    const delta = k.b - k.a;
    const top = this.rows()[0];
    let text =
      delta === 0n
        ? `Em ${this.labelB()} você gastou o mesmo que em ${this.labelA()}.`
        : `Em ${this.labelB()} você gastou ${this.brl(delta < 0n ? -delta : delta)} ${delta > 0n ? 'a mais' : 'a menos'} que em ${this.labelA()}.`;
    if (top && top.b !== top.a) {
      const d = top.b - top.a;
      text += ` A maior mudança foi em ${top.name} (${this.diff(d)}).`;
    }
    return text;
  });

  constructor() {
    const query = this.route?.snapshot.queryParamMap;
    const b = query?.get('b');
    const a = query?.get('a');
    if (isMonth(b)) {
      this.monthB.set(b);
      this.monthA.set(isMonth(a) ? a : shiftMonth(b, -1));
    } else if (isMonth(a)) {
      this.monthA.set(a);
    }
    effect(() => {
      this.monthA();
      this.monthB();
      untracked(() => this.load());
    });
  }

  protected load(): void {
    this.loading.set(true);
    this.error.set(null);
    forkJoin({ a: this.api.dashboard(this.monthA()), b: this.api.dashboard(this.monthB()) }).subscribe({
      next: (pair) => {
        this.pair.set(pair);
        this.loading.set(false);
      },
      error: (e: unknown) => {
        this.error.set(messageFor(toProblem(e)));
        this.loading.set(false);
      },
    });
  }

  protected brl(cents: bigint): string {
    return formatBRL(fromCents(cents));
  }

  protected diff(delta: bigint): string {
    if (delta === 0n) return 'Sem mudança';
    return `${delta > 0n ? '+' : '−'} ${this.brl(delta < 0n ? -delta : delta)}`;
  }

  protected pct(a: bigint, b: bigint): string {
    if (a <= 0n || a === b) return '';
    const p = Math.round((Number(b - a) / Number(a)) * 100);
    return p === 0 ? '' : ` (${p > 0 ? '+' : ''}${p}%)`;
  }

  /** Vermelho quando a mudança é ruim (gasto subir, receita cair); normal quando é boa. */
  protected tone(delta: bigint, goodWhenUp: boolean): string {
    if (delta === 0n) return 'text-gefinc-muted';
    return delta > 0n === goodWhenUp ? 'text-gefinc-text' : 'text-gefinc-danger';
  }

  protected width(value: bigint): number {
    const max = this.maxValue();
    return max > 0n && value > 0n ? Math.max(2, Number((value * 100n) / max)) : 0;
  }
}
