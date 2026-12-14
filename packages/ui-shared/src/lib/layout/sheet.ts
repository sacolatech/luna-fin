import { Component, DestroyRef, ElementRef, Injector, afterNextRender, effect, inject, input, output, untracked, viewChild } from '@angular/core';
import { Icon } from '../icons/icon';

/** Painéis abertos, do mais antigo ao mais novo: só o de cima reage ao Escape (há painéis dentro de painéis). */
const OPEN_SHEETS: Sheet[] = [];

/**
 * Trata o "Voltar" do sistema (ex.: botão do Android) fechando o painel de cima. Devolve `true` quando havia um
 * painel aberto (mesmo que ele não possa ser dispensado agora), para o Voltar não vazar para a navegação.
 */
export function closeTopSheet(): boolean {
  const top = OPEN_SHEETS[OPEN_SHEETS.length - 1];
  if (!top) {
    return false;
  }
  top.dismissFromBack();
  return true;
}

const FOCUSABLE =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * Painel (modal) centralizado na tela, para filtros e
 * formulários curtos. Diálogo modal acessível: rótulo, foco preso, Escape e toque no fundo fecham,
 * e o foco volta para quem o abriu.
 */
@Component({
  selector: 'gef-sheet',
  imports: [Icon],
  template: `
    @if (open()) {
      <div class="gef-sheet-backdrop" [class.gef-sheet-backdrop-left]="side() === 'left'" [class.gef-sheet-backdrop-right]="side() === 'right'" role="presentation" (click)="onBackdrop($event)" (keydown)="onKeydown($event)">
        <div #dialog class="gef-sheet" [class.gef-sheet-left]="side() === 'left'" [class.gef-sheet-right]="side() === 'right'" [attr.role]="role()" aria-modal="true" [attr.aria-label]="heading()" [attr.aria-describedby]="describedBy()">
          <header class="flex items-center justify-between gap-3" [class]="side() !== 'bottom' ? 'shrink-0 border-b border-gefinc-border px-4 py-3' : 'gef-sheet-head'">
            <h2 class="text-title-md font-bold text-gefinc-text">{{ heading() }}</h2>
            <button type="button" class="gef-icon-btn border border-gefinc-field-border" aria-label="Fechar" (click)="requestClose()">
              <gef-icon name="close" [size]="18" />
            </button>
          </header>
          <ng-content />
        </div>
      </div>
    }
  `,
  host: { '(document:keydown.escape)': 'onDocumentEscape()' },
})
export class Sheet {
  private readonly dialog = viewChild<ElementRef<HTMLElement>>('dialog');

  /** Escape fecha o painel mesmo quando o foco ficou fora dele, mas só o painel de cima (se houver mais de um). */
  protected onDocumentEscape(): void {
    if (this.open() && OPEN_SHEETS[OPEN_SHEETS.length - 1] === this) {
      this.requestClose();
    }
  }

  readonly heading = input.required<string>();
  readonly open = input.required<boolean>();
  /** `bottom` (padrão) sobe da base da tela; `left` abre como gaveta lateral do menu. */
  readonly side = input<'bottom' | 'left' | 'right'>('bottom');
  /** `alertdialog` para confirmações que exigem uma resposta (ex.: exclusão); o padrão é `dialog`. */
  readonly role = input<'dialog' | 'alertdialog'>('dialog');
  /** Seletor CSS do elemento que recebe o foco ao abrir; sem ele (ou sem correspondência), o primeiro focável. */
  readonly initialFocus = input<string | null>(null);
  /** Com `false` (ex.: operação em andamento), Escape, toque no fundo e "Fechar" são ignorados. */
  readonly dismissible = input<boolean>(true);
  /** Id do elemento que descreve o painel (`aria-describedby`). */
  readonly describedBy = input<string | null>(null);
  readonly closed = output<void>();

  private readonly injector = inject(Injector);
  private opener: HTMLElement | null = null;

  constructor() {
    // Um painel destruído com a tela (ex.: sair da conta com o menu aberto) não pode ficar na pilha: o Voltar o engoliria.
    inject(DestroyRef).onDestroy(() => {
      const index = OPEN_SHEETS.indexOf(this);
      if (index !== -1) {
        OPEN_SHEETS.splice(index, 1);
      }
    });
    effect(() => {
      const open = this.open();
      untracked(() => {
        const index = OPEN_SHEETS.indexOf(this);
        if (open && index === -1) {
          OPEN_SHEETS.push(this);
        } else if (!open && index !== -1) {
          OPEN_SHEETS.splice(index, 1);
        }
        if (open) {
          this.opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
          afterNextRender(() => this.focusInitial(), { injector: this.injector });
        } else if (this.opener) {
          this.opener.focus();
          this.opener = null;
        }
      });
    });
  }

  /** Só o toque no fundo fecha; toques dentro do painel sobem até aqui e são ignorados. */
  protected onBackdrop(event: MouseEvent): void {
    if (event.target === event.currentTarget) {
      this.requestClose();
    }
  }

  /** Pedido de fechar vindo do "Voltar" do sistema; respeita `dismissible` como os outros caminhos. */
  dismissFromBack(): void {
    this.requestClose();
  }

  protected requestClose(): void {
    if (this.dismissible()) {
      this.closed.emit();
    }
  }

  private focusInitial(): void {
    const selector = this.initialFocus();
    const dialog = this.dialog()?.nativeElement;
    const preferred = selector && dialog ? dialog.querySelector<HTMLElement>(selector) : null;
    (preferred ?? this.focusables()[0])?.focus();
  }

  protected onKeydown(event: KeyboardEvent): void {
    if (event.key === 'Escape') {
      event.stopPropagation();
      this.requestClose();
      return;
    }
    if (event.key !== 'Tab') {
      return;
    }
    const items = this.focusables();
    if (items.length === 0) {
      return;
    }
    event.stopPropagation(); // um painel dentro de outro não pode ser tratado também pelo de fora
    const first = items[0];
    const last = items[items.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }

  private focusables(): HTMLElement[] {
    const dialog = this.dialog()?.nativeElement;
    if (!dialog) {
      return [];
    }
    // ignora os campos de um painel aninhado: eles pertencem ao outro painel
    return Array.from(dialog.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((el) => el.closest('[role="dialog"], [role="alertdialog"]') === dialog);
  }
}
