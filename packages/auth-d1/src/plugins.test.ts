/**
 * The plugin entry points, and the promise `peerDependenciesMeta` makes.
 *
 * Three `@better-auth/*` packages are declared as OPTIONAL peers. A single `./plugins` entry that
 * re-exported all five plugins made them mandatory in practice — importing `./plugins` for
 * `magicLink` resolved all three, so a deployment that does not run the OAuth provider could not
 * build at all. These assertions are about that contract, which is why the first one is a list
 * equality rather than a "contains": an extra export here is the bug.
 */
import { describe, expect, it } from 'bun:test';

describe('the ./plugins entry point', () => {
  it('exposes only what every deployment can resolve, so the optional peers stay optional', async () => {
    const root = await import('./plugins');
    expect(Object.keys(root).sort()).toEqual(['jwt', 'magicLink']);
  });
});

describe('the optional OAuth plugins', () => {
  it('are reachable behind their own subpaths', async () => {
    const mcp = await import('./plugins/mcp');
    const oauthProvider = await import('./plugins/oauth-provider');
    const cimd = await import('./plugins/cimd');

    expect(typeof mcp.mcp).toBe('function');
    expect(typeof oauthProvider.oauthProvider).toBe('function');
    expect(typeof cimd.cimd).toBe('function');
  });

  it('are re-exported rather than wrapped — the same function the package exports', async () => {
    // The adapter owns the schema these plugins need, not their configuration. A wrapper here would
    // mean the deployment configures something that is not the plugin it thinks it is.
    const [mcp, oauthProvider, cimd] = await Promise.all([
      import('./plugins/mcp'),
      import('./plugins/oauth-provider'),
      import('./plugins/cimd'),
    ]);

    expect(mcp.mcp).toBe((await import('@better-auth/mcp')).mcp);
    expect(oauthProvider.oauthProvider).toBe(
      (await import('@better-auth/oauth-provider')).oauthProvider
    );
    expect(cimd.cimd).toBe((await import('@better-auth/cimd')).cimd);
  });
});
