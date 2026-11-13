-- CreateEnum
CREATE TYPE "CatalogSource" AS ENUM ('MANUAL', 'SHOPIFY', 'WOOCOMMERCE');

-- CreateEnum
CREATE TYPE "FlowStatus" AS ENUM ('DRAFT', 'PUBLISHED', 'DEPRECATED');

-- CreateEnum
CREATE TYPE "AutoReplyMatch" AS ENUM ('EXACT', 'CONTAINS', 'STARTS_WITH', 'REGEX', 'ANY');

-- CreateEnum
CREATE TYPE "CsatStatus" AS ENUM ('SENT', 'AWAITING_COMMENT', 'COMPLETED', 'EXPIRED');

-- CreateEnum
CREATE TYPE "OrganizationKind" AS ENUM ('STANDARD', 'AGENCY');

-- CreateEnum
CREATE TYPE "SsoProtocol" AS ENUM ('OIDC', 'SAML');

-- AlterTable
ALTER TABLE "campaign_recipients" ADD COLUMN     "clickedAt" TIMESTAMP(3),
ADD COLUMN     "convertedAt" TIMESTAMP(3),
ADD COLUMN     "revenueMinor" INTEGER,
ADD COLUMN     "variantKey" TEXT;

-- AlterTable
ALTER TABLE "campaigns" ADD COLUMN     "abTest" JSONB,
ADD COLUMN     "sourceCampaignId" UUID,
ADD COLUMN     "trackLinks" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "winnerSelectedAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "conversations" ADD COLUMN     "entryLinkId" UUID,
ADD COLUMN     "referral" JSONB,
ADD COLUMN     "referralSourceId" TEXT;

-- AlterTable
ALTER TABLE "organizations" ADD COLUMN     "kind" "OrganizationKind" NOT NULL DEFAULT 'STANDARD',
ADD COLUMN     "parentOrganizationId" UUID;

