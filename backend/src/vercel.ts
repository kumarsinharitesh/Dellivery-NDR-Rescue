import { createApp } from "./app.js";

// Export the compiled Express app directly for Vercel Services (`services.backend.entrypoint`).
// Does NOT call app.listen() and keeps backend/src/index.ts intact for persistent hosts (WS/Docker/Render).
const app = createApp();

export default app;
