import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const sendMail = jest.fn();
jest.mock('nodemailer', () => ({ __esModule: true, default: { createTransport: () => ({ sendMail, close: jest.fn() }) } }));

const settings: { NODE_ENV: string; MAIL_MODE: string; SMTP_URL: string; MAIL_FROM: string } = {
  NODE_ENV: 'development',
  MAIL_MODE: 'smtp',
  SMTP_URL: 'smtps://user:key@smtp.invalid:465',
  MAIL_FROM: 'ReliefLedger <sender@example.org>',
};
let storage = '';
jest.mock('../config/env', () => ({ env: () => settings, storageRoot: () => storage }));

import { isReservedTestAddress, Mailer } from './mailer';

const message = (to: string) => ({ to, subject: 'Your ReliefLedger application code', text: 'Your code is 123456.' });

describe('isReservedTestAddress', () => {
  it.each(['a@example.org', 'a@example.com', 'a@example.net', 'farida.noori@hkrc.example', 'a@app.test', 'a@x.invalid', 'a@localhost'])(
    'treats %s as a test address',
    (address) => expect(isReservedTestAddress(address)).toBe(true),
  );

  it.each(['someone@gmail.com', 'a@example.org.af', 'a@myexample.org', 'a@testing.af', 'a@ngo.org'])('sends to %s', (address) =>
    expect(isReservedTestAddress(address)).toBe(false),
  );
});

describe('Mailer in smtp mode', () => {
  beforeEach(() => {
    storage = mkdtempSync(path.join(os.tmpdir(), 'rl-mail-'));
    sendMail.mockReset().mockResolvedValue({});
    settings.NODE_ENV = 'development';
  });
  afterEach(() => rmSync(storage, { recursive: true, force: true }));

  const devMail = () => {
    const dir = path.join(storage, 'dev-mail');
    try {
      return readdirSync(dir).map((f) => readFileSync(path.join(dir, f), 'utf8'));
    } catch {
      return [];
    }
  };

  it('delivers a real address through SMTP and writes no local copy', async () => {
    await new Mailer().send(message('someone@gmail.com'));
    expect(sendMail).toHaveBeenCalledTimes(1);
    expect(sendMail.mock.calls[0][0]).toMatchObject({ to: 'someone@gmail.com', from: settings.MAIL_FROM });
    expect(devMail()).toEqual([]);
  });

  it('in development, writes mail for a test domain to dev-mail instead of sending it', async () => {
    await new Mailer().send(message('e2e-join-abc-a@example.org'));
    expect(sendMail).not.toHaveBeenCalled();
    const files = devMail();
    expect(files).toHaveLength(1);
    expect(files[0]).toContain('To: e2e-join-abc-a@example.org');
    expect(files[0]).toContain('123456');
  });

  it('outside development, drops mail for a test domain without sending or storing it', async () => {
    settings.NODE_ENV = 'production';
    await new Mailer().send(message('farida.noori@hkrc.example'));
    expect(sendMail).not.toHaveBeenCalled();
    expect(devMail()).toEqual([]);
  });
});
