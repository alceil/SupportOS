import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { ApiParam, ApiTags } from '@nestjs/swagger';
import {
  type AssignmentInput,
  assignmentSchema,
  changeStatusSchema,
  type CreateTicketInput,
  createTicketSchema,
  mergeTicketSchema,
  noteInputSchema,
  type PageQuery,
  pageQuerySchema,
  tagInputSchema,
  type TicketQuery,
  ticketQuerySchema,
  type TicketStatus,
  type UpdateTicketInput,
  updateTicketSchema,
} from '@supportos/shared-types';
import { ApiZodBody, ApiZodQuery, ZodPipe } from '../common/zod.js';
import {
  CurrentOrganization,
  type OrganizationContext,
  RequirePermission,
} from '../organizations/access.guard.js';
import { TicketsService } from './tickets.service.js';

@ApiTags('tickets')
@ApiParam({ name: 'organizationId', format: 'uuid' })
@Controller('organizations/:organizationId/tickets')
export class TicketsController {
  constructor(private readonly tickets: TicketsService) {}

  @RequirePermission('ticket:read')
  @Get()
  @ApiZodQuery(ticketQuerySchema)
  list(
    @CurrentOrganization() ctx: OrganizationContext,
    @Query(new ZodPipe(ticketQuerySchema)) query: TicketQuery,
  ) {
    return this.tickets.list(ctx, query);
  }

  @RequirePermission('ticket:write')
  @Post()
  @ApiZodBody(createTicketSchema)
  create(
    @CurrentOrganization() ctx: OrganizationContext,
    @Body(new ZodPipe(createTicketSchema)) body: CreateTicketInput,
  ) {
    return this.tickets.create(ctx, body);
  }

  @RequirePermission('ticket:read')
  @Get(':ticketId')
  get(
    @CurrentOrganization() ctx: OrganizationContext,
    @Param('ticketId', ParseUUIDPipe) id: string,
  ) {
    return this.tickets.get(ctx, id);
  }

  @RequirePermission('ticket:write')
  @Patch(':ticketId')
  @ApiZodBody(updateTicketSchema)
  update(
    @CurrentOrganization() ctx: OrganizationContext,
    @Param('ticketId', ParseUUIDPipe) id: string,
    @Body(new ZodPipe(updateTicketSchema)) body: UpdateTicketInput,
  ) {
    return this.tickets.update(ctx, id, body);
  }

  /** Resolves, reopens, closes and everything between. */
  @RequirePermission('ticket:write')
  @Put(':ticketId/status')
  @ApiZodBody(changeStatusSchema)
  changeStatus(
    @CurrentOrganization() ctx: OrganizationContext,
    @Param('ticketId', ParseUUIDPipe) id: string,
    @Body(new ZodPipe(changeStatusSchema)) body: { status: TicketStatus },
  ) {
    return this.tickets.changeStatus(ctx, id, body.status);
  }

  @RequirePermission('ticket:write')
  @Put(':ticketId/assignment')
  @ApiZodBody(assignmentSchema)
  assign(
    @CurrentOrganization() ctx: OrganizationContext,
    @Param('ticketId', ParseUUIDPipe) id: string,
    @Body(new ZodPipe(assignmentSchema)) body: AssignmentInput,
  ) {
    return this.tickets.assign(ctx, id, body);
  }

  @RequirePermission('ticket:write')
  @Post(':ticketId/merge')
  @HttpCode(200)
  @ApiZodBody(mergeTicketSchema)
  merge(
    @CurrentOrganization() ctx: OrganizationContext,
    @Param('ticketId', ParseUUIDPipe) id: string,
    @Body(new ZodPipe(mergeTicketSchema)) body: { intoTicketId: string },
  ) {
    return this.tickets.merge(ctx, id, body.intoTicketId);
  }

  @RequirePermission('ticket:write')
  @Post(':ticketId/tags')
  @HttpCode(200)
  @ApiZodBody(tagInputSchema)
  addTag(
    @CurrentOrganization() ctx: OrganizationContext,
    @Param('ticketId', ParseUUIDPipe) id: string,
    @Body(new ZodPipe(tagInputSchema)) body: { name: string },
  ) {
    return this.tickets.addTag(ctx, id, body.name);
  }

  @RequirePermission('ticket:write')
  @Delete(':ticketId/tags/:name')
  removeTag(
    @CurrentOrganization() ctx: OrganizationContext,
    @Param('ticketId', ParseUUIDPipe) id: string,
    @Param('name', new ZodPipe(tagInputSchema.shape.name)) name: string,
  ) {
    return this.tickets.removeTag(ctx, id, name);
  }

  @RequirePermission('ticket:read')
  @Get(':ticketId/notes')
  @ApiZodQuery(pageQuerySchema)
  notes(
    @CurrentOrganization() ctx: OrganizationContext,
    @Param('ticketId', ParseUUIDPipe) id: string,
    @Query(new ZodPipe(pageQuerySchema)) query: PageQuery,
  ) {
    return this.tickets.notes(ctx, id, query);
  }

  @RequirePermission('ticket:write')
  @Post(':ticketId/notes')
  @ApiZodBody(noteInputSchema)
  addNote(
    @CurrentOrganization() ctx: OrganizationContext,
    @Param('ticketId', ParseUUIDPipe) id: string,
    @Body(new ZodPipe(noteInputSchema)) body: { body: string },
  ) {
    return this.tickets.addNote(ctx, id, body.body);
  }

  @RequirePermission('ticket:read')
  @Get(':ticketId/events')
  @ApiZodQuery(pageQuerySchema)
  events(
    @CurrentOrganization() ctx: OrganizationContext,
    @Param('ticketId', ParseUUIDPipe) id: string,
    @Query(new ZodPipe(pageQuerySchema)) query: PageQuery,
  ) {
    return this.tickets.events(ctx, id, query);
  }
}
