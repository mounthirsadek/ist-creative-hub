-- Tamper resistance for the compliance records.
-- audit_logs: append-only (no UPDATE, no DELETE).
-- credit_transactions: append-only; the only mutable column is "reservationStatus" (OPEN -> SETTLED/RELEASED).
-- A database superuser can still bypass triggers; restrict that role and ship logs off-box (see docs/SECURITY-GUIDE.md).

CREATE OR REPLACE FUNCTION ich_forbid_mutation() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION '% on % is not allowed: this table is append-only', TG_OP, TG_TABLE_NAME USING ERRCODE = 'restrict_violation';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER audit_logs_append_only BEFORE UPDATE OR DELETE ON "audit_logs"
  FOR EACH ROW EXECUTE FUNCTION ich_forbid_mutation();

CREATE TRIGGER audit_logs_no_truncate BEFORE TRUNCATE ON "audit_logs"
  FOR EACH STATEMENT EXECUTE FUNCTION ich_forbid_mutation();

CREATE OR REPLACE FUNCTION ich_credit_tx_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'DELETE on credit_transactions is not allowed: the ledger is append-only' USING ERRCODE = 'restrict_violation';
  END IF;
  IF (to_jsonb(NEW) - 'reservationStatus') IS DISTINCT FROM (to_jsonb(OLD) - 'reservationStatus') THEN
    RAISE EXCEPTION 'credit_transactions rows are immutable except for "reservationStatus"' USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD."reservationStatus" IS DISTINCT FROM 'OPEN' AND NEW."reservationStatus" IS DISTINCT FROM OLD."reservationStatus" THEN
    RAISE EXCEPTION 'a closed reservation cannot be reopened or changed' USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER credit_transactions_guard BEFORE UPDATE OR DELETE ON "credit_transactions"
  FOR EACH ROW EXECUTE FUNCTION ich_credit_tx_guard();

-- Balances can never go negative and reservations can never exceed the balance, whatever the application does.
ALTER TABLE "credit_accounts" ADD CONSTRAINT credit_accounts_balance_nonneg CHECK ("balance" >= 0);
ALTER TABLE "credit_accounts" ADD CONSTRAINT credit_accounts_reserved_range CHECK ("reserved" >= 0 AND "reserved" <= "balance");
