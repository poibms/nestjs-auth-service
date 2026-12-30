import { randomBytes } from 'node:crypto';
import z from 'zod';
import { confirmLoginSchema } from './confirm-login.dto.js';

const ATTEMPT_ID = '019a0000-0000-7000-8000-0000000000a1';
const SECRET = randomBytes(32).toString('base64url');
const TOKEN = `${ATTEMPT_ID}.${SECRET}`;

const accepts = (input: unknown) => confirmLoginSchema.safeParse(input).success;

describe('confirmLoginSchema', () => {
  describe('otp', () => {
    it('returns method, attemptId and the code as secret', () => {
      expect(
        confirmLoginSchema.parse({ attemptId: ATTEMPT_ID, code: '123456' }),
      ).toEqual({ method: 'otp', attemptId: ATTEMPT_ID, secret: '123456' });
    });

    it('keeps leading zeros', () => {
      const result = confirmLoginSchema.parse({
        attemptId: ATTEMPT_ID,
        code: '012345',
      });

      expect(result.secret).toBe('012345');
    });

    it('lowercases attemptId', () => {
      const result = confirmLoginSchema.parse({
        attemptId: ATTEMPT_ID.toUpperCase(),
        code: '123456',
      });

      expect(result.attemptId).toBe(ATTEMPT_ID);
    });

    it.each([
      ['5 digits', '12345'],
      ['7 digits', '1234567'],
      ['letters', '12345a'],
      ['surrounding spaces', ' 123456 '],
      ['a trailing newline', '123456\n'],
      ['a number instead of a string', 123456],
      ['an empty string', ''],
    ])('rejects code: %s', (_name, code) => {
      expect(accepts({ attemptId: ATTEMPT_ID, code })).toBe(false);
    });

    it('rejects attemptId that is not a uuid', () => {
      expect(accepts({ attemptId: 'not-a-uuid', code: '123456' })).toBe(false);
    });
  });

  describe('magic link', () => {
    it('splits the token into attemptId and secret', () => {
      expect(confirmLoginSchema.parse({ token: TOKEN })).toEqual({
        method: 'magic_link',
        attemptId: ATTEMPT_ID,
        secret: SECRET,
      });
    });

    it('lowercases attemptId but not the secret', () => {
      const secret = 'aB'.repeat(21) + 'c';

      expect(
        confirmLoginSchema.parse({
          token: `${ATTEMPT_ID.toUpperCase()}.${secret}`,
        }),
      ).toMatchObject({ attemptId: ATTEMPT_ID, secret });
    });

    it.each([
      ['no attemptId (registration format)', SECRET],
      ['no dot', `${ATTEMPT_ID}${SECRET}`],
      ['two dots', `${TOKEN}.${SECRET}`],
      ['attemptId is not a uuid', `not-a-uuid.${SECRET}`],
      ['empty attemptId', `.${SECRET}`],
      ['empty secret', `${ATTEMPT_ID}.`],
      ['42-character secret', TOKEN.slice(0, -1)],
      ['44-character secret', `${TOKEN}a`],
      ['not base64url', `${ATTEMPT_ID}.${'+'.repeat(43)}`],
    ])('rejects token: %s', (_name, token) => {
      expect(accepts({ token })).toBe(false);
    });
  });

  it.each([
    ['empty object', {}],
    ['attemptId only', { attemptId: ATTEMPT_ID }],
    ['code only', { code: '123456' }],
    ['code and token', { attemptId: ATTEMPT_ID, code: '123456', token: TOKEN }],
    [
      'extra field with a code',
      { attemptId: ATTEMPT_ID, code: '123456', x: 1 },
    ],
    ['extra field with a token', { token: TOKEN, x: 1 }],
  ])('rejects body: %s', (_name, body) => {
    expect(accepts(body)).toBe(false);
  });

  it('can be described as JSON Schema for Swagger', () => {
    expect(() =>
      z.toJSONSchema(confirmLoginSchema, { io: 'input' }),
    ).not.toThrow();
  });
});
