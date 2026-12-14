/**
 * Logos dos bancos brasileiros, guardados no próprio site (pasta `banks/`), reconhecidos pelo nome
 * que a pessoa dá à conta ou ao cartão ("Nubank", "Cartão Inter", "itau personnalité"…).
 * Origem dos desenhos: para os principais bancos (Nubank, Inter, Itaú, Bradesco, Caixa e mais ~50), o ícone
 * atual do app do banco na App Store brasileira (atualizado em dezembro de 2026); para os demais, a coleção
 * pública Bancos-em-SVG (github.com/Tgentil/Bancos-em-SVG) e, para Will Bank, os arquivos do Wikimedia Commons;
 * as marcas pertencem aos respectivos bancos e aparecem só para identificar a conta da pessoa.
 */
export interface BankLogo {
  key: string;
  name: string;
  /** Formas de escrever o nome, já sem acento e em minúsculas; casam como palavras inteiras. */
  aliases: string[];
}

export const BANK_LOGOS: readonly BankLogo[] = [
  { key: 'nubank', name: 'Nubank', aliases: ['nubank', 'nu bank', 'nu pagamentos', 'nu', 'roxinho', 'ultravioleta'] },
  { key: 'inter', name: 'Banco Inter', aliases: ['inter', 'banco inter', 'bancointer'] },
  { key: 'itau', name: 'Itaú', aliases: ['itau', 'itau unibanco', 'personnalite', 'iti'] },
  { key: 'bradesco', name: 'Bradesco', aliases: ['bradesco', 'next', 'bradescard'] },
  { key: 'santander', name: 'Santander', aliases: ['santander'] },
  { key: 'bb', name: 'Banco do Brasil', aliases: ['banco do brasil', 'bb', 'ourocard'] },
  { key: 'caixa', name: 'Caixa', aliases: ['caixa', 'caixa economica', 'caixa economica federal', 'cef', 'caixa tem'] },
  { key: 'c6', name: 'C6 Bank', aliases: ['c6', 'c6 bank', 'c6bank'] },
  { key: 'btg', name: 'BTG Pactual', aliases: ['btg', 'btg pactual'] },
  { key: 'mercadopago', name: 'Mercado Pago', aliases: ['mercado pago', 'mercadopago', 'mercado livre'] },
  { key: 'pagbank', name: 'PagBank', aliases: ['pagbank', 'pag bank', 'pagseguro', 'pag seguro'] },
  { key: 'picpay', name: 'PicPay', aliases: ['picpay', 'pic pay'] },
  { key: 'neon', name: 'Neon', aliases: ['neon'] },
  { key: 'original', name: 'Banco Original', aliases: ['banco original', 'original'] },
  { key: 'pan', name: 'Banco Pan', aliases: ['banco pan', 'pan'] },
  { key: 'bv', name: 'Banco BV', aliases: ['bv', 'banco bv', 'votorantim', 'banco votorantim'] },
  { key: 'safra', name: 'Safra', aliases: ['safra', 'banco safra'] },
  { key: 'sicoob', name: 'Sicoob', aliases: ['sicoob'] },
  { key: 'sicredi', name: 'Sicredi', aliases: ['sicredi'] },
  { key: 'banrisul', name: 'Banrisul', aliases: ['banrisul'] },
  { key: 'brb', name: 'BRB', aliases: ['brb', 'banco de brasilia'] },
  { key: 'xp', name: 'XP', aliases: ['xp', 'xp investimentos'] },
  { key: 'bmg', name: 'Banco BMG', aliases: ['bmg', 'banco bmg', 'meu bmg'] },
  { key: 'daycoval', name: 'Daycoval', aliases: ['daycoval'] },
  { key: 'banestes', name: 'Banestes', aliases: ['banestes'] },
  { key: 'banpara', name: 'Banpará', aliases: ['banpara'] },
  { key: 'banese', name: 'Banese', aliases: ['banese'] },
  { key: 'bnb', name: 'Banco do Nordeste', aliases: ['bnb', 'banco do nordeste'] },
  { key: 'basa', name: 'Banco da Amazônia', aliases: ['basa', 'banco da amazonia'] },
  { key: 'mercantil', name: 'Banco Mercantil', aliases: ['mercantil', 'banco mercantil'] },
  { key: 'agibank', name: 'Agibank', aliases: ['agibank', 'agi bank', 'agi'] },
  { key: 'willbank', name: 'Will Bank', aliases: ['will bank', 'willbank', 'will'] },
  { key: 'digio', name: 'Digio', aliases: ['digio'] },
  { key: 'nomad', name: 'Nomad', aliases: ['nomad'] },
  { key: 'wise', name: 'Wise', aliases: ['wise'] },
  { key: 'stone', name: 'Stone', aliases: ['stone'] },
  { key: 'infinitepay', name: 'InfinitePay', aliases: ['infinitepay', 'infinite pay'] },
  { key: 'cora', name: 'Cora', aliases: ['cora'] },
  { key: 'cresol', name: 'Cresol', aliases: ['cresol'] },
  { key: 'unicred', name: 'Unicred', aliases: ['unicred'] },
  { key: 'ailos', name: 'Ailos', aliases: ['ailos', 'viacredi'] },
  { key: 'recargapay', name: 'RecargaPay', aliases: ['recargapay', 'recarga pay'] },
  { key: 'magalupay', name: 'MagaluPay', aliases: ['magalupay', 'magalu pay'] },
  { key: 'ifoodpago', name: 'iFood Pago', aliases: ['ifood pago', 'ifood'] },
  { key: 'efi', name: 'Efí Bank', aliases: ['efi', 'efi bank', 'gerencianet'] },
  { key: 'asaas', name: 'Asaas', aliases: ['asaas'] },
  { key: 'bs2', name: 'Banco BS2', aliases: ['bs2', 'banco bs2'] },
  { key: 'sofisa', name: 'Sofisa', aliases: ['sofisa', 'sofisa direto'] },
  { key: 'bankofamerica', name: 'Bank of America', aliases: ['bank of america'] },
  { key: 'abc', name: 'ABC Brasil', aliases: ['abc brasil', 'banco abc'] },
  { key: 'bmp', name: 'Banco BMP', aliases: ['bmp', 'banco bmp'] },
  { key: 'arbi', name: 'Banco Arbi', aliases: ['arbi', 'banco arbi'] },
  { key: 'paulista', name: 'Banco Paulista', aliases: ['banco paulista'] },
  { key: 'pine', name: 'Banco Pine', aliases: ['banco pine'] },
  { key: 'rendimento', name: 'Banco Rendimento', aliases: ['banco rendimento'] },
  { key: 'topazio', name: 'Banco Topázio', aliases: ['topazio', 'banco topazio'] },
  { key: 'tribanco', name: 'Tribanco', aliases: ['tribanco', 'banco triangulo'] },
  { key: 'bib', name: 'Banco Industrial do Brasil', aliases: ['banco industrial'] },
  { key: 'omni', name: 'Omni', aliases: ['omni', 'omni banco'] },
  { key: 'contasimples', name: 'Conta Simples', aliases: ['conta simples'] },
  { key: 'credisis', name: 'Credisis', aliases: ['credisis'] },
  { key: 'uniprime', name: 'Uniprime', aliases: ['uniprime'] },
  { key: 'sisprime', name: 'Sisprime', aliases: ['sisprime'] },
  { key: 'sulcredi', name: 'Sulcredi', aliases: ['sulcredi'] },
  { key: 'zemo', name: 'Zemo Bank', aliases: ['zemo'] },
  { key: 'uzzipay', name: 'UzziPay', aliases: ['uzzipay'] },
  { key: 'iugo', name: 'Iugo', aliases: ['iugo'] },
  { key: 'linker', name: 'Linker', aliases: ['linker'] },
  { key: 'starbank', name: 'StarBank', aliases: ['starbank', 'star bank'] },
  { key: 'modobank', name: 'ModoBank', aliases: ['modobank', 'modo bank'] },
  { key: 'multiplo', name: 'Múltiplo Bank', aliases: ['multiplo bank'] },
  { key: 'orionpay', name: 'OrionPay', aliases: ['orionpay'] },
  { key: 'pinbank', name: 'PinBank', aliases: ['pinbank'] },
  { key: 'quality', name: 'Quality Digital Bank', aliases: ['quality digital', 'quality bank'] },
  { key: 'capitual', name: 'Capitual', aliases: ['capitual'] },
  { key: 'grafeno', name: 'Grafeno', aliases: ['grafeno'] },
  { key: 'dock', name: 'Dock', aliases: ['dock'] },
  { key: 'duepay', name: 'DuePay', aliases: ['duepay'] },
  { key: 'letsbank', name: 'Lets Bank', aliases: ['letsbank', 'lets bank'] },
  { key: 'bkbank', name: 'BK Bank', aliases: ['bk bank', 'bkbank'] },
  { key: 'almah', name: 'Almah', aliases: ['almah'] },
  { key: 'artta', name: 'Artta', aliases: ['artta'] },
  { key: 'bnp', name: 'BNP Paribas', aliases: ['bnp', 'bnp paribas'] },
  { key: 'mufg', name: 'MUFG', aliases: ['mufg'] },
  { key: 'omie', name: 'Omie.Cash', aliases: ['omie'] },
  { key: 'paycash', name: 'PayCash', aliases: ['paycash'] },
  { key: 'ip4y', name: 'Ip4y', aliases: ['ip4y'] },
  { key: 'squid', name: 'Squid', aliases: ['squid'] },
  { key: 'transfeera', name: 'Transfeera', aliases: ['transfeera'] },
  { key: 'contbank', name: 'Contbank', aliases: ['contbank'] },
  { key: 'bees', name: 'Bees Bank', aliases: ['bees bank'] },
];

