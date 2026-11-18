import { randomBytes } from 'node:crypto';

export interface MultipartField {
  name: string;
  value: string;
  filename?: string;
  contentType?: string;
}

export interface MultipartBody {
  body: string;
  contentType: string;
}

// Builds a multipart/form-data body by hand because HttpClientService sends string bodies and
// adding a form-data dependency for one Graph endpoint is not worth it. Values are text only
// (flow JSON), so a string body is safe; CRLF line endings are required by RFC 7578.
export function buildMultipartBody(fields: MultipartField[], boundary?: string): MultipartBody {
  const marker = boundary ?? `----FormBoundary${randomBytes(12).toString('hex')}`;
  const parts = fields.map((field) => {
    const disposition = field.filename
      ? `form-data; name="${escapeQuoted(field.name)}"; filename="${escapeQuoted(field.filename)}"`
      : `form-data; name="${escapeQuoted(field.name)}"`;
    const headers = [`Content-Disposition: ${disposition}`];
    if (field.contentType) {
      headers.push(`Content-Type: ${field.contentType}`);
    }
    return `--${marker}\r\n${headers.join('\r\n')}\r\n\r\n${field.value}\r\n`;
  });
  return {
    body: `${parts.join('')}--${marker}--\r\n`,
    contentType: `multipart/form-data; boundary=${marker}`,
  };
}

function escapeQuoted(value: string): string {
  return value.replace(/["\r\n]/g, '_');
}
