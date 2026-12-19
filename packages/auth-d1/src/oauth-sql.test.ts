/**
 * The OAuth DDL against a real SQLite database.
 *
 * `oauth-schema.test.ts` checks the drizzle declaration against Better Auth's resolved schema. This
 * checks the DDL — the thing a deployment actually runs — against that declaration, by applying it
 * to a real database and reading back what SQLite created. Two copies of one schema that agree only
 * in a reviewer's head is the drift the conformance runner exists to prevent; this is the other
 * half of it.
 *
 * **The foreign-key check is here because its absence shipped a bug.** The first version of
 * `oauth-sql.ts` omitted all twelve foreign keys while the declaration carried them, and the
 * original test passed, because it compared columns and nullability only. A DDL missing
 * `ON DELETE CASCADE` is not a cosmetic difference: the tokens and consents would have outlived the
 * user or client they belong to. So the comparison now includes `PRAGMA foreign_key_list` against
 * Better Auth's declared references.
 *
 * Asserted: the table set, each table's column set, nullability, and foreign keys. **Not** asserted:
 * UNIQUE constraints and DEFAULT values, which `PRAGMA table_info` does not report — they live in
 * `PRAGMA index_list` and in the declared type respectively. Stated rather than implied.
 */
import { describe, expect, it } from 'bun:test';
import { Database } from 'bun:sqlite';
import { getTableColumns } from 'drizzle-orm';
import { betterAuth } from 'better-auth';
import { jwt } from 'better-auth/plugins';
import { oauthProvider } from '@better-auth/oauth-provider';

import { OAUTH_DDL } from './oauth-sql.js';
import { oauthSchema } from './oauth-schema.js';

type CreatedColumn = { name: string; notnull: number };
type CreatedForeignKey = { table: string; from: string; to: string; on_delete: string };

/** Better Auth field names are camelCase; the DDL and the declaration both use snake_case. */
function snake(name: string): string {
  return name
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1_$2')
    .toLowerCase();
}

const OAUTH_MODELS = Object.keys(oauthSchema);

function createdTables(): Map<string, CreatedColumn[]> {
  const sqlite = new Database(':memory:');
  try {
    sqlite.exec(OAUTH_DDL);
    const tables = sqlite
      .query<{ name: string }, []>(
        "select name from sqlite_master where type = 'table' order by name",
      )
      .all();
    const created = new Map<string, CreatedColumn[]>();
    for (const { name } of tables) {
      created.set(name, sqlite.query<CreatedColumn, []>(`pragma table_info("${name}")`).all());
    }
    return created;
  } finally {
    sqlite.close();
  }
}

function createdForeignKeys(): Map<string, CreatedForeignKey[]> {
  const sqlite = new Database(':memory:');
  try {
    sqlite.exec(OAUTH_DDL);
    const created = new Map<string, CreatedForeignKey[]>();
    for (const model of OAUTH_MODELS) {
      created.set(
        model,
        sqlite
          .query<CreatedForeignKey, []>(`pragma foreign_key_list("${model}")`)
          .all()
          .map((fk) => ({ table: fk.table, from: fk.from, to: fk.to, on_delete: fk.on_delete })),
      );
    }
    return created;
  } finally {
    sqlite.close();
  }
}

/** The foreign keys Better Auth declares, in the same shape, so the two can be compared directly. */
async function declaredForeignKeys(): Promise<Map<string, CreatedForeignKey[]>> {
  const auth = betterAuth({
    secret: 'x'.repeat(32),
    baseURL: 'https://example.com',
    plugins: [jwt(), oauthProvider({ loginPage: '/sign-in', consentPage: '/consent' })],
  });
  const { tables } = await auth.$context;

  const declared = new Map<string, CreatedForeignKey[]>();
  for (const model of OAUTH_MODELS) {
    const table = tables[model as keyof typeof tables];
    if (!table) throw new Error(`${model} is not resolved by the installed plugins`);
    const keys: CreatedForeignKey[] = [];
    for (const [field, definition] of Object.entries(table.fields)) {
      if (!definition.references) continue;
      keys.push({
        table: definition.references.model,
        from: snake(field),
        to: snake(definition.references.field),
        on_delete: (definition.references.onDelete ?? 'no action').toUpperCase(),
      });
    }
    declared.set(model, keys);
  }
  return declared;
}

function sorted(keys: CreatedForeignKey[]): string[] {
  return keys
    .map((fk) => `${fk.from} -> ${fk.table}.${fk.to} ON DELETE ${fk.on_delete}`)
    .sort();
}

describe('oauth ddl', () => {
  it('creates exactly the tables the declaration has', () => {
    const created = [...createdTables().keys()].sort();
    expect(created).toEqual(OAUTH_MODELS.slice().sort());
  });

  it('creates every declared column, with the declared nullability', () => {
    const created = createdTables();
    const problems: string[] = [];

    for (const [model, table] of Object.entries(oauthSchema)) {
      const columns = created.get(model);
      if (!columns) {
        problems.push(`${model}: table was not created`);
        continue;
      }

      const byName = new Map(columns.map((column) => [column.name, column]));
      const declared = Object.values(getTableColumns(table));

      for (const column of declared) {
        const made = byName.get(column.name);
        if (!made) {
          problems.push(`${model}.${column.name}: declared but not created`);
          continue;
        }
        // `PRAGMA table_info` reports a text PRIMARY KEY as notnull=1, but an INTEGER PRIMARY KEY
        // (a rowid alias) as notnull=0 whatever the DDL says. `id` is text here, so it is reported
        // honestly; a future integer key would need this exclusion.
        const want = column.notNull ? 1 : 0;
        if (made.notnull !== want) {
          problems.push(
            `${model}.${column.name}: created notnull=${made.notnull}, declared notNull=${column.notNull}`,
          );
        }
      }

      const declaredNames = new Set(declared.map((column) => column.name));
      for (const column of columns) {
        if (!declaredNames.has(column.name)) {
          problems.push(`${model}.${column.name}: created but not declared`);
        }
      }
    }

    expect(problems).toEqual([]);
  });

  it('carries every foreign key Better Auth declares, with the same ON DELETE action', async () => {
    // This is the check whose absence shipped twelve missing foreign keys. It compares the DDL to
    // Better Auth rather than to the declaration, because the declaration is what was wrong about
    // them in the first place — and drizzle exposes no reference accessor to compare against.
    const created = createdForeignKeys();
    const declared = await declaredForeignKeys();

    for (const model of OAUTH_MODELS) {
      expect(`${model}: ${sorted(created.get(model) ?? []).join(' | ')}`).toBe(
        `${model}: ${sorted(declared.get(model) ?? []).join(' | ')}`,
      );
    }
  });

  it('declares twelve foreign keys in total, so a regression is not a silent zero', async () => {
    const declared = await declaredForeignKeys();
    const total = [...declared.values()].reduce((n, keys) => n + keys.length, 0);
    expect(total).toBe(12);
  });
});
