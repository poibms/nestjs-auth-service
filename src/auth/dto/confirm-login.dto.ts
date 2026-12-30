import z from 'zod';

export const attemptIdSchema = z.uuid().toLowerCase();

const otpSchema = z
  .strictObject({
    attemptId: attemptIdSchema,
    code: z.string().regex(/^\d{6}$/),
  })
  .transform(({ attemptId, code }) => ({
    method: 'otp' as const,
    attemptId,
    secret: code,
  }));

const tokenSchema = z
  .string()
  .regex(/^[^.]+\.[A-Za-z0-9_-]{43}$/)
  .transform((token) => {
    const [attemptId, secret] = token.split('.');
    return { attemptId, secret };
  })
  .pipe(z.object({ attemptId: attemptIdSchema, secret: z.string() }));

const magicLinkSchema = z
  .strictObject({ token: tokenSchema })
  .transform(({ token }) => ({ method: 'magic_link' as const, ...token }));

export const confirmLoginSchema = z.union([otpSchema, magicLinkSchema]);

export type ConfirmLogin = z.infer<typeof confirmLoginSchema>;
