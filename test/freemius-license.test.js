const { test } = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const activate = require("../api/activate-license");
const validate = require("../api/validate-license");
const cert = require("../api/_lib/license-certificate");
const service = require("../api/_lib/freemius-license");
const originalKey = "AABBCCDD-1234-4ABC-8DEF-001122334455";
const canonicalKey = originalKey.replace(/-/g, "").toLowerCase();
const keyPair = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
const privatePem = keyPair.privateKey.export({ type: "pkcs8", format: "pem" });
function fixture(options = {}) {
  process.env.LICENSE_PROVIDER = "freemius";
  process.env.FREEMIUS_NOCTATAPE_API_TOKEN = "test-standalone-token";
  process.env.FREEMIUS_BUNDLE_API_TOKEN = "test-bundle-token";
  process.env.LICENSE_SIGNING_PRIVATE_KEY = privatePem;
  const product = options.bundle ? "48352" : "48349";
  const license = {
    id: "101", plugin_id: product, plan_id: options.bundle ? "85522" : "85517", user_id: "77",
    secret_key: canonicalKey, environment: 0, is_cancelled: false, expiration: null, quota: options.unlimited ? null : 5,
    ...options.license
  };
  const installs = [];
  const calls = [];
  const response = (payload, status = 200) => ({ ok: status >= 200 && status < 300, status, json: async () => payload });
  global.fetch = async (input, config) => {
    const url = new URL(input); const method = config.method || "GET";
    calls.push({ url, config });
    assert.equal(url.origin, "https://api.freemius.com");
    if (options.outage) return response({ error: { code: "server_error" } }, 503);
    if (options.malformed) return response({ unexpected: true });
    const pid = url.pathname.split("/")[3];
    if (method === "GET") assert.equal(config.headers.Authorization, `Bearer ${pid === "48349" ? "test-standalone-token" : "test-bundle-token"}`);
    if (url.pathname.endsWith("/licenses.json")) {
      assert.equal(url.searchParams.get("search"), canonicalKey);
      if (options.pagination && url.searchParams.get("offset") === "0") {
        return response({ licenses: Array.from({ length: 50 }, (_, i) => ({ secret_key: "unrelated" + i })) });
      }
      return response({ licenses: pid === product && !options.notFound ? [license] : [] });
    }
    if (url.pathname.endsWith("/users/77.json")) return response({ id: "77", first: "Test", last: "Customer", email: "test@example.invalid" });
    if (url.pathname.endsWith("/installs.json")) return response({ installs });
    if (url.pathname.endsWith("/licenses/activate.json")) {
      assert.equal(config.headers.Authorization, undefined, "Public activation must not send product token");
      const body = JSON.parse(config.body);
      assert.equal(body.uid.length, 32);
      assert.equal(body.license_key, canonicalKey);
      assert.equal(body.title, "Studio PC");
      if (options.quota) return response({ error: { code: "license_utilized" } }, 400);
      if (options.unconfirmed) return response({ install_id: "501" });
      installs.push({ id: "501", plugin_id: product, user_id: "77", license_id: options.wrongBinding ? "999" : "101", url: body.url, is_active: true });
      if (options.alreadyActivated) return response({ error: { code: "license_activated" } }, 400);
      return response({ install_id: "501", user_secret_key: "must-not-leak", install_api_token: "must-not-leak" });
    }
    throw new Error("Unexpected request: " + url.pathname);
  };
  return { calls, license, installs };
}
async function call(handler, body = {}, method = "POST") {
  const result = { statusCode: null, headers: {}, payload: null };
  const response = {
    status(code) { result.statusCode = code; return this; },
    setHeader(key, value) { result.headers[key] = value; return this; },
    json(payload) { result.payload = payload; return this; }
  };
  await handler({ method, body: { licenseKey: originalKey, instanceName: "Studio PC", ...body } }, response);
  return result;
}
test("legacy client validates without a productId and without consuming an activation", async () => {
  const f = fixture(); const r = await call(validate);
  assert.deepEqual(r.payload, { valid: true });
  assert.equal(f.calls.length, 1);
  assert.equal(r.headers["Cache-Control"], "no-store");
});
test("activation preserves original key spelling, fields and RSA-SHA256 signature", async () => {
  const f = fixture(); const r = await call(activate);
  assert.equal(r.payload.activated, true);
  const c = JSON.parse(r.payload.activationCertificate);
  assert.equal(c.licenseKey, originalKey); assert.equal(c.product, "NoctaTape");
  assert.equal(c.instanceName, "Studio PC"); assert.equal(c.licenseeName, "Test Customer");
  assert.equal(c.licenseSource, "single"); assert.equal(c.instanceId, "501");
  assert.ok(crypto.verify("RSA-SHA256", Buffer.from(r.payload.activationCertificate), {
    key: keyPair.publicKey, padding: crypto.constants.RSA_PKCS1_PADDING
  }, Buffer.from(r.payload.activationSignature, "base64")));
  assert.deepEqual(Object.keys(r.payload).sort(), ["activated", "licenseeName", "activationCertificate", "activationSignature", "reusedExistingInstance", "instanceId"].sort());
  assert.ok(!JSON.stringify(r.payload).includes("must-not-leak"));
  const second = await call(activate);
  assert.equal(second.payload.reusedExistingInstance, true);
  assert.equal(f.calls.filter(c => c.config.method === "POST").length, 1);
});
test("bundle licenses grant NoctaTape under the bundle token", async () => {
  fixture({ bundle: true }); const r = await call(activate);
  assert.equal(r.payload.activated, true);
  const c = JSON.parse(r.payload.activationCertificate);
  assert.equal(c.product, "NoctaTape"); assert.equal(c.licenseSource, "bundle"); assert.equal(c.entitlementId, "all_plugins");
});
test("full quota is denied by Freemius; quota is never edited", async () => {
  const f = fixture({ quota: true }); const r = await call(activate);
  assert.equal(r.payload.activated, false); assert.match(r.payload.error, /limit/);
  assert.ok(f.calls.every(c => c.config.method !== "PUT"));
});
test("unlimited quota licenses activate normally", async () => {
  fixture({ unlimited: true }); assert.equal((await call(activate)).payload.activated, true);
});
test("cancelled, expired, wrong-plan and sandbox licenses cannot issue certificates", async () => {
  for (const license of [{ is_cancelled: true }, { expiration: "2000-01-01 00:00:00" }, { expiration: "nonsense" }, { plan_id: "1" }, { environment: 1 }]) {
    const f = fixture({ license }); const r = await call(activate);
    assert.equal(r.payload.activated, false); assert.equal(f.calls.filter(c => c.config.method === "POST").length, 0);
  }
});
test("unknown key, wrong product and invalid requests fail without activation", async () => {
  fixture({ notFound: true }); assert.equal((await call(validate)).payload.valid, false);
  const f = fixture(); assert.equal((await call(activate, { productId: "noctadrive" })).payload.activated, false);
  assert.equal(f.calls.length, 0);
  assert.equal((await call(activate, { licenseKey: "" })).statusCode, 400);
  assert.equal((await call(activate, {}, "GET")).statusCode, 405);
});
test("outages and malformed responses fail closed without leaking API data", async () => {
  for (const options of [{ outage: true }, { malformed: true }, { wrongBinding: true }, { unconfirmed: true }]) {
    fixture(options); const r = await call(activate);
    assert.equal(r.statusCode, 502); assert.equal(r.payload.activated, false);
  }
});
test("already-activated error needs verified device/license binding", async () => {
  fixture({ alreadyActivated: true }); const r = await call(activate);
  assert.equal(r.payload.activated, true); assert.equal(r.payload.reusedExistingInstance, true);
});
test("paginated license search finds exact key, not unrelated search matches", async () => {
  fixture({ pagination: true }); assert.equal((await call(validate)).payload.valid, true);
});
test("missing token fails closed; no automatic fallback revives cancelled licenses", async () => {
  const f = fixture(); delete process.env.FREEMIUS_BUNDLE_API_TOKEN;
  assert.equal((await call(activate)).statusCode, 503); assert.equal(f.calls.length, 0);
});
test("existing certificate remains independently verifiable after provider switch", () => {
  const old = cert.buildActivationCertificate({ licenseKey: originalKey, licenseeName: "Old Customer", instanceName: "Studio PC", instanceId: "old-lemon-uuid" });
  const signature = cert.signActivationCertificate(old, privatePem);
  delete process.env.LEMON_SQUEEZY_API_KEY;
  process.env.LICENSE_PROVIDER = "freemius";
  assert.equal(cert.verifyActivationSignature(old, signature, privatePem), true);
  assert.equal(service.normalizeKey(originalKey), canonicalKey);
  assert.equal(service.normalizeKey("sk_Native-Key"), "sk_Native-Key");
});
test("provider selection keeps Lemon Squeezy until explicit cutover", async () => {
  delete process.env.LICENSE_PROVIDER;
  assert.equal((await call(validate, {}, "GET")).statusCode, 405);
  process.env.LICENSE_PROVIDER = "typo";
  assert.equal((await call(validate)).statusCode, 503);
});
