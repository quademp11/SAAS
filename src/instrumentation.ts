/**
 * Runs once when the server starts. In production a missing brand variable or
 * database URL stops the process here rather than failing on the first request.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  if (process.env.NODE_ENV !== "production") return;

  const { assertProductionEnvironment } = await import("./server/env");
  assertProductionEnvironment();
}
