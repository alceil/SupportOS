import type { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { Logger } from '@supportos/platform';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import type { ApiEnv } from './env.js';
import { SocketAdapter } from './realtime/socket.adapter.js';

/** HTTP setup shared by main.ts and the integration tests, so both run the same app. */
export function configureApp(app: NestExpressApplication, env: ApiEnv): void {
  app.useLogger(app.get(Logger));
  // Makes req.ip the real client behind trusted proxies; rate limits depend on it.
  app.set('trust proxy', env.TRUST_PROXY);
  app.use(helmet());
  app.use(cookieParser());
  app.useWebSocketAdapter(new SocketAdapter(app, env));
  // No credentials: the dashboard calls the API through its own origin, and the widget
  // sends explicit tokens. No other site should ever act with a user's cookies.
  app.enableCors({
    origin: env.CORS_ORIGINS,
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
