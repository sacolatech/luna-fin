import { regionOf } from '../brazil.js';
import { Hono } from 'hono';
import {
  auditDetail,
  decodeCursor,
  encodeCursor,
  hasNul,
  listAudit,
  pageLimit,
  reasonInvalid,
  recentByTarget,
  record,
  recordAttempt,
  recordRefusal,
  type AuditAction,
  type AuditEntry,
} from '../admin/audit.js';
import { clearParamsCache, type Ctx, type Env, type Role } from '../context.js';
import { db, one, rows, tx, type Db } from '../db.js';
import { ApiError, invalidField, notFound, validation, type ErrorCode } from '../errors.js';
import {
  ACCESS_TTL_SECONDS,
  REFRESH_TTL_MS,
  anonymousLabel,
  clearLoginLock,
  loginLockedUntil,
  loginWaitSeconds,
  passwordMatches,
  pseudoRef,
  recordLoginFailure,
  requestOrigin,
  revokeAllOfUser,
  revokeFamily,
  userRef,
} from '../security.js';
import { readBody, type Reader } from '../validate.js';

// Painel administrativo (/admin/**), portado da versão Java. O envio de e-mail não está
// configurado nesta implantação: as ações que dependem dele respondem como a versão Java sem SMTP
// (falha de envio, nada é alterado) e os avisos de exclusão ficam como comunicações pendentes.

export const admin = new Hono<Env>();

const MAIL_NOT_CONFIGURED = 'NOT_CONFIGURED';

// ---- acesso e limites --------------------------------------------------------------------

const UNAUTHORIZED = () => new ApiError('UNAUTHORIZED', 'Autenticação necessária ou expirada.');
const FORBIDDEN = () => new ApiError('FORBIDDEN', 'Acesso negado.');

function normalizeRoute(path: string): string {
  const route =
    path
      .replace(/^\/api\/v1/, '')
      .split('/')
      .filter((s) => s !== '')
      .map((s) =>
        /^\d+$/.test(s) || /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s)
          ? '{id}'
          : /^[A-Za-z0-9_.-]{1,40}$/.test(s)
            ? s
            : '{?}',
      )
      .map((s) => '/' + s)
      .join('') || '/';
  return route.slice(0, 60);
}

const windows = new Map<string, number[]>();

function secondsUntilFree(key: string, limit: number, windowMs: number, now: number): number {
  const list = (windows.get(key) ?? []).filter((t) => now - t < windowMs);
  windows.set(key, list);
  if (list.length < limit) return 0;
  return Math.max(1, Math.ceil((list[list.length - limit] + windowMs - now) / 1000));
}

function hit(key: string): void {
  const list = windows.get(key) ?? [];
  list.push(Date.now());
  windows.set(key, list);
}

const MINUTE = 60_000;
// Multiplica os limites do painel (só para testes locais; em produção fica 1).
const RATE_FACTOR = Math.max(1, Number(process.env.ADMIN_RATE_FACTOR ?? 1) || 1);
const DESTRUCTIVE = [
  /^PUT \/admin\/users\/[^/]+\/role$/,
  /^DELETE \/admin\/users\/[^/]+\/sessions(\/[^/]+)?$/,
  /^POST \/admin\/users\/[^/]+\/suspend$/,
  /^POST \/admin\/users\/[^/]+\/password-reset\/force$/,
  /^POST \/admin\/users\/[^/]+\/deletion$/,
  /^POST \/admin\/sessions\/revoke-all$/,
];

admin.use('*', async (c, next) => {
  const userId = c.get('userId');
  const role = c.get('role');
  if (userId === null || role === 'USER') {
    const origin = requestOrigin(c.req.raw.headers);
    const anonymousWithToken = userId === null && c.req.header('authorization') !== undefined;
    if (!anonymousWithToken) {
      await recordAttempt(
        {
          action: 'ACCESS_DENIED',
          actorKind: userId === null ? 'VISITOR' : 'USER',
          actorUserId: userId,
          subject: normalizeRoute(c.req.path),
          refusalCode: userId === null ? 'UNAUTHORIZED' : 'FORBIDDEN',
          result: 'REFUSED',
        },
        origin,
        '/admin',
      );
    }
    throw userId === null ? UNAUTHORIZED() : FORBIDDEN();
  }
  const method = c.req.method;
  if (method !== 'GET' && method !== 'HEAD' && method !== 'OPTIONS') {
    const route = normalizeRoute(c.req.path);
    const destructive = DESTRUCTIVE.some((r) => r.test(`${method} ${c.req.path.replace(/^\/api\/v1/, '')}`));
    const now = Date.now();
    let wait = secondsUntilFree('m:' + userId, 30 * RATE_FACTOR, MINUTE, now);
    if (destructive) wait = Math.max(wait, secondsUntilFree('d:' + userId, 10 * RATE_FACTOR, 15 * MINUTE, now));
    if (wait > 0) {
      await recordAttempt(
        {
          action: 'ACCESS_DENIED',
          actorKind: 'ADMIN',
          actorUserId: userId,
          subject: route,
          refusalCode: 'TOO_MANY_REQUESTS',
          result: 'REFUSED',
        },
        requestOrigin(c.req.raw.headers),
        route,
      );
      throw new ApiError(
        'TOO_MANY_REQUESTS',
        'Muitas ações administrativas em pouco tempo. Aguarde e tente novamente.',
      ).header('Retry-After', String(wait));
    }
    hit('m:' + userId);
    if (destructive) hit('d:' + userId);
  }
  await next();
});

const actor = (c: Ctx) => ({ id: c.get('userId')!, role: c.get('role') as Role });

// ---- execução auditada -------------------------------------------------------------------

interface AuditCtx {
  action: AuditAction;
  target?: () => number | null;
  subject?: () => string | null;
  reason?: string | null;
  details?: () => AuditEntry['details'];
}

const REFUSAL_STATUSES = new Set([403, 404, 409, 422, 429]);

/** Executa a ação numa transação e registra o sucesso nela; recusas e falhas de envio ficam fora. */
async function run<T>(c: Ctx, ctx: AuditCtx, body: (client: Db) => Promise<T>): Promise<T> {
  const adminId = c.get('userId')!;
  const base = () => ({
    action: ctx.action,
    actorKind: 'ADMIN' as const,
    actorUserId: adminId,
    targetUserId: ctx.target?.() ?? null,
    subject: ctx.subject?.() ?? null,
  });
  try {
    if (hasNul(ctx.reason)) throw reasonInvalid();
    return await tx(async (client) => {
      const result = await body(client);
      await record(client, { ...base(), reasonText: ctx.reason ?? null, details: ctx.details?.() });
      return result;
    });
  } catch (error) {
    if (error instanceof ApiError) {
      const reasonText = hasNul(ctx.reason) ? null : (ctx.reason ?? null);
      if (REFUSAL_STATUSES.has(error.status)) {
        const entry: AuditEntry = {
          ...base(),
          reasonText,
          result: 'REFUSED',
          refusalCode: error.code,
        };
        if (error.code === 'NOT_FOUND') entry.targetUserId = null;
        if (error.code === 'REAUTH_FAILED') {
          const target = entry.targetUserId != null ? String(entry.targetUserId) : (entry.subject ?? '-');
          await recordAttempt(entry, requestOrigin(c.req.raw.headers), target);
        } else {
          await recordRefusal(entry);
        }
      } else if (error.code === 'MAIL_DELIVERY_FAILED') {
        await recordRefusal({ ...base(), reasonText, result: 'FAILED', refusalCode: error.code });
      }
    }
    throw error;
  }
}

// ---- política --------------------------------------------------------------------------

type PolicyAction =
  | 'GRANT_ADMIN'
  | 'REVOKE_ADMIN'
  | 'SUSPEND'
  | 'REACTIVATE'
  | 'REVOKE_SESSIONS'
  | 'REVOKE_OTHER_SESSION'
  | 'CLEAR_LOGIN_LOCK'
  | 'SEND_PASSWORD_RESET'
  | 'FORCE_PASSWORD_RESET'
  | 'DELETE_USER'
  | 'CANCEL_DELETION';

interface Subject {
  id: number;
  role: Role;
  active: boolean;
}

const SELF_REFUSED = new Set<PolicyAction>(['GRANT_ADMIN', 'REVOKE_ADMIN', 'SUSPEND', 'REVOKE_SESSIONS', 'DELETE_USER']);

function decide(action: PolicyAction, a: Subject, t: Subject, otherAdmins: number): ErrorCode | null {
  if (t.role === 'ROOT' && action !== 'SEND_PASSWORD_RESET') return 'ROOT_PROTECTED';
  if (a.id === t.id && SELF_REFUSED.has(action)) return 'SELF_ACTION_FORBIDDEN';
  if (action === 'GRANT_ADMIN' && t.role === 'USER' && !t.active) return 'ACCOUNT_NOT_USABLE';
  if ((action === 'SEND_PASSWORD_RESET' || action === 'FORCE_PASSWORD_RESET') && !t.active) {
    return 'ACCOUNT_NOT_USABLE';
  }
  if (changesAdminSet(action, t) && otherAdmins < 1) return 'LAST_ADMIN';
  return null;
}

