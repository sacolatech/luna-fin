import { Injectable, signal } from '@angular/core';

/** Largura a partir da qual as telas usam a apresentação de desktop (tabelas). */
const COMPACT_QUERY = '(max-width: 767px)';
/** Abaixo desta largura (tablet e notebook pequeno), as listas mais largas usam cartões em vez de tabela. */
const CARDS_QUERY = '(max-width: 1279px)';

/**
 * Diz se a tela é "compacta" (celular). As telas compartilhadas entre web e mobile escolhem por
 * aqui entre tabela (desktop) e lista de cartões (celular), sem duplicar o DOM com CSS.
 */
@Injectable({ providedIn: 'root' })
export class Viewport {
  private readonly query = typeof window.matchMedia === 'function' ? window.matchMedia(COMPACT_QUERY) : null;

  private readonly cardsQuery = typeof window.matchMedia === 'function' ? window.matchMedia(CARDS_QUERY) : null;

  readonly compact = signal(this.query?.matches ?? false);
  /** Tela sem largura para as tabelas largas (lançamentos, contas): até 1279 px. */
  readonly cards = signal(this.cardsQuery?.matches ?? false);

  constructor() {
    this.query?.addEventListener('change', (event) => this.compact.set(event.matches));
    this.cardsQuery?.addEventListener('change', (event) => this.cards.set(event.matches));
  }
}
