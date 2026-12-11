import { Hono } from 'hono';
import { db, one, pgCode, rows, tx, type Db } from '../db.js';
import { currentUser, type Env } from '../context.js';
import {
  CATEGORY_TYPES,
  RECURRENCE_TYPES,
  TRANSACTION_STATUSES,
  assertNotOverpaid,
  findAccount,
  findCategory,
  holdsBalance,
  incomeCategoryIds,
  isCard,
  isStoreCredit,
  lockIfCard,
  settleDueIncome,
  txResponse,
  type Account,
  type Group,
  type RecurrenceType,
  type Tx,
} from '../domain.js';
import {
  atDay,
  dayOf,
  firstDay,
  fixedOccurrenceDueDate,
  invoiceDueDate,
  monthOf,
  plusMonths,
  today,
} from '../dates.js';
import { ApiError, badParam, notFound, staleVersion, validation } from '../errors.js';
import { cents, money } from '../money.js';
import {
  pathId,
  positiveMoney,
  qDate,
  qEnum,
  qInt,
  qLong,
  qMonth,
  readBody,
} from '../validate.js';

const FIXED_WINDOW_MONTHS = 12;
const fieldsInvalid = () => validation('Há campos inválidos.');
const txNotFound = () => notFound('Lançamento não encontrado.');

// ---- calendário de ocorrências -----------------------------------------------------------

export function fixedDueDate(account: Account, group: Group, index: number): string {
  if (isCard(account)) {
    const month = plusMonths(monthOf(group.purchase_date), index);
    return fixedOccurrenceDueDate(group.purchase_date, month, account.closing_day!, account.due_day!);
  }
  const month = plusMonths(monthOf(group.first_due_date), index);
  return atDay(month, dayOf(group.first_due_date));
}

function splitCents(total: bigint, count: number): bigint[] {
  const n = BigInt(count);
  const base = total / n;
  const parts = Array.from({ length: count }, () => base);
  parts[0] = total - base * (n - 1n);
  return parts;
}

function installmentSchedule(
  card: Account | null,
  purchaseDate: string,
  firstDueDateInput: string | null,
  total: string,
  count: number,
): { number: number; amount: string; dueDate: string }[] {
  const firstDue = card
    ? invoiceDueDate(purchaseDate, card.closing_day!, card.due_day!)
    : firstDueDateInput!;
  const anchorDay = card ? card.due_day! : dayOf(firstDueDateInput!);
  const parts = splitCents(cents(total), count);
  return parts.map((amount, index) => ({
    number: index + 1,
    amount: money(amount),
    dueDate: index === 0 ? firstDue : atDay(plusMonths(monthOf(firstDue), index), anchorDay),
  }));
}

async function insertTx(
  client: Db,
  group: Group,
  installment: number,
  amount: string,
  dueDate: string,
): Promise<Tx> {
  return (await one<Tx>(
    client,
    `INSERT INTO transactions (group_id, user_id, account_id, category_id, installment_number,
       reference_month, amount, due_date, status, version)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'PENDING', 0) RETURNING *`,
    [group.id, group.user_id, group.account_id, group.category_id, installment, firstDay(dueDate), amount, dueDate],
  ))!;
}

async function generateFixed(client: Db, group: Group, account: Account, fromIndex: number): Promise<number> {
  const horizon = plusMonths(monthOf(today()), FIXED_WINDOW_MONTHS - 1);
  const end = group.end_month === null ? null : monthOf(group.end_month);
  let created = 0;
  for (let index = fromIndex; index < 1200; index++) {
    const due = fixedDueDate(account, group, index);
    const month = monthOf(due);
    if (index > 0 && month > horizon) break;
    if (end !== null && month > end) break;
    await insertTx(client, group, index + 1, group.total_amount, due);
    created++;
  }
  return created;
}

/** Mantém 12 meses de ocorrências fixas geradas (antes era uma tarefa diária no Java). */
const toppedUp = new Map<number, string>();
export async function topUpFixed(userId: number): Promise<void> {
  const day = today();
  if (toppedUp.get(userId) === day) return;
  await tx(async (client) => {
    const groups = await rows<Group & { _acc: number }>(
      client,
      `SELECT g.* FROM transaction_groups g JOIN accounts a ON a.id = g.account_id AND a.user_id = g.user_id
       WHERE g.user_id = $1 AND a.active AND g.recurrence_type = 'FIXED' FOR UPDATE OF g`,
      [userId],
    );
    for (const group of groups) {
      const account = await findAccount(client, userId, group.account_id);
      const max = await one<{ n: number }>(
        client,
        'SELECT COALESCE(max(installment_number), 0) AS n FROM transactions WHERE group_id = $1',
        [group.id],
      );
      await generateFixed(client, group, account!, max!.n);
    }
  });
  toppedUp.set(userId, day);
}

