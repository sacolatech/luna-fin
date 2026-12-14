import { NgTemplateOutlet } from '@angular/common';
import { Component, computed, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { filter, map, startWith } from 'rxjs';
import { NavigationEnd, Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import {
  AccountChip,
  Avatar,
  CurrentUser,
  Icon,
  Logo,
  NAV_ITEMS,
  NoticeService,
  SessionService,
  Sheet,
  type NavItem,
} from '@gefinc/ui-shared';
import { ADMIN_NAV_ITEMS, ADMIN_NAV_LABEL, type AdminNavItem } from '../admin/admin-nav';
import { clearDesktopViewPreference, hasDesktopViewPreference } from '../core/view-preference';
import { environment } from '../../environments/environment';

const COLLAPSED_KEY = 'gefinc.ui.sidebar-collapsed';

/** Lê a preferência do menu recolhido; o armazenamento pode estar bloqueado (janela privada, políticas). */
function readCollapsed(): boolean {
  try {
    return localStorage.getItem(COLLAPSED_KEY) === '1';
  } catch {
    return false;
  }
}

function writeCollapsed(collapsed: boolean): void {
  try {
    if (collapsed) {
      localStorage.setItem(COLLAPSED_KEY, '1');
    } else {
      localStorage.removeItem(COLLAPSED_KEY);
    }
  } catch {
    /* a escolha vale só nesta visita */
  }
}

/**
 * Estrutura da área autenticada: menu lateral à esquerda (logo, áreas com ícone, Minha conta e Sair
 * no rodapé), recolhível para só ícones; em tela estreita vira uma gaveta aberta por botão. Aviso
 * global e conteúdo ficam ao lado. Administradores veem também o grupo "Administração", entre o
 * menu principal e o rodapé (só o web: o app móvel usa o `NAV_ITEMS`, que não tem o painel).
 */
@Component({
  selector: 'gef-shell',
  imports: [AccountChip, Avatar, Icon, Logo, NgTemplateOutlet, RouterLink, RouterLinkActive, RouterOutlet, Sheet],
  template: `
    <ng-template #links let-items>
      @for (item of items; track item.key) {
        <a
          class="gef-nav-link"
          [routerLink]="item.web"
          routerLinkActive="gef-nav-active"
          ariaCurrentWhenActive="page"
          [routerLinkActiveOptions]="{ exact: item.web === '/' }"
          [attr.aria-label]="item.label"
          [attr.data-label]="item.label"
          (click)="drawerOpen.set(false)"
          (mouseenter)="placeTip($event)"
          (focus)="placeTip($event)"
          (mouseleave)="leaveTip($event)"
          (blur)="blurTip($event)"
        >
          <span class="gef-nav-icon" aria-hidden="true"><gef-icon [name]="item.icon" [size]="18" /></span>
          <span class="gef-nav-label">{{ item.label }}</span>
        </a>
      }
    </ng-template>

    <ng-template #adminGroup>
      @if (session.isAdmin()) {
        <div class="flex shrink-0 flex-col gap-1 border-t border-gefinc-border p-3" data-testid="admin-nav-group">
          <p class="gef-nav-group-title" data-testid="admin-nav-title">
            <gef-icon name="shield" [size]="16" />
            <span class="gef-nav-label">{{ adminLabel }}</span>
          </p>
          <nav class="flex flex-col gap-1" [attr.aria-label]="adminLabel">
            <ng-container *ngTemplateOutlet="links; context: { $implicit: adminItems }" />
          </nav>
        </div>
      }
    </ng-template>

    <div class="gef-shell flex min-h-screen">
      <aside
        class="gef-sidenav"
        data-testid="sidenav"
        [attr.data-collapsed]="collapsed() ? 'true' : null"
      >
        <div class="gef-sidenav-head">
          <a routerLink="/" class="inline-flex min-h-11 min-w-11 items-center justify-center rounded-lg" aria-label="Luna Fin, ir para o painel">
            <gef-logo [variant]="collapsed() ? 'symbol' : 'full'" [size]="32" />
          </a>
          <button
            type="button"
            class="gef-sidenav-toggle"
            [attr.aria-label]="collapsed() ? 'Expandir menu' : 'Recolher menu'"
            [attr.aria-expanded]="!collapsed()"
            (click)="toggle()"
          >
            <gef-icon [name]="collapsed() ? 'chevron-right' : 'chevron-left'" [size]="18" />
          </button>
        </div>
        <div class="gef-sidenav-scroll" (scroll)="syncTip()">
          <nav class="gef-sidenav-nav" aria-label="Principal">
            <ng-container *ngTemplateOutlet="links; context: { $implicit: mainItems }" />
          </nav>
          <ng-container *ngTemplateOutlet="adminGroup" />
        </div>
        <div class="gef-sidenav-footer" data-testid="sidenav-footer">
          <ng-container *ngTemplateOutlet="links; context: { $implicit: footerItems }" />
          <button
            type="button"
            class="gef-nav-link gef-nav-logout"
            aria-label="Sair"
            data-label="Sair"
            (click)="logout()"
            (mouseenter)="placeTip($event)"
            (focus)="placeTip($event)"
            (mouseleave)="leaveTip($event)"
            (blur)="blurTip($event)"
          >
            <span class="gef-nav-icon" aria-hidden="true"><gef-icon name="logout" [size]="18" /></span>
            <span class="gef-nav-label">Sair</span>
          </button>
        </div>
      </aside>

      <div class="flex min-w-0 flex-1 flex-col">
        <header class="gef-topbar">
          <!-- Como num app de banco: o perfil à esquerda, o menu à direita e, no painel, a saudação pelo nome. -->
          <a
            class="shrink-0 rounded-full lg:hidden"
            data-testid="topbar-profile"
            [routerLink]="profileLink"
            [attr.aria-label]="currentUser.displayName() ? 'Minha conta — ' + currentUser.displayName() : 'Minha conta'"
          >
            <gef-avatar [initial]="currentUser.initial()" />
          </a>
          @if (isHome()) {
            <p class="min-w-0 truncate text-title-sm font-bold" data-testid="greeting">{{ greeting() }}</p>
          } @else {
            <gef-logo class="shrink-0 lg:hidden" variant="full" [size]="28" />
          }
          <div class="ml-auto flex min-w-0 items-center gap-2">
            <div class="hidden min-w-0 lg:block"><gef-account-chip class="min-w-0" [link]="profileLink" /></div>
            <button type="button" class="gef-sidenav-toggle lg:hidden" aria-label="Abrir menu" (click)="drawerOpen.set(true)">
              <gef-icon name="menu" [size]="22" />
            </button>
          </div>
        </header>

        @if (notices.message(); as message) {
          <div
            class="flex items-start justify-between gap-4 border-b border-gefinc-warning/40 bg-gefinc-warning/10 px-4 py-3 text-body-base text-gefinc-warning md:px-6"
            role="alert"
          >
            <span>{{ message }}</span>
            <button type="button" class="gef-action underline" (click)="notices.dismiss()">Fechar</button>
          </div>
        }

        <main class="mx-auto w-full max-w-7xl flex-1 p-4 md:p-6">
          <router-outlet />
        </main>
      </div>
    </div>

    <gef-sheet heading="Menu" side="right" [open]="drawerOpen()" (closed)="drawerOpen.set(false)">
      <div class="flex min-h-0 flex-1 flex-col">
        <a routerLink="/" class="mx-4 mb-1 inline-flex min-h-11 shrink-0 items-center self-start" aria-label="Luna Fin, ir para o painel" (click)="drawerOpen.set(false)" data-testid="drawer-logo">
          <gef-logo variant="full" [size]="34" />
        </a>
        <a class="gef-nav-profile" [routerLink]="profileLink" (click)="drawerOpen.set(false)" data-testid="drawer-profile">
          <gef-avatar [initial]="currentUser.initial()" />
          <span class="min-w-0 flex-1">
            <span class="block truncate text-title-sm font-bold">{{ currentUser.displayName() ?? 'Minha conta' }}</span>
            @if (currentUser.profile()?.email; as email) {
              <span class="block truncate text-caption opacity-90">{{ email }}</span>
            }
          </span>
          <gef-icon name="chevron-right" [size]="18" />
        </a>
        <div class="gef-sidenav-scroll">
          <nav class="gef-sidenav-nav" aria-label="Menu">
            <ng-container *ngTemplateOutlet="links; context: { $implicit: mainItems }" />
          </nav>
          <ng-container *ngTemplateOutlet="adminGroup" />
        </div>
        <div class="gef-sidenav-footer">
          <ng-container *ngTemplateOutlet="links; context: { $implicit: footerItems }" />
          @if (desktopViewPreferred()) {
            <button type="button" class="gef-nav-link" data-testid="mobile-version-link" (click)="switchToMobile()">
              <span class="gef-nav-icon" aria-hidden="true"><gef-icon name="monitor" [size]="18" /></span>
              <span class="gef-nav-label">Versão mobile</span>
            </button>
          }
          <button type="button" class="gef-nav-link gef-nav-logout" aria-label="Sair" (click)="logout()">
            <span class="gef-nav-icon" aria-hidden="true"><gef-icon name="logout" [size]="18" /></span>
            <span class="gef-nav-label">Sair</span>
          </button>
        </div>
      </div>
    </gef-sheet>
  `,
})
export class Shell {
  protected readonly notices = inject(NoticeService);
  protected readonly session = inject(SessionService);
  protected readonly currentUser = inject(CurrentUser);
  private readonly router = inject(Router);

  /** Endereço atual (sem `?` e `#`): a saudação aparece só no painel (tela inicial). */
  private readonly path = toSignal(
    this.router.events.pipe(
      filter((e): e is NavigationEnd => e instanceof NavigationEnd),
      map((e) => e.urlAfterRedirects),
      startWith(this.router.url),
      map((url) => url.split(/[?#]/)[0]),
    ),
    { initialValue: '/' },
  );
  protected readonly isHome = computed(() => this.path() === '/' || this.path() === '');
  /** "Olá, Enzo": só o primeiro nome, como nos apps de banco. */
  protected readonly greeting = computed(() => {
    const first = this.currentUser.displayName()?.trim().split(/\s+/)[0];
    return first ? `Olá, ${first}` : 'Olá!';
  });

  protected readonly collapsed = signal(readCollapsed());
  protected readonly drawerOpen = signal(false);
  protected readonly adminLabel = ADMIN_NAV_LABEL;
  protected readonly adminItems: readonly AdminNavItem[] = ADMIN_NAV_ITEMS;
  protected readonly mainItems: readonly NavItem[] = NAV_ITEMS.filter((i) => i.key !== 'settings');
  protected readonly footerItems: readonly NavItem[] = NAV_ITEMS.filter((i) => i.key === 'settings');
  /** Destino do atalho Minha conta na barra do topo (o mesmo item do rodapé do menu). */
  protected readonly profileLink = NAV_ITEMS.find((i) => i.key === 'settings')?.web ?? '/settings';

  protected desktopViewPreferred(): boolean {
    return hasDesktopViewPreference();
  }

  protected switchToMobile(): void {
    clearDesktopViewPreference();
    this.drawerOpen.set(false);
    this.navigateToMobile();
  }

  protected navigateToMobile(): void {
    window.location.assign(environment.mobileUrl);
  }

  /** Item do menu com a dica ativa (mouse ou foco); `null` quando nenhum. */
  private tipEl: HTMLElement | null = null;

  /**
   * Menu recolhido: posiciona a dica (que é `fixed`) na altura do item sob o mouse ou o foco. O foco do teclado rola o
   * item para a vista depois do evento, então a posição é refeita no próximo quadro e a cada rolagem da região.
   */
  protected placeTip(event: Event): void {
    this.tipEl = event.currentTarget as HTMLElement;
    this.syncTip();
    requestAnimationFrame(() => this.syncTip());
  }

  /** Grava a altura da dica no centro do item; item fora da área visível da região de rolagem esconde a dica. */
  protected syncTip(): void {
    const el = this.tipEl;
    if (!el) {
      return;
    }
    const rect = el.getBoundingClientRect();
    const region = el.closest<HTMLElement>('.gef-sidenav-scroll')?.getBoundingClientRect();
    const hidden = !!region && (rect.bottom <= region.top || rect.top >= region.bottom);
    el.style.setProperty('--gef-tip-y', hidden ? '-9999px' : `${rect.top + rect.height / 2}px`);
  }

  /** O mouse saiu: se o item continua com o foco, a dica segue visível e mantém a posição; só o foco perdido a limpa. */
  protected leaveTip(event: Event): void {
    if (event.currentTarget !== document.activeElement) {
      this.clearTip();
    }
  }

  /** O foco saiu: se o mouse continua sobre o item, a dica segue visível; só o mouse fora (leaveTip) a limpa depois. */
  protected blurTip(event: Event): void {
    if (!(event.currentTarget as HTMLElement).matches(':hover')) {
      this.clearTip();
    }
  }

  protected clearTip(): void {
    this.tipEl?.style.removeProperty('--gef-tip-y');
    this.tipEl = null;
  }

  constructor() {
    // O menu "Administração" depende do perfil: garante que ele seja pedido ao abrir a área logada.
    inject(CurrentUser).load();
  }

  protected toggle(): void {
    const next = !this.collapsed();
    this.collapsed.set(next);
    writeCollapsed(next);
  }

  protected logout(): void {
    this.drawerOpen.set(false);
    this.session.logout().subscribe(() => void this.router.navigate(['/login']));
  }
}
