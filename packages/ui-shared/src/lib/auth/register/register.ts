import { Component, inject, signal } from '@angular/core';
import { AbstractControl, FormBuilder, ReactiveFormsModule, ValidationErrors, Validators } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { AuthApi, SessionService, messageFor, passwordPolicyValidator, toProblem } from '../../api';
import { switchMap } from 'rxjs';
import { AuthCard } from '../auth-card';
import { Select, type SelectOption } from '../../select/select';
import { BRAZIL_STATES, digits, lookupCep, maskCep, maskPhone, regionOfState, validPhone } from './brazil';

function fullName(control: AbstractControl): ValidationErrors | null {
  const value = typeof control.value === 'string' ? control.value.trim() : '';
  if (value === '') return { required: true };
  return value.split(/\s+/).length < 2 ? { fullName: true } : null;
}

const cepValidator = (c: AbstractControl): ValidationErrors | null => (digits(c.value ?? '').length === 8 ? null : { cep: true });
const phoneValidator = (c: AbstractControl): ValidationErrors | null => (validPhone(c.value ?? '') ? null : { phone: true });

/** Campos de cada etapa: a etapa 1 é sobre a pessoa e onde mora; a 2, sobre o acesso. */
const STEP_FIELDS = [
  ['name', 'cep', 'city', 'state'],
  ['email', 'phone', 'password'],
] as const;

@Component({
  selector: 'gef-register',
  imports: [ReactiveFormsModule, RouterLink, AuthCard, Select],
  template: `
    <gef-auth-card heading="Criar conta">
      <p class="mb-3 text-caption text-gefinc-muted" data-testid="register-step">
        Etapa {{ step() + 1 }} de 2 · {{ step() === 0 ? 'Seus dados' : 'Acesso à conta' }}
      </p>
      <div class="mb-4 flex gap-1.5" aria-hidden="true">
        <span class="h-1 flex-1 rounded-full bg-gefinc-primary-fill"></span>
        <span class="h-1 flex-1 rounded-full" [class.bg-gefinc-primary-fill]="step() === 1" [class.bg-gefinc-border]="step() === 0"></span>
      </div>
      @if (error(); as message) {
        <p class="gef-alert-error mb-4" role="alert">{{ message }}</p>
      }
      <form [formGroup]="form" (ngSubmit)="submit()" class="space-y-3 sm:space-y-4" novalidate>
        @if (step() === 0) {
          <div>
            <label class="gef-label" for="name">Nome completo</label>
            <input id="name" class="gef-input" type="text" maxlength="80" autocomplete="name" autocapitalize="words" formControlName="name" />
            @if (form.controls.name.touched && form.controls.name.errors?.['required']) {
              <p class="gef-field-error">Informe o seu nome completo.</p>
            } @else if (form.controls.name.touched && form.controls.name.errors?.['fullName']) {
              <p class="gef-field-error">Informe nome e sobrenome.</p>
            } @else if (form.controls.name.touched && form.controls.name.errors?.['maxlength']) {
              <p class="gef-field-error">O nome pode ter no máximo 80 caracteres.</p>
            }
            @if (serverErrors()['name']; as message) {
              <p class="gef-field-error">{{ message }}</p>
            }
          </div>
          <div>
            <label class="gef-label" for="cep">CEP</label>
            <input id="cep" class="gef-input" type="text" inputmode="numeric" autocomplete="postal-code" placeholder="00000-000" maxlength="9" formControlName="cep" (input)="onCep()" />
            @if (cepStatus() === 'loading') {
              <p class="mt-1 text-caption text-gefinc-muted">Buscando cidade…</p>
            } @else if (cepStatus() === 'notfound') {
              <p class="mt-1 text-caption text-gefinc-muted">Não achamos este CEP. Preencha a cidade e o estado.</p>
            }
            @if (form.controls.cep.touched && form.controls.cep.invalid) {
              <p class="gef-field-error">Informe um CEP com 8 números.</p>
            }
            @if (serverErrors()['cep']; as message) {
              <p class="gef-field-error">{{ message }}</p>
            }
          </div>
          <div>
            <label class="gef-label" for="city">Cidade</label>
            <input id="city" class="gef-input" type="text" maxlength="80" autocomplete="address-level2" formControlName="city" />
            @if (form.controls.city.touched && form.controls.city.invalid) {
              <p class="gef-field-error">Informe a sua cidade.</p>
            }
            @if (serverErrors()['city']; as message) {
              <p class="gef-field-error">{{ message }}</p>
            }
          </div>
          <div>
            <gef-select label="Estado" formControlName="state" [options]="stateOptions" placeholder="Escolha o estado" />
            @if (form.controls.state.touched && form.controls.state.invalid) {
              <p class="gef-field-error">Escolha o seu estado.</p>
            }
            @if (serverErrors()['state']; as message) {
              <p class="gef-field-error">{{ message }}</p>
            }
          </div>
          <div>
            <span class="gef-label">Região</span>
            <p class="gef-input text-gefinc-muted" data-testid="register-region">{{ region() ?? 'Sai do estado escolhido' }}</p>
          </div>
          <button type="submit" class="gef-btn-primary">Continuar</button>
        } @else {
          <div>
            <label class="gef-label" for="email">E-mail</label>
            <input id="email" class="gef-input" type="email" autocomplete="email" formControlName="email" />
            @if (form.controls.email.touched && form.controls.email.invalid) {
              <p class="gef-field-error">Informe um e-mail válido.</p>
            }
            @if (serverErrors()['email']; as message) {
              <p class="gef-field-error">{{ message }}</p>
            }
          </div>
          <div>
            <label class="gef-label" for="phone">Telefone (com DDD)</label>
            <input id="phone" class="gef-input" type="tel" inputmode="tel" autocomplete="tel-national" placeholder="(00) 00000-0000" maxlength="15" formControlName="phone" (input)="onPhone()" />
            @if (form.controls.phone.touched && form.controls.phone.invalid) {
              <p class="gef-field-error">Informe um telefone válido com DDD.</p>
            }
            @if (serverErrors()['phone']; as message) {
              <p class="gef-field-error">{{ message }}</p>
            }
          </div>
          <div>
            <label class="gef-label" for="password">Senha</label>
            <div class="relative">
              <input #pw id="password" class="gef-input pr-20" type="password" autocomplete="new-password" formControlName="password" />
              <button
                type="button"
                class="absolute inset-y-0 right-0 px-3 text-caption font-semibold text-gefinc-primary"
                data-testid="toggle-password"
                [attr.aria-pressed]="showPassword()"
                aria-controls="password"
                (click)="showPassword.set(!showPassword()); pw.type = showPassword() ? 'text' : 'password'"
              >
                {{ showPassword() ? 'Ocultar' : 'Mostrar' }}
              </button>
            </div>
            @if (form.controls.password.touched && form.controls.password.errors?.['passwordPolicy']; as reason) {
              <p class="gef-field-error">{{ reason }}</p>
            }
            @if (serverErrors()['password']; as message) {
              <p class="gef-field-error">{{ message }}</p>
            }
          </div>
          <button type="submit" class="gef-btn-primary" [disabled]="busy()">Criar conta</button>
          <button type="button" class="gef-btn-secondary w-full" data-testid="register-back" (click)="back()">Voltar</button>
        }
      </form>
      <p class="mt-3 text-center text-caption text-gefinc-muted">
        Veja como usamos os seus dados na <a class="gef-link" routerLink="/privacidade" data-testid="register-privacy">página de Privacidade</a>.
      </p>
      <div class="mt-3 space-y-2 border-t border-gefinc-border pt-3 text-center sm:mt-4 sm:space-y-3 sm:pt-4">
        <p class="text-caption text-gefinc-muted">Já tem conta?</p>
        <a class="gef-btn-secondary block w-full text-center" routerLink="/login">Entrar</a>
      </div>
    </gef-auth-card>
  `,
})
export class Register {
  private readonly fb = inject(FormBuilder);
  private readonly api = inject(AuthApi);
  private readonly session = inject(SessionService);
  private readonly router = inject(Router);

