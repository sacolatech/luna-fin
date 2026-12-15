-- Tipo de conta Crediário (STORE_CREDIT) e conta pagadora na baixa de lançamentos de crediário.
ALTER TABLE accounts
    DROP CONSTRAINT ck_accounts_type,
    ADD CONSTRAINT ck_accounts_type CHECK (type IN ('CHECKING', 'CASH', 'CREDIT_CARD', 'STORE_CREDIT')),
    DROP CONSTRAINT ck_accounts_opening,
    ADD CONSTRAINT ck_accounts_opening CHECK (type IN ('CHECKING', 'CASH') OR opening_balance = 0);

ALTER TABLE transactions
    ADD COLUMN paid_from_account_id BIGINT,
    ADD CONSTRAINT fk_transactions_paid_from_account FOREIGN KEY (paid_from_account_id, user_id)
        REFERENCES accounts (id, user_id) ON DELETE NO ACTION,
    ADD CONSTRAINT ck_transactions_paid_from_status CHECK (paid_from_account_id IS NULL OR status = 'PAID');

CREATE INDEX idx_transactions_user_paid_from ON transactions (user_id, paid_from_account_id)
    WHERE paid_from_account_id IS NOT NULL;