const changesAdminSet = (action: PolicyAction, t: Subject) =>
  (action === 'REVOKE_ADMIN' || action === 'SUSPEND' || action === 'DELETE_USER') &&
  t.role === 'ADMIN' &&
  t.active;

function policyError(action: PolicyAction, code: ErrorCode): ApiError {
  const messages: Partial<Record<ErrorCode, string>> = {
    ROOT_PROTECTED: 'O administrador raiz não pode ser alterado pelo painel.',
    SELF_ACTION_FORBIDDEN: 'Esta ação não pode ser aplicada à própria conta.',
    ACCOUNT_NOT_USABLE:
      action === 'GRANT_ADMIN'
        ? 'A conta precisa estar ativa para receber o perfil.'
        : 'A conta está suspensa ou aguardando exclusão e não pode receber esta ação.',
    LAST_ADMIN: 'O sistema precisa manter ao menos um administrador ativo.',
  };
  return new ApiError(code, messages[code] ?? 'Operação não permitida.');
}

async function enforce(client: Db, action: PolicyAction, a: Subject, t: Subject): Promise<void> {
  const first = decide(action, a, t, Number.MAX_SAFE_INTEGER);
  if (first) throw policyError(action, first);
  if (changesAdminSet(action, t)) {
    await client.query(`SELECT pg_advisory_xact_lock(hashtext('gefinc.admin-set'))`);
    const others = await one<{ n: number }>(
      client,
      `SELECT count(*) AS n FROM users WHERE id <> $1 AND role <> 'USER'
         AND suspended_at IS NULL AND deletion_requested_at IS NULL`,
      [t.id],
    );
    const second = decide(action, a, t, others!.n);
    if (second) throw policyError(action, second);
  }
}

// ---- usuários ----------------------------------------------------------------------------

interface UserRow {
  id: number;
  email: string;
  name: string | null;
  phone: string | null;
  cep: string | null;
  city: string | null;
  state: string | null;
  created_at: Date;
  last_access_at: Date | null;
  role: Role;
  suspended_at: Date | null;
  deletion_requested_at: Date | null;
  deletion_due_at: Date | null;
  deletion_origin: string | null;
  deletion_request_id: number | null;
  token_version: number;
}

const USER_COLUMNS = `id, email, name, phone, cep, city, state, created_at, last_access_at, role, suspended_at,
  deletion_requested_at, deletion_due_at, deletion_origin, deletion_request_id, token_version`;

const isActive = (u: UserRow) => u.suspended_at === null && u.deletion_requested_at === null;
const subjectOf = (u: UserRow): Subject => ({ id: u.id, role: u.role, active: isActive(u) });
const userNotFound = () => notFound('Usuário não encontrado.');

async function lockUser(client: Db, id: number): Promise<UserRow> {
  const u = await one<UserRow>(client, `SELECT ${USER_COLUMNS} FROM users WHERE id = $1 FOR UPDATE`, [id]);
  if (!u) throw userNotFound();
  return u;
}

function userId(raw: string): number {
  if (!/^-?\d+$/.test(raw)) throw new ApiError('BAD_REQUEST', 'Parâmetro ausente ou inválido.');
  return Number(raw);
}

function intParam(raw: string | undefined): number | null {
  if (raw === undefined || raw === '') return null;
  if (!/^-?\d+$/.test(raw)) throw new ApiError('BAD_REQUEST', 'Parâmetro ausente ou inválido.');
  return Number(raw);
}

const STATUS_FILTERS: Record<string, string> = {
  ACTIVE: 'u.suspended_at IS NULL AND u.deletion_requested_at IS NULL',
  SUSPENDED: 'u.suspended_at IS NOT NULL',
  DELETION_PENDING: 'u.deletion_requested_at IS NOT NULL',
  ADMIN: `u.role <> 'USER'`,
};

const MATCH = (n: number) =>
  `(lower(unaccent(u.email)) LIKE '%' || replace(replace(replace(lower(unaccent($${n}::text)), '\\', '\\\\'), '%', '\\%'), '_', '\\_') || '%' ESCAPE '\\'
    OR lower(unaccent(coalesce(u.city, ''))) LIKE '%' || lower(unaccent($${n}::text)) || '%'
    OR (regexp_replace($${n}::text, '\D', '', 'g') <> '' AND coalesce(u.phone, '') LIKE '%' || regexp_replace($${n}::text, '\D', '', 'g') || '%')
    OR lower(unaccent(coalesce(u.name, ''))) LIKE '%' || replace(replace(replace(lower(unaccent($${n}::text)), '\\', '\\\\'), '%', '\\%'), '_', '\\_') || '%' ESCAPE '\\')`;

admin.get('/users', async (c) => {
  const q = c.req.query();
  const invalid = validation();
  const text = q.q === undefined || q.q.trim() === '' ? null : q.q.trim();
  if (text !== null && text.length > 100) invalid.field('q', 'A busca aceita até 100 caracteres.');
  else if (hasNul(text)) invalid.field('q', 'A busca contém caracteres inválidos.');
  const status = q.status && q.status.trim() !== '' ? q.status : null;
  if (status !== null && !(status in STATUS_FILTERS)) invalid.field('status', 'Situação inválida.');
  let sortColumn = 'u.created_at';
  if (q.sort && q.sort.trim() !== '') {
    if (q.sort === 'lastAccessAt') sortColumn = 'u.last_access_at';
    else if (q.sort !== 'createdAt') invalid.field('sort', 'Ordenação inválida.');
  }
  let ascending = false;
  if (q.dir && q.dir.trim() !== '') {
    if (q.dir === 'asc') ascending = true;
    else if (q.dir !== 'desc') invalid.field('dir', 'Direção inválida.');
  }
  const page = intParam(q.page) ?? 0;
  if (page < 0) invalid.field('page', 'A página não pode ser negativa.');
  const size = intParam(q.size) ?? 25;
  if (size < 1 || size > 100) invalid.field('size', 'O tamanho da página vai de 1 a 100.');
  if (invalid.errors.length > 0) throw invalid;

  const args: unknown[] = [];
  let filter = 'TRUE';
  if (text !== null) {
    args.push(text);
    filter += ' AND ' + MATCH(1);
  }
  const counts = await one<{ total: number; active: number; suspended: number; deletion_pending: number; admin: number }>(
    db,
    `SELECT count(*) AS total,
       count(*) FILTER (WHERE u.suspended_at IS NULL AND u.deletion_requested_at IS NULL) AS active,
       count(*) FILTER (WHERE u.suspended_at IS NOT NULL) AS suspended,
       count(*) FILTER (WHERE u.deletion_requested_at IS NOT NULL) AS deletion_pending,
       count(*) FILTER (WHERE u.role <> 'USER') AS admin
     FROM users u WHERE ${filter}`,
    args,
  );
  const dir = ascending ? 'ASC' : 'DESC';
  const list = await rows<UserRow>(
    db,
    `SELECT u.id, u.email, u.name, u.phone, u.cep, u.city, u.state, u.created_at, u.last_access_at, u.role, u.suspended_at,
            u.deletion_requested_at
     FROM users u WHERE ${filter}${status ? ' AND ' + STATUS_FILTERS[status] : ''}
     ORDER BY ${sortColumn} ${dir} NULLS LAST, u.id ${dir}
     LIMIT $${args.length + 1} OFFSET $${args.length + 2}`,
    [...args, size, page * size],
  );
  const byStatus = {
    active: counts!.active,
    suspended: counts!.suspended,
    deletionPending: counts!.deletion_pending,
    admin: counts!.admin,
  };
  const total =
    status === null
      ? counts!.total
      : { ACTIVE: byStatus.active, SUSPENDED: byStatus.suspended, DELETION_PENDING: byStatus.deletionPending, ADMIN: byStatus.admin }[status]!;
  return c.json({
    content: list.map((u) => ({
      id: u.id,
      email: u.email,
      name: u.name,
      phone: u.phone,
      cep: u.cep,
      city: u.city,
      state: u.state,
      region: regionOf(u.state),
      createdAt: u.created_at,
      lastAccessAt: u.last_access_at,
      role: u.role,
      suspended: u.suspended_at !== null,
      deletionPending: u.deletion_requested_at !== null,
    })),
    page,
    size,
    totalElements: total,
    counts: byStatus,
  });
});

