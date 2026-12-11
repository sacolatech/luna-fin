import { one, rows, type Db } from './db.js';
import { today } from './dates.js';
import { ApiError, notFound } from './errors.js';
import { cents, money } from './money.js';

export type AccountType = 'CHECKING' | 'CASH' | 'CREDIT_CARD' | 'STORE_CREDIT';
export const ACCOUNT_TYPES = ['CHECKING', 'CASH', 'CREDIT_CARD', 'STORE_CREDIT'] as const;
export type CategoryType = 'INCOME' | 'EXPENSE';
export const CATEGORY_TYPES = ['INCOME', 'EXPENSE'] as const;
export type RecurrenceType = 'FIXED' | 'VARIABLE' | 'INSTALLMENT';
export const RECURRENCE_TYPES = ['FIXED', 'VARIABLE', 'INSTALLMENT'] as const;
export const TRANSACTION_STATUSES = ['PENDING', 'PAID'] as const;

export interface Account {
  id: number;
  user_id: number;
  name: string;
  type: AccountType;
  closing_day: number | null;
  due_day: number | null;
  holder_type: 'PF' | 'PJ' | null;
  icon: string | null;
  bank_account_id: number | null;
  color_hex: string | null;
  image_data: string | null;
  opening_balance: string;
  include_in_balance: boolean;
  active: boolean;
  version: number;
}

export const holdsBalance = (a: Pick<Account, 'type'>) => a.type === 'CHECKING' || a.type === 'CASH';
export const isCard = (a: Pick<Account, 'type'>) => a.type === 'CREDIT_CARD';
export const isStoreCredit = (a: Pick<Account, 'type'>) => a.type === 'STORE_CREDIT';

export async function findAccount(
  client: Db,
  userId: number,
  id: number,
  forUpdate = false,
): Promise<Account | undefined> {
  return one<Account>(
    client,
    `SELECT * FROM accounts WHERE id = $1 AND user_id = $2${forUpdate ? ' FOR UPDATE' : ''}`,
    [id, userId],
  );
}

export async function accountsOfUser(client: Db, userId: number): Promise<Account[]> {
  return rows<Account>(client, 'SELECT * FROM accounts WHERE user_id = $1 ORDER BY lower(name)', [
    userId,
  ]);
}

export interface Category {
  id: number;
  user_id: number;
  name: string;
  type: CategoryType;
  color_hex: string;
}

export async function findCategory(
  client: Db,
  userId: number,
  id: number,
): Promise<Category | undefined> {
  return one<Category>(client, 'SELECT * FROM categories WHERE id = $1 AND user_id = $2', [
    id,
    userId,
  ]);
}

export interface Group {
  id: number;
  user_id: number;
  description: string;
  recurrence_type: RecurrenceType;
  total_installments: number;
  total_amount: string;
  account_id: number;
  category_id: number;
  purchase_date: string;
  first_due_date: string;
  end_month: string | null;
  version: number;
}

export interface Tx {
  id: number;
  group_id: number;
  user_id: number;
  account_id: number;
  category_id: number;
  installment_number: number;
  reference_month: string;
  amount: string;
  due_date: string;
  payment_date: string | null;
  status: 'PENDING' | 'PAID';
  settled_by_payment_id: number | null;
  paid_from_account_id: number | null;
  version: number;
}

/** Receitas vencidas em conta/dinheiro entram sozinhas (como o IncomeSettlement do Java). */
export async function settleDueIncome(client: Db, userId: number): Promise<void> {
  await client.query(
    `UPDATE transactions t SET status = 'PAID', payment_date = t.due_date, version = t.version + 1
     WHERE t.user_id = $1 AND t.status = 'PENDING' AND t.due_date <= $2
       AND t.category_id IN (SELECT c.id FROM categories c WHERE c.user_id = $1 AND c.type = 'INCOME')
       AND t.account_id IN (SELECT a.id FROM accounts a WHERE a.user_id = $1
                            AND a.type IN ('CHECKING', 'CASH'))`,
    [userId, today()],
  );
}

