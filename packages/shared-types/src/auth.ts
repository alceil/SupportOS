import { z } from 'zod';
import { roleSchema } from './access.js';
import { textSchema } from './text.js';

export const emailSchema = z.string().trim().toLowerCase().pipe(z.email('Enter a valid email'));
// Length matters more than composition rules (NIST 800-63B). The maximum stops very
// long inputs from being used to burn CPU in the password hash.
export const newPasswordSchema = z
  .string()
  .min(12, 'Use at least 12 characters')
  .max(128, 'Use at most 128 characters');
const passwordSchema = z.string().min(1, 'Enter your password').max(128);
const personNameSchema = textSchema(100, 'Enter your name');
const tokenSchema = z.string().min(20).max(200);

export const registerSchema = z.object({
  name: personNameSchema,
  email: emailSchema,
  password: newPasswordSchema,
});
export const loginSchema = z.object({ email: emailSchema, password: passwordSchema });
export const emailOnlySchema = z.object({ email: emailSchema });
export const verifyEmailSchema = z.object({ token: tokenSchema, password: passwordSchema });
export const resetPasswordSchema = z.object({ token: tokenSchema, password: newPasswordSchema });
export const invitationTokenSchema = z.object({ token: tokenSchema });
export const registerInvitedSchema = z.object({
  token: tokenSchema,
  name: personNameSchema,
  password: newPasswordSchema,
});

export type RegisterInput = z.infer<typeof registerSchema>;
export type LoginInput = z.infer<typeof loginSchema>;
export type VerifyEmailInput = z.infer<typeof verifyEmailSchema>;
export type ResetPasswordInput = z.infer<typeof resetPasswordSchema>;
export type RegisterInvitedInput = z.infer<typeof registerInvitedSchema>;

export const currentUserSchema = z.object({
  id: z.uuid(),
  email: z.string(),
  name: z.string(),
  organizations: z.array(z.object({ id: z.uuid(), name: z.string(), role: roleSchema })),
});
export type CurrentUser = z.infer<typeof currentUserSchema>;

export const sessionListSchema = z.array(
  z.object({
    id: z.uuid(),
    current: z.boolean(),
    userAgent: z.string().nullable(),
    ipAddress: z.string().nullable(),
    lastUsedAt: z.iso.datetime(),
    createdAt: z.iso.datetime(),
  }),
);
export type SessionList = z.infer<typeof sessionListSchema>;

/** Body of every error the API raises deliberately. */
export const apiErrorSchema = z.object({ code: z.string().optional(), message: z.string() });
