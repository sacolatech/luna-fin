import { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import bcrypt from 'bcryptjs';
import { db, one, rows, type Db } from './db.js';

export const ACCESS_TTL_SECONDS = 15 * 60;
export const REFRESH_TTL_MS = 30 * 24 * 60 * 60 * 1000;

function secret(name: 'JWT_SECRET' | 'PSEUDONYM_SECRET'): Buffer {
  const value = process.env[name];
  if (!value || Buffer.byteLength(value, 'utf8') < 32) {
    throw new Error(`${name} ausente ou com menos de 32 bytes`);
  }
  return Buffer.from(value, 'utf8');
}

const b64url = (data: Buffer | string) => Buffer.from(data).toString('base64url');

export function issueAccessToken(userId: number, tokenVersion: number, sessionId: string): string {
  const now = Math.floor(Date.now() / 1000);
  const header = b64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const payload = b64url(
    JSON.stringify({
      sub: String(userId),
      ver: tokenVersion,
      iat: now,
      exp: now + ACCESS_TTL_SECONDS,
      sid: sessionId,
    }),
  );
  const signature = createHmac('sha256', secret('JWT_SECRET'))
    .update(`${header}.${payload}`)
    .digest('base64url');
  return `${header}.${payload}.${signature}`;
}

export interface AccessClaims {
  userId: number;
  tokenVersion: number;
  sessionId: string | null;
}

const ALGORITHMS: Record<string, string> = { HS256: 'sha256', HS384: 'sha384', HS512: 'sha512' };

/** Aceita também tokens HS512 emitidos pela API Java anterior (mesmo segredo). */
export function parseAccessToken(token: string): AccessClaims | null {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  try {
    const header = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8'));
    const algorithm = ALGORITHMS[header?.alg];
    if (!algorithm) return null;
    const expected = createHmac(algorithm, secret('JWT_SECRET'))
      .update(`${parts[0]}.${parts[1]}`)
      .digest();
    const given = Buffer.from(parts[2], 'base64url');
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
    const claims = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
    if (typeof claims.exp !== 'number' || claims.exp * 1000 <= Date.now()) return null;
    const userId = Number(claims.sub);
    if (!Number.isSafeInteger(userId) || typeof claims.ver !== 'number') return null;
    return {
      userId,
      tokenVersion: claims.ver,
      sessionId: typeof claims.sid === 'string' ? claims.sid : null,
    };
  } catch {
    return null;
  }
}

export function sha256Hex(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

export function newRawToken(): string {
  return randomBytes(32).toString('base64url');
}

/** Referência pseudônima (HMAC-SHA256 "DOMÍNIO:valor", 32 hexadecimais), igual à versão Java. */
export function pseudoRef(domain: 'USER' | 'EMAIL' | 'NAME' | 'IP' | 'DEDUPE' | 'CODE', value: string, hexLength = 32): string {
  return createHmac('sha256', secret('PSEUDONYM_SECRET'))
    .update(`${domain}:${value}`, 'utf8')
    .digest('hex')
    .slice(0, hexLength);
}

export function userRef(userId: number): string {
  return pseudoRef('USER', String(userId));
}

/** Rótulo de uma conta que já não existe: "anônimo-" e 8 hexadecimais. */
export function anonymousLabel(userId: number): string {
  return 'anônimo-' + userRef(userId).slice(0, 8);
}

// ---- senhas ------------------------------------------------------------------------------

// Hash fixo (custo 12) usado quando o e-mail não existe, para igualar o tempo da resposta.
const DUMMY_HASH = '$2a$12$57BninyHLpBA7/hmKzGj6unSu/zSuWIUBDoRR0jUBttL1tYxHP2x.';

export async function hashPassword(raw: string): Promise<string> {
  // Prefixo $2a$, como o BCryptPasswordEncoder do Spring.
  return (await bcrypt.hash(raw, 12)).replace(/^\$2b\$/, '$2a$');
}

export async function passwordMatches(raw: string, hash: string | null | undefined): Promise<boolean> {
  try {
    return await bcrypt.compare(raw, hash ?? DUMMY_HASH);
  } catch {
    return false;
  }
}

export function passwordViolation(password: string | null): string | null {
  if (password === null || password.trim() === '') return 'Informe a senha.';
  if (Buffer.byteLength(password, 'utf8') > 72) return 'A senha deve ter no máximo 72 caracteres.';
  return null;
}

// ---- sessões e tokens de renovação -------------------------------------------------------

export interface RequestOrigin {
  ip: string | null;
  deviceLabel: string;
  clientKind: 'WEB' | 'MOBILE' | 'OTHER';
}

async function storeRefresh(
  client: Db,
  userId: number,
  familyId: string,
  now: Date,
  expiresAt: Date,
): Promise<{ id: number; raw: string }> {
  const raw = newRawToken();
  const row = await one<{ id: number }>(
    client,
    `INSERT INTO refresh_tokens (user_id, family_id, token_hash, expires_at, created_at)
     VALUES ($1, $2, $3, $4, $5) RETURNING id`,
    [userId, familyId, sha256Hex(raw), expiresAt, now],
  );
  return { id: row!.id, raw };
}

async function insertSession(
  client: Db,
  familyId: string,
  userId: number,
  now: Date,
  expiresAt: Date,
  origin: RequestOrigin,
): Promise<void> {
  await client.query(
    `INSERT INTO auth_sessions (id, user_id, created_at, last_used_at, expires_at, client_ip,
                                device_label, client_kind)
     VALUES ($1, $2, $3, $3, $4, $5, $6, $7) ON CONFLICT (id) DO NOTHING`,
    [familyId, userId, now, expiresAt, origin.ip, origin.deviceLabel, origin.clientKind],
  );
}

export async function issueNewFamily(
  client: Db,
  userId: number,
  origin: RequestOrigin,
): Promise<{ familyId: string; raw: string }> {
  const now = new Date();
  const expiresAt = new Date(now.getTime() + REFRESH_TTL_MS);
  const familyId = randomUUID();
  const stored = await storeRefresh(client, userId, familyId, now, expiresAt);
  await insertSession(client, familyId, userId, now, expiresAt, origin);
  return { familyId, raw: stored.raw };
}

export async function ownerOf(client: Db, raw: string): Promise<number | null> {
  const row = await one<{ user_id: number }>(
    client,
    'SELECT user_id FROM refresh_tokens WHERE token_hash = $1',
    [sha256Hex(raw)],
  );
  return row?.user_id ?? null;
}

export interface Rotation {
  userId: number | null;
  familyId: string | null;
  newRaw: string | null;
}

export async function rotate(client: Db, raw: string, origin: RequestOrigin): Promise<Rotation> {
  const now = new Date();
  const current = await one<{
    id: number;
    user_id: number;
    family_id: string;
    expires_at: Date;
    revoked_at: Date | null;
  }>(
    client,
    `SELECT id, user_id, family_id, expires_at, revoked_at FROM refresh_tokens
     WHERE token_hash = $1 FOR UPDATE`,
    [sha256Hex(raw)],
  );
  if (!current) return { userId: null, familyId: null, newRaw: null };
  const refused = { userId: current.user_id, familyId: current.family_id, newRaw: null };
  if (current.revoked_at) {
    await revokeFamily(client, current.family_id, 'SYSTEM', now);
    return refused;
  }
  if (current.expires_at.getTime() <= now.getTime()) return refused;
  const nextExpiresAt = new Date(now.getTime() + REFRESH_TTL_MS);
  const touched = await client.query(
    `UPDATE auth_sessions SET last_used_at = $2, expires_at = $3
     WHERE id = $1 AND revoked_at IS NULL AND expires_at > $2`,
    [current.family_id, now, nextExpiresAt],
  );
  if (touched.rowCount === 0) {
    const exists = await one(client, 'SELECT 1 FROM auth_sessions WHERE id = $1', [
      current.family_id,
    ]);
    if (exists) {
      await client.query(
        'UPDATE refresh_tokens SET revoked_at = $2 WHERE family_id = $1 AND revoked_at IS NULL',
        [current.family_id, now],
      );
      return refused;
    }
    await insertSession(client, current.family_id, current.user_id, now, nextExpiresAt, origin);
  }
  const next = await storeRefresh(client, current.user_id, current.family_id, now, nextExpiresAt);
  await client.query(
    'UPDATE refresh_tokens SET revoked_at = $2, replaced_by_id = $3 WHERE id = $1',
    [current.id, now, next.id],
  );
  return { userId: current.user_id, familyId: current.family_id, newRaw: next.raw };
}

export async function revokeFamily(
  client: Db,
  familyId: string,
  by: 'USER' | 'ADMIN' | 'SYSTEM',
  now = new Date(),
): Promise<void> {
  await client.query(
    'UPDATE refresh_tokens SET revoked_at = $2 WHERE family_id = $1 AND revoked_at IS NULL',
    [familyId, now],
  );
  await client.query(
    'UPDATE auth_sessions SET revoked_at = $2, revoked_by = $3 WHERE id = $1 AND revoked_at IS NULL',
    [familyId, now, by],
  );
}

export async function revokeAllOfUser(
  client: Db,
  userId: number,
  by: 'USER' | 'ADMIN' | 'SYSTEM',
): Promise<void> {
  const now = new Date();
  await client.query(
    'UPDATE refresh_tokens SET revoked_at = $2 WHERE user_id = $1 AND revoked_at IS NULL',
    [userId, now],
  );
  await client.query(
    `UPDATE auth_sessions SET revoked_at = $2, revoked_by = $3
     WHERE user_id = $1 AND revoked_at IS NULL`,
    [userId, now, by],
  );
}

// ---- origem da requisição ----------------------------------------------------------------

function operatingSystem(ua: string): string | null {
  if (ua.includes('Android')) return 'Android';
  if (ua.includes('iPhone')) return 'iPhone';
  if (ua.includes('iPad')) return 'iPad';
  if (ua.includes('CrOS')) return 'ChromeOS';
  if (ua.includes('Windows')) return 'Windows';
  if (ua.includes('Macintosh') || ua.includes('Mac OS X')) return 'macOS';
  if (ua.includes('Linux') || ua.includes('X11')) return 'Linux';
  return null;
}

function browser(ua: string): string | null {
  if (ua.includes('Edg/') || ua.includes('EdgA/') || ua.includes('EdgiOS/')) return 'Edge';
  if (ua.includes('OPR/')) return 'Opera';
  if (ua.includes('Firefox/') || ua.includes('FxiOS')) return 'Firefox';
  if (ua.includes('Chrome/') || ua.includes('CriOS')) return 'Chrome';
  if (ua.includes('Safari/')) return 'Safari';
  return null;
}

export function requestOrigin(headers: Headers): RequestOrigin {
  const xClient = headers.get('x-client');
  const web = xClient !== null && xClient.trim().toLowerCase() === 'web';
  // eslint-disable-next-line no-control-regex
  const ua = (headers.get('user-agent') ?? '').slice(0, 512).replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ').trim();
  const os = operatingSystem(ua);
  const mobileOs = os === 'Android' || os === 'iPhone' || os === 'iPad';
  let deviceLabel: string;
  if (!web && mobileOs) {
    deviceLabel = os === 'Android' ? 'Aplicativo Android' : 'Aplicativo iOS';
  } else {
    const b = browser(ua);
    if (b === null) deviceLabel = web && os !== null ? 'Navegador em ' + os : 'Dispositivo desconhecido';
    else deviceLabel = os === null ? b : `${b} em ${os}`;
  }
  return {
    ip: clientIp(headers),
    deviceLabel: deviceLabel.slice(0, 80),
    clientKind: web ? 'WEB' : mobileOs ? 'MOBILE' : 'OTHER',
  };
}

export function clientIp(headers: Headers): string | null {
  const forwarded = headers.get('x-forwarded-for') ?? headers.get('x-real-ip');
  const ip = forwarded?.split(',')[0]?.trim();
  return ip ? ip.slice(0, 45) : null;
}

// ---- limite de tentativas de login (guardado no banco, vale para todas as instâncias) ------

const WINDOW_MS = 15 * 60 * 1000;
const EMAIL_LIMIT = 5;
const IP_LIMIT = 20;

const emailKey = (email: string) => 'e:' + pseudoRef('EMAIL', email.trim().toLowerCase());
const ipKey = (ip: string) => 'i:' + pseudoRef('IP', ip);

/** Momentos (ms) das falhas recentes de uma chave, do mais antigo ao mais novo. */
async function recentFailures(key: string): Promise<number[]> {
  const list = await rows<{ at: Date }>(
    db,
    `SELECT at FROM login_failures WHERE key = $1 AND at > now() - ($2::int * interval '1 millisecond')
     ORDER BY at`,
    [key, WINDOW_MS],
  );
  return list.map((r) => new Date(r.at).getTime());
}

async function waitSeconds(key: string, limit: number, now: number): Promise<number> {
  const list = await recentFailures(key);
  if (list.length < limit) return 0;
  return Math.max(1, Math.ceil((list[list.length - limit] + WINDOW_MS - now) / 1000));
}

export async function loginWaitSeconds(email: string, ip: string | null): Promise<number> {
  const now = Date.now();
  const byEmail = await waitSeconds(emailKey(email), EMAIL_LIMIT, now);
  const byIp = ip ? await waitSeconds(ipKey(ip), IP_LIMIT, now) : 0;
  return Math.max(byEmail, byIp);
}

export async function recordLoginFailure(email: string, ip: string | null): Promise<void> {
  const keys = [emailKey(email), ...(ip ? [ipKey(ip)] : [])];
  await db.query(
    'INSERT INTO login_failures (key, at) SELECT k, now() FROM unnest($1::text[]) AS k',
    [keys],
  );
  // Limpeza barata: o que passou de um dia não serve para mais nada.
  await db.query("DELETE FROM login_failures WHERE at < now() - interval '1 day'");
}

export async function recordLoginSuccess(email: string): Promise<void> {
  await db.query('DELETE FROM login_failures WHERE key = $1', [emailKey(email)]);
}

/** Até quando o e-mail está bloqueado por tentativas de login (null se não estiver). */
export async function loginLockedUntil(email: string): Promise<Date | null> {
  const list = await recentFailures(emailKey(email));
  if (list.length < EMAIL_LIMIT) return null;
  return new Date(list[list.length - EMAIL_LIMIT] + WINDOW_MS);
}

export async function clearLoginLock(email: string): Promise<void> {
  await db.query('DELETE FROM login_failures WHERE key = $1', [emailKey(email)]);
}
