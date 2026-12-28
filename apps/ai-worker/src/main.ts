import { NestFactory } from '@nestjs/core';
import { loadEnv, Logger } from '@supportos/platform';
import { AppModule } from './app.module.js';
import { aiWorkerEnvSchema } from './env.js';

const env = loadEnv(aiWorkerEnvSchema);
const app = await NestFactory.create(AppModule.forRoot(env), { bufferLogs: true });
app.useLogger(app.get(Logger));
app.enableShutdownHooks();
// Serves health probes only; work arrives through RabbitMQ.
await app.listen(env.AI_WORKER_PORT);
