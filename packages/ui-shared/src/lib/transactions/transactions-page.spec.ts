import { HttpTestingController } from '@angular/common/http/testing';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap } from '@angular/router';
import { currentMonth, todayIso } from '@gefinc/utils';
import { ACCOUNTS, API, CATEGORIES, clickButton, configureHttpTesting, fillDate, optionLabels, pickOption, type } from '../../testing/testbed';
import { NoticeService } from '../api';
import { OFFLINE_WRITES, PENDING_CHANGE, PENDING_MARKER } from './pending-marker';
import { Viewport } from '../viewport/viewport';
import { TransactionsPage } from './transactions-page';

const pending = {
  id: 1, groupId: 100, accountId: 1, categoryId: 10, description: 'Mercado', recurrenceType: 'VARIABLE',
  installmentNumber: 1, totalInstallments: 1, amount: '150.00', dueDate: '2026-11-15', status: 'PENDING', overdue: false, version: 0,
};
const late = { ...pending, id: 2, groupId: 101, description: 'Luz', amount: '90.50', dueDate: '2026-11-05', overdue: true };
const paid = { ...pending, id: 3, groupId: 102, description: 'Cinema', categoryId: 11, status: 'PAID', paymentDate: '2026-11-08', dueDate: '2026-11-08' };
const fixedIncome = { ...pending, id: 4, groupId: 103, description: 'Salário', categoryId: 20, recurrenceType: 'FIXED', amount: '5000.00', dueDate: '2026-11-05' };
/** Data relativa a hoje: a regra de receita depende de a data já ter chegado ou não. */
const dayIso = (offset: number) => todayIso(new Date(Date.now() + offset * 86_400_000));
const futureIncome = { ...pending, id: 5, groupId: 104, description: 'Freela', categoryId: 20, amount: '800.00', dueDate: dayIso(10) };
const receivedIncome = { ...futureIncome, id: 6, groupId: 105, description: 'Bônus', status: 'PAID', dueDate: dayIso(-2), paymentDate: dayIso(-2) };
const anticipatedIncome = { ...futureIncome, id: 7, groupId: 106, description: 'Adiantamento', status: 'PAID', paymentDate: dayIso(0) };

function page(content: unknown[]) {
  return { content, page: 0, size: 25, totalElements: content.length };
}

function openActions(fixture: { detectChanges(): void }, el: HTMLElement, description: string): HTMLElement {
  const trigger = el.querySelector<HTMLButtonElement>(`button[aria-label="Ações para ${description}"]`);
  if (!trigger) {
    throw new Error(`Botão de ações para "${description}" não encontrado`);
  }
  trigger.click();
  fixture.detectChanges();
  const menu = el.querySelector<HTMLElement>('[role="menu"]');
  if (!menu) {
    throw new Error(`Menu de ações para "${description}" não abriu`);
  }
  return menu;
}

function chooseAction(fixture: { detectChanges(): void }, el: HTMLElement, description: string, actionLabel: string): void {
  const menu = openActions(fixture, el, description);
  const item = Array.from(menu.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')).find(
    (b) => b.textContent?.trim() === actionLabel,
  );
  if (!item) {
    throw new Error(`Ação "${actionLabel}" não encontrada no menu de "${description}"`);
  }
  item.click();
  fixture.detectChanges();
}

