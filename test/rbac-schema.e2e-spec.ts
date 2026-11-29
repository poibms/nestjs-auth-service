import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { AppModule } from '../src/app.module.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { resetDatabase } from './utils/reset-database.js';

describe('RBAC schema constraints (e2e)', () => {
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
    code: 'P2002' | 'P2003' | 'P2039',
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

  const createUser = (email = 'user@rbac.test') =>
    prisma.user.create({
      data: { email, passwordHash: 'unused', status: 'active' },
    });

  const createPermission = (name: string, actions: string[]) =>
    prisma.permission.create({
      data: {
        name,
        actions: { create: actions.map((action) => ({ action })) },
      },
    });

  const createGrant = (
    roleId: string,
    permissionId: string,
    actions: string[] = [],
  ) =>
    prisma.grant.create({
      data: {
        roleId,
        permissionId,
        allActions: actions.length === 0,
        actions: { create: actions.map((action) => ({ action })) },
      },
    });

  describe('RbacPolicyState', () => {
    it('has the single seeded row after migrations', async () => {
      await expect(prisma.rbacPolicyState.findMany()).resolves.toEqual([
        expect.objectContaining({ id: 1, version: 0n, bootstrappedAt: null }),
      ]);
    });

    it('rejects a second row', async () => {
      await expectViolation(
        prisma.rbacPolicyState.create({ data: { id: 2 } }),
        'P2039',
        'RbacPolicyState_singleton_check',
      );
    });

    it('rejects a negative version', async () => {
      await expectViolation(
        prisma.rbacPolicyState.update({
          where: { id: 1 },
          data: { version: -1n },
        }),
        'P2039',
        'RbacPolicyState_version_check',
      );
    });
  });

  describe('names', () => {
    it.each([
      ['upper case', 'Admin'],
      ['leading digit', '1admin'],
      ['surrounding spaces', ' admin '],
      ['empty', ''],
      ['forbidden character', 'admin@x'],
    ])('rejects a role name with %s', async (_case, name) => {
      await expectViolation(
        prisma.role.create({ data: { name } }),
        'P2039',
        'Role_name_format_check',
      );
    });

    it('accepts a normalized name of 64 characters', async () => {
      const name = 'a' + 'b._-9'.repeat(12) + 'abc';
      expect(name).toHaveLength(64);

      await expect(
        prisma.role.create({ data: { name } }),
      ).resolves.toMatchObject({ name });
    });

    it('rejects a duplicate role name', async () => {
      await prisma.role.create({ data: { name: 'admin' } });

      await expectViolation(
        prisma.role.create({ data: { name: 'admin' } }),
        'P2002',
        'Role_name_key',
      );
    });

    it('rejects an invalid permission name and action', async () => {
      await expectViolation(
        createPermission('Users', ['read']),
        'P2039',
        'Permission_name_format_check',
      );
      await expectViolation(
        createPermission('users', ['Read']),
        'P2039',
        'PermissionAction_action_format_check',
      );
    });

    it('rejects a duplicate permission name', async () => {
      await createPermission('users', ['read']);

      await expectViolation(
        createPermission('users', ['list']),
        'P2002',
        'Permission_name_key',
      );
    });

    it('stores an empty description only as NULL', async () => {
      await expectViolation(
        prisma.role.create({ data: { name: 'admin', description: '' } }),
        'P2039',
        'Role_description_not_empty_check',
      );
      await expectViolation(
        prisma.permission.create({ data: { name: 'users', description: '' } }),
        'P2039',
        'Permission_description_not_empty_check',
      );
    });
  });

  describe('grants', () => {
    it('allows one grant per role and permission', async () => {
      const role = await prisma.role.create({ data: { name: 'admin' } });
      const users = await createPermission('users', ['read']);
      await createGrant(role.id, users.id);

      await expectViolation(
        createGrant(role.id, users.id, ['read']),
        'P2002',
        'Grant_roleId_permissionId_key',
      );
    });

    it('rejects an action that belongs to another permission', async () => {
      const role = await prisma.role.create({ data: { name: 'admin' } });
      const users = await createPermission('users', ['read']);
      const rbac = await createPermission('rbac', ['manage']);
      const grant = await createGrant(role.id, users.id, ['read']);

      // Same permission as the grant, but the action is not in it.
      await expectViolation(
        prisma.grantAction.create({
          data: { grantId: grant.id, permissionId: users.id, action: 'manage' },
        }),
        'P2003',
        'GrantAction_permissionId_action_fkey',
      );
      // Action exists in the other permission, but the grant is not for it.
      await expectViolation(
        prisma.grantAction.create({
          data: { grantId: grant.id, permissionId: rbac.id, action: 'manage' },
        }),
        'P2003',
        'GrantAction_grantId_permissionId_fkey',
      );
    });

    it('rejects moving an explicit grant to a permission without its actions', async () => {
      const role = await prisma.role.create({ data: { name: 'admin' } });
      const users = await createPermission('users', ['read']);
      const rbac = await createPermission('rbac', ['manage']);
      const grant = await createGrant(role.id, users.id, ['read']);

      await expectViolation(
        prisma.grant.update({
          where: { id: grant.id },
          data: { permissionId: rbac.id },
        }),
        'P2003',
        'GrantAction_permissionId_action_fkey',
      );
    });

    it('deletes grant actions together with the grant', async () => {
      const role = await prisma.role.create({ data: { name: 'admin' } });
      const users = await createPermission('users', ['read', 'list']);
      const grant = await createGrant(role.id, users.id, ['read', 'list']);

      await prisma.grant.delete({ where: { id: grant.id } });

      await expect(prisma.grantAction.count()).resolves.toBe(0);
    });
  });

  describe('deletion rules', () => {
    it('rejects deleting an action used by an explicit grant', async () => {
      const role = await prisma.role.create({ data: { name: 'admin' } });
      const users = await createPermission('users', ['read', 'list']);
      await createGrant(role.id, users.id, ['read']);

      await expectViolation(
        prisma.permissionAction.delete({
          where: {
            permissionId_action: { permissionId: users.id, action: 'read' },
          },
        }),
        'P2003',
        'GrantAction_permissionId_action_fkey',
      );
      // An action outside every explicit grant can be deleted.
      await prisma.permissionAction.delete({
        where: {
          permissionId_action: { permissionId: users.id, action: 'list' },
        },
      });
    });

    it('allows deleting an action covered only by an all-actions grant', async () => {
      const role = await prisma.role.create({ data: { name: 'admin' } });
      const users = await createPermission('users', ['read', 'list']);
      await createGrant(role.id, users.id);

      await prisma.permissionAction.delete({
        where: {
          permissionId_action: { permissionId: users.id, action: 'read' },
        },
      });

      await expect(
        prisma.permissionAction.findMany({ select: { action: true } }),
      ).resolves.toEqual([{ action: 'list' }]);
    });

    it('rejects deleting a role that has grants or users', async () => {
      const withGrant = await prisma.role.create({ data: { name: 'admin' } });
      const users = await createPermission('users', ['read']);
      await createGrant(withGrant.id, users.id);
      const withUser = await prisma.role.create({ data: { name: 'user' } });
      const user = await createUser();
      await prisma.userRole.create({
        data: { userId: user.id, roleId: withUser.id },
      });

      await expectViolation(
        prisma.role.delete({ where: { id: withGrant.id } }),
        'P2003',
        'Grant_roleId_fkey',
      );
      await expectViolation(
        prisma.role.delete({ where: { id: withUser.id } }),
        'P2003',
        'UserRole_roleId_fkey',
      );
    });

    it('rejects deleting a permission that is granted', async () => {
      const role = await prisma.role.create({ data: { name: 'admin' } });
      const users = await createPermission('users', ['read']);
      await createGrant(role.id, users.id);

      await expectViolation(
        prisma.permission.delete({ where: { id: users.id } }),
        'P2003',
        'Grant_permissionId_fkey',
      );
    });

    it('deletes actions together with an unused permission', async () => {
      const users = await createPermission('users', ['read', 'list']);

      await prisma.permission.delete({ where: { id: users.id } });

      await expect(prisma.permissionAction.count()).resolves.toBe(0);
    });

    it('removes user roles when the user is deleted', async () => {
      const role = await prisma.role.create({ data: { name: 'user' } });
      const user = await createUser();
      await prisma.userRole.create({
        data: { userId: user.id, roleId: role.id },
      });

      await prisma.user.delete({ where: { id: user.id } });

      await expect(prisma.userRole.count()).resolves.toBe(0);
      await expect(prisma.role.count()).resolves.toBe(1);
    });

    it('rejects assigning the same role to a user twice', async () => {
      const role = await prisma.role.create({ data: { name: 'user' } });
      const user = await createUser();
      await prisma.userRole.create({
        data: { userId: user.id, roleId: role.id },
      });

      await expectViolation(
        prisma.userRole.create({ data: { userId: user.id, roleId: role.id } }),
        'P2002',
        'UserRole_pkey',
      );
    });
  });
});
