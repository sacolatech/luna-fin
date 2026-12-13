import { Hono } from 'hono';
import { db, one, pgCode, rows, tx, type Db } from '../db.js';
import { currentUser, type Env } from '../context.js';
import {
  ACCOUNT_TYPES,
  accountNotFound,
  accountsOfUser,
  findAccount,
  hasInvoicePayments,
  holdsBalance,
  isCard,
  type Account,
  type AccountType,
  type Group,
  type Tx,
} from '../domain.js';
import { ApiError, staleVersion, validation } from '../errors.js';
import { brl, cents, money } from '../money.js';
import { digitsLimit, pathId, qBool, readBody, type Reader } from '../validate.js';
import { firstDay, monthOf, today } from '../dates.js';
import { fixedDueDate } from './transactions.js';

const ICONS = [
  'bank', 'building', 'briefcase', 'landmark', 'wallet', 'cash', 'piggy', 'card', 'card-gold',
  'card-platinum', 'card-black', 'shield', 'rocket', 'star', 'globe', 'shopping-bag',
] as const;
const COLOR = /^#[0-9A-Fa-f]{6}$/;
const COLOR_MESSAGE = 'Use uma cor no formato #RRGGBB.';
// Foto da conta: data URL já reduzida no navegador (o servidor só confere formato e tamanho).
const IMAGE = /^data:image\/(webp|jpeg|png);base64,[A-Za-z0-9+/]+=*$/;
const IMAGE_MAX = 150_000;

function defaultIcon(type: AccountType, holder: string | null): string {
  switch (type) {
    case 'CASH':
      return 'cash';
    case 'CREDIT_CARD':
      return 'card';
    case 'STORE_CREDIT':
      return 'shopping-bag';
    default:
      return holder === 'PJ' ? 'building' : 'bank';
  }
}

function response(a: Account, bank: Account | undefined) {
  const holder = bank ? bank.holder_type : a.holder_type;
  return {
    id: a.id,
    name: a.name,
    type: a.type,
    closingDay: a.closing_day,
    dueDay: a.due_day,
    holderType: holder,
    icon: a.icon ?? defaultIcon(a.type, holder),
    bankAccountId: a.bank_account_id,
    bankAccountName: bank ? bank.name : null,
    colorHex: a.color_hex,
    imageData: a.image_data,
    openingBalance: money(a.opening_balance),
    includeInBalance: a.include_in_balance,
    active: a.active,
    version: a.version,
  };
}

async function respondOne(client: Db, userId: number, a: Account) {
  const bank =
    a.bank_account_id === null ? undefined : await findAccount(client, userId, a.bank_account_id);
  return response(a, bank);
}

interface Input {
  name: string;
  type: AccountType;
  closingDay: number | null;
  dueDay: number | null;
  holderType: 'PF' | 'PJ' | null;
  icon: string | null;
  bankAccountId: number | null;
  colorHex: string | null;
  imageData: string | null;
  openingBalance: string | null;
  includeInBalance: boolean | null;
  active: boolean | null;
  version: number | null;
}

function readInput(r: Reader, update: boolean): Input {
  const input: Input = {
    name: r.str('name') as string,
    type: r.enumOf('type', ACCOUNT_TYPES) as AccountType,
    closingDay: r.long('closingDay'),
    dueDay: r.long('dueDay'),
    holderType: r.enumOf('holderType', ['PF', 'PJ'] as const),
    icon: r.enumOf('icon', ICONS),
    bankAccountId: r.long('bankAccountId'),
    colorHex: r.str('colorHex'),
    imageData: r.str('imageData'),
    openingBalance: r.money('openingBalance'),
    includeInBalance: r.bool('includeInBalance'),
    active: update ? r.bool('active') : null,
    version: update ? r.long('version') : null,
  };
  r.notBlank('name', input.name, 'Informe o nome.');
  r.maxLen('name', input.name, 80, 'Nome muito longo.');
  r.require('type', input.type, 'Informe o tipo.');
  for (const field of ['closingDay', 'dueDay'] as const) {
    const day = input[field];
    if (day !== null && (day < 1 || day > 31)) r.fail(field, 'O dia deve estar entre 1 e 31.');
  }
  if (input.colorHex !== null && !(update && input.colorHex === '') && !COLOR.test(input.colorHex)) {
    r.fail('colorHex', COLOR_MESSAGE);
  }
  if (input.imageData !== null && input.imageData !== '') {
    if (input.imageData.length > IMAGE_MAX) r.fail('imageData', 'A foto é grande demais. Escolha outra ou aproxime mais.');
    else if (!IMAGE.test(input.imageData)) r.fail('imageData', 'Foto inválida. Use uma imagem JPG, PNG ou WebP.');
  }
  digitsLimit(r, 'openingBalance', input.openingBalance);
  if (update) {
    r.require('active', input.active, 'Informe se a conta está ativa.');
    r.require('version', input.version, 'Informe a versão.');
  }
  r.check();
  return input;
}

