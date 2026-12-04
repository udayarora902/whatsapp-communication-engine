export interface PlanView {
  id: string;
  key: string;
  name: string;
  currency: string;
  priceMonthlyMinor: number;
  priceAnnualMinor: number;
  trialDays: number;
  limits: Record<string, number>;
}

export interface MeterSummary {
  total: number;
  limit: number | null;
  percentage: number | null;
}

export interface SubscriptionView {
  id: string;
  status: 'TRIALING' | 'ACTIVE' | 'PAST_DUE' | 'CANCELLED' | 'EXPIRED' | string;
  billingInterval: 'MONTHLY' | 'ANNUAL';
  currentPeriodStart: string;
  currentPeriodEnd: string;
  trialEndsAt: string | null;
  cancelAtPeriodEnd: boolean;
  cancelledAt: string | null;
  plan: PlanView;
  limits: Record<string, number>;
  pendingChange: { planKey: string; billingInterval: string; requestedAt: string } | null;
  usage: { period: string; planKey: string; meters: Record<string, MeterSummary> };
}

export const BILLING_KEYS = {
  subscription: ['settings', 'billing', 'subscription'] as const,
  plans: ['settings', 'billing', 'plans'] as const,
  invoices: (page: number) => ['settings', 'billing', 'invoices', page] as const,
  tax: ['settings', 'billing', 'tax'] as const,
};

export const METER_LABELS: Record<string, string> = {
  MESSAGES_SENT: 'Messages sent',
  MESSAGES_RECEIVED: 'Messages received',
  TEMPLATE_MESSAGES: 'Template messages',
  AI_RUNS: 'AI agent runs',
  AI_INPUT_TOKENS: 'AI input tokens',
  AI_OUTPUT_TOKENS: 'AI output tokens',
  CONTACTS_IMPORTED: 'Contacts imported',
  WORKFLOW_EXECUTIONS: 'Automation runs',
  API_REQUESTS: 'API requests',
};

export const LIMIT_LABELS: Record<string, string> = {
  contacts: 'Contacts',
  members: 'Team members',
  channels: 'WhatsApp numbers',
  messagesPerMonth: 'Messages a month',
  aiRunsPerMonth: 'AI runs a month',
  workflows: 'Automations',
  campaignsPerMonth: 'Campaigns a month',
  apiRequestsPerMonth: 'API requests a month',
};

// The catalog marks unlimited with a negative number or a very large sentinel.
export function isUnlimited(n: number | null | undefined): boolean {
  return n === null || n === undefined || n < 0 || n >= 1_000_000_000;
}

export function daysUntil(iso: string | null | undefined, now = Date.now()): number | null {
  if (!iso) return null;
  return Math.ceil((new Date(iso).getTime() - now) / 86_400_000);
}