async function readUser(client: Db, id: number) {
  const u = await one<UserRow>(client, `SELECT ${USER_COLUMNS} FROM users WHERE id = $1`, [id]);
  if (!u) throw userNotFound();
  const locked = await loginLockedUntil(u.email);
  let deletion = null;
  if (u.deletion_requested_at) {
    const req = u.deletion_request_id
      ? await one<{ reason_name: string | null; notice_state: string }>(
          client,
          'SELECT reason_name, notice_state FROM account_deletion_requests WHERE id = $1',
          [u.deletion_request_id],
        )
      : null;
    deletion = {
      origin: u.deletion_origin,
      requestedAt: u.deletion_requested_at,
      dueAt: u.deletion_due_at,
      reasonName: req?.reason_name ?? null,
      noticeState: req?.notice_state ?? null,
    };
  }
  const pending = await one<{ new_email: string; expires_at: Date; attempts: number }>(
    client,
    `SELECT new_email, expires_at, attempts FROM pending_email_changes
     WHERE user_id = $1 AND status = 'PENDING' AND expires_at >= now()`,
    [id],
  );
  const sessions = await one<{ n: number }>(
    client,
    'SELECT count(*) AS n FROM auth_sessions WHERE user_id = $1 AND revoked_at IS NULL AND expires_at > now()',
    [id],
  );
  return {
    id: u.id,
    email: u.email,
    name: u.name,
    phone: u.phone,
    cep: u.cep,
    city: u.city,
    state: u.state,
    region: regionOf(u.state),
    createdAt: u.created_at,
    lastAccessAt: u.last_access_at,
    role: u.role,
    suspended: u.suspended_at !== null,
    deletionPending: u.deletion_requested_at !== null,
    openSessions: sessions!.n,
    loginLock: locked ? { lockedUntil: locked } : null,
    deletion,
    pendingEmailChange: pending
      ? { newEmail: pending.new_email, expiresAt: pending.expires_at, attemptsLeft: Math.max(0, 5 - pending.attempts) }
      : null,
    protected: u.role === 'ROOT',
    recentActions: await recentByTarget(id, 20),
  };
}

admin.get('/users/:userId', async (c) => {
  const id = userId(c.req.param('userId'));
  return c.json(await run(c, { action: 'USER_DETAIL_OPENED', target: () => id }, (client) => readUser(client, id)));
});

admin.patch('/users/:userId', async (c) => {
  const id = userId(c.req.param('userId'));
  const body = await readBody(c.req.raw);
  const name = body.str('name');
  if (name !== null && [...name].length > 80) throw invalidField('name', 'O nome pode ter no máximo 80 caracteres.');
  if (hasNul(name)) throw invalidField('name', 'O nome contém caracteres inválidos.');
  let oldName: string | null = null;
  const detail = await run(
    c,
    {
      action: 'USER_RENAMED',
      target: () => id,
      details: (): Record<string, string> => {
        const old = oldName as string | null;
        return old && old.trim() !== '' ? { oldNameRef: pseudoRef('NAME', old.trim()) } : {};
      },
    },
    async (client) => {
      const u = await lockUser(client, id);
      oldName = u.name;
      const clean = name === null || name.trim() === '' ? null : name.trim();
      await client.query('UPDATE users SET name = $2 WHERE id = $1', [id, clean]);
      return readUser(client, id);
    },
  );
  return c.json(detail);
});

// ---- reautenticação (senha do próprio administrador) -----------------------------------

async function reauthenticate(c: Ctx, password: string | null): Promise<void> {
  const adminId = c.get('userId')!;
  const creds = await one<{ email: string; password_hash: string }>(
    db,
    'SELECT email, password_hash FROM users WHERE id = $1',
    [adminId],
  );
  if (!creds) throw new ApiError('REAUTH_FAILED', 'Senha incorreta.');
  const origin = requestOrigin(c.req.raw.headers);
  const ip = origin.ip ?? 'unknown';
  const wait = await loginWaitSeconds(creds.email, ip);
  if (wait > 0) {
    throw new ApiError(
      'TOO_MANY_REQUESTS',
      'Muitas tentativas de login. Aguarde alguns minutos e tente novamente.',
    ).header('Retry-After', String(wait));
  }
  const key = 'r:' + adminId;
  if (password === null || !(await passwordMatches(password, creds.password_hash))) {
    await recordLoginFailure(creds.email, ip);
    hit(key);
    if (secondsUntilFree(key, 5, 15 * MINUTE, Date.now()) > 0) {
      const sid = c.get('sessionId');
      if (sid) await revokeFamily(db, sid, 'SYSTEM');
      windows.delete(key);
    }
    throw new ApiError('REAUTH_FAILED', 'Senha incorreta.');
  }
  windows.delete(key);
}

// ---- perfil de administrador -------------------------------------------------------------

admin.put('/users/:userId/role', async (c) => {
  const id = userId(c.req.param('userId'));
  const body = await readBody(c.req.raw);
  const requestedRaw = body.str('role');
  const password = body.str('password');
  const requested = requestedRaw === 'USER' || requestedRaw === 'ADMIN' ? requestedRaw : null;
  const grant = requested !== 'USER';
  let before: string | null = null;
  let after: string | null = null;
  await run(
    c,
    {
      action: grant ? 'ROLE_GRANTED' : 'ROLE_REVOKED',
      target: () => id,
      details: () => ({ from: before!, to: after! }),
    },
    async (client) => {
      if (requested === null) {
        throw invalidField('role', requestedRaw === null ? 'Informe o perfil.' : 'Perfil inválido.');
      }
      await reauthenticate(c, password);
      const me = await one<UserRow>(client, `SELECT ${USER_COLUMNS} FROM users WHERE id = $1`, [actor(c).id]);
      if (!me || me.role === 'USER' || !isActive(me)) throw FORBIDDEN();
      const target = await lockUser(client, id);
      before = target.role;
      await enforce(client, grant ? 'GRANT_ADMIN' : 'REVOKE_ADMIN', subjectOf(me), subjectOf(target));
      if (grant) {
        await client.query(`UPDATE users SET role = 'ADMIN' WHERE id = $1`, [id]);
        after = 'ADMIN';
      } else {
        if (target.role === 'ADMIN') {
          await revokeAllOfUser(client, id, 'ADMIN');
          await client.query('UPDATE users SET token_version = token_version + 1 WHERE id = $1', [id]);
        }
        await client.query(`UPDATE users SET role = 'USER' WHERE id = $1`, [id]);
        after = 'USER';
      }
    },
  );
  return c.body(null, 204);
});

// ---- sessões -----------------------------------------------------------------------------

admin.get('/users/:userId/sessions', async (c) => {
  const id = userId(c.req.param('userId'));
  if (!(await one(db, 'SELECT 1 FROM users WHERE id = $1', [id]))) throw userNotFound();
  const mine = c.get('sessionId');
  const list = await rows<{ id: string; created_at: Date; last_used_at: Date | null; client_ip: string | null; device_label: string | null }>(
    db,
    `SELECT id, created_at, last_used_at, client_ip, device_label FROM auth_sessions
     WHERE user_id = $1 AND revoked_at IS NULL AND expires_at > now()
     ORDER BY created_at DESC, id DESC`,
    [id],
  );
  return c.json(
    list.map((s) => ({
      id: s.id,
      startedAt: s.created_at,
      lastUsedAt: s.last_used_at,
      ip: s.client_ip,
      device: s.device_label,
      current: s.id === mine,
    })),
  );
});

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

admin.delete('/users/:userId/sessions/:sessionId', async (c) => {
  const id = userId(c.req.param('userId'));
  const raw = c.req.param('sessionId');
  const sessionId = UUID.test(raw) ? raw.toLowerCase() : null;
  const isCurrent = sessionId !== null && sessionId === c.get('sessionId');
  const a = actor(c);
  await run(c, { action: 'SESSION_REVOKED', target: () => id, subject: () => sessionId }, async (client) => {
    const target = await lockUser(client, id);
    await enforce(
      client,
      a.id === id && isCurrent ? 'REVOKE_SESSIONS' : 'REVOKE_OTHER_SESSION',
      { id: a.id, role: a.role, active: true },
      subjectOf(target),
    );
    if (
      sessionId === null ||
      !(await one(client, 'SELECT 1 FROM auth_sessions WHERE id = $1 AND user_id = $2', [sessionId, id]))
    ) {
      throw notFound('Sessão não encontrada.');
    }
    await revokeFamily(client, sessionId, 'ADMIN');
  });
  return c.body(null, 204);
});

admin.delete('/users/:userId/sessions', async (c) => {
  const id = userId(c.req.param('userId'));
  const a = actor(c);
  let count = 0;
  await run(c, { action: 'SESSIONS_REVOKED_ALL', target: () => id, details: () => ({ count }) }, async (client) => {
    const target = await lockUser(client, id);
    await enforce(client, 'REVOKE_SESSIONS', { id: a.id, role: a.role, active: true }, subjectOf(target));
    count = (await one<{ n: number }>(
      client,
      'SELECT count(*) AS n FROM auth_sessions WHERE user_id = $1 AND revoked_at IS NULL AND expires_at > now()',
      [id],
    ))!.n;
    await revokeAllOfUser(client, id, 'ADMIN');
    await client.query('UPDATE users SET token_version = token_version + 1 WHERE id = $1', [id]);
  });
  return c.body(null, 204);
});

