-- CreateIndex
CREATE INDEX "link_clicks_organizationId_contactId_clickedAt_idx" ON "link_clicks"("organizationId", "contactId", "clickedAt");
