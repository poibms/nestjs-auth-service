import {
  PERMISSION_ACTIONS_MAX,
  RBAC_DESCRIPTION_MAX_LENGTH,
  RBAC_NAME_PATTERN,
} from '../rbac-name.js';
import {
  ADMIN_ROLE,
  DEFAULT_POLICY,
  DEFAULT_ROLE,
  DefaultPolicy,
} from './default-policy.js';

const policy: DefaultPolicy = DEFAULT_POLICY;

const permissionByName = new Map(policy.permissions.map((p) => [p.name, p]));
const roleNames = policy.roles.map((r) => r.name);

const grantsOf = (role: string) =>
  policy.grants
    .filter((g) => g.role === role)
    .map(({ permission, actions }) => ({
      permission,
      actions: actions === 'all' ? actions : [...actions].sort(),
    }));

const duplicates = (values: readonly string[]) =>
  values.filter((value, index) => values.indexOf(value) !== index);

describe('DEFAULT_POLICY', () => {
  describe('consistency', () => {
    it('uses valid names for permissions, actions and roles', () => {
      const names = [
        ...policy.permissions.flatMap((p) => [p.name, ...p.actions]),
        ...roleNames,
      ];

      expect(names.filter((name) => !RBAC_NAME_PATTERN.test(name))).toEqual([]);
    });

    it('has unique permission names, role names and actions per permission', () => {
      expect(duplicates(policy.permissions.map((p) => p.name))).toEqual([]);
      expect(duplicates(roleNames)).toEqual([]);
      for (const permission of policy.permissions) {
        expect(duplicates(permission.actions), permission.name).toEqual([]);
      }
    });

    it('gives every permission 1..64 actions', () => {
      for (const { name, actions } of policy.permissions) {
        expect(actions.length, name).toBeGreaterThanOrEqual(1);
        expect(actions.length, name).toBeLessThanOrEqual(
          PERMISSION_ACTIONS_MAX,
        );
      }
    });

    it('has non-empty descriptions within the length limit', () => {
      for (const { name, description } of [
        ...policy.permissions,
        ...policy.roles,
      ]) {
        expect(description.trim(), name).not.toBe('');
        expect(description, name).toBe(description.trim());
        expect(description.length, name).toBeLessThanOrEqual(
          RBAC_DESCRIPTION_MAX_LENGTH,
        );
      }
    });

    it('references existing roles and permissions in grants', () => {
      for (const grant of policy.grants) {
        expect(roleNames, `grant role ${grant.role}`).toContain(grant.role);
        expect(
          permissionByName.has(grant.permission),
          `grant permission ${grant.permission}`,
        ).toBe(true);
      }
    });

    it('lists only unique actions of the granted permission', () => {
      for (const { role, permission, actions } of policy.grants) {
        if (actions === 'all') continue;
        const label = `${role} -> ${permission}`;

        expect(actions.length, label).toBeGreaterThan(0);
        expect(duplicates(actions), label).toEqual([]);
        const allowed = permissionByName.get(permission)?.actions ?? [];
        expect(
          actions.filter((action) => !allowed.includes(action)),
          label,
        ).toEqual([]);
      }
    });

    it('has at most one grant per role and permission', () => {
      expect(
        duplicates(policy.grants.map((g) => `${g.role}@${g.permission}`)),
      ).toEqual([]);
    });

    it('defines the admin and default roles', () => {
      expect(roleNames).toEqual(
        expect.arrayContaining([ADMIN_ROLE, DEFAULT_ROLE]),
      );
    });
  });

  describe('matches the spec', () => {
    it('defines exactly the rbac and users permissions with their actions', () => {
      const actual = Object.fromEntries(
        policy.permissions.map((p) => [p.name, [...p.actions].sort()]),
      );

      expect(actual).toEqual({
        rbac: ['manage'],
        users: [
          'delete',
          'delete_any',
          'list',
          'read',
          'read_any',
          'update',
          'update_any',
        ],
      });
    });

    it('defines exactly the admin and user roles', () => {
      expect([...roleNames].sort()).toEqual(['admin', 'user']);
      expect(ADMIN_ROLE).toBe('admin');
      expect(DEFAULT_ROLE).toBe('user');
    });

    it('grants user only users@read|update|delete', () => {
      expect(grantsOf('user')).toEqual([
        { permission: 'users', actions: ['delete', 'read', 'update'] },
      ]);
    });

    it('grants admin rbac@manage and all actions of users', () => {
      expect(grantsOf('admin')).toEqual(
        expect.arrayContaining([
          { permission: 'rbac', actions: ['manage'] },
          { permission: 'users', actions: 'all' },
        ]),
      );
    });

    it('has no other grants', () => {
      expect(policy.grants).toHaveLength(3);
    });
  });
});
