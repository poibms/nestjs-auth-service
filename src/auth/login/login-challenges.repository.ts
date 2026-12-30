import { TransactionHost } from '@nestjs-cls/transactional';
import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service.js';
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma';
import {
  ConfirmationMethod,
  LoginChallenge,
  LoginChallengeCloseReason,
  UserStatus,
} from '../../generated/prisma/client.js';

@Injectable()
export class LoginChallengesRepository {
  constructor(
    private readonly transactionHost: TransactionHost<
      TransactionalAdapterPrisma<PrismaService>
    >,
  ) {}

  async findActiveByUserId(userId: string): Promise<LoginChallenge | null> {
    return this.transactionHost.tx.loginChallenge.findFirst({
      where: {
        userId,
        closedAt: null,
      },
    });
  }

  async create(data: {
    id: string;
    userId: string;
    method: ConfirmationMethod;
    secretHash: string;
    issuedAt: Date;
  }): Promise<LoginChallenge> {
    return this.transactionHost.tx.loginChallenge.create({
      data,
    });
  }

  async close(data: {
    attemptId: string;
    closeReason: LoginChallengeCloseReason;
    now: Date;
  }): Promise<boolean> {
    const { count } = await this.transactionHost.tx.loginChallenge.updateMany({
      where: { id: data.attemptId, closedAt: null },
      data: {
        closedAt: data.now,
        closeReason: data.closeReason,
      },
    });

    return count === 1;
  }

  async lockUserForUpdate(
    userId: string,
  ): Promise<{ id: string; email: string; status: UserStatus } | null> {
    this.assertTransactionActive();

    const result = await this.transactionHost.tx.$queryRaw<
      { id: string; email: string; status: UserStatus }[]
    >`
    SELECT id, email,  status FROM "User" WHERE "id" = ${userId} FOR UPDATE
    `;

    return result[0] ?? null;
  }

  async lockActiveByUserId(
    userId: string,
  ): Promise<{ id: string; issuedAt: Date } | null> {
    this.assertTransactionActive();

    const result = await this.transactionHost.tx.$queryRaw<
      { id: string; issuedAt: Date }[]
    >`
    SELECT id, "issuedAt" FROM "LoginChallenge" WHERE "userId" = ${userId} AND "closedAt" IS NULL FOR UPDATE
    `;

    return result[0] ?? null;
  }

  async findUserIdById(attemptId: string): Promise<string | null> {
    const data = await this.transactionHost.tx.loginChallenge.findUnique({
      where: { id: attemptId },
      select: { userId: true },
    });

    if (!data) return null;

    return data.userId;
  }

  async incrementAttempts(attemptId: string): Promise<boolean> {
    const { count } = await this.transactionHost.tx.loginChallenge.updateMany({
      where: { id: attemptId, closedAt: null },
      data: { attempts: { increment: 1 } },
    });

    return count === 1;
  }

  async lockById(attemptId: string): Promise<LoginChallenge | null> {
    this.assertTransactionActive();

    const result = await this.transactionHost.tx.$queryRaw<LoginChallenge[]>`
    SELECT * FROM "LoginChallenge" WHERE "id" = ${attemptId} FOR UPDATE
    `;

    return result[0] ?? null;
  }

  async replaceSecret({
    attemptId,
    secretHash,
    now,
  }: {
    attemptId: string;
    secretHash: string;
    now: Date;
  }): Promise<boolean> {
    const { count } = await this.transactionHost.tx.loginChallenge.updateMany({
      where: { id: attemptId },
      data: { secretHash, issuedAt: now, attempts: 0 },
    });

    return count === 1;
  }

  private assertTransactionActive() {
    if (!this.transactionHost.isTransactionActive()) {
      throw new Error(
        'Transaction is not active. Please ensure that this method is called within an active transaction context.',
      );
    }
  }
}
