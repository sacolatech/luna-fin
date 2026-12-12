import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, TestRequest, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { isoToBR } from '@gefinc/utils';
import { API_BASE_URL, CLIENT_KIND, MemoryTokenStore, TokenStore, authInterceptor } from '../lib/api';

export const API = '/api/v1';

export const ACCOUNTS = [
  { id: 1, name: 'Alfa', type: 'CHECKING', holderType: 'PF', icon: 'bank', openingBalance: '0.00', includeInBalance: true, active: true, version: 0 },
  {
    id: 2, name: 'Beta', type: 'CREDIT_CARD', closingDay: 10, dueDay: 17, holderType: 'PF', icon: 'card',
    bankAccountId: 1, bankAccountName: 'Alfa', openingBalance: '0.00', includeInBalance: true, active: true, version: 0,
  },
];
export const CATEGORIES = [
  { id: 10, name: 'Alimentação', type: 'EXPENSE', colorHex: '#F97316' },
  { id: 11, name: 'Lazer', type: 'EXPENSE', colorHex: '#EC4899' },
  { id: 20, name: 'Salário', type: 'INCOME', colorHex: '#00E599' },
];

/** HTTP simulado com a sessão web em memória, como nos demais testes das telas. */
export function configureHttpTesting() {
  TestBed.configureTestingModule({
    providers: [
      provideHttpClient(withInterceptors([authInterceptor])),
      provideHttpClientTesting(),
      { provide: API_BASE_URL, useValue: API },
      { provide: CLIENT_KIND, useValue: 'web' },
      { provide: TokenStore, useClass: MemoryTokenStore },
    ],
  });
  const http = TestBed.inject(HttpTestingController);
  return {
    http,
    /** Responde as duas consultas de dados de referência (contas e categorias). */
    flushReference() {
      http.expectOne((r) => r.url === `${API}/accounts`).flush(ACCOUNTS);
      http.expectOne((r) => r.url === `${API}/categories`).flush(CATEGORIES);
    },
    expectGet(path: string): TestRequest {
      return http.expectOne((r) => r.method === 'GET' && r.url === `${API}${path}`);
    },
  };
}

export function type(root: HTMLElement, selector: string, value: string) {
  const input = root.querySelector(selector) as HTMLInputElement;
  input.value = value;
  input.dispatchEvent(new Event('input'));
}

/** Preenche um campo de data (`gef-date-field`) com uma data ISO: digita os dígitos de dd/mm/aaaa, como o usuário. */
export function fillDate(root: HTMLElement, selector: string, iso: string) {
  type(root, selector, isoToBR(iso).replace(/\D/g, ''));
}

/** Escolhe uma conta ou cartão no seletor com ícones (abre a lista e clica na opção pelo id). */
export function chooseAccount(fixture: { detectChanges(): void }, root: HTMLElement, accountId: number | string) {
  (root.querySelector('gef-account-picker button[aria-haspopup]') as HTMLButtonElement).click();
  fixture.detectChanges();
  (document.querySelector(`[role="option"][data-account-id="${accountId}"]`) as HTMLElement).click();
  fixture.detectChanges();
}

/**
 * Escolhe uma opção num `gef-select` pelo rótulo do campo (rótulo visível ou `ariaLabel`): abre a lista e clica
 * na opção pelo texto exato.
 */
export function pickOption(fixture: { detectChanges(): void; nativeElement: HTMLElement }, label: string, optionText: string) {
  const field = Array.from(fixture.nativeElement.querySelectorAll('gef-select')).find(
    (el) => el.querySelector('label, span.sr-only')?.textContent?.trim() === label,
  );
  if (!field) {
    throw new Error(`Campo de escolha "${label}" não encontrado`);
  }
  (field.querySelector('button[aria-haspopup="dialog"]') as HTMLButtonElement).click();
  fixture.detectChanges();
  const option = Array.from(field.querySelectorAll<HTMLElement>('[role="option"]')).find((o) => o.textContent?.trim() === optionText);
  if (!option) {
    throw new Error(`Opção "${optionText}" não encontrada em "${label}"`);
  }
  option.click();
  fixture.detectChanges();
}

