import { z } from 'zod';
import { assignableRoleSchema, roleSchema } from './access.js';
import { emailSchema } from './auth.js';
import { textSchema } from './text.js';

export const organizationInputSchema = z.object({
  name: textSchema(80).min(2, 'Use at least 2 characters'),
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
