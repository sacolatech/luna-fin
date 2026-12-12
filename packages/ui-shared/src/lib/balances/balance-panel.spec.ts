import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import type { Balances } from '@gefinc/core-models';
import { ACCOUNTS } from '../../testing/testbed';
import { BalancePanel } from './balance-panel';

const balances: Balances = {
  asOf: '2026-11-10',
  total: '1300.00',
  accounts: [
    { accountId: 1, name: 'Alfa', type: 'CHECKING', active: true, includeInBalance: true, balance: '1500.00', openingBalance: '0.00' },
    { accountId: 3, name: 'Carteira', type: 'CASH', active: true, includeInBalance: true, balance: '-200.00', openingBalance: '0.00' },
    { accountId: 9, name: 'Conta antiga', type: 'CHECKING', active: false, includeInBalance: true, balance: '0.00', openingBalance: '0.00' },
  ],
  unlinkedCardPayments: '0.00',
};

@Component({
  imports: [BalancePanel],
  template: `<gef-balance-panel [data]="data" />`,
})
class Host {
  data: Balances = balances;
}

describe('BalancePanel', () => {
  function setup(data: Balances = balances) {
    TestBed.configureTestingModule({ providers: [provideRouter([])] });
    const fixture = TestBed.createComponent(Host);
    fixture.componentInstance.data = data;
    fixture.detectChanges();
    return { fixture, el: fixture.nativeElement as HTMLElement };
  }

  it('destaca o saldo geral com a data de referência', () => {
    const { el } = setup();
    const total = el.querySelector('[data-indicator="balance-total"]') as HTMLElement;
    expect(total.textContent).toContain('Saldo geral');
    expect(total.querySelector('.financial-value')?.textContent).toContain('R$ 1.300,00');
    expect(total.textContent).toContain('até hoje, 10/11');
    expect(total.querySelector('.financial-value')?.className).toContain('text-display-1');
  });

  it('saldo geral positivo é verde com ícone e texto para leitor de tela', () => {
    const { el } = setup();
    const value = el.querySelector('[data-indicator="balance-total"] .financial-value') as HTMLElement;
    expect(value.className).toContain('text-gefinc-primary');
    expect(value.querySelector('svg')).not.toBeNull();
    expect(value.textContent).toContain('Saldo positivo');
  });

  it('saldo geral negativo é vermelho, com sinal e ícone', () => {
    const { el } = setup({ ...balances, total: '-300.00' });
    const card = el.querySelector('[data-indicator="balance-total"]') as HTMLElement;
    const value = card.querySelector('.financial-value') as HTMLElement;
    expect(value.textContent).toContain('-R$ 300,00');
    expect(value.className).toContain('text-gefinc-danger');
    expect(value.querySelector('svg')).not.toBeNull();
    expect(card.className).toContain('border-gefinc-danger');
  });

  it('mostra uma linha por conta com o saldo à direita, em vermelho quando negativo', () => {
    const { el } = setup();
    const rows = Array.from(el.querySelectorAll('[data-testid="account-balance"]'));
    expect(rows.map((r) => r.querySelector('[data-name]')?.textContent?.trim())).toEqual(['Alfa', 'Carteira']);
    expect(rows[0].querySelector('[data-balance]')?.textContent).toContain('R$ 1.500,00');
    expect(rows[1].querySelector('[data-balance]')?.textContent).toContain('-R$ 200,00');
    expect(rows[1].querySelector('[data-balance]')?.className).toContain('text-gefinc-danger');
  });

  it('esconde toda conta inativa, mesmo com saldo diferente de zero', () => {
    const { el } = setup({
      ...balances,
      accounts: [
        ...balances.accounts,
        { accountId: 10, name: 'Antiga com saldo', type: 'CHECKING', active: false, includeInBalance: true, balance: '5.00', openingBalance: '0.00' },
        { accountId: 11, name: 'Antiga devedora', type: 'CHECKING', active: false, includeInBalance: true, balance: '-40.00', openingBalance: '0.00' },
      ],
    });
    const text = el.textContent ?? '';
    expect(text).not.toContain('Conta antiga');
    expect(text).not.toContain('Antiga com saldo');
    expect(text).not.toContain('Antiga devedora');
    expect(el.querySelectorAll('[data-testid="account-balance"]')).toHaveLength(2);
  });

  it('o saldo geral exibe o total do servidor, sem somar as inativas no cliente', () => {
    const { el } = setup({
      ...balances,
      total: '1300.00',
      accounts: [
        ...balances.accounts,
        { accountId: 10, name: 'Antiga com saldo', type: 'CHECKING', active: false, includeInBalance: true, balance: '5000.00', openingBalance: '0.00' },
      ],
    });
    expect(el.querySelector('[data-indicator="balance-total"] .financial-value')?.textContent).toContain('R$ 1.300,00');
  });

  it('com contas cadastradas mas todas inativas mostra "Nenhuma conta ativa" e não "Nenhuma conta cadastrada"', () => {
    const { el } = setup({
      ...balances,
      total: '0.00',
      accounts: [
        { accountId: 1, name: 'Alfa', type: 'CHECKING', active: false, includeInBalance: true, balance: '1500.00', openingBalance: '0.00' },
        { accountId: 3, name: 'Carteira', type: 'CASH', active: false, includeInBalance: true, balance: '0.00', openingBalance: '0.00' },
      ],
    });
    const empty = el.querySelector('[data-testid="balance-empty"]') as HTMLElement;
    expect(empty.textContent).toContain('Nenhuma conta ativa');
    expect(empty.textContent).not.toContain('Nenhuma conta cadastrada');
    expect(empty.querySelector('a')?.getAttribute('href')).toBe('/accounts');
    expect(el.querySelector('[data-testid="account-balance"]')).toBeNull();
    expect(el.textContent).not.toContain('Alfa');
    expect(el.querySelector('[data-indicator="balance-total"] .financial-value')?.textContent).toContain('R$ 0,00');
  });

  it('no celular as contas ficam num único cartão com divisores e no web viram grade', () => {
    const { el } = setup();
    const list = el.querySelector('ul[aria-label="Saldo por conta"]') as HTMLElement;
    expect(list.className).toContain('divide-y');
    expect(list.className).toContain('sm:grid-cols-2');
    expect(list.className).toContain('xl:grid-cols-3');
  });

  it('não tem o atalho "Gerenciar contas"', () => {
    const { el } = setup();
    expect(el.textContent).not.toContain('Gerenciar contas');
    expect(el.querySelector('a')).toBeNull();
  });

  it('avisa quando há pagamentos de cartões sem conta vinculada', () => {
    const { el } = setup({ ...balances, unlinkedCardPayments: '80.00' });
    const note = el.querySelector('[data-testid="unlinked-note"]') as HTMLElement;
    expect(note.textContent).toContain('R$ 80,00 em pagamentos de cartões sem conta vinculada não entram no saldo');
  });

  it('sem pagamentos sem vínculo não mostra o aviso', () => {
    const { el } = setup();
    expect(el.querySelector('[data-testid="unlinked-note"]')).toBeNull();
  });

  it('sem nenhuma conta mostra o estado vazio com chamada para cadastrar', () => {
    const { el } = setup({ ...balances, total: '0.00', accounts: [] });
    expect(el.querySelector('[data-testid="balance-empty"]')?.textContent).toContain('Nenhuma conta cadastrada');
    expect(el.querySelector('[data-testid="balance-empty"]')?.textContent).not.toContain('Nenhuma conta ativa');
    expect(el.querySelector('[data-testid="balance-empty"] a')?.getAttribute('href')).toBe('/accounts');
    expect(el.querySelector('[data-indicator="balance-total"] .financial-value')?.textContent).toContain('R$ 0,00');
  });

  it('usa o ícone e o titular da conta quando as contas completas são informadas', () => {
    TestBed.configureTestingModule({ providers: [provideRouter([])] });
    const fixture = TestBed.createComponent(BalancePanel);
    fixture.componentRef.setInput('data', balances);
    fixture.componentRef.setInput('accounts', [{ ...ACCOUNTS[0], holderType: 'PJ' }]);
    fixture.detectChanges();
    expect((fixture.nativeElement as HTMLElement).querySelector('[data-testid="account-balance"] [data-holder]')?.textContent).toContain('PJ');
  });

  it('oculta conta ativa marcada como fora do Saldo Geral (includeInBalance=false)', () => {
    const { el } = setup({
      ...balances,
      total: '1500.00',
      accounts: [
        { accountId: 1, name: 'Alfa', type: 'CHECKING', active: true, includeInBalance: true, balance: '1500.00', openingBalance: '0.00' },
        { accountId: 3, name: 'Reserva', type: 'CHECKING', active: true, includeInBalance: false, balance: '5000.00', openingBalance: '0.00' },
      ],
    });
    const rows = Array.from(el.querySelectorAll('[data-testid="account-balance"]'));
    expect(rows.map((r) => r.querySelector('[data-name]')?.textContent?.trim())).toEqual(['Alfa']);
    expect(el.textContent).not.toContain('Reserva');
    expect(el.querySelector('[data-indicator="balance-total"] .financial-value')?.textContent).toContain('R$ 1.500,00');
  });

  it('com cache offline antigo sem includeInBalance continua exibindo a conta ativa', () => {
    const legacy = {
      ...balances,
      accounts: [
        { accountId: 1, name: 'Alfa', type: 'CHECKING', active: true, balance: '1500.00', openingBalance: '0.00' },
      ],
    } as unknown as Balances;
    const { el } = setup(legacy);
    expect(el.querySelectorAll('[data-testid="account-balance"]')).toHaveLength(1);
    expect(el.textContent).toContain('Alfa');
  });

  it('quando há contas ativas mas nenhuma incluída no Saldo Geral mostra "Nenhuma conta no Saldo Geral"', () => {
    const { el } = setup({
      ...balances,
      total: '0.00',
      accounts: [
        { accountId: 1, name: 'Reserva', type: 'CHECKING', active: true, includeInBalance: false, balance: '1500.00', openingBalance: '0.00' },
        { accountId: 9, name: 'Antiga', type: 'CHECKING', active: false, includeInBalance: true, balance: '0.00', openingBalance: '0.00' },
      ],
    });
    const empty = el.querySelector('[data-testid="balance-empty"]') as HTMLElement;
    expect(empty.textContent).toContain('Nenhuma conta no Saldo Geral');
    expect(empty.textContent).not.toContain('Nenhuma conta ativa');
    expect(empty.textContent).not.toContain('Nenhuma conta cadastrada');
    expect(empty.querySelector('a')?.getAttribute('href')).toBe('/accounts');
    expect(el.querySelector('[data-testid="account-balance"]')).toBeNull();
  });
});
