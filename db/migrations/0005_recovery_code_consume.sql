-- 0003 granted `update` on recovery_codes and created an update policy so a code
-- could be marked used, but it also attached the append-only trigger, which
-- rejects every update. Consuming a code therefore failed with SQLSTATE 23001
-- and signing in with a recovery code answered 500.
--
-- Recovery codes are not ledger rows: setting `used_at` is the whole point of
-- the column. Deletes stay revoked; only the update trigger goes.

drop trigger if exists recovery_codes_append_only on recovery_codes;
