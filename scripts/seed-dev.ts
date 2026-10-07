import "./lib/load-env";

import { assertDevEnvironment } from "./lib/guard";

// Seeds the dev database with test users and fixtures. Later phases fill this in.

assertDevEnvironment();

console.log("Nothing to seed yet.");
