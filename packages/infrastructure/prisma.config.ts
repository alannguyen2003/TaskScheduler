// Prisma CLI configuration (Prisma 7). A standalone entry point, so it may read process.env (FR-015).
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { defineConfig } from "prisma/config";

// Local development: pick up the repository's .env when present (containers inject env directly).
const rootEnvFile = fileURLToPath(new URL("../../.env", import.meta.url));
if (existsSync(rootEnvFile)) process.loadEnvFile(rootEnvFile);

const databaseUrl = process.env.DATABASE_URL;

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: { path: "prisma/migrations" },
  // Optional so `prisma generate` works without a database (install, CI); migrate commands need it.
  ...(databaseUrl ? { datasource: { url: databaseUrl } } : {}),
});
