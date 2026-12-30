// Runs before each integration suite: points it at the disposable test database,
// broker vhost and storage bucket, so tests never touch development data or a running worker's queues.
for (const key of ['DATABASE_URL', 'DATABASE_ADMIN_URL']) {
  const url = new URL(process.env[key]);
  if (!url.pathname.endsWith('_test')) url.pathname += '_test';
  process.env[key] = url.href;
}

const broker = new URL(process.env.RABBITMQ_URL);
broker.pathname = '/supportos_test';
process.env.RABBITMQ_URL = broker.href;

process.env.S3_BUCKET += '-test';
