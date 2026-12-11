import { db, one, rows, type Db } from '../db.js';
import { ApiError, invalidField, notFound, validation } from '../errors.js';
import { anonymousLabel, pseudoRef, type RequestOrigin } from '../security.js';

// Trilha de auditoria do painel (tabelas audit_log e audit_log_client), portada da versão Java.

export type AuditAction =
  | 'USER_DETAIL_OPENED'
  | 'USER_SUSPENDED'
  | 'USER_REACTIVATED'
  | 'LOGIN_LOCK_CLEARED'
  | 'SESSION_REVOKED'
  | 'SESSIONS_REVOKED_ALL'
  | 'SYSTEM_SESSIONS_REVOKED'
  | 'PASSWORD_RESET_SENT'
  | 'PASSWORD_RESET_FORCED'
  | 'USER_RENAMED'
  | 'EMAIL_CHANGE_REQUESTED'
  | 'EMAIL_CHANGE_CONFIRMED'
  | 'EMAIL_CHANGE_FAILED'
  | 'EMAIL_CHANGE_CANCELED'
  | 'ROLE_GRANTED'
  | 'ROLE_REVOKED'
  | 'DELETION_REQUESTED'
  | 'DELETION_ANTICIPATED'
  | 'DELETION_CANCELED'
  | 'ACCOUNT_ERASED'
  | 'COMMUNICATION_RESENT'
  | 'COMMUNICATION_DISCARDED'
  | 'EMAIL_TEST_SENT'
  | 'INVITATION_CREATED'
  | 'INVITATION_RESENT'
  | 'INVITATION_CANCELED'
  | 'REASON_CREATED'
  | 'REASON_UPDATED'
  | 'REASON_DEACTIVATED'
  | 'REASON_ACTIVATED'
  | 'PARAMETER_CHANGED'
  | 'ACCESS_DENIED'
  | 'REVERT_ATTEMPT';

const TEXTS: Record<string, [string, string]> = {
  USER_DETAIL_OPENED: ['Detalhe do usuário aberto', 'abrir o detalhe do usuário'],
  USER_SUSPENDED: ['Usuário suspenso', 'suspender o usuário'],
  USER_REACTIVATED: ['Usuário reativado', 'reativar o usuário'],
  LOGIN_LOCK_CLEARED: ['Bloqueio de login retirado', 'retirar o bloqueio de login'],
  SESSION_REVOKED: ['Sessão encerrada', 'encerrar a sessão'],
  SESSIONS_REVOKED_ALL: ['Todas as sessões encerradas', 'encerrar todas as sessões'],
  SYSTEM_SESSIONS_REVOKED: [
    'Sessões de todos os usuários encerradas',
    'encerrar as sessões de todos os usuários',
  ],
  PASSWORD_RESET_SENT: [
    'E-mail de redefinição de senha enviado',
    'enviar o e-mail de redefinição de senha',
  ],
  PASSWORD_RESET_FORCED: ['Redefinição de senha forçada', 'forçar a redefinição de senha'],
  USER_RENAMED: ['Nome de exibição alterado', 'alterar o nome de exibição'],
  EMAIL_CHANGE_REQUESTED: ['Troca de e-mail solicitada', 'solicitar a troca de e-mail'],
  EMAIL_CHANGE_CONFIRMED: ['Troca de e-mail confirmada', 'confirmar a troca de e-mail'],
  EMAIL_CHANGE_FAILED: ['Troca de e-mail não concluída', 'concluir a troca de e-mail'],
  EMAIL_CHANGE_CANCELED: ['Troca de e-mail cancelada', 'cancelar a troca de e-mail'],
  ROLE_GRANTED: ['Perfil de administrador concedido', 'conceder o perfil de administrador'],
  ROLE_REVOKED: ['Perfil de administrador retirado', 'retirar o perfil de administrador'],
  DELETION_REQUESTED: ['Exclusão da conta agendada', 'agendar a exclusão da conta'],
  DELETION_ANTICIPATED: ['Exclusão da conta antecipada', 'antecipar a exclusão da conta'],
  DELETION_CANCELED: ['Exclusão da conta cancelada', 'cancelar a exclusão da conta'],
  ACCOUNT_ERASED: ['Conta excluída definitivamente', 'excluir a conta definitivamente'],
  COMMUNICATION_RESENT: ['Comunicação reenviada', 'reenviar a comunicação'],
  COMMUNICATION_DISCARDED: ['Comunicação descartada', 'descartar a comunicação'],
  EMAIL_TEST_SENT: ['E-mail de teste enviado', 'enviar o e-mail de teste'],
  INVITATION_CREATED: ['Convite criado', 'criar o convite'],
  INVITATION_RESENT: ['Convite reenviado', 'reenviar o convite'],
  INVITATION_CANCELED: ['Convite cancelado', 'cancelar o convite'],
  REASON_CREATED: ['Motivo de exclusão criado', 'criar o motivo de exclusão'],
  REASON_UPDATED: ['Motivo de exclusão alterado', 'alterar o motivo de exclusão'],
  REASON_DEACTIVATED: ['Motivo de exclusão desativado', 'desativar o motivo de exclusão'],
  REASON_ACTIVATED: ['Motivo de exclusão ativado', 'ativar o motivo de exclusão'],
  PARAMETER_CHANGED: ['Parâmetro do sistema alterado', 'alterar o parâmetro do sistema'],
};

