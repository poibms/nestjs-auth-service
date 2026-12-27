import { LOGIN_PASSWORD_MAX_LENGTH, LoginDto } from './login.dto.js';

const VALID_EMAIL = 'user@example.com';
const VALID_PASSWORD = 'secret123';

function parse(input: unknown) {
  return LoginDto.schema.safeParse(input);
}

function failedPaths(input: unknown) {
  const result = parse(input);
  expect(result.success).toBe(false);
  return result.error?.issues.map((issue) => issue.path);
}

describe('LoginDto schema', () => {
  it('normalizes email and keeps password as is', () => {
    const result = parse({ email: ' A@B.com ', password: '  pass  ' });

    expect(result.success).toBe(true);
    expect(result.data).toEqual({ email: 'a@b.com', password: '  pass  ' });
  });

  describe('password', () => {
    it.each([
      // registration policy (min 8, letter, digit) must not apply to login
      ['a single character', 'a'],
      ['no digit', 'secretsecret'],
      ['no letter', '12345678'],
      // > 72 bytes is rejected by the service with 401, not here with 400
      ['more than 72 bytes', 'я'.repeat(35) + '12a'],
      ['max length', 'a'.repeat(LOGIN_PASSWORD_MAX_LENGTH)],
    ])('accepts password with %s', (_case, password) => {
      expect(parse({ email: VALID_EMAIL, password }).success).toBe(true);
    });

    it.each([
      ['empty', ''],
      ['longer than max length', 'a'.repeat(LOGIN_PASSWORD_MAX_LENGTH + 1)],
      ['not a string', 12345678],
    ])('rejects %s password', (_case, password) => {
      expect(failedPaths({ email: VALID_EMAIL, password })).toEqual([
        ['password'],
      ]);
    });
  });

  describe('email', () => {
    it.each([
      ['malformed', 'nope'],
      ['empty', ''],
      ['not a string', 42],
    ])('rejects %s email', (_case, email) => {
      expect(failedPaths({ email, password: VALID_PASSWORD })).toEqual([
        ['email'],
      ]);
    });
  });

  describe('object shape', () => {
    it('rejects unknown fields', () => {
      const result = parse({
        email: VALID_EMAIL,
        password: VALID_PASSWORD,
        rememberMe: true,
      });

      expect(result.success).toBe(false);
      expect(result.error?.issues[0]?.code).toBe('unrecognized_keys');
    });

    it.each([
      ['email', { password: VALID_PASSWORD }],
      ['password', { email: VALID_EMAIL }],
    ])('rejects missing %s', (field, input) => {
      expect(failedPaths(input)).toEqual([[field]]);
    });
  });
});
