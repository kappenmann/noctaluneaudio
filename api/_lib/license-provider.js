const legacy = {
  activate: require("./legacy-activate-license"),
  validate: require("./legacy-validate-license")
};
const freemius = require("./freemius-handlers");
function dispatch(operation) {
  return (request, response) => {
    const provider = (process.env.LICENSE_PROVIDER || "lemonsqueezy").trim().toLowerCase();
    if (provider === "freemius") return freemius[operation](request, response);
    if (provider === "lemonsqueezy") return legacy[operation](request, response);
    response.status(503).setHeader("Content-Type", "application/json");
    response.setHeader("Cache-Control", "no-store");
    return response.json({ [operation === "activate" ? "activated" : "valid"]: false, error: "License provider is not configured." });
  };
}
module.exports = { dispatch };
