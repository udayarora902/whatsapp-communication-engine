import { connect as netConnect } from 'node:net';
import { connect as tlsConnect } from 'node:tls';

// The subset of a socket the client relies on. Tests implement it with an in-memory fake.
export interface SmtpSocket {
  write(data: string | Buffer, callback?: (error?: Error) => void): unknown;
  on(event: 'data', listener: (chunk: Buffer) => void): unknown;
  on(event: 'error', listener: (error: Error) => void): unknown;
  on(event: 'close' | 'end', listener: () => void): unknown;
  end(): unknown;
  destroy(): unknown;
}

export interface SmtpClientOptions {
  host: string;
  port: number;
  secure: boolean;
  user?: string;
  password?: string;
  clientName?: string;
  timeoutMs?: number;
  connectPlain?: (host: string, port: number) => SmtpSocket;
  connectTls?: (host: string, port: number) => SmtpSocket;
  upgradeTls?: (socket: SmtpSocket, host: string) => SmtpSocket;
}

export interface SmtpReply {
  code: number;
  lines: string[];
}

export interface SmtpMessage {
  from: string;
  to: string | string[];
  subject: string;
  text?: string;
  html?: string;
}

export class SmtpError extends Error {
  constructor(
    message: string,
    readonly code?: number,
  ) {
    super(message);
    this.name = 'SmtpError';
  }
}

export class SmtpClient {
  private socket?: SmtpSocket;
  private buffer = '';
  private partial: string[] = [];
  private readonly pending: Array<{
    resolve: (reply: SmtpReply) => void;
    reject: (error: Error) => void;
  }> = [];
  private readonly timeoutMs: number;
  capabilities: string[] = [];
  readonly commandLog: string[] = [];

  constructor(private readonly options: SmtpClientOptions) {
    this.timeoutMs = options.timeoutMs ?? 10000;
  }

  async connect(): Promise<SmtpReply> {
    const connectPlain =
      this.options.connectPlain ??
      ((host, port) => netConnect({ host, port }) as unknown as SmtpSocket);
    const connectTls =
      this.options.connectTls ??
      ((host, port) => tlsConnect({ host, port, servername: host }) as unknown as SmtpSocket);
    const socket = this.options.secure
      ? connectTls(this.options.host, this.options.port)
      : connectPlain(this.options.host, this.options.port);
    this.attach(socket);
    const greeting = await this.waitForReply();
    this.expect(greeting, [220], 'greeting');
    return greeting;
  }

  async ehlo(): Promise<SmtpReply> {
    const reply = await this.command(`EHLO ${this.options.clientName ?? 'whatsapp-communication-engine.local'}`);
    this.expect(reply, [250], 'EHLO');
    this.capabilities = reply.lines.slice(1).map((line) => line.toUpperCase());
    return reply;
  }

  // Upgrades opportunistically: a server that advertises STARTTLS on a plain connection gets it.
  async startTlsIfOffered(): Promise<boolean> {
    if (this.options.secure || !this.capabilities.some((c) => c.startsWith('STARTTLS'))) {
      return false;
    }
    const reply = await this.command('STARTTLS');
    this.expect(reply, [220], 'STARTTLS');
    const upgrade =
      this.options.upgradeTls ??
      ((socket, host) =>
        tlsConnect({ socket: socket as never, servername: host }) as unknown as SmtpSocket);
    this.attach(upgrade(this.requireSocket(), this.options.host));
    await this.ehlo();
    return true;
  }

  async authenticate(): Promise<void> {
    const { user, password } = this.options;
    if (!user || !password) {
      return;
    }
    const auth = this.capabilities.find((c) => c.startsWith('AUTH')) ?? 'AUTH LOGIN';
    if (auth.includes('PLAIN')) {
      const token = Buffer.from(`\0${user}\0${password}`).toString('base64');
      this.expect(await this.command(`AUTH PLAIN ${token}`), [235], 'AUTH PLAIN');
      return;
    }
    this.expect(await this.command('AUTH LOGIN'), [334], 'AUTH LOGIN');
    this.expect(await this.command(Buffer.from(user).toString('base64')), [334], 'AUTH LOGIN user');
    this.expect(
      await this.command(Buffer.from(password).toString('base64')),
      [235],
      'AUTH LOGIN password',
    );
  }

