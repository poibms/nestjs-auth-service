import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { randomBytes } from 'node:crypto';
import { AppModule } from '../src/app.module.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { resetDatabase } from './utils/reset-database.js';

describe('LoginChallenge schema constraints (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleRef.createNestApplication({ logger: false });
    await app.init();
    prisma = app.get(PrismaService);
  });

  beforeEach(() => resetDatabase(prisma));

  afterAll(async () => {
    await app.close();
  });

  const expectViolation = async (
    operation: Promise<unknown>,
    code: 'P2002' | 'P2039',
    constraint: string,
  ) => {
    const error = await operation.then(
      () => undefined,
      (e: unknown) => e as { code?: string; meta?: unknown },
    );
    expect(error, `expected ${constraint} violation`).toBeDefined();
    expect(error?.code).toBe(code);
    expect(JSON.stringify(error?.meta)).toMatch(
      new RegExp(`\\b${constraint}\\b`),
    );
  };

  const createUser = (email = 'user@login.test') =>
    prisma.user.create({
      data: { email, passwordHash: 'unused', status: 'active' },
    });

  const createChallenge = (
    userId: string,
    closed?: { closedAt?: Date; closeReason?: 'replaced' | 'confirmed' },
    secretHash = randomBytes(32).toString('hex'),
  ) =>
    prisma.loginChallenge.create({
      data: {
        userId,
        method: 'otp',
        secretHash,
        issuedAt: new Date(),
        ...closed,
      },
    });

  const closed = () => ({
    closedAt: new Date(),
    closeReason: 'replaced' as const,
  });

  describe('one open challenge per user', () => {
    it('rejects a second open challenge of the same user', async () => {
      const user = await createUser();
      await createChallenge(user.id);

      await expectViolation(
        createChallenge(user.id),
        'P2002',
        'LoginChallenge_userId_open_key',
      );
    });

    it('accepts closed challenges next to an open one', async () => {
      const user = await createUser();
      await createChallenge(user.id, closed());
      await createChallenge(user.id, closed());
      await createChallenge(user.id);

      await expect(
        prisma.loginChallenge.count({ where: { userId: user.id } }),
      ).resolves.toBe(3);
    });

    it('accepts a new open challenge after the previous one is closed', async () => {
      const user = await createUser();
      const previous = await createChallenge(user.id);

      await prisma.loginChallenge.update({
        where: { id: previous.id },
        data: closed(),
      });

      await expect(createChallenge(user.id)).resolves.toMatchObject({
        userId: user.id,
        closedAt: null,
      });
    });

    it('accepts open challenges of different users', async () => {
      const first = await createUser('first@login.test');
      const second = await createUser('second@login.test');

      await createChallenge(first.id);
      await expect(createChallenge(second.id)).resolves.toMatchObject({
        userId: second.id,
      });
    });
  });

  describe('closedAt and closeReason consistency', () => {
    it.each([
      ['closedAt without closeReason', { closedAt: new Date() }],
      ['closeReason without closedAt', { closeReason: 'confirmed' as const }],
    ])('rejects %s', async (_case, data) => {
      const user = await createUser();

      await expectViolation(
        createChallenge(user.id, data),
        'P2039',
        'LoginChallenge_close_consistency_check',
      );
    });
  });

  it('rejects a duplicate secretHash', async () => {
    const first = await createUser('first@login.test');
    const second = await createUser('second@login.test');
    const { secretHash } = await createChallenge(first.id);

    await expectViolation(
      createChallenge(second.id, undefined, secretHash),
      'P2002',
      'LoginChallenge_secretHash_key',
    );
  });

  it('deletes challenges together with the user', async () => {
    const user = await createUser();
    await createChallenge(user.id, closed());
    await createChallenge(user.id);

    await prisma.user.delete({ where: { id: user.id } });

    await expect(prisma.loginChallenge.count()).resolves.toBe(0);
  });
});
