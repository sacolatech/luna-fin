import type { Context, MiddlewareHandler } from 'hono';
import { db, one, rows } from './db.js';
import { ApiError } from './errors.js';
import { parseAccessToken } from './security.js';

export type Role = 'USER' | 'ADMIN' | 'ROOT';

export type Env = {
  Variables: {
    userId: number | null;
    role: Role | null;
    sessionId: string | null;
  };
};

export type Ctx = Context<Env>;

// ---- parâmetros do sistema (manutenção e cadastros), com cache curto ---------------------

interface SystemParams {
  signupsOpen: boolean;
  maintenance: boolean;
  message: string;
}

let cached: { at: number; value: SystemParams } | null = null;

export async function systemParams(): Promise<SystemParams> {
  if (cached && Date.now() - cached.at < 15_000) return cached.value;
  const params = new Map(
    (await rows<{ key: string; value: string }>(db, 'SELECT key, value FROM system_parameters')).map(
      (r) => [r.key, r.value],
    ),
  );
  const value = {
    signupsOpen: (params.get('SIGNUPS_OPEN') ?? 'true') === 'true',
    maintenance: (params.get('MAINTENANCE_ENABLED') ?? 'false') === 'true',
    message: params.get('MAINTENANCE_MESSAGE') ?? '',
  };
  cached = { at: Date.now(), value };
  return value;
}

export function clearParamsCache(): void {
  cached = null;
}

export function maintenanceError(message: string): ApiError {
  return new ApiError(
    'MAINTENANCE',
    message && message.trim() !== '' ? message : 'Sistema em manutenção. Tente novamente mais tarde.',
  )
    .with('message', message ?? '')
    .header('Retry-After', '300');
}

// ---- autenticação ------------------------------------------------------------------------

/** Lê o token de acesso; não exige nada (rotas públicas continuam abertas). */
export const authenticate: MiddlewareHandler<Env> = async (c, next) => {
  c.set('userId', null);
  c.set('role', null);
  c.set('sessionId', null);
  const header = c.req.header('authorization');
  if (header?.startsWith('Bearer ')) {
    const claims = parseAccessToken(header.slice(7));
    if (claims) {
      const state = await one<{
        token_version: number;
        deletion_pending: boolean;
        suspended: boolean;
        role: Role;
        session_found: boolean;
        session_revoked: boolean;
        session_expired: boolean;
      }>(
        db,
        `SELECT u.token_version, (u.deletion_requested_at IS NOT NULL) AS deletion_pending,
                (u.suspended_at IS NOT NULL) AS suspended, u.role,
                (s.id IS NOT NULL) AS session_found, (s.revoked_at IS NOT NULL) AS session_revoked,
                COALESCE(s.expires_at <= now(), FALSE) AS session_expired
         FROM users u
         LEFT JOIN auth_sessions s ON s.id = $2::uuid AND s.user_id = u.id
         WHERE u.id = $1`,
        [claims.userId, claims.sessionId ?? '00000000-0000-0000-0000-000000000000'],
      );
      const sessionOk =
        claims.sessionId === null ||
        (state?.session_found && !state.session_revoked && !state.session_expired);
      if (
        state &&
        !state.deletion_pending &&
        !state.suspended &&
        state.token_version === claims.tokenVersion &&
        sessionOk
      ) {
        c.set('userId', claims.userId);
        c.set('role', state.role);
        c.set('sessionId', claims.sessionId);
      }
    }
  }
  await next();
};

/** Id do usuário logado; 401 se não houver. Em manutenção, só administradores passam. */
export async function currentUser(c: Ctx): Promise<number> {
  const id = c.get('userId');
  if (id === null) {
    throw new ApiError('UNAUTHORIZED', 'Autenticação necessária ou expirada.');
  }
  if (c.get('role') === 'USER') {
    const params = await systemParams();
    if (params.maintenance) throw maintenanceError(params.message);
  }
  return id;
}
