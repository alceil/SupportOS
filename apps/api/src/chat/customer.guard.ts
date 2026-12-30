import {
  applyDecorators,
  type CanActivate,
  createParamDecorator,
  type ExecutionContext,
  Injectable,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth } from '@nestjs/swagger';
import { Public } from '@supportos/platform';
import type { Request } from 'express';
import { IgnoresCookies } from '../common/origin.guard.js';
import { type CustomerContext, CustomerSessionsService } from './customer-sessions.service.js';

type CustomerRequest = Request & { customer?: CustomerContext };

@Injectable()
export class CustomerGuard implements CanActivate {
  constructor(private readonly sessions: CustomerSessionsService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<CustomerRequest>();
    const token = request.headers.authorization?.match(/^Bearer (\S{1,200})$/)?.[1];
    const customer = token ? await this.sessions.find(token) : null;
    if (!customer) {
      throw new UnauthorizedException({
        code: 'NOT_AUTHENTICATED',
        message: 'This chat has ended. Start a new one.',
      });
    }
    request.customer = customer;
    return true;
  }
}

/** For the widget, which any site may embed: open to all, and blind to cookies. */
export const WidgetRoute = () => applyDecorators(Public(), IgnoresCookies());

/** A widget route that needs a customer's token instead of a team member's session. */
export const CustomerRoute = () =>
  applyDecorators(WidgetRoute(), UseGuards(CustomerGuard), ApiBearerAuth());

export const CurrentCustomer = createParamDecorator((_: unknown, context: ExecutionContext) => {
  const { customer } = context.switchToHttp().getRequest<CustomerRequest>();
  if (!customer) throw new Error('CurrentCustomer needs a @CustomerRoute()');
  return customer;
});
