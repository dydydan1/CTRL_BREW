import nodemailer from 'nodemailer';
import { AppError } from '../utils/AppError.js';

// Development mailer: writes each email to the log so codes can be copied from the terminal.
// shortcut: no real delivery; replace with the chosen provider's transport before production (env.js blocks 'log' there).
export function createLogMailer(logger) {
  return {
    async send({ to, subject, text }) {
      logger.info({ email: { to, subject } }, `Email (not sent, EMAIL_TRANSPORT=log):\n${text}`);
    },
  };
}

// Real delivery over SMTP, which every email service offers (Resend, SendGrid, Gmail, Mailgun...).
// `transporter` is a nodemailer transport, so tests can pass a fake one. A failed send becomes a clean 502
// and the SMTP details stay in the log, never in the response.
export function createSmtpMailer({ transporter, from, logger }) {
  return {
    async send({ to, subject, text }) {
      try {
        await transporter.sendMail({ from, to, subject, text });
      } catch (error) {
        logger.error({ err: error, email: { to, subject } }, 'Email could not be sent');
        throw new AppError(502, 'EMAIL_UNAVAILABLE', 'We could not send the email right now. Please try again in a moment.');
      }
    },
  };
}

export function createMailerFromEnv(env, logger) {
  if (env.EMAIL_TRANSPORT !== 'smtp') return createLogMailer(logger);
  const transporter = nodemailer.createTransport({
    host: env.SMTP_HOST,
    port: env.SMTP_PORT,
    secure: env.SMTP_SECURE,
    auth: { user: env.SMTP_USER, pass: env.SMTP_PASSWORD },
    // Mail is sent inside a database transaction, so never wait long for a slow server.
    connectionTimeout: 10_000, greetingTimeout: 10_000, socketTimeout: 15_000,
  });
  return createSmtpMailer({ transporter, from: env.EMAIL_FROM, logger });
}