admin.post('/sessions/revoke-all', async (c) => {
  const body = await readBody(c.req.raw);
  const password = body.str('password');
  const confirmWord = body.str('confirmWord');
  const a = actor(c);
  const mine = c.get('sessionId');
  let count = 0;
  await run(c, { action: 'SYSTEM_SESSIONS_REVOKED', details: () => ({ count }) }, async (client) => {
    await reauthenticate(c, password);
    if (confirmWord !== 'ENCERRAR') {
      throw new ApiError('INVALID_CONFIRMATION', 'Palavra de confirmação inválida.');
    }
    const scope = `revoked_at IS NULL AND ($1::uuid IS NULL OR %ID% <> $1::uuid)
      AND user_id NOT IN (SELECT id FROM users WHERE role = 'ROOT')`;
    count = (await one<{ n: number }>(
      client,
      `SELECT count(*) AS n FROM auth_sessions WHERE expires_at > now() AND ${scope.replace('%ID%', 'id')}`,
      [mine],
    ))!.n;
    await client.query(
      `UPDATE auth_sessions SET revoked_at = now(), revoked_by = 'ADMIN' WHERE ${scope.replace('%ID%', 'id')}`,
      [mine],
    );
    await client.query(
      `UPDATE refresh_tokens SET revoked_at = now() WHERE ${scope.replace('%ID%', 'family_id')}`,
      [mine],
    );
    await client.query(
      `UPDATE users SET token_version = token_version + 1 WHERE role <> 'ROOT' AND id <> $1`,
      [a.id],
    );
  });
  return c.json({ revoked: count });
});

// ---- suspensão, reativação e bloqueio de login ------------------------------------------

admin.post('/users/:userId/suspend', async (c) => {
  const id = userId(c.req.param('userId'));
  const body = await readBody(c.req.raw);
  const text = (body.str('reason') ?? '').trim();
  const reason = text !== '' && [...text].length <= 500 ? text : null;
  const a = actor(c);
  await run(c, { action: 'USER_SUSPENDED', target: () => id, reason }, async (client) => {
    if (reason === null) {
      throw invalidField('reason', 'Informe o motivo da suspensão (de 1 a 500 caracteres).');
    }
    const target = await lockUser(client, id);
    await enforce(client, 'SUSPEND', { id: a.id, role: a.role, active: true }, subjectOf(target));
    await revokeAllOfUser(client, id, 'ADMIN');
    await client.query('UPDATE users SET suspended_at = COALESCE(suspended_at, now()) WHERE id = $1', [id]);
  });
  return c.body(null, 204);
});

admin.post('/users/:userId/reactivate', async (c) => {
  const id = userId(c.req.param('userId'));
  const a = actor(c);
  await run(c, { action: 'USER_REACTIVATED', target: () => id }, async (client) => {
    const target = await lockUser(client, id);
    await enforce(client, 'REACTIVATE', { id: a.id, role: a.role, active: true }, subjectOf(target));
    await client.query('UPDATE users SET suspended_at = NULL WHERE id = $1', [id]);
  });
  return c.body(null, 204);
});

admin.delete('/users/:userId/login-lock', async (c) => {
  const id = userId(c.req.param('userId'));
  const a = actor(c);
  await run(c, { action: 'LOGIN_LOCK_CLEARED', target: () => id }, async (client) => {
    const target = await lockUser(client, id);
    await enforce(client, 'CLEAR_LOGIN_LOCK', { id: a.id, role: a.role, active: true }, subjectOf(target));
    await clearLoginLock(target.email);
  });
  return c.body(null, 204);
});

// ---- redefinição de senha (depende de e-mail) -------------------------------------------

const mailLimit = (targetId: number, what: string) => {
  const wait = secondsUntilFree('t:' + targetId, 3, 60 * MINUTE, Date.now());
  if (wait > 0) {
    throw new ApiError(
      'TOO_MANY_REQUESTS',
      `Limite de 3 envios de ${what} por hora para este usuário atingido. Aguarde antes de tentar novamente.`,
    ).header('Retry-After', String(wait));
  }
};

const resetMailFailed = () =>
  new ApiError(
    'MAIL_DELIVERY_FAILED',
    'Não foi possível enviar o e-mail de redefinição. Nenhuma alteração foi aplicada.',
  );

admin.post('/users/:userId/password-reset/send', async (c) => {
  const id = userId(c.req.param('userId'));
  const a = actor(c);
  await run(c, { action: 'PASSWORD_RESET_SENT', target: () => id }, async (client) => {
    const target = await lockUser(client, id);
    await enforce(client, 'SEND_PASSWORD_RESET', { id: a.id, role: a.role, active: true }, subjectOf(target));
    mailLimit(id, 'redefinição');
    await recordDelivery('PASSWORD_RESET', target);
    throw resetMailFailed();
  });
  return c.body(null, 202);
});

admin.post('/users/:userId/password-reset/force', async (c) => {
  const id = userId(c.req.param('userId'));
  const body = await readBody(c.req.raw, true);
  const password = body.str('password');
  const a = actor(c);
  await run(c, { action: 'PASSWORD_RESET_FORCED', target: () => id }, async (client) => {
    if (hasNul(password)) throw invalidField('password', 'A senha contém caracteres inválidos.');
    await reauthenticate(c, password);
    const target = await lockUser(client, id);
    await enforce(client, 'FORCE_PASSWORD_RESET', { id: a.id, role: a.role, active: true }, subjectOf(target));
    mailLimit(id, 'redefinição');
    await recordDelivery('PASSWORD_RESET', target);
    throw resetMailFailed();
  });
  return c.body(null, 202);
});

/** Histórico de envio (fora da transação, como na versão Java): falha por falta de configuração. */
async function recordDelivery(kind: string, target: { id: number; email: string } | null, email?: string) {
  const recipient = email ?? target?.email ?? '';
  try {
    await db.query(
      `INSERT INTO email_deliveries (created_at, kind, recipient_email, recipient_ref, user_id, status,
                                     failure_reason, attempts)
       VALUES (now(), $1, $2, $3, $4, 'FAILED', $5, 0)`,
      [kind, recipient, pseudoRef('EMAIL', recipient.trim().toLowerCase()), target?.id ?? null, MAIL_NOT_CONFIGURED],
    );
  } catch {
    // o histórico é só informativo
  }
}

// ---- troca de e-mail (depende de e-mail) ------------------------------------------------

const EMAIL = /^[^\s@]+@[^\s@]+$/;
const rootProtected = () => new ApiError('ROOT_PROTECTED', 'Administrador raiz protegido.');

admin.post('/users/:userId/email-change', async (c) => {
  const id = userId(c.req.param('userId'));
  const body = await readBody(c.req.raw);
  const raw = body.str('newEmail');
  body.notBlank('newEmail', raw, 'Informe o novo endereço de e-mail.');
  if (raw !== null && raw.trim() !== '' && !EMAIL.test(raw.trim())) body.fail('newEmail', 'Endereço de e-mail inválido.');
  body.maxLen('newEmail', raw, 254, 'O e-mail pode ter no máximo 254 caracteres.');
  body.check();
  const email = raw!.trim().toLowerCase();
  await run(c, { action: 'EMAIL_CHANGE_REQUESTED', target: () => id }, async (client) => {
    const target = await lockUser(client, id);
    if (target.role === 'ROOT') throw rootProtected();
    const taken = () => new ApiError('EMAIL_ALREADY_REGISTERED', 'Este e-mail já está cadastrado.');
    if (email === target.email.toLowerCase()) throw taken();
    if (await one(client, 'SELECT 1 FROM users WHERE lower(email) = $1', [email])) throw taken();
    if (
      await one(
        client,
        `SELECT 1 FROM pending_email_changes WHERE lower(new_email) = $1 AND status = 'PENDING' AND user_id <> $2`,
        [email, id],
      )
    ) {
      throw new ApiError('EMAIL_ALREADY_REGISTERED', 'Este e-mail já está em uso.');
    }
    mailLimit(id, 'troca de e-mail');
    await recordDelivery('EMAIL_CHANGE_CODE', target, email);
    throw new ApiError(
      'MAIL_DELIVERY_FAILED',
      'Não foi possível enviar o código de confirmação. Nenhuma alteração foi aplicada.',
    );
  });
  return c.body(null, 202);
});

async function emailCodeInvalid(c: Ctx, id: number, message: string): Promise<ApiError> {
  await recordRefusal({
    action: 'EMAIL_CHANGE_FAILED',
    actorKind: 'ADMIN',
    actorUserId: c.get('userId'),
    targetUserId: id,
    result: 'REFUSED',
    refusalCode: 'EMAIL_CHANGE_CODE_INVALID',
  });
  return new ApiError('EMAIL_CHANGE_CODE_INVALID', message);
}

