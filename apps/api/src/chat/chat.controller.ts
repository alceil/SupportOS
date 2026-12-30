import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import { ApiConsumes, ApiTags } from '@nestjs/swagger';
import {
  type CustomerMessageInput,
  customerMessageSchema,
  markReadSchema,
  type MessageQuery,
  messageQuerySchema,
  type StartChatInput,
  startChatSchema,
  uploadQuerySchema,
} from '@supportos/shared-types';
import type { Request, Response } from 'express';
import { LimitByIp } from '../common/rate-limit.guard.js';
import { ApiZodBody, ApiZodQuery, ZodPipe } from '../common/zod.js';
import { ChatService } from './chat.service.js';
import { type CustomerContext, CustomerSessionsService } from './customer-sessions.service.js';
import { CurrentCustomer, CustomerRoute, WidgetRoute } from './customer.guard.js';

/** What a visitor can do before they are anyone. */
@ApiTags('customer chat')
@WidgetRoute()
@Controller('chat')
export class ChatEntryController {
  constructor(
    private readonly chat: ChatService,
    private readonly sessions: CustomerSessionsService,
  ) {}

  @LimitByIp(120, 60)
  @Get('organizations/:id')
  info(@Param('id', ParseUUIDPipe) id: string) {
    return this.chat.info(id);
  }

  @LimitByIp(30, 60 * 60)
  @Post('sessions')
  @ApiZodBody(startChatSchema)
  start(@Body(new ZodPipe(startChatSchema)) body: StartChatInput) {
    return this.sessions.start(body);
  }
}

/** Everything here acts as the customer the token belongs to. */
@ApiTags('customer chat')
@CustomerRoute()
@Controller('chat')
export class ChatController {
  constructor(
    private readonly chat: ChatService,
    private readonly sessions: CustomerSessionsService,
  ) {}

  @Delete('sessions/current')
  @HttpCode(204)
  end(@CurrentCustomer() customer: CustomerContext) {
    return this.sessions.end(customer);
  }

  @Get('conversations')
  list(@CurrentCustomer() customer: CustomerContext) {
    return this.chat.list(customer);
  }

  @Post('conversations')
  @ApiZodBody(customerMessageSchema)
  startConversation(
    @CurrentCustomer() customer: CustomerContext,
    @Body(new ZodPipe(customerMessageSchema)) message: CustomerMessageInput,
  ) {
    return this.chat.start(customer, message);
  }

  @Get('conversations/:conversationId/messages')
  @ApiZodQuery(messageQuerySchema)
  thread(
    @CurrentCustomer() customer: CustomerContext,
    @Param('conversationId', ParseUUIDPipe) id: string,
    @Query(new ZodPipe(messageQuerySchema)) query: MessageQuery,
  ) {
    return this.chat.thread(customer, id, query);
  }

  @Post('conversations/:conversationId/messages')
  @ApiZodBody(customerMessageSchema)
  send(
    @CurrentCustomer() customer: CustomerContext,
    @Param('conversationId', ParseUUIDPipe) id: string,
    @Body(new ZodPipe(customerMessageSchema)) message: CustomerMessageInput,
  ) {
    return this.chat.send(customer, id, message);
  }

  @Put('conversations/:conversationId/read')
  @HttpCode(204)
  @ApiZodBody(markReadSchema)
  markRead(
    @CurrentCustomer() customer: CustomerContext,
    @Param('conversationId', ParseUUIDPipe) id: string,
    @Body(new ZodPipe(markReadSchema)) body: { sequence: number },
  ) {
    return this.chat.markRead(customer, id, body.sequence);
  }

  /** The request body is the file itself. */
  @Post('conversations/:conversationId/attachments')
  @ApiZodQuery(uploadQuerySchema)
  @ApiConsumes('application/octet-stream')
  upload(
    @CurrentCustomer() customer: CustomerContext,
    @Param('conversationId', ParseUUIDPipe) id: string,
    @Query(new ZodPipe(uploadQuerySchema)) { fileName }: { fileName: string },
    @Req() request: Request,
  ) {
    return this.chat.upload(customer, id, fileName, request);
  }

  @Get('attachments/:attachmentId')
  download(
    @CurrentCustomer() customer: CustomerContext,
    @Param('attachmentId', ParseUUIDPipe) id: string,
    @Res() response: Response,
  ) {
    return this.chat.download(customer, id, response);
  }
}
