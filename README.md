# ThronomedICE (MEDICE)

ThronomedICE is a patient and family health-monitoring prototype. This branch prepares account, patient-profile, subscription, device, preference, and consent-record flows for review. It is not a live patient service.

## Current branch status

- Patient accounts are independent of hospital enrollment. One account can contain multiple patient profiles.
- Child profiles under 18 are free. Adult profiles use the agreed €10/month basic plan or €15/month plan with blood-pressure support. Billing is per adult profile.
- Adult payment access is activated only after a Stripe subscription event confirms an active period. Payment keys and webhook signing secret must be configured before this flow can work.
- Health identifiers are optional. The new routes store an HMAC lookup value rather than the raw AMKA/identifier; `MEDICE_PII_HMAC_KEY` is required.
- The legacy `patients.national_health_id` database column still exists for compatibility. No automatic migration reindexes or removes values left by an older prototype; inspect and migrate that data before any real identifier is entered.
- Native BLE code exists for ThronomedICE, ThermoDOC, and Genial T31. The browser-side connector accepts only the ThronomedICE JSON profile and standard Bluetooth Health Thermometer profile. Hardware interoperability still needs hands-on validation on Android and iOS devices.
- Preferences can be saved privately on a patient profile. Sharing is scoped by hospital and is separate from patient registration.
- Consent currently records a typed-name declaration and a digest submission. The name is not identity-verified, the declaration is not a verified electronic signature, and no blockchain-finality observer currently confirms it. Hospital sharing stays disabled until those checks exist.
- The hospital API router is intentionally not included in the public FastAPI app. The hospital pages are a synthetic demo only. Real nurse accounts, AMKA lookup, fever-to-staff notifications, patient history access, and bed assignment are not live features yet.
- The React Native app source targets Android and iOS. Installable builds still require the real EAS project ID and Firebase native configuration files, followed by device testing. No signed APK/IPA is included here.
- Do not use the preview or this branch with real patient information or for clinical decisions.

## Monthly prices

| Profile | Monthly price |
|---|---:|
| Child under 18 | Free |
| Adult, basic | €10 |
| Adult, with blood-pressure support | €15 |

Hospital pricing is a separate B2B offer and is not included in these patient prices. The proposed model treats future miner rewards as ThronosLabs revenue used to recover the hospital service cost, with the hospital service becoming free after 10 years. That model still needs a cost and reward sustainability calculation before an offer is sent.

## Backend configuration required before staging

Set these as Railway service variables; never commit their values:

| Variable | Purpose |
|---|---|
| `DATABASE_URL` | Persistent database for accounts, profiles, readings, billing and consent records |
| `MEDICE_AUTH_SECRET` | At least 32 bytes of entropy for short-lived patient API bearer tokens |
| `MEDICE_PII_HMAC_KEY` | At least 32 bytes of entropy for deterministic, non-reversible health-ID lookup |
| `STRIPE_API_KEY` | Stripe Checkout subscription creation |
| `STRIPE_WEBHOOK_SECRET` | Signed Stripe webhook verification |
| `MEDICE_WEB_APP_URL` | HTTPS return URL for Checkout; defaults to `https://medice.thronoschain.org` |
| `THRONOS_CHAIN_MODE` and native API credentials | Chain digest submission; a submission is not finality confirmation |

Changing a secret after storing HMAC health-ID indexes requires a planned key rotation and re-indexing path. The current branch does not implement that migration.

## Repository map

| Path | Purpose |
|---|---|
| `main.py` | FastAPI setup, startup and public preview routes |
| `auth.py`, `patient_api.py` | Patient-account authentication, profiles, billing, readings, devices, preferences and consent records |
| `hospital_api.py` | Restricted hospital API prototype; deliberately not mounted in the public app |
| `reseller_api.py` | Device activation-code and reseller routes; code trials apply to one selected adult profile |
| `blockchain.py` | Thronos chain event and consent-digest client |
| `frontend/` | Patient web/PWA screens and synthetic hospital preview |
| `mobile/` | React Native Android/iOS source and BLE adapters |
| `local_analyzer.py`, `vital_analyzer.py` | Prototype analysis code; thresholds and clinical behavior are not validated |
| `firmware/`, `hardware/`, `contracts/` | Device and chain prototypes |

## Local development

From `frontend/`, run `npm install` and `npm run dev`. For the API, install `requirements.txt` and run `uvicorn main:app`. The API creates database tables on startup; production schema changes should use a reviewed migration process rather than relying on `create_all`.

## Hospital collaboration

The public hospital demo uses `DEMO-` identifiers and synthetic readings. Production hospital onboarding remains a ThronosLabs-managed process. Before a real pilot, the system still needs institution and staff identity verification, role-scoped access, a verified consent process for adults and guardians, a chain-finality verifier, audit and retention controls, a nurse workflow, tested alert delivery, hospital-approved bed assignment integration, and the required privacy, security, clinical and regulatory review.

## Mobile builds

See [`mobile/BUILD.md`](mobile/BUILD.md). EAS/Firebase configuration and real Android/iOS hardware are prerequisites for native builds and BLE verification.
