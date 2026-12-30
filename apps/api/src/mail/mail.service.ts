import { Inject, Injectable } from '@nestjs/common';
import { enqueue, type Transaction } from '@supportos/database';
import { SealedBox } from '@supportos/platform';
import type { Mail } from '@supportos/shared-types';
import { API_ENV, type ApiEnv } from '../env.js';

@Injectable()
export class MailService {
  private readonly box: SealedBox;

  constructor(@Inject(API_ENV) private readonly env: ApiEnv) {
    this.box = new SealedBox(env.MAIL_ENCRYPTION_KEY);
  }

  /**
   * Puts an email in the outbox; the background worker delivers it. Saved with the token
   * it contains, so a link that works has always been emailed and the reverse. Encrypted,
   * because tokens are otherwise only ever stored as hashes.
   */
  async send(tx: Transaction, mail: Mail, organizationId: string | null = null): Promise<void> {
    await enqueue(tx, {
      type: 'background.email',
      organizationId,
      payload: { sealed: this.box.seal(mail) },
    });
  }

  /** Tokens go in the fragment, which browsers never send to servers or in Referer. */
  link(path: string, token: string): string {
    return `${this.env.DASHBOARD_URL}${path}#token=${token}`;
  }
}
