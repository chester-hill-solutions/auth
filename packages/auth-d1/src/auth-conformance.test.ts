/**
 * #98. The D1 dialect against the agreement both dialects must meet.
 *
 * The runner lives in `@chester-hill-solutions/auth/testing` because `auth-d1` and
 * `auth-postgres` are siblings and neither can check the other. `auth-postgres` runs the same
 * runner against its own schema and its own database, so a disagreement fails twice rather than in
 * whichever dialect a reviewer happened to read.
 */
import { describe, expect, it } from 'bun:test'
import { getTableColumns, sql } from 'drizzle-orm'

import { PRODUCT_ROLES } from '@chester-hill-solutions/auth'
import {
  runAuthDialectConformance,
  type AuthDialectSession,
  type AuthDialectUnderTest,
  type DeclaredColumn,
} from '@chester-hill-solutions/auth/testing'

import { seedProductRoleCapabilityMatrix } from './product-role-seeds.js'
import {
  workspaceFeaturePermissions,
  workspaceFeatures,
  workspaceMembers,
  workspaceRoles,
  workspaces,
} from './schema.js'
import { createTestDb } from './testing/db.js'
import { DDL, SYSTEM_ROLES_SEED_DDL } from './testing/sql.js'

/**
 * The `workspace` columns as this package's own schema declares them.
 *
 * Read from the drizzle table rather than written out, so the declaration under test is the one
 * that ships. A hand-written list would be a third copy, which is how the two dialects drifted in
 * the first place.
 */
/** The tables the conformance run touches, handed to drizzle so queries resolve. */
const testSchema = {
  workspaces,
  workspaceMembers,
  workspaceRoles,
  workspaceFeatures,
  workspaceFeaturePermissions,
}

function declaredWorkspaceColumns(): DeclaredColumn[] {
  return Object.values(getTableColumns(workspaces)).map((column) => ({
    name: column.name,
    notNull: column.notNull,
    // The field is `isUnique`, not `unique`. Reading `column.unique` yields undefined for every
    // column, coerced to false, which is the passing value — so an assertion built on it could
    // never fail. Measured in drizzle-orm 0.45.2: a `.unique()` column reports `isUnique: true`,
    // and `uniqueName` is set on both, so it cannot be used to tell them apart.
    unique: column.isUnique === true,
  }))
}

function dialectUnderTest(): AuthDialectUnderTest {
  return {
    name: 'auth-d1',
    workspaceColumns: declaredWorkspaceColumns,
    defaultProductRoles: () => PRODUCT_ROLES,
    // One database for the whole run. Opening one per statement was enough to push an unrelated
    // package's first test past its timeout during a whole-suite run.
    async open(): Promise<AuthDialectSession> {
      const { db, sqlite } = createTestDb({
        // DDL first: `SYSTEM_ROLES_SEED_DDL` inserts into the tables the DDL creates, so the
        // other order fails with "no such table".
        ddl: `${DDL}\n${SYSTEM_ROLES_SEED_DDL}`,
        schema: testSchema,
      })
      return {
        async exec(statement: string) {
          try {
            await db.run(sql.raw(statement))
            return { ok: true }
          } catch (error) {
            return { ok: false, error: error instanceof Error ? error.message : String(error) }
          }
        },
        async seedAndReadRanks(roles) {
          await seedProductRoleCapabilityMatrix(db, [], roles)
          const rows = await db.select().from(workspaceRoles)
          return new Map(rows.map((row) => [row.id, row.rank]))
        },
        async reset() {
          await db.run(sql.raw('DELETE FROM workspace'))
          await db.run(sql.raw('DELETE FROM workspace_role'))
          await db.run(sql.raw('DELETE FROM workspace_feature'))
          await db.run(sql.raw('DELETE FROM workspace_feature_permission'))
        },
        async close() {
          sqlite.close()
        },
      }
    },
  }
}

describe('auth-d1 conformance', () => {
  it('meets the agreement both dialects must meet', async () => {
    await runAuthDialectConformance(dialectUnderTest())
  })

  it('declares slug as neither unique nor required', () => {
    // Stated separately from the runner so a failure names the column rather than the flow.
    const slug = declaredWorkspaceColumns().find((column) => column.name === 'slug')
    expect(`unique=${slug?.unique} notNull=${slug?.notNull}`).toBe('unique=false notNull=false')
  })

  it('runs the shared runner rather than a local copy of it', async () => {
    const shared = await import('@chester-hill-solutions/auth/testing')
    expect(shared.runAuthDialectConformance).toBe(runAuthDialectConformance)
  })
})