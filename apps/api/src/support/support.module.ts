import { Module } from '@nestjs/common';
import { ChatController, ChatEntryController } from '../chat/chat.controller.js';
import { ChatService } from '../chat/chat.service.js';
import { ChatSettingsController, ChatSettingsService } from '../chat/chat-settings.controller.js';
import { CustomerSessionsService } from '../chat/customer-sessions.service.js';
import { AgentsController } from '../realtime/agents.controller.js';
import { AgentsService } from '../realtime/agents.service.js';
import { PresenceService } from '../realtime/presence.service.js';
import { RealtimeGateway } from '../realtime/realtime.gateway.js';
import { RealtimeService } from '../realtime/realtime.service.js';
import { SocketUsers } from '../realtime/socket-user.js';
import { AttachmentsService } from './attachments.service.js';
import { AttachmentsController, ConversationsController } from './conversations.controller.js';
import { ConversationsService } from './conversations.service.js';
import { CustomersController } from './customers.controller.js';
import { CustomersService } from './customers.service.js';
import { MessagesService } from './messages.service.js';
import { TeamsController } from './teams.controller.js';
import { TeamsService } from './teams.service.js';
import { TicketsController } from './tickets.controller.js';
import { TicketsService } from './tickets.service.js';

/** Customers, their conversations, live chat, and the tickets that track the work. */
@Module({
  controllers: [
    CustomersController,
    TeamsController,
    ConversationsController,
    AttachmentsController,
    TicketsController,
    AgentsController,
    ChatSettingsController,
    ChatEntryController,
    ChatController,
  ],
  providers: [
    CustomersService,
    TeamsService,
    MessagesService,
    AttachmentsService,
    ConversationsService,
    TicketsService,
    PresenceService,
    RealtimeService,
    RealtimeGateway,
    SocketUsers,
    AgentsService,
    CustomerSessionsService,
    ChatService,
    ChatSettingsService,
  ],
})
export class SupportModule {}
