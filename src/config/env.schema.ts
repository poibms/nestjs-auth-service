import z from 'zod';

export const envSchema = z.object({
  DATABASE_URL: z.url(),
  BCRYPT_ROUNDS: z.coerce.number().int().min(12).max(15).default(12),
  REGISTRATION_CONFIRMATION_ENABLED: z.stringbool().default(false),
  REGISTRATION_CONFIRMATION_METHOD: z
    .enum(['otp', 'magic_link'])
    .default('otp'),
  CONFIRMATION_HMAC_SECRET: z.string().min(32),
  REGISTRATION_CONFIRM_URL: z.url(),
  SMTP_HOST: z.string(),
  SMTP_PORT: z.coerce.number().int().default(1025),
  MAIL_FROM: z.email(),
  AUTH_RATE_TTL_MS: z.coerce.number().int().positive().default(60_000),
  AUTH_RATE_LIMIT: z.coerce.number().int().positive().default(10),
  RBAC_BOOTSTRAP_ADMIN_USER_ID: z.preprocess(
    (v) => (v === '' ? undefined : v),
    z.uuid().optional(),
  ),
});

export type Env = z.infer<typeof envSchema>;
