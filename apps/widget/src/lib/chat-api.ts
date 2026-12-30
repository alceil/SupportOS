import { ChatThread } from '@supportos/chat-client';
import {
  apiErrorSchema,
  type Attachment,
  type ChatInfo,
  type ChatSession,
  type CustomerConversation,
} from '@supportos/shared-types';

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}
export const errorMessage = (error: unknown) =>
  error instanceof ApiError ? error.message : 'Something went wrong. Try again.';

/**
 * Talks to the API directly, with the customer's token. No cookies: the widget runs inside
 * other websites, where browsers block them.
 */
export class ChatApi {
  /** Set to be told when the token stops working. */
  onEnded: () => void = () => undefined;

  constructor(
    readonly url: string,
    readonly organizationId: string,
    readonly token?: string,
  ) {}

  info = () => this.json<ChatInfo>('GET', `/organizations/${this.organizationId}`);
  start = (name: string) =>
    this.json<ChatSession>('POST', '/sessions', { organizationId: this.organizationId, name });
  end = () => this.json<void>('DELETE', '/sessions/current');
  markRead = (id: string, sequence: number) =>
    this.json<void>('PUT', `/conversations/${id}/read`, { sequence });
  upload = (id: string, file: File) =>
    this.json<Attachment>(
      'POST',
      `/conversations/${id}/attachments?fileName=${encodeURIComponent(file.name)}`,
      file,
    );
  download = async (id: string) => (await this.request('GET', `/attachments/${id}`)).blob();

  /** Continues the latest conversation, or starts one with the first message sent. */
  async openThread(): Promise<ChatThread<CustomerConversation>> {
    const [latest] = await this.json<CustomerConversation[]>('GET', '/conversations');
    let id = latest?.id;
    return new ChatThread<CustomerConversation>(
      {
        read: (after, limit) =>
          id
            ? this.json('GET', `/conversations/${id}/messages?after=${after}&limit=${limit}`)
            : Promise.resolve({ items: [], nextCursor: null, conversation: null }),
        send: async (message) => {
          if (id) return this.json('POST', `/conversations/${id}/messages`, message);
          // Also safe to repeat: the same message ID finds the same conversation.
          id = (await this.json<CustomerConversation>('POST', '/conversations', message)).id;
        },
        canRetry: (error) =>
          !(error instanceof ApiError) ||
          error.status === 0 ||
          error.status === 429 ||
          error.status >= 500,
        describe: errorMessage,
      },
      latest?.lastMessageSequence,
    );
  }

  private async json<T>(method: string, path: string, body?: object): Promise<T> {
    const text = await (await this.request(method, path, body)).text();
    return (text ? JSON.parse(text) : undefined) as T;
  }

  private async request(method: string, path: string, body?: object): Promise<Response> {
    const isFile = body instanceof Blob;
    let response: Response;
    try {
      response = await fetch(`${this.url}/api/chat${path}`, {
        method,
        credentials: 'omit',
        headers: {
          ...(this.token && { authorization: `Bearer ${this.token}` }),
          ...(body && { 'content-type': isFile ? 'application/octet-stream' : 'application/json' }),
        },
        body: isFile ? body : body && JSON.stringify(body),
      });
    } catch {
      throw new ApiError('Could not connect. Check your connection and try again.', 0);
    }
    if (response.ok) return response;
    if (response.status === 401) this.onEnded();
    const error = apiErrorSchema.safeParse(await response.json().catch(() => null));
    throw new ApiError(
      error.success && response.status < 500
        ? error.data.message
        : 'Something went wrong. Try again.',
      response.status,
    );
  }
}

const storageKey = (organizationId: string) => `supportos-chat:${organizationId}`;

/** Browsers may refuse storage inside a frame. The chat then lasts until the page closes. */
export const savedToken = {
  read(organizationId: string): string | null {
    try {
      return localStorage.getItem(storageKey(organizationId));
    } catch {
      return null;
    }
  },
  write(organizationId: string, token: string | null): void {
    try {
      if (token) localStorage.setItem(storageKey(organizationId), token);
      else localStorage.removeItem(storageKey(organizationId));
    } catch {
      // Nothing to do: the token stays in memory.
    }
  },
};
