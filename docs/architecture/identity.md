# Identity and tenancy

How SupportOS decides who is asking, which organization they act for, and what they may do. The code is in `apps/api/src`.

## The path of a request

```mermaid
sequenceDiagram
  participant B as Browser
  participant N as Dashboard (proxy.ts)
  participant A as API guards
  participant D as PostgreSQL
  B->>N: GET /api/organizations/:id/members + cookies
  opt access token expired
    N->>A: POST /api/auth/refresh
    A-->>N: new token pair
  end
  N->>A: forward the request
  A->>A: OriginGuard, RateLimitGuard
  A->>D: AuthGuard: is this session still active?
  A->>D: OrganizationAccessGuard: is this person a member?
  A->>A: does the role include member:read?
  A->>D: query inside asTenant(organizationId)
  D-->>B: only that tenant's rows
```

The guards are global, so a new route is protected unless it opts out with `@Public()`. Customers in the chat widget have their own guard and token ([how](chat.md#who-is-a-customer)). A route with an `:organizationId` but no `@RequirePermission` fails with an error instead of running unprotected.

## Concepts

### Access and refresh tokens

A signed JWT (the access token) identifies the person for 10 minutes. A random refresh token, stored only as a hash, obtains the next one. A leaked access token therefore expires quickly, and the long-lived token is sent far less visibly than a password.

**Trade-off.** JWTs are often chosen to avoid a database lookup. We look up the session on every request anyway, so signing out and role changes apply immediately. The signature still lets us reject forged tokens without touching the database. If the lookup becomes a bottleneck, cache it briefly in Redis.

**Alternative.** One opaque session cookie would be simpler and nearly equivalent for the dashboard. The brief asks for JWTs, and the short-lived tokens that open sockets use the same signing service.

### Refresh token rotation

Each refresh token works once. If a thief copies one, both the thief and the owner eventually present it, and the second use ends the session. Two browser tabs can also refresh at the same instant, so reuse within 10 seconds is allowed. That leaves a thief the same 10 seconds; without it, people would be signed out at random.

### Password hashing

Argon2id is deliberately slow and needs 19 MB per attempt, which makes mass guessing on graphics cards expensive. Emailed tokens use plain SHA-256 instead: they are 256 random bits, so guessing is hopeless at any speed.

### Not revealing who has an account

Registration and password reset answer identically whether or not the address exists, and login does the same hashing work for unknown addresses. The mailbox owner learns the truth by email.

### Confirming an email needs the password

If the link alone were enough, someone could register your address with _their_ password and wait for you to click it. They would then hold a verified account in your name.

### Cross-site request forgery

Browsers attach cookies to requests that other sites trigger. `SameSite=Lax` stops most of these, and `OriginGuard` rejects any change whose `Origin` header is not the dashboard's.

### Tenant isolation in two layers

1. **Application.** `OrganizationAccessGuard` turns the ID in the URL into a verified `OrganizationContext`, and services accept that object, not a bare ID. Outsiders get 404, so they cannot learn which organizations exist.
2. **Database.** The API connects as `supportos_app`, which row-level security always applies to. `asTenant(id, …)` sets the organization for one transaction, and policies hide everything else. A query that forgets its filter returns too little, never another customer's data.

**Alternatives.** A database per tenant isolates more strongly but makes migrations and connection pooling hard at scale. Relying only on `WHERE organization_id = …` works until someone forgets it once.

**Limits.** `users` and `sessions` are global, because one person can belong to several organizations, so they rely on the application layer alone. `asTenant` scopes data but does not check membership; that is the guard's job.

## Roles

| Permission            | Owner | Admin | Manager | Agent | Viewer |
| --------------------- | ----- | ----- | ------- | ----- | ------ |
| `organization:read`   | Yes   | Yes   | Yes     | Yes   | Yes    |
| `organization:update` | Yes   | Yes   |         |       |        |
| `member:read`         | Yes   | Yes   | Yes     | Yes   | Yes    |
| `member:manage`       | Yes   | Yes   |         |       |        |
| `audit:read`          | Yes   | Yes   |         |       |        |
| `team:manage`         | Yes   | Yes   | Yes     |       |        |
| `customer:read`       | Yes   | Yes   | Yes     | Yes   | Yes    |
| `customer:write`      | Yes   | Yes   | Yes     | Yes   |        |
| `conversation:read`   | Yes   | Yes   | Yes     | Yes   | Yes    |
| `conversation:write`  | Yes   | Yes   | Yes     | Yes   |        |
| `ticket:read`         | Yes   | Yes   | Yes     | Yes   | Yes    |
| `ticket:write`        | Yes   | Yes   | Yes     | Yes   |        |

Owners manage everyone. Admins manage only roles below their own. An organization always keeps at least one owner. `AI_AGENT` cannot be given to a person; Phase 9 will use it for workflows.

## Adding a tenant-owned table

1. Give it an `organizationId`.
2. In the migration, `GRANT` the operations `supportos_app` needs, enable row-level security, and add a policy. Without the grant, queries fail; a test fails if row-level security is missing.
3. Include `organization_id` in foreign keys to other tenant tables. PostgreSQL checks foreign keys without applying row-level security, so a key on the ID alone would accept another tenant's row.
4. Query it inside `asTenant`.
