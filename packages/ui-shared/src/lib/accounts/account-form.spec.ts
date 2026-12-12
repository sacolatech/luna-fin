import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type { Account } from '@gefinc/core-models';
import { API_BASE_URL, CLIENT_KIND, MemoryTokenStore, TokenStore, authInterceptor } from '../api';
import { pickOption } from '../../testing/testbed';
import { ACCOUNT_COLORS } from './account-colors';
import { AccountForm } from './account-form';

const API = '/api/v1';
const itau = { id: 1, name: 'Alfa', type: 'CHECKING', holderType: 'PF', icon: 'bank', active: true, version: 0 } as Account;
const inter = { id: 2, name: 'Gama empresa', type: 'CHECKING', holderType: 'PJ', icon: 'building', active: true, version: 1 } as Account;
const legacyCard = { id: 5, name: 'Antigo', type: 'CREDIT_CARD', closingDay: 10, dueDay: 17, icon: 'card', active: true, version: 2 } as Account;

@Component({
  imports: [AccountForm],
  template: `<gef-account-form [account]="account()" [banks]="banks()" (saved)="saved()" (newBankRequested)="newBank()" />`,
})
class Host {
  readonly account = signal<Account | null>(null);
  readonly banks = signal<Account[]>([itau, inter]);
  readonly saved = jest.fn();
  readonly newBank = jest.fn();
}

function setup(configure: (host: Host) => void = () => undefined) {
  TestBed.configureTestingModule({
    providers: [
      provideHttpClient(withInterceptors([authInterceptor])),
      provideHttpClientTesting(),
      { provide: API_BASE_URL, useValue: API },
      { provide: CLIENT_KIND, useValue: 'web' },
      { provide: TokenStore, useClass: MemoryTokenStore },
    ],
  });
  const fixture = TestBed.createComponent(Host);
  configure(fixture.componentInstance);
  fixture.detectChanges();
  const el = fixture.nativeElement as HTMLElement;
  const http = TestBed.inject(HttpTestingController);
  const type = (selector: string, value: string) => {
    const input = el.querySelector(selector) as HTMLInputElement;
    input.value = value;
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();
  };
  const selectType = (value: 'CHECKING' | 'CASH' | 'CREDIT_CARD' | 'STORE_CREDIT') => {
    pickOption(
      fixture,
      'Tipo',
      { CHECKING: 'Conta bancária', CASH: 'Dinheiro', CREDIT_CARD: 'Cartão de crédito', STORE_CREDIT: 'Crediário' }[value],
    );
  };
  const submit = () => {
    (el.querySelector('form') as HTMLFormElement).dispatchEvent(new Event('submit'));
    fixture.detectChanges();
  };
  const holder = (value: 'PF' | 'PJ') => {
    (el.querySelector(`#holder-${value}`) as HTMLInputElement).click();
    fixture.detectChanges();
  };
  const pickIcon = (key: string) => {
    (el.querySelector(`[data-icon="${key}"]`) as HTMLElement).click();
    fixture.detectChanges();
  };
  const pickColor = (hex: string) => {
    (el.querySelector(`[data-field="colorHex"] [data-color="${hex}"]`) as HTMLElement).click();
    fixture.detectChanges();
  };
  const useDefaultColor = () => {
    (el.querySelector('[data-field="colorHex"] [data-default-color]') as HTMLElement).click();
    fixture.detectChanges();
  };
  const pickBank = (name: string) => {
    (el.querySelector('[data-field="bankAccountId"] button[aria-haspopup]') as HTMLButtonElement).click();
    fixture.detectChanges();
    const option = Array.from(document.querySelectorAll<HTMLElement>('[role="option"]')).find((o) => o.textContent?.includes(name));
    if (!option) throw new Error(`Opção ${name} não encontrada`);
    option.click();
    fixture.detectChanges();
  };
  return { fixture, host: fixture.componentInstance, el, http, type, selectType, submit, holder, pickIcon, pickColor, useDefaultColor, pickBank };
}

