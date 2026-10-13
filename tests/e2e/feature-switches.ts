import {
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";

import {
  PINNED_FEATURES,
  restoreAppSetting,
  setAppSetting,
} from "../../scripts/lib/app-settings";
import { connectDb } from "../../scripts/lib/db";
import { AUTH_DIR } from "./auth-state";

// Global setup turns the pinned switches (PINNED_FEATURES) on and records the values it found;
// global teardown puts them back. Serial numbers are not pinned: the specs that need them switch
// them on themselves (setFeatureSwitch in helpers.ts).

const FILE = path.resolve(AUTH_DIR, "feature-switches.json");

type Saved = Record<string, unknown>;

export async function pinFeatureSwitches(): Promise<void> {
  mkdirSync(path.dirname(FILE), { recursive: true });
  // A file left by a run that died before its teardown holds the owner's real values: keep it.
  const saved: Saved = existsSync(FILE)
    ? (JSON.parse(readFileSync(FILE, "utf8")) as Saved)
    : {};
  const db = await connectDb();
  try {
    for (const [key, value] of Object.entries(PINNED_FEATURES)) {
      const previous = await setAppSetting(db, key, value);
      if (!(key in saved)) saved[key] = previous ?? null;
    }
  } finally {
    await db.end();
  }
  writeFileSync(FILE, JSON.stringify(saved));
}

export async function restoreFeatureSwitches(): Promise<void> {
  if (!existsSync(FILE)) return;
  const saved = JSON.parse(readFileSync(FILE, "utf8")) as Saved;
  const db = await connectDb();
  try {
    for (const [key, value] of Object.entries(saved)) {
      await restoreAppSetting(db, key, value ?? undefined);
    }
  } finally {
    await db.end();
  }
  rmSync(FILE);
}
