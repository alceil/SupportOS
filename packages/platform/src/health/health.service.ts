import { Logger } from '@nestjs/common';
import type { DependencyHealth, ReadinessReport } from '@supportos/shared-types';
import { describeError } from '../logging/describe-error.js';

export interface HealthIndicator {
  readonly name: string;
  /** Resolves when the dependency is usable, rejects otherwise. */
  check(): Promise<void>;
}

export class HealthService {
  private readonly logger = new Logger(HealthService.name);

  constructor(
    private readonly service: string,
    private readonly indicators: readonly HealthIndicator[],
    private readonly timeoutMs = 2_000,
  ) {}

  async readiness(): Promise<ReadinessReport> {
    const dependencies = await Promise.all(this.indicators.map((i) => this.probe(i)));
    const ready = dependencies.every((d) => d.status === 'up');
    return { service: this.service, status: ready ? 'ready' : 'not_ready', dependencies };
  }

  private async probe(indicator: HealthIndicator): Promise<DependencyHealth> {
    const startedAt = performance.now();
    let status: DependencyHealth['status'] = 'up';
    try {
      await this.withTimeout(indicator.check());
    } catch (error) {
      status = 'down';
      // The endpoint is unauthenticated, so the reason goes to logs only.
      this.logger.warn(`Dependency ${indicator.name} is down: ${describeError(error)}`);
    }
    return { name: indicator.name, status, latencyMs: Math.round(performance.now() - startedAt) };
  }

  private async withTimeout(work: Promise<void>): Promise<void> {
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(
        () => reject(new Error(`timed out after ${this.timeoutMs}ms`)),
        this.timeoutMs,
      );
    });
    try {
      await Promise.race([work, timeout]);
    } finally {
      clearTimeout(timer);
    }
  }
}
