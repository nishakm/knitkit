import { applyD1Migrations, reset } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { beforeEach } from "vitest";

beforeEach(async () => {
  await reset(); // storage is otherwise shared by the tests in one file
  await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);
});
