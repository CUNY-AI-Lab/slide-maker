import { env } from "cloudflare:workers";
import { applyD1Migrations } from "cloudflare:test";

// Every migration, applied the way `wrangler d1 migrations apply` does, before each test file.
await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);