function menuLabels(fixture: { detectChanges(): void }, el: HTMLElement, description: string): string[] {
  const menu = openActions(fixture, el, description);
  const items = Array.from(menu.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')).map((b) => b.textContent?.trim() ?? '');
  el.querySelector<HTMLButtonElement>(`button[aria-label="Ações para ${description}"]`)?.click();
  fixture.detectChanges();
  return items;
}

describe('TransactionsPage', () => {
  async function setup(
    content: unknown[] = [pending, late, paid, fixedIncome],
    options: { compact?: boolean; query?: Record<string, string> } = {},
  ) {
    const extra: unknown[] = [];
    if (options.compact !== undefined) {
      extra.push({ provide: Viewport, useValue: { compact: signal(options.compact) } });
    }
    if (options.query) {
      extra.push({ provide: ActivatedRoute, useValue: { snapshot: { queryParamMap: convertToParamMap(options.query) } } });
    }
    if (extra.length > 0) {
      TestBed.configureTestingModule({ providers: extra as never[] });
    }
    const ctx = configureHttpTesting();
    const fixture = TestBed.createComponent(TransactionsPage);
    fixture.detectChanges();
    ctx.http.expectOne((r) => r.url === `${API}/transactions`).flush(page(content));
    ctx.flushReference();
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    return { ...ctx, fixture, el: fixture.nativeElement as HTMLElement };
  }

  const listRequest = (http: HttpTestingController) =>
    http.expectOne((r) => r.method === 'GET' && r.url === `${API}/transactions`);

  afterEach(() => TestBed.inject(HttpTestingController).verify());

  it('cada lançamento mostra o ícone e o nome da conta ou do cartão', async () => {
    const { el, http } = await setup([pending, { ...pending, id: 9, groupId: 109, description: 'Fone', accountId: 2 }]);
    const badges = Array.from(el.querySelectorAll('tbody gef-account-badge'));
    expect(badges).toHaveLength(2);
    expect(badges[0].textContent).toContain('Itaú');
    expect(badges[1].textContent).toContain('Nubank');
    expect(badges.every((b) => b.querySelector('svg') !== null)).toBe(true);
    http.verify();
  });

  it('despesa aparece em vermelho e receita em verde', async () => {
    const { el, http } = await setup();
    expect(el.querySelector('tbody td[data-kind="expense"]')?.className).toContain('text-gefinc-danger');
    expect(el.querySelector('tbody td[data-kind="income"]')?.className).toContain('text-gefinc-primary');
    http.verify();
  });

  it('receita usa Receber e A receber, e despesa continua com Pagar e Pend', async () => {
    const { el, http, fixture } = await setup([pending, late, paid, { ...fixedIncome, dueDate: dayIso(5) }]);
    const rowOf = (text: string) => Array.from(el.querySelectorAll('tbody tr')).find((tr) => tr.textContent?.includes(text)) as HTMLElement;
    const salary = rowOf('Salário');
    expect(salary.textContent).toContain('A receber');
    expect(menuLabels(fixture, el, 'Salário')).toContain('Antecipar recebimento');
    expect(menuLabels(fixture, el, 'Salário')).not.toContain('Pagar');
    const market = rowOf('Mercado');
    expect(market.textContent).toContain('Pend');
    expect(menuLabels(fixture, el, 'Mercado')).toContain('Pagar');
    http.verify();
  });

  it('lista os lançamentos do mês corrente com valor em reais, categoria, conta e status', async () => {
    const { http, el } = await setup();
    expect(el.textContent).toContain('Mercado');
    expect(el.textContent).toContain('R$ 150,00');
    expect(el.textContent).toContain('R$ 90,50');
    expect(el.textContent).toContain('15/11/2026');
    expect(el.textContent).toContain('Alimentação');
    expect(el.textContent).toContain('Itaú');
    expect(el.textContent).toContain('Pend');
    expect(el.textContent).toContain('Vencido');
    expect(el.textContent).toContain('Pago');
    expect(el.textContent).toContain('Fixo');
    expect(el.textContent).toContain('4 lançamento(s)');
    http.verify();
  });

  it('pedia apenas o mês corrente na primeira carga', async () => {
    const ctx = configureHttpTesting();
    const fixture = TestBed.createComponent(TransactionsPage);
    fixture.detectChanges();
    const request = ctx.http.expectOne((r) => r.url === `${API}/transactions`);
    expect(request.request.params.get('month')).toBe(currentMonth());
    expect(request.request.params.get('size')).toBe('25');
    request.flush(page([]));
    ctx.flushReference();
    fixture.detectChanges();
    expect((fixture.nativeElement as HTMLElement).textContent).toContain('Nenhum lançamento neste mês');
  });

  it('pagar abre o painel com a data de hoje e confirma o pagamento', async () => {
    const { http, el, fixture } = await setup();
    chooseAction(fixture, el, 'Mercado', 'Pagar');
    expect(el.querySelector('[role="dialog"]')?.textContent).toContain('Registrar o pagamento de');

    clickButton(el, 'Confirmar');
    const pay = http.expectOne({ method: 'POST', url: `${API}/transactions/1/pay` });
    expect(pay.request.body).toEqual({ paymentDate: todayIso() });
    pay.flush({ ...pending, status: 'PAID', paymentDate: todayIso() });
    listRequest(http).flush(page([]));
  });

  it('pagar com a data incompleta não envia e avisa; a data digitada vale no pagamento', async () => {
    const { http, el, fixture } = await setup();
    chooseAction(fixture, el, 'Mercado', 'Pagar');

    type(el, '#paymentDate', '0511');
    fixture.detectChanges();
    clickButton(el, 'Confirmar');
    fixture.detectChanges();
    http.expectNone({ method: 'POST', url: `${API}/transactions/1/pay` });
    // o aviso fica dentro do painel, junto ao campo (o da página ficaria atrás do fundo), e o campo o referencia
    const alert = el.querySelector('[role="alert"]') as HTMLElement;
    expect(alert.textContent).toContain('Informe uma data válida');
    expect(el.querySelector('[role="dialog"]')?.contains(alert)).toBe(true);
    expect(el.querySelector('#paymentDate')?.getAttribute('aria-describedby')).toContain(alert.id);

    fillDate(el, '#paymentDate', '2026-11-05');
    fixture.detectChanges();
    expect(el.querySelector('[role="alert"]')).toBeNull();
    fixture.detectChanges();
    clickButton(el, 'Confirmar');
    const pay = http.expectOne({ method: 'POST', url: `${API}/transactions/1/pay` });
    expect(pay.request.body).toEqual({ paymentDate: '2026-11-05' });
    pay.flush({ ...pending, status: 'PAID', paymentDate: '2026-11-05' });
    listRequest(http).flush(page([]));
  });

  it('Editar abre o formulário completo preenchido e salvar relança com tudo o que mudou', async () => {
    const { http, el, fixture, flushReference } = await setup();
    chooseAction(fixture, el, 'Mercado', 'Editar');
    http.expectOne({ method: 'GET', url: `${API}/transaction-groups/100` }).flush({
      id: 100, description: 'Mercado', recurrenceType: 'VARIABLE', totalInstallments: 1, totalAmount: '150.00',
      accountId: 1, categoryId: 10, purchaseDate: '2026-11-15', version: 3, transactions: [pending],
    });
    await new Promise((r) => setTimeout(r, 0));
    fixture.detectChanges();
    flushReference();
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(el.textContent).toContain('Editar lançamento');
    const description = el.querySelector<HTMLInputElement>('gef-group-form #description');
    expect(description?.value).toBe('Mercado');
    type(el, 'gef-group-form #description', 'Supermercado');
    pickOption(fixture, 'Categoria', 'Lazer');
    clickButton(el, 'Salvar alterações');

    const replace = http.expectOne({ method: 'POST', url: `${API}/transaction-groups/100/replace` });
    expect(replace.request.body).toMatchObject({
      description: 'Supermercado', categoryId: 11, accountId: 1, totalAmount: '150.00',
      recurrenceType: 'VARIABLE', firstDueDate: '2026-11-15', version: 3,
    });
    replace.flush({ id: 200 });
    listRequest(http).flush(page([]));
    fixture.detectChanges();
    expect(el.querySelector('gef-group-form')).toBeNull();
  });

  it('editar só este mês com o vencimento apagado não envia e avisa dentro do painel', async () => {
    const { http, el, fixture } = await setup([{ ...pending, recurrenceType: 'FIXED' }]);
    chooseAction(fixture, el, 'Mercado', 'Editar só este mês');
    type(el, '#editDue', '');
    clickButton(el, 'Salvar');
    fixture.detectChanges();
    http.expectNone({ method: 'PATCH', url: `${API}/transactions/1` });
    const alert = el.querySelector('[role="alert"]') as HTMLElement;
    expect(alert.textContent).toContain('Informe uma data válida');
    expect(el.querySelector('[role="dialog"]')?.contains(alert)).toBe(true);
  });

  it('erro do servidor ao pagar também aparece dentro do painel aberto', async () => {
    const { http, el, fixture } = await setup();
    chooseAction(fixture, el, 'Mercado', 'Pagar');
    clickButton(el, 'Confirmar');
    http.expectOne({ method: 'POST', url: `${API}/transactions/1/pay` }).flush({ title: 'Conflito', detail: 'Lançamento já foi pago.' }, { status: 409, statusText: 'Conflict' });
    fixture.detectChanges();
    const alert = el.querySelector('[role="alert"]') as HTMLElement;
    expect(alert.textContent).toContain('Lançamento já foi pago.');
    expect(el.querySelector('[role="dialog"]')?.contains(alert)).toBe(true);
  });

  it('receita aparece com + e despesa com −, com seta e sem depender só da cor', async () => {
    const { el, http } = await setup();
    const expense = el.querySelector('tbody td[data-kind="expense"]') as HTMLElement;
    const income = el.querySelector('tbody td[data-kind="income"]') as HTMLElement;
    expect(expense.textContent).toContain('\u2212 R$ 150,00');
    expect(income.textContent).toContain('+ R$ 5.000,00');
    expect(expense.querySelector('svg')).not.toBeNull();
    expect(income.querySelector('svg')).not.toBeNull();
    http.verify();
  });

  it('o status tem ícone além do texto e da cor (pago, vencido, pendente)', async () => {
    const { el, http } = await setup();
    const badges = Array.from(el.querySelectorAll('tbody td span.rounded-full'));
    const byText = (text: string) => {
      const found = badges.find((b) => b.textContent?.includes(text));
      if (!found) throw new Error(`Badge ${text} não encontrado`);
      return found;
    };
    for (const label of ['Pago', 'Vencido', 'Pend']) {
      expect(byText(label).querySelector('svg')).not.toBeNull();
    }
    http.verify();
  });

  it('pagar mostra uma confirmação com Desfazer, que desfaz o pagamento', async () => {
    const { http, el, fixture } = await setup();
    const notices = TestBed.inject(NoticeService);
    chooseAction(fixture, el, 'Mercado', 'Pagar');
    clickButton(el, 'Confirmar');
    http.expectOne({ method: 'POST', url: `${API}/transactions/1/pay` }).flush({ ...pending, status: 'PAID' });
    listRequest(http).flush(page([]));

    const [toast] = notices.toasts();
    expect(toast.message).toBe('Pagamento registrado.');
    notices.runUndo(toast.id);
    http.expectOne({ method: 'POST', url: `${API}/transactions/1/unpay` }).flush({ ...pending });
    listRequest(http).flush(page([]));
    expect(notices.toasts()).toEqual([]);
  });

  it('desfazer o pagamento recarrega a lista', async () => {
    const { http, el, fixture } = await setup();
    chooseAction(fixture, el, 'Cinema', 'Desfazer');
    http.expectOne({ method: 'POST', url: `${API}/transactions/3/unpay` }).flush({ ...paid, status: 'PENDING' });
    listRequest(http).flush(page([]));
  });

  it('mudar o filtro de status volta à primeira página e consulta de novo', async () => {
    const { http, fixture } = await setup();
    pickOption(fixture, 'Status', 'Pagos');
    fixture.detectChanges();
    const request = listRequest(http);
    expect(request.request.params.get('status')).toBe('PAID');
    expect(request.request.params.get('page')).toBe('0');
    request.flush(page([paid]));
  });

  describe('período de vencimento', () => {
    it('preencher "De" e "Até" consulta pelo período e deixa de enviar o mês', async () => {
      const { http, el, fixture } = await setup();
      fillDate(el, '#dateFrom', '2026-11-01');
      fixture.detectChanges();
      const first = listRequest(http);
      expect(first.request.params.get('dateFrom')).toBe('2026-11-01');
      expect(first.request.params.has('dateTo')).toBe(false);
      expect(first.request.params.has('month')).toBe(false);
      first.flush(page([pending]));
      fixture.detectChanges();

      fillDate(el, '#dateTo', '2026-11-30');
      fixture.detectChanges();
      const second = listRequest(http);
      expect(second.request.params.get('dateFrom')).toBe('2026-11-01');
      expect(second.request.params.get('dateTo')).toBe('2026-11-30');
      expect(second.request.params.get('page')).toBe('0');
      expect(second.request.params.has('month')).toBe(false);
      second.flush(page([pending]));
    });

    it('esconde o seletor de mês enquanto há período', async () => {
      const { http, el, fixture } = await setup();
      expect(el.querySelector('gef-month-picker')).not.toBeNull();
      fillDate(el, '#dateTo', '2026-11-30');
      fixture.detectChanges();
      listRequest(http).flush(page([pending]));
      fixture.detectChanges();
      expect(el.querySelector('gef-month-picker')).toBeNull();
    });

    it('estado vazio fala do período', async () => {
      const { http, el, fixture } = await setup();
      fillDate(el, '#dateFrom', '2026-11-01');
      fixture.detectChanges();
      listRequest(http).flush(page([]));
      fixture.detectChanges();
      expect(el.textContent).toContain('Nenhum lançamento no período');
      expect(el.textContent).not.toContain('neste mês');
    });

    it('período invertido avisa e não consulta o servidor', async () => {
      const { http, el, fixture } = await setup();
      fillDate(el, '#dateFrom', '2026-11-20');
      fixture.detectChanges();
      listRequest(http).flush(page([pending]));
      fillDate(el, '#dateTo', '2026-11-10');
      fixture.detectChanges();
      http.expectNone((r) => r.url === `${API}/transactions`);
      expect(el.querySelector('[role="alert"]')?.textContent).toContain('A data inicial não pode ser após a final.');
      expect(el.textContent?.split('A data inicial não pode ser após a final.').length).toBe(2); // aparece uma única vez
    });

    it('Limpar período volta ao mês atual', async () => {
      const { http, el, fixture } = await setup();
      fillDate(el, '#dateFrom', '2026-10-01');
      fixture.detectChanges();
      listRequest(http).flush(page([pending]));
      fixture.detectChanges();

      clickButton(el, 'Limpar período');
      fixture.detectChanges();
      const request = listRequest(http);
      expect(request.request.params.get('month')).toBe(currentMonth());
      expect(request.request.params.has('dateFrom')).toBe(false);
      request.flush(page([pending]));
      fixture.detectChanges();
      expect(el.querySelector('gef-month-picker')).not.toBeNull();
    });

    it('o período conta como um filtro ativo no botão Filtros', async () => {
      const { http, el, fixture } = await setup(undefined, { compact: true });
      expect(el.querySelector('header')?.textContent).not.toContain('Filtros (');
      clickButton(el, 'Filtros');
      fixture.detectChanges();
      fillDate(el, '#dateFrom', '2026-11-01');
      fillDate(el, '#dateTo', '2026-11-30');
      fixture.detectChanges();
      for (const request of http.match((r) => r.url === `${API}/transactions`)) {
        request.flush(page([pending]));
      }
      fixture.detectChanges();
      expect(el.querySelector('header')?.textContent).toContain('Filtros (1)');
    });
  });

  describe('aberta por um quadro do painel (A pagar, Pago, Atrasado, A receber)', () => {
    function open(query: Record<string, string>) {
      TestBed.configureTestingModule({
        providers: [{ provide: ActivatedRoute, useValue: { snapshot: { queryParamMap: convertToParamMap(query) } } }],
      });
      const ctx = configureHttpTesting();
      const fixture = TestBed.createComponent(TransactionsPage);
      fixture.detectChanges();
      const request = ctx.http.expectOne((r) => r.url === `${API}/transactions`);
      return { ...ctx, fixture, request, el: fixture.nativeElement as HTMLElement };
    }

    it('Atrasado busca só os pendentes vencidos do mês e mostra o aviso com "Mostrar todos"', async () => {
      const { request, fixture, el, flushReference, http } = open({ month: '2027-01', kind: 'EXPENSE', status: 'OVERDUE' });
      expect(request.request.params.get('month')).toBe('2027-01');
      expect(request.request.params.get('kind')).toBe('EXPENSE');
      expect(request.request.params.get('due')).toBe('OVERDUE');
      expect(request.request.params.has('status')).toBe(false);
      request.flush(page([late]));
      flushReference();
      fixture.detectChanges();
      expect(el.querySelector('[data-testid="status-chip"]')?.textContent).toContain('despesas atrasadas');

      clickButton(el, 'Mostrar todos');
      fixture.detectChanges();
      const all = listRequest(http);
      expect(all.request.params.has('due')).toBe(false);
      expect(all.request.params.has('kind')).toBe(false);
      all.flush(page([]));
      fixture.detectChanges();
      expect(el.querySelector('[data-testid="status-chip"]')).toBeNull();
    });

    it('A pagar busca os pendentes a vencer (due=UPCOMING)', () => {
      const { request, flushReference } = open({ month: '2027-01', kind: 'EXPENSE', status: 'UPCOMING' });
      expect(request.request.params.get('due')).toBe('UPCOMING');
      request.flush(page([]));
      flushReference();
    });

    it('Pago e A receber usam o status do lançamento', () => {
      const paidPage = open({ month: '2027-01', kind: 'EXPENSE', status: 'PAID' });
      expect(paidPage.request.request.params.get('status')).toBe('PAID');
      paidPage.request.flush(page([]));
      paidPage.flushReference();
    });
  });

  it('o filtro de status diz A receber e Recebidas só quando o tipo é Receita', async () => {
    const { http, fixture } = await setup();
    const statusLabels = () => optionLabels(fixture, 'Status');
    expect(statusLabels()).toEqual(['Todos os status', 'Pendentes (todos)', 'A pagar (a vencer)', 'Atrasados', 'Pagos']);

    pickOption(fixture, 'Natureza', 'Receitas');
    fixture.detectChanges();
    listRequest(http).flush(page([]));
    fixture.detectChanges();
    expect(statusLabels()).toEqual(['Todos os status', 'A receber', 'Recebidas']);

    pickOption(fixture, 'Natureza', 'Despesas');
    fixture.detectChanges();
    listRequest(http).flush(page([]));
    fixture.detectChanges();
    expect(statusLabels()).toEqual(['Todos os status', 'Pendentes (todos)', 'A pagar (a vencer)', 'Atrasados', 'Pagos']);

    pickOption(fixture, 'Natureza', 'Receitas e despesas');
    fixture.detectChanges();
    listRequest(http).flush(page([]));
    fixture.detectChanges();
    expect(statusLabels()).toEqual(['Todos os status', 'Pendentes (todos)', 'A pagar (a vencer)', 'Atrasados', 'Pagos']);
  });

  it('excluir mostra o impacto e só então confirma a exclusão do grupo', async () => {
    const { http, el, fixture } = await setup();
    chooseAction(fixture, el, 'Mercado', 'Excluir');
    http
      .expectOne({ method: 'GET', url: `${API}/transaction-groups/100/impact` })
      .flush({ paidCount: 2, pendingCount: 3, paidAmount: '20.00', pendingAmount: '30.00' });
    fixture.detectChanges();

    expect(el.querySelector('[role="alertdialog"]')?.textContent).toContain('3 lançamento(s)');
    expect(el.querySelector('[role="alertdialog"]')?.textContent).toContain('2 já pago(s) serão preservados');
    http.expectNone((r) => r.method === 'DELETE');
    clickButton(el, 'Excluir "Mercado"');
    const del = http.expectOne((r) => r.method === 'DELETE' && r.url === `${API}/transaction-groups/100`);
    expect(del.request.params.get('confirm')).toBe('true');
    del.flush(null, { status: 204, statusText: 'No Content' });
    listRequest(http).flush(page([]));
  });

  it('Cancelar e Escape no diálogo de exclusão não excluem nada', async () => {
    const { http, el, fixture } = await setup();
    chooseAction(fixture, el, 'Mercado', 'Excluir');
    http
      .expectOne({ method: 'GET', url: `${API}/transaction-groups/100/impact` })
      .flush({ paidCount: 2, pendingCount: 3, paidAmount: '20.00', pendingAmount: '30.00' });
    fixture.detectChanges();
    expect(document.activeElement).toBe(el.querySelector('[data-testid="confirm-cancel"]'));
    (el.querySelector('[role="alertdialog"]') as HTMLElement).dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    fixture.detectChanges();
    expect(el.querySelector('[role="alertdialog"]')).toBeNull();
    http.expectNone((r) => r.method === 'DELETE');
  });

  it('erro ao excluir fica dentro do diálogo, que continua aberto', async () => {
    const { http, el, fixture } = await setup();
    chooseAction(fixture, el, 'Mercado', 'Excluir');
    http
      .expectOne({ method: 'GET', url: `${API}/transaction-groups/100/impact` })
      .flush({ paidCount: 2, pendingCount: 3, paidAmount: '20.00', pendingAmount: '30.00' });
    fixture.detectChanges();
    clickButton(el, 'Excluir "Mercado"');
    http.expectOne((r) => r.method === 'DELETE').flush({}, { status: 500, statusText: 'Server Error' });
    fixture.detectChanges();
    expect(el.querySelector('[data-testid="confirm-error"]')?.textContent).toContain('erro inesperado');
    expect(el.querySelector('[role="alertdialog"]')).not.toBeNull();
  });

  const rowOf = (el: HTMLElement, text: string) =>
    Array.from(el.querySelectorAll('tbody tr')).find((tr) => tr.textContent?.includes(text)) as HTMLElement;

  it('receita recebida de data passada mostra Recebido e só Editar e Excluir', async () => {
    const { el, http, fixture } = await setup([receivedIncome]);
    const row = rowOf(el, 'Bônus');
    expect(row.textContent).toContain('Recebido');
    expect(menuLabels(fixture, el, 'Bônus')).toEqual(['Editar', 'Excluir']);
    http.verify();
  });

  it('receita futura pendente mostra A receber, Antecipar recebimento, Editar e Excluir, e nunca Atrasado', async () => {
    const { el, http, fixture } = await setup([{ ...futureIncome, overdue: true }]);
    const row = rowOf(el, 'Freela');
    expect(row.textContent).toContain('A receber');
    expect(row.textContent).not.toContain('Atrasado');
    expect(row.textContent).not.toContain('Vencido');
    expect(menuLabels(fixture, el, 'Freela')).toEqual(['Antecipar recebimento', 'Editar', 'Excluir']);
    http.verify();
  });

  it('receita antecipada (recebida com data futura) oferece Desfazer', async () => {
    const { el, http, fixture } = await setup([anticipatedIncome]);
    const row = rowOf(el, 'Adiantamento');
    expect(row.textContent).toContain('Recebido');
    expect(menuLabels(fixture, el, 'Adiantamento')).toEqual(['Editar', 'Desfazer', 'Excluir']);
    http.verify();
  });

  it('receita legada em cartão segue a regra de despesa: pendente tem Receber, Editar e Excluir, mesmo com data futura', async () => {
    const { el, http, fixture } = await setup([{ ...futureIncome, accountId: 2 }]);
    expect(menuLabels(fixture, el, 'Freela')).toEqual(['Receber', 'Editar', 'Excluir']);
    http.verify();
  });

  it('receita legada em cartão já recebida permite editar descrição e oferece Desfazer e Excluir', async () => {
    const { el, http, fixture } = await setup([{ ...receivedIncome, accountId: 2 }]);
    expect(menuLabels(fixture, el, 'Bônus')).toEqual(['Editar', 'Desfazer', 'Excluir']);
    http.verify();
  });

  it('despesa fixa paga oferece Editar, Editar só este mês (somente descrição), Desfazer e Excluir', async () => {
    const { el, http, fixture } = await setup([{ ...paid, recurrenceType: 'FIXED' }]);
    expect(menuLabels(fixture, el, 'Cinema')).toEqual(['Editar', 'Editar só este mês', 'Desfazer', 'Excluir']);
    chooseAction(fixture, el, 'Cinema', 'Editar só este mês');
    expect(el.querySelector('#editDescription')).not.toBeNull();
    expect(el.querySelector('gef-money-input')).toBeNull();
    expect(el.querySelector('#editDue')).toBeNull();
    type(el, '#editDescription', 'Cinema IMAX');
    clickButton(el, 'Salvar');
    const patch = http.expectOne({ method: 'PATCH', url: `${API}/transactions/3` });
    expect(patch.request.body).toEqual({ description: 'Cinema IMAX', version: 0 });
    patch.flush({ ...paid, recurrenceType: 'FIXED', description: 'Cinema IMAX' });
    listRequest(http).flush(page([{ ...paid, description: 'Cinema IMAX' }]));
  });

  it('editar só este mês com a descrição em branco não envia e avisa dentro do painel', async () => {
    const { http, el, fixture } = await setup([{ ...pending, recurrenceType: 'FIXED' }]);
    chooseAction(fixture, el, 'Mercado', 'Editar só este mês');
    type(el, '#editDescription', '   ');
    clickButton(el, 'Salvar');
    fixture.detectChanges();
    http.expectNone({ method: 'PATCH', url: `${API}/transactions/1` });
    expect(el.querySelector('#panel-error')?.textContent).toContain('Informe a descrição.');
  });

  it('editar lançamento fixo avisa que a descrição vale para todas as ocorrências', async () => {
    const { http, el, fixture } = await setup([fixedIncome]);
    chooseAction(fixture, el, 'Salário', 'Editar só este mês');
    expect(el.querySelector('[role="dialog"]')?.textContent).toContain('todas as ocorrências');
    type(el, '#editDescription', 'Salário Mensal');
    clickButton(el, 'Salvar');
    const patch = http.expectOne({ method: 'PATCH', url: `${API}/transactions/4` });
    expect(patch.request.body).toMatchObject({ description: 'Salário Mensal', version: 0 });
    patch.flush({ ...fixedIncome, description: 'Salário Mensal' });
    listRequest(http).flush(page([{ ...fixedIncome, description: 'Salário Mensal' }]));
  });

  it('antecipar o recebimento explica o efeito e registra o pagamento da receita futura', async () => {
    const { http, el, fixture } = await setup([futureIncome]);
    chooseAction(fixture, el, 'Freela', 'Antecipar recebimento');
    expect(el.querySelector('[role="dialog"]')?.textContent).toContain('Antecipar o recebimento de');

    clickButton(el, 'Confirmar');
    const pay = http.expectOne({ method: 'POST', url: `${API}/transactions/5/pay` });
    expect(pay.request.body).toEqual({ paymentDate: todayIso() });
    pay.flush({ ...futureIncome, status: 'PAID' });
    listRequest(http).flush(page([]));
  });

  it('editar só este mês numa receita fixa já recebida envia a nova data do recebimento com a versão', async () => {
    const { http, el, fixture } = await setup([{ ...receivedIncome, recurrenceType: 'FIXED' }]);
    chooseAction(fixture, el, 'Bônus', 'Editar só este mês');
    expect(el.querySelector('label[for="editDue"]')?.textContent).toContain('Data do recebimento');
    expect(el.querySelector('[role="dialog"]')?.textContent).toContain('Entra na conta na data informada');

    const future = dayIso(20);
    fillDate(el, '#editDue', future);
    fixture.detectChanges();
    expect(el.querySelector('[role="dialog"]')?.textContent).toContain('Fica a receber até');

    clickButton(el, 'Salvar');
    const patch = http.expectOne({ method: 'PATCH', url: `${API}/transactions/6` });
    expect(patch.request.body).toMatchObject({ description: 'Bônus', dueDate: future, version: 0 });
    patch.flush({ ...receivedIncome, dueDate: future, status: 'PENDING' });
    listRequest(http).flush(page([]));
  });

  it('excluir receita avulsa recebida avisa que o valor sai do saldo', async () => {
    const { http, el, fixture } = await setup([receivedIncome]);
    chooseAction(fixture, el, 'Bônus', 'Excluir');
    http
      .expectOne({ method: 'GET', url: `${API}/transaction-groups/105/impact` })
      .flush({ paidCount: 1, pendingCount: 0, paidAmount: '800.00', pendingAmount: '0.00' });
    fixture.detectChanges();
    expect(el.querySelector('[role="alertdialog"]')?.textContent).toContain('sai do saldo da conta');
    expect(el.querySelector('[role="alertdialog"]')?.textContent).toContain('R$ 800,00');
    clickButton(el, 'Excluir "Bônus"');
    http.expectOne((r) => r.method === 'DELETE' && r.url === `${API}/transaction-groups/105`).flush(null, { status: 204, statusText: 'No Content' });
    listRequest(http).flush(page([]));
  });

  it('lançamento fixo oferece alterar o valor a partir do mês e encerrar (com confirmação)', async () => {
    const { http, el, fixture } = await setup();
    expect(menuLabels(fixture, el, 'Salário')).toContain('Alterar valor daqui');
    chooseAction(fixture, el, 'Salário', 'Encerrar aqui');
    http.expectNone({ method: 'POST', url: `${API}/transaction-groups/103/end` });
    expect(el.querySelector('[role="alertdialog"]')?.textContent).toContain('Encerrar Salário em 11/2026?');
    expect(el.querySelector('[role="alertdialog"]')?.textContent).toContain('as já pagas e as anteriores permanecem');
    clickButton(el, 'Encerrar lançamento');
    const end = http.expectOne({ method: 'POST', url: `${API}/transaction-groups/103/end` });
    expect(end.request.body).toEqual({ endMonth: '2026-11' });
    end.flush({});
    listRequest(http).flush(page([]));
  });

  it('erro do servidor ao pagar aparece como alerta', async () => {
    const { http, el, fixture } = await setup();
    chooseAction(fixture, el, 'Mercado', 'Pagar');
    clickButton(el, 'Confirmar');
    http.expectOne({ method: 'POST', url: `${API}/transactions/1/pay` }).flush(
      { code: 'CONFLICT', detail: 'Este lançamento já está pago.' },
      { status: 409, statusText: 'Conflict' },
    );
    fixture.detectChanges();
    expect(el.textContent).toContain('Este lançamento já está pago.');
  });

  describe('pesquisa por descrição', () => {
    afterEach(() => jest.useRealTimers());

    it('aplica debounce, envia q combinado com filtros, mostra estado vazio contextual e limpa a busca', async () => {
      jest.useFakeTimers();
      const { http, el, fixture } = await setup();

      type(el, 'input[aria-label="Pesquisar por descrição"]', 'mercado');
      fixture.detectChanges();
      http.expectNone((r) => r.url === `${API}/transactions`);

      await jest.advanceTimersByTimeAsync(300);
      fixture.detectChanges();
      const req = listRequest(http);
      expect(req.request.params.get('q')).toBe('mercado');
      expect(req.request.params.get('page')).toBe('0');
      req.flush(page([]));
      fixture.detectChanges();

      expect(el.textContent).toContain('Nenhum lançamento encontrado');
      expect(el.textContent).toContain('Nenhum lançamento corresponde a "mercado".');

      (el.querySelector('button[aria-label="Limpar busca"]') as HTMLButtonElement).click();
      fixture.detectChanges();
      const cleared = listRequest(http);
      expect(cleared.request.params.has('q')).toBe(false);
      cleared.flush(page([pending]));
    });
  });

  it('abre já filtrada pelos parâmetros da rota (toque em um lembrete)', async () => {
    const ctx = (() => {
      TestBed.configureTestingModule({
        providers: [{ provide: ActivatedRoute, useValue: { snapshot: { queryParamMap: convertToParamMap({ month: '2026-12', status: 'PENDING' }) } } }],
      });
      return configureHttpTesting();
    })();
    const fixture = TestBed.createComponent(TransactionsPage);
    fixture.detectChanges();

    const request = ctx.http.expectOne((r) => r.url === `${API}/transactions`);
    expect(request.request.params.get('month')).toBe('2026-12');
    expect(request.request.params.get('status')).toBe('PENDING');
    request.flush(page([]));
    ctx.flushReference();
  });

  describe('no celular (layout compacto)', () => {
    const compact = { compact: true };

    it('mostra cartões em vez de tabela, com data, categoria, conta, valor e status', async () => {
      const { el } = await setup(undefined, compact);

      expect(el.querySelector('table')).toBeNull();
      const cards = el.querySelectorAll('[data-testid="transaction-card"]');
      expect(cards).toHaveLength(4);
      const mercado = cards[0].textContent ?? '';
      for (const text of ['Mercado', 'R$ 150,00', '15/11/2026', 'Alimentação', 'Itaú', 'Pend']) {
        expect(mercado).toContain(text);
      }
      expect(cards[1].textContent).toContain('Vencido');
      expect(cards[2].textContent).toContain('Pago');
      expect(el.textContent).toContain('4 lançamento(s)');
    });

    it('cada cartão tem menu de ações com rótulo acessível e área de toque confortável', async () => {
      const { el, fixture } = await setup(undefined, compact);

      for (const name of ['Mercado', 'Cinema', 'Salário']) {
        const button = el.querySelector(`button[aria-label="Ações para ${name}"]`) as HTMLButtonElement;
        expect(button).not.toBeNull();
        expect(button.className).toContain('gef-btn-sm');
      }
      expect(menuLabels(fixture, el, 'Mercado')).toEqual(['Pagar', 'Editar', 'Excluir']);
      expect(menuLabels(fixture, el, 'Cinema')).toEqual(['Editar', 'Desfazer', 'Excluir']);
      expect(menuLabels(fixture, el, 'Salário')).toContain('Alterar valor daqui');
      expect(menuLabels(fixture, el, 'Salário')).toContain('Encerrar aqui');
    });

    it('Novo lançamento e Filtros dividem a mesma linha e Filtros não ocupa a linha inteira', async () => {
      const { el, http } = await setup(undefined, compact);
      const filters = Array.from(el.querySelectorAll('header button')).find((b) => b.textContent?.includes('Filtros')) as HTMLElement;
      const create = Array.from(el.querySelectorAll('header button')).find((b) => b.textContent?.includes('Novo lançamento')) as HTMLElement;
      expect(filters.parentElement).toBe(create.parentElement);
      expect(filters.className).not.toContain('w-full');
      expect(create.className).toContain('flex-1');
      expect(el.querySelectorAll('button.w-full').length).toBe(0);
      http.verify();
    });

    it('os filtros ficam atrás do botão Filtros e aplicam a consulta', async () => {
      const { http, el, fixture } = await setup(undefined, compact);
      expect(el.querySelector('gef-select')).toBeNull();

      clickButton(el, 'Filtros');
      fixture.detectChanges();
      expect(el.querySelector('[role="dialog"][aria-label="Filtros"]')).not.toBeNull();
      pickOption(fixture, 'Status', 'Pendentes (todos)');
      fixture.detectChanges();

      const request = listRequest(http);
      expect(request.request.params.get('status')).toBe('PENDING');
      request.flush(page([pending]));
    });

    it('pagar abre o painel inferior e confirma o pagamento', async () => {
      const { http, el, fixture } = await setup(undefined, compact);

      chooseAction(fixture, el, 'Mercado', 'Pagar');
      const dialog = el.querySelector('[role="dialog"]') as HTMLElement;
      expect(dialog.classList).toContain('gef-sheet');
      expect(dialog.textContent).toContain('Registrar o pagamento de');

      clickButton(el, 'Confirmar');
      const pay = http.expectOne({ method: 'POST', url: `${API}/transactions/1/pay` });
      expect(pay.request.body).toEqual({ paymentDate: todayIso() });
      pay.flush({ ...pending, status: 'PAID', paymentDate: todayIso() });
      listRequest(http).flush(page([]));
    });

    it('pagar com a data apagada mostra o aviso dentro do painel inferior, junto ao campo', async () => {
      const { http, el, fixture } = await setup(undefined, compact);

      chooseAction(fixture, el, 'Mercado', 'Pagar');
      type(el, '#paymentDate', '');
      clickButton(el, 'Confirmar');
      fixture.detectChanges();

      http.expectNone({ method: 'POST', url: `${API}/transactions/1/pay` });
      const sheet = el.querySelector('[role="dialog"].gef-sheet') as HTMLElement;
      const alert = sheet.querySelector('[role="alert"]') as HTMLElement;
      expect(alert.textContent).toContain('Informe uma data válida');
      expect(el.querySelectorAll('[role="alert"]')).toHaveLength(1);
    });

    it('Novo lançamento abre o formulário em um painel inferior', async () => {
      const { el, fixture, flushReference } = await setup(undefined, compact);

      clickButton(el, 'Novo lançamento');
      fixture.detectChanges();
      flushReference(); // o formulário atualiza contas e categorias ao abrir
      fixture.detectChanges();

      const dialog = el.querySelector('[role="dialog"][aria-label="Novo lançamento"]') as HTMLElement;
      expect(dialog).not.toBeNull();
      expect(dialog.querySelector('form')).not.toBeNull();
    });
  });
});

describe('TransactionsPage - toque duplo', () => {
  afterEach(() => TestBed.inject(HttpTestingController).verify());

  it('tocar duas vezes em Confirmar registra o pagamento uma única vez', async () => {
    const ctx = configureHttpTesting();
    const fixture = TestBed.createComponent(TransactionsPage);
    fixture.detectChanges();
    ctx.http.expectOne((r) => r.url === `${API}/transactions`).flush(page([pending]));
    ctx.flushReference();
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;

    chooseAction(fixture, el, 'Mercado', 'Pagar');
    const confirm = Array.from(el.querySelectorAll('button')).find((b) => b.textContent?.trim() === 'Confirmar') as HTMLButtonElement;
    confirm.click();
    confirm.click();

    ctx.http.expectOne({ method: 'POST', url: `${API}/transactions/1/pay` }).flush({ ...pending, status: 'PAID' });
    ctx.http.expectOne((r) => r.method === 'GET' && r.url === `${API}/transactions`).flush(page([]));
  });
});

describe('TransactionsPage - dados que mudam por fora da tela', () => {
  afterEach(() => TestBed.inject(HttpTestingController).verify());

  it('recarrega a lista quando as operações pendentes são enviadas', async () => {
    const ctx = configureHttpTesting();
    const fixture = TestBed.createComponent(TransactionsPage);
    fixture.detectChanges();
    ctx.http.expectOne((r) => r.url === `${API}/transactions`).flush(page([pending]));
    ctx.flushReference();
    fixture.detectChanges();
    await fixture.whenStable();

    TestBed.inject(NoticeService).dataChanged();
    fixture.detectChanges();
    await fixture.whenStable();

    ctx.http.expectOne((r) => r.method === 'GET' && r.url === `${API}/transactions`).flush(page([paid]));
  });
});

describe('TransactionsPage - itens pendentes de envio (app móvel)', () => {
  afterEach(() => TestBed.inject(HttpTestingController).verify());

  async function setup(compact: boolean) {
    TestBed.configureTestingModule({
      providers: [
        { provide: Viewport, useValue: { compact: signal(compact) } },
        { provide: PENDING_MARKER, useValue: (tx: { id: number }) => tx.id === 1 },
      ],
    });
    const ctx = configureHttpTesting();
    const fixture = TestBed.createComponent(TransactionsPage);
    fixture.detectChanges();
    ctx.http.expectOne((r) => r.url === `${API}/transactions`).flush(page([pending, late]));
    ctx.flushReference();
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  }

  it('no celular, o item pendente de envio mostra o selo e não oferece ações; os demais seguem normais', async () => {
    const el = await setup(true);
    const cards = el.querySelectorAll('[data-testid="transaction-card"]');

    expect(cards[0].textContent).toContain('Pendente de envio');
    expect(cards[0].querySelectorAll('button')).toHaveLength(0);
    expect(cards[1].textContent).not.toContain('Pendente de envio');
    expect(cards[1].querySelector('button[aria-label="Ações para Luz"]')).not.toBeNull();
  });

  it('na tabela também', async () => {
    const el = await setup(false);
    const rows = el.querySelectorAll('tbody tr');

    expect(rows[0].textContent).toContain('Pendente de envio');
    expect(rows[0].querySelectorAll('button')).toHaveLength(0);
    expect(rows[1].querySelector('button')).not.toBeNull();
  });
});

describe('TransactionsPage - alterações pendentes de envio e exclusão sem conexão (app móvel)', () => {
  afterEach(() => {
    jest.useRealTimers();
    TestBed.inject(HttpTestingController).verify();
  });

  async function setup(options: { compact?: boolean; offlineWrites?: boolean; content?: unknown[] } = {}) {
    TestBed.configureTestingModule({
      providers: [
        { provide: Viewport, useValue: { compact: signal(options.compact ?? false) } },
        { provide: PENDING_CHANGE, useValue: (tx: { id: number }) => tx.id === 2 },
        { provide: OFFLINE_WRITES, useValue: options.offlineWrites ?? true },
      ],
    });
    const ctx = configureHttpTesting();
    const fixture = TestBed.createComponent(TransactionsPage);
    fixture.detectChanges();
    ctx.http.expectOne((r) => r.url === `${API}/transactions`).flush(page(options.content ?? [pending, late]));
    ctx.flushReference();
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    return { ...ctx, fixture, el: fixture.nativeElement as HTMLElement };
  }

  const listRequest = (http: HttpTestingController) => http.expectOne((r) => r.method === 'GET' && r.url === `${API}/transactions`);
  const offlineError = { status: 0, statusText: 'Offline' };
  const clickDelete = (fixture: { detectChanges(): void }, el: HTMLElement, description: string) =>
    chooseAction(fixture, el, description, 'Excluir');

  it('item real com alteração pendente mostra o selo e continua com as ações (pagar, editar, excluir)', async () => {
    const { el, fixture } = await setup({ compact: true });
    const cards = el.querySelectorAll('[data-testid="transaction-card"]');

    expect(cards[0].textContent).not.toContain('Pendente de envio');
    expect(cards[1].textContent).toContain('Pendente de envio');
    expect(cards[1].querySelector('button[aria-label="Ações para Luz"]')).not.toBeNull();
    expect(menuLabels(fixture, el, 'Luz')).toEqual(['Pagar', 'Editar', 'Excluir']);
  });

  it('na tabela também', async () => {
    const { el } = await setup({ compact: false });
    const rows = el.querySelectorAll('tbody tr');

    expect(rows[0].textContent).not.toContain('Pendente de envio');
    expect(rows[1].textContent).toContain('Pendente de envio');
    expect(rows[1].querySelector('button[aria-label="Ações para Luz"]')).not.toBeNull();
  });

  it('sem conexão, excluir abre a confirmação mesmo sem o impacto, avisando que será aplicado ao reconectar', async () => {
    const { http, el, fixture } = await setup();

    clickDelete(fixture, el, 'Mercado');
    http.expectOne({ method: 'GET', url: `${API}/transaction-groups/100/impact` }).flush({ code: 'OFFLINE_REQUIRES_CONNECTION' }, offlineError);
    fixture.detectChanges();

    const dialog = el.querySelector('[role="alertdialog"]') as HTMLElement;
    expect(dialog.textContent).toContain('Excluir Mercado?');
    expect(dialog.querySelector('[data-testid="delete-offline-note"]')?.textContent).toContain('será aplicada quando a conexão voltar');
    expect(dialog.textContent).not.toContain('NaN');
    http.expectNone((r) => r.method === 'DELETE');

    clickButton(el, 'Excluir "Mercado"');
    const del = http.expectOne((r) => r.method === 'DELETE' && r.url === `${API}/transaction-groups/100`);
    expect(del.request.params.get('confirm')).toBe('true');
    del.flush({}, { status: 202, statusText: 'Accepted' });
    listRequest(http).flush(page([late]));
    fixture.detectChanges();
    expect(TestBed.inject(NoticeService).toasts()[0].message).toBe('Exclusão registrada. Será aplicada quando a conexão voltar.');
  });

  it('com conexão (impacto consultado e exclusão aplicada na hora), o aviso diz que o lançamento foi excluído', async () => {
    const { http, el, fixture } = await setup();

    clickDelete(fixture, el, 'Mercado');
    http.expectOne({ method: 'GET', url: `${API}/transaction-groups/100/impact` }).flush({ paidCount: 0, pendingCount: 1, paidAmount: '0.00', pendingAmount: '150.00' });
    fixture.detectChanges();
    clickButton(el, 'Excluir "Mercado"');
    http.expectOne((r) => r.method === 'DELETE' && r.url === `${API}/transaction-groups/100`).flush(null, { status: 204, statusText: 'No Content' });
    listRequest(http).flush(page([late]));

    expect(TestBed.inject(NoticeService).toasts()[0].message).toBe('Lançamento excluído.');
  });

  it('impacto consultado, mas a exclusão falha por rede e vai para a fila (202): o aviso diz que foi registrada, não excluída', async () => {
    const { http, el, fixture } = await setup();

    clickDelete(fixture, el, 'Mercado');
    http.expectOne({ method: 'GET', url: `${API}/transaction-groups/100/impact` }).flush({ paidCount: 0, pendingCount: 1, paidAmount: '0.00', pendingAmount: '150.00' });
    fixture.detectChanges();
    clickButton(el, 'Excluir "Mercado"');
    http.expectOne((r) => r.method === 'DELETE').flush({}, { status: 202, statusText: 'Accepted' });
    listRequest(http).flush(page([late]));

    expect(TestBed.inject(NoticeService).toasts()[0].message).toBe('Exclusão registrada. Será aplicada quando a conexão voltar.');
  });

  it('sem o impacto mas com a exclusão aplicada na hora (rede lenta que respondeu ao DELETE): o aviso diz que foi excluído', async () => {
    jest.useFakeTimers();
    const { http, el, fixture } = await setup();

    clickDelete(fixture, el, 'Mercado');
    http.expectOne({ method: 'GET', url: `${API}/transaction-groups/100/impact` });
    await jest.advanceTimersByTimeAsync(3_001);
    fixture.detectChanges();
    clickButton(el, 'Excluir "Mercado"');
    http.expectOne((r) => r.method === 'DELETE').flush(null, { status: 204, statusText: 'No Content' });
    listRequest(http).flush(page([late]));

    expect(TestBed.inject(NoticeService).toasts()[0].message).toBe('Lançamento excluído.');
  });

  it('com conexão, a confirmação continua mostrando o impacto, sem o aviso de reconexão', async () => {
    const { http, el, fixture } = await setup();

    clickDelete(fixture, el, 'Mercado');
    http.expectOne({ method: 'GET', url: `${API}/transaction-groups/100/impact` }).flush({ paidCount: 2, pendingCount: 3, paidAmount: '20.00', pendingAmount: '30.00' });
    fixture.detectChanges();

    const dialog = el.querySelector('[role="alertdialog"]') as HTMLElement;
    expect(dialog.textContent).toContain('3 lançamento(s)');
    expect(dialog.querySelector('[data-testid="delete-offline-note"]')).toBeNull();
  });

  it('rede "conectada" que não responde: o impacto não é esperado para sempre, a confirmação abre depois de alguns segundos', async () => {
    jest.useFakeTimers();
    const { http, el, fixture } = await setup();

    clickDelete(fixture, el, 'Mercado');
    const impact = http.expectOne({ method: 'GET', url: `${API}/transaction-groups/100/impact` });
    await jest.advanceTimersByTimeAsync(2_999);
    fixture.detectChanges();
    expect(el.querySelector('[role="alertdialog"]')).toBeNull();
    await jest.advanceTimersByTimeAsync(2);
    fixture.detectChanges();

    expect(impact.cancelled).toBe(true);
    // rede lenta, não ausente: o aviso não diz "Sem conexão"
    const note = el.querySelector('[data-testid="delete-offline-note"]')?.textContent ?? '';
    expect(note).toContain('conexão está lenta');
    expect(note).not.toContain('Sem conexão');
  });

  it('erro do servidor ao consultar o impacto continua sendo mostrado como erro, sem abrir a confirmação', async () => {
    const { http, el, fixture } = await setup();

    clickDelete(fixture, el, 'Mercado');
    http.expectOne({ method: 'GET', url: `${API}/transaction-groups/100/impact` }).flush({}, { status: 500, statusText: 'Server Error' });
    fixture.detectChanges();

    expect(el.querySelector('[role="alertdialog"]')).toBeNull();
    expect(el.querySelector('[role="alert"]')?.textContent).toContain('erro inesperado');
  });

  it('no web (sem fila offline), falta de conexão ao consultar o impacto segue sendo um erro, sem confirmação', async () => {
    const { http, el, fixture } = await setup({ offlineWrites: false });

    clickDelete(fixture, el, 'Mercado');
    http.expectOne({ method: 'GET', url: `${API}/transaction-groups/100/impact` }).flush({}, offlineError);
    fixture.detectChanges();

    expect(el.querySelector('[role="alertdialog"]')).toBeNull();
    expect(el.querySelector('[role="alert"]')?.textContent).toContain('Sem conexão');
  });

  it('editar valor e vencimento sem conexão: o envio é aceito, a lista recarrega e o painel fecha', async () => {
    const { http, el, fixture } = await setup({ content: [pending, { ...late, recurrenceType: 'FIXED' }] });

    chooseAction(fixture, el, 'Luz', 'Editar só este mês');
    fillDate(el, '#editDue', '2026-11-25');
    clickButton(el, 'Salvar');
    const patch = http.expectOne((r) => r.method === 'PATCH' && r.url === `${API}/transactions/2`);
    expect(patch.request.body).toMatchObject({ description: 'Luz', dueDate: '2026-11-25', version: 0 });
    patch.flush({}, { status: 202, statusText: 'Accepted' });
    listRequest(http).flush(page([pending, late]));
    fixture.detectChanges();

    expect(el.querySelector('[role="dialog"]')).toBeNull();
  });

  describe('pagamento de crediário (escolha da conta pagadora)', () => {
    const accountsWithStoreCredit = [
      ...ACCOUNTS,
      { id: 3, name: 'Carteira', type: 'CASH', icon: 'cash', active: true, version: 0 },
      { id: 4, name: 'Casas Bahia', type: 'STORE_CREDIT', icon: 'shopping-bag', active: true, version: 0 },
    ];
    const credPending = { ...pending, id: 50, groupId: 500, accountId: 4, description: 'Fogão' };
    const credPaid = { ...credPending, id: 51, status: 'PAID', paymentDate: '2026-11-10', paidFromAccountId: 3 };

    async function setupCrediario(content: unknown[], accounts = accountsWithStoreCredit) {
      const ctx = configureHttpTesting();
      const fixture = TestBed.createComponent(TransactionsPage);
      fixture.detectChanges();
      ctx.http.expectOne((r) => r.url === `${API}/transactions`).flush(page(content));
      ctx.http.expectOne((r) => r.url === `${API}/accounts`).flush(accounts);
      ctx.http.expectOne((r) => r.url === `${API}/categories`).flush(CATEGORIES);
      fixture.detectChanges();
      await fixture.whenStable();
      fixture.detectChanges();
      return { ...ctx, fixture, el: fixture.nativeElement as HTMLElement };
    }

    it('exige escolher a conta pagadora e envia paidFromAccountId ao pagar crediário', async () => {
      const { http, el, fixture } = await setupCrediario([credPending]);

      chooseAction(fixture, el, 'Fogão', 'Pagar');
      expect(el.querySelector('[data-field="paidFromAccountId"]')).not.toBeNull();

      clickButton(el, 'Confirmar');
      fixture.detectChanges();
      http.expectNone((r) => r.method === 'POST' && r.url === `${API}/transactions/50/pay`);
      expect(el.querySelector('#panel-error')?.textContent).toContain('Escolha de qual conta o pagamento saiu.');

      (el.querySelector('[data-field="paidFromAccountId"] button[aria-haspopup]') as HTMLButtonElement).click();
      fixture.detectChanges();
      const opt = Array.from(document.querySelectorAll<HTMLElement>('[role="option"]')).find((o) => o.textContent?.includes('Carteira'))!;
      opt.click();
      fixture.detectChanges();

      clickButton(el, 'Confirmar');
      const post = http.expectOne((r) => r.method === 'POST' && r.url === `${API}/transactions/50/pay`);
      expect(post.request.body).toEqual({ paymentDate: todayIso(), paidFromAccountId: 3 });
      post.flush(credPaid);
      listRequest(http).flush(page([credPaid]));
      fixture.detectChanges();

      expect(el.querySelector('[data-testid="paid-from"]')?.textContent).toContain('Pago via Carteira');
    });

    it('pré-seleciona a conta pagadora quando há apenas uma conta elegível', async () => {
      const onlyOnePayer = [ACCOUNTS[0], accountsWithStoreCredit[3]];
      const { http, el, fixture } = await setupCrediario([credPending], onlyOnePayer);

      chooseAction(fixture, el, 'Fogão', 'Pagar');
      clickButton(el, 'Confirmar');

      const post = http.expectOne((r) => r.method === 'POST' && r.url === `${API}/transactions/50/pay`);
      expect(post.request.body).toEqual({ paymentDate: todayIso(), paidFromAccountId: 1 });
      post.flush({ ...credPaid, paidFromAccountId: 1 });
      listRequest(http).flush(page([{ ...credPaid, paidFromAccountId: 1 }]));
    });
  });
});
