import { Hono } from 'hono';
import { db, rows, type Db } from '../db.js';
import { currentUser, type Env } from '../context.js';
import {
  accountsOfUser,
  holdsBalance,
  invoiceAmounts,
  isCard,
  isStoreCredit,
  settleDueIncome,
  type Account,
} from '../domain.js';
import { daysBetween, firstDay, plusMonths, today } from '../dates.js';
import { ApiError } from '../errors.js';
import { cents, money } from '../money.js';
import { qDate, qInt, qMonth } from '../validate.js';
import { topUpFixed } from './transactions.js';
import { boxBalances } from './savings-boxes.js';

export const dashboard = new Hono<Env>();

function debitCard(balance: Map<number, bigint>, card: Account, amount: bigint, unlinked: bigint): bigint {
  const bank = card.bank_account_id;
  if (bank !== null && balance.has(bank)) {
    balance.set(bank, balance.get(bank)! - amount);
    return unlinked;
  }
  return unlinked + amount;
}

dashboard.get('/balances', async (c) => {
  const userId = await currentUser(c);
  await settleDueIncome(db, userId);
  const now = today();
  const all = await accountsOfUser(db, userId);
  const byId = new Map(all.map((a) => [a.id, a]));
  const balance = new Map<number, bigint>();
  for (const a of all) if (holdsBalance(a)) balance.set(a.id, cents(a.opening_balance));
  let unlinked = 0n;

  const paid = await rows<{ account_id: number; paid_from_account_id: number | null; type: string; total: string }>(
    db,
    `SELECT t.account_id, t.paid_from_account_id, c.type, sum(t.amount) AS total
     FROM transactions t JOIN categories c ON c.id = t.category_id AND c.user_id = t.user_id
     WHERE t.user_id = $1 AND t.status = 'PAID' AND t.settled_by_payment_id IS NULL
       AND t.payment_date <= $2
     GROUP BY t.account_id, t.paid_from_account_id, c.type`,
    [userId, now],
  );
  for (const row of paid) {
    const account = byId.get(row.account_id)!;
    const sum = cents(row.total);
    if (isCard(account)) {
      if (row.type === 'EXPENSE') unlinked = debitCard(balance, account, sum, unlinked);
    } else if (isStoreCredit(account)) {
      const payer = row.paid_from_account_id;
      if (row.type === 'EXPENSE' && payer !== null && balance.has(payer)) {
        balance.set(payer, balance.get(payer)! - sum);
      }
    } else if (holdsBalance(account)) {
      balance.set(account.id, balance.get(account.id)! + (row.type === 'INCOME' ? sum : -sum));
    }
  }
  const moves = await rows<{ to_id: number | null; from_id: number | null; total: string }>(
    db,
    `SELECT to_account_id AS to_id, NULL::bigint AS from_id, sum(amount) AS total FROM account_transfers
       WHERE user_id = $1 AND transfer_date <= $2 GROUP BY to_account_id
     UNION ALL
     SELECT NULL, from_account_id, sum(amount) FROM account_transfers
       WHERE user_id = $1 AND transfer_date <= $2 GROUP BY from_account_id`,
    [userId, now],
  );
  for (const row of moves) {
    const id = (row.to_id ?? row.from_id)!;
    if (!balance.has(id)) continue;
    const sum = cents(row.total);
    balance.set(id, balance.get(id)! + (row.to_id !== null ? sum : -sum));
  }
  const cardPayments = await rows<{ account_id: number; total: string }>(
    db,
    `SELECT account_id, sum(amount) AS total FROM invoice_payments
     WHERE user_id = $1 AND paid_at <= $2 GROUP BY account_id`,
    [userId, now],
  );
  for (const row of cardPayments) {
    unlinked = debitCard(balance, byId.get(row.account_id)!, cents(row.total), unlinked);
  }

  // Caixinhas: o saldo acima é o total da conta; o que está guardado sai do saldo livre.
  const boxTotals = await boxBalances(db, userId, now);
  const saved = new Map<number, bigint>();
  for (const box of await rows<{ id: number; account_id: number }>(
    db,
    'SELECT id, account_id FROM savings_boxes WHERE user_id = $1',
    [userId],
  )) {
    saved.set(box.account_id, (saved.get(box.account_id) ?? 0n) + (boxTotals.get(box.id) ?? 0n));
  }

  const list = all.filter(holdsBalance).map((a) => {
    const total = balance.get(a.id)!;
    const inBoxes = saved.get(a.id) ?? 0n;
    return {
      accountId: a.id,
      name: a.name,
      type: a.type,
      active: a.active,
      includeInBalance: a.include_in_balance,
      /** Saldo livre na conta (fora das caixinhas). */
      balance: money(total - inBoxes),
      /** Guardado nas caixinhas desta conta. */
      savedBalance: money(inBoxes),
      /** Livre + caixinhas. */
      totalBalance: money(total),
      openingBalance: money(a.opening_balance),
    };
  });
  const counted = list.filter((a) => a.active && a.includeInBalance);
  const total = counted.reduce((sum, a) => sum + cents(a.totalBalance), 0n);
  const savedTotal = counted.reduce((sum, a) => sum + cents(a.savedBalance), 0n);
  return c.json({
    asOf: now,
    total: money(total),
    savedTotal: money(savedTotal),
    accounts: list,
    unlinkedCardPayments: money(unlinked),
  });
});

