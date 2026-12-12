import { BANK_LOGOS, accountImage, bankLogoUrl, findBankLogo } from './bank-logos';

describe('logos dos bancos', () => {
  it.each([
    ['Nubank', 'nubank'],
    ['Cartão Nubank Ultravioleta', 'nubank'],
    ['nu', 'nubank'],
    ['Banco Inter PJ', 'inter'],
    ['Itaú Personnalité', 'itau'],
    ['ITAU', 'itau'],
    ['Conta BB', 'bb'],
    ['Banco do Brasil', 'bb'],
    ['Caixa Econômica', 'caixa'],
    ['C6 Bank', 'c6'],
    ['Mercado Pago', 'mercadopago'],
    ['PagSeguro', 'pagbank'],
    ['Santander Free', 'santander'],
    ['Sicredi', 'sicredi'],
    ['Agibank', 'agibank'],
    ['Cartão Will', 'willbank'],
    ['Dígio', 'digio'],
    ['Nomad', 'nomad'],
    ['Wise', 'wise'],
  ])('reconhece "%s"', (name, key) => {
    expect(findBankLogo(name)?.key).toBe(key);
  });

  it.each(['Carteira', 'Casas Bahia', 'Panificadora', 'Internet', 'Numerário', ''])('não inventa banco para "%s"', (name) => {
    expect(findBankLogo(name)).toBeNull();
  });

  it('dinheiro não ganha logo; foto escolhida vale mais que o logo', () => {
    expect(bankLogoUrl({ name: 'Nubank', type: 'CASH' })).toBeNull();
    expect(bankLogoUrl({ name: 'Nubank', type: 'CHECKING' })).toBe('/banks/nubank.webp');
    expect(accountImage({ name: 'Nubank', type: 'CREDIT_CARD', imageData: 'data:image/webp;base64,AA' })).toBe('data:image/webp;base64,AA');
    expect(accountImage({ name: 'Nubank', type: 'CREDIT_CARD', imageData: null })).toBe('/banks/nubank.webp');
  });

  it('cada banco tem o arquivo do logo no site', () => {
    const { existsSync } = jest.requireActual<typeof import('node:fs')>('node:fs');
    const { join } = jest.requireActual<typeof import('node:path')>('node:path');
    for (const bank of BANK_LOGOS) {
      expect(existsSync(join(__dirname, '../../../../../apps/web-app/public/banks', `${bank.key}.webp`))).toBe(true);
    }
  });
});
