import {
  Controller,
  type DynamicModule,
  Get,
  HttpStatus,
  type InjectionToken,
  Module,
  Res,
} from '@nestjs/common';
import type { ReadinessReport } from '@supportos/shared-types';
import { Public } from '../http/public.decorator.js';
import { type HealthIndicator, HealthService } from './health.service.js';

@Public()
@Controller('health')
export class HealthController {
  constructor(private readonly health: HealthService) {}

  /** Liveness: is the process running? Must not check dependencies, or a database
   *  outage would make the orchestrator restart every healthy process. */
  @Get('live')
  live() {
    return { status: 'ok' };
  }

  /** Readiness: should this instance receive traffic right now? */
  @Get('ready')
  async ready(
    @Res({ passthrough: true }) res: { status(code: number): unknown },
  ): Promise<ReadinessReport> {
    const report = await this.health.readiness();
    res.status(report.status === 'ready' ? HttpStatus.OK : HttpStatus.SERVICE_UNAVAILABLE);
    return report;
  }
}

@Module({})
export class HealthModule {
  /** `indicators` are providers from global modules that implement HealthIndicator. */
  static forRoot(service: string, indicators: InjectionToken[]): DynamicModule {
    return {
      module: HealthModule,
      controllers: [HealthController],
      providers: [
        {
          provide: HealthService,
          inject: indicators,
          useFactory: (...resolved: HealthIndicator[]) => new HealthService(service, resolved),
        },
      ],
    };
  }
}
