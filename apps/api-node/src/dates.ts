/** Datas como texto "AAAA-MM-DD" e meses como "AAAA-MM", no fuso de São Paulo. */

const ZONE = 'America/Sao_Paulo';
const formatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

export function today(): string {
  return formatter.format(new Date());
}

export function dateInZone(instant: Date): string {
  return formatter.format(instant);
}

export function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

export function pad(n: number, width = 2): string {
  return String(n).padStart(width, '0');
}

export function fmtDate(year: number, month: number, day: number): string {
  return `${pad(year, 4)}-${pad(month)}-${pad(day)}`;
}

export function parseDate(text: string): [number, number, number] {
  const [y, m, d] = text.split('-').map(Number);
  return [y, m, d];
}

export function isValidDate(text: unknown): text is string {
  if (typeof text !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(text)) return false;
  const [y, m, d] = parseDate(text);
  return m >= 1 && m <= 12 && d >= 1 && d <= daysInMonth(y, m);
}

export function isValidMonth(text: unknown): text is string {
  if (typeof text !== 'string' || !/^\d{4}-\d{2}$/.test(text)) return false;
  const m = Number(text.slice(5));
  return m >= 1 && m <= 12;
}

/** "AAAA-MM" → [ano, mês] */
export function parseMonth(text: string): [number, number] {
  return [Number(text.slice(0, 4)), Number(text.slice(5, 7))];
}

export function fmtMonth(year: number, month: number): string {
  return `${pad(year, 4)}-${pad(month)}`;
}

export function addMonths(year: number, month: number, n: number): [number, number] {
  const index = year * 12 + (month - 1) + n;
  return [Math.floor(index / 12), (index % 12) + 1];
}

export function plusMonths(ym: string, n: number): string {
  const [y, m] = parseMonth(ym);
  return fmtMonth(...addMonths(y, m, n));
}

/** Primeiro dia do mês da data/mês informado. */
export function firstDay(dateOrMonth: string): string {
  return dateOrMonth.slice(0, 7) + '-01';
}

export function monthOf(date: string): string {
  return date.slice(0, 7);
}

export function lastDay(ym: string): string {
  const [y, m] = parseMonth(ym);
  return fmtDate(y, m, daysInMonth(y, m));
}

/** Dia do mês limitado ao tamanho do mês. */
export function atDay(ym: string, day: number): string {
  const [y, m] = parseMonth(ym);
  return fmtDate(y, m, Math.min(day, daysInMonth(y, m)));
}

export function dayOf(date: string): number {
  return Number(date.slice(8, 10));
}

export function daysBetween(from: string, to: string): number {
  const a = Date.UTC(...(parseDate(from).map((v, i) => (i === 1 ? v - 1 : v)) as [number, number, number]));
  const b = Date.UTC(...(parseDate(to).map((v, i) => (i === 1 ? v - 1 : v)) as [number, number, number]));
  return Math.round((b - a) / 86_400_000);
}

/** Vencimento da fatura em que cai uma compra no cartão. */
export function invoiceDueDate(purchaseDate: string, closingDay: number, dueDay: number): string {
  const purchaseMonth = monthOf(purchaseDate);
  const [py, pm] = parseMonth(purchaseMonth);
  const closingInPurchaseMonth = Math.min(closingDay, daysInMonth(py, pm));
  const closingMonth =
    dayOf(purchaseDate) <= closingInPurchaseMonth ? purchaseMonth : plusMonths(purchaseMonth, 1);
  const dueMonth = dueDay > closingDay ? closingMonth : plusMonths(closingMonth, 1);
  return atDay(dueMonth, dueDay);
}

export function fixedOccurrenceDueDate(
  originalPurchaseDate: string,
  ym: string,
  closingDay: number,
  dueDay: number,
): string {
  const purchase = atDay(ym, dayOf(originalPurchaseDate));
  return invoiceDueDate(purchase, closingDay, dueDay);
}
