/**
 * Infrastructure layer — database connection, external services.
 */
import postgres from "postgres";

let _sql: postgres.Sql | null = null;

export function getSql(): postgres.Sql {
  if (!_sql) {
    const url = process.env.DATABASE_URL;
    if (!url) throw new Error("DATABASE_URL not set");
    _sql = postgres(url, { max: 10, idle_timeout: 20 });
  }
  return _sql;
}

export async function closeSql(): Promise<void> {
  if (_sql) {
    await _sql.end({ timeout: 5 });
    _sql = null;
  }
}