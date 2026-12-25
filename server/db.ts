import pg from 'pg';
const { Pool } = pg;
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from "@shared/schema";

if (!process.env.DATABASE_URL) {
  throw new Error(
    "DATABASE_URL must be set in your .env file",
  );
}

export const pool = new Pool({ 
  connectionString: process.env.DATABASE_URL,
});
// Neon closes idle connections. Without a listener that error would stop the whole server; the pool just opens a new one.
pool.on("error", (err) => console.error("Database connection closed:", err.message));

export const db = drizzle(pool, { schema });