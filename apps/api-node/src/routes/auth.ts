import { STATE_REGION, normalizeCep, normalizePhone, regionOf } from '../brazil.js';
import { Hono } from 'hono';
import { db, one, pgCode, rows, tx, type Db } from '../db.js';
import { dateInZone } from '../dates.js';
import { ApiError, invalidField, notFound, validation } from '../errors.js';
import { currentUser, maintenanceError, systemParams, type Ctx, type Env } from '../context.js';
import {
  ACCESS_TTL_SECONDS,
  REFRESH_TTL_MS,
  clientIp,
  hashPassword,
  issueAccessToken,
  issueNewFamily,
  loginWaitSeconds,
  ownerOf,
  passwordMatches,
  passwordViolation,
  recordLoginFailure,
  recordLoginSuccess,
  requestOrigin,
  revokeAllOfUser,
  revokeFamily,
  rotate,
  sha256Hex,
  userRef,
} from '../security.js';
import { readBody } from '../validate.js';

const REFRESH_COOKIE = 'gefinc_refresh';
const COOKIE_PATH = '/api/v1/auth';
const DELETION_GRACE_MS = 30 * 24 * 60 * 60 * 1000;
const EMAIL_RE = /^[^\s@]+@[^\s@]+$/;

const DEFAULT_CATEGORIES: [string, 'INCOME' | 'EXPENSE', string][] = [
  ['Alimentação', 'EXPENSE', '#F97316'],
  ['Moradia', 'EXPENSE', '#8B5CF6'],
  ['Transporte', 'EXPENSE', '#3B82F6'],
  ['Saúde', 'EXPENSE', '#EF4444'],
  ['Lazer', 'EXPENSE', '#EC4899'],
  ['Educação', 'EXPENSE', '#14B8A6'],
  ['Serviços', 'EXPENSE', '#F59E0B'],
  ['Compras', 'EXPENSE', '#16A34A'],
  ['Outras despesas', 'EXPENSE', '#94A3B8'],
  ['Salário', 'INCOME', '#00E599'],
  ['Outras receitas', 'INCOME', '#00B4D8'],
];

interface UserRow {
  id: number;
  email: string;
  name: string | null;
  phone: string | null;
  cep: string | null;
  city: string | null;
  state: string | null;
  password_hash: string;
  created_at: Date;
  role: 'USER' | 'ADMIN' | 'ROOT';
  token_version: number;
  suspended_at: Date | null;
  deletion_requested_at: Date | null;
  deletion_due_at: Date | null;
  deletion_origin: string | null;
  deletion_request_id: number | null;
}

const USER_COLUMNS = `id, email, name, phone, cep, city, state, password_hash, created_at, role, token_version, suspended_at,
  deletion_requested_at, deletion_due_at, deletion_origin, deletion_request_id`;

function profile(user: UserRow, notices?: unknown[]) {
  const body: Record<string, unknown> = {
    id: user.id,
    email: user.email,
    name: user.name,
    phone: user.phone,
    cep: user.cep,
    city: user.city,
    state: user.state,
    region: regionOf(user.state),
    createdAt: user.created_at.toISOString(),
    admin: user.role !== 'USER',
  };
  if (notices && notices.length > 0) body.notices = notices;
  return body;
}

const invalidCredentials = () => new ApiError('INVALID_CREDENTIALS', 'E-mail ou senha incorretos.');

const accountSuspended = () =>
  new ApiError('ACCOUNT_SUSPENDED', 'Sua conta está suspensa. Procure o suporte para saber mais.').with(
    'supportHint',
    'Entre em contato com o suporte para entender a situação da conta.',
  );

function deletionDate(user: UserRow): string {
  const due =
    user.deletion_due_at ?? new Date(user.deletion_requested_at!.getTime() + DELETION_GRACE_MS);
  return dateInZone(due);
}

