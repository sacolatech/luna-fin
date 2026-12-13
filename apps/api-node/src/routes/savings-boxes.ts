import { Hono } from 'hono';
import { db, one, pgCode, rows, tx, type Db } from '../db.js';
import { currentUser, type Env } from '../context.js';
import { findAccount, holdsBalance } from '../domain.js';
import { today } from '../dates.js';
import { ApiError, notFound, staleVersion, validation } from '../errors.js';
import { cents, money } from '../money.js';
import { digitsLimit, pathId, qBool, readBody } from '../validate.js';

/**
 * Caixinhas: dinheiro guardado dentro de uma conta bancária ou de dinheiro. O saldo de cada caixinha
 * vem das transferências que a tocam (`to_box_id` guarda, `from_box_id` resgata); nada de saldo gravado.
 */
export interface SavingsBox {
  id: number;
  user_id: number;
  account_id: number;
  name: string;
  goal_amount: string | null;
  goal_date: string | null;
  active: boolean;
  version: number;
}

export const boxNotFound = () => notFound('Caixinha não encontrada.');

export async function findBox(client: Db, userId: number, id: number, lock = false) {
  return one<SavingsBox>(
    client,
    `SELECT * FROM savings_boxes WHERE id = $1 AND user_id = $2${lock ? ' FOR UPDATE' : ''}`,
    [id, userId],
  );
}

/**
 * Saldo das caixinhas do usuário. `asOf` conta só o que já aconteceu (o saldo de hoje); sem ele conta
 * também as agendadas (usado para nunca deixar uma caixinha negativa no futuro).
 */
export async function boxBalances(client: Db, userId: number, asOf: string | null): Promise<Map<number, bigint>> {
  const list = await rows<{ box_id: number; total: string }>(
    client,
    `SELECT box_id, sum(signed) AS total FROM (
       SELECT to_box_id AS box_id, amount AS signed FROM account_transfers
        WHERE user_id = $1 AND to_box_id IS NOT NULL AND ($2::date IS NULL OR transfer_date <= $2)
       UNION ALL
       SELECT from_box_id, -amount FROM account_transfers
        WHERE user_id = $1 AND from_box_id IS NOT NULL AND ($2::date IS NULL OR transfer_date <= $2)
     ) m GROUP BY box_id`,
    [userId, asOf],
  );
  return new Map(list.map((r) => [r.box_id, cents(r.total)]));
}

/** Confere, depois de gravar, que nenhuma das caixinhas ficou com saldo negativo (hoje ou no futuro). */
export async function assertBoxesNotNegative(client: Db, userId: number, ids: (number | null)[]): Promise<void> {
  const wanted = [...new Set(ids.filter((id): id is number => id !== null))];
  if (wanted.length === 0) return;
  const now = today();
  const [all, current] = [await boxBalances(client, userId, null), await boxBalances(client, userId, now)];
  for (const id of wanted) {
    const box = await findBox(client, userId, id);
    const worst = [all.get(id) ?? 0n, current.get(id) ?? 0n].reduce((a, b) => (a < b ? a : b));
    if (worst < 0n) {
      const message = `A caixinha "${box!.name}" não tem saldo suficiente para isso (faltariam R$ ${money(-worst)}).`;
      throw new ApiError('BOX_INSUFFICIENT', message).field('amount', message);
    }
  }
}

function response(b: SavingsBox, accountName: string, balance: bigint, scheduled: bigint) {
  return {
    id: b.id,
    accountId: b.account_id,
    accountName,
    name: b.name,
    goalAmount: b.goal_amount === null ? null : money(b.goal_amount),
    goalDate: b.goal_date,
    balance: money(balance),
    /** Saldo contando também guardar/resgatar agendados. */
    projectedBalance: money(scheduled),
    active: b.active,
    version: b.version,
  };
}

async function respondOne(client: Db, userId: number, b: SavingsBox) {
  const account = await findAccount(client, userId, b.account_id);
  const now = await boxBalances(client, userId, today());
  const all = await boxBalances(client, userId, null);
  return response(b, account?.name ?? '', now.get(b.id) ?? 0n, all.get(b.id) ?? 0n);
}

async function readInput(request: Request, update: boolean) {
  const r = await readBody(request);
  const input = {
    accountId: update ? null : r.long('accountId'),
    name: r.str('name'),
    goalAmount: r.money('goalAmount'),
    goalDate: r.date('goalDate'),
    version: update ? r.long('version') : null,
  };
  if (!update) r.require('accountId', input.accountId, 'Escolha a conta da caixinha.');
  r.notBlank('name', input.name, 'Dê um nome para a caixinha.');
  r.maxLen('name', input.name, 40, 'Nome muito longo (até 40 letras).');
  digitsLimit(r, 'goalAmount', input.goalAmount);
  if (input.goalAmount !== null && cents(input.goalAmount) <= 0n) {
    r.fail('goalAmount', 'A meta precisa ser maior que zero.');
  }
  if (input.goalDate !== null && (input.goalDate < '1900-01-01' || input.goalDate > '2200-12-31')) {
    r.fail('goalDate', 'A data deve estar entre os anos 1900 e 2200.');
  }
  if (update) r.require('version', input.version, 'Informe a versão.');
  r.check();
  return { ...input, name: input.name!.trim() };
}