// ---- grupos (lançamentos) ------------------------------------------------------------------

async function loadGroup(client: Db, userId: number, id: number, forUpdate = false): Promise<Group> {
  const group = await one<Group>(
    client,
    `SELECT * FROM transaction_groups WHERE id = $1 AND user_id = $2${forUpdate ? ' FOR UPDATE' : ''}`,
    [id, userId],
  );
  if (!group) throw txNotFound();
  return group;
}

async function groupDetail(client: Db, userId: number, groupId: number) {
  const group = await loadGroup(client, userId, groupId);
  const list = await rows<Tx>(
    client,
    'SELECT * FROM transactions WHERE group_id = $1 AND user_id = $2 ORDER BY installment_number',
    [groupId, userId],
  );
  const incomeIds = await incomeCategoryIds(client, userId);
  return {
    id: group.id,
    description: group.description,
    recurrenceType: group.recurrence_type,
    totalInstallments: group.total_installments,
    totalAmount: money(group.total_amount),
    accountId: group.account_id,
    categoryId: group.category_id,
    purchaseDate: group.purchase_date,
    endMonth: group.end_month === null ? null : monthOf(group.end_month),
    version: group.version,
    transactions: list.map((t) => txResponse(t, group, incomeIds)),
  };
}

function requireFixed(group: Group, message: string): void {
  if (group.recurrence_type !== 'FIXED') throw validation(message);
}

export const groups = new Hono<Env>();

type GroupInput = {
  description: string;
  recurrenceType: RecurrenceType;
  totalAmount: string;
  totalInstallments: number | null;
  accountId: number;
  categoryId: number;
  purchaseDate: string;
  firstDueDate: string | null;
  payNow: boolean;
};

/** Lê e valida o corpo de cadastro (e de relançamento) de um lançamento; quem chama faz o `r.check()`. */
function readGroupInput(r: Awaited<ReturnType<typeof readBody>>): GroupInput {
  const description = r.str('description');
  const recurrenceType = r.enumOf('recurrenceType', RECURRENCE_TYPES);
  const totalAmount = r.money('totalAmount');
  const totalInstallments = r.long('totalInstallments');
  const accountId = r.long('accountId');
  const categoryId = r.long('categoryId');
  const purchaseDate = r.date('purchaseDate');
  const firstDueDate = r.date('firstDueDate');
  const payNow = r.bool('payNow') === true;
  r.notBlank('description', description, 'Informe a descrição.');
  r.maxLen('description', description, 120, 'Descrição muito longa.');
  r.require('recurrenceType', recurrenceType, 'Informe o tipo de lançamento.');
  r.require('totalAmount', totalAmount, 'Informe o valor.');
  positiveMoney(r, 'totalAmount', totalAmount);
  if (totalInstallments !== null && totalInstallments < 1) r.fail('totalInstallments', 'Quantidade de parcelas inválida.');
  if (totalInstallments !== null && totalInstallments > 120) r.fail('totalInstallments', 'No máximo 120 parcelas.');
  r.require('accountId', accountId, 'Informe a conta.');
  r.require('categoryId', categoryId, 'Informe a categoria.');
  r.require('purchaseDate', purchaseDate, 'Informe a data da compra.');
  return {
    description: description!,
    recurrenceType: recurrenceType!,
    totalAmount: totalAmount!,
    totalInstallments,
    accountId: accountId!,
    categoryId: categoryId!,
    purchaseDate: purchaseDate!,
    firstDueDate,
    payNow,
  };
}

