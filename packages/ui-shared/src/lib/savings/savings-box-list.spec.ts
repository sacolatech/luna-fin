import { TestBed } from '@angular/core/testing';
import type { SavingsBox } from '@gefinc/core-models';
import { SavingsBoxList, goalPercent } from './savings-box-list';

const box = (over: Partial<SavingsBox> = {}): SavingsBox => ({
  id: 7,
  accountId: 1,
  accountName: 'Inter',
  name: 'Viagem',
  goalAmount: '3000.00',
  goalDate: '2027-07-01',
  balance: '750.00',
  projectedBalance: '750.00',
  active: true,
  version: 0,
  ...over,
});

describe('goalPercent', () => {
  it('sem meta não tem progresso', () => {
    expect(goalPercent(box({ goalAmount: null }))).toBeNull();
  });
  it('arredonda para baixo e nunca passa de 100', () => {
    expect(goalPercent(box({ balance: '2999.99' }))).toBe(99);
    expect(goalPercent(box({ balance: '750.00' }))).toBe(25);
    expect(goalPercent(box({ balance: '5000.00' }))).toBe(100);
    expect(goalPercent(box({ balance: '0.00' }))).toBe(0);
  });
});

describe('gef-savings-box-list', () => {
  function render(boxes: SavingsBox[], canMove = true) {
    const fixture = TestBed.createComponent(SavingsBoxList);
    fixture.componentRef.setInput('boxes', boxes);
    fixture.componentRef.setInput('accountName', 'Inter');
    fixture.componentRef.setInput('canMove', canMove);
    const events: string[] = [];
    fixture.componentInstance.action.subscribe((e) => events.push(`${e.action}:${e.box.id}`));
    fixture.componentInstance.create.subscribe(() => events.push('create'));
    fixture.detectChanges();
    return { el: fixture.nativeElement as HTMLElement, events };
  }

  it('mostra nome, valor e a meta com a barrinha acessível', () => {
    const { el } = render([box()]);
    expect(el.textContent).toContain('Viagem');
    expect(el.querySelector('[data-testid=box-balance]')?.textContent).toContain('750,00');
    const bar = el.querySelector('[role=progressbar]');
    expect(bar?.getAttribute('aria-valuenow')).toBe('25');
    expect(el.textContent).toContain('25% da meta de R$');
    expect(el.textContent).toContain('até 01/07/2027');
  });

  it('meta alcançada comemora com o gatinho', () => {
    const { el } = render([box({ balance: '3000.00' })]);
    expect(el.querySelector('[data-testid=goal-reached]')?.textContent).toContain('alcançada');
    expect(el.querySelector('[data-testid=goal-reached] gef-logo')).not.toBeNull();
  });

  it('Guardar e Resgatar avisam a tela; resgatar fica desligado com a caixinha vazia', () => {
    const { el, events } = render([box(), box({ id: 8, name: 'Vazia', balance: '0.00', goalAmount: null })]);
    const items = el.querySelectorAll('[data-testid=savings-box]');
    (items[0].querySelector('[data-testid=box-deposit]') as HTMLButtonElement).click();
    (items[0].querySelector('[data-testid=box-withdraw]') as HTMLButtonElement).click();
    expect((items[1].querySelector('[data-testid=box-withdraw]') as HTMLButtonElement).disabled).toBe(true);
    (el.querySelector('[data-testid=new-box]') as HTMLButtonElement).click();
    expect(events).toEqual(['deposit:7', 'withdraw:7', 'create']);
  });

  it('conta inativa não oferece guardar nem resgatar', () => {
    const { el } = render([box()], false);
    expect(el.querySelector('[data-testid=box-deposit]')).toBeNull();
  });
});
