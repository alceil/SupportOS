import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import { ApiConsumes, ApiParam, ApiTags } from '@nestjs/swagger';
import {
  assignConversationSchema,
  type ConversationQuery,
  conversationQuerySchema,
  type ConversationStatus,
  markReadSchema,
  type MessageInput,
  messageInputSchema,
  type MessageQuery,
  messageQuerySchema,
  type StartConversationInput,
  startConversationSchema,
  updateConversationSchema,
  uploadQuerySchema,
} from '@supportos/shared-types';
import type { Request, Response } from 'express';
import { ApiZodBody, ApiZodQuery, ZodPipe } from '../common/zod.js';
import {
  CurrentOrganization,
  type OrganizationContext,
  RequirePermission,
} from '../organizations/access.guard.js';
import { AttachmentsService } from './attachments.service.js';
import { ConversationsService } from './conversations.service.js';

@ApiTags('conversations')
@ApiParam({ name: 'organizationId', format: 'uuid' })
@Controller('organizations/:organizationId/conversations')
export class ConversationsController {
  constructor(
    private readonly conversations: ConversationsService,
    private readonly attachments: AttachmentsService,
  ) {}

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
    return this.conversations.thread(ctx, id, query);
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

  @RequirePermission('conversation:write')
  @Put(':conversationId/assignee')
  @ApiZodBody(assignConversationSchema)
  assign(
    @CurrentOrganization() ctx: OrganizationContext,
    @Param('conversationId', ParseUUIDPipe) id: string,
    @Body(new ZodPipe(assignConversationSchema)) body: { assigneeId: string | null },
  ) {
    return this.conversations.assign(ctx, id, body.assigneeId);
  }

  @RequirePermission('conversation:write')
  @Put(':conversationId/read')
  @HttpCode(204)
  @ApiZodBody(markReadSchema)
  markRead(
    @CurrentOrganization() ctx: OrganizationContext,
    @Param('conversationId', ParseUUIDPipe) id: string,
    @Body(new ZodPipe(markReadSchema)) body: { sequence: number },
  ) {
    return this.conversations.markRead(ctx, id, body.sequence);
  }

  /** The request body is the file itself. */
  @RequirePermission('conversation:write')
  @Post(':conversationId/attachments')
  @ApiZodQuery(uploadQuerySchema)
  @ApiConsumes('application/octet-stream')
  upload(
    @CurrentOrganization() { organizationId, userId }: OrganizationContext,
    @Param('conversationId', ParseUUIDPipe) id: string,
    @Query(new ZodPipe(uploadQuerySchema)) { fileName }: { fileName: string },
    @Req() request: Request,
  ) {
    return this.attachments.upload({ organizationId, userId }, id, fileName, request);
  }
}

@ApiTags('conversations')
@ApiParam({ name: 'organizationId', format: 'uuid' })
@Controller('organizations/:organizationId/attachments')
export class AttachmentsController {
  constructor(private readonly attachments: AttachmentsService) {}

  @RequirePermission('conversation:read')
  @Get(':attachmentId')
  download(
    @CurrentOrganization() { organizationId, userId }: OrganizationContext,
    @Param('attachmentId', ParseUUIDPipe) id: string,
    @Res() response: Response,
  ) {
    return this.attachments.download({ organizationId, userId }, id, response);
  }
}
