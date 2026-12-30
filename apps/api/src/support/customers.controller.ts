import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { ApiParam, ApiTags } from '@nestjs/swagger';
import {
  type CreateCustomerInput,
  createCustomerSchema,
  type CustomerQuery,
  customerQuerySchema,
  type UpdateCustomerInput,
  updateCustomerSchema,
} from '@supportos/shared-types';
import { ApiZodBody, ApiZodQuery, ZodPipe } from '../common/zod.js';
import {
  CurrentOrganization,
  type OrganizationContext,
  RequirePermission,
} from '../organizations/access.guard.js';
import { CustomersService } from './customers.service.js';

@ApiTags('customers')
@ApiParam({ name: 'organizationId', format: 'uuid' })
@Controller('organizations/:organizationId/customers')
export class CustomersController {
  constructor(private readonly customers: CustomersService) {}

  @RequirePermission('customer:read')
  @Get()
  @ApiZodQuery(customerQuerySchema)
  list(
    @CurrentOrganization() ctx: OrganizationContext,
    @Query(new ZodPipe(customerQuerySchema)) query: CustomerQuery,
  ) {
    return this.customers.list(ctx, query);
  }

  @RequirePermission('customer:write')
  @Post()
  @ApiZodBody(createCustomerSchema)
  create(
    @CurrentOrganization() ctx: OrganizationContext,
    @Body(new ZodPipe(createCustomerSchema)) body: CreateCustomerInput,
  ) {
    return this.customers.create(ctx, body);
  }

  @RequirePermission('customer:read')
  @Get(':customerId')
  get(
    @CurrentOrganization() ctx: OrganizationContext,
    @Param('customerId', ParseUUIDPipe) id: string,
  ) {
    return this.customers.get(ctx, id);
  }

  @RequirePermission('customer:write')
  @Patch(':customerId')
  @ApiZodBody(updateCustomerSchema)
  update(
    @CurrentOrganization() ctx: OrganizationContext,
    @Param('customerId', ParseUUIDPipe) id: string,
    @Body(new ZodPipe(updateCustomerSchema)) body: UpdateCustomerInput,
  ) {
    return this.customers.update(ctx, id, body);
  }
}
