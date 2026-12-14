# ThronomedICE (MEDICE)

ThronomedICE is a patient and family health-monitoring prototype. This branch prepares account, patient-profile, subscription, device, preference, and consent-record flows for review. It is not a live patient service.

## Current branch status

- Patient accounts are independent of hospital enrollment. One account can contain multiple patient profiles.
- Child profiles under 18 are free. Adult profiles use the agreed €10/month basic plan or €15/month plan with blood-pressure support. Billing is per adult profile.
- Adult payment access is activated only after a Stripe subscription event confirms an active period. Payment keys and webhook signing secret must be configured before this flow can work.
- Health identifiers are optional. The new routes store an HMAC lookup value rather than the raw AMKA/identifier; `MEDICE_PII_HMAC_KEY` is required.
- The legacy `patients.national_health_id` database column still exists for compatibility. No automatic migration reindexes or removes values left by an older prototype; inspect and migrate that data before any real identifier is entered.
- Native BLE code exists for ThronomedICE, ThermoDOC, and Genial T31. The patient PWA can use Web Bluetooth in supported browsers such as Chrome on Android, with ThronomedICE JSON and standard Bluetooth Health Thermometer decoding. iOS Safari/PWA does not provide Web Bluetooth, so iPhone BLE requires the native app or a gateway. Hardware interoperability still needs hands-on validation on Android and iOS devices.
- Preferences can be saved privately on a patient profile. Sharing is scoped by hospital and is separate from patient registration.
- Consent currently records a typed-name declaration and a digest submission. The name is not identity-verified, the declaration is not a verified electronic signature, and no blockchain-finality observer currently confirms it. Hospital sharing stays disabled until those checks exist.
- The hospital API is mounted for synthetic staging with separate staff credentials and admin/nurse/doctor roles. The ThronosLabs platform super admin creates hospital tenants and hospital admins, records final checks, and activates a tenant only after final review and deposit confirmation. Hospital admins manage nurses/doctors and shifts, and see aggregate director charts; patient lookup, clinical notes, alerts and patient-level shift tools are restricted to nurses/doctors and remain consent-gated. No hospital patient-file or HIS/EMR import is enabled.
- The typed-name declaration is not verified identity or a qualified electronic signature. There is no blockchain-finality observer, so this branch cannot establish a chain-confirmed consent by itself. Do not manually mark a consent confirmed for real patient data.
- The nurse worklist refreshes while open and can use foreground browser notifications. FCM records whether the provider accepted a push request; this does not prove that a handset displayed it. Background Android/iOS push and hospital-approved HIS/EMR/ADT integration are not configured. Local bed assignments do not constitute an admission or transfer.
- Tablet-ready shift/clinical-entry screens are available at `/hospital/shift`. Clinical entries are append-only and encrypted using `MEDICE_CLINICAL_RECORD_KEY`; key rotation, cohort statistics, AI training, FHIR exchange, and inter-hospital transfer are not implemented. Do not enter real patient information in this prototype.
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
| `MEDICE_HOSPITAL_AUTH_SECRET` | At least 32 bytes of entropy for separate, short-lived hospital staff sessions |
| `MEDICE_PLATFORM_AUTH_SECRET` | At least 32 bytes of entropy for the separate ThronosLabs super-admin session; keep this independent from other secrets |
| `MEDICE_PII_HMAC_KEY` | At least 32 bytes of entropy for deterministic, non-reversible health-ID lookup |
| `MEDICE_CLINICAL_RECORD_KEY` | Fernet key for encryption of hospital shift notes and clinical-record payloads; a secure provisioning and key-rotation plan is required |
| `MEDICE_TEMPERATURE_OBSERVATION_C` | Non-diagnostic observation threshold in °C; defaults to `38.0` |
| `FCM_PROJECT_ID`, `FCM_CREDENTIALS_PATH` | Optional server-side Firebase sender settings; a mobile/web push client and device registration are still required |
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
| `hospital_api.py`, `hospital_auth.py` | Hospital staff login/roles, consent-gated lookup, shifts, append-only events, encrypted clinical records, audit, alerts, and local bed workflow |
| `platform_auth.py`, `provision_platform_admin.py` | ThronosLabs control-plane sessions and trusted-shell bootstrap/rotation for platform administrators |
| `provision_hospital_staff.py` | Trusted-shell nurse/doctor provisioning; hospital administrator accounts are controlled by the ThronosLabs super-admin flow |
| `reseller_api.py` | Device activation-code and reseller routes; code trials apply to one selected adult profile |
| `blockchain.py` | Thronos chain event and consent-digest client |
| `frontend/` | Patient web/PWA screens and synthetic hospital preview |
| `mobile/` | React Native Android/iOS source and BLE adapters |
| `local_analyzer.py`, `vital_analyzer.py` | Prototype analysis code; thresholds and clinical behavior are not validated |
| `firmware/`, `hardware/`, `contracts/` | Device and chain prototypes |

## Local development

From `frontend/`, run `npm install` and `npm run dev`. For the API, install `requirements.txt` and run `uvicorn main:app`. The API creates database tables on startup; production schema changes should use a reviewed migration process rather than relying on `create_all`.

## Tests

Install the development dependencies with `pip install -r requirements-dev.txt`, then run `python -m pytest -q`. The API tests use an isolated in-memory SQLite database and synthetic accounts only.

## Hospital collaboration

The public hospital demo is at `/hospital/demo` and uses only fixed synthetic patients, readings, shifts, and dashboard charts. The ThronosLabs control plane is at `/hospital/platform-admin`; bootstrap its first individual account from a trusted shell with `provision_platform_admin.py`. It creates an inactive tenant and its first hospital admin only after institutional and representative checks. Activate the tenant only after the final review and deposit are confirmed. Hospital admins sign in at `/hospital/login`, manage staff and shifts at `/hospital/admin`, and do not have patient-level clinical access or a patient-data import tool.

See [`docs/HOSPITAL_ADMIN_SETUP.md`](docs/HOSPITAL_ADMIN_SETUP.md) for role boundaries, control-plane setup, tenant activation, and demo/data rules.

See [`docs/HOSPITAL_NODE_PARTICIPATION.md`](docs/HOSPITAL_NODE_PARTICIPATION.md) for the planned patient-at-home, contracted-hospital, and on-premises Thronos node boundary. A hospital node starts read-only and receives no patient data. Automatic node rewards are not currently implemented in the live block path.

See [`docs/HOSPITAL_SHIFT_AND_RECORDS.md`](docs/HOSPITAL_SHIFT_AND_RECORDS.md) for the implemented role boundaries, shift/record prototype, aggregate director charts, test gates, and the still-disabled FHIR transfer, measurement schedules, population statistics, and AI stages.

Before a real pilot, the system still needs verified hospital onboarding, verified patient/guardian identity and legally reviewed consent, a chain-finality observer, production audit/retention controls, tested push delivery, hospital-approved bed assignment integration, and the required privacy, security, clinical and regulatory review. Keep production hospital credentials and real patient information out of this branch until those controls are in place.

## Mobile builds

See [`mobile/BUILD.md`](mobile/BUILD.md). EAS/Firebase configuration and real Android/iOS hardware are prerequisites for native builds and BLE verification.
