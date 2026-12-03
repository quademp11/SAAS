# Account recovery

**Status:** written for Phase 1a. Applies to email/password accounts with optional
TOTP; the vendor admin uses its own mandatory-2FA flow (§8.2 of the plan).

## What recovery can do

A user who has lost their authenticator device can sign in with one of the
**recovery codes** shown to them when they enabled 2FA (see below). Recovery codes
are the only first-party way to sign in without a working TOTP device.

Recovery codes:

- are generated once, when 2FA is enabled, and displayed exactly once;
- are stored only as SHA-256 hashes — the plaintext is never kept after the screen
  is closed;
- are single-use — using one consumes it;
- are 10 codes, each `XXXXX-XXXXX` (10 characters, upper-case letters and digits).

Treat a recovery code like a password: do not store it in a password manager
that syncs to an untrusted device, do not paste it into a chat, and do not take a
screenshot you cannot delete.

## What recovery cannot do

Support cannot disable 2FA for you. There is no "admin override" that turns off a
user's TOTP or creates a session without their consent. This is deliberate: the
threat model is a compromised support account or a pressured staff member, and the
cost of a wrong impersonation is full account access.

If you contact support, they can:

- confirm whether the account and email exist (identity verification only);
- trigger a **re-send of the 2FA recovery-code email** if one was previously
  delivered and is still valid under the retention window below;
- help you regain access via the recovery codes or by switching 2FA off after you
  complete the identity verification below.

They cannot:

- see your recovery codes (they are hashed);
- generate a new code for you without your verified email (codes are only ever
  sent to the address on the account);
- sign in as you or add a device to your account;
- turn off 2FA on your behalf without completing the verification below.

## Verified identity before 2FA is changed

To remove or replace 2FA for an account, support must complete:

1. **Verification of the account email.** A message sent to the registered address
   with a single-use link (the same mechanism as password reset). The account owner
   clicks the link from the email account they control. No other factor is
   sufficient on its own.
2. **A second, independent proof** for any change that removes 2FA (not for a
   routine password reset). This is one of:
   - the last 4 characters of the current password (if the user can still sign in
     once with a recovery code); or
   - a documented photo ID check for high-risk accounts (business owners with
     billing or data exports open) — deferred to the vendor admin panel and not
     implemented in this phase.

The email-link step is mandatory for every 2FA change. The second proof is
required when removing 2FA entirely; re-enrolling a new device only needs the
email step (the user still has access via a recovery code or the old device during
the switch).

## Recovery code delivery and retention

- Recovery codes are sent to the registered email as a one-time message the moment
  2FA is enabled, and the on-screen copy is cleared after the user closes it.
- A copy is also kept in the outbox for the delivery provider (see Phase 1b email
  work) so the message can be re-sent once within 24 hours if it was not received.
- After 24 hours, a lost code set cannot be re-sent from the provider; the user
  must use a remaining unused code, or remove 2FA after completing identity
  verification (above), then re-enroll.

## If you have no recovery code and no authenticator

1. Sign in with a recovery code if you still have one.
2. If you have none left, contact support and request "recover account access".
3. Support verifies the account email (step 1 above) and, if 2FA must be removed,
   the second proof (step 2).
4. Support removes 2FA (audited), you sign in with your password, and you re-enroll
   2FA from inside the app.

Every step is recorded in the audit log and in the security events table.

## Security notes

- Recovery codes are hashed with the same SHA-256 one-way function used for session
  and email tokens; the plaintext is never written to logs, outboxes or the
  database after the setup screen closes.
- Using a code consumes it (marked `used_at`) and the code cannot be reused.
- The `recovery_codes` table is append-only for updates and deletes: a used code is
  marked used, never edited or deleted.
- Requests to re-send recovery codes are rate-limited like the other email-token
  endpoints (Phase 1a throttle work).
