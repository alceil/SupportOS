import {
  applyDecorators,
  BadRequestException,
  Injectable,
  type PipeTransform,
} from '@nestjs/common';
import { ApiBody, ApiQuery } from '@nestjs/swagger';
import { z } from 'zod';

/** Validates one input. The result holds only declared fields; anything extra is dropped. */
@Injectable()
export class ZodPipe<T extends z.ZodType> implements PipeTransform<unknown, z.infer<T>> {
  constructor(private readonly schema: T) {}

  transform(value: unknown): z.infer<T> {
    const result = this.schema.safeParse(value);
    if (result.success) return result.data;
    throw new BadRequestException({
      code: 'VALIDATION_FAILED',
      message: 'Some fields are not valid.',
      issues: result.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
    });
  }
}

type BodySchema = Extract<Parameters<typeof ApiBody>[0], { schema: unknown }>['schema'];

/** Documents a request body in OpenAPI from the schema that validates it. */
export const ApiZodBody = (schema: z.ZodType) =>
  ApiBody({
    schema: z.toJSONSchema(schema, { io: 'input', target: 'openapi-3.0' }) as BodySchema,
  });

/** The same for optional query parameters. */
export const ApiZodQuery = (schema: z.ZodObject) =>
  applyDecorators(
    ...Object.entries(schema.shape).map(([name, field]) =>
      ApiQuery({
        name,
        required: false,
        schema: z.toJSONSchema(field, { io: 'input', target: 'openapi-3.0' }) as BodySchema,
      }),
    ),
  );
