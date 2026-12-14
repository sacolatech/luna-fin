import { HttpTestingController } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { API, configureAuthTesting, submit, type } from '../testing/auth-testing';
import { Register } from './register';
import { maskCep, maskPhone, validPhone } from './brazil';

describe('Register', () => {
  let fetchMock: jest.Mock;

  beforeEach(() => {
    fetchMock = jest.fn().mockResolvedValue({ ok: true, json: async () => ({ localidade: 'Recife', uf: 'PE' }) });
    (globalThis as { fetch?: unknown }).fetch = fetchMock;
  });

  async function setup() {
    const ctx = configureAuthTesting();
    const fixture = TestBed.createComponent(Register);
    fixture.detectChanges();
    await fixture.whenStable();
    const el = fixture.nativeElement as HTMLElement;
    const pickState = (name: string) => {
      (el.querySelector('gef-select button[aria-haspopup]') as HTMLButtonElement).click();
      fixture.detectChanges();
      const option = Array.from(document.querySelectorAll<HTMLElement>('[role="option"]')).find((o) => o.textContent?.includes(name));
      if (!option) throw new Error(`Opção ${name} não encontrada`);
      option.click();
      fixture.detectChanges();
    };
    /** Preenche a etapa 1 e avança. */
    const fillStepOne = async () => {
      type(el, '#name', '  Ana   Souza  ');
      type(el, '#cep', '50000000');
      await fixture.whenStable();
      fixture.detectChanges();
      submit(el);
      fixture.detectChanges();
    };
    const fillStepTwo = () => {
      type(el, '#email', 'ana@example.com');
      type(el, '#phone', '81912345678');
      type(el, '#password', 'senha-forte-123');
      submit(el);
    };
    return { ...ctx, fixture, el, pickState, fillStepOne, fillStepTwo };
  }

  afterEach(() => TestBed.inject(HttpTestingController).verify());

  it('etapa 1 exige nome completo, CEP, cidade e estado antes de avançar', async () => {
    const { el, fixture } = await setup();
    type(el, '#name', 'Ana');
    submit(el);
    fixture.detectChanges();

    expect(el.textContent).toContain('Etapa 1 de 2');
    expect(el.textContent).toContain('Informe nome e sobrenome.');
    expect(el.textContent).toContain('Informe um CEP com 8 números.');
    expect(el.textContent).toContain('Informe a sua cidade.');
    expect(el.textContent).toContain('Escolha o seu estado.');
    expect(el.querySelector('#email')).toBeNull();
  });

  it('o CEP preenche cidade, estado e região sozinho', async () => {
    const { el, fixture } = await setup();
    type(el, '#cep', '50000000');
    await fixture.whenStable();
    fixture.detectChanges();

    expect(fetchMock).toHaveBeenCalledWith('https://viacep.com.br/ws/50000000/json/');
    expect((el.querySelector('#cep') as HTMLInputElement).value).toBe('50000-000');
    expect((el.querySelector('#city') as HTMLInputElement).value).toBe('Recife');
    expect(el.textContent).toContain('Pernambuco');
    expect(el.querySelector('[data-testid="register-region"]')?.textContent).toContain('Nordeste');
  });

  it('CEP não encontrado deixa a pessoa escolher cidade e estado', async () => {
    fetchMock.mockResolvedValue({ ok: true, json: async () => ({ erro: true }) });
    const { el, fixture, pickState } = await setup();
    type(el, '#cep', '99999999');
    await fixture.whenStable();
    fixture.detectChanges();
    expect(el.textContent).toContain('Não achamos este CEP');

    type(el, '#city', 'Caruaru');
    pickState('Pernambuco');
    expect(el.querySelector('[data-testid="register-region"]')?.textContent).toContain('Nordeste');
  });

  it('cadastra em duas etapas, entra automaticamente e vai para a página inicial', async () => {
    const { el, http, navigateByUrl, fixture, fillStepOne, fillStepTwo } = await setup();
    await fillStepOne();
    expect(el.textContent).toContain('Etapa 2 de 2');
    fillStepTwo();

    const req = http.expectOne(`${API}/auth/register`);
    expect(req.request.body).toEqual({
      name: 'Ana Souza',
      cep: '50000000',
      city: 'Recife',
      state: 'PE',
      email: 'ana@example.com',
      phone: '81912345678',
      password: 'senha-forte-123',
    });
    req.flush(
      { id: 1, email: 'ana@example.com', name: 'Ana Souza', createdAt: '2026-11-10T15:00:00Z' },
      { status: 201, statusText: 'Created' },
    );
    http.expectOne(`${API}/auth/login`).flush({ accessToken: 'abc', expiresIn: 900 });
    await fixture.whenStable();

    expect(navigateByUrl).toHaveBeenCalledWith('/');
  });

  it('etapa 2 valida e-mail, telefone e senha antes de chamar a API; Voltar retorna à etapa 1', async () => {
    const { el, http, fixture, fillStepOne } = await setup();
    await fillStepOne();
    type(el, '#email', 'nao-e-email');
    type(el, '#phone', '123');
    type(el, '#password', '   ');
    submit(el);
    fixture.detectChanges();

    http.expectNone(`${API}/auth/register`);
    expect(el.textContent).toContain('Informe um e-mail válido.');
    expect(el.textContent).toContain('Informe um telefone válido com DDD.');
    expect(el.textContent).toContain('Informe a senha.');

    (el.querySelector('[data-testid="register-back"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(el.textContent).toContain('Etapa 1 de 2');
    expect((el.querySelector('#city') as HTMLInputElement).value).toBe('Recife');
  });

  it('o botão Mostrar deixa ver a senha digitada', async () => {
    const { el, fixture, fillStepOne } = await setup();
    await fillStepOne();
    const input = el.querySelector('#password') as HTMLInputElement;
    const toggle = el.querySelector('[data-testid="toggle-password"]') as HTMLButtonElement;
    expect(input.type).toBe('password');
    toggle.click();
    fixture.detectChanges();
    expect(input.type).toBe('text');
    expect(toggle.textContent).toContain('Ocultar');
    toggle.click();
    fixture.detectChanges();
    expect(input.type).toBe('password');
  });

  it('mostra o erro de e-mail já cadastrado vindo do servidor', async () => {
    const { el, http, fixture, fillStepOne, fillStepTwo } = await setup();
    await fillStepOne();
    fillStepTwo();
    http.expectOne(`${API}/auth/register`).flush({ code: 'EMAIL_ALREADY_REGISTERED' }, { status: 409, statusText: 'Conflict' });
    fixture.detectChanges();

    expect(el.querySelector('[role="alert"]')?.textContent).toContain('Este e-mail já está cadastrado.');
  });

  it('erro do servidor num campo da etapa 1 volta para ela e mostra a mensagem', async () => {
    const { el, http, fixture, fillStepOne, fillStepTwo } = await setup();
    await fillStepOne();
    fillStepTwo();
    http
      .expectOne(`${API}/auth/register`)
      .flush(
        { code: 'VALIDATION_ERROR', errors: [{ field: 'cep', message: 'Informe um CEP válido (8 números).' }] },
        { status: 422, statusText: 'Unprocessable Entity' },
      );
    fixture.detectChanges();

    expect(el.textContent).toContain('Etapa 1 de 2');
    expect(el.textContent).toContain('Informe um CEP válido (8 números).');
  });
});

describe('máscaras do cadastro', () => {
  it('formata CEP e telefone enquanto digita e valida o telefone', () => {
    expect(maskCep('50000000')).toBe('50000-000');
    expect(maskPhone('81912345678')).toBe('(81) 91234-5678');
    expect(maskPhone('8132345678')).toBe('(81) 3234-5678');
    expect(validPhone('(81) 91234-5678')).toBe(true);
    expect(validPhone('(01) 91234-5678')).toBe(false);
    expect(validPhone('123')).toBe(false);
  });
});