export async function incomeCategoryIds(client: Db, userId: number): Promise<Set<number>> {
  const list = await rows<{ id: number }>(
    client,
    `SELECT id FROM categories WHERE user_id = $1 AND type = 'INCOME'`,
    [userId],
  );
  return new Set(list.map((r) => r.id));
}

export function txResponse(t: Tx, g: Group, incomeIds: Set<number>) {
  const overdue = t.status === 'PENDING' && t.due_date < today() && !incomeIds.has(t.category_id);
  return {
    id: t.id,
    groupId: t.group_id,
    accountId: t.account_id,
    categoryId: t.category_id,
    description: g.description,
    recurrenceType: g.recurrence_type,
    installmentNumber: t.installment_number,
    totalInstallments: g.total_installments,
    amount: money(t.amount),
    dueDate: t.due_date,
    paymentDate: t.payment_date,
    paidFromAccountId: t.paid_from_account_id,
    status: t.status,
    settledByInvoicePayment: t.settled_by_payment_id !== null,
    overdue,
    version: t.version,
  };
}

// ---- faturas -----------------------------------------------------------------------------

export interface InvoiceAmounts {
  total: bigint;
  paidIndividually: bigint;
  paidByInvoicePayments: bigint;
  remaining: bigint;
}

export async function invoiceAmounts(
  client: Db,
  userId: number,
  accountId: number,
  month: string,
): Promise<InvoiceAmounts> {
  const row = await one<{ total: string; individually: string; payments: string }>(
    client,
    `SELECT
       (SELECT COALESCE(sum(amount), 0) FROM transactions
         WHERE user_id = $1 AND account_id = $2 AND reference_month = $3) AS total,
       (SELECT COALESCE(sum(amount), 0) FROM transactions
         WHERE user_id = $1 AND account_id = $2 AND reference_month = $3
           AND status = 'PAID' AND settled_by_payment_id IS NULL) AS individually,
       (SELECT COALESCE(sum(amount), 0) FROM invoice_payments
         WHERE user_id = $1 AND account_id = $2 AND invoice_month = $3) AS payments`,
    [userId, accountId, month],
  );
  const total = cents(row!.total);
  const paidIndividually = cents(row!.individually);
  const paidByInvoicePayments = cents(row!.payments);
  return {
    total,
    paidIndividually,
    paidByInvoicePayments,
    remaining: total - paidIndividually - paidByInvoicePayments,
  };
}

/** Trava a conta se for cartão; devolve o cartão ou undefined. */
export async function lockIfCard(
  client: Db,
  userId: number,
  accountId: number,
): Promise<Account | undefined> {
  const account = await findAccount(client, userId, accountId, true);
  return account && isCard(account) ? account : undefined;
}

export async function assertNotOverpaid(
  client: Db,
  userId: number,
  accountId: number,
  months: Iterable<string>,
): Promise<void> {
  for (const month of new Set(months)) {
    const amounts = await invoiceAmounts(client, userId, accountId, month);
    if (amounts.remaining < 0n) {
      throw new ApiError(
        'INVOICE_BALANCE_VIOLATION',
        `A operação deixaria a fatura de ${month.slice(0, 7)} com pagamentos acima do total (R$ ${money(
          -amounts.remaining,
        )} a mais). Desfaça pagamentos da fatura antes.`,
      );
    }
  }
}

export async function hasInvoicePayments(
  client: Db,
  userId: number,
  accountId: number,
  month: string,
): Promise<boolean> {
  return !!(await one(
    client,
    'SELECT 1 FROM invoice_payments WHERE user_id = $1 AND account_id = $2 AND invoice_month = $3',
    [userId, accountId, month],
  ));
}

export const accountNotFound = () => notFound('Conta não encontrada.');
