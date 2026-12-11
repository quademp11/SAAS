/**
 * Runs once when the server starts.
 *
 * Next also compiles this file for the edge runtime, so the checks that touch
 * the database live in `./instrumentation.node`, loaded only on the Node.js
 * runtime. The bundler replaces `process.env.NEXT_RUNTIME` at build time, so
 * the edge build drops the import and never sees `pg` (which needs Node's
 * `fs`; importing it here made every `next dev` route answer 500).
 */
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { registerNode } = await import("./instrumentation.node");
    await registerNode();
  }
}
