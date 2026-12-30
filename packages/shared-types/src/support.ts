import { z } from 'zod';
import { emailSchema } from './auth.js';
import { attachmentIdsSchema, messageBodySchema, requireContent } from './chat.js';
import { textSchema } from './text.js';

/** Newest first, continuing after the given ID. */
export const pageQuerySchema = z.object({
  cursor: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});
export type PageQuery = z.infer<typeof pageQuerySchema>;

export const teamInputSchema = z.object({ name: textSchema(80, 'Enter a name') });
export const teamMemberInputSchema = z.object({ userId: z.uuid() });

const customerFields = {
  name: textSchema(100, 'Enter a name'),
  email: emailSchema.nullable(),
  externalId: textSchema(100).nullable(),
  company: textSchema(100).nullable(),
  plan: textSchema(50).toLowerCase().nullable(),
  phone: textSchema(40).nullable(),
};
export const createCustomerSchema = z.object({
  name: customerFields.name,
  email: customerFields.email.default(null),
  externalId: customerFields.externalId.default(null),
  company: customerFields.company.default(null),
  plan: customerFields.plan.default(null),
  phone: customerFields.phone.default(null),
});
export type CreateCustomerInput = z.infer<typeof createCustomerSchema>;
export const updateCustomerSchema = z.object(customerFields).partial();
export type UpdateCustomerInput = z.infer<typeof updateCustomerSchema>;
export const customerQuerySchema = pageQuerySchema.extend({
  /** Part of a name or email. */
  search: textSchema(100).optional(),
});
export type CustomerQuery = z.infer<typeof customerQuerySchema>;

export const messageInputSchema = z
  .object({
    /** CUSTOMER records something the customer said elsewhere, such as on the phone. */
    author: z.enum(['CUSTOMER', 'AGENT']).default('AGENT'),
    body: messageBodySchema,
    /** Generate once per message and send it again when retrying. */
    clientMessageId: z.uuid(),
    /** Files uploaded beforehand by the same person. */
    attachmentIds: attachmentIdsSchema,
  })
  .refine(...requireContent);
export type MessageInput = z.infer<typeof messageInputSchema>;

export const startConversationSchema = z.object({
  customerId: z.uuid(),
  message: messageInputSchema,
});
export type StartConversationInput = z.infer<typeof startConversationSchema>;

export const conversationStatusSchema = z.enum(['OPEN', 'CLOSED']);
export const updateConversationSchema = z.object({ status: conversationStatusSchema });
export type ConversationStatus = z.infer<typeof conversationStatusSchema>;

export const conversationQuerySchema = z.object({
  status: conversationStatusSchema.optional(),
  customerId: z.uuid().optional(),
  assigneeId: z.union([z.uuid(), z.literal('none')]).optional(),
  /** `nextCursor` from the previous page. */
  cursor: z
    .string()
    .transform((value) => value.split('_'))
    .pipe(z.tuple([z.iso.datetime(), z.uuid()]))
    .optional(),
  limit: z.coerce.number().int().min(1).max(100).default(25),
});
export type ConversationQuery = z.infer<typeof conversationQuerySchema>;

export const messageQuerySchema = z.object({
  /** Only messages after this sequence number. Starts from the beginning by default. */
  after: z.coerce.number().int().min(0).max(2_147_483_647).default(0),
  limit: z.coerce.number().int().min(1).max(200).default(100),
});
export type MessageQuery = z.infer<typeof messageQuerySchema>;

export const assignConversationSchema = z.object({ assigneeId: z.uuid().nullable() });
export const markReadSchema = z.object({ sequence: z.int().min(0).max(2_147_483_647) });
export const availabilitySchema = z.object({ acceptsChats: z.boolean() });
export const chatSettingsSchema = z.object({ enabled: z.boolean() });

export const agentListSchema = z.array(
  z.object({ id: z.uuid(), name: z.string(), online: z.boolean(), acceptsChats: z.boolean() }),
);
export type SupportAgent = z.infer<typeof agentListSchema>[number];
