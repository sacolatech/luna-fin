import { Component, input, output } from '@angular/core';
import type { SavingsBox } from '@gefinc/core-models';
import { formatBRL, isoToBR, toCents } from '@gefinc/utils';
import { ActionMenu, type ActionMenuItem } from '../action-menu/action-menu';
import { Logo } from '../brand/logo';
import { Icon } from '../icons/icon';

/** O que fazer com uma caixinha, escolhido na lista. */
export type SavingsBoxAction = 'deposit' | 'withdraw' | 'edit' | 'delete';

/** Progresso da meta de 0 a 100 (arredondado para baixo, para nunca mostrar 100% antes da hora). */
export function goalPercent(box: Pick<SavingsBox, 'balance' | 'goalAmount'>): number | null {
  if (!box.goalAmount) return null;
  const goal = toCents(box.goalAmount);
  if (goal <= 0n) return null;
  const balance = toCents(box.balance);
  if (balance <= 0n) return 0;
  if (balance >= goal) return 100;
  return Number((balance * 100n) / goal);
}

const MENU: ActionMenuItem[] = [
  { id: 'edit', label: 'Editar', icon: 'edit' },
  { id: 'delete', label: 'Excluir', icon: 'trash', tone: 'danger' },
];

/**
 * Caixinhas de uma conta: nome, quanto tem, a barrinha da meta e os atalhos Guardar e Resgatar.
 * Apresentação pura: quem abre os formulários é a tela.
 */
@Component({
  selector: 'gef-savings-box-list',
  host: { class: 'block' },
  styles: `
    @media (prefers-reduced-motion: no-preference) {
      :host ::ng-deep .lf-goal-cat {
        animation: lf-goal-hop 1.6s ease-in-out infinite;
      }
    }
    @keyframes lf-goal-hop {
      0%, 60%, 100% { transform: translateY(0); }
      30% { transform: translateY(-4px) rotate(-6deg); }
    }
  `,
  imports: [ActionMenu, Icon, Logo],
  template: `
    <section [attr.aria-label]="'Caixinhas de ' + accountName()" data-testid="savings-boxes">
      <div class="flex items-center justify-between gap-2">
        <h3 class="flex items-center gap-1.5 text-caption font-semibold uppercase tracking-wide text-gefinc-muted">
          <gef-icon name="piggy" [size]="14" />Caixinhas
        </h3>
        @if (canCreate()) {
          <button
            type="button"
            class="gef-hit-area inline-flex items-center gap-1 text-caption font-semibold text-gefinc-primary"
            data-testid="new-box"
            (click)="create.emit()"
          >
            <gef-icon name="plus" [size]="14" />Nova caixinha
          </button>
        }
      </div>
      @if (boxes().length > 0) {
        <ul [class]="wide() ? 'mt-2 grid gap-2 sm:grid-cols-2 xl:grid-cols-3' : 'mt-2 space-y-2'">
          @for (box of boxes(); track box.id) {
            <li class="flex flex-col rounded-xl bg-gefinc-primary/5 p-3" data-testid="savings-box" [attr.data-box-id]="box.id">
              <div class="flex items-start justify-between gap-2">
                <div class="min-w-0">
                  <p class="truncate font-semibold">{{ box.name }}</p>
                  <p class="financial-value text-body-lg font-bold text-gefinc-primary" data-testid="box-balance">{{ money(box.balance) }}</p>
                </div>
                <gef-action-menu
                  [label]="'Mais ações para a caixinha ' + box.name"
                  [heading]="'Caixinha ' + box.name"
                  [items]="menu"
                  (selected)="action.emit({ box, action: $any($event) })"
                />
              </div>
              @if (percent(box); as p) {
                <div class="mt-2" data-testid="box-goal">
                  <div
                    class="h-2 overflow-hidden rounded-full bg-gefinc-primary/15"
                    role="progressbar"
                    [attr.aria-valuenow]="p"
                    aria-valuemin="0"
                    aria-valuemax="100"
                    [attr.aria-label]="'Meta da caixinha ' + box.name"
                  >
                    <div class="h-full rounded-full transition-[width] duration-500" style="background: var(--gradient-aurora)" [style.width.%]="p"></div>
                  </div>
                  @if (p >= 100) {
                    <p class="mt-1 flex items-center gap-1.5 text-caption font-semibold text-gefinc-primary" data-testid="goal-reached">
                      <gef-logo class="lf-goal-cat" variant="symbol" [size]="22" />{{ goalText(box, p) }}
                    </p>
                  } @else {
                    <p class="mt-1 text-caption text-gefinc-muted">{{ goalText(box, p) }}</p>
                  }
                </div>
              } @else if (box.goalAmount) {
                <div class="mt-2" data-testid="box-goal">
                  <div class="h-2 rounded-full bg-gefinc-primary/15" role="progressbar" aria-valuenow="0" aria-valuemin="0" aria-valuemax="100" [attr.aria-label]="'Meta da caixinha ' + box.name"></div>
                  <p class="mt-1 text-caption text-gefinc-muted">{{ goalText(box, 0) }}</p>
                </div>
              }
              @if (canMove()) {
                <div class="mt-auto grid grid-cols-2 gap-2 pt-2">
                  <button type="button" class="gef-btn-sm gap-1.5" data-testid="box-deposit" (click)="action.emit({ box, action: 'deposit' })">
                    <gef-icon name="arrow-down" [size]="16" />Guardar
                  </button>
                  <button
                    type="button"
                    class="gef-btn-sm gap-1.5"
                    data-testid="box-withdraw"
                    [disabled]="empty(box)"
                    (click)="action.emit({ box, action: 'withdraw' })"
                  >
                    <gef-icon name="arrow-up" [size]="16" />Resgatar
                  </button>
                </div>
              }
            </li>
          }
        </ul>
      } @else {
        <p class="mt-1 text-caption text-gefinc-muted">Separe dinheiro para um objetivo sem misturar com o saldo da conta.</p>
      }
    </section>
  `,
})
export class SavingsBoxList {
  readonly boxes = input.required<SavingsBox[]>();
  readonly accountName = input('');
  /** Conta ativa: pode criar caixinha e guardar/resgatar. */
  readonly canCreate = input(true);
  readonly canMove = input(true);
  /** Tela larga (tabela do computador): caixinhas lado a lado em vez de uma embaixo da outra. */
  readonly wide = input(false);
  readonly create = output<void>();
  readonly action = output<{ box: SavingsBox; action: SavingsBoxAction }>();

  protected readonly menu = MENU;

  protected percent(box: SavingsBox): number | null {
    const p = goalPercent(box);
    return p === 0 ? null : p;
  }

  protected empty(box: SavingsBox): boolean {
    return toCents(box.balance) <= 0n;
  }

  protected goalText(box: SavingsBox, percent: number): string {
    const date = box.goalDate ? ` até ${isoToBR(box.goalDate)}` : '';
    if (percent >= 100) return `Meta de ${formatBRL(box.goalAmount!)} alcançada!`;
    return `${percent}% da meta de ${formatBRL(box.goalAmount!)}${date}`;
  }

  protected money(value: string): string {
    return formatBRL(value);
  }
}
