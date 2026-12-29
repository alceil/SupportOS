# 0005: Row-level security with a restricted role

**Status:** accepted

**Context.** Leaking one customer's data to another is the worst failure this product can have, and one missing `WHERE` clause can cause it.

**Decision.** Running apps connect as `supportos_app`, which owns nothing and cannot bypass row-level security. Policies compare rows with a transaction-local setting that `PrismaService.asTenant` or `asUser` sets. Migrations use a separate owner account. Access is granted table by table.

**Alternatives.** A Prisma extension that adds filters is easier to set up but misses raw SQL. Connecting as the owner and switching role inside each transaction needs only one credential, but forgetting to switch would expose everything; here, forgetting returns nothing.

**Consequences.** Every tenant query runs in a transaction with one extra statement. Migrations need `DATABASE_ADMIN_URL`, and policies are written by hand because Prisma cannot express them.
