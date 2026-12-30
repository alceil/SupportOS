import { Body, Controller, Get, Injectable, Put } from '@nestjs/common';
import { ApiParam, ApiTags } from '@nestjs/swagger';
import { PrismaService } from '@supportos/database';
import { chatSettingsSchema } from '@supportos/shared-types';
import { AuditService } from '../audit/audit.service.js';
import { ApiZodBody, ZodPipe } from '../common/zod.js';
import {
  CurrentOrganization,
  type OrganizationContext,
  RequirePermission,
} from '../organizations/access.guard.js';

@Injectable()
export class ChatSettingsService {
  constructor(
    private readonly db: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async get({ organizationId }: OrganizationContext) {
    const { chatEnabled } = await this.db.asTenant(organizationId, (tx) =>
      tx.organization.findUniqueOrThrow({ where: { id: organizationId } }),
    );
    return { enabled: chatEnabled };
  }

  /** Off also ends access for customers who are chatting; their history is kept. */
  async set({ organizationId, userId }: OrganizationContext, enabled: boolean) {
    await this.db.asTenant(organizationId, async (tx) => {
      const { count } = await tx.organization.updateMany({
        where: { id: organizationId, chatEnabled: !enabled },
        data: { chatEnabled: enabled },
      });
      if (count === 0) return;
      await this.audit.record(tx, {
        action: enabled ? 'chat.enabled' : 'chat.disabled',
        organizationId,
        actorUserId: userId,
      });
    });
    return { enabled };
  }
}

@ApiTags('chat')
@ApiParam({ name: 'organizationId', format: 'uuid' })
@Controller('organizations/:organizationId/chat-settings')
export class ChatSettingsController {
  constructor(private readonly settings: ChatSettingsService) {}

  @RequirePermission('organization:read')
  @Get()
  get(@CurrentOrganization() ctx: OrganizationContext) {
    return this.settings.get(ctx);
  }

  @RequirePermission('organization:update')
  @Put()
  @ApiZodBody(chatSettingsSchema)
  set(
    @CurrentOrganization() ctx: OrganizationContext,
    @Body(new ZodPipe(chatSettingsSchema)) body: { enabled: boolean },
  ) {
    return this.settings.set(ctx, body.enabled);
  }
}
