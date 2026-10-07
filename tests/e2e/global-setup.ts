import { assertDevEnvironment } from "../../scripts/lib/guard";

// E2E runs against the dev database; refuse to start against anything else.
export default function globalSetup() {
  assertDevEnvironment();
}