async function deletionPending(client: Db, user: UserRow): Promise<ApiError> {
  const admin = user.deletion_origin === 'ADMIN';
  const error = new ApiError(
    'ACCOUNT_DELETION_PENDING',
    admin
      ? 'A exclusão desta conta foi solicitada pela administração e não pode ser cancelada.'
      : 'A exclusão desta conta está agendada. Entre com suas credenciais para cancelá-la.',
  )
    .with('deletionDate', deletionDate(user))
    .with('origin', admin ? 'ADMIN' : 'USER')
    .with('canCancel', !admin)
    .with(
      'supportHint',
      admin
        ? 'Entre em contato com o suporte para entender a situação da conta.'
        : 'Entre com suas credenciais para cancelar a exclusão.',
    );
  if (admin && user.deletion_request_id !== null) {
    const req = await one<{ reason_message: string | null }>(
      client,
      'SELECT reason_message FROM account_deletion_requests WHERE id = $1',
      [user.deletion_request_id],
    );
    if (req) error.with('reasonMessage', req.reason_message);
  }
  return error;
}

/** Exclusões vencidas são executadas aqui (antes havia uma tarefa agendada no servidor Java). */
async function eraseExpiredDeletions(): Promise<void> {
  await tx(async (client) => {
    await client.query(
      `UPDATE account_deletion_requests SET status = 'EXECUTED', executed_at = now()
       WHERE status = 'SCHEDULED' AND user_id IN
         (SELECT id FROM users WHERE deletion_due_at IS NOT NULL AND deletion_due_at <= now())`,
    );
    await client.query(
      'DELETE FROM users WHERE deletion_due_at IS NOT NULL AND deletion_due_at <= now()',
    );
  }).catch(() => undefined);
}

const isWeb = (c: Ctx) => (c.req.header('x-client') ?? '').trim().toLowerCase() === 'web';

function readCookie(c: Ctx, name: string): string | null {
  const header = c.req.header('cookie');
  if (!header) return null;
  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index > 0 && part.slice(0, index).trim() === name) {
      return part.slice(index + 1).trim();
    }
  }
  return null;
}

function setRefreshCookie(c: Ctx, value: string, maxAgeSeconds: number): void {
  const expires =
    maxAgeSeconds === 0
      ? 'Thu, 01 Jan 1970 00:00:00 GMT'
      : new Date(Date.now() + maxAgeSeconds * 1000).toUTCString();
  c.header(
    'Set-Cookie',
    `${REFRESH_COOKIE}=${value}; Path=${COOKIE_PATH}; Max-Age=${maxAgeSeconds}; Expires=${expires}; Secure; HttpOnly; SameSite=Strict`,
    { append: true },
  );
}

async function presentedRefresh(c: Ctx): Promise<string | null> {
  if (isWeb(c)) return readCookie(c, REFRESH_COOKIE);
  const body = await readBody(c.req.raw, true);
  return body.str('refreshToken');
}

function respondSession(c: Ctx, session: { accessToken: string; refreshToken: string }) {
  if (isWeb(c)) {
    setRefreshCookie(c, session.refreshToken, Math.floor(REFRESH_TTL_MS / 1000));
    return { accessToken: session.accessToken, expiresIn: ACCESS_TTL_SECONDS, refreshToken: null };
  }
  return {
    accessToken: session.accessToken,
    expiresIn: ACCESS_TTL_SECONDS,
    refreshToken: session.refreshToken,
  };
}

async function newSession(client: Db, c: Ctx, user: { id: number; token_version: number }) {
  const issued = await issueNewFamily(client, user.id, requestOrigin(c.req.raw.headers));
  return {
    accessToken: issueAccessToken(user.id, user.token_version, issued.familyId),
    refreshToken: issued.raw,
  };
}

async function loginLimit(email: string, ip: string | null): Promise<void> {
  const wait = await loginWaitSeconds(email, ip);
  if (wait > 0) {
    throw new ApiError(
      'TOO_MANY_REQUESTS',
      'Muitas tentativas de login. Aguarde alguns minutos e tente novamente.',
    ).header('Retry-After', String(wait));
  }
}

