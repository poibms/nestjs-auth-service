import { resendLoginSchema } from './resend-login.dto.js';

const ATTEMPT_ID = '019a0000-0000-7000-8000-0000000000a1';

describe('resendLoginSchema', () => {
  it('accepts attemptId and lowercases it', () => {
    expect(
      resendLoginSchema.parse({ attemptId: ATTEMPT_ID.toUpperCase() }),
    ).toEqual({ attemptId: ATTEMPT_ID });
  });

  it.each([
    ['empty object', {}],
    ['not a uuid', { attemptId: 'not-a-uuid' }],
    ['extra field', { attemptId: ATTEMPT_ID, method: 'otp' }],
  ])('rejects body: %s', (_name, body) => {
    expect(resendLoginSchema.safeParse(body).success).toBe(false);
  });
});
