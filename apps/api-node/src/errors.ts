const CODES = {
  VALIDATION_ERROR: [422, 'Dados inválidos'],
  BAD_REQUEST: [400, 'Requisição inválida'],
  UNAUTHORIZED: [401, 'Não autenticado'],
  INVALID_CREDENTIALS: [401, 'Credenciais inválidas'],
  FORBIDDEN: [403, 'Acesso negado'],
  NOT_FOUND: [404, 'Recurso não encontrado'],
  METHOD_NOT_ALLOWED: [405, 'Método não permitido'],
  CONFLICT: [409, 'Conflito'],
  EMAIL_ALREADY_REGISTERED: [409, 'E-mail já cadastrado'],
  STALE_VERSION: [409, 'O registro foi alterado por outra pessoa'],
  ACCOUNT_DELETION_PENDING: [423, 'Exclusão da conta pendente'],
  NO_PENDING_DELETION: [409, 'Não há exclusão pendente'],
  INVALID_RESET_TOKEN: [400, 'Link de redefinição inválido ou expirado'],
  TOO_MANY_REQUESTS: [429, 'Muitas solicitações'],
  CATEGORY_NAME_TAKEN: [409, 'Já existe uma categoria com este nome'],
  ACCOUNT_IN_USE: [409, 'Conta com lançamentos'],
  ACCOUNT_NAME_TAKEN: [409, 'Já existe uma conta ativa com este nome'],
  ACCOUNT_INACTIVE: [422, 'Conta inativa'],
  CATEGORY_IN_USE: [409, 'Categoria em uso'],
  INVOICE_BALANCE_VIOLATION: [409, 'Saldo da fatura violado'],
  ACCOUNT_SUSPENDED: [403, 'Conta suspensa'],
  ADMIN_DECISION_LOCKED: [403, 'Decisão administrativa em vigor'],
  MAINTENANCE: [503, 'Sistema em manutenção'],
  SIGNUPS_CLOSED: [403, 'Cadastros encerrados'],
  ROOT_PROTECTED: [403, 'Administrador raiz protegido'],
  LAST_ADMIN: [409, 'Último administrador ativo'],
  INVITATION_EXPIRED: [410, 'Convite inválido ou expirado'],
  SELF_ACTION_FORBIDDEN: [409, 'Ação não permitida na própria conta'],
  REAUTH_FAILED: [403, 'Senha de confirmação incorreta'],
  INVALID_CONFIRMATION: [422, 'Confirmação inválida'],
  MAIL_DELIVERY_FAILED: [502, 'Falha no envio do e-mail'],
  DELETION_ALREADY_EXECUTED: [409, 'Exclusão já executada'],
  ACCOUNT_NOT_USABLE: [409, 'Conta indisponível para a operação'],
  EMAIL_CHANGE_CODE_INVALID: [422, 'Código de confirmação inválido'],
  REASON_NAME_TAKEN: [409, 'Já existe um motivo com este nome'],
  LAST_ACTIVE_REASON: [409, 'Último motivo ativo'],
  BOX_NAME_TAKEN: [409, 'Já existe uma caixinha com este nome'],
  BOX_NOT_EMPTY: [409, 'Caixinha com dinheiro'],
  BOX_INSUFFICIENT: [422, 'Saldo insuficiente na caixinha'],
  INTERNAL_ERROR: [500, 'Erro interno'],
} as const;

export type ErrorCode = keyof typeof CODES;

export interface FieldError {
  field: string;
  message: string;
}

export class ApiError extends Error {
  readonly extras: Record<string, unknown> = {};
  readonly errors: FieldError[] = [];
  readonly headers: Record<string, string> = {};

  constructor(
    readonly code: ErrorCode,
    detail: string,
  ) {
    super(detail);
  }

  with(key: string, value: unknown): this {
    this.extras[key] = value;
    return this;
  }

  field(field: string, message: string): this {
    this.errors.push({ field, message });
    return this;
  }

  header(name: string, value: string): this {
    this.headers[name] = value;
    return this;
  }

  get status(): number {
    return CODES[this.code][0];
  }

  body(instance: string): Record<string, unknown> {
    const body: Record<string, unknown> = {
      type: 'https://gefinc.app/problems/' + this.code.toLowerCase().replace(/_/g, '-'),
      title: CODES[this.code][1],
      status: this.status,
      detail: this.message,
      instance,
      code: this.code,
      ...this.extras,
    };
    if (this.errors.length > 0) {
      body.errors = this.errors;
    }
    return body;
  }
}

export const notFound = (detail: string) => new ApiError('NOT_FOUND', detail);
export const validation = (detail = 'Há campos inválidos.') =>
  new ApiError('VALIDATION_ERROR', detail);
export const invalidField = (field: string, message: string) =>
  validation().field(field, message);
export const badParam = () => new ApiError('BAD_REQUEST', 'Parâmetro ausente ou inválido.');
export const staleVersion = (detail: string) => new ApiError('STALE_VERSION', detail);