export const AUDIT_ACTIONS = [...Object.keys(TEXTS), 'ACCESS_DENIED', 'REVERT_ATTEMPT'];
const RESULTS = ['SUCCESS', 'REFUSED', 'FAILED'];
const DETAIL_KEYS = new Set([
  'field',
  'from',
  'to',
  'emailRef',
  'oldEmailRef',
  'oldNameRef',
  'days',
  'mode',
  'reasonId',
  'parameter',
  'count',
  'requestId',
]);

function summary(action: string, result: string): string {
  if (action === 'ACCESS_DENIED') return 'Acesso ao painel negado';
  if (action === 'REVERT_ATTEMPT') return 'Tentativa de reverter uma ação registrada';
  const [done, attempt] = TEXTS[action] ?? ['Ação registrada', 'registrar a ação'];
  if (result === 'SUCCESS') return done;
  if (result === 'REFUSED') return 'Tentativa recusada de ' + attempt;
  return 'Falha ao ' + attempt;
}

export interface AuditEntry {
  action: AuditAction;
  result?: 'SUCCESS' | 'REFUSED' | 'FAILED';
  actorKind?: 'ADMIN' | 'USER' | 'VISITOR' | 'SYSTEM';
  actorUserId?: number | null;
  targetUserId?: number | null;
  subject?: string | null;
  reasonText?: string | null;
  refusalCode?: string | null;
  details?: Record<string, string | number | boolean>;
}

export const hasNul = (value: string | null | undefined) => value != null && value.includes('\u0000');

async function persist(client: Db, e: AuditEntry, clientRef: string | null, dedupeKey: string | null) {
  const row = await one<{ id: number }>(
    client,
    `INSERT INTO audit_log (occurred_at, action, result, actor_kind, actor_user_id, target_user_id,
                            subject, reason_text, refusal_code, details, client_ref, dedupe_key)
     VALUES (date_trunc('milliseconds', now()), $1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10, $11) RETURNING id`,
    [
      e.action,
      e.result ?? 'SUCCESS',
      e.actorKind ?? 'ADMIN',
      e.actorUserId ?? null,
      e.targetUserId ?? null,
      e.subject ? e.subject.slice(0, 60) : null,
      e.reasonText ?? null,
      e.refusalCode ?? null,
      JSON.stringify(e.details ?? {}),
      clientRef,
      dedupeKey,
    ],
  );
  return row!.id;
}

/** Registra dentro da transação da própria ação. */
export function record(client: Db, entry: AuditEntry): Promise<number> {
  return persist(client, entry, null, null);
}

/** Registra fora da transação (a ação foi recusada e desfeita). Falha aqui nunca derruba a resposta. */
export async function recordRefusal(entry: AuditEntry): Promise<void> {
  try {
    await persist(db, entry, null, null);
  } catch {
    // a recusa já vai para a tela; perder o registro não muda o resultado
  }
}

/**
 * Tentativa com origem (acesso negado, senha de confirmação errada), deduplicada por 15 minutos
 * pela combinação ator + IP + alvo + ação.
 */
