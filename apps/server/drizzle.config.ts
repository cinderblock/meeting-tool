import { defineConfig } from "drizzle-kit";

// Generates SQL only. HostDb imports each file into its migration list, so the
// single-file binary carries them and drizzle-kit never touches a database.
export default defineConfig({
  dialect: "sqlite",
  schema: "./src/db/schema.ts",
  out: "./drizzle",
});
