import { EventEmitter } from 'node:events';
import { SmtpSocket } from '../../integrations/connectors/smtp/smtp-client';
import { createEmailSender } from './email-sender.provider';
import { parseSmtpUrl, SmtpEmailSender } from './smtp-email.sender';

// Minimal in-memory SMTP server in the same style as the integrations SmtpClient tests.
class FakeSmtpSocket extends EventEmitter implements SmtpSocket {
  readonly written: string[] = [];
  private inData = false;

  constructor(private readonly failRcpt = false) {
    super();
    setImmediate(() => this.reply('220 smtp.example.com ESMTP\r\n'));
  }

  write(data: string | Buffer): boolean {
    const text = data.toString();
    this.written.push(text);
    if (this.inData) {
      this.inData = false;
      this.reply('250 2.0.0 queued\r\n');
      return true;
    }
    const line = text.replace(/\r\n$/, '');
    if (line.startsWith('EHLO')) this.reply('250-smtp.example.com\r\n250 AUTH PLAIN LOGIN\r\n');
    else if (line.startsWith('AUTH PLAIN')) this.reply('235 ok\r\n');
    else if (line.startsWith('MAIL FROM')) this.reply('250 ok\r\n');
    else if (line.startsWith('RCPT TO')) this.reply(this.failRcpt ? '550 nope\r\n' : '250 ok\r\n');
    else if (line === 'DATA') {
      this.inData = true;
      this.reply('354 go\r\n');
    } else if (line === 'QUIT') this.reply('221 bye\r\n');
    else this.reply('500 unknown\r\n');
    return true;
  }

  end(): void {
    this.emit('end');
  }

  destroy(): void {
    this.emit('close');
  }

  private reply(text: string): void {
    setImmediate(() => this.emit('data', Buffer.from(text)));
  }
}

describe('parseSmtpUrl', () => {
  it('parses smtp urls with credentials and a sender override', () => {
    const parsed = parseSmtpUrl('smtp://us%40er:p%3Ass@mail.example.com:2525?from=ops@example.com');
    expect(parsed).toEqual({
      from: 'ops@example.com',
      options: {
        host: 'mail.example.com',
        port: 2525,
        secure: false,
        user: 'us@er',
        password: 'p:ss',
        timeoutMs: 15000,
      },
    });
  });

  it('defaults smtps to implicit TLS on 465 and derives a sender', () => {
    const parsed = parseSmtpUrl('smtps://smtp.example.com', {});
    expect(parsed.options).toMatchObject({ port: 465, secure: true, user: undefined });
    expect(parsed.from).toBe('no-reply@example.com');
  });

  it('rejects other protocols', () => {
    expect(() => parseSmtpUrl('http://x')).toThrow('smtp:// or smtps://');
  });
});

describe('SmtpEmailSender', () => {
  it('delivers through the SMTP client with AUTH PLAIN', async () => {
    const socket = new FakeSmtpSocket();
    const sender = new SmtpEmailSender('smtps://user:pass@smtp.example.com?from=a@example.com', {
      connectTls: () => socket,
    });
    await sender.send({ to: 'b@example.com', subject: 'Hello', text: 'hi', html: '<p>hi</p>' });
    const lines = socket.written.map((w) => (w.includes('Subject:') ? '<body>' : w.trim()));
    expect(lines).toEqual([
      'EHLO whatsapp-communication-engine.local',
      `AUTH PLAIN ${Buffer.from('\0user\0pass').toString('base64')}`,
      'MAIL FROM:<a@example.com>',
      'RCPT TO:<b@example.com>',
      'DATA',
      '<body>',
      'QUIT',
    ]);
    expect(socket.written.find((w) => w.includes('Subject: Hello'))).toContain('<p>hi</p>');
  });

  it('propagates SMTP failures so BullMQ retries the job', async () => {
    const socket = new FakeSmtpSocket(true);
    const sender = new SmtpEmailSender('smtp://smtp.example.com:25', {
      connectPlain: () => socket,
    });
    await expect(
      sender.send({ to: 'b@example.com', subject: 'x', text: 'x', html: 'x' }),
    ).rejects.toThrow('RCPT TO failed with 550');
  });

  it('is selected by the provider factory only when a url is configured', () => {
    expect(createEmailSender('smtp://smtp.example.com').name).toBe('smtp');
    expect(createEmailSender(undefined, { NODE_ENV: 'test' }).name).toBe('log');
    expect(createEmailSender('', { NODE_ENV: 'development' }).name).toBe('console');
  });
});
