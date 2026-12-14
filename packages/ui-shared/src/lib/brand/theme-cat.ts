import { Component, input } from '@angular/core';

let nextGradient = 0;

/**
 * Mascote (carteira-gatinho) vestido para cada tema: de óculos escuros e com um solzinho no claro, de touca de
 * dormir, olhos fechados e "Zzz" no escuro. É decorativo (o texto ao lado diz o tema), então fica oculto para
 * leitores de tela. Quem pede menos movimento vê o desenho parado.
 */
@Component({
  selector: 'gef-theme-cat',
  host: { class: 'inline-flex shrink-0' },
  template: `
    <svg viewBox="30 4 160 166" [attr.width]="size()" [attr.height]="size()" aria-hidden="true" focusable="false">
      <defs>
        <linearGradient [attr.id]="gradientId" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stop-color="#FF8A3D" />
          <stop offset="1" stop-color="#E8361B" />
        </linearGradient>
      </defs>
      <path d="M50 90 C50 60 54 46 58 40 C64 46 76 58 86 66 L100 66 L100 90 Z" [attr.fill]="fill" />
      <path d="M100 90 L100 66 L114 66 C124 58 136 46 142 40 C146 46 150 60 150 90 Z" [attr.fill]="fill" />
      <rect x="42" y="64" width="116" height="98" rx="32" [attr.fill]="fill" />
      <ellipse cx="74" cy="84" rx="22" ry="8" fill="#fff" opacity="0.22" />
      <rect x="132" y="128" width="38" height="24" rx="12" fill="#FFE3D3" />
      <circle cx="145" cy="140" r="5" fill="#E8361B" />

      @if (mood() === 'light') {
        <!-- solzinho -->
        <g class="lf-sun">
          <circle cx="166" cy="34" r="11" fill="#FBBF24" />
          <g stroke="#FBBF24" stroke-width="4" stroke-linecap="round">
            <line x1="166" y1="12" x2="166" y2="17" />
            <line x1="166" y1="51" x2="166" y2="56" />
            <line x1="144" y1="34" x2="149" y2="34" />
            <line x1="183" y1="34" x2="188" y2="34" />
            <line x1="150" y1="18" x2="154" y2="22" />
            <line x1="178" y1="46" x2="182" y2="50" />
            <line x1="182" y1="18" x2="178" y2="22" />
          </g>
        </g>
        <!-- óculos escuros -->
        <line x1="44" y1="108" x2="64" y2="106" stroke="#1E1B4B" stroke-width="4" stroke-linecap="round" />
        <line x1="156" y1="108" x2="136" y2="106" stroke="#1E1B4B" stroke-width="4" stroke-linecap="round" />
        <path d="M96 106 Q100 101 104 106" fill="none" stroke="#1E1B4B" stroke-width="5" stroke-linecap="round" />
        <rect x="62" y="98" width="36" height="26" rx="11" fill="#1E1B4B" />
        <rect x="102" y="98" width="36" height="26" rx="11" fill="#1E1B4B" />
        <path d="M70 104 L80 104" stroke="#fff" stroke-width="3" stroke-linecap="round" opacity="0.7" />
        <path d="M110 104 L120 104" stroke="#fff" stroke-width="3" stroke-linecap="round" opacity="0.7" />
        <path d="M88 140 Q100 148 112 140" fill="none" stroke="#fff" stroke-width="4" stroke-linecap="round" />
      } @else {
        <!-- touca de dormir -->
        <path
          d="M54 70 C58 36 92 16 126 20 C150 23 168 38 174 62 C164 52 152 46 142 48 C146 56 147 63 146 70 Z"
          fill="#312E81"
        />
        <path d="M84 30 l3 3 M112 24 l0 4 M134 34 l-3 3 M100 46 l3 2 M124 50 l-2 3" stroke="#FDE68A" stroke-width="3" stroke-linecap="round" />
        <rect x="48" y="62" width="104" height="14" rx="7" fill="#FFE3D3" />
        <circle cx="174" cy="66" r="9" fill="#FFE3D3" />
        <!-- olhos fechados -->
        <path d="M72 112 Q82 120 92 112" fill="none" stroke="#fff" stroke-width="5" stroke-linecap="round" />
        <path d="M108 112 Q118 120 128 112" fill="none" stroke="#fff" stroke-width="5" stroke-linecap="round" />
        <!-- Zzz -->
        <g class="lf-zzz" fill="#FFB089" font-family="inherit" font-weight="800">
          <text x="34" y="44" font-size="18">z</text>
          <text x="20" y="24" font-size="24" opacity="0.8" transform="translate(16 2)">Z</text>
        </g>
      }
    </svg>
  `,
  styles: `
    .lf-sun,
    .lf-zzz {
      transform-box: fill-box;
      transform-origin: center;
    }
    @media (prefers-reduced-motion: no-preference) {
      .lf-sun {
        animation: lf-sun-spin 12s linear infinite;
      }
      .lf-zzz {
        animation: lf-zzz-float 2.4s ease-in-out infinite;
      }
    }
    @keyframes lf-sun-spin {
      to {
        transform: rotate(360deg);
      }
    }
    @keyframes lf-zzz-float {
      0%,
      100% {
        transform: translateY(0);
        opacity: 1;
      }
      50% {
        transform: translateY(-4px);
        opacity: 0.6;
      }
    }
  `,
})
export class ThemeCat {
  readonly mood = input<'light' | 'dark'>('light');
  readonly size = input(40);

  protected readonly gradientId = `gef-theme-cat-${nextGradient++}`;
  protected readonly fill = `url(#${this.gradientId})`;
}