admin.post('/users/:userId/email-change/confirm', async (c) => {
  const id = userId(c.req.param('userId'));
  const body = await readBody(c.req.raw);
  const raw = body.str('code');
  body.notBlank('code', raw, 'Informe o código de confirmação.');
  if (raw !== null && raw.trim() !== '' && !/^\d{6}$/.test(raw)) {
    body.fail('code', 'O código de confirmação deve ter 6 dígitos.');
  }
  body.check();
  const code = raw!.trim();
  const target = await one<UserRow>(db, `SELECT ${USER_COLUMNS} FROM users WHERE id = $1`, [id]);
  if (!target) throw userNotFound();
  if (target.role === 'ROOT') {
    await recordRefusal({
      action: 'EMAIL_CHANGE_CONFIRMED',
      actorKind: 'ADMIN',
      actorUserId: c.get('userId'),
      targetUserId: id,
      result: 'REFUSED',
      refusalCode: 'ROOT_PROTECTED',
    });
    throw rootProtected();
  }
  const pending = await one<{ id: number; code_hash: string | null; expires_at: Date }>(
    db,
    `SELECT id, code_hash, expires_at FROM pending_email_changes WHERE user_id = $1 AND status = 'PENDING'`,
    [id],
  );
  if (!pending) throw await emailCodeInvalid(c, id, 'Código de confirmação inválido ou inexistente.');
  if (pending.expires_at < new Date()) {
    await db.query(
      `UPDATE pending_email_changes SET status = 'EXPIRED', new_email = NULL, code_hash = NULL, resolved_at = now() WHERE id = $1`,
      [pending.id],
    );
    throw await emailCodeInvalid(c, id, 'O código de confirmação expirou.');
  }
  if (pending.code_hash !== pseudoRef('CODE', `${pending.id}:${code}`)) {
    await db.query(
      `UPDATE pending_email_changes SET attempts = attempts + 1,
         status = CASE WHEN attempts + 1 >= 5 THEN 'INVALIDATED' ELSE status END,
         new_email = CASE WHEN attempts + 1 >= 5 THEN NULL ELSE new_email END,
         code_hash = CASE WHEN attempts + 1 >= 5 THEN NULL ELSE code_hash END,
         resolved_at = CASE WHEN attempts + 1 >= 5 THEN now() ELSE resolved_at END
       WHERE id = $1`,
      [pending.id],
    );
    throw await emailCodeInvalid(c, id, 'Código de confirmação incorreto.');
  }
  await tx(async (client) => {
    const locked = await lockUser(client, id);
    if (locked.role === 'ROOT') throw rootProtected();
    const p = await one<{ id: number; new_email: string }>(
      client,
      `SELECT id, new_email FROM pending_email_changes WHERE user_id = $1 AND status = 'PENDING' FOR UPDATE`,
      [id],
    );
    if (!p) throw await emailCodeInvalid(c, id, 'Código de confirmação inválido ou inexistente.');
    if (await one(client, 'SELECT 1 FROM users WHERE lower(email) = lower($1)', [p.new_email])) {
      throw new ApiError('EMAIL_ALREADY_REGISTERED', 'Este e-mail já está cadastrado.');
    }
    await client.query('UPDATE users SET email = $2 WHERE id = $1', [id, p.new_email]);
    await revokeAllOfUser(client, id, 'ADMIN');
    await client.query(
      `UPDATE pending_email_changes SET status = 'CONFIRMED', new_email = NULL, code_hash = NULL, resolved_at = now() WHERE id = $1`,
      [p.id],
    );
    await record(client, { action: 'EMAIL_CHANGE_CONFIRMED', actorUserId: c.get('userId'), targetUserId: id });
  });
  return c.body(null, 204);
});

admin.delete('/users/:userId/email-change', async (c) => {
  const id = userId(c.req.param('userId'));
  await run(c, { action: 'EMAIL_CHANGE_CANCELED', target: () => id }, async (client) => {
    const target = await lockUser(client, id);
    if (target.role === 'ROOT') throw rootProtected();
    await client.query(
      `UPDATE pending_email_changes SET status = 'CANCELED', new_email = NULL, code_hash = NULL, resolved_at = now()
       WHERE user_id = $1 AND status = 'PENDING'`,
      [id],
    );
  });
  return c.body(null, 204);
});

// ---- exclusão de contas -----------------------------------------------------------------

const DATE_BR = (d: Date) =>
  new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', year: 'numeric' }).format(d);

async function pendingNotice(
  client: Db,
  kind: 'DELETION_NOTICE' | 'CANCELLATION_NOTICE',
  requestId: number,
  user: { id: number; email: string },
): Promise<void> {
  await client.query(
    `INSERT INTO pending_communications (kind, deletion_request_id, user_id, target_ref, state,
                                         failure_reason, attempts, created_at)
     VALUES ($1, $2, $3, $4, 'PENDING', $5, 1, now())`,
    [kind, requestId, user.id, userRef(user.id), MAIL_NOT_CONFIGURED],
  );
}

/** Apaga a conta definitivamente (os dados financeiros saem em cascata no banco). */
async function erase(client: Db, user: UserRow, requestId: number | null, adminId: number, justification: string) {
  if (requestId !== null) {
    await client.query(
      `UPDATE account_deletion_requests SET status = 'EXECUTED', executed_at = now()
       WHERE id = $1 AND status = 'SCHEDULED'`,
      [requestId],
    );
  }
  await client.query(
    `UPDATE pending_communications SET retained_email = $2, retained_until = now() + interval '30 days'
     WHERE user_id = $1 AND state = 'PENDING'`,
    [user.id, user.email],
  );
  await client.query('UPDATE email_deliveries SET recipient_email = NULL WHERE user_id = $1', [user.id]);
  await client.query('DELETE FROM users WHERE id = $1', [user.id]);
  await record(client, {
    action: 'ACCOUNT_ERASED',
    actorUserId: adminId,
    targetUserId: user.id,
    reasonText: justification,
  });
}

admin.post('/users/:userId/deletion', async (c) => {
  const id = userId(c.req.param('userId'));
  const body = await readBody(c.req.raw);
  const reasonId = body.long('reasonId');
  const justificationRaw = body.str('justification');
  const modeRaw = body.str('mode');
  const days = body.long('days');
  const confirmEmail = body.str('confirmEmail');
  await reauthenticate(c, body.str('password'));
  if (justificationRaw === null || justificationRaw.trim() === '') {
    throw invalidField('justification', 'Informe a justificativa da exclusão.');
  }
  const justification = justificationRaw.trim();
  if ([...justification].length > 1000) {
    throw invalidField('justification', 'A justificativa deve ter no máximo 1000 caracteres.');
  }
  const mode = modeRaw?.toUpperCase();
  if (mode !== 'IMMEDIATE' && mode !== 'GRACE') {
    throw invalidField('mode', 'Modo de exclusão inválido (deve ser IMMEDIATE ou GRACE).');
  }
  if (mode === 'GRACE' && (days === null || days < 1 || days > 30)) {
    throw invalidField('days', 'O prazo de carência deve ser entre 1 e 30 dias.');
  }
  const a = actor(c);
  const outcome = await run(
    c,
    { action: 'DELETION_REQUESTED', target: () => id, reason: justification },
    async (client) => {
      const target = await lockUser(client, id);
      if (confirmEmail === null || confirmEmail.trim().toLowerCase() !== target.email.toLowerCase()) {
        throw new ApiError(
          'INVALID_CONFIRMATION',
          'O e-mail de confirmação digitado não corresponde ao e-mail do usuário.',
        );
      }
      if (reasonId === null) throw invalidField('reasonId', 'Informe o motivo da exclusão.');
      const reason = await one<{ id: number; name: string; message: string; active: boolean }>(
        client,
        'SELECT id, name, message, active FROM deletion_reasons WHERE id = $1',
        [reasonId],
      );
      if (!reason) throw invalidField('reasonId', 'Motivo de exclusão não encontrado.');
      if (!reason.active) throw invalidField('reasonId', 'O motivo informado está desativado.');
      await enforce(client, 'DELETE_USER', { id: a.id, role: a.role, active: true }, subjectOf(target));
      const now = new Date();
      const dueAt = mode === 'IMMEDIATE' ? now : new Date(now.getTime() + days! * 86_400_000);
      let supersedesId: number | null = null;
      if (target.deletion_requested_at) {
        if (target.deletion_origin === 'ADMIN') {
          throw new ApiError('CONFLICT', 'Esta conta já possui uma exclusão administrativa em andamento.');
        }
        const active = await one<{ id: number; due_at: Date }>(
          client,
          `SELECT id, due_at FROM account_deletion_requests WHERE user_id = $1 AND status = 'SCHEDULED' FOR UPDATE`,
          [id],
        );
        if (!active) throw new ApiError('CONFLICT', 'Solicitação de exclusão do usuário não encontrada.');
        if (!(dueAt < active.due_at)) {
          throw invalidField('days', 'O novo prazo deve ser anterior ao prazo já agendado.');
        }
        await client.query(`UPDATE account_deletion_requests SET status = 'SUPERSEDED' WHERE id = $1`, [active.id]);
        supersedesId = active.id;
      }
      const req = await one<{ id: number }>(
        client,
        `INSERT INTO account_deletion_requests (user_id, target_ref, origin, mode, grace_days, requested_at,
           due_at, requested_by, reason_id, reason_name, reason_message, supersedes_id, status, notice_state)
         VALUES ($1, $2, 'ADMIN', $3, $4, $5, $6, $7, $8, $9, $10, $11, 'SCHEDULED', 'PENDING') RETURNING id`,
        [id, userRef(id), mode, mode === 'GRACE' ? days : null, now, dueAt, a.id, reason.id, reason.name, reason.message, supersedesId],
      );
      // Sem e-mail configurado o aviso fica pendente para reenvio no painel.
      await pendingNotice(client, 'DELETION_NOTICE', req!.id, target);
      if (mode === 'IMMEDIATE') {
        await erase(client, target, req!.id, a.id, justification);
        return { status: 'EXECUTED', dueAt: null, noticeState: 'PENDING' };
      }
      await client.query(
        `UPDATE users SET deletion_requested_at = $2, deletion_due_at = $3, deletion_origin = 'ADMIN',
                          deletion_request_id = $4 WHERE id = $1`,
        [id, now, dueAt, req!.id],
      );
      await revokeAllOfUser(client, id, 'ADMIN');
      return { status: 'SCHEDULED', dueAt, noticeState: 'PENDING' };
    },
  );
  return c.json(outcome);
});

