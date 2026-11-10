import { Injectable } from '@nestjs/common';
import { ValidationDomainError } from '../../../common/errors/domain.errors';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { BillingService } from '../billing.service';
import { mergeBillingSettings, readBillingSettings } from '../org-settings';
import { platformState } from './gst';

// GST state codes as used in the first two digits of a GSTIN, keyed by the two letter state code.
const GST_STATE_CODES: Record<string, string> = {
  JK: '01',
  HP: '02',
  PB: '03',
  CH: '04',
  UK: '05',
  HR: '06',
  DL: '07',
  RJ: '08',
  UP: '09',
  BR: '10',
  SK: '11',
  AR: '12',
  NL: '13',
  MN: '14',
  MZ: '15',
  TR: '16',
  ML: '17',
  AS: '18',
  WB: '19',
  JH: '20',
  OR: '21',
  CG: '22',
  MP: '23',
  GJ: '24',
  DN: '26',
  MH: '27',
  AP: '37',
  KA: '29',
  GA: '30',
  LD: '31',
  KL: '32',
  TN: '33',
  PY: '34',
  AN: '35',
  TS: '36',
  LA: '38',
};

export interface TaxDetails {
  gstin: string | null;
  state: string | null;
  platformState: string;
}

@Injectable()
export class TaxDetailsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly billing: BillingService,
  ) {}

  async get(organizationId: string): Promise<TaxDetails> {
    const settings = await this.billing.getOrganizationSettings(organizationId);
    const billing = readBillingSettings(settings);
    return {
      gstin: billing.gstin ?? null,
      state: billing.state ?? null,
      platformState: platformState(),
    };
  }

  // A GSTIN encodes its state, so a mismatch with the declared state is rejected rather than
  // silently producing the wrong CGST, SGST or IGST split.
  async set(organizationId: string, state: string, gstin: string | null): Promise<TaxDetails> {
    const code = GST_STATE_CODES[state];
    if (!code) {
      throw new ValidationDomainError('Unknown Indian state code', { state });
    }
    if (gstin && gstin.slice(0, 2) !== code) {
      throw new ValidationDomainError('GSTIN does not belong to the selected state', { state });
    }
    await this.billing.getOrganizationSettings(organizationId);
    await mergeBillingSettings(this.prisma, organizationId, { state, gstin });
    return this.get(organizationId);
  }
}
