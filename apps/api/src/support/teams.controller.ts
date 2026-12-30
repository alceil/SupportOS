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
} from '@nestjs/common';
import { ApiParam, ApiTags } from '@nestjs/swagger';
import { teamInputSchema, teamMemberInputSchema } from '@supportos/shared-types';
import { ApiZodBody, ZodPipe } from '../common/zod.js';
import {
  CurrentOrganization,
  type OrganizationContext,
  RequirePermission,
} from '../organizations/access.guard.js';
import { TeamsService } from './teams.service.js';

@ApiTags('teams')
@ApiParam({ name: 'organizationId', format: 'uuid' })
@Controller('organizations/:organizationId/teams')
export class TeamsController {
  constructor(private readonly teams: TeamsService) {}

  @RequirePermission('member:read')
  @Get()
  list(@CurrentOrganization() ctx: OrganizationContext) {
    return this.teams.list(ctx);
  }

  @RequirePermission('team:manage')
  @Post()
  @ApiZodBody(teamInputSchema)
  create(
    @CurrentOrganization() ctx: OrganizationContext,
    @Body(new ZodPipe(teamInputSchema)) body: { name: string },
  ) {
    return this.teams.create(ctx, body.name);
  }

  @RequirePermission('team:manage')
  @Patch(':teamId')
  @HttpCode(204)
  @ApiZodBody(teamInputSchema)
  rename(
    @CurrentOrganization() ctx: OrganizationContext,
    @Param('teamId', ParseUUIDPipe) id: string,
    @Body(new ZodPipe(teamInputSchema)) body: { name: string },
  ) {
    return this.teams.rename(ctx, id, body.name);
  }

  @RequirePermission('team:manage')
  @Delete(':teamId')
  @HttpCode(204)
  archive(
    @CurrentOrganization() ctx: OrganizationContext,
    @Param('teamId', ParseUUIDPipe) id: string,
  ) {
    return this.teams.archive(ctx, id);
  }

  @RequirePermission('team:manage')
  @Post(':teamId/members')
  @HttpCode(204)
  @ApiZodBody(teamMemberInputSchema)
  addMember(
    @CurrentOrganization() ctx: OrganizationContext,
    @Param('teamId', ParseUUIDPipe) id: string,
    @Body(new ZodPipe(teamMemberInputSchema)) body: { userId: string },
  ) {
    return this.teams.addMember(ctx, id, body.userId);
  }

  @RequirePermission('team:manage')
  @Delete(':teamId/members/:userId')
  @HttpCode(204)
  removeMember(
    @CurrentOrganization() ctx: OrganizationContext,
    @Param('teamId', ParseUUIDPipe) id: string,
    @Param('userId', ParseUUIDPipe) userId: string,
  ) {
    return this.teams.removeMember(ctx, id, userId);
  }
}
