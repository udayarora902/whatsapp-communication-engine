import { Injectable } from '@nestjs/common';
import { CreatedTrackedLink, LinkTrackingPort, TrackedLinkContext } from './links.contracts';

// Stub with the stable public signature. The links work stream replaces the implementation.
@Injectable()
export class LinksService implements LinkTrackingPort {
  async createTrackedLink(_targetUrl: string, _context: TrackedLinkContext): Promise<CreatedTrackedLink> {
    throw new Error('LinksService.createTrackedLink is not implemented yet');
  }

  async rewriteText(text: string, _context: TrackedLinkContext): Promise<string> {
    return text;
  }
}