export const auth = new Hono<Env>();

auth.post('/register', async (c) => {
  const r = await readBody(c.req.raw);
  const email = r.str('email');
  const password = r.str('password');
  const name = r.str('name');
  const phone = normalizePhone(r.str('phone'));
  const cep = normalizeCep(r.str('cep'));
  const cityRaw = r.str('city');
  const stateRaw = r.str('state');
  r.notBlank('name', name, 'Informe o seu nome completo.');
  if (name !== null && name.trim() !== '' && name.trim().split(/\s+/).length < 2) {
    r.fail('name', 'Informe o nome completo (nome e sobrenome).');
  }
  if (phone === null) r.fail('phone', 'Informe um telefone válido com DDD.');
  if (cep === null) r.fail('cep', 'Informe um CEP válido (8 números).');
  r.notBlank('city', cityRaw, 'Informe a sua cidade.');
  r.maxLen('city', cityRaw, 80, 'Nome de cidade muito longo.');
  const state = stateRaw === null ? null : stateRaw.trim().toUpperCase();
  if (state === null || !STATE_REGION[state]) r.fail('state', 'Escolha o seu estado.');
  r.notBlank('email', email, 'Informe o e-mail.');
  if (email !== null && email.trim() !== '' && !EMAIL_RE.test(email)) r.fail('email', 'E-mail inválido.');
  r.maxLen('email', email, 254, 'E-mail muito longo.');
  const violation = passwordViolation(password);
  if (violation) r.fail('password', violation);
  r.maxLen('name', name, 80, 'O nome pode ter no máximo 80 caracteres.');
  if (name !== null && name.includes('\0')) r.fail('name', 'Não use caracteres nulos.');
  r.check();

  const params = await systemParams();
  if (params.maintenance) throw maintenanceError(params.message);
  if (!params.signupsOpen) {
    throw new ApiError('SIGNUPS_CLOSED', 'Novos cadastros estão temporariamente fechados.');
  }
  await eraseExpiredDeletions();
  const normalized = email!.trim();
  const emailTaken = () =>
    new ApiError('EMAIL_ALREADY_REGISTERED', 'Este e-mail já está cadastrado.');
  const hash = await hashPassword(password!);
  try {
    const user = await tx(async (client) => {
      if (await one(client, 'SELECT 1 FROM users WHERE lower(email) = lower($1)', [normalized])) {
        throw emailTaken();
      }
      if (await one(client, 'SELECT 1 FROM users WHERE phone = $1', [phone])) {
        throw validation().field('phone', 'Este telefone já está cadastrado.');
      }
      const cleanName = name === null || name.trim() === '' ? null : name.trim();
      const created = await one<UserRow>(
        client,
        `INSERT INTO users (email, name, password_hash, phone, cep, city, state, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, now())
         RETURNING ${USER_COLUMNS}`,
        [normalized, cleanName?.replace(/\s+/g, ' ') ?? null, hash, phone, cep, cityRaw!.trim().replace(/\s+/g, ' '), state],
      );
      await client.query(
        `UPDATE invitations SET status = 'ACCEPTED', email = NULL, accepted_user_id = $2,
           resolved_at = now() WHERE lower(email) = lower($1) AND status = 'PENDING'`,
        [normalized, created!.id],
      );
      const values = DEFAULT_CATEGORIES.map((_, i) => `($1, $${i * 3 + 2}, $${i * 3 + 3}, $${i * 3 + 4})`);
      await client.query(
        `INSERT INTO categories (user_id, name, type, color_hex) VALUES ${values.join(', ')}`,
        [created!.id, ...DEFAULT_CATEGORIES.flat()],
      );
      return created!;
    });
    return c.json(profile(user), 201);
  } catch (error) {
    if (pgCode(error) === '23505') throw emailTaken();
    throw error;
  }
});

