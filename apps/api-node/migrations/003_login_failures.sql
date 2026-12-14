-- Tentativas de login erradas, guardadas no banco para o bloqueio valer em todas as instâncias
-- do servidor (antes ficavam na memória de cada uma e se perdiam a cada reinício).
-- A chave é pseudônima (HMAC do e-mail ou do IP): nada de e-mail ou IP em texto puro aqui.
-- Linhas com mais de um dia são apagadas pela própria API. Tudo aditivo.

CREATE TABLE IF NOT EXISTS login_failures (
    id  BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    key VARCHAR(40)  NOT NULL,
    at  TIMESTAMPTZ  NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS ix_login_failures_key_at ON login_failures (key, at);
CREATE INDEX IF NOT EXISTS ix_login_failures_at ON login_failures (at);
