import { Hono } from 'hono';
import { db, one, pgCode, rows, tx, type Db } from '../db.js';
import { currentUser, type Env } from '../context.js';
import { CATEGORY_TYPES, findCategory, type Category, type CategoryType } from '../domain.js';
import { ApiError, notFound, validation } from '../errors.js';
import { pathId, qEnum, readBody } from '../validate.js';

const response = (c: Category) => ({ id: c.id, name: c.name, type: c.type, colorHex: c.color_hex });
const nameTaken = () => new ApiError('CATEGORY_NAME_TAKEN', 'Já existe uma categoria com este nome.');
const categoryNotFound = () => notFound('Categoria não encontrada.');

async function readInput(request: Request) {
  const r = await readBody(request);
  const name = r.str('name');
  const type = r.enumOf('type', CATEGORY_TYPES);
  const colorHex = r.str('colorHex');
  r.notBlank('name', name, 'Informe o nome.');
  r.maxLen('name', name, 60, 'Nome muito longo.');
  r.require('type', type, 'Informe o tipo.');
  r.require('colorHex', colorHex, 'Informe a cor.');
  if (colorHex !== null && !/^#[0-9A-Fa-f]{6}$/.test(colorHex)) {
    r.fail('colorHex', 'Use uma cor no formato #RRGGBB.');
  }
  r.check();
  return { name: name!.trim(), type: type as CategoryType, colorHex: colorHex! };
}

async function assertNameFree(
  client: Db,
  userId: number,
  type: CategoryType,
  name: string,
  excludeId: number | null,
) {
  const exists = await one(
    client,
    `SELECT 1 FROM categories WHERE user_id = $1 AND type = $2 AND lower(name) = lower($3)
     AND ($4::bigint IS NULL OR id <> $4)`,
    [userId, type, name, excludeId],
  );
  if (exists) throw nameTaken();
}

async function usageOf(client: Db, userId: number, id: number) {
  const counts = await one<{ txs: number; groups: number }>(
    client,
    `SELECT (SELECT count(*) FROM transactions WHERE user_id = $1 AND category_id = $2) AS txs,
            (SELECT count(*) FROM transaction_groups WHERE user_id = $1 AND category_id = $2) AS groups`,
    [userId, id],
  );
  return {
    canDelete: counts!.txs + counts!.groups === 0,
    transactionCount: counts!.txs,
    groupCount: counts!.groups,
  };
}

export const categories = new Hono<Env>();

categories.get('/', async (c) => {
  const userId = await currentUser(c);
  const type = qEnum(c.req.query('type'), CATEGORY_TYPES);
  const list =
    type === null
      ? await rows<Category>(db, 'SELECT * FROM categories WHERE user_id = $1 ORDER BY type, lower(name)', [userId])
      : await rows<Category>(
          db,
          'SELECT * FROM categories WHERE user_id = $1 AND type = $2 ORDER BY lower(name)',
          [userId, type],
        );
  return c.json(list.map(response));
});

categories.post('/', async (c) => {
  const userId = await currentUser(c);
  const input = await readInput(c.req.raw);
  try {
    const created = await tx(async (client) => {
      await assertNameFree(client, userId, input.type, input.name, null);
      return one<Category>(
        client,
        'INSERT INTO categories (user_id, name, type, color_hex) VALUES ($1, $2, $3, $4) RETURNING *',
        [userId, input.name, input.type, input.colorHex],
      );
    });
    return c.json(response(created!), 201);
  } catch (error) {
    if (pgCode(error) === '23505') throw nameTaken();
    throw error;
  }
});

categories.get('/:id/usage', async (c) => {
  const userId = await currentUser(c);
  const id = pathId(c.req.param('id'));
  if (!(await findCategory(db, userId, id))) throw categoryNotFound();
  return c.json(await usageOf(db, userId, id));
});

categories.put('/:id', async (c) => {
  const userId = await currentUser(c);
  const id = pathId(c.req.param('id'));
  const input = await readInput(c.req.raw);
  try {
    const updated = await tx(async (client) => {
      const category = await findCategory(client, userId, id);
      if (!category) throw categoryNotFound();
      if (input.type !== category.type) {
        throw validation('O tipo da categoria não pode ser alterado.').field(
          'type',
          'O tipo da categoria não pode ser alterado.',
        );
      }
      await assertNameFree(client, userId, category.type, input.name, id);
      return one<Category>(
        client,
        'UPDATE categories SET name = $3, color_hex = $4 WHERE id = $1 AND user_id = $2 RETURNING *',
        [id, userId, input.name, input.colorHex],
      );
    });
    return c.json(response(updated!));
  } catch (error) {
    if (pgCode(error) === '23505') throw nameTaken();
    throw error;
  }
});

categories.delete('/:id', async (c) => {
  const userId = await currentUser(c);
  const id = pathId(c.req.param('id'));
  try {
    await tx(async (client) => {
      if (!(await findCategory(client, userId, id))) throw categoryNotFound();
      const usage = await usageOf(client, userId, id);
      if (!usage.canDelete) {
        const shown = Math.max(usage.transactionCount, usage.groupCount);
        throw new ApiError(
          'CATEGORY_IN_USE',
          `Esta categoria não pode ser excluída: está em uso em ${shown}${
            shown === 1 ? ' lançamento' : ' lançamentos'
          }. Altere a categoria desses lançamentos e tente novamente.`,
        )
          .with('transactionCount', usage.transactionCount)
          .with('groupCount', usage.groupCount);
      }
      await client.query('DELETE FROM categories WHERE id = $1 AND user_id = $2', [id, userId]);
    });
  } catch (error) {
    if (pgCode(error) === '23503') {
      throw new ApiError(
        'CATEGORY_IN_USE',
        'Esta categoria passou a ter lançamentos. Altere a categoria deles e tente novamente.',
      );
    }
    throw error;
  }
  return c.body(null, 204);
});
