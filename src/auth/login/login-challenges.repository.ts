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
  ): Promise<{ id: string; status: UserStatus } | null> {
    if (!this.transactionHost.isTransactionActive()) {
      throw new Error(
        'Transaction is not active. Please ensure that this method is called within an active transaction context.',
      );
    }
    const result = await this.transactionHost.tx.$queryRaw<
      { id: string; status: UserStatus }[]
    >`
    SELECT id, status FROM "User" WHERE "id" = ${userId} FOR UPDATE
    `;

    return result[0] ?? null;
  }

  async lockActiveByUserId(
    userId: string,
  ): Promise<{ id: string; issuedAt: Date } | null> {
    if (!this.transactionHost.isTransactionActive()) {
      throw new Error(
        'Transaction is not active. Please ensure that this method is called within an active transaction context.',
      );
    }

    const result = await this.transactionHost.tx.$queryRaw<
      { id: string; issuedAt: Date }[]
    >`
    SELECT id, "issuedAt" FROM "LoginChallenge" WHERE "userId" = ${userId} AND "closedAt" IS NULL FOR UPDATE
    `;

    return result[0] ?? null;
  }
}
