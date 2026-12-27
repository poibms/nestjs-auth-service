import z from 'zod';

const secret = z
  .string()
  .refine((v) => !/\s/.test(v), 'must not contain whitespace')
  .refine(
    (v) => Buffer.byteLength(v, 'utf8') >= 32,
    'must be at least 32 bytes',
  );

const required = z.string().trim().min(1);

export const envSchema = z
  .object({
    DATABASE_URL: z.url(),
    BCRYPT_ROUNDS: z.coerce.number().int().min(12).max(15).default(12),
    REGISTRATION_CONFIRMATION_ENABLED: z.stringbool().default(false),
    REGISTRATION_CONFIRMATION_METHOD: z
      .enum(['otp', 'magic_link'])
      .default('otp'),
    CONFIRMATION_HMAC_SECRET: secret,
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

    //auth
    LOGIN_EMAIL_CONFIRMATION_ENABLED: z.stringbool().default(false),
    LOGIN_EMAIL_CONFIRMATION_METHOD: z
      .enum(['otp', 'magic_link'])
      .default('otp'),
    JWT_ACCESS_SECRET: secret,
    JWT_REFRESH_SECRET: secret,
    LOGIN_CHALLENGE_HMAC_KEY: secret,
    JWT_ISSUER: required,
    JWT_AUDIENCE: required,

    FRONTEND_ORIGIN: z
      // abort: zod 4 runs later checks even if .url() failed, and
      // new URL() would throw a TypeError instead of a ZodError
      .url({ abort: true })
      .refine((v) => new URL(v).origin === v, 'origin only, no path'),
    LOGIN_CONFIRM_URL: z.url(),
  })
  .superRefine((env, ctx) => {
    const keys = [
      'JWT_ACCESS_SECRET',
      'JWT_REFRESH_SECRET',
      'LOGIN_CHALLENGE_HMAC_KEY',
      'CONFIRMATION_HMAC_SECRET',
    ] as const;
    const seen = new Map<string, string>();
    for (const k of keys) {
      const prev = seen.get(env[k]);
      if (prev)
        ctx.addIssue({
          code: 'custom',
          path: [k],
          message: `must differ from ${prev}`,
        });
      else seen.set(env[k], k);
    }
  });

export type Env = z.infer<typeof envSchema>;
