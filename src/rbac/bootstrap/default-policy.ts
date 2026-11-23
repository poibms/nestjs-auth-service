export type GrantActions = 'all' | readonly string[];

export interface DefaultPolicy {
  readonly permissions: readonly {
    readonly name: string;
    readonly description: string;
    readonly actions: readonly string[];
  }[];
  readonly roles: readonly {
    readonly name: string;
    readonly description: string;
  }[];
  readonly grants: readonly {
    readonly role: string;
    readonly permission: string;
    readonly actions: GrantActions;
  }[];
}

export const ADMIN_ROLE = 'admin';

export const DEFAULT_ROLE = 'user';

export const DEFAULT_POLICY = {
  permissions: [
    {
      name: 'rbac',
      description: 'Manage roles, permissions, grants and user roles',
      actions: ['manage'],
    },
    {
      name: 'users',
      description: 'User profiles',
      actions: [
        'read',
        'read_any',
        'update',
        'update_any',
        'delete',
        'delete_any',
        'list',
      ],
    },
  ],
  roles: [
    { name: ADMIN_ROLE, description: 'RBAC and user administrator' },
    { name: DEFAULT_ROLE, description: 'Default role of an active user' },
  ],
  grants: [
    { role: ADMIN_ROLE, permission: 'rbac', actions: ['manage'] },
    { role: ADMIN_ROLE, permission: 'users', actions: 'all' },
    {
      role: DEFAULT_ROLE,
      permission: 'users',
      actions: ['read', 'update', 'delete'],
    },
  ],
} as const satisfies DefaultPolicy;
