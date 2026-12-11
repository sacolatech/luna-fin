/** Mesma política do servidor: sem mínimo de tamanho (só não pode ser vazia) e máximo de 72 bytes em UTF-8. */
export const PASSWORD_MIN_LENGTH = 1;
export const PASSWORD_MAX_BYTES = 72;

/** Motivo da recusa em português, ou `null` se a senha é aceita. */
export function passwordViolation(password: string | null | undefined): string | null {
  if (!password || password.trim() === '' || [...password].length < PASSWORD_MIN_LENGTH) {
    return 'Informe a senha.';
  }
  if (new TextEncoder().encode(password).length > PASSWORD_MAX_BYTES) {
    return `A senha deve ter no máximo ${PASSWORD_MAX_BYTES} bytes (use menos caracteres especiais).`;
  }
  return null;
}
