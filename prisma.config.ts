import "dotenv/config";
import { migrationTarget } from "./prisma/migration-target";
import { defineConfig } from "prisma/config";

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: {
    path: "prisma/migrations",
  },
  datasource: {
    url: migrationTarget(process.env),
  },
});
