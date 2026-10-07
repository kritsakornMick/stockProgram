import path from "node:path";

import type { SeedRole } from "./helpers";

// Saved browser sessions of the seed users (gitignored). Created by global-setup.ts.
export const AUTH_DIR = path.join("tests", "e2e", ".auth");

export function storageStatePath(role: SeedRole): string {
  return path.resolve(AUTH_DIR, `${role.toLowerCase()}.json`);
}
