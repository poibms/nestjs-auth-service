import z from 'zod';
import { attemptIdSchema } from './confirm-login.dto.js';

export const resendLoginSchema = z.strictObject({ attemptId: attemptIdSchema });

export type ResendLogin = z.infer<typeof resendLoginSchema>;