export async function recordAttempt(
  entry: AuditEntry,
  origin: RequestOrigin,
  decisionTarget: string | null,
): Promise<void> {
  try {
    const actor = entry.actorUserId == null ? 'V' : 'U' + entry.actorUserId;
    const dedupeKey = pseudoRef(
      'DEDUPE',
      [actor, origin.ip ?? '-', decisionTarget ?? '-', entry.action].join('|'),
    );
    const exists = await one(
      db,
      `SELECT 1 FROM audit_log WHERE dedupe_key = $1 AND occurred_at > now() - interval '15 minutes' LIMIT 1`,
      [dedupeKey],
    );
    if (exists) return;
    const id = await persist(db, entry, origin.ip ? pseudoRef('IP', origin.ip) : null, dedupeKey);
    if (origin.ip) {
      const identified = entry.actorKind === 'ADMIN' || entry.actorKind === 'USER';
      await db.query(
        `INSERT INTO audit_log_client (audit_id, user_id, ip, device_label, created_at)
         VALUES ($1, $2, $3, $4, now())`,
        [id, identified ? (entry.actorUserId ?? null) : null, origin.ip, origin.deviceLabel],
      );
    }
  } catch {
    // idem
  }
}

// ---- consulta ----------------------------------------------------------------------------

interface AuditRow {
  id: number;
  occurred_at: Date;
  action: string;
  result: string;
  actor_kind: string;
  actor_user_id: number | null;
  target_user_id: number | null;
  subject: string | null;
  reason_text: string | null;
  refusal_code: string | null;
  details: Record<string, unknown> | null;
  client_ref: string | null;
}

const COLUMNS = `id, occurred_at, action, result, actor_kind, actor_user_id, target_user_id, subject,
  reason_text, refusal_code, details, client_ref`;

async function labels(list: AuditRow[]): Promise<Map<number, string>> {
  const ids = new Set<number>();
  for (const r of list) {
    if (r.actor_user_id != null) ids.add(r.actor_user_id);
    if (r.target_user_id != null) ids.add(r.target_user_id);
  }
  if (ids.size === 0) return new Map();
  const found = await rows<{ id: number; email: string; name: string | null }>(
    db,
    'SELECT id, email, name FROM users WHERE id = ANY($1::bigint[])',
    [[...ids]],
  );
  return new Map(found.map((u) => [u.id, u.name && u.name.trim() !== '' ? u.name : u.email]));
}

function party(userId: number | null, names: Map<number, string>) {
  if (userId == null) return null;
  return { userId, label: names.get(userId) ?? anonymousLabel(userId) };
}

function view(r: AuditRow, names: Map<number, string>, client: unknown = null) {
  let actor;
  if (r.actor_kind === 'VISITOR') actor = { userId: null, label: 'visitante' };
  else if (r.actor_kind === 'SYSTEM') actor = { userId: null, label: 'sistema' };
  else actor = r.actor_user_id == null ? { userId: null, label: 'desconhecido' } : party(r.actor_user_id, names);
  let details: Record<string, unknown> | null = null;
  for (const [k, v] of Object.entries(r.details ?? {})) {
    if (DETAIL_KEYS.has(k) && v != null) (details ??= {})[k] = v;
  }
  return {
    id: r.id,
    occurredAt: r.occurred_at,
    action: r.action,
    result: r.result,
    actor,
    target: party(r.target_user_id, names),
    subject: r.subject,
    reason: r.reason_text,
    refusalCode: r.refusal_code,
    summary: summary(r.action, r.result),
    details,
    client,
  };
}

export async function recentByTarget(userId: number, limit: number) {
  const list = await rows<AuditRow>(
    db,
    `SELECT ${COLUMNS} FROM audit_log WHERE target_user_id = $1
     ORDER BY occurred_at DESC, id DESC LIMIT $2`,
    [userId, limit],
  );
  const names = await labels(list);
  return list.map((r) => view(r, names));
}

// Cursor opaco: base64url sem preenchimento de "<microssegundos>:<id>".
export function encodeCursor(at: Date, id: number): string {
  return Buffer.from(`${at.getTime() * 1000}:${id}`, 'utf8').toString('base64url');
}

export function decodeCursor(raw: string): { at: Date; id: number } | null {
  if (raw.length > 200 || !/^[A-Za-z0-9_-]+$/.test(raw)) return null;
  const payload = Buffer.from(raw, 'base64url').toString('utf8');
  const m = /^(\d+):(\d+)$/.exec(payload);
  if (!m) return null;
  const micros = Number(m[1]);
  const id = Number(m[2]);
  if (!Number.isSafeInteger(micros) || micros > 253_402_300_799_999_999 || id <= 0) return null;
  return { at: new Date(Math.floor(micros / 1000)), id };
}

/** Parâmetro de limite de página (1 a 100, padrão 50); texto não numérico = 400. */
export function pageLimit(raw: string | undefined, error: ApiError): number {
  if (raw === undefined || raw === '') return 50;
  if (!/^-?\d+$/.test(raw)) throw new ApiError('BAD_REQUEST', 'Parâmetro ausente ou inválido.');
  const n = Number(raw);
  if (n < 1 || n > 100) error.field('limit', 'O limite vai de 1 a 100.');
  return n;
}