/** Grava o lançamento e as ocorrências; devolve o grupo, a conta e as ocorrências criadas. */
async function insertGroup(
  client: Db,
  userId: number,
  input: GroupInput,
): Promise<{ group: Group; created: Tx[]; account: Account }> {
  const { description, recurrenceType, totalAmount, totalInstallments, accountId, categoryId, purchaseDate, firstDueDate, payNow } =
    input;
  {
    const account = await findAccount(client, userId, accountId!);
    if (!account) throw notFound('Conta não encontrada.');
    if (!account.active) {
      throw new ApiError('ACCOUNT_INACTIVE', 'A conta está inativa. Reative-a para registrar lançamentos.');
    }
    const category = await findCategory(client, userId, categoryId!);
    if (!category) throw notFound('Categoria não encontrada.');
    if (category.type === 'INCOME' && !holdsBalance(account)) {
      throw fieldsInvalid().field(
        'accountId',
        isCard(account)
          ? 'Receitas só podem entrar em conta bancária ou dinheiro, não em cartão de crédito.'
          : 'Receitas só podem entrar em conta bancária ou dinheiro, não em crediário.',
      );
    }
    const installments = totalInstallments ?? 1;
    if (recurrenceType !== 'INSTALLMENT' && installments !== 1) {
      throw fieldsInvalid().field('totalInstallments', 'Somente lançamentos parcelados têm mais de uma parcela.');
    }
    if (payNow) {
      let message: string | null = null;
      if (isCard(account)) message = 'Compras no cartão são pagas pela fatura.';
      else if (!holdsBalance(account)) message = 'Lançamentos de crediário devem ser baixados escolhendo a conta pagadora.';
      else if (category.type !== 'EXPENSE') message = 'Somente despesas podem ser pagas na criação.';
      else if (firstDueDate === null || firstDueDate > today()) {
        message = 'Só é possível pagar na criação lançamentos com vencimento até hoje.';
      }
      if (message) throw fieldsInvalid().field('payNow', message);
    }

    const firstDue = (): string => {
      if (isCard(account)) return invoiceDueDate(purchaseDate!, account.closing_day!, account.due_day!);
      if (firstDueDate === null) throw fieldsInvalid().field('firstDueDate', 'Informe o vencimento.');
      return firstDueDate;
    };
    const saveGroup = async (type: RecurrenceType, count: number, due: string) =>
      (await one<Group>(
        client,
        `INSERT INTO transaction_groups (user_id, description, recurrence_type, total_installments,
           total_amount, account_id, category_id, purchase_date, first_due_date, version, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 0, now()) RETURNING *`,
        [userId, description!.trim(), type, count, totalAmount, accountId, categoryId, purchaseDate, due],
      ))!;

    let created: Tx[];
    let group: Group;
    const variable = async (type: RecurrenceType) => {
      const due = firstDue();
      group = await saveGroup(type, 1, due);
      created = [await insertTx(client, group, 1, totalAmount!, due)];
    };
    if (recurrenceType === 'VARIABLE') {
      await variable('VARIABLE');
    } else if (recurrenceType === 'FIXED') {
      const due = firstDue();
      group = await saveGroup('FIXED', 1, due);
      await generateFixed(client, group, account, 0);
      created = await rows<Tx>(
        client,
        'SELECT * FROM transactions WHERE group_id = $1 ORDER BY installment_number',
        [group.id],
      );
    } else {
      if (totalInstallments === null) {
        throw fieldsInvalid().field('totalInstallments', 'Informe a quantidade de parcelas.');
      }
      if (installments === 1) {
        await variable('VARIABLE');
      } else {
        if (cents(totalAmount!) < BigInt(installments)) {
          throw fieldsInvalid().field(
            'totalAmount',
            `O valor deve ter pelo menos R$ 0,01 por parcela (${installments} parcelas).`,
          );
        }
        if (!isCard(account) && firstDueDate === null) {
          throw fieldsInvalid().field('firstDueDate', 'Informe o vencimento da primeira parcela.');
        }
        const schedule = installmentSchedule(
          isCard(account) ? account : null,
          purchaseDate!,
          firstDueDate,
          totalAmount!,
          installments,
        );
        group = await saveGroup('INSTALLMENT', installments, schedule[0].dueDate);
        created = [];
        for (const item of schedule) {
          created.push(await insertTx(client, group, item.number, item.amount, item.dueDate));
        }
      }
    }
    if (payNow) {
      const first = created![0];
      await client.query(
        `UPDATE transactions SET status = 'PAID', payment_date = due_date, version = version + 1
         WHERE id = $1`,
        [first.id],
      );
    }
    return { group: group!, created: created!, account };
  }
}

groups.post('/', async (c) => {
  const userId = await currentUser(c);
  const r = await readBody(c.req.raw);
  const input = readGroupInput(r);
  r.check();
  const groupId = await tx(async (client) => {
    const { group } = await insertGroup(client, userId, input);
    await settleDueIncome(client, userId);
    return group.id;
  });
  return c.json(await groupDetail(db, userId, groupId), 201);
});

groups.get('/:id', async (c) => {
  const userId = await currentUser(c);
  const id = pathId(c.req.param('id'));
  await settleDueIncome(db, userId);
  return c.json(await groupDetail(db, userId, id));
});

