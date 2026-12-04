import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import nodemailer, { type Transporter } from 'nodemailer';
import { env, storageRoot } from '../config/env';
import { randomToken } from '../common/ids';
import { ApiError } from '../common/problem';

export interface MailMessage {
  to: string;
  subject: string;
  text: string;
}

export interface SentMail extends MailMessage {
  at: Date;
}

/** Header values are one line: control characters and line breaks become spaces (SEC-27). */
export function oneLine(s: string, max = 200): string {
  return s
    .replace(/[\u0000-\u001f\u007f\u0085\u2028\u2029]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

const EMAIL_RE = /^[^\s@<>()",;:\\[\]]+@[^\s@<>()",;:\\[\]]+$/;

/**
 * Domains reserved for tests and documentation (RFC 2606, RFC 6761). Nobody can receive mail there,
 * so real delivery would only bounce and hurt the sender's reputation. The seeded dev accounts and
 * the e2e applicants use them.
 */
const RESERVED_DOMAIN_RE = /(^|\.)(example|test|invalid|localhost)$|(^|\.)example\.(com|org|net)$/i;

export function isReservedTestAddress(address: string): boolean {
  const at = address.lastIndexOf('@');
  return at > 0 && RESERVED_DOMAIN_RE.test(address.slice(at + 1));
}
const SMTP_TIMEOUT_MS = 15_000;

/**
 * Mail delivery.
 * - smtp: real delivery through SMTP_URL (required in production). Mail to a reserved test domain is
 *   never sent: in development it goes to storage/dev-mail/ as in dev-file, elsewhere it is dropped.
 * - dev-file: writes each message to storage/dev-mail/ with mode 0600 (development only).
 * - memory: keeps messages in `outbox` (tests only).
 * - disabled: drops the message and logs that it was not sent (no content, no codes).
 * Never called inside a database transaction.
 */
@Injectable()
export class Mailer implements OnModuleDestroy {
  private readonly log = new Logger('Mailer');
  private transport: Transporter | null = null;
  /** MAIL_MODE=memory only. */
  readonly outbox: SentMail[] = [];

  async send(msg: MailMessage): Promise<void> {
    const to = msg.to.trim();
    if (!EMAIL_RE.test(to)) throw new Error('Refusing to send mail to an invalid address');
    const clean: MailMessage = { to, subject: oneLine(msg.subject), text: msg.text };
    const e = env();
    switch (e.MAIL_MODE) {
      case 'disabled':
        this.log.warn('Mail delivery is not configured; message not sent');
        return;
      case 'memory':
        this.outbox.push({ ...clean, at: new Date() });
        return;
      case 'dev-file':
        await this.writeDevFile(clean);
        return;
      case 'smtp': {
        if (isReservedTestAddress(clean.to)) {
          if (e.NODE_ENV === 'development') await this.writeDevFile(clean);
          else this.log.warn('Not sending mail to a reserved test domain');
          return;
        }
        try {
          await this.smtp().sendMail({ from: e.MAIL_FROM, to: clean.to, subject: clean.subject, text: clean.text });
        } catch (err) {
          // The provider's message can carry addresses; log the class of error only.
          this.log.error(`SMTP delivery failed (${(err as { code?: string }).code ?? 'error'})`);
          throw new ApiError('unavailable', { detail: 'We could not send the e-mail just now. Try again in a few minutes.' });
        }
        return;
      }
    }
  }

  /** Last message to an address (tests, MAIL_MODE=memory). */
  lastTo(address: string): SentMail | undefined {
    const a = address.toLowerCase();
    for (let i = this.outbox.length - 1; i >= 0; i--) if (this.outbox[i]!.to.toLowerCase() === a) return this.outbox[i];
    return undefined;
  }

  private async writeDevFile(msg: MailMessage): Promise<void> {
    const dir = path.join(storageRoot(), 'dev-mail');
    await mkdir(dir, { recursive: true, mode: 0o700 });
    const file = path.join(dir, `${new Date().toISOString().replace(/[:.]/g, '-')}-${randomToken(4)}.txt`);
    await writeFile(file, `To: ${msg.to}\nSubject: ${msg.subject}\n\n${msg.text}\n`, { mode: 0o600 });
  }

  private smtp(): Transporter {
    if (!this.transport) {
      const url = env().SMTP_URL;
      if (!url) throw new Error('SMTP_URL is not set');
      this.transport = nodemailer.createTransport({
        url,
        connectionTimeout: SMTP_TIMEOUT_MS,
        greetingTimeout: SMTP_TIMEOUT_MS,
        socketTimeout: SMTP_TIMEOUT_MS,
        disableFileAccess: true,
        disableUrlAccess: true,
      });
    }
    return this.transport;
  }

  onModuleDestroy(): void {
    this.transport?.close();
  }
}
