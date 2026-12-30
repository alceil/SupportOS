import {
  type CanActivate,
  createParamDecorator,
  type ExecutionContext,
  ForbiddenException,
  Injectable,
  NotFoundException,
  SetMetadata,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { PrismaService } from '@supportos/database';
import { hasPermission, type Permission, type Role } from '@supportos/shared-types';
import { z } from 'zod';
import type { AuthenticatedRequest } from '../auth/auth.guard.js';

const PERMISSION = 'supportos:permission';

/** Required on every route with an :organizationId parameter. */
export const RequirePermission = (permission: Permission) => SetMetadata(PERMISSION, permission);

/** Proof that the caller belongs to the organization. Services take this, not a bare ID. */
export interface OrganizationContext {
  organizationId: string;
  userId: string;
  role: Role;
}

export async function findMembership(
  db: PrismaService,
  organizationId: string,
  userId: string,
): Promise<OrganizationContext | null> {
  const member = await db.asUser(userId, (tx) =>
    tx.organizationMember.findFirst({ where: { organizationId, userId } }),
  );
  return member && { organizationId, userId, role: member.role };
}

type OrganizationRequest = AuthenticatedRequest & { organization?: OrganizationContext };

/**
 * Turns the untrusted :organizationId in the URL into a verified OrganizationContext.
 * Applied globally, so a new organization route is protected without opting in.
 */
@Injectable()
export class OrganizationAccessGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly db: PrismaService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<OrganizationRequest>();
    const { organizationId } = request.params;
    if (organizationId === undefined) return true;

    const permission = this.reflector.getAllAndOverride<Permission | undefined>(PERMISSION, [
      context.getHandler(),
      context.getClass(),
    ]);
    const { principal } = request;
    if (!permission || !principal) {
      throw new Error(`${context.getClass().name}.${context.getHandler().name} lacks a permission`);
    }

    const membership = z.uuid().safeParse(organizationId).success
      ? await findMembership(this.db, String(organizationId), principal.id)
      : null;
    // 404 and not 403: outsiders should not learn which organizations exist.
    if (!membership) {
      throw new NotFoundException({ code: 'NOT_FOUND', message: 'Organization not found.' });
    }
    if (!hasPermission(membership.role, permission)) {
      throw new ForbiddenException({
        code: 'PERMISSION_DENIED',
        message: 'Your role does not allow this.',
      });
    }
    request.organization = membership;
    return true;
  }
}

export const CurrentOrganization = createParamDecorator((_: unknown, context: ExecutionContext) => {
  const { organization } = context.switchToHttp().getRequest<OrganizationRequest>();
  if (!organization) throw new Error('CurrentOrganization needs an :organizationId route');
  return organization;
});
