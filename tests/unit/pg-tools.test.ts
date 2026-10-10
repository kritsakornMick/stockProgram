import { describe, expect, it } from "vitest";

import {
  backupFileName,
  buildDumpArgs,
  buildRestoreArgs,
  checkRestoreTarget,
  describeTarget,
  findPgTool,
  isToolCompatible,
  parseToolMajorVersion,
  serverMajorVersion,
} from "../../scripts/lib/pg-tools";

const REF = "abcdefghijklmnopqrst";
const env = {
  SUPABASE_DEV_PROJECT_REF: REF,
  SUPABASE_DB_URL: `postgresql://postgres.${REF}:pw@aws-0-ap-southeast-1.pooler.supabase.com:5432/postgres`,
};

describe("backupFileName", () => {
  it("is sortable and timestamped in UTC", () => {
    expect(backupFileName(new Date("2026-10-10T14:15:30.123Z"))).toBe(
      "fulfillment-20261010-141530.dump",
    );
  });
});

describe("versions", () => {
  it("reads the major version of a tool", () => {
    expect(parseToolMajorVersion("pg_dump (PostgreSQL) 17.2\n")).toBe(17);
    expect(parseToolMajorVersion("something else")).toBeNull();
  });

  it("reads the major version of the server", () => {
    expect(serverMajorVersion("170004")).toBe(17);
    expect(serverMajorVersion(150012)).toBe(15);
  });

  it("accepts a tool that is as new as the server or newer", () => {
    expect(isToolCompatible(17, 17)).toBe(true);
    expect(isToolCompatible(18, 17)).toBe(true);
    expect(isToolCompatible(16, 17)).toBe(false);
  });
});

describe("findPgTool", () => {
  it("returns null when the tool is nowhere", () => {
    expect(
      findPgTool("pg_dump", { PATH: "/nonexistent-folder" }, "linux"),
    ).toBe(null);
  });
});

describe("dump and restore arguments", () => {
  it("dumps only public and auth, without owners or grants", () => {
    const args = buildDumpArgs("postgres://u:p@h/db", "backups/x.dump");
    expect(args).toContain("--schema=public");
    expect(args).toContain("--schema=auth");
    expect(args).toContain("--no-owner");
    expect(args).toContain("--no-acl");
    expect(args).toContain("--format=custom");
    expect(args).toContain("--file=backups/x.dump");
  });

  it("restores in one transaction", () => {
    const args = buildRestoreArgs("postgres://u:p@h/db", "x.dump");
    expect(args).toContain("--single-transaction");
    expect(args.at(-1)).toBe("x.dump");
  });
});

describe("checkRestoreTarget", () => {
  it("accepts a local database", () => {
    expect(
      checkRestoreTarget(
        "postgresql://postgres:pw@localhost:5432/restore",
        env,
      ),
    ).toEqual({ ok: true });
    expect(
      checkRestoreTarget("postgres://app:pw@10.0.0.5:5432/fulfillment", env),
    ).toEqual({ ok: true });
  });

  it("refuses the dev project, however the URL is written", () => {
    expect(checkRestoreTarget(env.SUPABASE_DB_URL, env).ok).toBe(false);
    const direct = `postgresql://postgres:pw@db.${REF}.supabase.co:5432/postgres`;
    expect(checkRestoreTarget(direct, env).ok).toBe(false);
    const sameRefOtherHost = `postgresql://postgres.${REF}:pw@somewhere.example:5432/postgres`;
    expect(checkRestoreTarget(sameRefOtherHost, env).ok).toBe(false);
  });

  it("refuses any hosted Supabase database", () => {
    const other =
      "postgresql://postgres:pw@db.zzzzzzzzzzzzzzzzzzzz.supabase.co:5432/postgres";
    const result = checkRestoreTarget(other, env);
    expect(result.ok).toBe(false);
  });

  it("refuses things that are not postgres URLs", () => {
    expect(checkRestoreTarget("not a url", env).ok).toBe(false);
    expect(checkRestoreTarget("https://example.com/db", env).ok).toBe(false);
  });
});

describe("describeTarget", () => {
  it("never shows the user or the password", () => {
    const text = describeTarget(
      "postgres://admin:secretpw@db.example:6543/app",
    );
    expect(text).toBe("db.example:6543/app");
    expect(text).not.toContain("secretpw");
    expect(text).not.toContain("admin");
  });
});