groups.put('/:id', async (c) => {
  const userId = await currentUser(c);
  const id = pathId(c.req.param('id'));
  const r = await readBody(c.req.raw);
  const description = r.str('description');
  const categoryId = r.long('categoryId');
  const version = r.long('version');
  r.notBlank('description', description, 'Informe a descrição.');
  r.maxLen('description', description, 120, 'Descrição muito longa.');
  r.require('categoryId', categoryId, 'Informe a categoria.');
  r.require('version', version, 'Informe a versão.');
  r.check();
  const result = await tx(async (client) => {
    await settleDueIncome(client, userId);
    const group = await loadGroup(client, userId, id, true);
    if (group.version !== version) {
      throw staleVersion('O lançamento foi alterado em outro lugar. Recarregue e tente de novo.');
    }
    const current = await findCategory(client, userId, group.category_id);
    const target = await findCategory(client, userId, categoryId!);
    if (!target) throw notFound('Categoria não encontrada.');
    if (target.type !== current!.type) {
      throw fieldsInvalid().field('categoryId', 'A categoria deve ser do mesmo tipo (receita ou despesa).');
    }
    await client.query(
      `UPDATE transaction_groups SET description = $3, category_id = $4, version = version + 1
       WHERE id = $1 AND user_id = $2`,
      [id, userId, description!.trim(), target.id],
    );
    await client.query(
      `UPDATE transactions SET category_id = $3 WHERE group_id = $1 AND user_id = $2 AND status = 'PENDING'`,
      [id, userId, target.id],
    );
    await settleDueIncome(client, userId);
    return groupDetail(client, userId, id);
  });
  return c.json(result);
});

/**
 * Edição completa ("relançar"): troca natureza, conta, categoria, valor, datas e tipo de uma vez.
 * O lançamento antigo é refeito com os dados novos; o que já estava pago continua pago
 * (mesma parcela/mês), e o "Já paguei" (`payNow`), quando enviado, decide a 1ª ocorrência.
 */
groups.post('/:id/replace', async (c) => {
  const userId = await currentUser(c);
  const id = pathId(c.req.param('id'));
  const r = await readBody(c.req.raw);
  const input = readGroupInput(r);
  const payNowSent = r.bool('payNow');
  const version = r.long('version');
  r.require('version', version, 'Informe a versão.');
  r.check();
  const newId = await tx(async (client) => {
    await settleDueIncome(client, userId);
    const group = await loadGroup(client, userId, id, true);
    if (group.version !== version) {
      throw staleVersion('O lançamento foi alterado em outro lugar. Recarregue e tente de novo.');
    }
    const oldCard = await lockIfCard(client, userId, group.account_id);
    const old = await rows<Tx>(
      client,
      'SELECT * FROM transactions WHERE group_id = $1 AND user_id = $2 ORDER BY installment_number',
      [id, userId],
    );
    await client.query('DELETE FROM transactions WHERE group_id = $1 AND user_id = $2', [id, userId]);
    await client.query('DELETE FROM transaction_groups WHERE id = $1 AND user_id = $2', [id, userId]);

    const { group: created, created: list, account } = await insertGroup(client, userId, input);
    const paidBefore = new Map(old.filter((t) => t.status === 'PAID').map((t) => [t.installment_number, t]));
    for (const t of list) {
      const was = paidBefore.get(t.installment_number);
      // A 1ª ocorrência segue o "Já paguei" quando ele vem no pedido.
      if (t.installment_number === 1 && payNowSent !== null) {
        if (payNowSent && was) {
          await client.query('UPDATE transactions SET payment_date = $2 WHERE id = $1 AND status = $3', [
            t.id,
            was.payment_date,
            'PAID',
          ]);
        }
        continue;
      }
      if (!was) continue;
      if (t.account_id === was.account_id) {
        // Mesma conta: fatura só continua quitada se a parcela ficou no mesmo mês da fatura.
        const settled = was.settled_by_payment_id !== null && t.reference_month === was.reference_month ? was.settled_by_payment_id : null;
        if (was.settled_by_payment_id !== null && settled === null) continue;
        await client.query(
          `UPDATE transactions SET status = 'PAID', payment_date = $2, settled_by_payment_id = $3,
             paid_from_account_id = $4, version = version + 1 WHERE id = $1`,
          [t.id, was.payment_date, settled, was.paid_from_account_id],
        );
      } else if (holdsBalance(account)) {
        await client.query(
          `UPDATE transactions SET status = 'PAID', payment_date = $2, version = version + 1 WHERE id = $1`,
          [t.id, was.payment_date],
        );
      } else if (isStoreCredit(account) && was.paid_from_account_id !== null) {
        await client.query(
          `UPDATE transactions SET status = 'PAID', payment_date = $2, paid_from_account_id = $3,
             version = version + 1 WHERE id = $1`,
          [t.id, was.payment_date, was.paid_from_account_id],
        );
      }
    }
    if (oldCard) {
      await assertNotOverpaid(client, userId, group.account_id, [...new Set(old.map((t) => t.reference_month))]);
    }
    await settleDueIncome(client, userId);
    return created.id;
  });
  return c.json(await groupDetail(db, userId, newId));
});

