import { Hono } from 'hono';
import { authenticate, systemParams, type Env } from './context.js';
import { db } from './db.js';
import { ApiError } from './errors.js';
import { accounts } from './routes/accounts.js';
import { auth } from './routes/auth.js';
import { categories } from './routes/categories.js';
import { dashboard } from './routes/dashboard.js';
import { invoices } from './routes/invoices.js';
import { groups, transactions } from './routes/transactions.js';
import { transfers } from './routes/transfers.js';

const app = new Hono<Env>({ strict: false }).basePath('/api/v1');

app.use('*', async (c, next) => {
  await next();
  c.header('Cache-Control', 'no-store');
  c.header('X-Content-Type-Options', 'nosniff');
});
app.use('*', authenticate);

app.get('/actuator/health', async (c) => {
  await db.query('SELECT 1');
  return c.json({ status: 'UP' });
});

app.get('/system/status', async (c) => {
  const params = await systemParams();
  return c.json({
    maintenance: params.maintenance,
    message: params.maintenance ? params.message : null,
    signupsOpen: params.signupsOpen,
  });
});

app.route('/auth', auth);
app.route('/accounts', accounts);
app.route('/categories', categories);
app.route('/transaction-groups', groups);
app.route('/transactions', transactions);
app.route('/transfers', transfers);
app.route('/', invoices);
app.route('/', dashboard);

// O painel administrativo ainda não foi migrado para esta versão.
app.all('/admin/*', (c) => {
  if (c.get('userId') === null) throw new ApiError('UNAUTHORIZED', 'Autenticação necessária ou expirada.');
  if (c.get('role') === 'USER') throw new ApiError('FORBIDDEN', 'Acesso negado.');
  throw new ApiError('NOT_FOUND', 'O painel administrativo ainda não está disponível nesta versão.');
});

app.notFound((c) => {
  const error = new ApiError('NOT_FOUND', 'Recurso não encontrado.');
  return c.json(error.body(new URL(c.req.url).pathname), 404, {
    'Content-Type': 'application/problem+json',
  });
});

app.onError((err, c) => {
  const error =
    err instanceof ApiError
      ? err
      : (console.error('Erro inesperado', err),
        new ApiError('INTERNAL_ERROR', 'Ocorreu um erro inesperado.'));
  for (const [name, value] of Object.entries(error.headers)) c.header(name, value);
  return c.json(error.body(new URL(c.req.url).pathname), error.status as 400, {
    'Content-Type': 'application/problem+json',
  });
});

export default app;
