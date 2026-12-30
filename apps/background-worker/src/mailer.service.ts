import { Inject, Injectable, type OnApplicationShutdown } from '@nestjs/common';
import type { Mail } from '@supportos/shared-types';
import { createTransport, type Transporter } from 'nodemailer';
import { BACKGROUND_WORKER_ENV, type BackgroundWorkerEnv } from './env.js';

@Injectable()
export class MailerService implements OnApplicationShutdown {
  private readonly transport: Transporter;

  constructor(@Inject(BACKGROUND_WORKER_ENV) private readonly env: BackgroundWorkerEnv) {
    // The defaults wait minutes for a silent server, holding up the queue.
    this.transport = createTransport({
      url: env.SMTP_URL,
      connectionTimeout: 10_000,
      greetingTimeout: 10_000,
      socketTimeout: 30_000,
    });
  }

  /** The Message-ID stays the same on a retry, so mail systems can spot a repeat. */
  async send(id: string, { to, subject, text }: Mail): Promise<void> {
    await this.transport.sendMail({
      from: this.env.MAIL_FROM,
      to,
      subject,
      text,
      messageId: `<${id}@supportos>`,
    });
  }

  onApplicationShutdown(): void {
    this.transport.close();
  }
}