admin.delete('/users/:userId/deletion', async (c) => {
  const id = userId(c.req.param('userId'));
  const a = actor(c);
  await run(c, { action: 'DELETION_CANCELED', target: () => id }, async (client) => {
    const target = await one<UserRow>(client, `SELECT ${USER_COLUMNS} FROM users WHERE id = $1 FOR UPDATE`, [id]);
    const executed = async () =>
      (await one(client, `SELECT 1 FROM account_deletion_requests WHERE user_id = $1 AND status = 'EXECUTED'`, [id])) != null;
    if (!target) {
      if (await executed()) {
        throw new ApiError('DELETION_ALREADY_EXECUTED', 'A exclusão desta conta já foi executada definitivamente.');
      }
      throw userNotFound();
    }
    if (!target.deletion_requested_at) {
      if (await executed()) {
        throw new ApiError('DELETION_ALREADY_EXECUTED', 'A exclusão desta conta já foi executada definitivamente.');
      }
      throw new ApiError('NO_PENDING_DELETION', 'Não há exclusão pendente nesta conta.');
    }
    const active = await one<{ id: number; supersedes_id: number | null }>(
      client,
      `SELECT id, supersedes_id FROM account_deletion_requests WHERE user_id = $1 AND status = 'SCHEDULED' FOR UPDATE`,
      [id],
    );
    if (!active) {
      throw new ApiError('NO_PENDING_DELETION', 'Não há solicitação de exclusão ativa no livro-razão.');
    }
    await client.query(
      `UPDATE account_deletion_requests SET status = 'CANCELED', canceled_at = now(), canceled_by = $2 WHERE id = $1`,
      [active.id, a.id],
    );
    if (active.supersedes_id !== null) {
      const prev = await one<{ id: number; requested_at: Date; due_at: Date; origin: string }>(
        client,
        `UPDATE account_deletion_requests SET status = 'SCHEDULED' WHERE id = $1 AND status = 'SUPERSEDED'
         RETURNING id, requested_at, due_at, origin`,
        [active.supersedes_id],
      );
      if (!prev) throw new Error('Solicitação substituída original não encontrada.');
      await client.query(
        `UPDATE users SET deletion_requested_at = $2, deletion_due_at = $3, deletion_origin = $4,
                          deletion_request_id = $5 WHERE id = $1`,
        [id, prev.requested_at, prev.due_at, prev.origin, prev.id],
      );
    } else {
      await client.query(
        `UPDATE users SET deletion_requested_at = NULL, deletion_due_at = NULL, deletion_origin = NULL,
                          deletion_request_id = NULL WHERE id = $1`,
        [id],
      );
    }
    await pendingNotice(client, 'CANCELLATION_NOTICE', active.id, target);
    await client.query(
      `INSERT INTO user_notices (user_id, kind, deletion_request_id, created_at)
       VALUES ($1, 'DELETION_CANCELED', $2, now())`,
      [id, active.id],
    );
  });
  return c.body(null, 204);
});

// ---- motivos de exclusão -----------------------------------------------------------------

interface ReasonRow {
  id: number;
  name: string;
  message: string;
  active: boolean;
  initial: boolean;
}

const reasonView = (r: ReasonRow) => ({ id: r.id, name: r.name, message: r.message, active: r.active, initial: r.initial });

