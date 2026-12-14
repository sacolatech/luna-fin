/** Estados do Brasil (sigla da UF) e a região de cada um. */
export const STATE_REGION: Record<string, string> = {
  AC: 'Norte', AP: 'Norte', AM: 'Norte', PA: 'Norte', RO: 'Norte', RR: 'Norte', TO: 'Norte',
  AL: 'Nordeste', BA: 'Nordeste', CE: 'Nordeste', MA: 'Nordeste', PB: 'Nordeste', PE: 'Nordeste',
  PI: 'Nordeste', RN: 'Nordeste', SE: 'Nordeste',
  DF: 'Centro-Oeste', GO: 'Centro-Oeste', MT: 'Centro-Oeste', MS: 'Centro-Oeste',
  ES: 'Sudeste', MG: 'Sudeste', RJ: 'Sudeste', SP: 'Sudeste',
  PR: 'Sul', RS: 'Sul', SC: 'Sul',
};

export const regionOf = (state: string | null | undefined): string | null =>
  state ? (STATE_REGION[state.trim().toUpperCase()] ?? null) : null;

/** Só os dígitos do telefone; válido com DDD (dois dígitos de 1 a 9) e 8 ou 9 dígitos depois. */
export function normalizePhone(raw: string | null): string | null {
  if (raw === null) return null;
  const digits = raw.replace(/\D/g, '').replace(/^55(?=\d{10,11}$)/, '');
  return /^[1-9]{2}(9\d{8}|[2-8]\d{7})$/.test(digits) ? digits : null;
}

/** CEP com 8 dígitos (aceita "50000-000"). */
export function normalizeCep(raw: string | null): string | null {
  if (raw === null) return null;
  const digits = raw.replace(/\D/g, '');
  return /^\d{8}$/.test(digits) && digits !== '00000000' ? digits : null;
}
