// Namespaced growth events. They are not part of the shared EVENTS catalog, which the events
// module allows for domain specific names.
export const GROWTH_EVENTS = {
  ENTRY_LINK_CONVERSATION: 'growth.entry_link_conversation',
  WIDGET_CONVERSATION: 'growth.widget_conversation',
  WIDGET_OPT_IN: 'growth.widget_opt_in',
} as const;

// Values written to contacts.source and consent_records.source by this module.
export const GROWTH_SOURCES = {
  ENTRY_LINK: 'entry_link',
  WIDGET: 'widget',
} as const;
