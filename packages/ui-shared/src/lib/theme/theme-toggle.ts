import { Component, inject } from '@angular/core';
import { ThemeCat } from '../brand/theme-cat';
import { THEME_LABELS, type ResolvedTheme, ThemeService } from './theme.service';

const OPTIONS: readonly ResolvedTheme[] = ['light', 'dark'];
let nextId = 0;

/**
 * Escolha do tema (fica só em "Minha conta" / "Mais" → Aparência): Claro, com o gatinho de óculos escuros, ou
 * Escuro, com o gatinho de touca de dormir. Na primeira visita o tema segue o do aparelho; depois de tocar, vale a
 * escolha. São rádios com desenho e texto: a escolha nunca depende só de cor.
 */
@Component({
  selector: 'gef-theme-toggle',
  host: { class: 'block' },
  imports: [ThemeCat],
  template: `
    <div class="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Aparência" data-testid="theme-toggle">
      @for (option of options; track option) {
        <label class="gef-segment min-h-20 flex-col gap-1 py-3" [attr.data-theme-option]="option">
          <input
            type="radio"
            [name]="group"
            [value]="option"
            [checked]="theme.resolved() === option"
            (change)="theme.set(option)"
          />
          <gef-theme-cat [mood]="option" [size]="56" /><span>{{ labels[option] }}</span>
        </label>
      }
    </div>
  `,
})
export class ThemeToggle {
  protected readonly theme = inject(ThemeService);

  protected readonly options = OPTIONS;
  protected readonly labels = THEME_LABELS;
  protected readonly group = `gef-theme-${nextId++}`;
}
