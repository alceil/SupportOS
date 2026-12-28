import { NestFactory } from '@nestjs/core';
import { loadEnv, Logger } from '@supportos/platform';
import { AppModule } from './app.module.js';
import { backgroundWorkerEnvSchema } from './env.js';

const env = loadEnv(backgroundWorkerEnvSchema);
const app = await NestFactory.create(AppModule.forRoot(env), { bufferLogs: true });
app.useLogger(app.get(Logger));
app.enableShutdownHooks();
// Serves health probes only; work arrives through RabbitMQ.
await app.listen(env.BACKGROUND_WORKER_PORT);
