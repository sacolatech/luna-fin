import { Component, computed, input } from '@angular/core';

let nextGradient = 0;

/**
 * Logo do Luna Fin: o símbolo (carteira com notas, no gradiente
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
      <mask [attr.id]="maskId" maskUnits="userSpaceOnUse" x="0" y="0" width="128" height="128">
        <rect width="128" height="128" fill="#fff" />
        <path d="M21 45 H94 Q104 45 104 55 V60" fill="none" stroke="#000" stroke-width="6" stroke-linecap="round" />
        <rect x="78" y="62" width="46" height="40" rx="12" fill="#000" />
      </mask>
      <path d="M24 40 L74 10 L86 30 L44 46 Z" fill="none" [attr.stroke]="gradientRef" stroke-width="6" stroke-linejoin="round" />
      <path d="M48 44 L94 24 L100 44 Z" [attr.fill]="gradientRef" [attr.stroke]="gradientRef" stroke-width="6" stroke-linejoin="round" />
      <rect x="8" y="34" width="104" height="86" rx="17" [attr.fill]="gradientRef" [attr.mask]="maskRef" />
      <rect x="84" y="68" width="34" height="28" rx="8" fill="none" [attr.stroke]="gradientRef" stroke-width="6" />
      <circle cx="98" cy="82" r="8" [attr.fill]="gradientRef" />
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
  protected readonly maskId = `lf-cut-${nextGradient - 1}`;
  protected readonly maskRef = `url(#${this.maskId})`;
}
