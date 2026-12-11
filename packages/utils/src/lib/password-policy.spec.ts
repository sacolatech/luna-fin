import { passwordViolation } from './password-policy';

describe('passwordViolation', () => {
  it('aceita senha de qualquer tamanho', () => {
    expect(passwordViolation('1')).toBeNull();
    expect(passwordViolation('1234')).toBeNull();
    expect(passwordViolation('uma frase longa e segura')).toBeNull();
  });

  it('recusa senha vazia ou só com espaços', () => {
    expect(passwordViolation('')).toContain('Informe a senha');
    expect(passwordViolation(null)).toContain('Informe a senha');
    expect(passwordViolation('          ')).toContain('Informe a senha');
  });

  it('limita em 72 bytes UTF-8, não em 72 caracteres', () => {
    expect(passwordViolation('a'.repeat(72))).toBeNull();
    expect(passwordViolation('a'.repeat(73))).toContain('72 bytes');
    expect(passwordViolation('ç'.repeat(36))).toBeNull();
    expect(passwordViolation('ç'.repeat(37))).toContain('72 bytes');
  });
});
