import type { INestApplication } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { Logger } from '@supportos/platform';
import helmet from 'helmet';
import type { ApiEnv } from './env.js';

/** HTTP setup shared by main.ts and the integration tests, so both run the same app. */
export function configureApp(app: INestApplication, env: ApiEnv): void {
  app.useLogger(app.get(Logger));
  app.use(helmet());
  app.enableCors({
    origin: env.CORS_ORIGINS,
    credentials: true,
    exposedHeaders: ['x-request-id'],
  });
  // Business routes live under /api; probes stay at a fixed, unversioned path.
  app.setGlobalPrefix('api', { exclude: ['health/live', 'health/ready'] });
  app.enableShutdownHooks();

  if (env.NODE_ENV !== 'production') {
    const config = new DocumentBuilder().setTitle('SupportOS API').setVersion('0.1').build();
    SwaggerModule.setup('docs', app, () => SwaggerModule.createDocument(app, config));
  }
}