function validateDays(type: AccountType, closingDay: number | null, dueDay: number | null): void {
  const error = validation();
  if (type === 'CREDIT_CARD') {
    if (closingDay === null) error.field('closingDay', 'Informe o dia de fechamento da fatura.');
    if (dueDay === null) error.field('dueDay', 'Informe o dia de vencimento da fatura.');
  } else {
    if (closingDay !== null) error.field('closingDay', 'Somente cartões de crédito têm dia de fechamento.');
    if (dueDay !== null) error.field('dueDay', 'Somente cartões de crédito têm dia de vencimento.');
  }
  if (error.errors.length > 0) throw error;
}

function validateOpeningBalance(type: AccountType, opening: string | null): void {
  if (!holdsBalance({ type }) && opening !== null && cents(opening) !== 0n) {
    throw validation().field(
      'openingBalance',
      type === 'CREDIT_CARD' ? 'Cartão de crédito não tem saldo inicial.' : 'Crediário não tem saldo inicial.',
    );
  }
}

function validateIncludeInBalance(type: AccountType, include: boolean | null): void {
  if (!holdsBalance({ type }) && include === false) {
    throw validation().field(
      'includeInBalance',
      type === 'CREDIT_CARD' ? 'Cartão de crédito não entra no Saldo Geral.' : 'Crediário não entra no Saldo Geral.',
    );
  }
}

async function validateProfile(
  client: Db,
  userId: number,
  type: AccountType,
  holderType: string | null,
  bankAccountId: number | null,
  requireBank: boolean,
  current: Account | null,
): Promise<void> {
  const error = validation();
  if (type === 'CHECKING') {
    if (holderType === null) error.field('holderType', 'Informe se a conta é de pessoa física ou jurídica.');
    if (bankAccountId !== null) error.field('bankAccountId', 'Somente cartões de crédito têm conta vinculada.');
  } else {
    if (holderType !== null) error.field('holderType', 'Somente contas bancárias têm tipo de titular.');
    if (type !== 'CREDIT_CARD' && bankAccountId !== null) {
      error.field('bankAccountId', 'Somente cartões de crédito têm conta vinculada.');
    }
    if (type === 'CREDIT_CARD' && bankAccountId === null && requireBank) {
      error.field('bankAccountId', 'Escolha a conta bancária do cartão.');
    }
  }
  if (error.errors.length > 0) throw error;
  if (type === 'CREDIT_CARD' && bankAccountId !== null) {
    const bank = await findAccount(client, userId, bankAccountId);
    if (!bank) throw new ApiError('NOT_FOUND', 'Conta bancária não encontrada.');
    if (bank.type !== 'CHECKING') {
      throw validation().field('bankAccountId', 'Escolha uma conta bancária para o cartão.');
    }
    const unchanged = current !== null && current.bank_account_id === bankAccountId;
    if (!bank.active && !unchanged) {
      throw new ApiError('ACCOUNT_INACTIVE', 'A conta bancária escolhida está inativa.').field(
        'bankAccountId',
        'A conta bancária escolhida está inativa.',
      );
    }
  }
}