function validateReason(body: Reader): { name: string; message: string } {
  const name = body.str('name');
  const message = body.str('message');
  if (name === null || name.trim() === '') throw invalidField('name', 'Informe o nome do motivo de exclusão.');
  if ([...name.trim()].length > 80) throw invalidField('name', 'O nome do motivo deve ter no máximo 80 caracteres.');
  const generic = (text: string) => invalidField('message', text);
  if (message === null || message.trim() === '') throw generic('A mensagem genérica não pode ser vazia.');
  const m = message.trim();
  if ([...m].length > 500) throw generic('A mensagem genérica deve ter no máximo 500 caracteres.');
  if (/[^\s<>"',;:]+@[^\s<>"',;:]+\.[^\s<>"',;:]+/.test(m)) {
    throw generic('A mensagem genérica não pode conter endereços de e-mail.');
  }
  if (/\d{8,}/.test(m)) throw generic('A mensagem genérica não pode conter números com 8 ou mais dígitos.');
  if (/(\{\{|\$\{|\{[a-zA-Z0-9_]+\}|%[0-9]*\$?[a-zA-Z])/.test(m)) {
    throw generic('A mensagem genérica não pode conter marcadores de substituição.');
  }
  if (/(https?:\/\/|www\.)/i.test(m)) throw generic('A mensagem genérica não pode conter links ou endereços de internet.');
  return { name: name.trim(), message: m };
}

const reasonTaken = () => new ApiError('REASON_NAME_TAKEN', 'Já existe um motivo cadastrado com este nome.');

async function loadReason(client: Db, id: number): Promise<ReasonRow> {
  const r = await one<ReasonRow>(client, 'SELECT id, name, message, active, initial FROM deletion_reasons WHERE id = $1 FOR UPDATE', [id]);
  if (!r) throw notFound('Motivo não encontrado.');
  return r;
}

admin.get('/deletion-reasons', async (c) => {
  const list = await rows<ReasonRow>(db, 'SELECT id, name, message, active, initial FROM deletion_reasons ORDER BY id');
  return c.json(list.map(reasonView));
});

admin.post('/deletion-reasons', async (c) => {
  const input = validateReason(await readBody(c.req.raw));
  const created = await run(c, { action: 'REASON_CREATED' }, async (client) => {
    if (await one(client, 'SELECT 1 FROM deletion_reasons WHERE lower(name) = lower($1)', [input.name])) throw reasonTaken();
    return one<ReasonRow>(
      client,
      `INSERT INTO deletion_reasons (name, message, active, initial, created_at, updated_at)
       VALUES ($1, $2, TRUE, FALSE, now(), now()) RETURNING id, name, message, active, initial`,
      [input.name, input.message],
    );
  });
  return c.json(reasonView(created!), 201);
});

admin.put('/deletion-reasons/:id', async (c) => {
  const id = userId(c.req.param('id'));
  const input = validateReason(await readBody(c.req.raw));
  const updated = await run(c, { action: 'REASON_UPDATED', subject: () => String(id) }, async (client) => {
    await loadReason(client, id);
    if (await one(client, 'SELECT 1 FROM deletion_reasons WHERE lower(name) = lower($1) AND id <> $2', [input.name, id])) {
      throw reasonTaken();
    }
    return one<ReasonRow>(
      client,
      `UPDATE deletion_reasons SET name = $2, message = $3, updated_at = now() WHERE id = $1
       RETURNING id, name, message, active, initial`,
      [id, input.name, input.message],
    );
  });
  return c.json(reasonView(updated!));
});

admin.post('/deletion-reasons/:id/deactivate', async (c) => {
  const id = userId(c.req.param('id'));
  await run(c, { action: 'REASON_DEACTIVATED', subject: () => String(id) }, async (client) => {
    await client.query(`SELECT pg_advisory_xact_lock(hashtext('gefinc.deletion-reasons'))`);
    const r = await loadReason(client, id);
    if (!r.active) return;
    const n = (await one<{ n: number }>(client, 'SELECT count(*) AS n FROM deletion_reasons WHERE active'))!.n;
    if (n <= 1) {
      throw new ApiError('LAST_ACTIVE_REASON', 'Não é permitido desativar o último motivo de exclusão ativo.');
    }
    await client.query('UPDATE deletion_reasons SET active = FALSE, updated_at = now() WHERE id = $1', [id]);
  });
  return c.body(null, 204);
});

admin.post('/deletion-reasons/:id/activate', async (c) => {
  const id = userId(c.req.param('id'));
  await run(c, { action: 'REASON_ACTIVATED', subject: () => String(id) }, async (client) => {
    const r = await loadReason(client, id);
    if (r.active) return;
    await client.query('UPDATE deletion_reasons SET active = TRUE, updated_at = now() WHERE id = $1', [id]);
  });
  return c.body(null, 204);
});

// ---- comunicações pendentes e alertas -----------------------------------------------------

admin.get('/communications/pending', async (c) => {
  const list = await rows<{
    id: number;
    kind: string;
    user_id: number;
    email: string | null;
    failure_reason: string | null;
    attempts: number;
    created_at: Date;
    retained_until: Date | null;
  }>(
    db,
    `SELECT p.id, p.kind, p.user_id, u.email, p.failure_reason, p.attempts, p.created_at, p.retained_until
     FROM pending_communications p LEFT JOIN users u ON u.id = p.user_id
     WHERE p.state = 'PENDING' ORDER BY p.created_at DESC, p.id DESC`,
  );
  return c.json(
    list.map((p) => ({
      id: p.id,
      kind: p.kind,
      targetLabel: p.email ?? anonymousLabel(p.user_id),
      failureReason: p.failure_reason,
      attempts: p.attempts,
      createdAt: p.created_at,
      retainedUntil: p.retained_until,
    })),
  );
});

async function loadCommunication(client: Db, id: number) {
  const p = await one<{ id: number; state: string; user_id: number; retained_email: string | null }>(
    client,
    'SELECT id, state, user_id, retained_email FROM pending_communications WHERE id = $1 FOR UPDATE',
    [id],
  );
  if (!p) throw notFound('Comunicação pendente não encontrada.');
  return p;
}

admin.post('/communications/pending/:id/resend', async (c) => {
  const id = userId(c.req.param('id'));
  const result = await run(c, { action: 'COMMUNICATION_RESENT', subject: () => String(id) }, async (client) => {
    const p = await loadCommunication(client, id);
    if (p.state !== 'PENDING') throw new ApiError('CONFLICT', 'Esta comunicação já não está mais pendente.');
    const user = await one<{ email: string }>(client, 'SELECT email FROM users WHERE id = $1', [p.user_id]);
    if (!user && (!p.retained_email || p.retained_email.trim() === '')) {
      throw new ApiError('CONFLICT', 'Endereço de e-mail não disponível para reenvio.');
    }
    await client.query(
      'UPDATE pending_communications SET attempts = attempts + 1, failure_reason = $2 WHERE id = $1',
      [id, MAIL_NOT_CONFIGURED],
    );
    return { state: 'PENDING' };
  });
  return c.json(result);
});

admin.post('/communications/pending/:id/discard', async (c) => {
  const id = userId(c.req.param('id'));
  await run(c, { action: 'COMMUNICATION_DISCARDED', subject: () => String(id) }, async (client) => {
    const p = await loadCommunication(client, id);
    if (p.state !== 'PENDING') return;
    const updated = await one<{ deletion_request_id: number }>(
      client,
      `UPDATE pending_communications SET state = 'DISCARDED', retained_email = NULL, resolved_at = now()
       WHERE id = $1 RETURNING deletion_request_id`,
      [id],
    );
    await client.query(`UPDATE account_deletion_requests SET notice_state = 'DISCARDED' WHERE id = $1`, [
      updated!.deletion_request_id,
    ]);
  });
  return c.body(null, 204);
});

/** Expira as comunicações cujo e-mail retido venceu (era tarefa agendada na versão Java). */
async function expireCommunications(): Promise<void> {
  await tx(async (client) => {
    const expired = await rows<{ deletion_request_id: number }>(
      client,
      `UPDATE pending_communications SET state = 'EXPIRED', retained_email = NULL, resolved_at = now()
       WHERE state = 'PENDING' AND retained_until IS NOT NULL AND retained_until <= now()
       RETURNING deletion_request_id`,
    );
    if (expired.length > 0) {
      await client.query(`UPDATE account_deletion_requests SET notice_state = 'EXPIRED' WHERE id = ANY($1::bigint[])`, [
        expired.map((e) => e.deletion_request_id),
      ]);
    }
  }).catch(() => undefined);
}

admin.get('/alerts', async (c) => {
  await expireCommunications();
  const n = await one<{ n: number }>(db, `SELECT count(*) AS n FROM pending_communications WHERE state = 'PENDING'`);
  return c.json({ pendingCommunications: n!.n });
});

// ---- e-mail ----------------------------------------------------------------------------

admin.get('/email/config', (c) =>
  c.json({ host: '', port: 0, from: '', complete: false, authEnabled: false, starttls: false }),
);

admin.post('/email/test', async (c) => {
  const result = await run(c, { action: 'EMAIL_TEST_SENT' }, async (client) => {
    const me = await one<{ id: number; email: string }>(client, 'SELECT id, email FROM users WHERE id = $1', [actor(c).id]);
    if (!me) throw userNotFound();
    await recordDelivery('TEST', me);
    return { status: 'FAILED', failureReason: MAIL_NOT_CONFIGURED };
  });
  return c.json(result);
});

const MAIL_KINDS = [
  'PASSWORD_RESET',
  'EMAIL_CHANGE_CODE',
  'EMAIL_CHANGE_NOTICE',
  'INVITATION',
  'DELETION_NOTICE',
  'CANCELLATION_NOTICE',
  'TEST',
];

admin.get('/email/deliveries', async (c) => {
  const q = c.req.query();
  const invalid = validation();
  const status = q.status && q.status.trim() !== '' ? q.status : null;
  if (status !== null && status !== 'SENT' && status !== 'FAILED') invalid.field('status', 'Situação inválida.');
  const kind = q.kind && q.kind.trim() !== '' ? q.kind : null;
  if (kind !== null && !MAIL_KINDS.includes(kind)) invalid.field('kind', 'Tipo inválido.');
  let cursor = null;
  if (q.cursor && q.cursor.trim() !== '') {
    cursor = decodeCursor(q.cursor);
    if (!cursor) invalid.field('cursor', 'Cursor inválido.');
  }
  const limit = pageLimit(q.limit, invalid);
  if (invalid.errors.length > 0) throw invalid;
  const where = [`d.created_at >= now() - interval '90 days'`];
  const args: unknown[] = [];
  if (status) {
    args.push(status);
    where.push(`d.status = $${args.length}`);
  }
  if (kind) {
    args.push(kind);
    where.push(`d.kind = $${args.length}`);
  }
  if (cursor) {
    args.push(cursor.at, cursor.id);
    where.push(
      `(date_trunc('milliseconds', d.created_at) < $${args.length - 1}
        OR (date_trunc('milliseconds', d.created_at) = $${args.length - 1} AND d.id < $${args.length}))`,
    );
  }
  args.push(limit + 1);
  const list = await rows<{
    id: number;
    created_at: Date;
    kind: string;
    user_id: number | null;
    recipient_ref: string;
    status: string;
    failure_reason: string | null;
    name: string | null;
    email: string | null;
  }>(
    db,
    `SELECT d.id, d.created_at, d.kind, d.user_id, d.recipient_ref, d.status, d.failure_reason, u.name, u.email
     FROM email_deliveries d LEFT JOIN users u ON u.id = d.user_id
     WHERE ${where.join(' AND ')}
     ORDER BY date_trunc('milliseconds', d.created_at) DESC, d.id DESC LIMIT $${args.length}`,
    args,
  );
  const hasMore = list.length > limit;
  const page = hasMore ? list.slice(0, limit) : list;
  const last = page[page.length - 1];
  return c.json({
    content: page.map((d) => ({
      id: d.id,
      createdAt: d.created_at,
      kind: d.kind,
      recipient:
        d.user_id !== null && d.email !== null
          ? { userId: d.user_id, label: d.name && d.name.trim() !== '' ? d.name : d.email }
          : d.user_id !== null
            ? { userId: d.user_id, label: anonymousLabel(d.user_id) }
            : { userId: null, label: 'anônimo-' + d.recipient_ref.slice(0, 8) },
      status: d.status,
      failureReason: d.failure_reason,
    })),
    nextCursor: hasMore ? encodeCursor(last.created_at, last.id) : null,
  });
});

admin.post('/email/deliveries/:deliveryId/resend', async (c) => {
  const deliveryId = userId(c.req.param('deliveryId'));
  const a = actor(c);
  let targetId: number | null = null;
  await run(
    c,
    { action: 'PASSWORD_RESET_SENT', target: () => targetId, subject: () => 'delivery:' + deliveryId },
    async (client) => {
      const d = await one<{ kind: string; status: string; user_id: number | null }>(
        client,
        'SELECT kind, status, user_id FROM email_deliveries WHERE id = $1',
        [deliveryId],
      );
      if (!d) throw notFound('Registro de envio não encontrado.');
      if (d.kind !== 'PASSWORD_RESET' || d.status !== 'FAILED' || d.user_id === null) {
        throw new ApiError(
          'ACCOUNT_NOT_USABLE',
          'Somente envios de redefinição de senha com falha e conta ativa podem ser reenviados.',
        );
      }
      const target = await one<UserRow>(client, `SELECT ${USER_COLUMNS} FROM users WHERE id = $1 FOR UPDATE`, [d.user_id]);
      if (!target) {
        throw new ApiError('ACCOUNT_NOT_USABLE', 'A conta deste envio já não existe ou não está disponível.');
      }
      targetId = target.id;
      await enforce(client, 'SEND_PASSWORD_RESET', { id: a.id, role: a.role, active: true }, subjectOf(target));
      mailLimit(target.id, 'redefinição');
      await recordDelivery('PASSWORD_RESET', target);
      throw resetMailFailed();
    },
  );
  return c.body(null, 202);
});

// ---- convites ----------------------------------------------------------------------------

const INVITATION_STATUSES = ['PENDING', 'ACCEPTED', 'CANCELED', 'EXPIRED'];

admin.get('/invitations', async (c) => {
  const raw = c.req.query('status');
  let status: string | null = null;
  if (raw && raw.trim() !== '') {
    status = raw.trim().toUpperCase();
    if (!INVITATION_STATUSES.includes(status)) {
      throw validation('Situação inválida.').field('status', 'Situação inválida.');
    }
  }
  await db.query(
    `UPDATE invitations SET status = 'EXPIRED', email = NULL, resolved_at = now()
     WHERE status = 'PENDING' AND expires_at <= now()`,
  );
  const list = await rows<{
    id: number;
    email: string | null;
    status: string;
    invited_by: number | null;
    inviter_email: string | null;
    created_at: Date;
    expires_at: Date;
  }>(
    db,
    `SELECT i.id, i.email, i.status, i.invited_by, u.email AS inviter_email, i.created_at, i.expires_at
     FROM invitations i LEFT JOIN users u ON u.id = i.invited_by
     ${status ? 'WHERE i.status = $1' : ''} ORDER BY i.created_at DESC, i.id DESC`,
    status ? [status] : [],
  );
  return c.json(
    list.map((i) => {
      const view: Record<string, unknown> = { id: i.id };
      if (i.email !== null) view.email = i.email;
      view.status = i.status;
      view.invitedBy =
        i.invited_by === null
          ? null
          : { userId: i.invited_by, label: i.inviter_email ?? anonymousLabel(i.invited_by) };
      view.createdAt = i.created_at;
      view.expiresAt = i.expires_at;
      return view;
    }),
  );
});

const invitationMailFailed = () =>
  new ApiError('MAIL_DELIVERY_FAILED', 'Falha no envio do e-mail de convite. Nenhuma alteração foi aplicada.');

admin.post('/invitations', async (c) => {
  const body = await readBody(c.req.raw);
  const raw = body.str('email');
  body.notBlank('email', raw, 'Informe o endereço de e-mail.');
  if (raw !== null && raw.trim() !== '' && !EMAIL.test(raw.trim())) body.fail('email', 'Endereço de e-mail inválido.');
  body.maxLen('email', raw, 254, 'O e-mail pode ter no máximo 254 caracteres.');
  body.check();
  const email = raw!.trim().toLowerCase();
  if (await one(db, 'SELECT 1 FROM users WHERE lower(email) = $1', [email])) {
    throw new ApiError('EMAIL_ALREADY_REGISTERED', 'Este e-mail já está cadastrado.');
  }
  const existing = await one<{ id: number; email_ref: string }>(
    db,
    `SELECT id, email_ref FROM invitations WHERE lower(email) = $1 AND status = 'PENDING'`,
    [email],
  );
  const emailRef = existing?.email_ref ?? pseudoRef('EMAIL', email);
  await run(
    c,
    {
      action: existing ? 'INVITATION_RESENT' : 'INVITATION_CREATED',
      subject: () => (existing ? String(existing.id) : null),
      details: () => ({ emailRef }),
    },
    async () => {
      await recordDelivery('INVITATION', null, email);
      throw invitationMailFailed();
    },
  );
  return c.body(null, 201);
});

async function pendingInvitation(id: number, verb: string) {
  const inv = await one<{ id: number; status: string; email: string | null; email_ref: string }>(
    db,
    'SELECT id, status, email, email_ref FROM invitations WHERE id = $1',
    [id],
  );
  if (!inv) throw notFound('Convite não encontrado.');
  if (inv.status !== 'PENDING') throw new ApiError('CONFLICT', `Apenas convites pendentes podem ser ${verb}.`);
  return inv;
}

admin.post('/invitations/:id/resend', async (c) => {
  const inv = await pendingInvitation(userId(c.req.param('id')), 'reenviados');
  await run(
    c,
    { action: 'INVITATION_RESENT', subject: () => String(inv.id), details: () => ({ emailRef: inv.email_ref }) },
    async () => {
      await recordDelivery('INVITATION', null, inv.email ?? '');
      throw invitationMailFailed();
    },
  );
  return c.body(null, 204);
});

admin.delete('/invitations/:id', async (c) => {
  const inv = await pendingInvitation(userId(c.req.param('id')), 'cancelados');
  await run(
    c,
    { action: 'INVITATION_CANCELED', subject: () => String(inv.id), details: () => ({ emailRef: inv.email_ref }) },
    async (client) => {
      await client.query(
        `UPDATE invitations SET status = 'CANCELED', email = NULL, resolved_at = now() WHERE id = $1`,
        [inv.id],
      );
    },
  );
  return c.body(null, 204);
});

// ---- auditoria ---------------------------------------------------------------------------

admin.get('/audit', async (c) => c.json(await listAudit(c.req.query())));
admin.get('/audit/:auditId', async (c) => c.json(await auditDetail(userId(c.req.param('auditId')))));

// ---- parâmetros ------------------------------------------------------------------------

function duration(ms: number): string {
  const days = Math.floor(ms / 86_400_000);
  if (days > 0) return days === 1 ? '1 dia' : `${days} dias`;
  const hours = Math.floor(ms / 3_600_000);
  if (hours > 0) return hours === 1 ? '1 hora' : `${hours} horas`;
  const minutes = Math.floor(ms / 60_000);
  return minutes === 1 ? '1 minuto' : `${minutes} minutos`;
}

admin.get('/parameters', async (c) => {
  const params = await rows<{ key: string; value: string; updated_at: Date; updated_by: number | null; email: string | null }>(
    db,
    `SELECT p.key, p.value, p.updated_at, p.updated_by, u.email
     FROM system_parameters p LEFT JOIN users u ON u.id = p.updated_by`,
  );
  const byKey = new Map(params.map((p) => [p.key, p]));
  const defaults: Record<string, string> = { SIGNUPS_OPEN: 'true', MAINTENANCE_ENABLED: 'false', MAINTENANCE_MESSAGE: '' };
  const editable = Object.keys(defaults).map((key) => {
    const p = byKey.get(key);
    const view: Record<string, unknown> = {
      key,
      value: p?.value ?? defaults[key],
      updatedAt: p?.updated_at ?? new Date(),
    };
    if (p?.updated_by != null) {
      view.updatedBy = p.email !== null ? { userId: p.updated_by, label: p.email } : { userId: null, label: 'Administrador excluído' };
    }
    view.editable = true;
    return view;
  });
  const readOnly = [
    ['REFRESH_TOKEN_TTL', duration(REFRESH_TTL_MS), 'Validade da sessão'],
    ['ACCESS_TOKEN_TTL', duration(ACCESS_TTL_SECONDS * 1000), 'Validade do token de acesso'],
    ['LOGIN_MAX_FAILURES_EMAIL', '5 tentativas por e-mail em 15 minutos', 'Limite de tentativas por e-mail'],
    ['LOGIN_MAX_FAILURES_IP', '20 tentativas por IP em 15 minutos', 'Limite de tentativas por IP'],
    ['ACCOUNT_DELETION_GRACE_DAYS', '30 dias', 'Prazo de carência para exclusão de conta'],
    ['ADMIN_RATE_MUTATING', '30 solicitações por minuto', 'Limite de taxa do painel (geral)'],
    ['ADMIN_RATE_DESTRUCTIVE', '10 a cada 15 minutos', 'Limite de ações destrutivas'],
    ['ADMIN_REAUTH_MAX_FAILURES', '5 falhas consecutivas revogam a sessão', 'Limite de erros de reautenticação'],
  ].map(([key, value, label]) => ({ key, value, label, editable: false }));
  return c.json({ editable, readOnly });
});

async function setParameter(client: Db, key: string, value: string, adminId: number): Promise<string | null> {
  const prev = await one<{ value: string }>(client, 'SELECT value FROM system_parameters WHERE key = $1 FOR UPDATE', [key]);
  await client.query(
    `INSERT INTO system_parameters (key, value, updated_at, updated_by) VALUES ($1, $2, now(), $3)
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now(), updated_by = EXCLUDED.updated_by`,
    [key, value, adminId],
  );
  return prev?.value ?? null;
}

admin.put('/parameters/signups-open', async (c) => {
  const body = await readBody(c.req.raw);
  const open = body.bool('open');
  body.require('open', open, 'Informe se os cadastros estão abertos.');
  body.check();
  const value = String(open);
  let prev = 'true';
  await run(
    c,
    { action: 'PARAMETER_CHANGED', subject: () => 'SIGNUPS_OPEN', details: () => ({ parameter: 'SIGNUPS_OPEN', from: prev, to: value }) },
    async (client) => {
      prev = (await setParameter(client, 'SIGNUPS_OPEN', value, actor(c).id)) ?? 'true';
    },
  );
  clearParamsCache();
  return c.body(null, 204);
});

admin.put('/parameters/maintenance', async (c) => {
  const body = await readBody(c.req.raw);
  const enabled = body.bool('enabled');
  const message = body.str('message');
  body.require('enabled', enabled, 'Informe se o modo de manutenção está ativado.');
  body.maxLen('message', message, 280, 'A mensagem de manutenção deve ter no máximo 280 caracteres.');
  body.check();
  const text = (message ?? '').trim();
  if (hasNul(text)) throw validation('A mensagem de manutenção não pode conter caracteres nulos.');
  const value = String(enabled);
  let prev = 'false';
  await run(
    c,
    {
      action: 'PARAMETER_CHANGED',
      subject: () => 'MAINTENANCE_ENABLED',
      details: () => ({ parameter: 'MAINTENANCE_ENABLED', from: prev, to: value }),
    },
    async (client) => {
      prev = (await setParameter(client, 'MAINTENANCE_ENABLED', value, actor(c).id)) ?? 'false';
      await setParameter(client, 'MAINTENANCE_MESSAGE', text, actor(c).id);
    },
  );
  clearParamsCache();
  return c.body(null, 204);
});