describe('AccountForm', () => {
  afterEach(() => TestBed.inject(HttpTestingController).verify());

  it('conta bancária sem titular não é enviada, avisa e mantém o digitado', () => {
    const { http, el, type, submit } = setup();
    type('#name', 'Alfa pessoal');
    submit();
    http.expectNone({ method: 'POST', url: `${API}/accounts` });
    expect(el.textContent).toContain('Escolha pessoa física ou jurídica.');
    expect((el.querySelector('#name') as HTMLInputElement).value).toBe('Alfa pessoal');
  });

  it('cria conta bancária pessoa física com o ícone escolhido', () => {
    const { http, host, type, submit, holder, pickIcon } = setup();
    type('#name', 'Alfa pessoal');
    holder('PF');
    pickIcon('landmark');
    submit();
    const post = http.expectOne({ method: 'POST', url: `${API}/accounts` });
    expect(post.request.body).toEqual({ name: 'Alfa pessoal', type: 'CHECKING', holderType: 'PF', icon: 'landmark' });
    post.flush({ ...itau }, { status: 201, statusText: 'Created' });
    expect(host.saved).toHaveBeenCalled();
  });

  it('sem ícone escolhido não envia o campo (o servidor usa o padrão do tipo)', () => {
    const { http, type, submit, holder } = setup();
    type('#name', 'Gama empresa');
    holder('PJ');
    submit();
    const post = http.expectOne({ method: 'POST', url: `${API}/accounts` });
    expect(post.request.body).toEqual({ name: 'Gama empresa', type: 'CHECKING', holderType: 'PJ' });
    post.flush({ ...inter }, { status: 201, statusText: 'Created' });
  });

  describe('cor da conta', () => {
    it('oferece a paleta de contas com o rótulo "Cor da conta" e nenhuma cor marcada por padrão', () => {
      const { el } = setup();
      const field = el.querySelector('[data-field="colorHex"]') as HTMLElement;
      expect(field.querySelector('[role="radiogroup"]')?.getAttribute('aria-label')).toBe('Cor da conta');
      expect(Array.from(field.querySelectorAll('[role="radio"]')).map((r) => r.getAttribute('data-color'))).toEqual(ACCOUNT_COLORS.map((c) => c.hex));
      expect(field.querySelector('[aria-checked="true"]')).toBeNull();
      expect(field.querySelector('[data-default-color]')).toBeNull();
    });

    it('envia a cor escolhida ao criar', () => {
      const { http, type, submit, holder, pickColor } = setup();
      type('#name', 'Alfa pessoal');
      holder('PF');
      pickColor('#2563EB');
      submit();
      const post = http.expectOne({ method: 'POST', url: `${API}/accounts` });
      expect(post.request.body).toEqual({ name: 'Alfa pessoal', type: 'CHECKING', holderType: 'PF', colorHex: '#2563EB' });
      post.flush({ ...itau, colorHex: '#2563EB' }, { status: 201, statusText: 'Created' });
    });

    it('cartão também envia a cor escolhida', () => {
      const { http, el, type, selectType, submit, pickBank, pickColor } = setup();
      selectType('CREDIT_CARD');
      expect(el.querySelector('input[type="number"]')).toBeNull();
      pickBank('Alfa');
      type('#closingDay', '10');
      type('#dueDay', '17');
      pickColor('#7C3AED');
      submit();
      const post = http.expectOne({ method: 'POST', url: `${API}/accounts` });
      expect(post.request.body.colorHex).toBe('#7C3AED');
      post.flush({ id: 7 }, { status: 201, statusText: 'Created' });
    });

    it('sem cor nunca escolhida não envia o campo (criar e editar uma conta que nunca teve cor)', () => {
      const created = setup();
      created.type('#name', 'Inter');
      created.holder('PJ');
      created.submit();
      const post = created.http.expectOne({ method: 'POST', url: `${API}/accounts` });
      expect(post.request.body).not.toHaveProperty('colorHex');
      post.flush({ ...inter }, { status: 201, statusText: 'Created' });
      TestBed.resetTestingModule();

      const edited = setup((h) => h.account.set(itau));
      edited.holder('PJ');
      edited.submit();
      const put = edited.http.expectOne({ method: 'PUT', url: `${API}/accounts/1` });
      expect(put.request.body).not.toHaveProperty('colorHex');
      put.flush({ ...itau, holderType: 'PJ' });
    });

    it('ao editar mostra a cor atual marcada e a reenvia sem mexer (o servidor mantém, mas o corpo fica coerente)', () => {
      const { http, el, submit } = setup((h) => h.account.set({ ...itau, colorHex: '#16A34A' } as Account));
      expect(el.querySelector('[data-field="colorHex"] [aria-checked="true"]')?.getAttribute('data-color')).toBe('#16A34A');
      submit();
      const put = http.expectOne({ method: 'PUT', url: `${API}/accounts/1` });
      expect(put.request.body.colorHex).toBe('#16A34A');
      put.flush({ ...itau });
    });

    it('troca a cor de uma conta que já tinha', () => {
      const { http, submit, pickColor } = setup((h) => h.account.set({ ...itau, colorHex: '#16A34A' } as Account));
      pickColor('#E11D48');
      submit();
      const put = http.expectOne({ method: 'PUT', url: `${API}/accounts/1` });
      expect(put.request.body.colorHex).toBe('#E11D48');
      put.flush({ ...itau });
    });

    it('"Usar a cor padrão" numa conta que tinha cor envia "" (remove); sem cor antes, não envia nada', () => {
      const { http, el, submit, useDefaultColor } = setup((h) => h.account.set({ ...itau, colorHex: '#16A34A' } as Account));
      useDefaultColor();
      expect(el.querySelector('[data-field="colorHex"] [aria-checked="true"]')).toBeNull();
      expect(el.querySelector('[data-field="colorHex"] [data-default-color]')).toBeNull();
      submit();
      const put = http.expectOne({ method: 'PUT', url: `${API}/accounts/1` });
      expect(put.request.body.colorHex).toBe('');
      put.flush({ ...itau });
      TestBed.resetTestingModule();

      const fresh = setup((h) => h.account.set(itau));
      fresh.pickColor('#2563EB');
      fresh.useDefaultColor();
      fresh.submit();
      const second = fresh.http.expectOne({ method: 'PUT', url: `${API}/accounts/1` });
      expect(second.request.body).not.toHaveProperty('colorHex');
      second.flush({ ...itau });
    });

    it('conta de cópia local antiga, sem colorHex, abre sem cor e não quebra', () => {
      const { http, el, submit } = setup((h) => h.account.set({ ...itau, colorHex: undefined } as Account));
      expect(el.querySelector('[data-field="colorHex"] [aria-checked="true"]')).toBeNull();
      submit();
      const put = http.expectOne({ method: 'PUT', url: `${API}/accounts/1` });
      expect(put.request.body).not.toHaveProperty('colorHex');
      put.flush({ ...itau });
    });

    it('mostra o erro do servidor no campo da cor', () => {
      const { fixture, http, el, type, submit, holder } = setup();
      type('#name', 'Alfa');
      holder('PF');
      submit();
      http
        .expectOne({ method: 'POST', url: `${API}/accounts` })
        .flush(
          { code: 'VALIDATION_ERROR', message: 'Há campos inválidos.', errors: [{ field: 'colorHex', message: 'Use uma cor no formato #RRGGBB.' }] },
          { status: 422, statusText: 'Unprocessable Entity' },
        );
      fixture.detectChanges();
      expect(el.querySelector('[data-field="colorHex"]')?.textContent).toContain('Use uma cor no formato #RRGGBB.');
    });
  });

  it('dinheiro não pede titular nem vínculo', () => {
    const { http, el, type, selectType, submit } = setup();
    selectType('CASH');
    expect(el.querySelector('#holder-PF')).toBeNull();
    expect(el.querySelector('[data-field="bankAccountId"]')).toBeNull();
    type('#name', 'Carteira');
    submit();
    const post = http.expectOne({ method: 'POST', url: `${API}/accounts` });
    expect(post.request.body).toEqual({ name: 'Carteira', type: 'CASH' });
    post.flush({ id: 9, name: 'Carteira', type: 'CASH', active: true, version: 0 }, { status: 201, statusText: 'Created' });
  });

  it('cartão sem conta bancária não é enviado e avisa', () => {
    const { http, el, type, selectType, submit } = setup();
    selectType('CREDIT_CARD');
    type('#name', 'Beta');
    type('#closingDay', '10');
    type('#dueDay', '17');
    submit();
    http.expectNone({ method: 'POST', url: `${API}/accounts` });
    expect(el.textContent).toContain('Escolha a conta bancária do cartão.');
  });

  it('cartão não avisa dos campos ainda vazios só porque o nome perdeu o foco (o painel não pode crescer sob o clique)', () => {
    const { fixture, el, type, selectType, submit } = setup();
    selectType('CREDIT_CARD');
    type('#name', 'Beta');
    (el.querySelector('#name') as HTMLInputElement).dispatchEvent(new Event('blur'));
    fixture.detectChanges();
    expect(el.textContent).not.toContain('Escolha a conta bancária do cartão.');
    expect(el.textContent).not.toContain('Informe um dia entre 1 e 31.');
    submit();
    expect(el.textContent).toContain('Escolha a conta bancária do cartão.');
    expect(el.textContent).toContain('Informe um dia entre 1 e 31.');
  });

  it('cartão vinculado envia a conta, os dias e o ícone, e sugere o nome a partir do banco', () => {
    const { http, el, selectType, type, submit, pickBank, pickIcon } = setup();
    selectType('CREDIT_CARD');
    pickBank('Gama empresa');
    expect((el.querySelector('#name') as HTMLInputElement).value).toBe('Cartão Gama empresa');
    type('#name', 'Beta Lilás');
    pickIcon('card-gold');
    type('#closingDay', '10');
    type('#dueDay', '17');
    submit();
    const post = http.expectOne({ method: 'POST', url: `${API}/accounts` });
    expect(post.request.body).toEqual({
      name: 'Beta Lilás', type: 'CREDIT_CARD', closingDay: 10, dueDay: 17, bankAccountId: 2, icon: 'card-gold',
    });
    post.flush({ id: 7 }, { status: 201, statusText: 'Created' });
  });

  it('nome já digitado não é trocado pela sugestão', () => {
    const { el, selectType, type, pickBank } = setup();
    selectType('CREDIT_CARD');
    type('#name', 'Meu cartão');
    pickBank('Alfa');
    expect((el.querySelector('#name') as HTMLInputElement).value).toBe('Meu cartão');
  });

  it('sem conta bancária cadastrada orienta e oferece o atalho', () => {
    const { host, el, fixture, selectType } = setup((h) => h.banks.set([]));
    selectType('CREDIT_CARD');
    expect(el.textContent).toContain('Cadastre uma conta bancária antes de criar um cartão.');
    (Array.from(el.querySelectorAll('button')).find((b) => b.textContent?.includes('Cadastrar conta bancária')) as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(host.newBank).toHaveBeenCalled();
  });

  it('cartão antigo mostra o aviso e exige o vínculo ao salvar', () => {
    const { http, el, submit, pickBank } = setup((h) => h.account.set(legacyCard));
    expect(el.textContent).toContain('vincule a uma conta bancária');
    submit();
    http.expectNone({ method: 'PUT', url: `${API}/accounts/5` });
    expect(el.textContent).toContain('Escolha a conta bancária do cartão.');
    pickBank('Alfa');
    submit();
    const put = http.expectOne({ method: 'PUT', url: `${API}/accounts/5` });
    expect(put.request.body).toMatchObject({ name: 'Antigo', type: 'CREDIT_CARD', bankAccountId: 1, active: true, version: 2 });
    put.flush({ ...legacyCard, bankAccountId: 1 });
  });

  it('edita o titular de PF para PJ mantendo versão e ícone', () => {
    const { http, holder, submit } = setup((h) => h.account.set(itau));
    holder('PJ');
    submit();
    const put = http.expectOne({ method: 'PUT', url: `${API}/accounts/1` });
    expect(put.request.body).toEqual({
      name: 'Alfa', type: 'CHECKING', holderType: 'PJ', icon: 'bank', active: true, version: 0,
    });
    put.flush({ ...itau, holderType: 'PJ' });
  });

  it('conta bancária e dinheiro oferecem o saldo inicial opcional; cartão não', () => {
    const { el, selectType } = setup();
    expect(el.querySelector('[data-field="openingBalance"]')?.textContent).toContain('Saldo inicial (opcional)');
    selectType('CASH');
    expect(el.querySelector('[data-field="openingBalance"]')).not.toBeNull();
    selectType('CREDIT_CARD');
    expect(el.querySelector('[data-field="openingBalance"]')).toBeNull();
  });

  it('envia o saldo inicial informado ao criar a conta', () => {
    const { http, el, type, submit, holder } = setup();
    type('#name', 'Alfa pessoal');
    holder('PF');
    type('[data-field="openingBalance"] input', '150050');
    expect((el.querySelector('[data-field="openingBalance"] input') as HTMLInputElement).value).toBe('1.500,50');
    submit();
    const post = http.expectOne({ method: 'POST', url: `${API}/accounts` });
    expect(post.request.body).toEqual({ name: 'Alfa pessoal', type: 'CHECKING', holderType: 'PF', openingBalance: '1500.50' });
    post.flush({ ...itau }, { status: 201, statusText: 'Created' });
  });

  it('sem saldo inicial informado não envia o campo; cartão nunca o envia', () => {
    const { http, type, selectType, submit, pickBank } = setup();
    selectType('CREDIT_CARD');
    pickBank('Alfa');
    type('#closingDay', '10');
    type('#dueDay', '17');
    submit();
    const post = http.expectOne({ method: 'POST', url: `${API}/accounts` });
    expect(post.request.body).not.toHaveProperty('openingBalance');
    post.flush({ id: 7 }, { status: 201, statusText: 'Created' });
  });

  it('ao editar mostra o saldo inicial atual e só o reenvia quando alterado', () => {
    const { http, el, type, submit } = setup((h) => h.account.set({ ...itau, openingBalance: '200.00' } as Account));
    expect((el.querySelector('[data-field="openingBalance"] input') as HTMLInputElement).value).toBe('200,00');
    submit();
    const first = http.expectOne({ method: 'PUT', url: `${API}/accounts/1` });
    expect(first.request.body).not.toHaveProperty('openingBalance');
    first.flush({ ...itau });

    type('[data-field="openingBalance"] input', '30000');
    submit();
    const second = http.expectOne({ method: 'PUT', url: `${API}/accounts/1` });
    expect(second.request.body.openingBalance).toBe('300.00');
    second.flush({ ...itau });
  });

  const sign = (el: HTMLElement, fixture: { detectChanges(): void }, value: 'POSITIVE' | 'NEGATIVE') => {
    (el.querySelector(`#opening-${value}`) as HTMLInputElement).click();
    fixture.detectChanges();
  };

  it('oferece a escolha Positivo (tenho) ou Negativo (devendo) com ícone, positivo por padrão', () => {
    const { el } = setup();
    const options = Array.from(el.querySelectorAll('[data-field="openingSign"] label'));
    expect(options.map((o) => o.textContent?.trim())).toEqual(['Positivo (tenho)', 'Negativo (devendo)']);
    expect(options.every((o) => o.querySelector('svg') !== null)).toBe(true);
    expect((el.querySelector('#opening-POSITIVE') as HTMLInputElement).checked).toBe(true);
    expect(el.querySelector('[data-testid="opening-help"]')?.textContent).not.toContain('cheque especial');
  });

  it('saldo inicial negativo: valor digitado sem sinal, escolha Negativo e envio com sinal', () => {
    const { http, el, type, submit, holder, fixture } = setup();
    type('#name', 'Conta devedora');
    holder('PF');
    type('[data-field="openingBalance"] input', '30000');
    sign(el, fixture, 'NEGATIVE');
    expect(el.querySelector('[data-testid="opening-help"]')?.textContent).toContain('já começa devendo');
    expect(el.querySelector('[data-field="openingBalance"] input')?.className).toContain('text-gefinc-danger');
    submit();
    const post = http.expectOne({ method: 'POST', url: `${API}/accounts` });
    expect(post.request.body.openingBalance).toBe('-300.00');
    post.flush({ ...itau }, { status: 201, statusText: 'Created' });
  });

  it('escolher Negativo sem valor não envia saldo; valor zero com Negativo envia 0.00, nunca -0.00', () => {
    const { http, el, type, submit, holder, fixture } = setup();
    type('#name', 'Conta');
    holder('PF');
    sign(el, fixture, 'NEGATIVE');
    submit();
    const first = http.expectOne({ method: 'POST', url: `${API}/accounts` });
    expect(first.request.body).not.toHaveProperty('openingBalance');
    first.flush({ ...itau }, { status: 201, statusText: 'Created' });

    type('[data-field="openingBalance"] input', '0');
    submit();
    const second = http.expectOne({ method: 'POST', url: `${API}/accounts` });
    expect(second.request.body.openingBalance).toBe('0.00');
    second.flush({ ...itau }, { status: 201, statusText: 'Created' });
  });

  it('abrir conta com saldo inicial negativo mostra o valor e o sentido corretos, sem reenviar sem mudança', () => {
    const { http, el, submit } = setup((h) => h.account.set({ ...itau, openingBalance: '-50.00' } as Account));
    expect((el.querySelector('[data-field="openingBalance"] input') as HTMLInputElement).value).toBe('50,00');
    expect((el.querySelector('#opening-NEGATIVE') as HTMLInputElement).checked).toBe(true);
    expect((el.querySelector('#opening-POSITIVE') as HTMLInputElement).checked).toBe(false);
    expect(el.querySelector('[data-testid="negative-opening"]')).toBeNull();
    submit();
    const put = http.expectOne({ method: 'PUT', url: `${API}/accounts/1` });
    expect(put.request.body).not.toHaveProperty('openingBalance');
    put.flush({ ...itau });
  });

  it('trocar o sentido de um saldo existente reenvia o valor com o novo sinal', () => {
    const { http, el, submit, fixture } = setup((h) => h.account.set({ ...itau, openingBalance: '-50.00' } as Account));
    sign(el, fixture, 'POSITIVE');
    submit();
    const put = http.expectOne({ method: 'PUT', url: `${API}/accounts/1` });
    expect(put.request.body.openingBalance).toBe('50.00');
    put.flush({ ...itau });
  });

  it('esvaziar o valor de uma conta negativa envia 0.00', () => {
    const { http, el, type, submit } = setup((h) => h.account.set({ ...itau, openingBalance: '-50.00' } as Account));
    type('[data-field="openingBalance"] input', '');
    expect((el.querySelector('#opening-NEGATIVE') as HTMLInputElement).checked).toBe(true);
    submit();
    const put = http.expectOne({ method: 'PUT', url: `${API}/accounts/1` });
    expect(put.request.body.openingBalance).toBe('0.00');
    put.flush({ ...itau });
  });

  it('crediário não pede titular, vínculo, dias nem saldo inicial ao criar ou editar', () => {
    const { http, el, type, selectType, submit } = setup();
    selectType('STORE_CREDIT');
    expect(el.querySelector('#holder-PF')).toBeNull();
    expect(el.querySelector('[data-field="bankAccountId"]')).toBeNull();
    expect(el.querySelector('#closingDay')).toBeNull();
    expect(el.querySelector('#dueDay')).toBeNull();
    expect(el.querySelector('[data-field="openingBalance"]')).toBeNull();
    type('#name', 'Casas Bahia');
    submit();
    const post = http.expectOne({ method: 'POST', url: `${API}/accounts` });
    expect(post.request.body).toEqual({ name: 'Casas Bahia', type: 'STORE_CREDIT' });
    post.flush({ id: 10, name: 'Casas Bahia', type: 'STORE_CREDIT', icon: 'shopping-bag', active: true, version: 0 }, { status: 201, statusText: 'Created' });
    TestBed.resetTestingModule();

    const edited = setup((h) =>
      h.account.set({ id: 10, name: 'Casas Bahia', type: 'STORE_CREDIT', icon: 'shopping-bag', active: true, version: 0 } as Account),
    );
    expect(edited.el.querySelector('[data-field="openingBalance"]')).toBeNull();
    edited.type('#name', 'Crediário Loja');
    edited.submit();
    const put = edited.http.expectOne({ method: 'PUT', url: `${API}/accounts/10` });
    expect(put.request.body).toEqual({ name: 'Crediário Loja', type: 'STORE_CREDIT', icon: 'shopping-bag', active: true, version: 0 });
    put.flush({ id: 10, name: 'Crediário Loja', type: 'STORE_CREDIT', icon: 'shopping-bag', active: true, version: 1 });
  });

  it('mostra o erro do servidor no campo de saldo inicial', () => {
    const { http, el, type, submit, holder, fixture } = setup();
    type('#name', 'Alfa');
    holder('PF');
    type('[data-field="openingBalance"] input', '100');
    submit();
    http
      .expectOne({ method: 'POST', url: `${API}/accounts` })
      .flush({ status: 422, errors: [{ field: 'openingBalance', message: 'Saldo inicial inválido.' }] }, { status: 422, statusText: 'Unprocessable' });
    fixture.detectChanges();
    expect(el.querySelector('[data-field="openingBalance"]')?.textContent).toContain('Saldo inicial inválido.');
  });

  describe('incluir no Saldo Geral', () => {
    const toggleInclude = (el: HTMLElement, fixture: { detectChanges(): void }) => {
      const input = el.querySelector('#includeInBalance') as HTMLInputElement;
      input.click();
      fixture.detectChanges();
    };

    it('aparece marcado por padrão em conta bancária e dinheiro; não aparece em cartão nem crediário', () => {
      const { el, selectType } = setup();
      expect((el.querySelector('#includeInBalance') as HTMLInputElement).checked).toBe(true);
      expect(el.querySelector('[data-testid="include-in-balance-help"]')?.textContent).toContain('entra na soma do Saldo Geral');
      selectType('CASH');
      expect((el.querySelector('#includeInBalance') as HTMLInputElement).checked).toBe(true);
      selectType('CREDIT_CARD');
      expect(el.querySelector('[data-field="includeInBalance"]')).toBeNull();
      selectType('STORE_CREDIT');
      expect(el.querySelector('[data-field="includeInBalance"]')).toBeNull();
    });

    it('ao criar desmarcado envia includeInBalance=false e atualiza o texto de ajuda', () => {
      const { http, el, fixture, type, submit, holder } = setup();
      type('#name', 'Reserva');
      holder('PF');
      toggleInclude(el, fixture);
      expect((el.querySelector('#includeInBalance') as HTMLInputElement).checked).toBe(false);
      expect(el.querySelector('[data-testid="include-in-balance-help"]')?.textContent).toContain('continua ativa');
      submit();
      const post = http.expectOne({ method: 'POST', url: `${API}/accounts` });
      expect(post.request.body).toEqual({ name: 'Reserva', type: 'CHECKING', holderType: 'PF', includeInBalance: false });
      post.flush({ ...itau, includeInBalance: false }, { status: 201, statusText: 'Created' });
    });

    it('ao editar mostra o valor atual, não reenvia sem mudança e reenvia ao alternar', () => {
      const { http, el, fixture, submit } = setup((h) => h.account.set({ ...itau, includeInBalance: false } as Account));
      expect((el.querySelector('#includeInBalance') as HTMLInputElement).checked).toBe(false);
      submit();
      const first = http.expectOne({ method: 'PUT', url: `${API}/accounts/1` });
      expect(first.request.body).not.toHaveProperty('includeInBalance');
      first.flush({ ...itau, includeInBalance: false });

      toggleInclude(el, fixture);
      submit();
      const second = http.expectOne({ method: 'PUT', url: `${API}/accounts/1` });
      expect(second.request.body.includeInBalance).toBe(true);
      second.flush({ ...itau, includeInBalance: true });
    });

    it('conta de cópia local antiga (sem includeInBalance) abre marcada e não reenvia sem mudança', () => {
      const { http, el, submit } = setup((h) => h.account.set({ ...itau, includeInBalance: undefined as unknown as boolean } as Account));
      expect((el.querySelector('#includeInBalance') as HTMLInputElement).checked).toBe(true);
      submit();
      const put = http.expectOne({ method: 'PUT', url: `${API}/accounts/1` });
      expect(put.request.body).not.toHaveProperty('includeInBalance');
      put.flush({ ...itau });
    });

    it('mostra o erro do servidor no campo includeInBalance', () => {
      const { http, el, fixture, type, submit, holder } = setup();
      type('#name', 'Alfa');
      holder('PF');
      toggleInclude(el, fixture);
      submit();
      http
        .expectOne({ method: 'POST', url: `${API}/accounts` })
        .flush(
          { status: 422, errors: [{ field: 'includeInBalance', message: 'Não permitido para este tipo.' }] },
          { status: 422, statusText: 'Unprocessable' },
        );
      fixture.detectChanges();
      expect(el.querySelector('[data-field="includeInBalance"]')?.textContent).toContain('Não permitido para este tipo.');
    });
  });
});
