import { createZodDto } from '#common/zod/create-zod-dto.js';
import z from 'zod';
import { registerSchema } from './register.dto.js';


export const LOGIN_PASSWORD_MAX_LENGTH = 1024;

export const loginSchema = z.strictObject({
  email: registerSchema.shape.email,
  password: z.string().min(1).max(LOGIN_PASSWORD_MAX_LENGTH).meta({
    example: 'secret123',
  }),
});

export class LoginDto extends createZodDto(loginSchema) {}
