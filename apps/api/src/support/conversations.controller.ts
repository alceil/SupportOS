import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { ApiParam, ApiTags } from '@nestjs/swagger';
import {
  type ConversationQuery,
  conversationQuerySchema,
  type ConversationStatus,
  type MessageInput,
  messageInputSchema,
  type MessageQuery,
  messageQuerySchema,
  type StartConversationInput,
  startConversationSchema,
  updateConversationSchema,
} from '@supportos/shared-types';
import { ApiZodBody, ApiZodQuery, ZodPipe } from '../common/zod.js';
import {
  CurrentOrganization,
  type OrganizationContext,
  RequirePermission,
} from '../organizations/access.guard.js';
import { ConversationsService } from './conversations.service.js';

@ApiTags('conversations')
@ApiParam({ name: 'organizationId', format: 'uuid' })
@Controller('organizations/:organizationId/conversations')
export class ConversationsController {
  constructor(private readonly conversations: ConversationsService) {}

  @RequirePermission('conversation:read')
  @Get()
  @ApiZodQuery(conversationQuerySchema)
  list(
    @CurrentOrganization() ctx: OrganizationContext,
    @Query(new ZodPipe(conversationQuerySchema)) query: ConversationQuery,
  ) {
    return this.conversations.list(ctx, query);
  }

  @RequirePermission('conversation:write')
  @Post()
  @ApiZodBody(startConversationSchema)
  start(
    @CurrentOrganization() ctx: OrganizationContext,
    @Body(new ZodPipe(startConversationSchema)) body: StartConversationInput,
  ) {
    return this.conversations.start(ctx, body);
  }

  @RequirePermission('conversation:read')
  @Get(':conversationId')
  get(
    @CurrentOrganization() ctx: OrganizationContext,
    @Param('conversationId', ParseUUIDPipe) id: string,
  ) {
    return this.conversations.get(ctx, id);
  }

  @RequirePermission('conversation:write')
  @Patch(':conversationId')
  @ApiZodBody(updateConversationSchema)
  update(
    @CurrentOrganization() ctx: OrganizationContext,
    @Param('conversationId', ParseUUIDPipe) id: string,
    @Body(new ZodPipe(updateConversationSchema)) body: { status: ConversationStatus },
  ) {
    return this.conversations.setStatus(ctx, id, body.status);
  }

  @RequirePermission('conversation:read')
  @Get(':conversationId/messages')
  @ApiZodQuery(messageQuerySchema)
  messages(
    @CurrentOrganization() ctx: OrganizationContext,
    @Param('conversationId', ParseUUIDPipe) id: string,
    @Query(new ZodPipe(messageQuerySchema)) query: MessageQuery,
  ) {
    return this.conversations.messages(ctx, id, query);
  }

  @RequirePermission('conversation:write')
  @Post(':conversationId/messages')
  @ApiZodBody(messageInputSchema)
  send(
    @CurrentOrganization() ctx: OrganizationContext,
    @Param('conversationId', ParseUUIDPipe) id: string,
    @Body(new ZodPipe(messageInputSchema)) body: MessageInput,
  ) {
    return this.conversations.send(ctx, id, body);
  }
}
