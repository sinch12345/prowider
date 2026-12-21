ALTER TABLE "Provider"
  ADD CONSTRAINT "provider_quota_used_range"
  CHECK ("quotaUsed" >= 0 AND "quotaUsed" <= "monthlyQuota");