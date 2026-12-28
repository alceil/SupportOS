import { type DynamicModule, Module } from '@nestjs/common';
import { LoggerModule } from 'nestjs-pino';
import type { BaseEnv } from '../env/env.js';
import { resolveRequestId } from './request-id.js';

export { Logger } from 'nestjs-pino';

@Module({})
export class LoggingModule {
  static forRoot(service: string, env: BaseEnv): DynamicModule {
    return {
      module: LoggingModule,
      imports: [
        LoggerModule.forRoot({
          pinoHttp: {
            level: env.LOG_LEVEL,
            base: { service },
            genReqId: (req, res) => {
              const id = resolveRequestId(req.headers['x-request-id']);
              res.setHeader('x-request-id', id);
              return id;
            },
            // Bodies are never logged. Headers that carry credentials are removed.
            redact: {
              paths: [
                'req.headers.authorization',
                'req.headers.cookie',
                'res.headers["set-cookie"]',
              ],
              remove: true,
            },
            // Probes fire every few seconds and would drown out real traffic.
            autoLogging: { ignore: (req) => req.url?.startsWith('/health') ?? false },
            ...(env.NODE_ENV === 'development' && {
              transport: { target: 'pino-pretty', options: { singleLine: true } },
            }),
          },
        }),
      ],
    };
  }
}