-- CreateTable
CREATE TABLE "product_catalogs" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "source" "CatalogSource" NOT NULL DEFAULT 'MANUAL',
    "integrationId" UUID,
    "channelId" UUID,
    "metaCatalogId" TEXT,
    "currency" TEXT NOT NULL DEFAULT 'INR',
    "lastSyncedAt" TIMESTAMP(3),
    "lastMetaSyncAt" TIMESTAMP(3),
    "syncStatus" TEXT,
    "syncError" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "product_catalogs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "products" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "catalogId" UUID NOT NULL,
    "retailerId" TEXT NOT NULL,
    "externalId" TEXT,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "priceMinor" INTEGER NOT NULL,
    "salePriceMinor" INTEGER,
    "currency" TEXT NOT NULL,
    "imageUrl" TEXT,
    "url" TEXT,
    "brand" TEXT,
    "availability" TEXT NOT NULL DEFAULT 'in stock',
    "inventory" INTEGER,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "metaSyncedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "products_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "whatsapp_flows" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "channelId" UUID NOT NULL,
    "metaFlowId" TEXT,
    "name" TEXT NOT NULL,
    "categories" TEXT[],
    "status" "FlowStatus" NOT NULL DEFAULT 'DRAFT',
    "definition" JSONB NOT NULL,
    "validationErrors" JSONB,
    "publishedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "whatsapp_flows_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "flow_responses" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "flowId" UUID,
    "conversationId" UUID NOT NULL,
    "contactId" UUID NOT NULL,
    "messageId" UUID NOT NULL,
    "flowToken" TEXT,
    "response" JSONB NOT NULL,
    "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "flow_responses_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tracked_links" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "targetUrl" TEXT NOT NULL,
    "campaignId" UUID,
    "variantKey" TEXT,
    "contactId" UUID,
    "messageId" UUID,
    "workflowExecutionId" UUID,
    "utm" JSONB NOT NULL DEFAULT '{}',
    "clickCount" INTEGER NOT NULL DEFAULT 0,
    "firstClickedAt" TIMESTAMP(3),
    "lastClickedAt" TIMESTAMP(3),
    "expiresAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "tracked_links_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "link_clicks" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "linkId" UUID NOT NULL,
    "contactId" UUID,
    "campaignId" UUID,
    "ipHash" TEXT,
    "userAgent" TEXT,
    "referer" TEXT,
    "isBot" BOOLEAN NOT NULL DEFAULT false,
    "clickedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "link_clicks_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "whatsapp_entry_links" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "channelId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "prefilledText" TEXT,
    "tagNames" TEXT[],
    "utm" JSONB NOT NULL DEFAULT '{}',
    "clickCount" INTEGER NOT NULL DEFAULT 0,
    "conversationCount" INTEGER NOT NULL DEFAULT 0,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "whatsapp_entry_links_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "chat_widgets" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "channelId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "publicKey" TEXT NOT NULL,
    "allowedOrigins" TEXT[],
    "settings" JSONB NOT NULL DEFAULT '{}',
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "chat_widgets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "auto_reply_rules" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "matchType" "AutoReplyMatch" NOT NULL,
    "keywords" TEXT[],
    "channelIds" UUID[],
    "response" JSONB NOT NULL,
    "priority" INTEGER NOT NULL DEFAULT 100,
    "cooldownMinutes" INTEGER NOT NULL DEFAULT 60,
    "onlyOutsideBusinessHours" BOOLEAN NOT NULL DEFAULT false,
    "actions" JSONB NOT NULL DEFAULT '{}',
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "matchCount" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "auto_reply_rules_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "csat_responses" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "conversationId" UUID NOT NULL,
    "contactId" UUID NOT NULL,
    "assigneeId" UUID,
    "teamId" UUID,
    "rating" INTEGER,
    "comment" TEXT,
    "status" "CsatStatus" NOT NULL DEFAULT 'SENT',
    "sentAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "respondedAt" TIMESTAMP(3),
    "expiresAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "csat_responses_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "campaign_variants" (
    "id" UUID NOT NULL,
    "campaignId" UUID NOT NULL,
    "key" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "templateId" UUID,
    "variableMapping" JSONB NOT NULL DEFAULT '{}',
    "mediaKey" TEXT,
    "weight" INTEGER NOT NULL DEFAULT 50,
    "isWinner" BOOLEAN NOT NULL DEFAULT false,
    "stats" JSONB NOT NULL DEFAULT '{}',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "campaign_variants_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sso_connections" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "protocol" "SsoProtocol" NOT NULL,
    "name" TEXT NOT NULL,
    "domains" TEXT[],
    "configCiphertext" TEXT NOT NULL,
    "defaultRoleKey" TEXT NOT NULL DEFAULT 'read_only',
    "enforced" BOOLEAN NOT NULL DEFAULT false,
    "autoProvision" BOOLEAN NOT NULL DEFAULT true,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "sso_connections_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "user_identities" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "connectionId" UUID NOT NULL,
    "subject" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "lastLoginAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "user_identities_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "product_catalogs_organizationId_idx" ON "product_catalogs"("organizationId");

-- CreateIndex
CREATE INDEX "products_organizationId_updatedAt_idx" ON "products"("organizationId", "updatedAt");

-- CreateIndex
CREATE UNIQUE INDEX "products_catalogId_retailerId_key" ON "products"("catalogId", "retailerId");

-- CreateIndex
CREATE INDEX "whatsapp_flows_organizationId_status_idx" ON "whatsapp_flows"("organizationId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "whatsapp_flows_channelId_name_key" ON "whatsapp_flows"("channelId", "name");

-- CreateIndex
CREATE INDEX "flow_responses_organizationId_receivedAt_idx" ON "flow_responses"("organizationId", "receivedAt");

-- CreateIndex
CREATE INDEX "flow_responses_flowId_receivedAt_idx" ON "flow_responses"("flowId", "receivedAt");

-- CreateIndex
CREATE UNIQUE INDEX "flow_responses_messageId_key" ON "flow_responses"("messageId");

-- CreateIndex
CREATE UNIQUE INDEX "tracked_links_code_key" ON "tracked_links"("code");

-- CreateIndex
CREATE INDEX "tracked_links_organizationId_createdAt_idx" ON "tracked_links"("organizationId", "createdAt");

-- CreateIndex
CREATE INDEX "tracked_links_campaignId_idx" ON "tracked_links"("campaignId");

-- CreateIndex
CREATE INDEX "tracked_links_contactId_idx" ON "tracked_links"("contactId");

-- CreateIndex
CREATE INDEX "link_clicks_organizationId_clickedAt_idx" ON "link_clicks"("organizationId", "clickedAt");

-- CreateIndex
CREATE INDEX "link_clicks_linkId_clickedAt_idx" ON "link_clicks"("linkId", "clickedAt");

-- CreateIndex
CREATE INDEX "link_clicks_campaignId_clickedAt_idx" ON "link_clicks"("campaignId", "clickedAt");

-- CreateIndex
CREATE UNIQUE INDEX "whatsapp_entry_links_slug_key" ON "whatsapp_entry_links"("slug");

-- CreateIndex
CREATE INDEX "whatsapp_entry_links_organizationId_idx" ON "whatsapp_entry_links"("organizationId");

-- CreateIndex
CREATE UNIQUE INDEX "chat_widgets_publicKey_key" ON "chat_widgets"("publicKey");

-- CreateIndex
CREATE INDEX "chat_widgets_organizationId_idx" ON "chat_widgets"("organizationId");

-- CreateIndex
CREATE INDEX "auto_reply_rules_organizationId_isActive_priority_idx" ON "auto_reply_rules"("organizationId", "isActive", "priority");

-- CreateIndex
CREATE INDEX "csat_responses_organizationId_sentAt_idx" ON "csat_responses"("organizationId", "sentAt");

-- CreateIndex
CREATE INDEX "csat_responses_contactId_status_idx" ON "csat_responses"("contactId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "csat_responses_conversationId_sentAt_key" ON "csat_responses"("conversationId", "sentAt");

-- CreateIndex
CREATE UNIQUE INDEX "campaign_variants_campaignId_key_key" ON "campaign_variants"("campaignId", "key");

-- CreateIndex
CREATE INDEX "sso_connections_organizationId_idx" ON "sso_connections"("organizationId");

-- CreateIndex
CREATE INDEX "user_identities_userId_idx" ON "user_identities"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "user_identities_connectionId_subject_key" ON "user_identities"("connectionId", "subject");

-- CreateIndex
CREATE INDEX "campaign_recipients_campaignId_variantKey_status_idx" ON "campaign_recipients"("campaignId", "variantKey", "status");

-- CreateIndex
CREATE INDEX "campaign_recipients_contactId_campaignId_idx" ON "campaign_recipients"("contactId", "campaignId");

-- CreateIndex
CREATE INDEX "conversations_organizationId_referralSourceId_idx" ON "conversations"("organizationId", "referralSourceId");

-- CreateIndex
CREATE INDEX "organizations_parentOrganizationId_idx" ON "organizations"("parentOrganizationId");

-- AddForeignKey
ALTER TABLE "product_catalogs" ADD CONSTRAINT "product_catalogs_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "products" ADD CONSTRAINT "products_catalogId_fkey" FOREIGN KEY ("catalogId") REFERENCES "product_catalogs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "whatsapp_flows" ADD CONSTRAINT "whatsapp_flows_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "flow_responses" ADD CONSTRAINT "flow_responses_flowId_fkey" FOREIGN KEY ("flowId") REFERENCES "whatsapp_flows"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tracked_links" ADD CONSTRAINT "tracked_links_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "link_clicks" ADD CONSTRAINT "link_clicks_linkId_fkey" FOREIGN KEY ("linkId") REFERENCES "tracked_links"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "whatsapp_entry_links" ADD CONSTRAINT "whatsapp_entry_links_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "chat_widgets" ADD CONSTRAINT "chat_widgets_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "auto_reply_rules" ADD CONSTRAINT "auto_reply_rules_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "csat_responses" ADD CONSTRAINT "csat_responses_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "campaign_variants" ADD CONSTRAINT "campaign_variants_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "campaigns"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "organizations" ADD CONSTRAINT "organizations_parentOrganizationId_fkey" FOREIGN KEY ("parentOrganizationId") REFERENCES "organizations"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sso_connections" ADD CONSTRAINT "sso_connections_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_identities" ADD CONSTRAINT "user_identities_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_identities" ADD CONSTRAINT "user_identities_connectionId_fkey" FOREIGN KEY ("connectionId") REFERENCES "sso_connections"("id") ON DELETE CASCADE ON UPDATE CASCADE;
