import { Module } from '@nestjs/common';
import { AuditService } from '../audit/audit.service.js';
import { ConversationsController } from './conversations.controller.js';
import { ConversationsService } from './conversations.service.js';
import { CustomersController } from './customers.controller.js';
import { CustomersService } from './customers.service.js';
import { TeamsController } from './teams.controller.js';
import { TeamsService } from './teams.service.js';
import { TicketsController } from './tickets.controller.js';
import { TicketsService } from './tickets.service.js';

/** Customers, their conversations, and the tickets that track the work. */
@Module({
  controllers: [CustomersController, TeamsController, ConversationsController, TicketsController],
  providers: [AuditService, CustomersService, TeamsService, ConversationsService, TicketsService],
})
export class SupportModule {}