groups.post('/:id/amount-changes', async (c) => {
  const userId = await currentUser(c);
  const id = pathId(c.req.param('id'));
  const r = await readBody(c.req.raw);
  const fromMonth = r.month('fromMonth');
  const amount = r.money('amount');
  r.require('fromMonth', fromMonth, 'Informe o mês.');
  r.require('amount', amount, 'Informe o valor.');
  positiveMoney(r, 'amount', amount);
  r.check();
  const result = await tx(async (client) => {
    await settleDueIncome(client, userId);
    const group = await loadGroup(client, userId, id, true);
    requireFixed(group, 'Somente lançamentos fixos têm valor mensal alterável.');
    const card = await lockIfCard(client, userId, group.account_id);
    const all = await rows<Tx>(
      client,
      'SELECT * FROM transactions WHERE group_id = $1 AND user_id = $2 ORDER BY installment_number',
      [id, userId],
    );
    const last = monthOf(all[all.length - 1].reference_month);
    if (fromMonth! > last) {
      throw fieldsInvalid().field(
        'fromMonth',
        `O mês deve estar dentro das ocorrências já geradas (até ${last}).`,
      );
    }
    const from = firstDay(fromMonth!);
    const changed = all.filter((t) => t.status !== 'PAID' && t.reference_month >= from);
    for (const t of changed) {
      await client.query('UPDATE transactions SET amount = $2, version = version + 1 WHERE id = $1', [
        t.id,
        amount,
      ]);
    }
    await client.query(
      'UPDATE transaction_groups SET total_amount = $2, version = version + 1 WHERE id = $1',
      [id, amount],
    );
    if (card) await assertNotOverpaid(client, userId, group.account_id, changed.map((t) => t.reference_month));
    return groupDetail(client, userId, id);
  });
  return c.json(result);
});

groups.post('/:id/end', async (c) => {
  const userId = await currentUser(c);
  const id = pathId(c.req.param('id'));
  const r = await readBody(c.req.raw);
  const endMonth = r.month('endMonth');
  r.require('endMonth', endMonth, 'Informe o mês.');
  r.check();
  const result = await tx(async (client) => {
    await settleDueIncome(client, userId);
    const group = await loadGroup(client, userId, id, true);
    requireFixed(group, 'Somente lançamentos fixos podem ser encerrados.');
    const card = await lockIfCard(client, userId, group.account_id);
    const end = firstDay(endMonth!);
    const removed = await rows<{ reference_month: string }>(
      client,
      `SELECT DISTINCT reference_month FROM transactions
       WHERE group_id = $1 AND user_id = $2 AND status <> 'PAID' AND reference_month > $3`,
      [id, userId, end],
    );
    await client.query(
      'UPDATE transaction_groups SET end_month = $2, version = version + 1 WHERE id = $1',
      [id, end],
    );
    await client.query(
      `DELETE FROM transactions WHERE group_id = $1 AND user_id = $2 AND status = 'PENDING'
       AND reference_month > $3`,
      [id, userId, end],
    );
    if (card) await assertNotOverpaid(client, userId, group.account_id, removed.map((t) => t.reference_month));
    return groupDetail(client, userId, id);
  });
  return c.json(result);
});

groups.get('/:id/impact', async (c) => {
  const userId = await currentUser(c);
  const id = pathId(c.req.param('id'));
  await settleDueIncome(db, userId);
  await loadGroup(db, userId, id);
  const row = await one<{ paid_count: number; pending_count: number; paid: string; pending: string }>(
    db,
    `SELECT count(*) FILTER (WHERE status = 'PAID') AS paid_count,
            count(*) FILTER (WHERE status = 'PENDING') AS pending_count,
            COALESCE(sum(amount) FILTER (WHERE status = 'PAID'), 0) AS paid,
            COALESCE(sum(amount) FILTER (WHERE status = 'PENDING'), 0) AS pending
     FROM transactions WHERE group_id = $1 AND user_id = $2`,
    [id, userId],
  );
  return c.json({
    paidCount: row!.paid_count,
    pendingCount: row!.pending_count,
    paidAmount: money(row!.paid),
    pendingAmount: money(row!.pending),
  });
});

