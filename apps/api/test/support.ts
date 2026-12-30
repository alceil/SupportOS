import { randomInt, randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { PrismaService } from '@supportos/database';
import { loadEnv, RabbitMqService } from '@supportos/platform';
import type { CurrentUser, Mail } from '@supportos/shared-types';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/configure-app.js';
import { type ApiEnv, apiEnvSchema } from '../src/env.js';
import { MailService } from '../src/mail/mail.service.js';

export const PASSWORD = 'correct horse battery staple';
export const uniqueEmail = () => `${randomUUID()}@test.example`;

/** Runs the real application, and keeps a readable copy of every email it queues. */
export class TestApp {
  readonly outbox: Mail[] = [];

  private constructor(readonly app: NestExpressApplication<Server>) {}

  static async start(overrides: Partial<ApiEnv> = {}): Promise<TestApp> {
    const env: ApiEnv = { ...loadEnv(apiEnvSchema), LOG_LEVEL: 'silent', ...overrides };
    const module = await Test.createTestingModule({ imports: [AppModule.forRoot(env)] }).compile();
    const app = module.createNestApplication<NestExpressApplication<Server>>();
    configureApp(app, env);
    const testApp = new TestApp(app);
    const mail = app.get(MailService);
    const send = mail.send.bind(mail);
    mail.send = async (tx, message, organizationId) => {
      await send(tx, message, organizationId);
      testApp.outbox.push(message);
    };
    await app.listen(0, '127.0.0.1');
    await app.get(RabbitMqService).channel.waitForConnect();
    return testApp;
  }

  get db() {
    return this.app.get(PrismaService);
  }

  close() {
    return this.app.close();
  }

  /** A separate browser: its own cookies, and its own address so rate limits don't mix. */
  browser() {
    const ip = `10.${randomInt(256)}.${randomInt(256)}.${randomInt(256)}`;
    return request.agent(this.app.getHttpServer()).set('X-Forwarded-For', ip);
  }

  get url() {
    const address = this.app.getHttpServer().address() as AddressInfo;
    return `http://127.0.0.1:${address.port}`;
  }

  /** The token in the most recent email to this address. */
  emailedToken(to: string): string {
    const mail = this.outbox.findLast((m) => m.to === to);
    const token = mail?.text.match(/#token=(\S+)/)?.[1];
    if (!token) throw new Error(`No link was emailed to ${to}`);
    return token;
  }

  /** Registers, confirms and signs in a new person through the public API. */
  async signUp(email = uniqueEmail()) {
    const browser = this.browser();
    await browser
      .post('/api/auth/register')
      .send({ name: 'Test Person', email, password: PASSWORD })
      .expect(202);
    await browser
      .post('/api/auth/verify-email')
      .send({ token: this.emailedToken(email), password: PASSWORD })
      .expect(204);
    const me = (await browser.get('/api/auth/me').expect(200)).body as CurrentUser;
    return { browser, email, id: me.id };
  }

  async createOrganization(owner: { browser: Browser }, name = 'Acme') {
    const response = await owner.browser.post('/api/organizations').send({ name }).expect(201);
    return (response.body as { id: string }).id;
  }

  /** Invites a new person into the organization, who signs up and accepts. */
  async addMember(owner: { browser: Browser }, organizationId: string, role: string) {
    const person = await this.signUp();
    await owner.browser
      .post(`/api/organizations/${organizationId}/invitations`)
      .send({ email: person.email, role })
      .expect(201);
    await person.browser
      .post('/api/invitations/accept')
      .send({ token: this.emailedToken(person.email) })
      .expect(204);
    const members = await owner.browser.get(`/api/organizations/${organizationId}/members`);
    const member = (members.body as { id: string; userId: string }[]).find(
      (m) => m.userId === person.id,
    );
    if (!member) throw new Error('The new member is missing');
    return { ...person, memberId: member.id };
  }

  /** Every documented operation, with path parameters filled in. */
  async operations(params: Record<string, string> = {}) {
    const document = (await this.browser().get('/docs-json').expect(200)).body as {
      paths: Record<string, Record<string, unknown>>;
    };
    return Object.entries(document.paths).flatMap(([template, methods]) =>
      Object.keys(methods).map((method) => ({
        name: `${method.toUpperCase()} ${template}`,
        method: method as 'get' | 'post' | 'put' | 'patch' | 'delete',
        path: template.replace(/\{(\w+)\}/g, (_, key: string) => params[key] ?? randomUUID()),
      })),
    );
  }
}

export type Browser = ReturnType<TestApp['browser']>;
