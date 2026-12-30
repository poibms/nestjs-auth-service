import { LOGIN_CHALLENGE_TTL_SECONDS } from './login.constants.js';
import {
  confirmButton,
  fallbackLink,
  otpCode,
  paragraph,
  renderLayout,
} from '../../mailer/templates/layout.js';
import { MailContent } from '../../mailer/mail-message.js';

const LOGIN_CHALLENGE_TTL_MINUTES = LOGIN_CHALLENGE_TTL_SECONDS / 60;

const EXPIRES_TEXT = `It expires in ${LOGIN_CHALLENGE_TTL_MINUTES} minutes.`;
const NOT_YOU_TEXT =
  "If you didn't try to sign in, change your password: someone else may know it.";

export function generateLoginOtpMail(code: string): MailContent {
  const subject = 'Your sign-in code';
  const intro = 'Use this code to sign in to your account:';

  const content = [
    paragraph(intro),
    otpCode(code),
    paragraph(EXPIRES_TEXT),
    paragraph(NOT_YOU_TEXT, '#6b7280'),
  ].join('\n');

  return {
    subject,
    text: `${intro} ${code}\n\n${EXPIRES_TEXT}\n\n${NOT_YOU_TEXT}`,
    html: renderLayout({
      title: 'Confirm your sign-in',
      preheader: `Your sign-in code: ${code}`,
      content,
    }),
  };
}

export function generateLoginMagicLinkMail(
  secret: string,
  attemptId: string,
  confirmUrl: string,
): MailContent {
  const url = new URL(confirmUrl);
  url.hash = new URLSearchParams({
    token: `${attemptId}.${secret}`,
  }).toString();
  const link = url.toString();

  const subject = 'Confirm your sign-in';
  const intro = 'Click the button below to sign in to your account.';
  const linkExpiresText = `The link expires in ${LOGIN_CHALLENGE_TTL_MINUTES} minutes.`;

  const content = [
    paragraph(intro),
    confirmButton(link, 'Sign in'),
    paragraph(linkExpiresText),
    fallbackLink(link),
    paragraph(NOT_YOU_TEXT, '#6b7280'),
  ].join('\n');

  return {
    subject,
    text: `${intro}\n\n${link}\n\n${linkExpiresText}\n\n${NOT_YOU_TEXT}`,
    html: renderLayout({
      title: 'Confirm your sign-in',
      preheader: 'Use this link to finish signing in.',
      content,
    }),
  };
}
