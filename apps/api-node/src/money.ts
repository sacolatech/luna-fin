/** Dinheiro em centavos (bigint) para nunca perder precisão. */

export function cents(value: string | number | null | undefined): bigint {
  if (value === null || value === undefined) return 0n;
  const text = String(value).trim();
  const match = /^(-)?(\d+)(?:\.(\d+))?$/.exec(text);
  if (!match) throw new Error('Valor numérico inválido: ' + text);
  const [, sign, int, frac = ''] = match;
  const fraction = (frac + '00').slice(0, 2);
  const result = BigInt(int) * 100n + BigInt(fraction);
  return sign ? -result : result;
}

export function money(value: bigint | string | number | null | undefined): string {
  const c = typeof value === 'bigint' ? value : cents(value);
  const negative = c < 0n;
  const abs = negative ? -c : c;
  const int = abs / 100n;
  const frac = (abs % 100n).toString().padStart(2, '0');
  return (negative ? '-' : '') + int.toString() + '.' + frac;
}

/** R$ 1.234,56 no formato brasileiro. */
export function brl(value: bigint): string {
  const negative = value < 0n;
  const abs = negative ? -value : value;
  const int = (abs / 100n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  const frac = (abs % 100n).toString().padStart(2, '0');
  return (negative ? '-' : '') + 'R$ ' + int + ',' + frac;
}

export function sign(value: bigint): number {
  return value > 0n ? 1 : value < 0n ? -1 : 0;
}
