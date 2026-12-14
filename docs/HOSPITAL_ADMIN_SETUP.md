# MEDICE hospital onboarding and demo boundaries

## Demo environment

Use `/hospital/demo` for the meeting. It contains fixed synthetic patient examples and synthetic operating figures; it does not search the MEDICE database, call a medical device, contact a hospital system, or save assignments. Do not enter real patient or staff data into the public demo.

The public demo also contains an interactive, front-end-only walkthrough with synthetic role, ward, shift, and nurse-PWA push examples. Those demo controls update local display state only. They do not create accounts, shifts, alerts, or real push deliveries. The branch's authenticated hospital API now implements the separate ward-scoped supervisor workflow described below; it is not wired into the public demo page.

The demo is separate from hospital tenants. No hospital is created automatically and no live clinical feed is enabled.

## ThronosLabs super admin

The ThronosLabs control plane is at `/hospital/platform-admin`. Its API has a separate audience and signing key from hospital-staff sessions. It can view tenant metadata and hospital-admin accounts only; it has no patient lookup or clinical-record endpoints.

Bootstrap the first platform account from a trusted deployment shell:

```bash
export MEDICE_PLATFORM_AUTH_SECRET="<random secret with at least 32 bytes>"
python provision_platform_admin.py --name "<verified ThronosLabs operator>" --email "<individual work email>"
```

The command requires a phrase typed interactively and a 16-character minimum password entered without echo. Keep the platform signing secret in the deployment secret manager. Do not put credentials in the repository or a command line.

For a password rotation from the trusted shell, use the same command with `--rotate-existing`; it records the rotation in the platform audit.

The super admin must confirm the institution and its authorized representative before creating a hospital tenant and its first hospital administrator. The tenant is created inactive. Its hospital admin receives a one-time temporary password and must change it at first sign-in. The platform audit stores the verification reference and action, never the temporary password.

Activation is a separate action. The super admin must confirm final review and receipt of the agreed deposit and provide a non-sensitive verification reference. Until then, hospital accounts cannot sign in. The public synthetic demo remains available during sales demonstrations.

## Hospital administrator

After activation, the hospital administrator signs in at `/hospital/login` and lands on `/hospital/admin`. This role can:

- view aggregate counts and pie charts for staffing, shifts, and consent-visible observation statuses;
- appoint a department supervisor as a nurse account for one named ward;
- add, deactivate, and reset nurse/doctor accounts, including a paste import of up to 100 staff rows with an optional department column;
- schedule, start, and close staff shifts; and
- maintain the hospital's local bed inventory.

A department supervisor signs in at `/hospital/login` and lands on `/hospital/department`. The supervisor can list the staff assigned to their ward, create nurse accounts for that ward, and schedule/start/cancel/close shifts for its nurses. The API rejects attempts to create doctors, another supervisor, staff in a different ward, or cross-ward shift plans. Hospital administrators remain responsible for appointing and deactivating supervisors.

The administrator cannot use patient lookup, clinical notes, patient-level shift work, or patient-file import endpoints. Patient-level clinical routes require a nurse or doctor account. Such clinical access remains tenant-scoped and gated by active, chain-confirmed patient/guardian consent.

The pie charts contain aggregate counts only. No patient names, health identifiers, or measurements are returned to the director dashboard.

## Hospital data integration

There is no HIS/EMR/ADT, HL7, FHIR, laboratory, or bulk patient-data import enabled. Do not upload real patient records into a roster or demo field. A future feed needs an agreed source and field map, dedicated service authentication, consent and identity checks, security review, retention/correction rules, and a tested staging environment before it is turned on.

The hospital super admin functions onboard tenants and named hospital administrators; they do not activate a clinical feed. Deposit confirmation is a business activation gate, not a substitute for clinical, privacy, security, or institutional approval.

## Deployment configuration

- Persistent `DATABASE_URL`.
- `MEDICE_HOSPITAL_AUTH_SECRET` with at least 32 bytes of entropy for hospital sessions.
- `MEDICE_PLATFORM_AUTH_SECRET` with at least 32 bytes of entropy for ThronosLabs super-admin sessions; keep this separate from other signing secrets.
- `MEDICE_CLINICAL_RECORD_KEY` and its recovery/rotation procedure before clinical text is enabled.
- `MEDICE_PUSH_SUBSCRIPTION_KEY`, a generated Fernet key dedicated to encrypting browser subscription records at rest.
- `MEDICE_WEBPUSH_VAPID_PUBLIC_KEY`, `MEDICE_WEBPUSH_VAPID_PRIVATE_KEY`, and `MEDICE_WEBPUSH_SUBJECT` for the Web Push sender. Keep the private key in the deployment secret manager; never place it in the frontend or repository.
- Optional `FCM_PROJECT_ID` and `FCM_CREDENTIALS_PATH` for the existing FCM fallback. Without either configured Web Push or FCM credentials, the worklist stays available but background notifications are reported as not configured.
- Push configuration example (generate the Fernet key with `python -c 'from cryptography.fernet import Fernet; print(Fernet.generate_key().decode())'`; generate a VAPID pair with `npx --yes web-push generate-vapid-keys` and use the CLI's base64url `publicKey` and `privateKey` values; set the subject to an operator-controlled `mailto:` or HTTPS contact).

Push messages are content-free and open the signed-in worklist. iOS notifications require the site to be installed as a Home Screen web app on a supported iOS version; Android/browser support also depends on the installed browser, permission, and valid VAPID configuration. Provider acceptance is not handset delivery. This is not a hospital emergency-call channel or a substitute for an approved alarm/pager protocol.
- A separate synthetic-data staging environment for the demo and workflow review.
