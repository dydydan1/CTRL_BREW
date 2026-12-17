import { describe, expect, it, vi } from 'vitest';
import nodemailer from 'nodemailer';
import { createMailerFromEnv, createSmtpMailer } from '../src/services/mailer.js';

const logger = () => ({ info: vi.fn(), error: vi.fn() });
const message = { to: 'ana@example.com', subject: 'Your code', text: 'Your code is 123456' };

describe('SMTP mailer', () => {
  it('hands the message to the transport with the shop as sender', async () => {
    const transporter = nodemailer.createTransport({ jsonTransport: true }); // builds the real message without sending it
    const spy = vi.spyOn(transporter, 'sendMail');
    await createSmtpMailer({ transporter, from: 'Top G <no-reply@topg.example>', logger: logger() }).send(message);
    expect(spy).toHaveBeenCalledWith({ from: 'Top G <no-reply@topg.example>', ...message });
    const info = await spy.mock.results[0].value;
    expect(JSON.parse(info.message)).toMatchObject({ subject: 'Your code', text: 'Your code is 123456', to: [{ address: 'ana@example.com' }] });
  });

  it('turns a send failure into a clean 502 and keeps the SMTP details out of the answer', async () => {
    const log = logger();
    const transporter = { sendMail: vi.fn().mockRejectedValue(new Error('535 Authentication failed for smtp-user secret-host.example')) };
    const error = await createSmtpMailer({ transporter, from: 'x@y.z', logger: log }).send(message).catch((e) => e);
    expect(error).toMatchObject({ statusCode: 502, code: 'EMAIL_UNAVAILABLE' });
    expect(error.message).not.toMatch(/535|secret-host|smtp-user/);
    expect(log.error).toHaveBeenCalled();
  });
});

describe('mailer from settings', () => {
  it('uses the log mailer unless smtp is chosen', () => {
    const log = logger();
    const mailer = createMailerFromEnv({ EMAIL_TRANSPORT: 'log' }, log);
    expect(mailer.send).toBeTypeOf('function');
    return mailer.send(message).then(() => expect(log.info).toHaveBeenCalled());
  });

  it('builds an smtp mailer from the smtp settings', () => {
    const mailer = createMailerFromEnv({
      EMAIL_TRANSPORT: 'smtp', SMTP_HOST: 'smtp.example.com', SMTP_PORT: 587, SMTP_SECURE: false, SMTP_USER: 'u', SMTP_PASSWORD: 'p', EMAIL_FROM: 'a@b.c',
    }, logger());
    expect(mailer.send).toBeTypeOf('function');
  });
});

