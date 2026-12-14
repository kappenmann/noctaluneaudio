(() => {
  "use strict";
  const products = {
    noctatape: { product_id: 48349, plan_id: 85517, pricing_id: 134286, title: "NoctaTape" },
    "everything-bundle": { product_id: 48352, plan_id: 85522, pricing_id: 134290, title: "Everything Bundle" }
  };
  let libraryPromise;
  const checkouts = new Map();
  function loadCheckout() {
    if (window.FS && typeof window.FS.Checkout === "function") return Promise.resolve();
    if (libraryPromise) return libraryPromise;
    libraryPromise = new Promise((resolve, reject) => {
      const script = document.createElement("script");
      const timeout = window.setTimeout(() => reject(new Error("Checkout load timed out")), 8000);
      script.src = "https://checkout.freemius.com/js/v1/";
      script.onload = () => {
        window.clearTimeout(timeout);
        if (window.FS && typeof window.FS.Checkout === "function") resolve();
        else reject(new Error("Checkout unavailable"));
      };
      script.onerror = () => {
        window.clearTimeout(timeout);
        reject(new Error("Checkout unavailable"));
      };
      document.head.appendChild(script);
    });
    return libraryPromise;
  }
  document.querySelectorAll("a[data-freemius-product]").forEach((link) => {
    let opening = false;
    link.addEventListener("click", async (event) => {
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const product = products[link.dataset.freemiusProduct];
      if (!product) return;
      event.preventDefault();
      if (opening) return;
      opening = true;
      link.setAttribute("aria-busy", "true");
      try {
        // Load third-party checkout only after the visitor chooses to buy.
        await loadCheckout();
        if (!checkouts.has(product.product_id)) {
          checkouts.set(product.product_id, new window.FS.Checkout({
            ...product, billing_cycle: "lifetime", currency: "usd"
          }));
        }
        checkouts.get(product.product_id).open({
          ...product, billing_cycle: "lifetime", currency: "usd"
        });
      } catch (error) {
        // A regular hosted checkout remains available if overlay loading is blocked.
        window.location.assign(link.href);
      } finally {
        opening = false;
        link.removeAttribute("aria-busy");
      }
    });
  });
})();