async function latestDue(client: Db, userId: number, accountId: number, month: string) {
  const row = await rows<{ d: string | null }>(
    client,
    `SELECT max(due_date) AS d FROM transactions WHERE user_id = $1 AND account_id = $2 AND reference_month = $3`,
    [userId, accountId, month],
  );
  return row[0]?.d ?? null;
}

function byAmountThenName<T extends { amount: string; name: string }>(a: T, b: T): number {
  const diff = cents(b.amount) - cents(a.amount);
  if (diff !== 0n) return diff > 0n ? 1 : -1;
  return a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
}

dashboard.get('/dashboard', async (c) => {
  const userId = await currentUser(c);
  const month = qMonth(c.req.query('month'), true)!;
  await topUpFixed(userId);
  await settleDueIncome(db, userId);
  const first = firstDay(month);
  const now = today();
  const accounts = new Map((await accountsOfUser(db, userId)).map((a) => [a.id, a]));
  const categories = new Map(
    (
      await rows<{ id: number; name: string; color_hex: string }>(
        db,
        'SELECT id, name, color_hex FROM categories WHERE user_id = $1',
        [userId],
      )
    ).map((cat) => [cat.id, cat]),
  );
  let totalMonth = 0n;
  let totalPaid = 0n;
  let toDue = 0n;
  let overdue = 0n;
  const byCategory = new Map<number, bigint>();
  const byCard = new Map<number, bigint>();
  const byStoreCredit = new Map<number, bigint>();
  const add = (map: Map<number, bigint>, key: number, value: bigint) =>
    map.set(key, (map.get(key) ?? 0n) + value);

  const expenses = await rows<{
    account_id: number;
    category_id: number;
    status: string;
    due_date: string;
    total: string;
    settled: boolean;
  }>(
    db,
    `SELECT t.account_id, t.category_id, t.status, t.due_date, sum(t.amount) AS total,
            (t.settled_by_payment_id IS NOT NULL) AS settled
     FROM transactions t JOIN categories c ON c.id = t.category_id AND c.user_id = t.user_id
     WHERE c.type = 'EXPENSE' AND t.user_id = $1 AND t.reference_month = $2
     GROUP BY t.account_id, t.category_id, t.status, t.due_date, (t.settled_by_payment_id IS NOT NULL)`,
    [userId, first],
  );
  for (const row of expenses) {
    const account = accounts.get(row.account_id)!;
    const sum = cents(row.total);
    totalMonth += sum;
    add(byCategory, row.category_id, sum);
    if (isCard(account)) add(byCard, row.account_id, sum);
    else if (isStoreCredit(account)) add(byStoreCredit, row.account_id, sum);
    if (row.status === 'PAID' && !row.settled) {
      totalPaid += sum;
    } else if (row.status === 'PENDING' && !isCard(account)) {
      if (row.due_date < now) overdue += sum;
      else toDue += sum;
    }
  }
  for (const cardId of byCard.keys()) {
    const remaining = (await invoiceAmounts(db, userId, cardId, first)).remaining;
    const due = await latestDue(db, userId, cardId, first);
    if (remaining > 0n && due !== null) {
      if (due < now) overdue += remaining;
      else toDue += remaining;
    }
  }
  const cardIds = [...accounts.values()].filter(isCard).map((a) => a.id);
  if (cardIds.length > 0) {
    const payments = await rows<{ total: string }>(
      db,
      `SELECT COALESCE(sum(amount), 0) AS total FROM invoice_payments
       WHERE user_id = $1 AND account_id = ANY($2::bigint[]) AND invoice_month = $3`,
      [userId, cardIds, first],
    );
    totalPaid += cents(payments[0].total);
  }
  const income = await rows<{ total: string; received: string }>(
    db,
    `SELECT COALESCE(sum(t.amount), 0) AS total,
            COALESCE(sum(CASE WHEN t.status = 'PAID' AND t.payment_date <= $3 THEN t.amount ELSE 0 END), 0) AS received
     FROM transactions t
     JOIN categories c ON c.id = t.category_id AND c.user_id = t.user_id
     JOIN accounts a ON a.id = t.account_id AND a.user_id = t.user_id
     WHERE a.type IN ('CHECKING', 'CASH') AND c.type = 'INCOME' AND t.user_id = $1
       AND t.reference_month = $2`,
    [userId, first, now],
  );
  const named = (map: Map<number, bigint>) =>
    [...map.entries()].map(([id, value]) => ({
      accountId: id,
      name: accounts.get(id)!.name,
      amount: money(value),
    }));
  return c.json({
    month,
    totalMonth: money(totalMonth),
    totalToDue: money(toDue),
    totalPaid: money(totalPaid),
    overdueTotal: money(overdue),
    totalIncome: money(income[0].total),
    totalReceived: money(income[0].received),
    byCategory: [...byCategory.entries()]
      .map(([id, value]) => {
        const cat = categories.get(id)!;
        return { categoryId: id, name: cat.name, colorHex: cat.color_hex, amount: money(value) };
      })
      .sort(byAmountThenName),
    byCard: named(byCard).sort(byAmountThenName),
    byStoreCredit: named(byStoreCredit).sort(byAmountThenName),
  });
});

