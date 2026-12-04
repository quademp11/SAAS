import { describe, expect, test } from "bun:test";
import { assertSameOrigin, clientIp } from "../src/server/http";
import { ForbiddenError } from "../src/server/errors";

const TRUSTED: Record<string, string | undefined> = { TRUSTED_PROXY: "1" };
const UNTRUSTED: Record<string, string | undefined> = {};

/** A request stand-in: the handler only reads `url` and a few headers. */
function mutation(url: string, headers: Record<string, string>): Request {
  return { url, headers: new Headers(headers) } as unknown as Request;
}

describe("same-origin checks on mutations", () => {
  test("accepts the Host the browser sent when the framework rewrote the URL", () => {
    // Next reconstructs request.url as localhost while the browser opened
    // 127.0.0.1; this refused every real browser mutation before the fix.
    const request = mutation("http://localhost:3000/api/auth/login", {
      origin: "http://127.0.0.1:3000",
      host: "127.0.0.1:3000",
    });
    expect(() => assertSameOrigin(request)).not.toThrow();
  });

  test("still refuses a foreign origin", () => {
    const request = mutation("http://localhost:3000/api/auth/login", {
      origin: "https://evil.example",
      host: "127.0.0.1:3000",
    });
    expect(() => assertSameOrigin(request)).toThrow(ForbiddenError);
  });

  test("refuses a request with an Origin but no Host", () => {
    const request = mutation("http://localhost:3000/api/auth/login", { origin: "http://127.0.0.1:3000" });
    expect(() => assertSameOrigin(request)).toThrow(ForbiddenError);
  });

  test("allows a non-browser client that sends no Origin", () => {
    const request = mutation("http://localhost:3000/api/auth/login", { host: "127.0.0.1:3000" });
    expect(() => assertSameOrigin(request)).not.toThrow();
  });

  test("uses the forwarded host and protocol when a trusted proxy is configured", () => {
    const request = mutation("http://localhost:3000/api/auth/login", {
      origin: "https://staging.example.com",
      host: "127.0.0.1:3000",
      "x-forwarded-host": "staging.example.com",
      "x-forwarded-proto": "https",
    });
    expect(() => assertSameOrigin(request, TRUSTED)).not.toThrow();
  });

  test("ignores forwarded headers by default, so a spoofed pair cannot pass", () => {
    const request = mutation("http://127.0.0.1:3000/api/auth/login", {
      origin: "https://evil.example",
      host: "127.0.0.1:3000",
      "x-forwarded-host": "evil.example",
      "x-forwarded-proto": "https",
    });
    expect(() => assertSameOrigin(request, UNTRUSTED)).toThrow(ForbiddenError);
  });

  test("a forwarded host cannot excuse a mismatched Host without TRUSTED_PROXY", () => {
    const request = mutation("http://127.0.0.1:3000/api/auth/login", {
      origin: "https://staging.example.com",
      host: "127.0.0.1:3000",
      "x-forwarded-host": "staging.example.com",
      "x-forwarded-proto": "https",
    });
    expect(() => assertSameOrigin(request, UNTRUSTED)).toThrow(ForbiddenError);
  });

  test("TRUSTED_PROXY accepts only the documented truthy values", () => {
    const request = mutation("http://127.0.0.1:3000/api/auth/login", {
      origin: "https://staging.example.com",
      host: "127.0.0.1:3000",
      "x-forwarded-host": "staging.example.com",
      "x-forwarded-proto": "https",
    });
    for (const value of ["1", "true", "YES", "on"]) {
      expect(() => assertSameOrigin(request, { TRUSTED_PROXY: value })).not.toThrow();
    }
    for (const value of ["0", "false", "", "no"]) {
      expect(() => assertSameOrigin(request, { TRUSTED_PROXY: value })).toThrow(ForbiddenError);
    }
  });
});

describe("the client address used for throttling", () => {
  test("is not taken from a header anyone can send", () => {
    const request = mutation("http://127.0.0.1:3000/api/auth/login", {
      host: "127.0.0.1:3000",
      "x-forwarded-for": "203.0.113.9",
    });
    expect(clientIp(request, UNTRUSTED)).toBeNull();
    expect(clientIp(request, TRUSTED)).toBe("203.0.113.9");
  });
});
