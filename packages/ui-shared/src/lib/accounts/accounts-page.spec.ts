import { invoiceDueDate, todayIso } from '@gefinc/utils';
import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { API_BASE_URL, CLIENT_KIND, MemoryTokenStore, NoticeService, TokenStore, authInterceptor } from '../api';
import { Viewport } from '../viewport/viewport';
import { actionMenuLabels, chooseAction, pickOption, selectTrigger } from '../../testing/testbed';
import { AccountsPage } from './accounts-page';

const API = '/api/v1';
const itau = { id: 7, name: 'Alfa pessoal', type: 'CHECKING', holderType: 'PF', icon: 'bank', active: true, version: 1 };
const inter = { id: 8, name: 'Gama empresa', type: 'CHECKING', holderType: 'PJ', icon: 'building', active: true, version: 1 };
const nubank = {
  id: 1, name: 'Beta', type: 'CREDIT_CARD', closingDay: 10, dueDay: 17, holderType: 'PF', icon: 'card',
  bankAccountId: 7, bankAccountName: 'Alfa pessoal', active: true, version: 0,
};
const carteira = { id: 2, name: 'Carteira', type: 'CASH', icon: 'cash', active: true, version: 3 };
const antigo = { id: 3, name: 'Cartão antigo', type: 'CREDIT_CARD', closingDay: 1, dueDay: 8, icon: 'card', active: true, version: 0 };

const noBalances = { asOf: '2026-11-10', total: '0.00', accounts: [], unlinkedCardPayments: '0.00' };
const withBalances = {
  asOf: '2026-11-10',
  total: '1300.00',
  accounts: [
    { accountId: 7, name: 'Alfa pessoal', type: 'CHECKING', active: true, balance: '1500.00', openingBalance: '0.00' },
    { accountId: 2, name: 'Carteira', type: 'CASH', active: true, balance: '-200.00', openingBalance: '0.00' },
  ],
  unlinkedCardPayments: '0.00',
};

function setup(compact = false) {
  TestBed.configureTestingModule({
    providers: [
      { provide: Viewport, useValue: { compact: signal(compact) } },
      provideHttpClient(withInterceptors([authInterceptor])),
      provideHttpClientTesting(),
      { provide: API_BASE_URL, useValue: API },
      { provide: CLIENT_KIND, useValue: 'web' },
      { provide: TokenStore, useClass: MemoryTokenStore },
    ],
  });
  const http = TestBed.inject(HttpTestingController);
  const fixture = TestBed.createComponent(AccountsPage);
  fixture.detectChanges();
  const expectList = (inactive: boolean) =>
    http.expectOne((r) => r.method === 'GET' && r.url === `${API}/accounts` && r.params.get('includeInactive') === String(inactive));
  const expectBalances = () => http.expectOne((r) => r.method === 'GET' && r.url === `${API}/balances`);
  return { http, fixture, el: fixture.nativeElement as HTMLElement, expectList, expectBalances };
}

function click(el: HTMLElement, label: string) {
  const button = Array.from(el.querySelectorAll('button')).find((b) => b.textContent?.trim() === label) as HTMLButtonElement;
  button.click();
}

function type(el: HTMLElement, selector: string, value: string) {
  const input = el.querySelector(selector) as HTMLInputElement;
  input.value = value;
  input.dispatchEvent(new Event('input'));
}

/** Abre a página de uma conta pela lista e, se pedido, a aba de cartões. */
function openAccount(el: HTMLElement, fixture: { detectChanges(): void }, name: string, tab?: 'cards') {
  const button = Array.from(el.querySelectorAll<HTMLButtonElement>('[data-testid="open-account"]')).find((b) => b.textContent?.includes(name));
  if (!button) throw new Error(`Conta ${name} não está na lista`);
  button.click();
  fixture.detectChanges();
  if (tab === 'cards') {
    const radio = Array.from(el.querySelectorAll<HTMLInputElement>('[data-testid="account-tabs"] input')).find((i) =>
      i.closest('label')?.textContent?.includes('Cartões'),
    );
    radio!.click();
    fixture.detectChanges();
  }
}

