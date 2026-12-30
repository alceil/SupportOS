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
  Query,
} from '@nestjs/common';
import { ApiParam, ApiTags } from '@nestjs/swagger';
import {
  type AssignableRole,
  changeRoleSchema,
  type InviteInput,
  inviteSchema,
  organizationInputSchema,
  type PageQuery,
  pageQuerySchema,
} from '@supportos/shared-types';
import { CurrentPrincipal, type Principal } from '../auth/auth.guard.js';
import { LimitByIp } from '../common/rate-limit.guard.js';
import { ApiZodBody, ApiZodQuery, ZodPipe } from '../common/zod.js';
import {
  CurrentOrganization,
  type OrganizationContext,
  RequirePermission,
} from './access.guard.js';
import { InvitationsService } from './invitations.service.js';
import { OrganizationsService } from './organizations.service.js';

@ApiTags('organizations')
@Controller('organizations')
export class OrganizationsController {
  constructor(private readonly organizations: OrganizationsService) {}

  @LimitByIp(20, 60 * 60)
  @Post()
  @ApiZodBody(organizationInputSchema)
  create(
    @CurrentPrincipal() principal: Principal,
    @Body(new ZodPipe(organizationInputSchema)) body: { name: string },
  ) {
    return this.organizations.create(principal.id, body.name);
  }
}

/** Everything here acts inside one organization, verified by OrganizationAccessGuard. */
@ApiTags('organizations')
@ApiParam({ name: 'organizationId', format: 'uuid' })
@Controller('organizations/:organizationId')
export class OrganizationController {
  constructor(
    private readonly organizations: OrganizationsService,
    private readonly invitations: InvitationsService,
  ) {}

  @RequirePermission('organization:read')
  @Get()
  get(@CurrentOrganization() ctx: OrganizationContext) {
    return this.organizations.get(ctx);
  }

  @RequirePermission('organization:update')
  @Patch()
  @ApiZodBody(organizationInputSchema)
  rename(
    @CurrentOrganization() ctx: OrganizationContext,
    @Body(new ZodPipe(organizationInputSchema)) body: { name: string },
  ) {
    return this.organizations.rename(ctx, body.name);
  }

  @RequirePermission('member:read')
  @Get('members')
  members(@CurrentOrganization() ctx: OrganizationContext) {
    return this.organizations.listMembers(ctx);
  }

  @RequirePermission('member:manage')
  @Patch('members/:memberId')
  @HttpCode(204)
  @ApiZodBody(changeRoleSchema)
  changeRole(
    @CurrentOrganization() ctx: OrganizationContext,
    @Param('memberId', ParseUUIDPipe) memberId: string,
    @Body(new ZodPipe(changeRoleSchema)) body: { role: AssignableRole },
  ) {
    return this.organizations.changeRole(ctx, memberId, body.role);
  }

  @RequirePermission('member:manage')
  @Delete('members/:memberId')
  @HttpCode(204)
  removeMember(
    @CurrentOrganization() ctx: OrganizationContext,
    @Param('memberId', ParseUUIDPipe) memberId: string,
  ) {
    return this.organizations.removeMember(ctx, memberId);
  }

  @RequirePermission('member:manage')
  @Get('invitations')
  listInvitations(@CurrentOrganization() ctx: OrganizationContext) {
    return this.invitations.list(ctx);
  }

  @RequirePermission('member:manage')
  @LimitByIp(100, 60 * 60)
  @Post('invitations')
  @ApiZodBody(inviteSchema)
  invite(
    @CurrentOrganization() ctx: OrganizationContext,
    @Body(new ZodPipe(inviteSchema)) body: InviteInput,
  ) {
    return this.invitations.create(ctx, body);
  }

  @RequirePermission('member:manage')
  @Delete('invitations/:invitationId')
  @HttpCode(204)
  revokeInvitation(
    @CurrentOrganization() ctx: OrganizationContext,
    @Param('invitationId', ParseUUIDPipe) invitationId: string,
  ) {
    return this.invitations.revoke(ctx, invitationId);
  }

  @RequirePermission('audit:read')
  @Get('audit-log')
  @ApiZodQuery(pageQuerySchema)
  auditLog(
    @CurrentOrganization() ctx: OrganizationContext,
    @Query(new ZodPipe(pageQuerySchema)) query: PageQuery,
  ) {
    return this.organizations.auditLog(ctx, query);
  }
}
