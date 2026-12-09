import { Component, computed, input } from '@angular/core';

let nextGradient = 0;

/**
 * Logo do Luna Fin: o símbolo (lua crescente com barras de crescimento, no gradiente
 * Aurora FinTech) sozinho ou junto do nome. O desenho é o mesmo de `src/brand/gefinc-symbol.svg`.
 */
@Component({
  selector: 'gef-logo',
  template: `
    <svg
      viewBox="0 0 128 128"
      [attr.width]="size()"
      [attr.height]="size()"
      role="img"
      aria-label="Luna Fin"
      focusable="false"
    >
      <defs>
        <linearGradient [attr.id]="gradientId" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stop-color="#00E599" />
          <stop offset="1" stop-color="#00B4D8" />
        </linearGradient>
      </defs>
      <path d="M52.4 16.3 A50 50 0 1 0 106.1 79.7 A42 42 0 0 1 52.4 16.3 Z" [attr.fill]="gradientRef" />
      <rect x="66" y="54" width="9" height="16" rx="2.5" [attr.fill]="gradientRef" />
      <rect x="80" y="42" width="9" height="28" rx="2.5" [attr.fill]="gradientRef" />
      <rect x="94" y="30" width="9" height="40" rx="2.5" [attr.fill]="gradientRef" />
    </svg>
    @if (showName()) {
      <span class="gef-wordmark" [style.font-size.px]="size() * 0.6">Luna Fin</span>
    }
  `,
  host: { class: 'inline-flex items-center gap-2' },
})
export class Logo {
  /** `symbol` mostra só o símbolo; `full` (padrão) acrescenta o nome. */
  readonly variant = input<'symbol' | 'full'>('full');
  readonly size = input(32);

  protected readonly showName = computed(() => this.variant() === 'full');
  protected readonly gradientId = `gef-aurora-${nextGradient++}`;
  protected readonly gradientRef = `url(#${this.gradientId})`;
}
