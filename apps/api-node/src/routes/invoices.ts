import { Hono } from 'hono';
import { db, one, rows, tx, type Db } from '../db.js';
import { currentUser, type Env } from '../context.js';
import {
  accountsOfUser,
  findAccount,
  incomeCategoryIds,
  invoiceAmounts,
  isCard,
  txResponse,
  type Account,
  type Group,
  type Tx,
} from '../domain.js';
import { atDay, firstDay, isValidMonth, monthOf, plusMonths } from '../dates.js';
import { ApiError, badParam, notFound } from '../errors.js';
import { cents, money } from '../money.js';
import { pathId, positiveMoney, qInt, qLong, qMonth, readBody } from '../validate.js';

const cardNotFound = () => notFound('Cartão não encontrado.');

async function card(client: Db, userId: number, accountId: number, lock = false): Promise<Account> {
  const account = await findAccount(client, userId, accountId, lock);
  if (!account || !isCard(account)) throw cardNotFound();
  return account;
}

function pathMonth(value: string): string {
  if (!isValidMonth(value)) throw badParam();
  return value;
}

async function build(client: Db, userId: number, account: Account, month: string) {
  const first = firstDay(month);
  const items = await rows<Tx>(
    client,
    `SELECT * FROM transactions WHERE user_id = $1 AND account_id = $2 AND reference_month = $3
     ORDER BY due_date, id`,
    [userId, account.id, first],
  );
  const groupIds = [...new Set(items.map((t) => t.group_id))];
  const groups = new Map(
    (groupIds.length === 0
      ? []
      : await rows<Group>(client, 'SELECT * FROM transaction_groups WHERE id = ANY($1::bigint[])', [groupIds])
    ).map((g) => [g.id, g]),
  );
  const amounts = await invoiceAmounts(client, userId, account.id, first);
  const latest = items.reduce<string | null>((max, t) => (max === null || t.due_date > max ? t.due_date : max), null);
  const payments = await rows<{ id: number; amount: string; paid_at: string }>(
    client,
    `SELECT id, amount, paid_at FROM invoice_payments
     WHERE user_id = $1 AND account_id = $2 AND invoice_month = $3 ORDER BY id`,
    [userId, account.id, first],
  );
  const incomeIds = await incomeCategoryIds(client, userId);
  return {
    accountId: account.id,
    month,
    dueDate: latest ?? atDay(month, account.due_day!),
    total: money(amounts.total),
    paidIndividually: money(amounts.paidIndividually),
    paidByInvoicePayments: money(amounts.paidByInvoicePayments),
    remaining: money(amounts.remaining),
    items: items.map((t) => txResponse(t, groups.get(t.group_id)!, incomeIds)),
    payments: payments.map((p) => ({ id: p.id, amount: money(p.amount), paidAt: p.paid_at })),
  };
}

async function itemCount(client: Db, userId: number, accountId: number, first: string) {
  const row = await one<{ n: number }>(
    client,
    'SELECT count(*) AS n FROM transactions WHERE user_id = $1 AND account_id = $2 AND reference_month = $3',
    [userId, accountId, first],
  );
  return row!.n;
}

async function pay(
  client: Db,
  userId: number,
  account: Account,
  month: string,
  amount: bigint,
  paidAt: string,
) {
  const first = firstDay(month);
  if ((await itemCount(client, userId, account.id, first)) === 0) throw notFound('Fatura não encontrada.');
  const before = await invoiceAmounts(client, userId, account.id, first);
  if (!(amount > 0n && amount <= before.remaining)) {
    throw new ApiError(
      'INVOICE_BALANCE_VIOLATION',
      `O pagamento não pode ser maior que o saldo restante da fatura (R$ ${money(before.remaining)}).`,
    ).with('remainingBalance', money(before.remaining));
  }
  const payment = await one<{ id: number }>(
    client,
    `INSERT INTO invoice_payments (user_id, account_id, invoice_month, amount, paid_at, created_at)
     VALUES ($1, $2, $3, $4, $5, now()) RETURNING id`,
    [userId, account.id, first, money(amount), paidAt],
  );
  if ((await invoiceAmounts(client, userId, account.id, first)).remaining === 0n) {
    await client.query(
      `UPDATE transactions SET status = 'PAID', payment_date = $5, settled_by_payment_id = $4,
         version = version + 1
       WHERE user_id = $1 AND account_id = $2 AND reference_month = $3 AND status = 'PENDING'`,
      [userId, account.id, first, payment!.id, paidAt],
    );
  }
  return build(client, userId, account, month);
}

export const invoices = new Hono<Env>();

invoices.get('/accounts/:accountId/invoices/:month', async (c) => {
  const userId = await currentUser(c);
  const accountId = pathId(c.req.param('accountId'));
  const month = pathMonth(c.req.param('month'));
  return c.json(await build(db, userId, await card(db, userId, accountId), month));
});

