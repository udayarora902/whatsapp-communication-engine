import { Injectable } from '@nestjs/common';
import { resolveTxt } from 'node:dns/promises';

// Thin seam over DNS so tests can substitute records without touching the network.
@Injectable()
export class DnsTxtResolver {
  async resolveTxt(domain: string): Promise<string[][]> {
    try {
      return await resolveTxt(domain);
    } catch {
      return [];
    }
  }
}
