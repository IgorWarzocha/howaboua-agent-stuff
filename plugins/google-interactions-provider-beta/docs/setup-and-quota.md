# Howaboua Google: Setup and Quota

## Tools

- `howaboua__google_interactions__provider__status`: Inspect accessible Howaboua Google providers in the current session (`ultraConfigured`, `ultraSource`, and per-provider `thing`, `name`, `method`, `status`, `promptCache`, `promptCacheRetention`, `modelCount`).
  - Pass `{ includeUsage: true }` to fetch live Google AI Ultra quota (`usage` or `usageError` if the quota check fails or times out).

## Google AI Ultra OAuth Setup

Google approves each Ultra OAuth client per application:

- Owners configure the Google AI Ultra OAuth Client ID and Client Secret in **This Pi → Howaboua Google Ultra OAuth** (`pi.secrets` Vault).
- Saving or clearing Vault credentials takes effect immediately without restarting Pi.
- When no Vault credentials are stored, Pi falls back to `HOWABOUA_GOOGLE_ULTRA_CLIENT_ID` and `HOWABOUA_GOOGLE_ULTRA_CLIENT_SECRET`.
- If a provider reports `status: "signInAgain"`, a person must sign in again on that provider's settings page.
