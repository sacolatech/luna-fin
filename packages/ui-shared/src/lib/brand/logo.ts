import { Component, computed, input } from '@angular/core';

let nextGradient = 0;

/**
 * Logo do Luna Fin: o mascote (carteira-gatinho roxa, sem fundo, que aparece bem nos dois temas) sozinho ou junto do nome.
 * O desenho é o mesmo de `src/brand/gefinc-symbol.svg` e dos ícones do app. Com `animated` (padrão) o gatinho pisca
 * de vez em quando e mexe a orelha; quem pede menos movimento no sistema vê o desenho parado.
 */
@Component({
  selector: 'gef-logo',
  template: `
    <svg
      viewBox="36 30 140 140"
      class="lf-cat"
      [class.lf-cat-animated]="animated()"
      [attr.width]="size()"
      [attr.height]="size()"
      role="img"
      aria-label="Luna Fin"
      focusable="false"
    >
      <defs>
        <linearGradient [attr.id]="gradientId" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stop-color="#FF8A3D" />
          <stop offset="1" stop-color="#E8361B" />
        </linearGradient>
      </defs>
      <g class="lf-cat-body">
        <path class="lf-cat-ear-left" d="M50 90 C50 60 54 46 58 40 C64 46 76 58 86 66 L100 66 L100 90 Z" [attr.fill]="gradientRef" />
        <path class="lf-cat-ear-right" d="M100 90 L100 66 L114 66 C124 58 136 46 142 40 C146 46 150 60 150 90 Z" [attr.fill]="gradientRef" />
        <rect x="42" y="64" width="116" height="98" rx="32" [attr.fill]="gradientRef" />
        <ellipse cx="74" cy="84" rx="22" ry="8" fill="#fff" opacity="0.22" />
        <g class="lf-cat-eyes">
          <ellipse cx="82" cy="112" rx="10" ry="15" fill="#fff" />
          <ellipse cx="118" cy="112" rx="10" ry="15" fill="#fff" />
        </g>
        <rect x="132" y="128" width="38" height="24" rx="12" fill="#FFE3D3" />
        <circle cx="145" cy="140" r="5" fill="#E8361B" />
      </g>
    </svg>
    @if (showName()) {
      <span class="gef-wordmark" [style.font-size.px]="size() * 0.62">Luna Fin</span>
    }
  `,
  styles: `
    .lf-cat-eyes,
    .lf-cat-ear-right,
    .lf-cat-body {
      transform-box: fill-box;
    }
    .lf-cat-eyes {
      transform-origin: center;
    }
    .lf-cat-ear-right {
      transform-origin: 0% 100%;
    }
    .lf-cat-body {
      transform-origin: 50% 100%;
    }
    @media (prefers-reduced-motion: no-preference) {
      .lf-cat-animated .lf-cat-eyes {
        animation: lf-cat-blink 5s ease-in-out infinite;
      }
      .lf-cat-animated .lf-cat-ear-right {
        animation: lf-cat-ear 7s ease-in-out infinite;
      }
      :host(:hover) .lf-cat-animated .lf-cat-body {
        animation: lf-cat-hop 0.6s ease-out;
      }
    }
    @keyframes lf-cat-blink {
      0%, 44%, 50%, 100% { transform: scaleY(1); }
      47% { transform: scaleY(0.1); }
    }
    @keyframes lf-cat-ear {
      0%, 80%, 90%, 100% { transform: rotate(0deg); }
      84% { transform: rotate(10deg); }
      87% { transform: rotate(-4deg); }
    }
    @keyframes lf-cat-hop {
      0%, 100% { transform: translateY(0) scale(1); }
      35% { transform: translateY(-8px) scale(1.03, 0.97); }
      70% { transform: translateY(0) scale(0.98, 1.02); }
    }
  `,
  host: { class: 'inline-flex items-center gap-2' },
})
export class Logo {
  /** `symbol` mostra só o símbolo; `full` (padrão) acrescenta o nome. */
  readonly variant = input<'symbol' | 'full'>('full');
  readonly size = input(32);
  /** Gatinho piscando e mexendo a orelha (desligado sozinho para quem prefere menos movimento). */
  readonly animated = input(true);

  protected readonly showName = computed(() => this.variant() === 'full');
  protected readonly gradientId = `gef-aurora-${nextGradient++}`;
  protected readonly gradientRef = `url(#${this.gradientId})`;
}
