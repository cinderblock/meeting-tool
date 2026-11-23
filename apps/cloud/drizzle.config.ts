import { defineConfig } from "drizzle-kit";

// Generates SQL migrations only. Wrangler applies them (`bun run db:migrate`), so
// drizzle-kit never needs database credentials.
export default defineConfig({
  dialect: "sqlite",
  schema: "./src/db/schema.ts",
  out: "./migrations",
});
