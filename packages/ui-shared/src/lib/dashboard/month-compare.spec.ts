import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { currentMonth } from '@gefinc/utils';
import { API, configureHttpTesting } from '../../testing/testbed';
import { MonthCompare, categoryRows, shiftMonth } from './month-compare';

const base = {
  totalToDue: '0.00', totalPaid: '0.00', overdueTotal: '0.00', totalReceived: '0.00', byCard: [], byStoreCredit: [],
};
const nov = {
  ...base, month: '2026-11', totalMonth: '1000.00', totalIncome: '3000.00',
  byCategory: [
    { categoryId: 1, name: 'Alimentação', colorHex: '#F97316', amount: '600.00' },
    { categoryId: 2, name: 'Lazer', colorHex: '#EC4899', amount: '400.00' },
  ],
};
const dec = {
  ...base, month: '2026-12', totalMonth: '1300.00', totalIncome: '3000.00',
  byCategory: [
    { categoryId: 1, name: 'Alimentação', colorHex: '#F97316', amount: '650.00' },
    { categoryId: 2, name: 'Lazer', colorHex: '#EC4899', amount: '150.00' },
    { categoryId: 3, name: 'Saúde', colorHex: '#22C55E', amount: '500.00' },
  ],
};

describe('MonthCompare', () => {
  async function setup(query: Record<string, string> = {}) {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        { provide: ActivatedRoute, useValue: { snapshot: { queryParamMap: convertToParamMap(query) } } },
      ],
    });
    const { http } = configureHttpTesting();
    const fixture = TestBed.createComponent(MonthCompare);
    fixture.detectChanges();
    return { http, fixture, el: fixture.nativeElement as HTMLElement };
  }

  afterEach(() => TestBed.resetTestingModule());

  it('por padrão compara o mês anterior com o mês atual', async () => {
    const { http, fixture } = await setup();
    const now = currentMonth();
    http.expectOne(`${API}/dashboard?month=${shiftMonth(now, -1)}`).flush({ ...nov, month: shiftMonth(now, -1) });
    http.expectOne(`${API}/dashboard?month=${now}`).flush({ ...dec, month: now });
    fixture.detectChanges();
    http.verify();
  });

  it('mostra receitas, despesas, o que sobrou e a diferença por categoria', async () => {
    const { http, fixture, el } = await setup({ a: '2026-11', b: '2026-12' });
    http.expectOne(`${API}/dashboard?month=2026-11`).flush(nov);
    http.expectOne(`${API}/dashboard?month=2026-12`).flush(dec);
    fixture.detectChanges();
    const text = (s: string) => el.querySelector(s)?.textContent?.replace(/\s+/g, ' ').trim() ?? '';

    expect(text('[data-kpi="expense"]')).toContain('+ R$ 300,00 (+30%)');
    expect(text('[data-kpi="income"]')).toContain('Sem mudança');
    expect(text('[data-kpi="left"]')).toContain('− R$ 300,00');
    expect(el.querySelector('[data-kpi="expense"] [data-testid="kpi-diff"]')?.className).toContain('text-gefinc-danger');
    expect(text('[data-testid="compare-summary"]')).toContain('Em dez/2026 você gastou R$ 300,00 a mais que em nov/2026.');
    expect(text('[data-testid="compare-summary"]')).toContain('A maior mudança foi em Saúde (+ R$ 500,00)');

    const rows = [...el.querySelectorAll('[data-testid="compare-row"]')].map((r) => r.textContent?.replace(/\s+/g, ' ') ?? '');
    expect([...el.querySelectorAll('[data-testid="compare-row"] .truncate')].map((n) => n.textContent?.trim())).toEqual(['Saúde', 'Lazer', 'Alimentação']);
    expect(rows[1]).toContain('− R$ 250,00');
  });

  it('mostra o erro e tenta de novo', async () => {
    const { http, fixture, el } = await setup({ a: '2026-11', b: '2026-12' });
    http.expectOne(`${API}/dashboard?month=2026-11`).flush({ code: 'INTERNAL_ERROR' }, { status: 500, statusText: 'Erro' });
    http.match(`${API}/dashboard?month=2026-12`);
    fixture.detectChanges();
    expect(el.textContent).toContain('Tentar novamente');
  });
});

describe('funções do comparador', () => {
  it('shiftMonth atravessa o ano', () => {
    expect(shiftMonth('2026-01', -1)).toBe('2025-12');
    expect(shiftMonth('2026-12', 1)).toBe('2027-01');
  });

  it('categoryRows junta as categorias dos dois meses e ordena pela maior diferença', () => {
    const rows = categoryRows(nov as never, dec as never);
    expect(rows.map((r) => [r.name, r.a, r.b])).toEqual([
      ['Saúde', 0n, 50000n],
      ['Lazer', 40000n, 15000n],
      ['Alimentação', 60000n, 65000n],
    ]);
  });
});
