import "./lib/load-env";

import { assertDevEnvironment } from "./lib/guard";
import { runSupabase } from "./lib/supabase-cli";

// Applies pending migrations in supabase/migrations to the dev database.
// Extra arguments are passed through, e.g. `npm run db:push -- --dry-run`.

assertDevEnvironment();

const dbUrl = process.env.SUPABASE_DB_URL ?? "";
const result = runSupabase([
  "db",
  "push",
  "--db-url",
  dbUrl,
  "--yes",
  ...process.argv.slice(2),
]);

process.exit(result.status ?? 1);
