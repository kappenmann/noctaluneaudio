const crypto = require("crypto");
const API_ORIGIN = "https://api.freemius.com/v1";
const PRODUCTS = [
  { id: "48349", plan: "85517", tokenEnv: "FREEMIUS_NOCTATAPE_API_TOKEN", entitlementId: "noctatape", licenseSource: "single" },
  { id: "48352", plan: "85522", tokenEnv: "FREEMIUS_BUNDLE_API_TOKEN", entitlementId: "all_plugins", licenseSource: "bundle" }
];
class LicenseServiceError extends Error {
  constructor(code) { super(code); this.code = code; }
}
function extractString(value) { return typeof value === "string" ? value.trim() : ""; }
function normalizeKey(key) {
  const value = extractString(key);
  // Only normalize imported UUIDs; preserve case/punctuation of native keys.
  return /^(?:[a-f\d]{32}|[a-f\d]{8}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{12})$/i.test(value)
    ? value.replace(/-/g, "").toLowerCase() : value;
}
function validId(id) { return /^\d+$/.test(String(id || "")); }
function assertConfigured() {
  for (const product of PRODUCTS) {
    if (!extractString(process.env[product.tokenEnv])) throw new LicenseServiceError("configuration");
  }
}
function createContext() { return { deadline: Date.now() + 12000 }; }
async function request(context, product, suffix, options = {}) {
  const remaining = context.deadline - Date.now();
  if (remaining <= 0) throw new LicenseServiceError("timeout");
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), remaining);
  try {
    const response = await fetch(`${API_ORIGIN}/products/${product.id}${suffix}`, {
      method: options.body ? "POST" : "GET",
      headers: {
        Accept: "application/json",
        ...(options.public ? {} : { Authorization: `Bearer ${process.env[product.tokenEnv].trim()}` }),
        ...(options.body ? { "Content-Type": "application/json" } : {})
      },
      ...(options.body ? { body: JSON.stringify(options.body) } : {}),
      signal: controller.signal, redirect: "error"
    });
    const payload = await response.json().catch(() => null);
    if (!payload || typeof payload !== "object") throw new LicenseServiceError("malformed_response");
    if ([401,403,429].includes(response.status) || response.status >= 500) throw new LicenseServiceError("upstream_unavailable");
    return { ok: response.ok, payload };
  } catch (error) {
    if (error instanceof LicenseServiceError) throw error;
    throw new LicenseServiceError("upstream_unavailable");
  } finally { clearTimeout(timer); }
}
function licenseUsable(license, product, key) {
  if (!validId(license?.id) || !validId(license.user_id) ||
      String(license.plugin_id) !== product.id || String(license.plan_id) !== product.plan ||
      normalizeKey(license.secret_key) !== normalizeKey(key) ||
      license.environment == null || Number(license.environment) !== 0 ||
      license.is_cancelled !== false) return false;
  if (license.expiration != null) {
    const raw = String(license.expiration);
    const expiration = Date.parse(/(?:Z|[+-]\d\d:\d\d)$/.test(raw) ? raw : raw.replace(" ", "T") + "Z");
    if (!Number.isFinite(expiration) || expiration <= Date.now()) return false;
  }
  return true;
}
async function resolveLicense(context, key, requestedProductId) {
  if (requestedProductId !== "noctatape") return null;
  assertConfigured();
  for (const product of PRODUCTS) {
    let offset = 0;
    while (true) {
      const query = new URLSearchParams({ search: normalizeKey(key), count: "50", offset: String(offset) });
      const result = await request(context, product, `/licenses.json?${query}`);
      if (!result.ok || !Array.isArray(result.payload.licenses)) throw new LicenseServiceError("license_lookup");
      const page = result.payload.licenses;
      const matches = page.filter(license => normalizeKey(license.secret_key) === normalizeKey(key));
      if (matches.length > 1) throw new LicenseServiceError("ambiguous_license");
      if (matches.length === 1) {
        const license = matches[0];
        if (!licenseUsable(license, product, key)) return null;
        return { license, product, productId: "noctatape", certificateProductName: "NoctaTape" };
      }
      if (page.length < 50) break;
      offset += page.length;
    }
  }
  return null;
}
function deviceIdentity(resolved, key, instanceName) {
  // Older plugins send only their computer name. Keep the existing identity model.
  const uid = crypto.createHash("sha256")
    .update(JSON.stringify([resolved.product.id, normalizeKey(key), instanceName]))
    .digest("hex").slice(0, 32);
  return { uid, url: `https://www.noctaluneaudio.com/license-devices/${uid}` };
}
async function findInstall(context, resolved, device) {
  let offset = 0;
  while (true) {
    const query = new URLSearchParams({ license_id: String(resolved.license.id), url: device.url, count: "50", offset: String(offset) });
    const result = await request(context, resolved.product, `/installs.json?${query}`);
    if (!result.ok || !Array.isArray(result.payload.installs)) throw new LicenseServiceError("install_lookup");
    const page = result.payload.installs;
    const found = page.find(install => validId(install.id) &&
      String(install.plugin_id) === resolved.product.id &&
      String(install.license_id) === String(resolved.license.id) &&
      String(install.user_id) === String(resolved.license.user_id) &&
      install.url === device.url && install.is_active === true &&
      !install.is_uninstalled && !install.is_disconnected && !install.is_locked);
    if (found) return found;
    if (page.length < 50) return null;
    offset += page.length;
  }
}
async function activateLicense(context, resolved, key, instanceName) {
  const device = deviceIdentity(resolved, key, instanceName);
  const existing = await findInstall(context, resolved, device);
  if (existing) return { id: String(existing.id), reused: true };
  const result = await request(context, resolved.product, "/licenses/activate.json", {
    public: true,
    body: { license_key: resolved.license.secret_key, uid: device.uid, url: device.url, title: instanceName }
  });
  const code = result.payload.error?.code;
  if (code && code !== "license_activated") {
    if (["license_utilized", "license_expired", "invalid_license_key", "license_error"].includes(code)) {
      return { denied: true, quota: code === "license_utilized" };
    }
    throw new LicenseServiceError("activation_failed");
  }
  if (!result.ok && code !== "license_activated") throw new LicenseServiceError("activation_failed");
  // Never treat an arbitrary error as success; confirm this license/device binding.
  const confirmed = await findInstall(context, resolved, device);
  if (!confirmed || (!code && String(result.payload.install_id) !== String(confirmed.id))) throw new LicenseServiceError("activation_unconfirmed");
  return { id: String(confirmed.id), reused: code === "license_activated" };
}
async function licenseeName(context, resolved) {
  const result = await request(context, resolved.product, `/users/${resolved.license.user_id}.json?fields=id,first,last,email`);
  const user = result.payload;
  if (!result.ok || String(user.id) !== String(resolved.license.user_id)) throw new LicenseServiceError("user_lookup");
  return [extractString(user.first), extractString(user.last)].filter(Boolean).join(" ") || extractString(user.email);
}
module.exports = { LicenseServiceError, extractString, normalizeKey, assertConfigured, createContext,
  resolveLicense, deviceIdentity, activateLicense, licenseeName };
