import type { Transfer } from '@gefinc/core-models';

type Labeled = Pick<Transfer, 'fromAccountId' | 'toAccountId' | 'fromBoxId' | 'toBoxId'>;

/**
 * Texto da transferência na lista. Filtrando por uma conta, o rótulo conta o que aconteceu com ela
 * ("Transferência para X" quando ela é a origem, "Transferência de X" quando é o destino); sem filtro,
 * "X para Y". Com caixinha: dentro da mesma conta vira "Guardado na caixinha X" ou "Resgatado da
 * caixinha X"; entre contas, a caixinha aparece no lugar da conta ("Nubank para caixinha X (Inter)").
 */
export function transferLabel(
  transfer: Labeled,
  filterAccountId: number,
  nameOf: (id: number) => string,
  boxNameOf: (id: number) => string = () => '',
): string {
  const fromBox = transfer.fromBoxId ?? null;
  const toBox = transfer.toBoxId ?? null;
  if (transfer.fromAccountId === transfer.toAccountId) {
    // Sem filtro, o banco entre parênteses diferencia caixinhas de mesmo nome em contas diferentes.
    const bank = filterAccountId === transfer.fromAccountId ? '' : ` (${nameOf(transfer.fromAccountId)})`;
    if (toBox !== null && fromBox === null) return `Guardado na caixinha ${boxNameOf(toBox)}${bank}`;
    if (fromBox !== null && toBox === null) return `Resgatado da caixinha ${boxNameOf(fromBox)}${bank}`;
    if (fromBox !== null && toBox !== null) return `Da caixinha ${boxNameOf(fromBox)} para a caixinha ${boxNameOf(toBox)}${bank}`;
  }
  const place = (accountId: number, boxId: number | null) =>
    boxId === null ? nameOf(accountId) : `caixinha ${boxNameOf(boxId)} (${nameOf(accountId)})`;
  const from = place(transfer.fromAccountId, fromBox);
  const to = place(transfer.toAccountId, toBox);
  if (filterAccountId !== 0 && transfer.fromAccountId === filterAccountId) {
    return fromBox === null ? `Transferência para ${to}` : `Da caixinha ${boxNameOf(fromBox)} para ${to}`;
  }
  if (filterAccountId !== 0 && transfer.toAccountId === filterAccountId) {
    return toBox === null ? `Transferência de ${from}` : `De ${from} para a caixinha ${boxNameOf(toBox)}`;
  }
  return `${capitalize(from)} para ${to}`;
}

function capitalize(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}
