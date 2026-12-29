import { z } from 'zod';
import { assignableRoleSchema, roleSchema } from './access.js';
import { emailSchema } from './auth.js';

export const organizationInputSchema = z.object({
  name: z.string().trim().min(2, 'Use at least 2 characters').max(80),
});
export const organizationSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  createdAt: z.iso.datetime(),
});

export const inviteSchema = z.object({ email: emailSchema, role: assignableRoleSchema });
export const changeRoleSchema = z.object({ role: assignableRoleSchema });
export type InviteInput = z.infer<typeof inviteSchema>;

export const memberListSchema = z.array(
  z.object({
    id: z.uuid(),
    userId: z.uuid(),
    name: z.string(),
    email: z.string(),
    role: roleSchema,
    createdAt: z.iso.datetime(),
  }),
);
export type Member = z.infer<typeof memberListSchema>[number];

export const invitationListSchema = z.array(
  z.object({
    id: z.uuid(),
    email: z.string(),
    role: roleSchema,
    expiresAt: z.iso.datetime(),
  }),
);
export type PendingInvitation = z.infer<typeof invitationListSchema>[number];

export const invitationPreviewSchema = z.object({
  organizationName: z.string(),
  email: z.string(),
  role: roleSchema,
  hasAccount: z.boolean(),
});
export type InvitationPreview = z.infer<typeof invitationPreviewSchema>;

export const auditQuerySchema = z.object({
  cursor: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});
export type AuditQuery = z.infer<typeof auditQuerySchema>;
