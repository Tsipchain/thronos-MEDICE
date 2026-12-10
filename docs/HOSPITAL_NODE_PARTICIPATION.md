# MEDICE and Hospital Node Participation

**Status:** implementation plan. This document does not authorize or describe a production deployment.

## Patient use without a hospital

Patients and guardians can register and use MEDICE independently. A patient profile does not require hospital enrollment. A patient may connect a supported Bluetooth device, review readings, and manage private preferences from the app. A hospital receives no access unless a patient or legal guardian grants an active, scoped consent for that specific hospital.

## Patient use with a contracted hospital

Hospital staff use individual accounts and role-scoped access. AMKA lookup is intended to locate a profile only when current consent and hospital access have both been verified. Consent can be limited by data scope and expiry and must stop granting access when revoked.

The patient record, AMKA and device readings stay in the MEDICE data service. The public Thronos chain may receive only a cryptographic digest and opaque reference. It must never receive the patient name, AMKA, readings, preferences or consent text.

## Hospital node boundary

The hospital may host a dedicated Thronos node in a network segment separated from the hospital information system and the MEDICE database. The node serves chain synchronization and verification; it is not a clinical database, an EHR integration, or a cache for patient records. It receives no MEDICE database credentials, patient identifiers, readings, hospital staff credentials, or MEDICE signing keys.

The first installation should be read-only. Current Thronos role guidance describes replicas as read-only and prohibits them from writing blocks or running unrelated master schedulers. A hospital node must not be given master privileges or miner signing material simply to make the installation appear active.

## Chain prerequisites before consent can grant access

MEDICE must treat a consent anchor as confirmed only after independent verification that its digest is included in a canonical block and remains there under the chain's approved confirmation and reorganization policy. A submit response or a row in the chain JSON file is not sufficient evidence.

The current Thronos main-node implementation has no transaction-root commitment for its legacy block format, and its peer block-receive route performs only minimal shape checks. The existing hash-submit route directly appends a record and reports a height; that is not proof of proof-of-work inclusion. MEDICE therefore remains fail-closed until a versioned block commitment, peer/miner validation, and an independent observer are implemented and reviewed.

## Node participation and rewards

Running a read-only node can contribute network capacity, but it does not currently make a hospital eligible for an automatic reward. The live block path contains a full-node allocation comment marked for a future phase; the standalone `core_node_management.py` registry is not integrated into that path. Reward eligibility requires a production registry, an approved governance process, independently measured node service, and a verified payout path.

Do not promise a hospital a reward rate, a discount, or free service funded by node rewards until those controls and the reward budget have been measured and approved. Do not use patient counts or identifiable clinical activity as a reward input.

## Rollout gates

1. Keep the public demo synthetic and complete code review in the Draft MEDICE PR.
2. Build an isolated staging environment with synthetic data and a separate database before exposing the new API.
3. Implement and review the versioned chain commitment, peer/miner validation and MEDICE confirmation observer.
4. Verify patient/guardian identity and consent handling, Android/iOS builds, supported BLE hardware, audit/retention, backups and the hospital's security/privacy requirements.
5. Size the hospital server from measured chain storage, sync bandwidth, uptime and support requirements. Start as a read-only node; enable any reward participation only through the approved node registry and payout rules.
6. Admit real patient data only after the hospital has signed the pilot terms and all technical and institutional gates are complete.

## Server equipment in the hospital offer

The commercial offer can include the server, UPS, installation and monitoring as a distinct equipment package. It can be quoted as a one-time hospital-owned purchase or as a managed monthly service where ThronosLabs supplies and maintains the hardware. The equipment price must be based on measured chain storage, growth, sync traffic, uptime, backup and replacement needs after staging; no specification or amount is assumed here.

Equipment ownership and node-reward eligibility are separate terms. Any reward participation remains conditional on the production registry, governance approval, verified service and payout path described above.
