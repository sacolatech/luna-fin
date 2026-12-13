import { Component, computed, effect, inject, input, output, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { FormBuilder, ReactiveFormsModule } from '@angular/forms';
import type { SavingsBox } from '@gefinc/core-models';
import { toCents, todayIso } from '@gefinc/utils';
import { SavingsBoxesApi, messageFor, toProblem } from '../api';
import { DateField } from '../date-field/date-field';
import { MoneyInput } from '../money-input/money-input';

/**
 * Criar ou editar uma caixinha (para um `gef-sheet`): nome e, se quiser, uma meta de valor e uma data
 * para chegar nela. O dinheiro entra e sai pelos botões Guardar e Resgatar, não por aqui.
 */
@Component({
  selector: 'gef-savings-box-form',
  host: { class: 'block' },
  imports: [ReactiveFormsModule, DateField, MoneyInput],
  template: `
    <form [formGroup]="form" (ngSubmit)="submit()" class="space-y-4" novalidate>
      @if (error(); as message) {
        <p class="gef-alert-error" role="alert" data-testid="box-error">{{ message }}</p>
      }
      @if (!box()) {
        <p class="text-body-base text-gefinc-muted">Na conta <strong class="text-gefinc-text">{{ accountName() }}</strong>.</p>
      }
      <div data-field="name">
        <label class="gef-label" for="boxName">Nome da caixinha</label>
        <input
          id="boxName"
          class="gef-input"
          formControlName="name"
          maxlength="40"
          autocomplete="off"
          placeholder="Ex.: Viagem, Reserva, IPVA"
        />
        @if (submitted() && !nameValid()) {
          <p class="gef-field-error">Dê um nome para a caixinha.</p>
        }
        @if (serverErrors()['name']; as message) {
          <p class="gef-field-error">{{ message }}</p>
        }
      </div>
      <div data-field="goalAmount">
        <gef-money-input label="Meta (opcional)" formControlName="goalAmount" />
        @if (submitted() && !goalValid()) {
          <p class="gef-field-error">A meta precisa ser maior que zero.</p>
        }
        @if (serverErrors()['goalAmount']; as message) {
          <p class="gef-field-error">{{ message }}</p>
        }
      </div>
      @if (hasGoal()) {
        <div data-field="goalDate">
          <gef-date-field inputId="goalDate" label="Até quando (opcional)" formControlName="goalDate" [min]="minDate" max="2200-12-31" />
          @if (serverErrors()['goalDate']; as message) {
            <p class="gef-field-error">{{ message }}</p>
          }
        </div>
      }
      <div class="gef-sheet-actions flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
        <button type="button" class="gef-btn-secondary w-full sm:w-auto" (click)="cancelled.emit()">Cancelar</button>
        <button type="submit" class="gef-btn-primary sm:w-auto" [disabled]="busy()">
          {{ busy() ? 'Salvando…' : box() ? 'Salvar' : 'Criar caixinha' }}
        </button>
      </div>
    </form>
  `,
})
export class SavingsBoxForm {
  private readonly fb = inject(FormBuilder);
  private readonly api = inject(SavingsBoxesApi);

  /** Caixinha em edição; `null` cria uma nova na conta `accountId`. */
  readonly box = input<SavingsBox | null>(null);
  readonly accountId = input<number | null>(null);
  readonly accountName = input('');
  /** Muda para recomeçar o formulário. */
  readonly resetToken = input(0);
  readonly saved = output<SavingsBox>();
  readonly cancelled = output<void>();

  protected readonly form = this.fb.group({
    name: this.fb.nonNullable.control(''),
    goalAmount: this.fb.control<string | null>(null),
    goalDate: this.fb.control<string | null>(null),
  });
  protected readonly minDate = todayIso();
  protected readonly error = signal<string | null>(null);
  protected readonly serverErrors = signal<Record<string, string>>({});
  protected readonly busy = signal(false);
  protected readonly submitted = signal(false);

  private readonly values = toSignal(this.form.valueChanges, { initialValue: this.form.getRawValue() });
  protected readonly nameValid = computed(() => (this.values().name ?? '').trim().length > 0);
  protected readonly hasGoal = computed(() => !!this.values().goalAmount && toCents(this.values().goalAmount!) > 0n);
  protected readonly goalValid = computed(() => !this.values().goalAmount || toCents(this.values().goalAmount!) > 0n);

  constructor() {
    effect(() => {
      const box = this.box();
      this.resetToken();
      this.submitted.set(false);
      this.error.set(null);
      this.serverErrors.set({});
      this.form.reset({
        name: box?.name ?? '',
        goalAmount: box?.goalAmount ?? null,
        goalDate: box?.goalDate ?? null,
      });
    });
  }

  protected submit(): void {
    if (this.busy()) {
      return;
    }
    if (!this.nameValid() || !this.goalValid()) {
      this.submitted.set(true);
      return;
    }
    const raw = this.form.getRawValue();
    const goalAmount = this.hasGoal() ? raw.goalAmount : null;
    const goalDate = goalAmount ? raw.goalDate || null : null;
    const name = raw.name.trim();
    const box = this.box();
    const accountId = this.accountId();
    if (!box && accountId === null) {
      return;
    }
    this.busy.set(true);
    this.error.set(null);
    this.serverErrors.set({});
    const request = box
      ? this.api.update(box.id, { name, goalAmount, goalDate, version: box.version })
      : this.api.create({ accountId: accountId!, name, goalAmount, goalDate });
    request.subscribe({
      next: (saved) => {
        this.busy.set(false);
        this.saved.emit(saved);
      },
      error: (e: unknown) => {
        this.busy.set(false);
        const problem = toProblem(e);
        this.serverErrors.set(problem.fieldErrors);
        this.error.set(Object.keys(problem.fieldErrors).length > 0 ? null : messageFor(problem));
      },
    });
  }
}
