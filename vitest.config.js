import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

export default defineConfig(async () => ({
  plugins: [cloudflareTest({
    wrangler: { configPath: "./wrangler.jsonc" },
    miniflare: {
      bindings: {
        OWNER_EMAIL: "Owner@Example.com",
        RESEND_API_KEY: "test-key",
        TEST_MIGRATIONS: await readD1Migrations("./migrations"),
      },
    },
  })],
  test: { include: ["tests/*.test.js"], setupFiles: ["tests/setup.js"] },
}));
