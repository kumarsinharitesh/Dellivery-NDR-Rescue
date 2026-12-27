// Checked-in ESM entrypoint for Vercel Services (`services.backend.entrypoint`).
// Lazily loads the compiled Express app so cold-start failures (missing/invalid env vars
// or missing Prisma generated client) return structured redacted diagnostics instead of
// an opaque HTTP 500, while still failing closed on every request.
let cachedApp = null;

function sanitizeInitMessage(err) {
  const raw = err instanceof Error ? err.message : String(err);
  return raw
    .replace(/postgres(ql)?:\/\/[^\s"']+/gi, "postgresql://[REDACTED]")
    .replace(/[A-Za-z0-9+/=_-]{36,}/g, "[REDACTED]")
    .slice(0, 400);
}

export default async function handler(req, res) {
  try {
    if (!cachedApp) {
      const mod = await import("./dist/app.js");
      cachedApp = mod.createApp();
    }
    return cachedApp(req, res);
  } catch (err) {
    const message = sanitizeInitMessage(err);
    console.error(
      JSON.stringify({
        timestamp: new Date().toISOString(),
        level: "error",
        service: "dellivery-backend",
        message: "Vercel serverless backend failed to initialize",
        error: message,
      }),
    );
    if (!res.headersSent) {
      res.statusCode = 503;
      res.setHeader("Content-Type", "application/json");
      res.setHeader("Cache-Control", "no-store");
      res.end(
        JSON.stringify({
          error: {
            code: "BACKEND_INIT_FAILED",
            message,
          },
        }),
      );
    }
  }
}
