import { createApp } from "../backend/dist/app.js";

// Reuse the compiled Express app and Prisma singleton across warm Vercel invocations.
// Note: Persistent WebSocket servers (Exotel AgentStream / live streaming partials)
// are served by backend/dist/index.js on a persistent Node host; serverless deployments
// automatically serve HTTP voice turns via POST /api/v1/conversations/session/voice-turn.
const app = createApp();

export default app;
