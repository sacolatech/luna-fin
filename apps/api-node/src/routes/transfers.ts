import { Hono } from 'hono';
import { db, one, pgCode, rows, tx, type Db } from '../db.js';
import { currentUser, type Env } from '../context.js';
import { findAccount, holdsBalance, isCard, type Account } from '../domain.js';
import { firstDay, lastDay, today } from '../dates.js';
import { ApiError, notFound, staleVersion, validation } from '../errors.js';
import { money } from '../money.js';
import { pathId, positiveMoney, qInt, qLong, qMonth, readBody } from '../validate.js';

interface Transfer {
  id: number;
  from_account_id: number;
  to_account_id: number;
  amount: string;
  transfer_date: string;
  description: string | null;
  version: number;
}

const accountNotFound = () => notFound('Conta não encontrada.');

const respond = (t: Transfer, now = today()) => ({
  id: t.id,
  fromAccountId: t.from_account_id,
  toAccountId: t.to_account_id,
  amount: money(t.amount),
  transferDate: t.transfer_date,
  description: t.description,
  scheduled: t.transfer_date > now,
  version: t.version,
});

async function readInput(request: Request, update: boolean) {
  const r = await readBody(request);
  const input = {
    fromAccountId: r.long('fromAccountId'),
    toAccountId: r.long('toAccountId'),
    amount: r.money('amount'),
    transferDate: r.date('transferDate'),
    description: r.str('description'),
    version: update ? r.long('version') : null,
  };
  r.require('fromAccountId', input.fromAccountId, 'Informe a conta de origem.');
  r.require('toAccountId', input.toAccountId, 'Informe a conta de destino.');
  r.require('amount', input.amount, 'Informe o valor.');
  positiveMoney(r, 'amount', input.amount);
  r.require('transferDate', input.transferDate, 'Informe a data.');
  r.maxLen('description', input.description, 120, 'Descrição muito longa.');
  if (update) r.require('version', input.version, 'Informe a versão.');
  r.check();
  if (input.fromAccountId === input.toAccountId) {
    throw validation().field('toAccountId', 'A conta de destino deve ser diferente da origem.');
  }
  if (input.transferDate! < '1900-01-01' || input.transferDate! > '2200-12-31') {
    throw validation().field('transferDate', 'A data deve estar entre os anos 1900 e 2200.');
  }
  const description = input.description?.trim() || null;
  return { ...input, description };
}

function requireEligible(account: Account, field: string, role: string): void {
  if (!holdsBalance(account)) {
    throw validation().field(
      field,
      isCard(account)
        ? 'Cartão de crédito não participa de transferências. Escolha outra conta.'
        : 'Crediário não participa de transferências. Escolha outra conta.',
    );
  }
  if (!account.active) {
    const message = `A conta ${role} está inativa.`;
    throw new ApiError('ACCOUNT_INACTIVE', message).field(field, message);
  }
}

async function lockAndValidate(client: Db, userId: number, fromId: number, toId: number) {
  const locked = new Map<number, Account>();
  for (const id of [Math.min(fromId, toId), Math.max(fromId, toId)]) {
    const account = await findAccount(client, userId, id, true);
    if (!account) throw accountNotFound();
    locked.set(id, account);
  }
  requireEligible(locked.get(fromId)!, 'fromAccountId', 'de origem');
  requireEligible(locked.get(toId)!, 'toAccountId', 'de destino');
}

async function load(client: Db, userId: number, id: number, lock = false): Promise<Transfer> {
  const t = await one<Transfer>(
    client,
    `SELECT * FROM account_transfers WHERE id = $1 AND user_id = $2${lock ? ' FOR UPDATE' : ''}`,
    [id, userId],
  );
  if (!t) throw notFound('Transferência não encontrada.');
  return t;
}

function mapFk(error: unknown): never {
  if (pgCode(error) === '23503') throw accountNotFound();
  throw error;
}

export const transfers = new Hono<Env>();

transfers.get('/', async (c) => {
  const userId = await currentUser(c);
  const month = qMonth(c.req.query('month'), true)!;
  const accountId = qLong(c.req.query('accountId'));
  const page = qInt(c.req.query('page'), 0);
  const size = qInt(c.req.query('size'), 50);
  if (page < 0 || size < 1 || size > 200) throw new ApiError('BAD_REQUEST', 'Paginação inválida.');
  const params = [userId, firstDay(month), lastDay(month), accountId];
  const where = `WHERE user_id = $1 AND transfer_date BETWEEN $2 AND $3
    AND ($4::bigint IS NULL OR from_account_id = $4 OR to_account_id = $4)`;
  const total = await one<{ n: number }>(db, `SELECT count(*) AS n FROM account_transfers ${where}`, params);
  const list = await rows<Transfer>(
    db,
    `SELECT * FROM account_transfers ${where} ORDER BY transfer_date DESC, id DESC
     LIMIT ${size} OFFSET ${page * size}`,
    params,
  );
  const now = today();
  return c.json({ content: list.map((t) => respond(t, now)), page, size, totalElements: total!.n });
});

transfers.post('/', async (c) => {
  const userId = await currentUser(c);
  const input = await readInput(c.req.raw, false);
  const created = await tx(async (client) => {
    await lockAndValidate(client, userId, input.fromAccountId!, input.toAccountId!);
    return one<Transfer>(
      client,
      `INSERT INTO account_transfers (user_id, from_account_id, to_account_id, amount, transfer_date,
         description, version, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, 0, now()) RETURNING *`,
      [userId, input.fromAccountId, input.toAccountId, input.amount, input.transferDate, input.description],
    );
  }).catch(mapFk);
  return c.json(respond(created!), 201);
});

transfers.get('/:id', async (c) => {
  const userId = await currentUser(c);
  return c.json(respond(await load(db, userId, pathId(c.req.param('id')))));
});

transfers.put('/:id', async (c) => {
  const userId = await currentUser(c);
  const id = pathId(c.req.param('id'));
  const input = await readInput(c.req.raw, true);
  const updated = await tx(async (client) => {
    const current = await load(client, userId, id, true);
    if (current.version !== input.version) {
      throw staleVersion('A transferência foi alterada em outro lugar. Recarregue e tente novamente.');
    }
    await lockAndValidate(client, userId, input.fromAccountId!, input.toAccountId!);
    return one<Transfer>(
      client,
      `UPDATE account_transfers SET from_account_id = $3, to_account_id = $4, amount = $5,
         transfer_date = $6, description = $7, version = version + 1
       WHERE id = $1 AND user_id = $2 RETURNING *`,
      [id, userId, input.fromAccountId, input.toAccountId, input.amount, input.transferDate, input.description],
    );
  }).catch(mapFk);
  return c.json(respond(updated!));
});

transfers.delete('/:id', async (c) => {
  const userId = await currentUser(c);
  const id = pathId(c.req.param('id'));
  await load(db, userId, id);
  await db.query('DELETE FROM account_transfers WHERE id = $1 AND user_id = $2', [id, userId]);
  return c.body(null, 204);
});
