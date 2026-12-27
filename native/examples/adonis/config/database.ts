import { defineConfig } from "@adonisjs/lucid";

export default defineConfig({
  connection: "postgres",
  connections: {
    postgres: { client: "pg", connection: process.env.DATABASE_URL },
  },
});
