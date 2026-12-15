-- Fila persistente (outbox) de e-mails a enviar. Guarda só o necessário para reconstruir o e-mail no
-- momento do envio: NUNCA endereço, link, token, corpo, assunto nem a mensagem técnica do servidor
-- de e-mail. A linha é apagada ao chegar a um estado final (enviado, falha definitiva ou expirado);
-- o histórico fica em email_deliveries (uma linha por e-mail).
CREATE TABLE email_outbox (
    id              BIGINT       GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    kind            VARCHAR(24)  NOT NULL,
    user_id         BIGINT       NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    created_at      TIMESTAMPTZ  NOT NULL,
    expires_at      TIMESTAMPTZ  NOT NULL,
    attempts        SMALLINT     NOT NULL DEFAULT 0,
    next_attempt_at TIMESTAMPTZ  NOT NULL,
    locked_until    TIMESTAMPTZ,
    last_failure    VARCHAR(20),
    CONSTRAINT ck_eo_kind CHECK (kind IN ('PASSWORD_RESET')),
    CONSTRAINT ck_eo_failure CHECK (last_failure IS NULL OR last_failure IN (
        'AUTHENTICATION', 'PERMANENT_REJECTION', 'TRANSIENT_EXHAUSTED', 'TIMEOUT', 'NOT_CONFIGURED',
        'OTHER')),
    -- Um pedido pendente por usuário e tipo: pedidos repetidos são fundidos.
    CONSTRAINT uq_eo_user_kind UNIQUE (user_id, kind)
);

CREATE INDEX ix_eo_next_attempt ON email_outbox (next_attempt_at);