auth.post('/login', async (c) => {
  const r = await readBody(c.req.raw);
  const email = r.str('email');
  const password = r.str('password');
  r.notBlank('email', email, 'Informe o e-mail.');
  if (email !== null && email.includes('\0')) r.fail('email', 'Não use caracteres nulos.');
  r.notBlank('password', password, 'Informe a senha.');
  r.check();

  const ip = clientIp(c.req.raw.headers);
  await loginLimit(email!, ip);
  await eraseExpiredDeletions();
  const asPhone = email!.includes('@') ? null : normalizePhone(email!);
  const user = await one<UserRow>(
    db,
    asPhone
      ? `SELECT ${USER_COLUMNS} FROM users WHERE phone = $1`
      : `SELECT ${USER_COLUMNS} FROM users WHERE lower(email) = lower($1)`,
    [asPhone ?? email!.trim()],
  );
  const matches = await passwordMatches(password!, user?.password_hash);
  if (!user || !matches) {
    await recordLoginFailure(email!, ip);
    throw invalidCredentials();
  }
  await recordLoginSuccess(email!);
  const params = await systemParams();
  if (params.maintenance && user.role === 'USER') throw maintenanceError(params.message);
  if (user.suspended_at) throw accountSuspended();
  if (user.deletion_requested_at) throw await deletionPending(db, user);
  const session = await tx(async (client) => {
    await client.query('UPDATE users SET last_access_at = now() WHERE id = $1', [user.id]);
    return newSession(client, c, user);
  });
  return c.json(respondSession(c, session));
});

auth.post('/refresh', async (c) => {
  const raw = await presentedRefresh(c);
  const expired = () => new ApiError('UNAUTHORIZED', 'Sessão expirada. Entre novamente.');
  if (!raw) throw expired();
  const params = await systemParams();
  if (params.maintenance) {
    const owner = await ownerOf(db, raw);
    if (owner !== null) {
      const role = await one<{ role: string }>(db, 'SELECT role FROM users WHERE id = $1', [owner]);
      if (role?.role === 'USER') throw maintenanceError(params.message);
    }
  }
  const result = await tx(async (client) => {
    const owner = await ownerOf(client, raw);
    if (owner !== null) await client.query('SELECT id FROM users WHERE id = $1 FOR UPDATE', [owner]);
    const rotation = await rotate(client, raw, requestOrigin(c.req.raw.headers));
    if (rotation.newRaw === null) return null;
    const user = await one<UserRow>(client, `SELECT ${USER_COLUMNS} FROM users WHERE id = $1`, [
      rotation.userId,
    ]);
    if (!user) {
      await revokeAllOfUser(client, rotation.userId!, 'SYSTEM');
      return null;
    }
    if (user.suspended_at) {
      await revokeAllOfUser(client, user.id, 'SYSTEM');
      return 'suspended' as const;
    }
    if (user.deletion_requested_at) {
      await revokeAllOfUser(client, user.id, 'SYSTEM');
      return null;
    }
    await client.query('UPDATE users SET last_access_at = now() WHERE id = $1', [user.id]);
    return {
      accessToken: issueAccessToken(user.id, user.token_version, rotation.familyId!),
      refreshToken: rotation.newRaw,
    };
  });
  if (result === 'suspended') throw accountSuspended();
  if (result === null) throw expired();
  return c.json(respondSession(c, result));
});

auth.post('/logout', async (c) => {
  await currentUser(c);
  const raw = await presentedRefresh(c);
  if (raw && raw.trim() !== '') {
    await tx(async (client) => {
      const token = await one<{ family_id: string }>(
        client,
        'SELECT family_id FROM refresh_tokens WHERE token_hash = $1',
        [sha256Hex(raw)],
      );
      if (token) await revokeFamily(client, token.family_id, 'USER');
    });
  }
  if (isWeb(c)) setRefreshCookie(c, '', 0);
  return c.body(null, 204);
});

