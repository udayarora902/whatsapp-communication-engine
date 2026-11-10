import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { KnowledgeSource } from '@prisma/client';
import { DomainError } from '../../../common/errors/domain.errors';
import { HttpClientService } from '../../../infra/http/http-client.service';
import { StorageService } from '../../../infra/storage/storage.service';
import { DOCUMENT_EXTRACTOR, DocumentExtractor } from './document-extractor';
import { htmlToText } from './html-to-text';

export const URL_SOURCE_MAX_BYTES = 2 * 1024 * 1024;

export interface FaqEntry {
  question: string;
  answer: string;
}

export function serializeFaq(entries: FaqEntry[]): string {
  return entries.map((e) => `Q: ${e.question.trim()}\nA: ${e.answer.trim()}`).join('\n\n');
}

@Injectable()
export class ContentLoaderService {
  constructor(
    private readonly http: HttpClientService,
    private readonly storage: StorageService,
    @Inject(DOCUMENT_EXTRACTOR) private readonly extractor: DocumentExtractor,
  ) {}

  async load(source: KnowledgeSource): Promise<string> {
    switch (source.type) {
      case 'TEXT':
      case 'MARKDOWN':
      case 'FAQ':
        return source.content ?? '';
      case 'URL':
        return this.loadUrl(source);
      case 'PDF':
      case 'DOCX':
        return this.loadFile(source);
      default:
        throw new DomainError(
          'UNSUPPORTED_SOURCE_TYPE',
          `Unsupported source type ${String(source.type)}`,
        );
    }
  }

  private async loadUrl(source: KnowledgeSource): Promise<string> {
    if (!source.url) {
      throw new DomainError('INVALID_SOURCE', 'URL source has no url');
    }
    const response = await this.http.requestJson<string>(source.url, {
      method: 'GET',
      headers: { accept: 'text/html,text/plain,application/xhtml+xml;q=0.9,*/*;q=0.5' },
      enforcePublicTarget: true,
      timeoutMs: 15_000,
      retries: 1,
    });
    if (response.status >= 400) {
      throw new DomainError(
        'SOURCE_FETCH_FAILED',
        `Fetching the URL returned HTTP ${response.status}`,
        HttpStatus.BAD_GATEWAY,
        {
          status: response.status,
        },
      );
    }
    const raw = response.rawBody;
    if (Buffer.byteLength(raw, 'utf8') > URL_SOURCE_MAX_BYTES) {
      throw new DomainError(
        'SOURCE_TOO_LARGE',
        'URL content exceeds the 2 MB limit',
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    }
    const contentType = String(response.headers['content-type'] ?? '');
    if (contentType.includes('html') || /^\s*<(!doctype|html)/i.test(raw)) {
      return htmlToText(raw);
    }
    return raw;
  }

  private async loadFile(source: KnowledgeSource): Promise<string> {
    if (!source.fileKey || !source.mimeType) {
      throw new DomainError('INVALID_SOURCE', 'File source has no stored file');
    }
    this.storage.assertTenantKey(source.organizationId, source.fileKey);
    const buffer = await this.storage.get(source.fileKey);
    return this.extractor.extractText(buffer, source.mimeType);
  }
}
