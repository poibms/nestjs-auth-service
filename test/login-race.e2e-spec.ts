import { INestApplication } from '@nestjs/common';
import { App } from 'supertest/types.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { Test } from '@nestjs/testing';
import { AppModule } from '../src/app.module.js';
import { resetDatabase } from './utils/reset-database.js';
import { randomUUID } from 'crypto';
import {
  ConfirmationMethod,
  UserStatus,
} from '../src/generated/prisma/enums.js';
import bcrypt from 'bcrypt';
import request from 'supertest';
import { ConfigService } from '@nestjs/config';
import { MockInstance } from 'vitest';
import { MailerService } from '../src/mailer/mailer.service.js';
import { LoginChallengesRepository } from '../src/auth/login/login-challenges.repository.js';

describe('e2e login race', () => {
  const password = 'Passw0rd!';

  let app: INestApplication<App>;
  let prisma: PrismaService;

  beforeEach(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleRef.createNestApplication({ logger: false });
    await app.init();

    prisma = app.get(PrismaService);
    await resetDatabase(prisma);
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await app.close();
  });

  const enableConfirmation = (method: ConfirmationMethod) => {
    const overrides: Record<string, unknown> = {
      LOGIN_EMAIL_CONFIRMATION_ENABLED: true,
      LOGIN_EMAIL_CONFIRMATION_METHOD: method,
    };
    const config = app.get(ConfigService);
    const realGet = config.get.bind(config) as (
      key: string,
      options?: unknown,
    ) => unknown;
    vi.spyOn(config, 'get').mockImplementation(
      (key: string, options?: unknown) =>
        key in overrides ? overrides[key] : realGet(key, options),
    );
  };

  const holdUntilBothChecked = () => {
    const repository = app.get(LoginChallengesRepository);
    const realFind = repository.findActiveByUserId.bind(repository);

    let arrived = 0;
    let open!: () => void;
    const gate = new Promise<void>((resolve) => (open = resolve));

    vi.spyOn(repository, 'findActiveByUserId').mockImplementation(
      async (userId) => {
        const result = await realFind(userId);
        arrived += 1;
        if (arrived === 2) open();
        await gate;
        return result;
      },
    );
  };

  const seedUser = async (status: UserStatus = 'active') => {
    const email = `login-${randomUUID()}@login.test`;
    const user = await prisma.user.create({
      data: { email, passwordHash: await bcrypt.hash(password, 4), status },
    });
    return { ...user, email };
  };

  const login = (body: object) =>
    request(app.getHttpServer()).post('/auth/login').send(body);

  describe('confirmation enabled', () => {
    let sendSpy: MockInstance<MailerService['send']>;

    beforeEach(() => {
      sendSpy = vi.spyOn(app.get(MailerService), 'send').mockResolvedValue();
    });

    it('two parallel logins create one attempt and send one email', async () => {
      enableConfirmation('otp');
      const user = await seedUser();
      const body = { email: user.email, password };

      holdUntilBothChecked();
      const responses = await Promise.all([login(body), login(body)]);

      expect(responses.map((r) => r.status).sort((a, b) => a - b)).toEqual([
        202, 429,
      ]);
      expect(await prisma.loginChallenge.count()).toBe(1);
      expect(sendSpy).toHaveBeenCalledTimes(1);
    });

    it('user deactivated while login waits for the lock → 401, no attempt', async () => {
      enableConfirmation('otp');
      const user = await seedUser();
      let pending!: Promise<request.Response>;

      await prisma.$transaction(async (tx) => {
        await tx.user.update({
          where: { id: user.id },
          data: { status: 'pending' },
        });
        pending = login({ email: user.email, password }).then((res) => res);
        await new Promise((resolve) => setTimeout(resolve, 300));
      });
      const res = await pending;

      expect(res.statusCode).toBe(401);
      expect(await prisma.loginChallenge.count()).toBe(0);
      expect(sendSpy).toHaveBeenCalledTimes(0);
    });
  });
});
