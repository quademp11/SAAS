/**
 * Every database-backed test starts a fresh Postgres-compatible database
 * (PGlite) and runs every migration before its first assertion. On a loaded
 * laptop that takes 5–9 seconds — past Bun's 5-second default — so plain
 * `bun test` reported timeouts instead of the real result. CI is faster, but the
 * suite has to be trustworthy on slow machines too.
 *
 * 30 seconds is still tight enough to catch a genuine hang, and the slowest
 * tests measured 7.5 seconds, so this is headroom, not a workaround for a bug.
 *
 * Loaded by bunfig.toml's `preload`, which means it also applies to a plain
 * `bun test` with no flags.
 */
import { setDefaultTimeout } from "bun:test";

setDefaultTimeout(30_000);