/** Botão de um `gef-select` pelo rótulo do campo (para ler o valor mostrado ou o estado desabilitado). */
export function selectTrigger(root: HTMLElement, label: string): HTMLButtonElement {
  const field = Array.from(root.querySelectorAll('gef-select')).find(
    (el) => el.querySelector('label, span.sr-only')?.textContent?.trim() === label,
  );
  if (!field) {
    throw new Error(`Campo de escolha "${label}" não encontrado`);
  }
  return field.querySelector('button[aria-haspopup="dialog"]') as HTMLButtonElement;
}

/** Textos das opções de um `gef-select` (abre a lista, lê e fecha com Escape). */
export function optionLabels(fixture: { detectChanges(): void; nativeElement: HTMLElement }, label: string): string[] {
  const field = Array.from(fixture.nativeElement.querySelectorAll('gef-select')).find(
    (el) => el.querySelector('label, span.sr-only')?.textContent?.trim() === label,
  );
  if (!field) {
    throw new Error(`Campo de escolha "${label}" não encontrado`);
  }
  (field.querySelector('button[aria-haspopup="dialog"]') as HTMLButtonElement).click();
  fixture.detectChanges();
  const texts = Array.from(field.querySelectorAll('[role="option"]')).map((o) => o.textContent?.trim() ?? '');
  field.querySelector('[role="listbox"]')?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  fixture.detectChanges();
  return texts;
}

export function clickButton(root: HTMLElement, label: string) {
  const button = Array.from(root.querySelectorAll('button')).find((b) => b.textContent?.trim() === label);
  if (!button) {
    throw new Error(`Botão "${label}" não encontrado`);
  }
  (button as HTMLButtonElement).click();
}

/** Abre o `<gef-action-menu>` de um item pelo nome (aria-label "Ações para <itemLabel>") e retorna o `[role="menu"]`. */
export function openActionMenu(fixture: { detectChanges(): void }, root: HTMLElement, itemLabel: string): HTMLElement {
  const expected = `Ações para ${itemLabel}`;
  const trigger = Array.from(root.querySelectorAll<HTMLButtonElement>('gef-action-menu button[aria-label]')).find(
    (b) => b.getAttribute('aria-label') === expected,
  );
  if (!trigger) {
    throw new Error(`Botão de ações para "${itemLabel}" não encontrado`);
  }
  trigger.click();
  fixture.detectChanges();
  const menu = root.querySelector<HTMLElement>('[role="menu"]');
  if (!menu) {
    throw new Error(`Menu de ações para "${itemLabel}" não abriu`);
  }
  return menu;
}

/** Abre o `<gef-action-menu>` de um item e clica na ação pelo rótulo exato. */
export function chooseAction(fixture: { detectChanges(): void }, root: HTMLElement, itemLabel: string, actionLabel: string): void {
  const menu = openActionMenu(fixture, root, itemLabel);
  const item = Array.from(menu.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')).find(
    (b) => b.textContent?.trim() === actionLabel,
  );
  if (!item) {
    throw new Error(`Ação "${actionLabel}" não encontrada no menu de "${itemLabel}"`);
  }
  item.click();
  fixture.detectChanges();
}

/** Retorna os rótulos das ações disponíveis no `<gef-action-menu>` de um item (abre, lê e fecha). */
export function actionMenuLabels(fixture: { detectChanges(): void }, root: HTMLElement, itemLabel: string): string[] {
  const menu = openActionMenu(fixture, root, itemLabel);
  const items = Array.from(menu.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')).map((b) => b.textContent?.trim() ?? '');
  const expected = `Ações para ${itemLabel}`;
  const trigger = Array.from(root.querySelectorAll<HTMLButtonElement>('gef-action-menu button[aria-label]')).find(
    (b) => b.getAttribute('aria-label') === expected,
  );
  trigger?.click();
  fixture.detectChanges();
  return items;
}