  protected readonly form = this.fb.nonNullable.group({
    name: ['', [fullName, Validators.maxLength(80)]],
    cep: ['', cepValidator],
    city: ['', [Validators.required, Validators.pattern(/\S/), Validators.maxLength(80)]],
    state: ['', Validators.required],
    email: ['', [Validators.required, Validators.email]],
    phone: ['', phoneValidator],
    password: ['', [Validators.required, passwordPolicyValidator]],
  });
  protected readonly stateOptions: SelectOption[] = BRAZIL_STATES.map((s) => ({ value: s.uf, label: s.name }));
  protected readonly step = signal<0 | 1>(0);
  protected readonly region = signal<string | null>(null);
  protected readonly cepStatus = signal<'idle' | 'loading' | 'notfound'>('idle');
  protected readonly showPassword = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly serverErrors = signal<Record<string, string>>({});
  protected readonly busy = signal(false);
  private lastCep = '';

  constructor() {
    this.form.controls.state.valueChanges.subscribe((uf) => this.region.set(regionOfState(uf)));
  }

  protected onPhone(): void {
    const control = this.form.controls.phone;
    control.setValue(maskPhone(control.value), { emitEvent: false });
  }

  protected async onCep(): Promise<void> {
    const control = this.form.controls.cep;
    control.setValue(maskCep(control.value), { emitEvent: false });
    const cep = digits(control.value);
    if (cep.length !== 8 || cep === this.lastCep) return;
    this.lastCep = cep;
    this.cepStatus.set('loading');
    const found = await lookupCep(cep);
    if (digits(control.value) !== cep) return;
    if (found) {
      this.form.patchValue({ city: found.city, state: found.uf });
      this.cepStatus.set('idle');
    } else {
      this.cepStatus.set('notfound');
    }
  }

  protected back(): void {
    this.error.set(null);
    this.step.set(0);
  }

  protected submit(): void {
    const fields = STEP_FIELDS[this.step()];
    const invalid = fields.filter((f) => this.form.controls[f].invalid);
    if (invalid.length > 0) {
      for (const f of fields) this.form.controls[f].markAsTouched();
      return;
    }
    if (this.step() === 0) {
      this.step.set(1);
      return;
    }
    const v = this.form.getRawValue();
    this.error.set(null);
    this.serverErrors.set({});
    this.busy.set(true);
    this.api
      .register({
        name: v.name.trim().replace(/\s+/g, ' '),
        cep: digits(v.cep),
        city: v.city.trim(),
        state: v.state,
        email: v.email.trim(),
        phone: digits(v.phone),
        password: v.password,
      })
      .pipe(switchMap(() => this.session.login({ email: v.email.trim(), password: v.password })))
      .subscribe({
        next: () => void this.router.navigateByUrl('/'),
        error: (e: unknown) => {
          this.busy.set(false);
          const problem = toProblem(e);
          this.serverErrors.set(problem.fieldErrors);
          const onFirstStep = Object.keys(problem.fieldErrors).some((f) => (STEP_FIELDS[0] as readonly string[]).includes(f));
          if (onFirstStep) this.step.set(0);
          this.error.set(Object.keys(problem.fieldErrors).length > 0 ? null : messageFor(problem));
        },
      });
  }
}
