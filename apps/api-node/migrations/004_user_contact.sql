-- Dados de contato e localização informados no cadastro:
--   phone = só dígitos, com DDD (10 ou 11); cep = 8 dígitos; city = nome da cidade; state = sigla da UF.
-- A região (Norte, Nordeste...) sai do estado, não é guardada.
-- Opcionais no banco porque as contas antigas não têm; o cadastro novo exige todos. Tudo aditivo.

ALTER TABLE users ADD COLUMN IF NOT EXISTS phone VARCHAR(11);
ALTER TABLE users ADD COLUMN IF NOT EXISTS cep CHAR(8);
ALTER TABLE users ADD COLUMN IF NOT EXISTS city VARCHAR(80);
ALTER TABLE users ADD COLUMN IF NOT EXISTS state CHAR(2);

-- Telefone também serve para entrar: não pode repetir.
CREATE UNIQUE INDEX IF NOT EXISTS ux_users_phone ON users (phone) WHERE phone IS NOT NULL;