dashboard.get('/cashflow', async (c) => {
  const userId = await currentUser(c);
  const from = qMonth(c.req.query('from'), true)!;
  const months = qInt(c.req.query('months'), 12);
  if (months < 1 || months > 24) {
    throw new ApiError('BAD_REQUEST', 'A quantidade de meses deve estar entre 1 e 24.');
  }
  await topUpFixed(userId);
  const sums = new Map<string, bigint>();
  for (const row of await rows<{ reference_month: string; type: string; total: string }>(
    db,
    `SELECT t.reference_month, c.type, sum(t.amount) AS total
     FROM transactions t JOIN categories c ON c.id = t.category_id AND c.user_id = t.user_id
     WHERE t.user_id = $1 AND t.reference_month BETWEEN $2 AND $3
     GROUP BY t.reference_month, c.type`,
    [userId, firstDay(from), firstDay(plusMonths(from, months - 1))],
  )) {
    sums.set(`${row.reference_month}|${row.type}`, cents(row.total));
  }
  return c.json(
    Array.from({ length: months }, (_, i) => {
      const month = plusMonths(from, i);
      const income = sums.get(`${firstDay(month)}|INCOME`) ?? 0n;
      const expense = sums.get(`${firstDay(month)}|EXPENSE`) ?? 0n;
      return {
        month,
        expectedIncome: money(income),
        expectedExpense: money(expense),
        residual: money(income - expense),
      };
    }),
  );
});

dashboard.get('/due-summary', async (c) => {
  const userId = await currentUser(c);
  const from = qDate(c.req.query('from'), true)!;
  const to = qDate(c.req.query('to'), true)!;
  if (to < from || daysBetween(from, to) > 62) {
    throw new ApiError('BAD_REQUEST', 'Informe um período válido de até 62 dias (from <= to).');
  }
  const now = today();
  const days = new Map<string, [number, number]>();
  const bump = (date: string, index: 0 | 1, n: number) => {
    const entry = days.get(date) ?? [0, 0];
    entry[index] += n;
    days.set(date, entry);
  };
  let overdueItems = 0;
  let overdueInvoices = 0;
  const lastNeeded = to > now ? to : now;
  for (const row of await rows<{ due_date: string; n: number }>(
    db,
    `SELECT t.due_date, count(*) AS n
     FROM transactions t
     JOIN categories c ON c.id = t.category_id AND c.user_id = t.user_id
     JOIN accounts a ON a.id = t.account_id AND a.user_id = t.user_id
     WHERE t.user_id = $1 AND c.type = 'EXPENSE' AND t.status = 'PENDING'
       AND a.type <> 'CREDIT_CARD' AND t.due_date <= $2
     GROUP BY t.due_date`,
    [userId, lastNeeded],
  )) {
    if (row.due_date < now) overdueItems += row.n;
    if (row.due_date >= from && row.due_date <= to) bump(row.due_date, 0, row.n);
  }
  for (const row of await rows<{ account_id: number; reference_month: string }>(
    db,
    `SELECT DISTINCT t.account_id, t.reference_month
     FROM transactions t
     JOIN categories c ON c.id = t.category_id AND c.user_id = t.user_id
     JOIN accounts a ON a.id = t.account_id AND a.user_id = t.user_id
     WHERE t.user_id = $1 AND c.type = 'EXPENSE' AND t.status = 'PENDING'
       AND a.type = 'CREDIT_CARD' AND t.reference_month <= $2`,
    [userId, firstDay(to)],
  )) {
    const due = await latestDue(db, userId, row.account_id, row.reference_month);
    if (due === null) continue;
    if ((await invoiceAmounts(db, userId, row.account_id, row.reference_month)).remaining <= 0n) continue;
    if (due < now) overdueInvoices++;
    if (due >= from && due <= to) bump(due, 1, 1);
  }
  return c.json({
    days: [...days.entries()]
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([date, [items, invoices]]) => ({ date, items, invoices })),
    overdue: { items: overdueItems, invoices: overdueInvoices },
  });
});
