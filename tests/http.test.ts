import { describe, expect, test } from "bun:test";
import { assertSameOrigin } from "../src/server/http";
import { ForbiddenError } from "../src/server/errors";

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

  test("uses the forwarded host and protocol behind the staging proxy", () => {
    const request = mutation("http://localhost:3000/api/auth/login", {
      origin: "https://staging.example.com",
      host: "127.0.0.1:3000",
      "x-forwarded-host": "staging.example.com",
      "x-forwarded-proto": "https",
    });
    expect(() => assertSameOrigin(request)).not.toThrow();
  });
});
