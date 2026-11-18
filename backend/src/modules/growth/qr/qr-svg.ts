import { encodeQr, QrCode } from './qr-encoder';

export const QR_QUIET_ZONE = 4;
export const DEFAULT_QR_MODULE_PIXELS = 8;

export interface QrSvgOptions {
  modulePixels?: number;
  dark?: string;
  light?: string;
}

const COLOR_PATTERN = /^#[0-9a-fA-F]{6}$/;

function safeColor(value: string | undefined, fallback: string): string {
  return value && COLOR_PATTERN.test(value) ? value : fallback;
}

// Renders one path for all dark modules so the SVG stays small, with the standard quiet zone.
export function renderQrSvg(code: QrCode, options: QrSvgOptions = {}): string {
  const scale = Math.max(
    1,
    Math.min(32, Math.floor(options.modulePixels ?? DEFAULT_QR_MODULE_PIXELS)),
  );
  const dimension = code.size + QR_QUIET_ZONE * 2;
  const pixels = dimension * scale;
  const parts: string[] = [];
  for (let y = 0; y < code.size; y += 1) {
    for (let x = 0; x < code.size; x += 1) {
      if (code.modules[y][x]) {
        parts.push(`M${x + QR_QUIET_ZONE} ${y + QR_QUIET_ZONE}h1v1h-1z`);
      }
    }
  }
  const dark = safeColor(options.dark, '#000000');
  const light = safeColor(options.light, '#ffffff');
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" version="1.1" width="${pixels}" height="${pixels}"`,
    ` viewBox="0 0 ${dimension} ${dimension}" shape-rendering="crispEdges">`,
    `<rect width="100%" height="100%" fill="${light}"/>`,
    `<path d="${parts.join('')}" fill="${dark}"/>`,
    '</svg>',
  ].join('');
}

export function qrSvgForText(text: string, options: QrSvgOptions = {}): string {
  return renderQrSvg(encodeQr(text), options);
}
