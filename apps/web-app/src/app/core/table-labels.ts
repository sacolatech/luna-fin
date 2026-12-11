/**
 * Tabelas do painel de administração no celular: cada linha vira um cartão (CSS em web.css) e cada célula
 * precisa do nome da coluna ao lado do valor. Este observador copia o texto do cabeçalho (`th`) para o
 * atributo `data-label` das células, em qualquer `table.gef-table` que aparecer ou mudar na página.
 */
export function startTableLabels(root: Document = document): () => void {
  const label = (table: HTMLTableElement): void => {
    const heads = Array.from(table.tHead?.rows[0]?.cells ?? []).map((th) => {
      const visible = Array.from(th.childNodes)
        .filter((n) => !(n instanceof HTMLElement && n.classList.contains('sr-only')))
        .map((n) => n.textContent ?? '')
        .join('')
        .trim();
      return visible;
    });
    for (const body of Array.from(table.tBodies)) {
      for (const row of Array.from(body.rows)) {
        let col = 0;
        for (const cell of Array.from(row.cells)) {
          const text = heads[col] ?? '';
          if (cell.getAttribute('data-label') !== text) {
            cell.setAttribute('data-label', text);
          }
          col += cell.colSpan || 1;
        }
      }
    }
  };
  const run = (): void => root.querySelectorAll<HTMLTableElement>('table.gef-table').forEach(label);
  let queued = false;
  const observer = new MutationObserver(() => {
    if (queued) return;
    queued = true;
    queueMicrotask(() => {
      queued = false;
      run();
    });
  });
  observer.observe(root.body, { childList: true, subtree: true });
  run();
  return () => observer.disconnect();
}
