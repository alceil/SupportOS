# 0002: Native ES modules and pinned versions

**Status:** accepted (December 2026)

**Context.** NestJS 12 ships only as ES modules, and several newest major versions do not work together yet.

**Decision.** All backend code is native ESM (`NodeNext`), so relative imports end in `.js`. These packages are held below their latest version:

| Package    | Pinned | Latest  | Reason                                                                         |
| ---------- | ------ | ------- | ------------------------------------------------------------------------------ |
| TypeScript | 6.0.3  | 7.1.2   | `typescript-eslint` and `eslint-config-next` require `<6.1.0`                  |
| Prisma CLI | 7.10.1 | 8.0.1   | `@prisma/client` is at 7.10.1; the CLI and client should match                 |
| ESLint     | 9.39.5 | 10.17.0 | Conservative choice: ESLint 10 was not tested with the plugins Next.js bundles |

**Consequences.** Jest needs `--experimental-vm-modules`, and SWC compiles tests because Nest needs decorator metadata. SWC does not check types, so `pnpm typecheck` is a separate required step. ESLint 9 is marked deprecated on npm, so moving to 10 should be tried soon.
