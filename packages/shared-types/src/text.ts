import { z } from 'zod';

/** Text a person typed. PostgreSQL cannot store NUL characters, so they are refused here. */
export const textSchema = (max: number, required = 'Required') =>
  z
    .string()
    .trim()
    .min(1, required)
    .max(max)
    .refine((value) => !value.includes('\0'), 'Contains a character that is not allowed');