groups.delete('/:id', async (c) => {
  const userId = await currentUser(c);
  const id = pathId(c.req.param('id'));
  const confirmRaw = c.req.query('confirm');
  if (confirmRaw !== 'true' && confirmRaw !== 'false') throw badParam();
  await tx(async (client) => {
    await settleDueIncome(client, userId);
    const group = await loadGroup(client, userId, id, true);
    if (confirmRaw !== 'true') {
      throw validation('Confirme a exclusão.').field('confirm', 'A exclusão precisa ser confirmada.');
    }
    const card = await lockIfCard(client, userId, group.account_id);
    const category = await findCategory(client, userId, group.category_id);
    if (!card && group.recurrence_type === 'VARIABLE' && category?.type === 'INCOME') {
      await client.query('DELETE FROM transactions WHERE group_id = $1 AND user_id = $2', [id, userId]);
      await client.query('DELETE FROM transaction_groups WHERE id = $1', [id]);
      return;
    }
    const removed = await rows<{ reference_month: string }>(
      client,
      `SELECT DISTINCT reference_month FROM transactions
       WHERE group_id = $1 AND user_id = $2 AND status <> 'PAID'`,
      [id, userId],
    );
    await client.query(
      `DELETE FROM transactions WHERE group_id = $1 AND user_id = $2 AND status = 'PENDING'`,
      [id, userId],
    );
    if (card) await assertNotOverpaid(client, userId, group.account_id, removed.map((t) => t.reference_month));
    const lastPaid = await one<{ m: string | null }>(
      client,
      `SELECT max(reference_month) AS m FROM transactions
       WHERE group_id = $1 AND user_id = $2 AND status = 'PAID'`,
      [id, userId],
    );
    if (lastPaid?.m == null) {
      await client.query('DELETE FROM transaction_groups WHERE id = $1', [id]);
    } else if (group.recurrence_type === 'FIXED') {
      await client.query(
        'UPDATE transaction_groups SET end_month = $2, version = version + 1 WHERE id = $1',
        [id, lastPaid.m],
      );
    }
  });
  return c.body(null, 204);
});

// ---- ocorrências (transações) --------------------------------------------------------------

async function loadTx(client: Db, userId: number, id: number, forUpdate = false): Promise<Tx> {
  const t = await one<Tx>(
    client,
    `SELECT * FROM transactions WHERE id = $1 AND user_id = $2${forUpdate ? ' FOR UPDATE' : ''}`,
    [id, userId],
  );
  if (!t) throw txNotFound();
  return t;
}

async function respondTx(client: Db, userId: number, id: number) {
  const t = await loadTx(client, userId, id);
  const group = await loadGroup(client, userId, t.group_id);
  return txResponse(t, group, await incomeCategoryIds(client, userId));
}

async function isIncome(client: Db, t: Tx): Promise<boolean> {
  return (await findCategory(client, t.user_id, t.category_id))?.type === 'INCOME';
}

export const transactions = new Hono<Env>();

