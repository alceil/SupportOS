// Runs before each integration suite: points it at the disposable test database.
for (const key of ['DATABASE_URL', 'DATABASE_ADMIN_URL']) {
  const url = new URL(process.env[key]);
  if (!url.pathname.endsWith('_test')) url.pathname += '_test';
  process.env[key] = url.href;
}