invoices.post('/accounts/:accountId/invoices/:month/payments', async (c) => {
  const userId = await currentUser(c);
  const accountId = pathId(c.req.param('accountId'));
  const month = pathMonth(c.req.param('month'));
  const r = await readBody(c.req.raw);
  const amount = r.money('amount');
  const paidAt = r.date('paidAt');
  r.require('amount', amount, 'Informe o valor.');
  positiveMoney(r, 'amount', amount);
  r.require('paidAt', paidAt, 'Informe a data do pagamento.');
  r.check();
  const result = await tx(async (client) => {
    const account = await card(client, userId, accountId, true);
    return pay(client, userId, account, month, cents(amount!), paidAt!);
  });
  return c.json(result, 201);
});

invoices.post('/accounts/:accountId/invoices/:month/payments/settle', async (c) => {
  const userId = await currentUser(c);
  const accountId = pathId(c.req.param('accountId'));
  const month = pathMonth(c.req.param('month'));
  const r = await readBody(c.req.raw);
  const paidAt = r.date('paidAt');
  r.require('paidAt', paidAt, 'Informe a data do pagamento.');
  r.check();
  const result = await tx(async (client) => {
    const account = await card(client, userId, accountId, true);
    const first = firstDay(month);
    if ((await itemCount(client, userId, accountId, first)) === 0) throw notFound('Fatura não encontrada.');
    const remaining = (await invoiceAmounts(client, userId, accountId, first)).remaining;
    if (remaining <= 0n) throw new ApiError('CONFLICT', 'Esta fatura já está quitada.');
    return pay(client, userId, account, month, remaining, paidAt!);
  });
  return c.json(result, 201);
});

invoices.delete('/invoice-payments/:paymentId', async (c) => {
  const userId = await currentUser(c);
  const paymentId = pathId(c.req.param('paymentId'));
  const result = await tx(async (client) => {
    const payment = await one<{ id: number; account_id: number; invoice_month: string }>(
      client,
      'SELECT id, account_id, invoice_month FROM invoice_payments WHERE id = $1 AND user_id = $2',
      [paymentId, userId],
    );
    if (!payment) throw notFound('Pagamento não encontrado.');
    const account = await card(client, userId, payment.account_id, true);
    await client.query(
      `UPDATE transactions SET status = 'PENDING', payment_date = NULL, settled_by_payment_id = NULL,
         version = version + 1
       WHERE user_id = $1 AND account_id = $2 AND reference_month = $3
         AND settled_by_payment_id IS NOT NULL`,
      [userId, account.id, payment.invoice_month],
    );
    await client.query('DELETE FROM invoice_payments WHERE id = $1', [payment.id]);
    return build(client, userId, account, monthOf(payment.invoice_month));
  });
  return c.json(result);
});

invoices.get('/invoices/projection', async (c) => {
  const userId = await currentUser(c);
  const from = qMonth(c.req.query('from'), true)!;
  const months = qInt(c.req.query('months'), 12);
  const accountId = qLong(c.req.query('accountId'));
  if (months < 1 || months > 24) {
    throw new ApiError('BAD_REQUEST', 'A quantidade de meses deve estar entre 1 e 24.');
  }
  const range = Array.from({ length: months }, (_, i) => plusMonths(from, i));
  const cards =
    accountId !== null
      ? [await card(db, userId, accountId)]
      : (await accountsOfUser(db, userId)).filter(isCard);
  if (cards.length === 0) return c.json({ months: range, cards: [] });
  const ids = cards.map((a) => a.id);
  const firstDayOf = firstDay(from);
  const lastDayOf = firstDay(range[range.length - 1]);
  const totals = new Map<string, [bigint, bigint]>();
  for (const row of await rows<{ account_id: number; reference_month: string; total: string; paid: string }>(
    db,
    `SELECT account_id, reference_month, sum(amount) AS total,
            sum(CASE WHEN status = 'PAID' AND settled_by_payment_id IS NULL THEN amount ELSE 0 END) AS paid
     FROM transactions WHERE user_id = $1 AND account_id = ANY($2::bigint[])
       AND reference_month BETWEEN $3 AND $4 GROUP BY account_id, reference_month`,
    [userId, ids, firstDayOf, lastDayOf],
  )) {
    totals.set(`${row.account_id}|${row.reference_month}`, [cents(row.total), cents(row.paid)]);
  }
  const paid = new Map<string, bigint>();
  for (const row of await rows<{ account_id: number; invoice_month: string; total: string }>(
    db,
    `SELECT account_id, invoice_month, sum(amount) AS total FROM invoice_payments
     WHERE user_id = $1 AND account_id = ANY($2::bigint[]) AND invoice_month BETWEEN $3 AND $4
     GROUP BY account_id, invoice_month`,
    [userId, ids, firstDayOf, lastDayOf],
  )) {
    paid.set(`${row.account_id}|${row.invoice_month}`, cents(row.total));
  }
  return c.json({
    months: range,
    cards: cards.map((account) => {
      let committed = 0n;
      const list = range.map((month) => {
        const key = `${account.id}|${firstDay(month)}`;
        const [total, individually] = totals.get(key) ?? [0n, 0n];
        const remaining = total - individually - (paid.get(key) ?? 0n);
        committed += remaining;
        return { month, total: money(total), remaining: money(remaining) };
      });
      return { accountId: account.id, name: account.name, totalCommitted: money(committed), invoices: list };
    }),
  });
});