transactions.get('/', async (c) => {
  const userId = await currentUser(c);
  const q = (name: string) => c.req.query(name);
  const month = qMonth(q('month'));
  const accountId = qLong(q('accountId'));
  const categoryId = qLong(q('categoryId'));
  const kind = qEnum(q('kind'), CATEGORY_TYPES);
  const recurrenceType = qEnum(q('recurrenceType'), RECURRENCE_TYPES);
  const status = qEnum(q('status'), TRANSACTION_STATUSES);
  // Pendentes por vencimento: OVERDUE (vencidos antes de hoje) ou UPCOMING (vencem hoje ou depois).
  const due = qEnum(q('due'), ['OVERDUE', 'UPCOMING'] as const);
  const dateFrom = qDate(q('dateFrom'));
  const dateTo = qDate(q('dateTo'));
  const search = q('q') ?? null;
  const page = qInt(q('page'), 0);
  const size = qInt(q('size'), 50);
  if (page < 0 || size < 1 || size > 200) throw new ApiError('BAD_REQUEST', 'Paginação inválida.');
  if (dateFrom && dateTo && dateFrom > dateTo) {
    throw new ApiError('BAD_REQUEST', 'A data inicial não pode ser após a final.');
  }
  if (search !== null && search.trim().length > 120) throw new ApiError('BAD_REQUEST', 'Busca muito longa.');

  await topUpFixed(userId);
  await settleDueIncome(db, userId);
  const params: unknown[] = [userId];
  const where: string[] = ['g.id = t.group_id', 'g.user_id = t.user_id', 't.user_id = $1'];
  const add = (sql: string, value: unknown) => {
    params.push(value);
    where.push(sql.replace('?', '$' + params.length));
  };
  if (month) add('t.reference_month = ?', firstDay(month));
  if (accountId !== null) add('t.account_id = ?', accountId);
  if (categoryId !== null) add('t.category_id = ?', categoryId);
  if (kind) add('t.category_id IN (SELECT c.id FROM categories c WHERE c.user_id = $1 AND c.type = ?)', kind);
  if (recurrenceType) add('g.recurrence_type = ?', recurrenceType);
  if (status) add('t.status = ?', status);
  if (due === 'OVERDUE') {
    where.push("t.status = 'PENDING'");
    add('t.due_date < ?', today());
  } else if (due === 'UPCOMING') {
    where.push("t.status = 'PENDING'");
    add('t.due_date >= ?', today());
  }
  if (dateFrom) add('t.due_date >= ?', dateFrom);
  if (dateTo) add('t.due_date <= ?', dateTo);
  const term = search?.trim();
  if (term) {
    const escaped = term.toLowerCase().replace(/\\/g, '\\\\').replace(/%/g, '\\%').replace(/_/g, '\\_');
    add("lower(g.description) LIKE ? ESCAPE '\\'", `%${escaped}%`);
  }
  const from = ` FROM transactions t, transaction_groups g WHERE ${where.join(' AND ')}`;
  const total = await one<{ n: number }>(db, `SELECT count(*) AS n${from}`, params);
  const list = await rows<Tx & { g_description: string; g_recurrence_type: RecurrenceType; g_total_installments: number }>(
    db,
    `SELECT t.*, g.description AS g_description, g.recurrence_type AS g_recurrence_type,
            g.total_installments AS g_total_installments
     ${from} ORDER BY t.due_date DESC, t.id DESC LIMIT ${size} OFFSET ${page * size}`,
    params,
  );
  const incomeIds = await incomeCategoryIds(db, userId);
  return c.json({
    content: list.map((t) =>
      txResponse(
        t,
        {
          description: t.g_description,
          recurrence_type: t.g_recurrence_type,
          total_installments: t.g_total_installments,
        } as Group,
        incomeIds,
      ),
    ),
    page,
    size,
    totalElements: total!.n,
  });
});

transactions.get('/:id', async (c) => {
  const userId = await currentUser(c);
  const id = pathId(c.req.param('id'));
  await settleDueIncome(db, userId);
  return c.json(await respondTx(db, userId, id));
});

transactions.patch('/:id', async (c) => {
  const userId = await currentUser(c);
  const id = pathId(c.req.param('id'));
  const r = await readBody(c.req.raw);
  const description = r.str('description');
  const amount = r.money('amount');
  const dueDate = r.date('dueDate');
  const version = r.long('version');
  r.maxLen('description', description, 120, 'Descrição muito longa.');
  positiveMoney(r, 'amount', amount);
  r.require('version', version, 'Informe a versão.');
  r.check();
  try {
    const result = await tx(async (client) => {
      await settleDueIncome(client, userId);
      const t = await loadTx(client, userId, id, true);
      const hasFinancialChange = amount !== null || dueDate !== null;
      const hasDescription = description !== null;
      const card = hasFinancialChange ? await lockIfCard(client, userId, t.account_id) : undefined;
      const account = await findAccount(client, userId, t.account_id);
      const autoIncome = holdsBalance(account!) && (await isIncome(client, t));
      if (t.version !== version) {
        throw staleVersion('O lançamento foi alterado em outro lugar. Recarregue e tente novamente.');
      }
      if (!hasFinancialChange && !hasDescription) {
        throw validation('Informe a descrição, o valor ou o vencimento.');
      }
      if (hasFinancialChange && t.status === 'PAID' && !autoIncome) {
        throw new ApiError('CONFLICT', 'Ocorrências já pagas não podem ser editadas. Desfaça o pagamento antes.');
      }
      let newDescription: string | null = null;
      if (hasDescription) {
        newDescription = description!.trim();
        if (newDescription === '') throw fieldsInvalid().field('description', 'Informe a descrição.');
      }
      let due = t.due_date;
      let status = t.status;
      let paymentDate = t.payment_date;
      let settledBy = t.settled_by_payment_id;
      let paidFrom = t.paid_from_account_id;
      const dueDateChanged = dueDate !== null && dueDate !== t.due_date;
      if (dueDateChanged) {
        if (card) {
          throw fieldsInvalid().field('dueDate', 'O vencimento de lançamentos no cartão é definido pela fatura.');
        }
        due = dueDate!;
      }
      if (autoIncome && dueDateChanged) {
        if (due > today()) {
          status = 'PENDING';
          paymentDate = null;
          settledBy = null;
          paidFrom = null;
        } else {
          status = 'PAID';
          paymentDate = due;
          paidFrom = null;
        }
      }
      if (newDescription !== null) {
        await client.query(
          'UPDATE transaction_groups SET description = $2, version = version + 1 WHERE id = $1',
          [t.group_id, newDescription],
        );
      }
      if (hasFinancialChange) {
        await client.query(
          `UPDATE transactions SET amount = $2, due_date = $3, reference_month = $4, status = $5,
             payment_date = $6, settled_by_payment_id = $7, paid_from_account_id = $8,
             version = version + 1
           WHERE id = $1`,
          [id, amount ?? t.amount, due, firstDay(due), status, paymentDate, settledBy, paidFrom],
        );
        await client.query('SET CONSTRAINTS ALL IMMEDIATE');
        if (card) await assertNotOverpaid(client, userId, t.account_id, [firstDay(due)]);
      }
      return respondTx(client, userId, id);
    });
    return c.json(result);
  } catch (error) {
    if (pgCode(error) === '23505') {
      throw new ApiError('CONFLICT', 'Já existe uma ocorrência deste lançamento no mês escolhido.');
    }
    throw error;
  }
});

