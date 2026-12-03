# Adding a real email provider

There is no email provider yet: no account, no API key and no verified sending
domain. Only the file outbox ships today, and that is deliberate.

## What exists

- `../provider.ts` — the `EmailProvider` interface and provider selection by
  `EMAIL_PROVIDER`.
- `../outbox.ts` — the `outbox` provider. Writes one JSON file per message to
  `EMAIL_OUTBOX_DIR`; makes no network call.

## What a real adapter must do

Create `src/server/email/providers/<name>.ts` and export an object that
satisfies `EmailProvider` from `../provider`:

```ts
import type { EmailProvider } from "../provider";

export const exampleProvider: EmailProvider = {
  name: "example",
  async send(message) {
    // POST message.to / subject / text / html to the provider's API.
    // Throw on any non-2xx response: the queue turns a throw into a retry.
    // Never log message.text or message.html — they contain a single-use token.
  },
};
```

Then, in `../provider.ts` only:

1. add the import,
2. register it in `realProviders`,
3. keep the API key in an environment variable read at call time (never a
   module-level constant that could be baked into a build).

## Rules the queue already enforces

- Delivery happens only from the secret-protected cron route
  (`POST /api/email/cron`), never inline in a request.
- A failed send is retried with backoff up to 5 attempts, then marked failed.
- A delivered message has its body cleared, so the token no longer exists.
- Production refuses to start with the outbox unless `EMAIL_SANDBOX=1` and
  `EMAIL_OUTBOX_DIR` are both set. A real provider removes that exception.

## Still required before real delivery

A provider account, an API key in the environment, and a verified sending
domain with SPF/DKIM records. Until all three exist, real email delivery is
**not done**.
