-- Opção por conta para incluir ou excluir seu saldo do Saldo Geral (GET /balances).
ALTER TABLE accounts
    ADD COLUMN include_in_balance BOOLEAN NOT NULL DEFAULT TRUE;

ALTER TABLE accounts
    ADD CONSTRAINT ck_accounts_include_in_balance
        CHECK (include_in_balance OR type IN ('CHECKING', 'CASH'));
