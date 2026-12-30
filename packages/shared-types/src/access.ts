import { z } from 'zod';

export const roleSchema = z.enum(['OWNER', 'ADMIN', 'MANAGER', 'AGENT', 'AI_AGENT', 'VIEWER']);
export type Role = z.infer<typeof roleSchema>;

/** Roles a person can be given. AI_AGENT is reserved for AI workflows (Phase 9). */
export const assignableRoleSchema = roleSchema.exclude(['AI_AGENT']);
export type AssignableRole = z.infer<typeof assignableRoleSchema>;

const ALL_PERMISSIONS = [
  'organization:read',
  'organization:update',
  'member:read',
  'member:manage',
  'audit:read',
  'team:manage',
  'customer:read',
  'customer:write',
  'conversation:read',
  'conversation:write',
  'ticket:read',
  'ticket:write',
] as const;
export type Permission = (typeof ALL_PERMISSIONS)[number];

const VIEWER: readonly Permission[] = [
  'organization:read',
  'member:read',
  'customer:read',
  'conversation:read',
  'ticket:read',
];
const AGENT: readonly Permission[] = [
  ...VIEWER,
  'customer:write',
  'conversation:write',
  'ticket:write',
];

const PERMISSIONS: Record<Role, readonly Permission[]> = {
  OWNER: ALL_PERMISSIONS,
  ADMIN: ALL_PERMISSIONS,
  MANAGER: [...AGENT, 'team:manage'],
  AGENT,
  // Nothing about customers until Phase 10 defines which tools a workflow may use.
  AI_AGENT: ['organization:read'],
  VIEWER,
};

/** The API enforces this. The dashboard uses it only to hide what would be refused. */
export function hasPermission(role: Role, permission: Permission): boolean {
  return PERMISSIONS[role].includes(permission);
}

const RANK: Record<Role, number> = {
  OWNER: 5,
  ADMIN: 4,
  MANAGER: 3,
  AGENT: 2,
  VIEWER: 1,
  AI_AGENT: 0,
};

/**
 * Whether `actor` may grant, change or remove `target`. Owners may manage anyone;
 * everyone else only lower roles, so an admin cannot create or remove another admin.
 */
export function canManageRole(actor: Role, target: Role): boolean {
  return actor === 'OWNER' || RANK[actor] > RANK[target];
}
