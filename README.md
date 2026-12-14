# Noctalune Audio Landing Page

Lightweight static landing page for **Noctalune Audio** and **NoctaTape**, built with plain HTML, CSS, and JavaScript for easy hosting on standard IONOS webspace.

## Files

- `index.html` - page structure and content
- `styles.css` - layout, theme, and responsive styling
- `script.js` - small UX helpers for reveal animation and newsletter form handling

## Deploy On IONOS

1. Open your IONOS webspace or FTP access.
2. Upload `index.html`, `styles.css`, and `script.js` to the target web directory, usually the site root such as `/htdocs`.
3. If an existing `index.html` is already there and should stay live, back it up first and deploy these files to a subfolder or merge carefully.
4. Visit your domain to confirm the page loads correctly on desktop and mobile.

No build step is required.

## Launch Notes

- The hero **Buy Now** button links to `/shop`.
- The newsletter form posts to `/api/subscribe`.
- The default Brevo list ID is `4`; if `BREVO_LIST_ID` is set in the hosting environment, make sure it is also set to `4`.

## Notes

- The newsletter form requires `BREVO_API_KEY` in the hosting environment.
- The design is responsive and intended to work as a simple deploy-anywhere static page.

## Freemius licensing and Vercel cutover

The public plugin endpoints remain `/api/validate-license` and `/api/activate-license`.
No plugin update is required for the inspected NoctaTape client: its existing local
certificates remain valid independently of the license provider. Keep the existing
`LICENSE_SIGNING_PRIVATE_KEY` unchanged. The certificate helper and signature scheme
have not changed. The certificate preserves the submitted license-key spelling.

### Vercel environment variables

In Project Settings > Environment Variables add these server-side values for the
environment being deployed (start with Preview if desired):

| Variable | Value |
| --- | --- |
| `FREEMIUS_NOCTATAPE_API_TOKEN` | Product-scoped API Bearer token from NoctaTape product 48349 |
| `FREEMIUS_BUNDLE_API_TOKEN` | Product-scoped API Bearer token from Everything Bundle product 48352 |
| `LICENSE_PROVIDER` | `freemius` to switch; `lemonsqueezy` to roll back |
| `LICENSE_SIGNING_PRIVATE_KEY` | Keep the existing value; do not generate or replace it |

Tokens belong only in Vercel's environment settings, never in repository files or
variables prefixed `NEXT_PUBLIC_`. Save both product tokens before changing the
provider. Redeploy after editing variables: changes do not affect existing deployments.

With `LICENSE_PROVIDER` absent, this code continues using Lemon Squeezy, allowing
deployment before the new secrets are configured. Once `freemius` is selected,
missing tokens or an upstream failure return an error; they never fall back to
Lemon Squeezy and accidentally accept a license revoked in Freemius.

Configured entitlement mapping:

- NoctaTape: Freemius product `48349`, plan `85517`, grants `noctatape`.
- Everything Bundle: Freemius product `48352`, plan `85522`, grants `noctatape`.
- Pricing IDs are not needed for validation/activation. Per-license quotas remain
  managed by Freemius; this service does not change them.

New activations use a stable 32-character UID derived from the product, license key
and computer name already supplied by old plugins. The device URL stored with
Freemius is an identifier, not a new public website endpoint. A confirmed existing
install for that license/device is reused instead of consuming another slot.
Different computers with identical names cannot be distinguished by the old client.

### Verification after redeployment

1. Reopen an already activated plugin without clearing its settings. It should
   continue to work from its existing local certificate, including while offline.
2. With a dedicated test license, validate and activate an unactivated installation.
3. Check that the signed certificate is accepted and Freemius shows one activation.
4. Repeat on the same computer; Freemius's activation count should not increase.
5. Test a bundle key and a license at its quota. Cancelled or expired licenses must
   fail online validation. Local certificates are perpetual and cannot be revoked
   remotely by this existing plugin design.

The old Lemon Squeezy activation records are not automatically copied. Existing
offline certificates continue to work, but those devices are not represented in
Freemius's activation counter until registered there. Keep the export for support;
do not force existing customers to reactivate just to populate that counter.

### Backup and rollback

The complete pre-migration version is preserved on branch
`backup/lemonsqueezy-2026-12-14`, commit `043fe521f449059d55656c73eee96e5aadd763b2`.
The original handlers are also retained in `api/_lib/legacy-activate-license.js`
and `api/_lib/legacy-validate-license.js` (only their relative imports changed).
To roll back, set `LICENSE_PROVIDER=lemonsqueezy` and redeploy. Keep the old Lemon
environment variables while rollback is needed. This changes online checks only;
it does not alter customers' saved certificates.

Run offline regression tests with `node --test test/freemius-license.test.js`.
Live activation must still be verified with the configured Vercel/Freemius account.

API references:
- https://freemius.com/help/api/licenses/list/
- https://freemius.com/help/api/licenses/activate/
- https://freemius.com/help/api/installations/list-installs/
- https://freemius.com/help/api/users/retrieve/

## Legacy Lemon Squeezy License Entitlements

The license API endpoints default missing `productId` values to `noctatape` for older plugin clients. Lemon Squeezy still validates every key through `/v1/licenses/validate`; the backend then checks whether the returned Lemon `product_id` or `variant_id` grants the requested product before validation or activation succeeds.

Required Vercel environment variables:

- `LEMON_SQUEEZY_API_KEY` - Lemon Squeezy API key.
- `LICENSE_SIGNING_PRIVATE_KEY` - RSA private key used to sign activation certificates.
- `LEMON_NOCTATAPE_PRODUCT_IDS` - comma-separated Lemon product IDs for standalone NoctaTape licenses.
- `LEMON_NOCTATAPE_VARIANT_IDS` - comma-separated Lemon variant IDs for standalone NoctaTape licenses.

Optional bundle environment variables:

- `LEMON_ALL_PLUGINS_BUNDLE_PRODUCT_IDS` - comma-separated Lemon product IDs for the all-plugins bundle. Defaults to the Everything Bundle product ID `1051836`.
- `LEMON_ALL_PLUGINS_BUNDLE_VARIANT_IDS` - comma-separated Lemon variant IDs for the all-plugins bundle. Defaults to the Everything Bundle variant ID `1649605`.
- `LEMON_ALL_PLUGINS_BUNDLE_GRANTS` - comma-separated product IDs granted by the bundle, defaults to `noctatape`.

Activation is idempotent per license key and `instanceName`: if Lemon Squeezy already
contains an instance with the same computer name, the backend reissues the signed
activation certificate instead of consuming another activation slot.

For more products or bundles without code changes, set JSON environment variables instead:

```json
LEMON_LICENSE_PRODUCTS_JSON={
  "noctatape": {
    "certificateProductName": "NoctaTape",
    "singleProductIds": ["12345"],
    "singleVariantIds": ["67890"]
  }
}
```

```json
LEMON_LICENSE_BUNDLES_JSON={
  "all_plugins": {
    "productIds": ["11111"],
    "variantIds": ["22222"],
    "grants": ["noctatape"]
  }
}
```

