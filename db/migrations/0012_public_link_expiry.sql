-- Public invoice links can expire.
--
-- The token is still the credential; the expiry is a second limit the business
-- chooses when it shares. NULL means no expiry (the link lives until revoked).

alter table invoices
  add column public_token_expires_at timestamptz;

comment on column invoices.public_token_expires_at is
  'When the public link stops working. NULL = no expiry; revocation always applies.';

-- The read path looks up one token hash; the existing policy uses this column.
create index if not exists invoices_public_token_expires_idx
  on invoices (business_id, public_token_expires_at)
  where public_token_hash is not null;
