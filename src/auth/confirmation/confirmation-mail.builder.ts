import { CONFIRMATION_TTL_SECONDS } from './confirmation.constants.js';
import {
  confirmButton,
  fallbackLink,
  otpCode,
  paragraph,
  renderLayout,
} from '../../mailer/templates/layout.js';
import { MailContent } from '../../mailer/mail-message.js';

const CONFIRMATION_TTL_MINUTES = CONFIRMATION_TTL_SECONDS / 60;

const EXPIRES_TEXT = `It expires in ${CONFIRMATION_TTL_MINUTES} minutes.`;
const IGNORE_TEXT = "If you didn't sign up, you can safely ignore this email.";

export function generateOtpMail(code: string): MailContent {
  const subject = 'Your confirmation code';
  const intro = 'Use this code to confirm your email address:';

  const content = [
    paragraph(intro),
    otpCode(code),
    paragraph(EXPIRES_TEXT),
    paragraph(IGNORE_TEXT, '#6b7280'),
  ].join('\n');

  return {
    subject,
    text: `${intro} ${code}\n\n${EXPIRES_TEXT}\n\n${IGNORE_TEXT}`,
    html: renderLayout({
      title: 'Confirm your email',
      preheader: `Your confirmation code: ${code}`,
      content,
    }),
  };
}

export function generateMagicLinkMail(
  token: string,
  confirmUrl: string,
): MailContent {
  const url = new URL(confirmUrl);
  url.searchParams.set('token', token);
  const link = url.toString();

  const subject = 'Confirm your email';
  const intro = 'Click the button below to confirm your email address.';
  const linkExpiresText = `The link expires in ${CONFIRMATION_TTL_MINUTES} minutes.`;

  const content = [
    paragraph(intro),
    confirmButton(link, 'Confirm email'),
    paragraph(linkExpiresText),
    fallbackLink(link),
    paragraph(IGNORE_TEXT, '#6b7280'),
  ].join('\n');

  return {
    subject,
    text: `${intro}\n\n${link}\n\n${linkExpiresText}\n\n${IGNORE_TEXT}`,
    html: renderLayout({
      title: 'Confirm your email',
      preheader: 'Confirm your email to finish signing up.',
      content,
    }),
  };
}
