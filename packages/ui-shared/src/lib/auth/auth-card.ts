import { Component, input } from '@angular/core';
import { Logo } from '../brand/logo';

/**
 * Cartão centralizado das telas públicas (login, cadastro e recuperação de senha). O tema segue o do aparelho (a
 * escolha fica em "Minha conta"); `clearToggle` (ligado por padrão) só respeita a área segura do topo em telas
 * estreitas. O conteúdo marcado com `cardTop` vem antes do logotipo.
 */
@Component({
  selector: 'gef-auth-card',
  imports: [Logo],
  template: `
    <div class="relative flex min-h-screen items-center justify-center p-4" [class]="clearToggle() ? clearClasses : ''">
      <section class="gef-glass-strong w-full max-w-md rounded-2xl p-4 sm:p-8">
        <ng-content select="[cardTop]" />
        <gef-logo class="mb-3 sm:mb-5" variant="full" [size]="40" />
        <h1 class="mb-4 text-title-lg font-bold text-gefinc-text sm:mb-6">{{ heading() }}</h1>
        <ng-content />
      </section>
    </div>
  `,
})
export class AuthCard {
  readonly heading = input.required<string>();
  readonly clearToggle = input(true);
  protected readonly clearClasses = 'pt-[calc(env(safe-area-inset-top)+1rem)] pb-3 sm:pt-4 sm:pb-4';
}
