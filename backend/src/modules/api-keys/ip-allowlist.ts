import { isIP } from 'node:net';

// A parsed address or network as a 128 bit integer plus prefix length. IPv4 values are mapped into
// ::ffff:0:0/96 so IPv4 rules also match IPv4-mapped IPv6 client addresses, which is how Node
// reports IPv4 peers on dual stack sockets.
interface Network {
  value: bigint;
  prefix: number;
}

const IPV4_MAPPED_BASE = 0xffffn << 32n;

function parseIpv4(address: string): bigint | null {
  const parts = address.split('.');
  if (parts.length !== 4) {
    return null;
  }
  let value = 0n;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part) || Number(part) > 255) {
      return null;
    }
    value = (value << 8n) | BigInt(Number(part));
  }
  return value;
}

function parseIpv6(address: string): bigint | null {
  let text = address;
  let tail: bigint | null = null;
  const lastColon = text.lastIndexOf(':');
  if (text.includes('.', lastColon)) {
    tail = parseIpv4(text.slice(lastColon + 1));
    if (tail === null) {
      return null;
    }
    text = `${text.slice(0, lastColon + 1)}0:0`;
  }
  const halves = text.split('::');
  if (halves.length > 2) {
    return null;
  }
  const head = halves[0] ? halves[0].split(':') : [];
  const rest = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  const missing = 8 - head.length - rest.length;
  if ((halves.length === 1 && missing !== 0) || (halves.length === 2 && missing < 1)) {
    return null;
  }
  const groups = [...head, ...Array<string>(halves.length === 2 ? missing : 0).fill('0'), ...rest];
  let value = 0n;
  for (const group of groups) {
    if (!/^[0-9a-f]{1,4}$/i.test(group)) {
      return null;
    }
    value = (value << 16n) | BigInt(parseInt(group, 16));
  }
  if (tail !== null) {
    value = (value & ~0xffffffffn) | tail;
  }
  return value;
}

function parseAddress(address: string): Network | null {
  const trimmed = address.trim().replace(/^\[|\]$/g, '');
  const withoutZone = trimmed.split('%')[0];
  const version = isIP(withoutZone);
  if (version === 4) {
    const v4 = parseIpv4(withoutZone);
    return v4 === null ? null : { value: IPV4_MAPPED_BASE | v4, prefix: 128 };
  }
  if (version === 6) {
    const v6 = parseIpv6(withoutZone);
    return v6 === null ? null : { value: v6, prefix: 128 };
  }
  return null;
}

export function parseNetwork(rule: string): Network | null {
  const [addressPart, prefixPart, ...extra] = rule.trim().split('/');
  if (extra.length > 0 || !addressPart) {
    return null;
  }
  const address = parseAddress(addressPart);
  if (!address) {
    return null;
  }
  const isV4 = isIP(addressPart.trim()) === 4;
  if (prefixPart === undefined) {
    return address;
  }
  if (!/^\d{1,3}$/.test(prefixPart)) {
    return null;
  }
  const prefix = Number(prefixPart);
  const maxPrefix = isV4 ? 32 : 128;
  if (prefix > maxPrefix) {
    return null;
  }
  const effective = isV4 ? prefix + 96 : prefix;
  return { value: address.value & maskFor(effective), prefix: effective };
}

function maskFor(prefix: number): bigint {
  if (prefix === 0) {
    return 0n;
  }
  const all = (1n << 128n) - 1n;
  return (all << BigInt(128 - prefix)) & all;
}

export function isValidIpOrCidr(rule: string): boolean {
  return parseNetwork(rule) !== null;
}

export function ipMatches(ip: string, rule: string): boolean {
  const address = parseAddress(ip);
  const network = parseNetwork(rule);
  if (!address || !network) {
    return false;
  }
  return (address.value & maskFor(network.prefix)) === network.value;
}

// An empty allowlist means the key may be used from anywhere.
export function isIpAllowed(ip: string | undefined, allowlist: readonly string[]): boolean {
  if (allowlist.length === 0) {
    return true;
  }
  if (!ip) {
    return false;
  }
  return allowlist.some((rule) => ipMatches(ip, rule));
}
