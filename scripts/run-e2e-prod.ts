import "./lib/load-env";

import { spawnSync } from "node:child_process";
import { createConnection } from "node:net";

// Phase 3 review MINOR-3: the realtime E2E tests with their original time bounds (3 s / 10 s),
// against a production build served by `next start` (which is much faster than `next dev`).
// Builds once, then runs only the realtime project with E2E_PROD=1 (playwright.config.ts starts
// `next start` and never reuses a server that is already running).

function portInUse(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = createConnection({ port, host: "127.0.0.1" });
    socket.once("connect", () => {
      socket.destroy();
      resolve(true);
    });
    socket.once("error", () => resolve(false));
  });
}

function run(command: string): number {
  const result = spawnSync(command, {
    stdio: "inherit",
    shell: true,
    env: { ...process.env, E2E_PROD: "1" },
  });
  return result.status ?? 1;
}

async function main() {
  if (await portInUse(3000)) {
    console.error(
      "Port 3000 is in use. Stop the other server first: this run must start its own production server.",
    );
    process.exit(1);
  }
  const built = run("npm run build");
  if (built !== 0) process.exit(built);
  // Extra arguments go to Playwright, e.g. `npm run test:e2e:prod -- --repeat-each=10 --workers=1`.
  const extra = process.argv.slice(2).join(" ");
  process.exit(
    run(`npx playwright test --project=realtime --no-deps ${extra}`.trim()),
  );
}

void main();
