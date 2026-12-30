import {
  generateLoginMagicLinkMail,
  generateLoginOtpMail,
} from './login-mail.builder.js';
import { MailContent } from '../../mailer/mail-message.js';

const confirmUrl = 'http://localhost:5173/confirm-login';

describe('login mail builder', () => {
  describe.each<[string, () => MailContent]>([
    ['otp', () => generateLoginOtpMail('123456')],
    [
      'magic link',
      () => generateLoginMagicLinkMail('secret', 'id', confirmUrl),
    ],
  ])('%s mail', (_method, build) => {
    it('states the lifetime in text and html', () => {
      const { text, html } = build();

      expect(text).toContain('expires in 10 minutes');
      expect(html).toContain('expires in 10 minutes');
    });

    it('advises to change the password if the sign-in is unexpected', () => {
      const { text, html } = build();

      expect(text).toContain('change your password');
      expect(html).toContain('change your password');
    });

    it('does not reuse registration wording', () => {
      const { subject, text, html } = build();
      // The layout footer legitimately mentions signing up.
      const htmlWithoutFooter = html.replace(
        'this address was used to sign up for Auth Service',
        '',
      );

      for (const part of [subject, text, htmlWithoutFooter]) {
        expect(part).not.toMatch(/sign(ing)? up|confirm your email/i);
      }
    });
  });

  it('puts the otp code into text and html', () => {
    const { text, html } = generateLoginOtpMail('123456');

    expect(text).toContain('123456');
    expect(html).toContain('>123456</p>');
  });

  describe('magic link url', () => {
    it('is in the text, the button and the fallback link', () => {
      const { text, html } = generateLoginMagicLinkMail(
        'secret',
        'id',
        confirmUrl,
      );
      const link = `${confirmUrl}#token=id.secret`;

      expect(text).toContain(link);
      expect(html.split(`href="${link}"`)).toHaveLength(3);
      expect(html).toContain(`>${link}</a>`);
    });

    it('keeps existing query params and is escaped once in html', () => {
      const { text, html } = generateLoginMagicLinkMail(
        'secret',
        'id',
        `${confirmUrl}?lang=ru&theme=dark`,
      );

      expect(text).toContain(
        `${confirmUrl}?lang=ru&theme=dark#token=id.secret`,
      );
      expect(html).toContain(
        `href="${confirmUrl}?lang=ru&amp;theme=dark#token=id.secret"`,
      );
      expect(html).not.toContain('&amp;amp;');
    });

    it('keeps the token out of the part sent to the server', () => {
      const { text } = generateLoginMagicLinkMail('secret', 'id', confirmUrl);
      const url = new URL(/http\S+/.exec(text)?.[0] ?? '');

      expect(url.search).toBe('');
      expect(url.hash).toBe('#token=id.secret');
    });

    it('url-encodes the token', () => {
      const { text } = generateLoginMagicLinkMail('a+b/c=', 'id', confirmUrl);

      expect(text).toContain(`${confirmUrl}#token=id.a%2Bb%2Fc%3D`);
    });
  });
});
