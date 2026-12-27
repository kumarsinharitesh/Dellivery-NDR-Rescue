import { createApp } from "./dist/app.js";

// Checked-in ESM entrypoint for Vercel Services (`services.backend.entrypoint`).
// Points to compiled `./dist/app.js` produced by `buildCommand`, avoiding pre-build
// ENTRYPOINT_NOT_FOUND errors and keeping NodeNext TypeScript compilation under `tsc`.
const app = createApp();

export default app;
