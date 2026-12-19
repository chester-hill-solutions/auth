import { Database } from "bun:sqlite";
import { drizzle } from "drizzle-orm/bun-sqlite";

/**
 * In-memory SQLite test DB (via `bun:sqlite`) that stands in for Cloudflare D1
 * in unit tests — no Miniflare/Workers runtime required. Schema shape and DDL
 * mirror D1 (see `WORKSPACE_INVITATION_DDL` etc.); D1-specific behavior (e.g.
 * the lack of interactive transactions) is exercised by calling the exported
 * helpers sequentially, same as production code would.
 */
export interface TestDbConfig<T extends Record<string, unknown>> {
  schema: T;
  ddl: string;
}

export function createTestDb<T extends Record<string, unknown>>(
  config: TestDbConfig<T>,
): { db: T; sqlite: Database } {
  const sqlite = new Database(":memory:");
  sqlite.exec("PRAGMA foreign_keys = ON;");
  if (config.ddl) {
    sqlite.exec(config.ddl);
  }
  const db = drizzle(sqlite, { schema: config.schema }) as unknown as T;
  return { db, sqlite };
}

export async function withTestDb<T, S extends Record<string, unknown>>(
  config: TestDbConfig<S>,
  fn: (ctx: { db: S }) => Promise<T>,
): Promise<T> {
  const { db, sqlite } = createTestDb(config);
  try {
    return await fn({ db });
  } finally {
    sqlite.close();
  }
}