const nameTaken = () =>
  new ApiError('BOX_NAME_TAKEN', 'Já existe uma caixinha com este nome nesta conta.').field(
    'name',
    'Já existe uma caixinha com este nome nesta conta.',
  );

export const savingsBoxes = new Hono<Env>();

savingsBoxes.get('/', async (c) => {
  const userId = await currentUser(c);
  const includeInactive = qBool(c.req.query('includeInactive'), false);
  const list = await rows<SavingsBox & { account_name: string }>(
    db,
    `SELECT b.*, a.name AS account_name FROM savings_boxes b
       JOIN accounts a ON a.id = b.account_id AND a.user_id = b.user_id
     WHERE b.user_id = $1 AND ($2 OR b.active)
     ORDER BY b.created_at, b.id`,
    [userId, includeInactive],
  );
  const now = await boxBalances(db, userId, today());
  const all = await boxBalances(db, userId, null);
  return c.json(list.map((b) => response(b, b.account_name, now.get(b.id) ?? 0n, all.get(b.id) ?? 0n)));
});

savingsBoxes.post('/', async (c) => {
  const userId = await currentUser(c);
  const input = await readInput(c.req.raw, false);
  try {
    const created = await tx(async (client) => {
      const account = await findAccount(client, userId, input.accountId!, true);
      if (!account) throw notFound('Conta não encontrada.');
      if (!holdsBalance(account)) {
        throw validation().field('accountId', 'Caixinhas só podem ser criadas em conta bancária ou de dinheiro.');
      }
      if (!account.active) {
        throw new ApiError('ACCOUNT_INACTIVE', 'A conta está inativa.').field('accountId', 'A conta está inativa.');
      }
      const box = await one<SavingsBox>(
        client,
        `INSERT INTO savings_boxes (user_id, account_id, name, goal_amount, goal_date)
         VALUES ($1, $2, $3, $4, $5) RETURNING *`,
        [userId, account.id, input.name, input.goalAmount, input.goalDate],
      );
      return respondOne(client, userId, box!);
    });
    return c.json(created, 201);
  } catch (error) {
    if (pgCode(error) === '23505') throw nameTaken();
    throw error;
  }
});

savingsBoxes.get('/:id', async (c) => {
  const userId = await currentUser(c);
  const box = await findBox(db, userId, pathId(c.req.param('id')));
  if (!box) throw boxNotFound();
  return c.json(await respondOne(db, userId, box));
});

savingsBoxes.put('/:id', async (c) => {
  const userId = await currentUser(c);
  const id = pathId(c.req.param('id'));
  const input = await readInput(c.req.raw, true);
  try {
    const updated = await tx(async (client) => {
      const box = await findBox(client, userId, id, true);
      if (!box || !box.active) throw boxNotFound();
      if (box.version !== input.version) {
        throw staleVersion('A caixinha foi alterada em outro lugar. Recarregue e tente novamente.');
      }
      const saved = await one<SavingsBox>(
        client,
        `UPDATE savings_boxes SET name = $3, goal_amount = $4, goal_date = $5, version = version + 1
         WHERE id = $1 AND user_id = $2 RETURNING *`,
        [id, userId, input.name, input.goalAmount, input.goalDate],
      );
      return respondOne(client, userId, saved!);
    });
    return c.json(updated);
  } catch (error) {
    if (pgCode(error) === '23505') throw nameTaken();
    throw error;
  }
});

/**
 * Excluir só com a caixinha vazia (contando o que está agendado). Sem histórico a linha some; com
 * histórico ela é arquivada, para as transferências antigas continuarem dizendo de onde veio o dinheiro.
 */
savingsBoxes.delete('/:id', async (c) => {
  const userId = await currentUser(c);
  const id = pathId(c.req.param('id'));
  await tx(async (client) => {
    const box = await findBox(client, userId, id, true);
    if (!box || !box.active) throw boxNotFound();
    const all = (await boxBalances(client, userId, null)).get(id) ?? 0n;
    const now = (await boxBalances(client, userId, today())).get(id) ?? 0n;
    if (now !== 0n || all !== 0n) {
      throw new ApiError(
        'BOX_NOT_EMPTY',
        now !== 0n
          ? `Resgate o dinheiro da caixinha antes de excluir (ela tem R$ ${money(now)}).`
          : 'Esta caixinha tem guardar ou resgatar agendado. Desfaça o agendamento antes de excluir.',
      );
    }
    const used = await one(
      client,
      'SELECT 1 FROM account_transfers WHERE user_id = $1 AND (from_box_id = $2 OR to_box_id = $2) LIMIT 1',
      [userId, id],
    );
    if (used) {
      await client.query(
        'UPDATE savings_boxes SET active = false, version = version + 1 WHERE id = $1 AND user_id = $2',
        [id, userId],
      );
    } else {
      await client.query('DELETE FROM savings_boxes WHERE id = $1 AND user_id = $2', [id, userId]);
    }
  });
  return c.body(null, 204);
});