auth.post('/password-reset/request', async (c) => {
  const r = await readBody(c.req.raw);
  const email = r.str('email');
  r.notBlank('email', email, 'Informe o e-mail.');
  if (email !== null && email.trim() !== '' && !EMAIL_RE.test(email)) r.fail('email', 'E-mail inválido.');
  r.check();
  // O envio de e-mail ainda não está configurado nesta versão: a resposta é sempre a mesma,
  // para não revelar se o e-mail existe.
  return c.body(null, 202);
});

auth.post('/password-reset/confirm', async (c) => {
  const r = await readBody(c.req.raw);
  const token = r.str('token');
  const newPassword = r.str('newPassword');
  r.notBlank('token', token, 'Informe o token.');
  const violation = passwordViolation(newPassword);
  if (violation) r.fail('newPassword', violation);
  r.check();
  const hash = await hashPassword(newPassword!);
  await tx(async (client) => {
    const found = await one<{ id: number; user_id: number }>(
      client,
      `SELECT t.id, t.user_id FROM password_reset_tokens t JOIN users u ON u.id = t.user_id
       WHERE t.token_hash = $1 AND t.used_at IS NULL AND t.expires_at > now() FOR UPDATE OF u, t`,
      [sha256Hex(token!)],
    );
    if (!found) {
      throw new ApiError(
        'INVALID_RESET_TOKEN',
        'Este link é inválido, já foi usado ou expirou. Solicite um novo.',
      );
    }
    await client.query(
      'UPDATE users SET password_hash = $2, token_version = token_version + 1 WHERE id = $1',
      [found.user_id, hash],
    );
    await client.query(
      'UPDATE password_reset_tokens SET used_at = now() WHERE user_id = $1 AND used_at IS NULL',
      [found.user_id],
    );
    await revokeAllOfUser(client, found.user_id, 'USER');
  });
  return c.body(null, 204);
});

async function deliverNotices(client: Db, user: UserRow): Promise<unknown[]> {
  const pending = await rows<{ id: number; kind: string; deletion_request_id: number }>(
    client,
    `SELECT id, kind, deletion_request_id FROM user_notices
     WHERE user_id = $1 AND delivered_at IS NULL ORDER BY created_at`,
    [user.id],
  );
  const result: unknown[] = [];
  for (const notice of pending) {
    let variant = 'ACTIVE';
    let message = 'A exclusão administrativa desta conta foi cancelada. Sua conta segue ativa.';
    let originalDeletionDate: string | undefined;
    const req = await one<{ supersedes_id: number | null }>(
      client,
      'SELECT supersedes_id FROM account_deletion_requests WHERE id = $1',
      [notice.deletion_request_id],
    );
    if (req?.supersedes_id && user.deletion_requested_at && user.deletion_origin === 'USER') {
      variant = 'USER_REQUEST_CONTINUES';
      const original = await one<{ due_at: Date | null }>(
        client,
        'SELECT due_at FROM account_deletion_requests WHERE id = $1',
        [req.supersedes_id],
      );
      const due = original?.due_at ?? user.deletion_due_at;
      if (due) {
        originalDeletionDate = dateInZone(due);
        const [y, m, d] = originalDeletionDate.split('-');
        message = `A exclusão administrativa desta conta foi cancelada. A sua solicitação de exclusão continua agendada para ${d}/${m}/${y}.`;
      } else {
        message =
          'A exclusão administrativa desta conta foi cancelada. A sua solicitação de exclusão continua agendada.';
      }
    } else if (user.suspended_at) {
      variant = 'STILL_BLOCKED';
      message =
        'A exclusão administrativa desta conta foi cancelada. Sua conta continua suspensa; entre em contato com o suporte.';
    }
    await client.query('UPDATE user_notices SET delivered_at = now() WHERE id = $1', [notice.id]);
    const dto: Record<string, unknown> = { id: notice.id, kind: notice.kind, variant, message };
    if (originalDeletionDate) dto.originalDeletionDate = originalDeletionDate;
    result.push(dto);
  }
  return result;
}

