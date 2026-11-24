import { defineConfig } from "@playwright/test";

import base from "./playwright.config";

// E2E for the one-click demo sign-in (tests/e2e/demo-login.spec.ts). That feature exists only while
// the SERVER has DEMO_LOGIN_ENABLED=true, so this config starts its own production server with the
// switch on, on port 3100. The normal config (switch off) cannot do this: it reuses whatever server
// already runs on port 3000, and `next dev` allows only one instance per project.
//   npm run test:e2e:demo            (builds first, then runs both projects)
// The variable is also set here, in the test process, so the spec knows which tests apply.
process.env.DEMO_LOGIN_ENABLED = "true";

const PORT = 3100;

export default defineConfig({
  ...base,
  testMatch: /demo-login\.spec\.ts/,
  projects: (base.projects ?? []).filter(
    (project) => project.name !== "realtime",
  ),
  use: { ...base.use, baseURL: `http://localhost:${PORT}` },
  webServer: {
    command: `npm run build && npm run start -- --port ${PORT}`,
    url: `http://localhost:${PORT}`,
    // Never reuse a server: one that is already running may have the switch off.
    reuseExistingServer: false,
    timeout: 600_000,
    env: { DEMO_LOGIN_ENABLED: "true" },
  },
});
