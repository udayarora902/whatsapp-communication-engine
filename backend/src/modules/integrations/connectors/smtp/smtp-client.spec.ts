import { EventEmitter } from 'node:events';
import { buildMimeMessage, dotStuff, SmtpClient, SmtpSocket } from './smtp-client';

type Responder = (line: string) => string | undefined;

class FakeSocket extends EventEmitter implements SmtpSocket {
  readonly written: string[] = [];
  private inData = false;

  constructor(
    private readonly respond: Responder,
    greeting?: string,
  ) {
    super();
    if (greeting) {
      setImmediate(() => this.emit('data', Buffer.from(greeting)));
    }
  }

  write(data: string | Buffer): boolean {
    const text = data.toString();
    this.written.push(text);
    let reply: string | undefined;
    if (this.inData) {
      if (text.endsWith('\r\n.\r\n')) {
        this.inData = false;
        reply = '250 2.0.0 queued\r\n';
      }
    } else {
      const line = text.replace(/\r\n$/, '');
      if (line === 'DATA') {
        this.inData = true;
      }
      reply = this.respond(line);
    }
    if (reply) {
      setImmediate(() => this.emit('data', Buffer.from(reply)));
    }
    return true;
  }

  end(): void {
    this.emit('end');
  }

  destroy(): void {
    this.emit('close');
  }
}

function server(capabilities: string[]): Responder {
  return (line) => {
    if (line.startsWith('EHLO')) {
      const caps = capabilities.map(
        (c, i) => `250${i === capabilities.length - 1 ? ' ' : '-'}${c}`,
      );
      return `250-smtp.example.com\r\n${caps.join('\r\n')}\r\n`;
    }
    if (line === 'STARTTLS') return '220 Ready to start TLS\r\n';
    if (line.startsWith('AUTH PLAIN')) return '235 Authenticated\r\n';
    if (line === 'AUTH LOGIN') return '334 VXNlcm5hbWU6\r\n';
    if (line === Buffer.from('user').toString('base64')) return '334 UGFzc3dvcmQ6\r\n';
    if (line === Buffer.from('pass').toString('base64')) return '235 Authenticated\r\n';
    if (line.startsWith('MAIL FROM')) return '250 OK\r\n';
    if (line.startsWith('RCPT TO')) return '250 OK\r\n';
    if (line === 'DATA') return '354 End data with <CR><LF>.<CR><LF>\r\n';
    if (line === 'QUIT') return '221 Bye\r\n';
    return '500 Unknown\r\n';
  };
}

describe('SmtpClient', () => {
  it('runs EHLO, STARTTLS, AUTH LOGIN, MAIL, RCPT, DATA and QUIT in order', async () => {
    const plain = new FakeSocket(
      server(['STARTTLS', 'AUTH LOGIN']),
      '220 smtp.example.com ESMTP\r\n',
    );
    const tls = new FakeSocket(server(['AUTH LOGIN']));
    const client = new SmtpClient({
      host: 'smtp.example.com',
      port: 587,
      secure: false,
      user: 'user',
      password: 'pass',
      connectPlain: () => plain,
      upgradeTls: () => tls,
    });
    await client.connect();
    await client.ehlo();
    expect(await client.startTlsIfOffered()).toBe(true);
    await client.authenticate();
    await client.send({
      from: 'a@example.com',
      to: ['b@example.com', 'c@example.com'],
      subject: 'Hi',
      text: 'line one\n.hidden\nend',
    });
    await client.quit();

    const commands = client.commandLog.map((c) => (c.includes('\r\n') ? '<body>' : c));
    expect(commands).toEqual([
      'EHLO whatsapp-communication-engine.local',
      'STARTTLS',
      'EHLO whatsapp-communication-engine.local',
      'AUTH LOGIN',
      Buffer.from('user').toString('base64'),
      Buffer.from('pass').toString('base64'),
      'MAIL FROM:<a@example.com>',
      'RCPT TO:<b@example.com>',
      'RCPT TO:<c@example.com>',
      'DATA',
      '<body>',
      'QUIT',
    ]);
    expect(plain.written).toEqual(['EHLO whatsapp-communication-engine.local\r\n', 'STARTTLS\r\n']);
    const body = tls.written.find((w) => w.includes('Subject: Hi')) as string;
    expect(body).toContain('\r\n..hidden\r\n');
    expect(body.endsWith('\r\n.\r\n')).toBe(true);
  });

  it('prefers AUTH PLAIN and skips STARTTLS on implicit TLS', async () => {
    const socket = new FakeSocket(server(['STARTTLS', 'AUTH PLAIN LOGIN']), '220 ready\r\n');
    const client = new SmtpClient({
      host: 'h',
      port: 465,
      secure: true,
      user: 'user',
      password: 'pass',
      connectTls: () => socket,
    });
    await client.connect();
    await client.ehlo();
    expect(await client.startTlsIfOffered()).toBe(false);
    await client.authenticate();
    expect(client.commandLog[1]).toBe(
      `AUTH PLAIN ${Buffer.from('\0user\0pass').toString('base64')}`,
    );
  });

  it('raises on an unexpected reply code', async () => {
    const socket = new FakeSocket(() => '550 No such user\r\n', '220 ready\r\n');
    const client = new SmtpClient({
      host: 'h',
      port: 25,
      secure: false,
      connectPlain: () => socket,
    });
    await client.connect();
    await expect(client.ehlo()).rejects.toThrow('EHLO failed with 550');
  });
});

describe('dot stuffing and MIME', () => {
  it('escapes leading dots and normalizes line endings', () => {
    expect(dotStuff('a\n.b\r\n..c')).toBe('a\r\n..b\r\n...c');
  });

  it('builds headers and strips newlines from the subject', () => {
    const mime = buildMimeMessage({
      from: 'a@x.com',
      to: 'b@x.com',
      subject: 'Hi\r\nBcc: evil',
      html: '<p>x</p>',
    });
    expect(mime).toContain('Subject: Hi Bcc: evil');
    expect(mime).toContain('Content-Type: text/html; charset=utf-8');
  });
});