export async function listAudit(q: Record<string, string | undefined>) {
  const invalid = validation();
  const parseInstant = (v: string) => {
    const t = v.trim();
    if (hasNul(t) || !/^\d{4}-\d{2}-\d{2}T/.test(t) || !/(Z|[+-]\d{2}:\d{2})$/.test(t)) return null;
    const d = new Date(t);
    return Number.isNaN(d.getTime()) ? null : d;
  };
  let from: Date | null = null;
  let to: Date | null = null;
  if (q.from && q.from.trim() !== '') {
    from = parseInstant(q.from);
    if (!from) invalid.field('from', 'Data inicial inválida.');
  }
  if (q.to && q.to.trim() !== '') {
    to = parseInstant(q.to);
    if (!to) invalid.field('to', 'Data final inválida.');
  }
  if (from && to && from > to) invalid.field('from', 'A data inicial não pode ser posterior à final.');
  const id = (v: string | undefined) => {
    if (v === undefined || v === '') return null;
    if (!/^-?\d+$/.test(v)) throw new ApiError('BAD_REQUEST', 'Parâmetro ausente ou inválido.');
    return Number(v);
  };
  const actorId = id(q.actorId);
  const targetUserId = id(q.targetUserId);
  const action = q.action && q.action.trim() !== '' ? q.action : null;
  if (action && !AUDIT_ACTIONS.includes(action)) invalid.field('action', 'Ação inválida.');
  const result = q.result && q.result.trim() !== '' ? q.result : null;
  if (result && !RESULTS.includes(result)) invalid.field('result', 'Resultado inválido.');
  let cursor = null;
  if (q.cursor && q.cursor.trim() !== '') {
    cursor = decodeCursor(q.cursor);
    if (!cursor) invalid.field('cursor', 'Cursor inválido.');
  }
  const limit = pageLimit(q.limit, invalid);
  if (invalid.errors.length > 0) throw invalid;

  const where: string[] = ['TRUE'];
  const args: unknown[] = [];
  const add = (sql: string, value: unknown) => {
    args.push(value);
    where.push(sql.replace('?', '$' + args.length));
  };
  if (from) add('occurred_at >= ?', from);
  if (to) add('occurred_at < ?', to);
  if (actorId !== null) add('actor_user_id = ?', actorId);
  if (targetUserId !== null) add('target_user_id = ?', targetUserId);
  if (action) add('action = ?', action);
  if (result) add('result = ?', result);
  if (cursor) {
    args.push(cursor.at, cursor.id);
    where.push(
      `(date_trunc('milliseconds', occurred_at) < $${args.length - 1}
        OR (date_trunc('milliseconds', occurred_at) = $${args.length - 1} AND id < $${args.length}))`,
    );
  }
  args.push(limit + 1);
  const list = await rows<AuditRow>(
    db,
    `SELECT ${COLUMNS} FROM audit_log WHERE ${where.join(' AND ')}
     ORDER BY date_trunc('milliseconds', occurred_at) DESC, id DESC LIMIT $${args.length}`,
    args,
  );
  const hasMore = list.length > limit;
  const page = hasMore ? list.slice(0, limit) : list;
  const names = await labels(page);
  const last = page[page.length - 1];
  return {
    content: page.map((r) => view(r, names)),
    nextCursor: hasMore ? encodeCursor(last.occurred_at, last.id) : null,
  };
}

export async function auditDetail(auditId: number) {
  const r =
    auditId > 0
      ? await one<AuditRow>(db, `SELECT ${COLUMNS} FROM audit_log WHERE id = $1`, [auditId])
      : null;
  if (!r) throw notFound('Registro de auditoria não encontrado.');
  const names = await labels([r]);
  let client = null;
  if (r.client_ref && r.client_ref.trim() !== '') {
    const ref = 'anônimo-' + r.client_ref.slice(0, 8);
    const c = await one<{ ip: string; device_label: string | null }>(
      db,
      'SELECT ip, device_label FROM audit_log_client WHERE audit_id = $1',
      [r.id],
    );
    client = { ref, ip: c?.ip ?? null, device: c?.device_label ?? null };
  }
  return view(r, names, client);
}

export const reasonInvalid = () => invalidField('reason', 'O texto contém caracteres inválidos.');