async function loadUser(client: Db, userId: number): Promise<UserRow> {
  const user = await one<UserRow>(client, `SELECT ${USER_COLUMNS} FROM users WHERE id = $1`, [
    userId,
  ]);
  if (!user) throw new ApiError('UNAUTHORIZED', 'Sessão expirada.');
  return user;
}

auth.get('/me', async (c) => {
  const userId = await currentUser(c);
  const user = await loadUser(db, userId);
  const notices = await deliverNotices(db, user);
  return c.json(profile(user, notices));
});

auth.patch('/me', async (c) => {
  const userId = await currentUser(c);
  const r = await readBody(c.req.raw);
  const name = r.str('name');
  r.maxLen('name', name, 80, 'O nome pode ter no máximo 80 caracteres.');
  if (name !== null && name.includes('\0')) r.fail('name', 'Não use caracteres nulos.');
  r.check();
  const clean = name === null || name.trim() === '' ? null : name.trim();
  await loadUser(db, userId);
  const user = await one<UserRow>(
    db,
    `UPDATE users SET name = $2 WHERE id = $1 RETURNING ${USER_COLUMNS}`,
    [userId, clean],
  );
  return c.json(profile(user!));
});

auth.post('/password', async (c) => {
  const userId = await currentUser(c);
  const r = await readBody(c.req.raw);
  const currentPassword = r.str('currentPassword');
  const newPassword = r.str('newPassword');
  r.notBlank('currentPassword', currentPassword, 'Informe a senha atual.');
  const violation = passwordViolation(newPassword);
  if (violation) r.fail('newPassword', violation);
  r.check();
  const user = await loadUser(db, userId);
  if (user.suspended_at || user.deletion_requested_at) {
    throw new ApiError('UNAUTHORIZED', 'Sessão expirada.');
  }
  if (!(await passwordMatches(currentPassword!, user.password_hash))) {
    throw invalidField('currentPassword', 'A senha atual está incorreta.');
  }
  if (await passwordMatches(newPassword!, user.password_hash)) {
    throw invalidField('newPassword', 'A nova senha deve ser diferente da atual.');
  }
  const hash = await hashPassword(newPassword!);
  const session = await tx(async (client) => {
    const updated = await one<{ id: number; token_version: number }>(
      client,
      `UPDATE users SET password_hash = $2, token_version = token_version + 1 WHERE id = $1
       RETURNING id, token_version`,
      [userId, hash],
    );
    await revokeAllOfUser(client, userId, 'USER');
    return newSession(client, c, updated!);
  });
  return c.json(respondSession(c, session));
});

auth.post('/notices/:id/dismiss', async (c) => {
  const userId = await currentUser(c);
  const id = Number(c.req.param('id'));
  const result = await db.query(
    `UPDATE user_notices SET dismissed_at = COALESCE(dismissed_at, now())
     WHERE id = $1 AND user_id = $2`,
    [Number.isSafeInteger(id) ? id : -1, userId],
  );
  if (result.rowCount === 0) throw notFound('Aviso não encontrado.');
  return c.body(null, 204);
});