  async send(message: SmtpMessage): Promise<SmtpReply> {
    this.expect(await this.command(`MAIL FROM:<${message.from}>`), [250], 'MAIL FROM');
    const recipients = Array.isArray(message.to) ? message.to : [message.to];
    for (const recipient of recipients) {
      this.expect(await this.command(`RCPT TO:<${recipient}>`), [250, 251], 'RCPT TO');
    }
    this.expect(await this.command('DATA'), [354], 'DATA');
    const reply = await this.command(`${buildMimeMessage(message)}\r\n.`);
    this.expect(reply, [250], 'message body');
    return reply;
  }

  async quit(): Promise<void> {
    try {
      await this.command('QUIT');
    } catch {
      // The server may close the connection before answering QUIT. Nothing to do about it.
    } finally {
      this.socket?.end();
    }
  }

  async command(line: string): Promise<SmtpReply> {
    this.commandLog.push(line);
    const socket = this.requireSocket();
    const reply = this.waitForReply();
    socket.write(`${line}\r\n`);
    return reply;
  }

  private attach(socket: SmtpSocket): void {
    this.socket = socket;
    this.buffer = '';
    this.partial = [];
    socket.on('data', (chunk) => this.onData(chunk));
    socket.on('error', (error) => this.failAll(error));
    socket.on('close', () => this.failAll(new SmtpError('Connection closed')));
  }

  private onData(chunk: Buffer): void {
    this.buffer += chunk.toString('utf8');
    const lines = this.buffer.split('\r\n');
    this.buffer = lines.pop() ?? '';
    for (const line of lines) {
      this.partial.push(line.slice(4));
      // A space after the code marks the final line of a multi-line reply.
      if (line.length >= 4 && line[3] === ' ') {
        const reply: SmtpReply = { code: Number(line.slice(0, 3)), lines: this.partial };
        this.partial = [];
        this.pending.shift()?.resolve(reply);
      }
    }
  }

  private waitForReply(): Promise<SmtpReply> {
    return new Promise<SmtpReply>((resolve, reject) => {
      const timer = setTimeout(() => {
        const index = this.pending.findIndex((p) => p.resolve === wrapped);
        if (index >= 0) {
          this.pending.splice(index, 1);
        }
        reject(new SmtpError('SMTP reply timed out'));
      }, this.timeoutMs);
      const wrapped = (reply: SmtpReply) => {
        clearTimeout(timer);
        resolve(reply);
      };
      this.pending.push({
        resolve: wrapped,
        reject: (error) => {
          clearTimeout(timer);
          reject(error);
        },
      });
    });
  }

  private failAll(error: Error): void {
    while (this.pending.length > 0) {
      this.pending.shift()?.reject(error);
    }
  }

  private expect(reply: SmtpReply, codes: number[], step: string): void {
    if (!codes.includes(reply.code)) {
      throw new SmtpError(
        `${step} failed with ${reply.code} ${reply.lines[0] ?? ''}`.trim(),
        reply.code,
      );
    }
  }

  private requireSocket(): SmtpSocket {
    if (!this.socket) {
      throw new SmtpError('Not connected');
    }
    return this.socket;
  }
}

// Lines beginning with a period are escaped with a second period so the server does not read
// them as the end of data marker. All line endings are normalized to CRLF.
export function dotStuff(body: string): string {
  return body
    .replace(/\r?\n/g, '\r\n')
    .split('\r\n')
    .map((line) => (line.startsWith('.') ? `.${line}` : line))
    .join('\r\n');
}

export function buildMimeMessage(message: SmtpMessage): string {
  const recipients = Array.isArray(message.to) ? message.to : [message.to];
  const headers = [
    `From: ${message.from}`,
    `To: ${recipients.join(', ')}`,
    `Subject: ${message.subject.replace(/[\r\n]+/g, ' ')}`,
    `Date: ${new Date().toUTCString()}`,
    `Message-ID: <${Date.now()}.${Math.random().toString(36).slice(2)}@whatsapp-communication-engine>`,
    'MIME-Version: 1.0',
    `Content-Type: ${message.html ? 'text/html' : 'text/plain'}; charset=utf-8`,
    'Content-Transfer-Encoding: 8bit',
  ];
  return `${headers.join('\r\n')}\r\n\r\n${dotStuff(message.html ?? message.text ?? '')}`;
}
