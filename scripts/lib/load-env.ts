// Loads .env.local into process.env for tsx scripts. Import this first in every script.
import { config } from "dotenv";

config({ path: ".env.local", quiet: true });
