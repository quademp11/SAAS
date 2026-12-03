-- Outgoing transactional email queue.
--
-- One table, deliberately outside row-level security: it is not tenant data.
-- It holds a recipient address and the rendered message (which contains a
-- single-use verification or reset token) only until the message is delivered,
-- at which point the body is cleared. The app role inserts the row inside the
-- same transaction as the signup, reset or resend that caused it, and the
-- secret-protected cron worker is the only reader of the body.

create table if not exists email_queue (
  id uuid primary key,
  to_address text not null,
  subject text not null,
  text_body text not null,
  html_body text,
  template text not null check (template in ('verification', 'reset')),
  status text not null default 'pending' check (status in ('pending', 'sending', 'sent', 'failed')),
  attempts integer not null default 0,
  next_attempt_at timestamptz not null default now(),
  last_error text,
  created_at timestamptz not null default now(),
  sent_at timestamptz
);

-- The cron worker's only query shape: due rows by status and time.
create index if not exists email_queue_due_idx on email_queue (status, next_attempt_at);
create index if not exists email_queue_created_idx on email_queue (created_at);

grant select, insert, update on email_queue to app_user;