const nameTaken = () => new ApiError('ACCOUNT_NAME_TAKEN', 'Já existe uma conta ativa com este nome.');

async function assertNameFree(client: Db, userId: number, name: string, excludeId: number | null) {
  const exists = await one(
    client,
    `SELECT 1 FROM accounts WHERE user_id = $1 AND active AND lower(name) = lower($2)
     AND ($3::bigint IS NULL OR id <> $3)`,
    [userId, name, excludeId],
  );
  if (exists) throw nameTaken();
}

const normalizeColor = (color: string | null) =>
  color === null || color === '' ? null : color.toUpperCase();

interface Usage {
  canDelete: boolean;
  transactionCount: number;
  invoicePaymentCount: number;
  transferCount: number;
  linkedCards: { id: number; name: string }[];
  openingBalance: string;
  boxCount: number;
}

async function usageOf(client: Db, userId: number, account: Account): Promise<Usage> {
  const id = account.id;
  const counts = await one<{ groups: number; txs: number; payments: number; transfers: number; boxes: number }>(
    client,
    `SELECT
       (SELECT count(*) FROM transaction_groups WHERE user_id = $1 AND account_id = $2) AS groups,
       (SELECT count(*) FROM transactions WHERE user_id = $1
          AND (account_id = $2 OR paid_from_account_id = $2)) AS txs,
       (SELECT count(*) FROM invoice_payments WHERE user_id = $1 AND account_id = $2) AS payments,
       (SELECT count(*) FROM account_transfers WHERE user_id = $1
          AND (from_account_id = $2 OR to_account_id = $2)) AS transfers,
       (SELECT count(*) FROM savings_boxes WHERE user_id = $1 AND account_id = $2) AS boxes`,
    [userId, id],
  );
  const cards = await rows<{ id: number; name: string }>(
    client,
    'SELECT id, name FROM accounts WHERE user_id = $1 AND bank_account_id = $2 ORDER BY lower(name)',
    [userId, id],
  );
  const transactionCount = Math.max(counts!.txs, counts!.groups);
  const opening = cents(account.opening_balance);
  return {
    canDelete:
      transactionCount === 0 &&
      counts!.payments === 0 &&
      counts!.transfers === 0 &&
      cards.length === 0 &&
      counts!.boxes === 0 &&
      opening === 0n,
    transactionCount,
    invoicePaymentCount: counts!.payments,
    transferCount: counts!.transfers,
    linkedCards: cards,
    openingBalance: money(opening),
    boxCount: counts!.boxes,
  };
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

function blocked(usage: Usage): ApiError {
  const parts: string[] = [];
  if (usage.transactionCount > 0) parts.push(plural(usage.transactionCount, 'lançamento', 'lançamentos'));
  if (usage.invoicePaymentCount > 0) {
    parts.push(plural(usage.invoicePaymentCount, 'pagamento de fatura', 'pagamentos de fatura'));
  }
  if (usage.transferCount > 0) parts.push(plural(usage.transferCount, 'transferência', 'transferências'));
  if (usage.linkedCards.length > 0) {
    parts.push(
      (usage.linkedCards.length === 1 ? 'cartão vinculado (' : 'cartões vinculados (') +
        usage.linkedCards.map((c) => c.name).join(', ') +
        ')',
    );
  }
  if (usage.boxCount > 0) parts.push(plural(usage.boxCount, 'caixinha', 'caixinhas'));
  const opening = cents(usage.openingBalance);
  const hasOpeningBalance = opening !== 0n;
  const hasHistory = parts.length > 0;
  if (hasOpeningBalance) parts.push('saldo inicial de ' + brl(opening));
  const list =
    parts.length === 1 ? parts[0] : parts.slice(0, -1).join(', ') + ' e ' + parts[parts.length - 1];
  const advice = hasHistory
    ? ' Inative a conta para preservar o histórico.'
    : ' Zere o saldo inicial para poder excluir.';
  return new ApiError('ACCOUNT_IN_USE', `Esta conta não pode ser excluída: possui ${list}.${advice}`)
    .with('transactionCount', usage.transactionCount)
    .with('invoicePaymentCount', usage.invoicePaymentCount)
    .with('transferCount', usage.transferCount)
    .with('linkedCardCount', usage.linkedCards.length)
    .with('hasOpeningBalance', hasOpeningBalance);
}

/** Cartão mudou de dia de fechamento/vencimento: reprograma ocorrências fixas futuras. */
async function recalculateFixed(client: Db, userId: number, card: Account): Promise<void> {
  const now = today();
  const groups = await rows<Group>(
    client,
    `SELECT * FROM transaction_groups WHERE user_id = $1 AND account_id = $2 AND recurrence_type = 'FIXED'`,
    [userId, card.id],
  );
  for (const group of groups) {
    const all = await rows<Tx>(
      client,
      'SELECT * FROM transactions WHERE group_id = $1 AND user_id = $2 ORDER BY installment_number',
      [group.id, userId],
    );
    const occupied = new Set<string>();
    const candidates = [];
    for (const t of all) {
      if (t.status !== 'PAID' && t.due_date > now) candidates.push(t);
      else occupied.add(monthOf(t.reference_month));
    }
    for (const t of candidates) {
      const newDue = fixedDueDate(card, group, t.installment_number - 1);
      const newMonth = monthOf(newDue);
      const paymentsInvolved =
        (await hasInvoicePayments(client, userId, card.id, t.reference_month)) ||
        (await hasInvoicePayments(client, userId, card.id, firstDay(newMonth)));
      if (newDue > now && !occupied.has(newMonth) && !paymentsInvolved) {
        await client.query(
          `UPDATE transactions SET due_date = $2, reference_month = $3, version = version + 1
           WHERE id = $1`,
          [t.id, newDue, firstDay(newDue)],
        );
        occupied.add(newMonth);
      } else {
        occupied.add(monthOf(t.reference_month));
      }
    }
  }
}

export const accounts = new Hono<Env>();

accounts.get('/', async (c) => {
  const userId = await currentUser(c);
  const includeInactive = qBool(c.req.query('includeInactive'), false);
  const all = await accountsOfUser(db, userId);
  const byId = new Map(all.map((a) => [a.id, a]));
  const list = includeInactive ? all : all.filter((a) => a.active);
  return c.json(
    list.map((a) => response(a, a.bank_account_id === null ? undefined : byId.get(a.bank_account_id))),
  );
});

accounts.post('/', async (c) => {
  const userId = await currentUser(c);
  const input = readInput(await readBody(c.req.raw), false);
  const name = input.name.trim();
  validateDays(input.type, input.closingDay, input.dueDay);
  validateOpeningBalance(input.type, input.openingBalance);
  validateIncludeInBalance(input.type, input.includeInBalance);
  try {
    const created = await tx(async (client) => {
      await validateProfile(client, userId, input.type, input.holderType, input.bankAccountId, true, null);
      await assertNameFree(client, userId, name, null);
      const account = await one<Account>(
        client,
        `INSERT INTO accounts (user_id, name, type, closing_day, due_day, holder_type, icon,
           bank_account_id, color_hex, opening_balance, include_in_balance, image_data, active, version)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, true, 0) RETURNING *`,
        [
          userId, name, input.type, input.closingDay, input.dueDay, input.holderType, input.icon,
          input.bankAccountId, normalizeColor(input.colorHex), input.openingBalance ?? '0.00',
          input.includeInBalance ?? true, input.imageData === '' ? null : input.imageData,
        ],
      );
      return respondOne(client, userId, account!);
    });
    return c.json(created, 201);
  } catch (error) {
    if (pgCode(error) === '23505') throw nameTaken();
    throw error;
  }
});

accounts.get('/:id', async (c) => {
  const userId = await currentUser(c);
  const account = await findAccount(db, userId, pathId(c.req.param('id')));
  if (!account) throw accountNotFound();
  return c.json(await respondOne(db, userId, account));
});

accounts.get('/:id/usage', async (c) => {
  const userId = await currentUser(c);
  const account = await findAccount(db, userId, pathId(c.req.param('id')));
  if (!account) throw accountNotFound();
  return c.json(await usageOf(db, userId, account));
});

accounts.put('/:id', async (c) => {
  const userId = await currentUser(c);
  const id = pathId(c.req.param('id'));
  const input = readInput(await readBody(c.req.raw), true);
  try {
    const result = await tx(async (client) => {
      const account = await findAccount(client, userId, id, true);
      if (!account) throw accountNotFound();
      if (account.version !== input.version) {
        throw staleVersion('A conta foi alterada em outro lugar. Recarregue e tente novamente.');
      }
      if (input.type !== account.type) {
        throw validation('O tipo da conta não pode ser alterado.').field(
          'type',
          'O tipo da conta não pode ser alterado.',
        );
      }
      const name = input.name.trim();
      validateDays(account.type, input.closingDay, input.dueDay);
      validateOpeningBalance(account.type, input.openingBalance);
      validateIncludeInBalance(account.type, input.includeInBalance);
      const color = input.colorHex === null ? account.color_hex : normalizeColor(input.colorHex);
      // Foto: ausente mantém a atual; "" remove; data URL troca.
      const image = input.imageData === null ? account.image_data : input.imageData === '' ? null : input.imageData;
      const onlyActiveChanged =
        isCard(account) &&
        account.bank_account_id === null &&
        input.bankAccountId === null &&
        name === account.name &&
        account.closing_day === input.closingDay &&
        account.due_day === input.dueDay &&
        account.color_hex === color &&
        account.image_data === image &&
        (input.includeInBalance === null || input.includeInBalance === account.include_in_balance) &&
        (input.icon === null || input.icon === defaultIcon(account.type, null) || input.icon === account.icon);
      await validateProfile(
        client, userId, account.type, input.holderType, input.bankAccountId, !onlyActiveChanged, account,
      );
      if (input.active) await assertNameFree(client, userId, name, account.id);
      const daysChanged =
        isCard(account) &&
        (account.closing_day !== input.closingDay || account.due_day !== input.dueDay);
      const updated = await one<Account>(
        client,
        `UPDATE accounts SET name = $3, closing_day = $4, due_day = $5,
           holder_type = CASE WHEN $6 THEN holder_type ELSE $7 END,
           icon = CASE WHEN $6 THEN icon ELSE $8 END,
           bank_account_id = CASE WHEN $6 THEN bank_account_id ELSE $9::bigint END,
           color_hex = CASE WHEN $6 THEN color_hex ELSE $10 END,
           opening_balance = COALESCE($11::numeric, opening_balance),
           include_in_balance = COALESCE($12::boolean, include_in_balance),
           image_data = CASE WHEN $6 THEN image_data ELSE $14 END,
           active = $13, version = version + 1
         WHERE id = $1 AND user_id = $2 RETURNING *`,
        [
          id, userId, name, input.closingDay, input.dueDay, onlyActiveChanged, input.holderType,
          input.icon, input.bankAccountId, color, input.openingBalance, input.includeInBalance,
          input.active, image,
        ],
      );
      if (daysChanged) await recalculateFixed(client, userId, updated!);
      return respondOne(client, userId, updated!);
    });
    return c.json(result);
  } catch (error) {
    if (pgCode(error) === '23505') throw nameTaken();
    throw error;
  }
});

accounts.delete('/:id', async (c) => {
  const userId = await currentUser(c);
  const id = pathId(c.req.param('id'));
  try {
    await tx(async (client) => {
      const account = await findAccount(client, userId, id, true);
      if (!account) throw accountNotFound();
      const usage = await usageOf(client, userId, account);
      if (!usage.canDelete) throw blocked(usage);
      await client.query('DELETE FROM accounts WHERE id = $1 AND user_id = $2', [id, userId]);
    });
  } catch (error) {
    if (pgCode(error) === '23503') {
      throw new ApiError(
        'ACCOUNT_IN_USE',
        'Esta conta passou a ter lançamentos. Inative-a para preservar o histórico.',
      );
    }
    throw error;
  }
  return c.body(null, 204);
});

