import { Inject, Injectable, Logger } from '@nestjs/common';
import { describeError } from '@supportos/platform';
import { createTransport, type Transporter } from 'nodemailer';
import { API_ENV, type ApiEnv } from '../env.js';

export interface Mail {
  to: string;
  subject: string;
  text: string;
}

@Injectable()
export class MailService {
  private readonly logger = new Logger(MailService.name);
  private readonly transport: Transporter;

  constructor(@Inject(API_ENV) private readonly env: ApiEnv) {
    this.transport = createTransport(env.SMTP_URL);
  }

  /**
   * Sends in the background. Waiting would make requests that send an email slower than
   * those that do not, revealing which addresses have accounts. If the process stops
   * mid-send the email is lost and has to be requested again, until Phase 3 moves this
   * to the outbox.
   */
  send(mail: Mail): void {
    void this.deliver(mail);
  }

  /** Tokens go in the fragment, which browsers never send to servers or in Referer. */
  link(path: string, token: string): string {
    return `${this.env.DASHBOARD_URL}${path}#token=${token}`;
  }

  private async deliver(mail: Mail): Promise<void> {
    try {
      await this.transport.sendMail({ from: this.env.MAIL_FROM, ...mail });
    } catch (error) {
      this.logger.error(`Could not send "${mail.subject}": ${describeError(error)}`);
    }
  }
}
