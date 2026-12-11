/**
 * Versão nova publicada com a página ainda aberta: os pedaços antigos do site (chunks) somem
 * e abrir uma tela pela primeira vez falha em silêncio ("não funciona nada" no computador).
 * Quando isso acontece, a página recarrega sozinha (uma vez) e já abre na versão nova.
 */
const STALE_CHUNK = /dynamically imported module|Importing a module script failed|error loading dynamically imported module|ChunkLoadError|Loading chunk [\w-]+ failed|is not a valid JavaScript MIME type|MIME type of ["']?text\/html/i;
const GUARD_KEY = 'luna-fin:stale-reload-at';
const GUARD_MS = 15_000;

export function isStaleChunkError(error: unknown): boolean {
  const message = error instanceof Error ? `${error.name} ${error.message}` : String(error ?? '');
  return STALE_CHUNK.test(message);
}

/** Recarrega para a versão nova; não repete em menos de 15 s (evita laço se o problema for outro). */
export function reloadForNewVersion(url?: string): boolean {
  if (typeof window === 'undefined') {
    return false;
  }
  try {
    const last = Number(sessionStorage.getItem(GUARD_KEY) ?? 0);
    if (Date.now() - last < GUARD_MS) {
      return false;
    }
    sessionStorage.setItem(GUARD_KEY, String(Date.now()));
  } catch {
    // Sem sessionStorage (modo privado antigo): recarrega mesmo assim.
  }
  window.location.assign(url ?? window.location.href);
  return true;
}

/** Ouve falhas de carregamento fora do roteador (ex.: import dinâmico dentro de um componente). */
export function watchStaleBuild(): void {
  window.addEventListener('unhandledrejection', (event) => {
    if (isStaleChunkError(event.reason)) {
      reloadForNewVersion();
    }
  });
  window.addEventListener('vite:preloadError', () => reloadForNewVersion());
}