auth.post('/account-deletion', async (c) => {
  const userId = await currentUser(c);
  const r = await readBody(c.req.raw);
  const password = r.str('password');
  r.notBlank('password', password, 'Informe a senha.');
  r.check();
  const date = await tx(async (client) => {
    const user = await one<UserRow>(
      client,
      `SELECT ${USER_COLUMNS} FROM users WHERE id = $1 FOR UPDATE`,
      [userId],
    );
    if (!user || !(await passwordMatches(password!, user.password_hash))) {
      throw invalidCredentials();
    }
    if (user.role === 'ROOT') {
      throw new ApiError('ROOT_PROTECTED', 'O administrador raiz não pode excluir a própria conta.');
    }
    if (user.role === 'ADMIN' && !user.suspended_at && !user.deletion_requested_at) {
      const others = await one<{ n: number }>(
        client,
        `SELECT count(*) AS n FROM users WHERE id <> $1 AND role <> 'USER'
         AND suspended_at IS NULL AND deletion_requested_at IS NULL`,
        [userId],
      );
      if (!others || others.n === 0) {
        throw new ApiError(
          'LAST_ADMIN',
          'Não é possível concluir: o sistema ficaria sem nenhum administrador ativo.',
        );
      }
    }
    const now = new Date();
    const due = new Date(now.getTime() + DELETION_GRACE_MS);
    const request = await one<{ id: number }>(
      client,
      `INSERT INTO account_deletion_requests (user_id, target_ref, origin, mode, grace_days,
         requested_at, due_at, status, notice_state)
       VALUES ($1, $2, 'USER', 'GRACE', 30, $3, $4, 'SCHEDULED', 'NOT_APPLICABLE') RETURNING id`,
      [userId, userRef(userId), now, due],
    );
    await client.query(
      `UPDATE users SET deletion_requested_at = $2, deletion_due_at = $3, deletion_origin = 'USER',
         deletion_request_id = $4, token_version = token_version + 1 WHERE id = $1`,
      [userId, now, due, request!.id],
    );
    await revokeAllOfUser(client, userId, 'USER');
    return dateInZone(due);
  });
  return c.json({ deletionDate: date }, 202);
});

auth.post('/account-deletion/cancel', async (c) => {
  const r = await readBody(c.req.raw);
  const email = r.str('email');
  const password = r.str('password');
  r.notBlank('email', email, 'Informe o e-mail.');
  r.notBlank('password', password, 'Informe a senha.');
  r.check();
  const params = await systemParams();
  if (params.maintenance) throw maintenanceError(params.message);
  const ip = clientIp(c.req.raw.headers);
  await loginLimit(email!, ip);
  await tx(async (client) => {
    const user = await one<UserRow>(
      client,
      `SELECT ${USER_COLUMNS} FROM users WHERE lower(email) = lower($1) FOR UPDATE`,
      [email!.trim()],
    );
    if (!user || !(await passwordMatches(password!, user.password_hash))) {
      await recordLoginFailure(email!, ip);
      throw invalidCredentials();
    }
    await recordLoginSuccess(email!);
    if (user.suspended_at) throw accountSuspended();
    if (!user.deletion_requested_at) {
      throw new ApiError('NO_PENDING_DELETION', 'Não há exclusão pendente nesta conta.');
    }
    if (user.deletion_origin === 'ADMIN') {
      throw new ApiError(
        'ADMIN_DECISION_LOCKED',
        'A exclusão desta conta foi decidida pela administração e não pode ser cancelada.',
      ).with('supportHint', 'Entre em contato com o suporte para saber mais.');
    }
    if (user.deletion_request_id !== null) {
      await client.query(
        `UPDATE account_deletion_requests SET status = 'CANCELED', canceled_at = now()
         WHERE id = $1 AND status = 'SCHEDULED'`,
        [user.deletion_request_id],
      );
    }
    await client.query(
      `UPDATE users SET deletion_requested_at = NULL, deletion_due_at = NULL, deletion_origin = NULL,
         deletion_request_id = NULL, token_version = token_version + 1 WHERE id = $1`,
      [user.id],
    );
  });
  return c.body(null, 204);
});

// Convites são criados pelo painel administrativo, que ainda não foi migrado.
auth.get('/invitations/:token', () => {
  throw new ApiError('INVITATION_EXPIRED', 'Este convite é inválido ou expirou.');
});
auth.post('/invitations/:token/accept', () => {
  throw new ApiError('INVITATION_EXPIRED', 'Este convite é inválido ou expirou.');
});