transactions.post('/:id/pay', async (c) => {
  const userId = await currentUser(c);
  const id = pathId(c.req.param('id'));
  const r = await readBody(c.req.raw);
  const paymentDate = r.date('paymentDate');
  const paidFromAccountId = r.long('paidFromAccountId');
  r.require('paymentDate', paymentDate, 'Informe a data do pagamento.');
  r.check();
  const result = await tx(async (client) => {
    await settleDueIncome(client, userId);
    const t = await loadTx(client, userId, id, true);
    const card = await lockIfCard(client, userId, t.account_id);
    if (t.status === 'PAID') throw new ApiError('CONFLICT', 'Este lançamento já está pago.');
    const account = await findAccount(client, userId, t.account_id);
    let payer: number | null = null;
    if (isStoreCredit(account!)) {
      if (paidFromAccountId === null) {
        throw fieldsInvalid().field('paidFromAccountId', 'Escolha de qual conta o pagamento saiu.');
      }
      const from = await findAccount(client, userId, paidFromAccountId, true);
      if (!from) throw notFound('Conta pagadora não encontrada.');
      if (!holdsBalance(from)) {
        throw fieldsInvalid().field('paidFromAccountId', 'O pagamento deve sair de uma conta bancária ou dinheiro.');
      }
      if (!from.active) {
        throw new ApiError('ACCOUNT_INACTIVE', 'A conta escolhida está inativa.').field(
          'paidFromAccountId',
          'A conta escolhida está inativa.',
        );
      }
      payer = paidFromAccountId;
    } else if (paidFromAccountId !== null) {
      throw fieldsInvalid().field('paidFromAccountId', 'A conta pagadora só se aplica a lançamentos de crediário.');
    }
    await client.query(
      `UPDATE transactions SET status = 'PAID', payment_date = $2, paid_from_account_id = $3,
         version = version + 1 WHERE id = $1`,
      [id, paymentDate, payer],
    );
    if (card) await assertNotOverpaid(client, userId, t.account_id, [t.reference_month]);
    return respondTx(client, userId, id);
  });
  return c.json(result);
});

transactions.post('/:id/unpay', async (c) => {
  const userId = await currentUser(c);
  const id = pathId(c.req.param('id'));
  const result = await tx(async (client) => {
    await settleDueIncome(client, userId);
    const t = await loadTx(client, userId, id, true);
    if (t.status !== 'PAID') throw new ApiError('CONFLICT', 'Este lançamento não está pago.');
    const account = await findAccount(client, userId, t.account_id);
    if (t.due_date <= today() && (await isIncome(client, t)) && holdsBalance(account!)) {
      throw new ApiError(
        'CONFLICT',
        'Esta receita já entrou na conta na data informada. Para corrigir, edite ou exclua o lançamento.',
      );
    }
    if (t.settled_by_payment_id !== null) {
      throw new ApiError(
        'CONFLICT',
        'Este item foi quitado por um pagamento de fatura. Desfaça o pagamento da fatura para reabri-lo.',
      );
    }
    await lockIfCard(client, userId, t.account_id);
    await client.query(
      `UPDATE transactions SET status = 'PENDING', payment_date = NULL, settled_by_payment_id = NULL,
         paid_from_account_id = NULL, version = version + 1 WHERE id = $1`,
      [id],
    );
    return respondTx(client, userId, id);
  });
  return c.json(result);
});
