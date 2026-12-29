import path from "node:path";

import { defineConfig } from "vitest/config";

// `npm test` runs the pure rules (tests/unit); `npm run test:db` runs the database rules against a
// real PostgreSQL (tests/db, see docs/DEVELOP.md).
export default defineConfig({
  resolve: {
    alias: {
      "@": path.resolve("src"),
      "server-only": path.resolve("tests/unit/empty.ts"),
    },
  },
  test: { environment: "node", include: ["tests/{unit,db}/**/*.test.ts"] },
});
