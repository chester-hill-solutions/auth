# CHS Auth

- [App origin 0.2.0](packages/app-origin/src) — public and trusted origins. [Tests](packages/app-origin/tests).
- [Auth 0.16.0](packages/auth/src) — sessions, permissions, cookies and shared authentication helpers.
- [Auth D1 0.11.1](packages/auth-d1/src) — database integration, workspace membership and invitations.

The original Aboiteau archives came from a working tree based on CHS revision
`84255c49d2a1465b4cc8161628035a5e75f0230a`. That commit alone does not reproduce them.
App-origin source and tests come from the shipped archive. Auth includes the matching
working-tree sources. Auth D1 uses the matching source tree from `1529a1e310a6b0c93b9e8ea3cadf94007dbcda62`.
Use the comparison below to verify the exact shipped implementation.

## Build and compare

Use Bun 1.4.4, Node.js 26 and a POSIX shell with Bash, curl, shasum, tar and diff. From a clean checkout:

```sh
bun install --frozen-lockfile --ignore-scripts
bun run verify
bun run typecheck
bun run test
```

[verify.sh](verify.sh) builds the packages, downloads their public archives from
[Aboiteau at 75d2f81](https://github.com/chester-hill-solutions/cf-opencode/tree/75d2f81e8458db0871c42ee4554e26510b5d8294/tools/vendor),
checks SHA-256 before extraction and compares every file under `dist/`.
This verifies JavaScript and declarations, not archive metadata or test provenance.
No CHS account or provider credentials are needed.

## Maintaining the mirror

Chester Hill Solutions maintains the packages in its upstream monorepo. This MIT-licensed
snapshot contains editable source and tests. The workspace manifests and lockfile are
for independent builds; `private: true` prevents accidental publication to a package registry.
For a new snapshot, import only the matching package sources and fixtures, update the
archive pins, run the checks above and tag a new revision. Report differences or propose
changes here so maintainers can apply them upstream and refresh the mirror.
