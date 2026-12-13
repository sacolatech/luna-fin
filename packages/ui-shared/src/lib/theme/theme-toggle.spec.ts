import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ThemeToggle } from './theme-toggle';
import { ThemeService } from './theme.service';

@Component({
  imports: [ThemeToggle],
  template: `<gef-theme-toggle />`,
})
class Host {}

describe('ThemeToggle', () => {
  beforeEach(() => {
    TestBed.resetTestingModule();
    localStorage.clear();
  });

  function render() {
    const fixture = TestBed.createComponent(Host);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    return { fixture, el, service: TestBed.inject(ThemeService) };
  }

  it('só Claro e Escuro, cada um com o gatinho do tema e texto', () => {
    const { el } = render();
    const group = el.querySelector('[role="radiogroup"]') as HTMLElement;
    const labels = [...group.querySelectorAll('label')];

    expect(group.getAttribute('aria-label')).toBe('Aparência');
    expect(labels.map((l) => l.querySelector('span')?.textContent?.trim())).toEqual(['Claro', 'Escuro']);
    expect(labels.every((l) => l.querySelector('gef-theme-cat svg') !== null && l.classList.contains('gef-segment'))).toBe(true);
    expect(el.querySelector('[data-theme-option="system"]')).toBeNull();
  });

  it('marca o tema em uso e escolher um aplica o tema', () => {
    const { fixture, el, service } = render();
    const radios = () => [...el.querySelectorAll<HTMLInputElement>('[role="radiogroup"] input')];
    const expected = service.resolved() === 'dark' ? [false, true] : [true, false];
    expect(radios().map((r) => r.checked)).toEqual(expected);

    radios()[0].click();
    fixture.detectChanges();
    expect(service.preference()).toBe('light');
    expect(radios().map((r) => r.checked)).toEqual([true, false]);

    radios()[1].click();
    fixture.detectChanges();
    expect(service.preference()).toBe('dark');
    expect(radios().map((r) => r.checked)).toEqual([false, true]);
  });

  it('cada alternador tem o seu próprio grupo de rádios (não se anulam)', () => {
    TestBed.resetTestingModule();
    @Component({ imports: [ThemeToggle], template: `<gef-theme-toggle /><gef-theme-toggle />` })
    class Twice {}
    const fixture = TestBed.createComponent(Twice);
    fixture.detectChanges();
    const names = [...(fixture.nativeElement as HTMLElement).querySelectorAll<HTMLInputElement>('input')].map((i) => i.name);
    expect(new Set(names).size).toBe(2);
  });
});
