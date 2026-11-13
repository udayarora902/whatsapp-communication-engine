export interface TrackedLinkContext {
  organizationId: string;
  campaignId?: string;
  variantKey?: string;
  contactId?: string;
  messageId?: string;
  workflowExecutionId?: string;
  utm?: Record<string, string>;
}

export interface CreatedTrackedLink {
  id: string;
  code: string;
  shortUrl: string;
}

// Port used by campaigns, automation and AI replies to make outbound URLs measurable.
export interface LinkTrackingPort {
  createTrackedLink(targetUrl: string, context: TrackedLinkContext): Promise<CreatedTrackedLink>;
  // Replaces every http(s) URL in free text with a tracked short link and returns the new text.
  rewriteText(text: string, context: TrackedLinkContext): Promise<string>;
}