/** Minúsculas, sem acento e só letras/números separados por um espaço. */
function normalize(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/** Banco cujo nome aparece no nome da conta (como palavras inteiras); o nome mais longo vence. */
export function findBankLogo(accountName: string | null | undefined): BankLogo | null {
  const name = ` ${normalize(accountName ?? '')} `;
  if (name.trim() === '') {
    return null;
  }
  let best: BankLogo | null = null;
  let bestLength = 0;
  for (const bank of BANK_LOGOS) {
    for (const alias of bank.aliases) {
      if (alias.length > bestLength && name.includes(` ${alias} `)) {
        best = bank;
        bestLength = alias.length;
      }
    }
  }
  return best;
}

/** Endereço do logo do banco reconhecido pelo nome, ou `null` (dinheiro não usa logo de banco). */
export function bankLogoUrl(account: { name: string; type?: string | null }): string | null {
  if (account.type === 'CASH') {
    return null;
  }
  const bank = findBankLogo(account.name);
  return bank ? `/banks/${bank.key}.webp` : null;
}

/** Imagem a mostrar para a conta: a foto escolhida pela pessoa; sem foto, o logo do banco. */
export function accountImage(account: { name: string; type?: string | null; imageData?: string | null }): string | null {
  return account.imageData || bankLogoUrl(account);
}
