export const ENTITLEMENTS_VERSION = "entitlements.v1";
export const ENTITLEMENTS = Object.freeze({
  anonymous: { maxFileBytes: 500_000_000, maxShareBytes: 500_000_000, maxFiles: 10, minExpirySeconds: 86_400, maxExpirySeconds: 86_400, defaultExpirySeconds: 86_400, dailyBytes: 1_000_000_000, rollingBytes: 5_000_000_000, activeShares: 2 },
  free: { maxFileBytes: 2_000_000_000, maxShareBytes: 2_000_000_000, maxFiles: 50, minExpirySeconds: 86_400, maxExpirySeconds: 7 * 86_400, defaultExpirySeconds: 7 * 86_400, dailyBytes: 5_000_000_000, rollingBytes: 50_000_000_000, activeShares: 10 },
  premium: { maxFileBytes: 25_000_000_000, maxShareBytes: 25_000_000_000, maxFiles: 200, minExpirySeconds: 86_400, maxExpirySeconds: 30 * 86_400, defaultExpirySeconds: 7 * 86_400, dailyBytes: 100_000_000_000, rollingBytes: 1_000_000_000_000, activeShares: 100 }
});

export function policyFor(tier = "anonymous") {
  const policy = ENTITLEMENTS[tier];
  if (!policy) throw new Error("UNKNOWN_ENTITLEMENT");
  return { version: ENTITLEMENTS_VERSION, tier, ...policy };
}

export function validateUploadPolicy({ tier, declaredBytes, fileCount = 1, expirySeconds }) {
  const policy = policyFor(tier);
  if (!Number.isSafeInteger(declaredBytes) || declaredBytes < 0 || declaredBytes > policy.maxFileBytes) throw new Error("FILE_TOO_LARGE");
  if (!Number.isSafeInteger(fileCount) || fileCount < 1 || fileCount > policy.maxFiles) throw new Error("FILE_COUNT_EXCEEDED");
  const expiry = expirySeconds ?? policy.defaultExpirySeconds;
  if (tier === "anonymous" && expiry !== policy.defaultExpirySeconds) throw new Error("CUSTOM_EXPIRY_NOT_ALLOWED");
  if (!Number.isSafeInteger(expiry) || expiry < policy.minExpirySeconds || expiry > policy.maxExpirySeconds) throw new Error("EXPIRY_OUT_OF_RANGE");
  return { policy, expirySeconds: expiry };
}
