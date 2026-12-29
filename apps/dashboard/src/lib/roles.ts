import type { Role } from '@supportos/shared-types';

export const ROLE_LABELS: Record<Role, string> = {
  OWNER: 'Owner',
  ADMIN: 'Admin',
  MANAGER: 'Support manager',
  AGENT: 'Support agent',
  AI_AGENT: 'AI agent',
  VIEWER: 'Viewer',
};
