import { z } from 'zod';
import { textSchema } from './text.js';

/** Small enough to hold in memory while its type is checked. */
export const MAX_ATTACHMENT_BYTES = 5 * 1024 * 1024;
export const MAX_ATTACHMENTS = 5;
export const ATTACHMENT_TYPES = [
  'image/png',
  'image/jpeg',
  'image/gif',
  'image/webp',
  'application/pdf',
  'text/plain',
] as const;
export type AttachmentType = (typeof ATTACHMENT_TYPES)[number];

export const attachmentIdsSchema = z
  .array(z.uuid())
  .max(MAX_ATTACHMENTS, `Attach at most ${MAX_ATTACHMENTS} files`)
  .refine((ids) => new Set(ids).size === ids.length, 'The same file is attached twice')
  .default([]);

/** May be empty when files are attached. See `requireContent`. */
export const messageBodySchema = z.union([z.literal(''), textSchema(10_000)]).default('');
/** Arguments for `refine`. */
export const requireContent: [
  (message: { body: string; attachmentIds: string[] }) => boolean,
  { path: string[]; message: string },
] = [
  ({ body, attachmentIds }) => body !== '' || attachmentIds.length > 0,
  { path: ['body'], message: 'Write a message' },
];

/** What a customer may send. There is no author field: a customer only speaks for themselves. */
export const customerMessageSchema = z
  .object({
    body: messageBodySchema,
    clientMessageId: z.uuid(),
    attachmentIds: attachmentIdsSchema,
  })
  .refine(...requireContent);
export type CustomerMessageInput = z.infer<typeof customerMessageSchema>;

export const uploadQuerySchema = z.object({ fileName: textSchema(200) });

export const startChatSchema = z.object({
  /** Chooses whose chat to open. It grants nothing: only organizations that opted in accept. */
  organizationId: z.uuid(),
  name: textSchema(100, 'Enter your name'),
});
export type StartChatInput = z.infer<typeof startChatSchema>;
export const chatSessionSchema = z.object({ token: z.string(), name: z.string() });
export type ChatSession = z.infer<typeof chatSessionSchema>;

export const chatInfoSchema = z.object({
  organizationName: z.string(),
  agentsAvailable: z.boolean(),
});
export type ChatInfo = z.infer<typeof chatInfoSchema>;

export const attachmentSchema = z.object({
  id: z.uuid(),
  fileName: z.string(),
  contentType: z.string(),
  size: z.number(),
});
export type Attachment = z.infer<typeof attachmentSchema>;

export const chatMessageSchema = z.object({
  id: z.uuid(),
  sequence: z.number(),
  author: z.enum(['CUSTOMER', 'AGENT']),
  body: z.string(),
  clientMessageId: z.uuid(),
  createdAt: z.iso.datetime(),
  recordedBy: z.object({ name: z.string() }).nullable(),
  attachments: z.array(attachmentSchema),
});
export type ChatMessage = z.infer<typeof chatMessageSchema>;

/** What both sides need to know about a conversation to show it. */
export const chatConversationSchema = z.object({
  id: z.uuid(),
  status: z.enum(['OPEN', 'CLOSED']),
  lastMessageSequence: z.number(),
  customerReadSequence: z.number(),
  agentReadSequence: z.number(),
});
export type ChatConversation = z.infer<typeof chatConversationSchema>;

/** The customer's view. Nothing about tickets, notes or who is assigned. */
export const customerConversationSchema = chatConversationSchema.extend({
  agentsAvailable: z.boolean(),
});
export type CustomerConversation = z.infer<typeof customerConversationSchema>;

export const agentConversationSchema = chatConversationSchema.extend({
  customer: z.object({ id: z.uuid(), name: z.string(), online: z.boolean() }),
  assignee: z.object({ id: z.uuid(), name: z.string() }).nullable(),
  tickets: z.array(z.object({ id: z.uuid(), number: z.number(), status: z.string() })),
  lastMessage: z.object({ author: z.enum(['CUSTOMER', 'AGENT']), body: z.string() }).nullable(),
  lastMessageAt: z.iso.datetime(),
});
export type AgentConversation = z.infer<typeof agentConversationSchema>;

/** One read of a thread: messages after the last one the caller has, and current state. */
export const threadPageSchema = <T extends z.ZodType>(conversation: T) =>
  z.object({
    items: z.array(chatMessageSchema),
    nextCursor: z.number().nullable(),
    conversation,
  });

// ---------------------------------------------------------------------------
// Socket.IO. See docs/architecture/chat.md.
//
// Sockets say that something changed; they never carry messages. Clients then read over
// HTTP, so a lost or repeated event costs nothing and authorization stays in one place.
// ---------------------------------------------------------------------------

/** Sent in the handshake. The agent's token is short-lived; see `POST …/socket-token`. */
export type SocketAuth = { agentToken: string } | { customerToken: string };

export interface ServerToClientEvents {
  'conversation:changed': (event: { conversationId: string }) => void;
  typing: (event: { conversationId: string; author: 'CUSTOMER' | 'AGENT'; name: string }) => void;
  /** Agents only. */
  presence: (event: { kind: 'customer' | 'agent'; id: string; online: boolean }) => void;
}

export interface ClientToServerEvents {
  /** Needed to send and receive typing. Acknowledged with whether it was allowed. */
  join: (conversationId: string, acknowledge: (joined: boolean) => void) => void;
  leave: (conversationId: string) => void;
  typing: (conversationId: string) => void;
}
