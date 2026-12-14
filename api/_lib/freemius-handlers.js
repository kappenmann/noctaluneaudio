const service = require("./freemius-license");
const certificate = require("./license-certificate");
function sendJson(response, status, payload) {
  response.status(status).setHeader("Content-Type", "application/json");
  response.setHeader("Cache-Control", "no-store");
  return response.json(payload);
}
function handler(activation) {
  const flag = activation ? "activated" : "valid";
  return async (request, response) => {
    if (request.method !== "POST") {
      response.setHeader("Allow", "POST");
      return sendJson(response, 405, { [flag]: false, error: "Method not allowed." });
    }
    const body = request.body && typeof request.body === "object" ? request.body : {};
    const key = service.extractString(body.licenseKey);
    const name = service.extractString(body.instanceName);
    const productId = service.extractString(body.productId || "noctatape").toLowerCase();
    if (!key || key.length > 512 || (activation && (!name || name.length > 512))) {
      return sendJson(response, 400, { [flag]: false, error: !key ? "A license key is required." : "Invalid activation details." });
    }
    try {
      const context = service.createContext();
      const resolved = await service.resolveLicense(context, key, productId);
      if (!resolved) return sendJson(response, 200, { [flag]: false });
      if (!activation) return sendJson(response, 200, { valid: true });
      // Check signing configuration before consuming an activation slot.
      const privateKey = certificate.loadPrivateKeyPem();
      const probe = certificate.signActivationCertificate("signing-configuration-check", privateKey);
      if (!certificate.verifyActivationSignature("signing-configuration-check", probe, privateKey)) throw new Error("Signing configuration");
      const licenseeName = await service.licenseeName(context, resolved);
      const instance = await service.activateLicense(context, resolved, key, name);
      if (instance.denied) return sendJson(response, 200, {
        activated: false, error: instance.quota ? "Your license activation limit has been reached." : "License activation failed."
      });
      const activationCertificate = certificate.buildActivationCertificate({
        // Keep submitted UUID spelling: the existing plugin compares it exactly.
        licenseKey: key, licenseeName, instanceName: name,
        productName: resolved.certificateProductName, productId: resolved.productId,
        entitlementId: resolved.product.entitlementId, licenseSource: resolved.product.licenseSource,
        instanceId: instance.id
      });
      const activationSignature = certificate.signActivationCertificate(activationCertificate, privateKey);
      if (!certificate.verifyActivationSignature(activationCertificate, activationSignature, privateKey)) throw new Error("Signature verification");
      return sendJson(response, 200, {
        activated: true, licenseeName, activationCertificate, activationSignature,
        reusedExistingInstance: instance.reused, instanceId: instance.id
      });
    } catch (error) {
      console.warn("[license] Request failed:", error instanceof service.LicenseServiceError ? error.code : "internal");
      return sendJson(response, error.code === "configuration" ? 503 : 502, {
        [flag]: false, error: "License service is currently unavailable. Please try again later."
      });
    }
  };
}
module.exports = { activate: handler(true), validate: handler(false) };
