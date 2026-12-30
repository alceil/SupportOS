import { ConflictException, NotFoundException } from '@nestjs/common';

export const notFound = (what: string) =>
  new NotFoundException({ code: 'NOT_FOUND', message: `${what} not found.` });

export const conflict = (code: string, message: string) => new ConflictException({ code, message });
