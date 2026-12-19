/**
 * The OAuth tables against Better Auth's own resolved schema.
 *
 * The expected shape is derived here, at test time, from the plugins actually installed — so the
 * assertion is about the schema that will run rather than a transcription of it. A drizzle table
 * and the plugin that queries it have no type-level connection, which is why this exists: a missing
 * or mistyped column otherwise fails during an authorization or a token refresh, in production.
 *
 * The runner is shared with `auth-postgres` rather than local, so a disagreement between the
 * dialects fails twice instead of in whichever one a reviewer happened to read.
 */
import { describe, expect, it } from 'bun:test';
import { getTableColumns } from 'drizzle-orm';
import { betterAuth } from 'better-auth';
import { jwt } from 'better-auth/plugins';
import { oauthProvider } from '@better-auth/oauth-provider';

import {
  oauthPluginModels,
  runOAuthSchemaConformance,
  type DeclaredOAuthColumn,
  type ExpectedOAuthModel,
} from '@chester-hill-solutions/auth/testing';

import { oauthSchema } from './oauth-schema.js';

const OAUTH_MODELS = Object.keys(oauthSchema);

/** The models Better Auth resolves from the plugins this package tells consumers to install. */
async function resolvedTables(probe = false) {
  const auth = betterAuth({
    secret: 'x'.repeat(32),
    baseURL: 'https://example.com',
    plugins: [
      jwt(),
      oauthProvider({ loginPage: '/sign-in', consentPage: '/consent' }),
      ...(probe ? [{ id: 'conformance-probe', schema: { oauthConformanceProbe: { fields: {} } } }] : []),
    ],
  });
  const { tables } = await auth.$context;
  return tables;
}

/**
 * The models Better Auth resolves with no plugin at all: the base every install has.
 *
 * This is the baseline the plugin models are measured against, so it comes from Better Auth
 * rather than from a list written here, which would rot the moment Better Auth adds a model.
 */
async function baseTables() {
  const auth = betterAuth({
    secret: 'x'.repeat(32),
    baseURL: 'https://example.com',
  });
  const { tables } = await auth.$context;
  return tables;
}

/**
 * The models the plugins contribute, which is the set this package has to declare.
 *
 * Derived from what the plugins resolve rather than from `oauthSchema`: a set filtered through
 * the local declaration cannot report a model the declaration is missing, because the model
 * never reaches the comparison.
 */
async function pluginModels() {
  const [resolved, base] = [await resolvedTables(), await baseTables()];
  return oauthPluginModels(Object.keys(resolved), Object.keys(base));
}

function expectedFromTables(
  tables: Awaited<ReturnType<typeof resolvedTables>>,
  models: readonly string[],
) {
  const expected: Record<string, ExpectedOAuthModel> = {};
  for (const model of models) {
    const table = tables[model];
    if (!table) throw new Error(`Better Auth resolved no table for ${model}`);
    const fields: ExpectedOAuthModel['fields'] = {};
    for (const [field, definition] of Object.entries(table.fields)) {
      fields[field] = {
        type: definition.type,
        required: definition.required === true,
        unique: definition.unique === true,
      };
    }
    expected[model] = { fields };
  }
  return expected;
}

function declaredFromSchema() {
  const declared: Record<string, Record<string, DeclaredOAuthColumn>> = {};
  for (const [model, table] of Object.entries(oauthSchema)) {
    const columns: Record<string, DeclaredOAuthColumn> = {};
    for (const [property, column] of Object.entries(getTableColumns(table))) {
      columns[property] = {
        property,
        dataType: column.dataType,
        notNull: column.notNull,
        // `isUnique`, not `unique`. Reading `column.unique` yields undefined for every column and
        // coerces to false, which is the passing value — an assertion built on it could never fail.
        unique: column.isUnique === true,
      };
    }
    declared[model] = columns;
  }
  return declared;
}

describe('oauth schema', () => {
  it('matches the schema Better Auth resolves from the installed plugins', async () => {
    const tables = await resolvedTables();
    runOAuthSchemaConformance({
      name: 'auth-d1',
      expected: expectedFromTables(tables, await pluginModels()),
      declared: declaredFromSchema(),
    });
  });

  it('declares every model the plugins resolve, so a new one cannot go unnoticed', async () => {
    // The plugin models, measured from Better Auth, against the models this package declares.
    // Comparing the two sets is what catches a model the plugins gained: the local declaration
    // is one side of the comparison, not the filter applied to both sides.
    expect(await pluginModels()).toEqual([...OAUTH_MODELS].sort());
  });

  it('is eight models, not the five the MCP plugin documents', async () => {
    // The docs for @better-auth/mcp list oauthClient, oauthAccessToken, oauthRefreshToken,
    // oauthConsent and oauthClientAssertion. The package declares two more (oauthResource,
    // oauthClientResource) and jwt() adds jwks. Pinned here so a docs-driven edit fails.
    expect(OAUTH_MODELS).toHaveLength(8);
    expect(OAUTH_MODELS).toContain('jwks');
    expect(OAUTH_MODELS).toContain('oauthResource');
    expect(OAUTH_MODELS).toContain('oauthClientResource');
  });

  it('fails when the plugins resolve a model this package does not declare', async () => {
    // The negative control for the set comparison above. A model the plugins resolve and this
    // package does not declare must be reported by name, so a green run above is evidence.
    const tables = await resolvedTables(true);
    const models = oauthPluginModels(Object.keys(tables), Object.keys(await baseTables()));
    expect(models).toContain('oauthConformanceProbe');
    const expected = expectedFromTables(tables, models);

    expect(() =>
      runOAuthSchemaConformance({ name: 'auth-d1', expected, declared: declaredFromSchema() }),
    ).toThrow(/model oauthConformanceProbe is resolved by the plugins but is not declared/);
  });

  it('fails when the declaration contains a model the plugins do not resolve', async () => {
    const tables = await resolvedTables();
    const expected = expectedFromTables(tables, await pluginModels());
    expect(() => runOAuthSchemaConformance({
      name: 'auth-d1',
      expected,
      declared: { ...declaredFromSchema(), obsoleteOAuthModel: {} },
    })).toThrow(/model obsoleteOAuthModel is declared but the plugins do not resolve it/);
  });

  it('fails when a declaration is wrong, rather than passing by construction', async () => {
    // The runner's own check: a deliberately broken declaration must be rejected, so a green
    // result above is evidence rather than decoration.
    const tables = await resolvedTables();
    const expected = expectedFromTables(tables, await pluginModels());
    const declared = declaredFromSchema();
    const client = declared.oauthClient;
    if (!client) throw new Error('oauthClient is not declared');
    const mutated = { ...declared, oauthClient: { ...client, clientId: { ...client.clientId, notNull: false } } };

    expect(() => runOAuthSchemaConformance({ name: 'auth-d1', expected, declared: mutated })).toThrow(
      /oauthClient\.clientId is declared notNull=false but Better Auth says required=true/,
    );
  });

  it('runs the shared runner rather than a local copy of it', async () => {
    const shared = await import('@chester-hill-solutions/auth/testing');
    expect(shared.runOAuthSchemaConformance).toBe(runOAuthSchemaConformance);
  });
});
