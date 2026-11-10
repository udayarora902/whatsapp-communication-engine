-- CreateIndex
CREATE INDEX "campaigns_organizationId_startedAt_idx" ON "campaigns"("organizationId", "startedAt");

-- CreateIndex
CREATE INDEX "integration_events_eventType_status_idx" ON "integration_events"("eventType", "status");
