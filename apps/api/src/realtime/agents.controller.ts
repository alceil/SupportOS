import { Body, Controller, Get, HttpCode, Post, Put } from '@nestjs/common';
import { ApiParam, ApiTags } from '@nestjs/swagger';
import { availabilitySchema } from '@supportos/shared-types';
import { AccessTokenService } from '../auth/access-token.service.js';
import { CurrentPrincipal, type Principal } from '../auth/auth.guard.js';
import { ApiZodBody, ZodPipe } from '../common/zod.js';
import {
  CurrentOrganization,
  type OrganizationContext,
  RequirePermission,
} from '../organizations/access.guard.js';
import { AgentsService } from './agents.service.js';

@ApiTags('chat')
@ApiParam({ name: 'organizationId', format: 'uuid' })
@Controller('organizations/:organizationId')
export class AgentsController {
  constructor(
    private readonly agents: AgentsService,
    private readonly tokens: AccessTokenService,
  ) {}

  @RequirePermission('conversation:read')
  @Get('agents')
  list(@CurrentOrganization() ctx: OrganizationContext) {
    return this.agents.list(ctx.organizationId);
  }

  @RequirePermission('conversation:write')
  @Put('agents/me/availability')
  @HttpCode(204)
  @ApiZodBody(availabilitySchema)
  setAvailability(
    @CurrentOrganization() ctx: OrganizationContext,
    @Body(new ZodPipe(availabilitySchema)) body: { acceptsChats: boolean },
  ) {
    return this.agents.setAvailability(ctx, body.acceptsChats);
  }

  /**
   * The dashboard and the API can be on different hosts, where the session cookie would not
   * be sent with a socket. It also means no other website can open one as this person.
   */
  @RequirePermission('conversation:read')
  @Post('socket-token')
  async socketToken(
    @CurrentOrganization() { organizationId, userId }: OrganizationContext,
    @CurrentPrincipal() { sessionId }: Principal,
  ) {
    return { token: await this.tokens.signForSocket({ userId, sessionId, organizationId }) };
  }
}
