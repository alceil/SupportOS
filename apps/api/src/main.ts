import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { loadEnv } from '@supportos/platform';
import { AppModule } from './app.module.js';
import { configureApp } from './configure-app.js';
import { apiEnvSchema } from './env.js';

const env = loadEnv(apiEnvSchema);
const app = await NestFactory.create<NestExpressApplication>(AppModule.forRoot(env), {
  bufferLogs: true,
});
configureApp(app, env);
await app.listen(env.API_PORT);
