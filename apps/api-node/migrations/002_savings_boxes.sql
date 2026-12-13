-- Caixinhas: dinheiro guardado dentro de uma conta bancária ou de dinheiro (como as caixinhas do Inter).
-- O dinheiro continua sendo da conta: o total da conta é o saldo livre mais o das caixinhas.
-- Guardar e resgatar são transferências (account_transfers) com a caixinha numa das pontas:
--   to_box_id   = o dinheiro entra na caixinha (que pertence a to_account_id);
--   from_box_id = o dinheiro sai da caixinha (que pertence a from_account_id).
-- Assim o saldo total de cada conta continua sendo calculado do mesmo jeito de antes, e o saldo
-- livre é esse total menos o que está nas caixinhas. Tudo aditivo: nada existente muda de valor.

CREATE TABLE IF NOT EXISTS savings_boxes (
    id          BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id     BIGINT         NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    account_id  BIGINT         NOT NULL,
    name        VARCHAR(40)    NOT NULL,
    goal_amount NUMERIC(19, 2),
    goal_date   DATE,
    active      BOOLEAN        NOT NULL DEFAULT true,
    version     BIGINT         NOT NULL DEFAULT 0,
    created_at  TIMESTAMPTZ    NOT NULL DEFAULT now(),
    CONSTRAINT ck_sb_name CHECK (length(btrim(name)) > 0),
    CONSTRAINT ck_sb_goal CHECK (goal_amount IS NULL OR goal_amount > 0),
    CONSTRAINT ck_sb_goal_date CHECK (goal_date IS NULL OR goal_date BETWEEN '1900-01-01' AND '2200-12-31'),
    -- A caixinha é de uma conta do mesmo usuário; conta com caixinha não é excluída.
    CONSTRAINT fk_sb_account FOREIGN KEY (account_id, user_id) REFERENCES accounts (id, user_id),
    -- Alvo das chaves das transferências: garante que a caixinha é da conta daquela ponta.
    CONSTRAINT uq_sb_id_account_user UNIQUE (id, account_id, user_id)
);

CREATE INDEX IF NOT EXISTS ix_sb_user_account ON savings_boxes (user_id, account_id);
CREATE UNIQUE INDEX IF NOT EXISTS ux_sb_active_name ON savings_boxes (user_id, account_id, lower(name)) WHERE active;

ALTER TABLE account_transfers ADD COLUMN IF NOT EXISTS from_box_id BIGINT;
ALTER TABLE account_transfers ADD COLUMN IF NOT EXISTS to_box_id BIGINT;

ALTER TABLE account_transfers DROP CONSTRAINT IF EXISTS fk_at_from_box;
ALTER TABLE account_transfers ADD CONSTRAINT fk_at_from_box
    FOREIGN KEY (from_box_id, from_account_id, user_id) REFERENCES savings_boxes (id, account_id, user_id);
ALTER TABLE account_transfers DROP CONSTRAINT IF EXISTS fk_at_to_box;
ALTER TABLE account_transfers ADD CONSTRAINT fk_at_to_box
    FOREIGN KEY (to_box_id, to_account_id, user_id) REFERENCES savings_boxes (id, account_id, user_id);

-- Mesma conta nas duas pontas só quando o dinheiro muda de lugar dentro dela (conta ↔ caixinha,
-- ou de uma caixinha para outra).
ALTER TABLE account_transfers DROP CONSTRAINT IF EXISTS ck_at_distinct;
ALTER TABLE account_transfers DROP CONSTRAINT IF EXISTS ck_at_distinct_place;
ALTER TABLE account_transfers ADD CONSTRAINT ck_at_distinct_place CHECK (
    from_account_id <> to_account_id OR from_box_id IS DISTINCT FROM to_box_id);

CREATE INDEX IF NOT EXISTS ix_at_from_box ON account_transfers (user_id, from_box_id) WHERE from_box_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS ix_at_to_box ON account_transfers (user_id, to_box_id) WHERE to_box_id IS NOT NULL;