describe('AccountsPage', () => {
  afterEach(() => {
    const http = TestBed.inject(HttpTestingController);
    // Os saldos têm carga própria: o que um teste não tratou é respondido aqui, antes de conferir pendências.
    http.match((r) => r.method === 'GET' && r.url === `${API}/balances`).forEach((r) => r.flush(noBalances));
    // Caixinhas também têm carga própria; sem caixinha a tela fica como antes.
    http.match((r) => r.method === 'GET' && r.url === `${API}/savings-boxes`).forEach((r) => r.flush([]));
    // Fatura atual dos cartões: sem resposta, o cartão mostra o traço como antes.
    http.match((r) => r.method === 'GET' && r.url === `${API}/invoices/projection`).forEach((r) => r.flush({ months: [], cards: [] }));
    http.verify();
  });

  it('mostra carregamento e depois a tabela com tipo e dias do cartão', async () => {
    const { el, fixture, expectList } = setup();
    expect(el.textContent).toContain('Carregando contas');

    expectList(false).flush([nubank, carteira]);
    fixture.detectChanges();

    expect(el.textContent).toContain('Beta');
    expect(el.textContent).toContain('Cartão de crédito');
    expect(el.textContent).toContain('dia 10');
    expect(el.textContent).toContain('dia 17');
    expect(el.textContent).toContain('Dinheiro');
  });

  it('sem contas mostra o estado vazio com orientação', async () => {
    const { el, fixture, expectList } = setup();
    expectList(false).flush([]);
    fixture.detectChanges();
    expect(el.textContent).toContain('Nenhuma conta cadastrada');
  });

  it('falha ao carregar mostra o erro com nova tentativa', async () => {
    const { el, fixture, expectList } = setup();
    expectList(false).flush({}, { status: 500, statusText: 'Server Error' });
    fixture.detectChanges();
    expect(el.querySelector('[role="alert"]')?.textContent).toContain('erro inesperado');
    click(el, 'Tentar novamente');
    expectList(false).flush([]);
  });

  it('cartão sem os dias não é enviado; com conta e dias cria o cartão vinculado e recarrega', async () => {
    const { http, el, fixture, expectList } = setup();
    expectList(false).flush([itau]);
    fixture.detectChanges();

    click(el, 'Nova conta');
    fixture.detectChanges();
    type(el, '#name', 'Beta');
    pickOption(fixture, 'Tipo', 'Cartão de crédito');
    (el.querySelector('form') as HTMLFormElement).dispatchEvent(new Event('submit'));
    fixture.detectChanges();
    http.expectNone({ method: 'POST', url: `${API}/accounts` });
    expect(el.textContent).toContain('Informe um dia entre 1 e 31.');

    (el.querySelector('[data-field="bankAccountId"] button[aria-haspopup]') as HTMLButtonElement).click();
    fixture.detectChanges();
    (document.querySelector('[role="option"]') as HTMLElement).click();
    fixture.detectChanges();
    type(el, '#closingDay', '10');
    type(el, '#dueDay', '17');
    (el.querySelector('form') as HTMLFormElement).dispatchEvent(new Event('submit'));
    const post = http.expectOne({ method: 'POST', url: `${API}/accounts` });
    expect(post.request.body).toEqual({ name: 'Beta', type: 'CREDIT_CARD', closingDay: 10, dueDay: 17, bankAccountId: 7 });
    post.flush({ ...nubank }, { status: 201, statusText: 'Created' });
    expectList(false).flush([itau, nubank]);
  });

  it('cadastrar mostra uma confirmação e inativar oferece Desfazer', async () => {
    const { http, el, fixture, expectList } = setup();
    const notices = TestBed.inject(NoticeService);
    expectList(false).flush([carteira]);
    fixture.detectChanges();

    chooseAction(fixture, el, 'Carteira', 'Inativar');
    http.expectOne({ method: 'PUT', url: `${API}/accounts/2` }).flush({ ...carteira, active: false, version: 4 });
    expectList(false).flush([]);
    const [toast] = notices.toasts();
    expect(toast.message).toBe('Conta inativada.');

    notices.runUndo(toast.id);
    const put = http.expectOne({ method: 'PUT', url: `${API}/accounts/2` });
    expect(put.request.body).toMatchObject({ active: true, version: 4 });
    put.flush({ ...carteira, version: 5 });
    expectList(false).flush([carteira]);
  });

  it('inativar envia a versão atual e recarrega a lista', async () => {
    const { http, el, fixture, expectList } = setup();
    expectList(false).flush([carteira]);
    fixture.detectChanges();

    chooseAction(fixture, el, 'Carteira', 'Inativar');
    const put = http.expectOne({ method: 'PUT', url: `${API}/accounts/2` });
    expect(put.request.body).toMatchObject({ active: false, version: 3, name: 'Carteira', type: 'CASH', icon: 'cash' });
    put.flush({ ...carteira, active: false, version: 4 });
    expectList(false).flush([]);
  });

  it('inativar repassa a cor da conta no PUT (e conta sem cor não envia o campo)', async () => {
    const { http, el, fixture, expectList } = setup();
    expectList(false).flush([{ ...carteira, colorHex: '#16A34A' }]);
    fixture.detectChanges();
    chooseAction(fixture, el, 'Carteira', 'Inativar');
    const put = http.expectOne({ method: 'PUT', url: `${API}/accounts/2` });
    expect(put.request.body).toMatchObject({ active: false, version: 3, colorHex: '#16A34A' });
    put.flush({ ...carteira, colorHex: '#16A34A', active: false, version: 4 });
    expectList(false).flush([]);
  });

  it('inativar conta sem cor (ou de cópia local antiga) não envia colorHex', async () => {
    const { http, el, fixture, expectList } = setup();
    expectList(false).flush([carteira]);
    fixture.detectChanges();
    chooseAction(fixture, el, 'Carteira', 'Inativar');
    const put = http.expectOne({ method: 'PUT', url: `${API}/accounts/2` });
    expect(put.request.body).not.toHaveProperty('colorHex');
    put.flush({ ...carteira, active: false, version: 4 });
    expectList(false).flush([]);
  });

  describe('excluir conta (confirmação e guarda de integridade)', () => {
    const free = { canDelete: true, transactionCount: 0, invoicePaymentCount: 0, linkedCards: [], openingBalance: '0.00' };
    const used = { canDelete: false, transactionCount: 12, invoicePaymentCount: 2, linkedCards: [{ id: 1, name: 'Beta' }], openingBalance: '0.00' };
    const dialog = (el: HTMLElement) => el.querySelector('[role="alertdialog"]') as HTMLElement | null;
    const confirmButton = (el: HTMLElement) => el.querySelector('[data-testid="confirm-confirm"]') as HTMLButtonElement;

    async function open(prepared: object) {
      const ctx = setup();
      ctx.expectList(false).flush([nubank]);
      ctx.fixture.detectChanges();
      chooseAction(ctx.fixture, ctx.el, 'Beta', 'Excluir');
      ctx.http.expectOne({ method: 'GET', url: `${API}/accounts/1/usage` }).flush(prepared);
      ctx.fixture.detectChanges();
      return ctx;
    }

    it('Excluir só consulta o uso e abre a confirmação: nada é excluído antes de confirmar', async () => {
      const { http, el, fixture } = await open(free);
      http.expectNone({ method: 'DELETE', url: `${API}/accounts/1` });
      const box = dialog(el) as HTMLElement;
      expect(box.textContent).toContain('A conta "Beta" será excluída definitivamente. Esta ação não pode ser desfeita.');
      expect(confirmButton(el).textContent?.trim()).toBe('Excluir conta "Beta"');
      expect(document.activeElement).toBe(el.querySelector('[data-testid="confirm-cancel"]'));

      (el.querySelector('[data-testid="confirm-cancel"]') as HTMLButtonElement).click();
      fixture.detectChanges();
      expect(dialog(el)).toBeNull();
      http.expectNone({ method: 'DELETE', url: `${API}/accounts/1` });
    });

    it('Escape cancela sem excluir', async () => {
      const { http, el, fixture } = await open(free);
      (dialog(el) as HTMLElement).dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      fixture.detectChanges();
      expect(dialog(el)).toBeNull();
      http.expectNone({ method: 'DELETE', url: `${API}/accounts/1` });
    });

    it('confirmar exclui, fecha, recarrega a lista e avisa; o duplo toque envia uma só exclusão', async () => {
      const { http, el, fixture, expectList } = await open(free);
      const notices = TestBed.inject(NoticeService);
      confirmButton(el).click();
      fixture.detectChanges();
      expect(confirmButton(el).disabled).toBe(true);
      expect(confirmButton(el).textContent?.trim()).toBe('Excluindo…');
      confirmButton(el).click();
      http.expectOne({ method: 'DELETE', url: `${API}/accounts/1` }).flush(null, { status: 204, statusText: 'No Content' });
      expectList(false).flush([]);
      fixture.detectChanges();

      expect(dialog(el)).toBeNull();
      expect(notices.toasts()[0].message).toBe('Conta excluída.');
    });

    it('conta com dados mostra o bloqueio composto e oferece Inativar conta em vez de excluir', async () => {
      const { http, el, fixture, expectList } = await open(used);
      const text = dialog(el)?.textContent ?? '';
      expect(text).toContain(
        'A conta "Beta" não pode ser excluída: possui 12 lançamentos, 2 pagamentos de fatura e cartão vinculado (Beta). Inative a conta para preservar o histórico.',
      );
      expect(confirmButton(el)).toBeNull();
      expect(el.querySelector('[data-testid="confirm-cancel"]')?.textContent?.trim()).toBe('Fechar');

      (el.querySelector('[data-testid="confirm-inactivate"]') as HTMLButtonElement).click();
      fixture.detectChanges();
      expect(dialog(el)).toBeNull();
      http.expectNone({ method: 'DELETE', url: `${API}/accounts/1` });
      // banco ou cartão sem cartões vinculados inativa direto
      http.expectOne({ method: 'PUT', url: `${API}/accounts/1` }).flush({ ...nubank, active: false, version: 1 });
      expectList(false).flush([]);
    });

    it('conta inativa bloqueada não oferece Inativar conta', async () => {
      const ctx = setup();
      ctx.expectList(false).flush([{ ...nubank, active: false }]);
      ctx.fixture.detectChanges();
      chooseAction(ctx.fixture, ctx.el, 'Beta', 'Excluir');
      ctx.http.expectOne({ method: 'GET', url: `${API}/accounts/1/usage` }).flush(used);
      ctx.fixture.detectChanges();
      expect(ctx.el.querySelector('[data-testid="confirm-blocked"]')).not.toBeNull();
      expect(ctx.el.querySelector('[data-testid="confirm-inactivate"]')).toBeNull();
    });

    it('saldo inicial diferente de zero orienta a zerá-lo', async () => {
      const { el } = await open({ ...free, canDelete: false, openingBalance: '500.00' });
      expect(dialog(el)?.textContent).toContain('possui saldo inicial de R$ 500,00. Zere o saldo inicial para poder excluir.');
    });

    it('409 ao confirmar mantém o diálogo aberto e atualiza a prévia com o bloqueio atual', async () => {
      const { http, el, fixture } = await open(free);
      confirmButton(el).click();
      http
        .expectOne({ method: 'DELETE', url: `${API}/accounts/1` })
        .flush({ code: 'ACCOUNT_IN_USE', detail: 'Esta conta passou a ter lançamentos.' }, { status: 409, statusText: 'Conflict' });
      http.expectOne({ method: 'GET', url: `${API}/accounts/1/usage` }).flush(used);
      fixture.detectChanges();

      expect(dialog(el)).not.toBeNull();
      expect(el.querySelector('[data-testid="confirm-blocked"]')?.textContent).toContain('possui 12 lançamentos');
      expect(confirmButton(el)).toBeNull();
    });

    it('409 com a prévia ainda livre mostra a mensagem do servidor dentro do diálogo', async () => {
      const { http, el, fixture } = await open(free);
      confirmButton(el).click();
      http
        .expectOne({ method: 'DELETE', url: `${API}/accounts/1` })
        .flush({ code: 'ACCOUNT_IN_USE', detail: 'Esta conta passou a ter lançamentos.' }, { status: 409, statusText: 'Conflict' });
      http.expectOne({ method: 'GET', url: `${API}/accounts/1/usage` }).flush(free);
      fixture.detectChanges();
      expect(el.querySelector('[data-testid="confirm-error"]')?.textContent).toContain('passou a ter lançamentos');
      expect(confirmButton(el)).not.toBeNull();
    });

    it('404 ao excluir trata como já excluída e recarrega', async () => {
      const { http, el, fixture, expectList } = await open(free);
      confirmButton(el).click();
      http.expectOne({ method: 'DELETE', url: `${API}/accounts/1` }).flush({ code: 'NOT_FOUND' }, { status: 404, statusText: 'Not Found' });
      expectList(false).flush([]);
      fixture.detectChanges();
      expect(dialog(el)).toBeNull();
    });

    it('outro erro aparece dentro do diálogo, que continua aberto', async () => {
      const { http, el, fixture } = await open(free);
      confirmButton(el).click();
      http.expectOne({ method: 'DELETE', url: `${API}/accounts/1` }).flush({}, { status: 500, statusText: 'Server Error' });
      fixture.detectChanges();
      expect(dialog(el)).not.toBeNull();
      expect(el.querySelector('[data-testid="confirm-error"]')?.textContent).toContain('erro inesperado');
    });

    it('falha ao consultar o uso mostra o erro na tela e não abre o diálogo', async () => {
      const { http, el, fixture, expectList } = setup();
      expectList(false).flush([nubank]);
      fixture.detectChanges();
      chooseAction(fixture, el, 'Beta', 'Excluir');
      http.expectOne({ method: 'GET', url: `${API}/accounts/1/usage` }).flush({}, { status: 500, statusText: 'Server Error' });
      fixture.detectChanges();
      expect(dialog(el)).toBeNull();
      expect(el.querySelector('[role="alert"]')?.textContent).toContain('erro inesperado');
    });
  });

  it('mostrar inativas pede a lista completa', async () => {
    const { el, fixture, expectList } = setup();
    expectList(false).flush([nubank]);
    fixture.detectChanges();

    const checkbox = el.querySelector('input[type="checkbox"]') as HTMLInputElement;
    checkbox.checked = true;
    checkbox.dispatchEvent(new Event('change'));
    expectList(true).flush([nubank, { ...carteira, active: false }]);
    fixture.detectChanges();

    expect(el.textContent).toContain('Inativa');
  });

  it('Nova conta abre um modal (e não um bloco entre os controles da lista)', async () => {
    const { el, fixture, expectList } = setup();
    expectList(false).flush([itau, inter]);
    fixture.detectChanges();
    expect(el.querySelector('[role="dialog"]')).toBeNull();

    click(el, 'Nova conta');
    fixture.detectChanges();
    const dialog = el.querySelector('[role="dialog"]') as HTMLElement;
    expect(dialog.getAttribute('aria-label')).toBe('Nova conta');
    expect(dialog.querySelector('form')).not.toBeNull();
    // o formulário não fica entre o interruptor/filtros e a lista
    expect(el.querySelector('section > gef-account-form')).toBeNull();

    (dialog.querySelector('button[aria-label="Fechar"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(el.querySelector('[role="dialog"]')).toBeNull();
  });

  it('editar abre o modal com o título Editar conta', async () => {
    const { el, fixture, expectList } = setup();
    expectList(false).flush([carteira]);
    fixture.detectChanges();
    chooseAction(fixture, el, 'Carteira', 'Editar');
    expect(el.querySelector('[role="dialog"]')?.getAttribute('aria-label')).toBe('Editar conta');
  });

  it('mostra ícone, selo PF/PJ e a conta vinculada do cartão', async () => {
    const { el, fixture, expectList } = setup();
    expectList(false).flush([itau, inter, nubank, carteira]);
    fixture.detectChanges();

    const holders = Array.from(el.querySelectorAll('[data-holder]')).map((h) => h.textContent?.trim());
    expect(holders).toEqual(expect.arrayContaining(['PF', 'PJ']));
    // O cartão Beta é do banco Alfa pessoal: fica dentro da página do banco, não na lista.
    const tiles = Array.from(el.querySelectorAll('[data-testid="account-card"]'));
    expect(tiles.map((t) => t.querySelector('[data-name]')?.textContent?.trim())).toEqual(['Alfa pessoal', 'Gama empresa', 'Carteira']);
    expect(el.querySelectorAll('[data-testid="account-card"] gef-account-badge svg').length).toBe(3);
    expect(tiles[0].querySelector('[data-testid="account-summary"]')?.textContent).toContain('1 cartão');

    openAccount(el, fixture, 'Alfa pessoal', 'cards');
    const card = el.querySelector('[data-testid="bank-card"]') as HTMLElement;
    expect(card.textContent).toContain('Beta');
    expect(card.textContent).toContain('Fecha dia 10');
  });

  it('filtra por pessoa física, pessoa jurídica ou todas', async () => {
    const { el, fixture, expectList } = setup();
    expectList(false).flush([itau, inter, nubank]);
    fixture.detectChanges();

    const choose = (label: string) => {
      const radio = Array.from(el.querySelectorAll<HTMLInputElement>('[data-field="holderFilter"] input')).find((i) =>
        i.closest('label')?.textContent?.includes(label),
      );
      if (!radio) throw new Error(`Filtro ${label} não encontrado`);
      radio.click();
      fixture.detectChanges();
    };
    const names = () => Array.from(el.querySelectorAll('[data-testid="account-card"] [data-name]')).map((n) => n.textContent?.trim());

    choose('Pessoa jurídica');
    expect(names()).toEqual(['Gama empresa']);
    choose('Pessoa física');
    expect(names()).toEqual(['Alfa pessoal']);
    choose('Todas');
    expect(names()).toHaveLength(2);
  });

  it('esconde o filtro quando só existe um tipo de titular', async () => {
    const { el, fixture, expectList } = setup();
    expectList(false).flush([itau, carteira]);
    fixture.detectChanges();
    expect(el.querySelector('[data-field="holderFilter"]')).toBeNull();
  });

  it('cartão antigo sem conta aparece com o aviso para vincular', async () => {
    const { el, fixture, expectList } = setup();
    expectList(false).flush([itau, antigo]);
    fixture.detectChanges();
    expect(el.textContent).toContain('vincule a uma conta bancária');
  });

  it('inativar conta com cartões vinculados avisa quais são e só inativa depois de confirmar', async () => {
    const { http, el, fixture, expectList } = setup();
    expectList(false).flush([itau, nubank]);
    fixture.detectChanges();

    chooseAction(fixture, el, 'Alfa pessoal', 'Inativar');
    http.expectNone({ method: 'PUT', url: `${API}/accounts/7` });
    expect(document.body.textContent).toContain('Beta');
    expect(document.body.textContent).toContain('cartão vinculado');

    (Array.from(document.querySelectorAll('button')).find((b) => b.textContent?.trim() === 'Inativar mesmo assim') as HTMLButtonElement).click();
    const put = http.expectOne({ method: 'PUT', url: `${API}/accounts/7` });
    expect(put.request.body).toMatchObject({ active: false, holderType: 'PF', version: 1 });
    put.flush({ ...itau, active: false, version: 2 });
    expectList(false).flush([nubank]);
  });

  it('o atalho "Cadastrar conta bancária" do formulário de cartão abre uma nova conta bancária', async () => {
    const { el, fixture, expectList } = setup();
    expectList(false).flush([]);
    fixture.detectChanges();
    click(el, 'Nova conta');
    fixture.detectChanges();
    pickOption(fixture, 'Tipo', 'Cartão de crédito');
    click(el, 'Cadastrar conta bancária');
    fixture.detectChanges();
    expect(selectTrigger(el, 'Tipo').textContent).toContain('Conta bancária');
    expect(el.querySelector('#holder-PF')).not.toBeNull();
  });

  describe('no celular (layout compacto)', () => {
    it('mostra cartões em vez de tabela, com os dados do cartão e ações acessíveis', async () => {
      const { el, fixture, expectList } = setup(true);
      expectList(false).flush([nubank, carteira]);
      fixture.detectChanges();

      expect(el.querySelector('table')).toBeNull();
      const cards = el.querySelectorAll('[data-testid="account-card"]');
      expect(cards).toHaveLength(2);
      expect(cards[0].textContent).toContain('Beta');
      expect(cards[0].textContent).toContain('Cartão de crédito');
      expect(cards[0].textContent).toContain('Fecha dia 10');
      expect(cards[0].querySelector('svg')).not.toBeNull();
      expect(cards[0].textContent).toContain('vence dia 17');
      expect(cards[1].textContent).toContain('Dinheiro');
      expect(actionMenuLabels(fixture, el, 'Beta')).toEqual(['Editar', 'Inativar', 'Excluir']);
      expect(actionMenuLabels(fixture, el, 'Carteira')).toEqual(['Editar', 'Nova caixinha', 'Inativar', 'Excluir']);
    });

    it('as ações do cartão funcionam como na tabela (inativar envia a versão)', async () => {
      const { http, el, fixture, expectList } = setup(true);
      expectList(false).flush([carteira]);
      fixture.detectChanges();

      chooseAction(fixture, el, 'Carteira', 'Inativar');
      const put = http.expectOne({ method: 'PUT', url: `${API}/accounts/2` });
      expect(put.request.body).toMatchObject({ active: false, version: 3 });
      put.flush({ ...carteira, active: false, version: 4 });
      expectList(false).flush([]);
    });

    it('empilha o switch acima e distribui os botões Transferir e Nova conta de forma simétrica no cabeçalho responsivo', () => {
      const { el, fixture, expectList } = setup(true);
      expectList(false).flush([itau]);
      fixture.detectChanges();

      const actions = el.querySelector('[data-testid="accounts-header-actions"]') as HTMLElement;
      expect(actions).not.toBeNull();
      const controlsBar = actions.parentElement as HTMLElement;
      expect(controlsBar.className).toContain('flex-col');
      expect(controlsBar.className).toContain('sm:flex-row');

      const buttons = Array.from(actions.querySelectorAll('button'));
      expect(buttons.map((b) => b.textContent?.trim())).toEqual(['Transferir', 'Nova conta']);
      for (const btn of buttons) {
        expect(btn.className).toContain('flex-1');
        expect(btn.className).toContain('sm:flex-none');
      }

      const transferBtn = actions.querySelector('[data-testid="transfer-button"]') as HTMLButtonElement;
      expect(transferBtn.disabled).toBe(true);
      expect(transferBtn.getAttribute('aria-describedby')).toBe('transfer-hint');
    });
  });

  it('no computador a lista também é de cartões (sem tabela)', async () => {
    const { el, fixture, expectList } = setup(false);
    expectList(false).flush([nubank]);
    fixture.detectChanges();

    expect(el.querySelector('table')).toBeNull();
    expect(el.querySelector('[data-testid="account-card"]')).not.toBeNull();
  });

  describe('página da conta', () => {
    const box = { id: 31, accountId: 7, name: 'Viagem', balance: '300.00', goalAmount: null, goalDate: null, active: true, version: 0 };

    it('a lista é enxuta: caixinhas e cartões ficam dentro da conta, com o resumo no cartão da lista', () => {
      const { el, fixture, http, expectList } = setup(true);
      expectList(false).flush([itau, nubank, carteira]);
      http.expectOne((r) => r.method === 'GET' && r.url === `${API}/savings-boxes`).flush([box]);
      fixture.detectChanges();

      expect(el.querySelector('[data-testid="savings-box"]')).toBeNull();
      const summary = el.querySelector('[data-testid="account-summary"]')?.textContent ?? '';
      expect(summary).toContain('1 caixinha');
      expect(summary).toContain('R$ 300,00');
      expect(summary).toContain('1 cartão');

      openAccount(el, fixture, 'Alfa pessoal');
      expect(el.querySelector('[data-testid="account-detail"]')).not.toBeNull();
      expect(el.querySelector('[data-testid="account-list"]')).toBeNull();
      expect(el.querySelectorAll('[data-testid="savings-box"]')).toHaveLength(1);
      expect(el.querySelector('[data-testid="account-saved"]')).toBeNull();

      (el.querySelector('[data-testid="back-to-accounts"]') as HTMLButtonElement).click();
      fixture.detectChanges();
      expect(el.querySelector('[data-testid="account-list"]')).not.toBeNull();
    });

    it('a aba Cartões lista os cartões do banco e Adicionar cartão abre o formulário já como cartão desse banco', () => {
      const { el, fixture, expectList } = setup(true);
      expectList(false).flush([itau, nubank, carteira]);
      fixture.detectChanges();

      openAccount(el, fixture, 'Alfa pessoal', 'cards');
      expect(el.querySelectorAll('[data-testid="bank-card"]')).toHaveLength(1);
      (el.querySelector('[data-testid="add-card"]') as HTMLButtonElement).click();
      fixture.detectChanges();

      const sheet = document.body.querySelector('[role="dialog"]') ?? el;
      expect(sheet.textContent).toContain('Novo cartão de crédito');
      expect((sheet.querySelector('#name') as HTMLInputElement).value).toBe('Cartão Alfa pessoal');
      expect(sheet.textContent).toContain('Cartão de crédito');
    });

    it('dinheiro em espécie abre a página sem a aba de cartões; cartão de crédito não abre página', () => {
      const { el, fixture, expectList } = setup(true);
      expectList(false).flush([nubank, carteira]);
      fixture.detectChanges();

      const opens = Array.from(el.querySelectorAll('[data-testid="open-account"]')).map((b) => b.textContent?.trim());
      expect(opens).toEqual([expect.stringContaining('Carteira')]);
      openAccount(el, fixture, 'Carteira');
      expect(el.querySelector('[data-testid="account-tabs"]')).toBeNull();
      expect(el.querySelector('[data-testid="detail-new-card"]')).toBeNull();
    });
  });

  it('ao editar um cartão avisa que só as ocorrências fixas pendentes e futuras são recalculadas (FR-006)', async () => {
    const { el, fixture, expectList } = setup();
    expectList(false).flush([nubank]);
    fixture.detectChanges();

    chooseAction(fixture, el, 'Beta', 'Editar');

    expect(el.querySelector('[data-testid="card-days-notice"]')?.textContent).toContain('lançamentos fixos pendentes');
    expect(el.querySelector('[data-testid="card-days-notice"]')?.textContent).toContain('vencimento futuro');
  });

  describe('saldo atual por conta', () => {
    const balanceCells = (el: HTMLElement) => Array.from(el.querySelectorAll('[data-testid="account-balance"]'));

    it('mostra o saldo das contas bancárias e de dinheiro, com sinal e cor no negativo, e traço no cartão (tabela)', () => {
      const { el, fixture, expectList, expectBalances } = setup();
      expectList(false).flush([itau, nubank, carteira]);
      expectBalances().flush(withBalances);
      fixture.detectChanges();

      const cells = balanceCells(el);
      // O cartão (Beta) fica dentro do banco: só as duas contas com saldo têm o valor na lista.
      expect(cells).toHaveLength(2);
      expect(cells[0].textContent).toContain('R$ 1.500,00');
      expect(cells[0].querySelector('.financial-value')?.className).toContain('text-gefinc-primary');
      expect(cells[1].textContent).toContain('-R$ 200,00');
      expect(cells[1].querySelector('.financial-value')?.className).toContain('text-gefinc-danger');
      expect(cells[1].querySelector('svg')).not.toBeNull();
    });

    it('o cartão de crédito mostra a fatura atual e, se houver, a fechada que falta pagar', () => {
      const { el, fixture, http, expectList, expectBalances } = setup();
      expectList(false).flush([itau, nubank, carteira]);
      expectBalances().flush(withBalances);
      const due = invoiceDueDate(todayIso(), nubank.closingDay, nubank.dueDay);
      const open = due.slice(0, 7);
      const [y, m] = open.split('-').map(Number);
      const prevDate = new Date(Date.UTC(y, m - 2, 1));
      const prev = `${prevDate.getUTCFullYear()}-${String(prevDate.getUTCMonth() + 1).padStart(2, '0')}`;
      const request = http.expectOne((r) => r.method === 'GET' && r.url === `${API}/invoices/projection`);
      expect(request.request.params.get('from')).toBe(prev);
      request.flush({
        months: [prev, open],
        cards: [{ accountId: nubank.id, name: 'Beta', totalCommitted: '0', invoices: [
          { month: prev, total: '150.00', remaining: '150.00' },
          { month: open, total: '489.90', remaining: '489.90' },
        ] }],
      });
      fixture.detectChanges();

      openAccount(el, fixture, 'Alfa pessoal', 'cards');
      const card = el.querySelector('[data-testid="bank-card"]') as HTMLElement;
      expect(card.querySelector('[data-testid=card-invoice]')?.textContent).toContain('R$ 489,90');
      expect(card.textContent).toContain('Fatura atual');
      expect(card.querySelector('[data-testid=card-invoice-closed]')?.textContent).toContain('R$ 150,00');
    });

    it('no celular cada conta tem o saldo atual no cartão; o cartão de crédito não mostra saldo', () => {
      const { el, fixture, expectList, expectBalances } = setup(true);
      expectList(false).flush([itau, nubank, carteira]);
      expectBalances().flush(withBalances);
      fixture.detectChanges();

      const cards = Array.from(el.querySelectorAll('[data-testid="account-card"]'));
      expect(cards).toHaveLength(2);
      expect(cards[0].textContent).toContain('Saldo atual');
      expect(cards[0].textContent).toContain('R$ 1.500,00');
      expect(cards[1].textContent).toContain('-R$ 200,00');
    });

    it('a lista de contas aparece antes dos saldos chegarem', () => {
      const { el, fixture, expectList, expectBalances } = setup();
      expectList(false).flush([itau]);
      fixture.detectChanges();
      expect(el.textContent).toContain('Alfa pessoal');
      expect(el.querySelector('[data-testid="balance-pending"]')?.textContent).toContain('Carregando');

      expectBalances().flush(withBalances);
      fixture.detectChanges();
      expect(el.textContent).toContain('R$ 1.500,00');
    });

    it('falha nos saldos não bloqueia a lista: mostra aviso com nova tentativa e traços', () => {
      const { el, fixture, expectList, expectBalances, http } = setup();
      expectList(false).flush([itau]);
      expectBalances().flush({}, { status: 500, statusText: 'Server Error' });
      fixture.detectChanges();

      expect(el.textContent).toContain('Alfa pessoal');
      expect(el.querySelector('[data-testid="balances-error"]')?.textContent).toContain('Não foi possível carregar os saldos');
      expect(balanceCells(el)[0].querySelector('[data-testid="balance-pending"]')?.textContent?.trim()).toBe('—');

      (el.querySelector('[data-testid="balances-error"] button') as HTMLButtonElement).click();
      http.expectOne((r) => r.url === `${API}/balances`).flush(withBalances);
      fixture.detectChanges();
      expect(el.querySelector('[data-testid="balances-error"]')).toBeNull();
      expect(balanceCells(el)[0].textContent).toContain('R$ 1.500,00');
    });

    it('falha na lista não impede a carga dos saldos, que seguem independentes', () => {
      const { el, fixture, expectList, expectBalances } = setup();
      expectList(false).flush({}, { status: 500, statusText: 'Server Error' });
      expectBalances().flush(withBalances);
      fixture.detectChanges();
      expect(el.textContent).toContain('erro inesperado');
      expect(el.querySelector('[data-testid="balances-error"]')).toBeNull();
    });

    it('conta inativa com saldo diferente de zero mostra o saldo real e o botão Reativar', () => {
      const { el, fixture, expectList, expectBalances } = setup();
      expectList(false).flush([itau]);
      expectBalances().flush(withBalances);
      fixture.detectChanges();

      const checkbox = el.querySelector('input[type="checkbox"]') as HTMLInputElement;
      checkbox.checked = true;
      checkbox.dispatchEvent(new Event('change'));
      expectList(true).flush([itau, { ...carteira, active: false }]);
      expectBalances().flush({
        ...withBalances,
        total: '1500.00',
        accounts: [
          withBalances.accounts[0],
          { accountId: 2, name: 'Carteira', type: 'CASH', active: false, balance: '300.00', openingBalance: '0.00' },
        ],
      });
      fixture.detectChanges();

      expect(balanceCells(el).map((c) => c.textContent)).toEqual([expect.stringContaining('R$ 1.500,00'), expect.stringContaining('R$ 300,00')]);
      expect(actionMenuLabels(fixture, el, 'Carteira')).toContain('Reativar');
    });

    it('conta inativa sem saldo na resposta mostra R$ 0,00', () => {
      const { el, fixture, expectList, expectBalances } = setup();
      expectList(false).flush([{ ...carteira, active: false }]);
      expectBalances().flush(noBalances);
      fixture.detectChanges();
      expect(balanceCells(el)[0].textContent).toContain('R$ 0,00');
    });
  });

  describe('transferir entre contas', () => {
    const button = (el: HTMLElement) => el.querySelector('[data-testid="transfer-button"]') as HTMLButtonElement;
    const dialog = () => document.querySelector('[role="dialog"][aria-label="Nova transferência"]');
    const balancesFor = {
      asOf: '2026-11-10',
      total: '1300.00',
      accounts: [
        { accountId: 7, name: 'Alfa pessoal', type: 'CHECKING', active: true, balance: '1500.00', openingBalance: '0.00' },
        { accountId: 2, name: 'Carteira', type: 'CASH', active: true, balance: '-200.00', openingBalance: '0.00' },
      ],
      unlinkedCardPayments: '0.00',
    };

    it('com duas ou mais contas elegíveis ativas o botão Transferir fica habilitado e não mostra a dica', () => {
      const { el, fixture, expectList } = setup();
      expectList(false).flush([itau, carteira, nubank]);
      fixture.detectChanges();

      expect(button(el).disabled).toBe(false);
      expect(button(el).getAttribute('aria-describedby')).toBeNull();
      expect(el.querySelector('[data-testid="transfer-hint"]')).toBeNull();
    });

    it.each([
      ['nenhuma conta', []],
      ['uma só conta elegível', [itau, nubank]],
      ['só cartões e uma conta elegível', [carteira, nubank, antigo]],
      ['uma ativa e outra inativa', [itau, { ...carteira, active: false }]],
    ])('com %s o botão fica desabilitado e a dica explica o motivo', (_name, accounts) => {
      const { el, fixture, expectList } = setup();
      expectList(false).flush(accounts);
      fixture.detectChanges();

      expect(button(el).disabled).toBe(true);
      expect(button(el).getAttribute('aria-describedby')).toBe('transfer-hint');
      expect(el.querySelector('#transfer-hint')?.textContent).toContain('pelo menos duas contas bancárias ou de dinheiro ativas');
    });

    it('Transferir abre o formulário sem origem escolhida; registrar recarrega contas e saldos e avisa', () => {
      const { http, el, fixture, expectList, expectBalances } = setup();
      const notices = TestBed.inject(NoticeService);
      expectList(false).flush([itau, carteira]);
      expectBalances().flush(withBalances);
      fixture.detectChanges();

      button(el).click();
      fixture.detectChanges();
      http.expectOne({ method: 'GET', url: `${API}/balances` }).flush(balancesFor);
      fixture.detectChanges();
      expect(dialog()).not.toBeNull();
      expect(document.querySelector('[data-field="fromAccountId"]')?.textContent).toContain('Escolha a conta de origem');

      (document.querySelector('[data-field="fromAccountId"] button[aria-haspopup]') as HTMLButtonElement).click();
      fixture.detectChanges();
      (document.querySelector('[role="option"][data-account-id="7"]') as HTMLElement).click();
      fixture.detectChanges();
      (document.querySelector('[data-field="toAccountId"] button[aria-haspopup]') as HTMLButtonElement).click();
      fixture.detectChanges();
      (document.querySelector('[role="option"][data-account-id="2"]') as HTMLElement).click();
      fixture.detectChanges();
      type(document.body, 'gef-money-input input', '5000');
      (document.querySelector('form') as HTMLFormElement).dispatchEvent(new Event('submit'));
      http
        .expectOne({ method: 'POST', url: `${API}/transfers` })
        .flush({ id: 1, fromAccountId: 7, toAccountId: 2, amount: '50.00', transferDate: '2026-11-10', scheduled: false, version: 0 }, { status: 201, statusText: 'Created' });
      fixture.detectChanges();

      expect(dialog()).toBeNull();
      expect(notices.toasts()[0].message).toBe('Transferência registrada.');
      expectList(false).flush([itau, carteira]);
      expectBalances().flush(withBalances);
    });

    it('a ação Transferir de uma conta abre o formulário com ela como origem', () => {
      const { http, el, fixture, expectList, expectBalances } = setup();
      expectList(false).flush([itau, carteira, nubank]);
      expectBalances().flush(withBalances);
      fixture.detectChanges();

      chooseAction(fixture, el, 'Carteira', 'Transferir');
      http.expectOne({ method: 'GET', url: `${API}/balances` }).flush(balancesFor);
      fixture.detectChanges();

      expect(document.querySelector('[data-field="fromAccountId"]')?.textContent).toContain('Carteira');
    });

    it('cartão de crédito e conta inativa não têm a ação Transferir; as demais têm', () => {
      const { el, fixture, expectList } = setup();
      expectList(false).flush([itau, carteira, nubank, { ...inter, active: false }]);
      fixture.detectChanges();

      expect(actionMenuLabels(fixture, el, 'Alfa pessoal')).toContain('Transferir');
      expect(actionMenuLabels(fixture, el, 'Carteira')).toContain('Transferir');
      expect(actionMenuLabels(fixture, el, 'Gama empresa')).not.toContain('Transferir');
      openAccount(el, fixture, 'Alfa pessoal', 'cards');
      expect(actionMenuLabels(fixture, el, 'Beta')).not.toContain('Transferir');
    });

    it('no celular a ação também aparece nos cartões das contas elegíveis', () => {
      const { el, fixture, expectList } = setup(true);
      expectList(false).flush([itau, carteira, nubank]);
      fixture.detectChanges();

      expect(actionMenuLabels(fixture, el, 'Alfa pessoal')).toContain('Transferir');
      expect(actionMenuLabels(fixture, el, 'Carteira')).toContain('Transferir');
      expect(el.querySelector('[aria-label="Ações para Beta"]')).toBeNull();
    });

    it('crediário exibe rótulo Crediário, não mostra saldo nem ação Transferir', () => {
      const crediario = { id: 9, name: 'Casas Bahia', type: 'STORE_CREDIT', icon: 'shopping-bag', active: true, version: 0 };
      const { el, fixture, expectList, expectBalances } = setup();
      expectList(false).flush([itau, carteira, crediario]);
      expectBalances().flush(withBalances);
      fixture.detectChanges();

      const row = Array.from(el.querySelectorAll('[data-testid="account-card"]')).find((tr) => tr.textContent?.includes('Casas Bahia')) as HTMLElement;
      expect(row.textContent).toContain('Crediário');
      expect(row.querySelector('[data-testid="account-balance"]')).toBeNull();
      expect(row.querySelector('[data-testid="open-account"]')).toBeNull();
      expect(actionMenuLabels(fixture, el, 'Casas Bahia')).not.toContain('Transferir');
    });
  });

  describe('indicador Fora do Saldo Geral', () => {
    it('na lista exibe o selo apenas em conta ativa com includeInBalance=false e mantém o saldo real', () => {
      const { el, fixture, expectList, expectBalances } = setup();
      expectList(false).flush([
        { ...itau, includeInBalance: false },
        { ...carteira, includeInBalance: true },
        { ...inter, active: false, includeInBalance: false },
        nubank,
      ]);
      expectBalances().flush(withBalances);
      fixture.detectChanges();

      const row = (name: string) =>
        Array.from(el.querySelectorAll('[data-testid="account-card"]')).find((tr) => tr.querySelector('[data-name]')?.textContent?.includes(name)) as HTMLElement;
      expect(row('Alfa pessoal').querySelector('[data-testid="excluded-from-balance"]')?.textContent).toContain('Fora do Saldo Geral');
      expect(row('Alfa pessoal').querySelector('[data-testid="account-balance"]')?.textContent).toContain('R$ 1.500,00');
      expect(row('Carteira').querySelector('[data-testid="excluded-from-balance"]')).toBeNull();
      expect(row('Gama empresa').querySelector('[data-testid="excluded-from-balance"]')).toBeNull();
    });

    it('no celular exibe o selo no cartão da conta excluída do Saldo Geral e mantém o saldo real', () => {
      const { el, fixture, expectList, expectBalances } = setup(true);
      expectList(false).flush([
        { ...itau, includeInBalance: false },
        { ...carteira, includeInBalance: true },
      ]);
      expectBalances().flush(withBalances);
      fixture.detectChanges();

      const cards = Array.from(el.querySelectorAll('[data-testid="account-card"]'));
      expect(cards[0].querySelector('[data-testid="excluded-from-balance"]')?.textContent).toContain('Fora do Saldo Geral');
      expect(cards[0].textContent).toContain('R$ 1.500,00');
      expect(cards[1].querySelector('[data-testid="excluded-from-balance"]')).toBeNull();
    });

    it('inativar conta fora do Saldo Geral não envia includeInBalance no PUT (preserva no servidor)', () => {
      const { http, el, fixture, expectList } = setup();
      expectList(false).flush([{ ...carteira, includeInBalance: false }]);
      fixture.detectChanges();

      chooseAction(fixture, el, 'Carteira', 'Inativar');
      const put = http.expectOne({ method: 'PUT', url: `${API}/accounts/2` });
      expect(put.request.body).not.toHaveProperty('includeInBalance');
      expect(put.request.body).toMatchObject({ active: false, version: 3 });
      put.flush({ ...carteira, includeInBalance: false, active: false, version: 4 });
      expectList(false).flush([]);
    });
  });
});
