// Low level scanning helpers for the SAML XML parser.

export class XmlRejectedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'XmlRejectedError';
  }
}

const NAME = /^[A-Za-z_][A-Za-z0-9_.-]*(?::[A-Za-z_][A-Za-z0-9_.-]*)?/;
const PREDEFINED: Record<string, string> = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };

function isLegalXmlChar(code: number): boolean {
  return (
    code === 0x9 ||
    code === 0xa ||
    code === 0xd ||
    (code >= 0x20 && code <= 0xd7ff) ||
    (code >= 0xe000 && code <= 0xfffd) ||
    (code >= 0x10000 && code <= 0x10ffff)
  );
}

export function decodeEntities(raw: string): string {
  return raw.replace(/&([^;&]*);?/g, (match, body: string) => {
    if (!match.endsWith(';')) {
      throw new XmlRejectedError('Unterminated entity reference');
    }
    if (PREDEFINED[body] !== undefined) {
      return PREDEFINED[body];
    }
    const numeric = /^#(?:x([0-9a-fA-F]{1,6})|([0-9]{1,7}))$/.exec(body);
    if (!numeric) {
      throw new XmlRejectedError('Entity references other than the predefined ones are rejected');
    }
    const code = numeric[1] !== undefined ? parseInt(numeric[1], 16) : parseInt(numeric[2], 10);
    if (!isLegalXmlChar(code)) {
      throw new XmlRejectedError('Character reference to an illegal XML character');
    }
    return String.fromCodePoint(code);
  });
}

export function splitName(qname: string): { prefix: string; localName: string } {
  const index = qname.indexOf(':');
  return index === -1
    ? { prefix: '', localName: qname }
    : { prefix: qname.slice(0, index), localName: qname.slice(index + 1) };
}

export class Cursor {
  pos = 0;
  constructor(readonly text: string) {}

  startsWith(token: string): boolean {
    return this.text.startsWith(token, this.pos);
  }

  skipWhitespace(): void {
    while (this.pos < this.text.length && /[ \t\n]/.test(this.text[this.pos])) {
      this.pos += 1;
    }
  }

  readName(): string {
    const match = NAME.exec(this.text.slice(this.pos, this.pos + 256));
    if (!match) {
      throw new XmlRejectedError(`Invalid or unsupported name at offset ${this.pos}`);
    }
    this.pos += match[0].length;
    return match[0];
  }

  expect(token: string): void {
    if (!this.startsWith(token)) {
      throw new XmlRejectedError(`Expected "${token}" at offset ${this.pos}`);
    }
    this.pos += token.length;
  }
}
