import { ApiError, badParam, validation } from './errors.js';
import { isValidDate, isValidMonth } from './dates.js';

const MONEY = /^-?\d+\.\d{2}$/;

/** Corpo ilegível: tipo errado, JSON inválido, enum desconhecido (igual ao Spring). */
export const unreadable = () => new ApiError('BAD_REQUEST', 'Corpo da requisição ilegível.');

type Body = Record<string, unknown>;

/**
 * Lê os campos do corpo com conversão de tipo (erro de tipo = 400) e acumula as violações de
 * regra (422 "Há campos inválidos.") até check().
 */
export class Reader {
  private readonly errors = validation();

  constructor(private readonly body: Body) {}

  private raw(name: string): unknown {
    const value = this.body[name];
    return value === undefined ? null : value;
  }

  str(name: string): string | null {
    const v = this.raw(name);
    if (v === null) return null;
    if (typeof v === 'string') return v;
    if (typeof v === 'number' || typeof v === 'boolean') return String(v);
    throw unreadable();
  }

  long(name: string): number | null {
    const v = this.raw(name);
    if (v === null) return null;
    if (typeof v === 'number' && Number.isInteger(v)) return v;
    if (typeof v === 'string' && /^-?\d+$/.test(v.trim())) return Number(v.trim());
    throw unreadable();
  }

  bool(name: string): boolean | null {
    const v = this.raw(name);
    if (v === null) return null;
    if (typeof v === 'boolean') return v;
    if (v === 'true' || v === 'false') return v === 'true';
    throw unreadable();
  }

  enumOf<T extends string>(name: string, values: readonly T[]): T | null {
    const v = this.raw(name);
    if (v === null || v === '') return null;
    if (typeof v === 'string' && (values as readonly string[]).includes(v)) return v as T;
    throw unreadable();
  }

  date(name: string): string | null {
    const v = this.raw(name);
    if (v === null) return null;
    if (isValidDate(v)) return v;
    throw unreadable();
  }

  month(name: string): string | null {
    const v = this.raw(name);
    if (v === null) return null;
    if (isValidMonth(v)) return v;
    throw unreadable();
  }

  /** Valor monetário: string com 2 casas exatas. */
  money(name: string): string | null {
    const v = this.raw(name);
    if (v === null) return null;
    if (typeof v !== 'string') {
      throw validation('O valor monetário deve ser uma string decimal, ex.: "10.00"');
    }
    if (!MONEY.test(v)) {
      throw validation('Valor monetário inválido: use exatamente 2 casas decimais, ex.: "10.00"');
    }
    return v;
  }

  fail(field: string, message: string): void {
    this.errors.field(field, message);
  }

  require(field: string, value: unknown, message: string): void {
    if (value === null || value === undefined) this.fail(field, message);
  }

  notBlank(field: string, value: string | null, message: string): void {
    if (value === null || value.trim() === '') this.fail(field, message);
  }

  maxLen(field: string, value: string | null, max: number, message: string): void {
    if (value !== null && [...value].length > max) this.fail(field, message);
  }

  check(): void {
    if (this.errors.errors.length > 0) throw this.errors;
  }
}

export async function readBody(request: Request, optional = false): Promise<Reader> {
  const text = await request.text();
  if (text.trim() === '') {
    if (optional) return new Reader({});
    throw unreadable();
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw unreadable();
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    if (optional && parsed === null) return new Reader({});
    throw unreadable();
  }
  return new Reader(parsed as Body);
}

/** Regras de valor monetário positivo usadas em vários DTOs. */
export function positiveMoney(r: Reader, field: string, value: string | null): void {
  if (value === null) return;
  const negative = value.startsWith('-');
  const digits = value.replace('-', '').split('.')[0].replace(/^0+(?=\d)/, '');
  if (negative || /^0+\.00$/.test(value.replace('-', ''))) {
    r.fail(field, 'O valor deve ser maior que zero.');
  }
  if (digits.length > 15) r.fail(field, 'Valor fora do limite permitido.');
}

export function digitsLimit(r: Reader, field: string, value: string | null): void {
  if (value === null) return;
  const digits = value.replace('-', '').split('.')[0].replace(/^0+(?=\d)/, '');
  if (digits.length > 15) r.fail(field, 'Valor fora do limite permitido.');
}

// ---- parâmetros de consulta -------------------------------------------------------------

export function qLong(value: string | undefined, required = false): number | null {
  if (value === undefined || value === '') {
    if (required) throw badParam();
    return null;
  }
  if (!/^-?\d+$/.test(value)) throw badParam();
  return Number(value);
}

export function qInt(value: string | undefined, fallback: number): number {
  if (value === undefined || value === '') return fallback;
  if (!/^-?\d+$/.test(value)) throw badParam();
  return Number(value);
}

export function qMonth(value: string | undefined, required = false): string | null {
  if (value === undefined || value === '') {
    if (required) throw badParam();
    return null;
  }
  if (!isValidMonth(value)) throw badParam();
  return value;
}

export function qDate(value: string | undefined, required = false): string | null {
  if (value === undefined || value === '') {
    if (required) throw badParam();
    return null;
  }
  if (!isValidDate(value)) throw badParam();
  return value;
}

export function qEnum<T extends string>(value: string | undefined, values: readonly T[]): T | null {
  if (value === undefined || value === '') return null;
  if (!(values as readonly string[]).includes(value)) throw badParam();
  return value as T;
}

export function qBool(value: string | undefined, fallback: boolean): boolean {
  if (value === undefined || value === '') return fallback;
  if (value === 'true' || value === 'false') return value === 'true';
  throw badParam();
}

export function pathId(value: string): number {
  if (!/^\d+$/.test(value)) throw badParam();
  return Number(value);
}
