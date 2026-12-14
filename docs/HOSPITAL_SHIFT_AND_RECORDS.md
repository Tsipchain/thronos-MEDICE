# MEDICE Hospital Operations and Clinical Record Scope

**Status:** synthetic-data staging prototype. This is not a hospital EHR, treatment system, or production-ready clinical service.

## Available now in the branch

- The ThronosLabs control plane creates hospital tenants and verified hospital-admin accounts. New tenants remain inactive until the platform super admin records final review and deposit confirmation. Platform actions are recorded separately from hospital staff audit and do not expose patient records.
- The hospital administrator can manage nurse/doctor accounts, schedule shifts, and view tenant-scoped aggregate charts for staffing, shifts, consent-visible alerts, and local bed availability. The dashboard returns counts only. The hospital admin cannot use patient lookup, clinical notes, patient-level shift tools, or patient-file import endpoints.
- Named hospital staff accounts have separate admin, nurse, and doctor roles. Temporary passwords must be changed before using the worklist.
- A nurse or doctor can open one active shift, assign patients with current hospital access, record actions against stored readings, add an intervention or handover note, and close the shift. Patient assignments are released when the shift closes.
- Shift events store the acting staff member, event time, server-recorded time, patient, shift, and (for measurement review) the source reading. Existing alert records attribute acknowledgement and resolution to a staff account and timestamp; those actions are also attached to the active shift when that patient is assigned there.
- A hospital administrator can appoint a nurse as department supervisor for one named ward. The supervisor's separate `/hospital/department` screen can create nurse accounts and schedule/start/cancel/close shifts only within that ward. The role and ward restriction are enforced by the API, not only by the UI. Doctors and additional supervisors remain hospital-admin controlled.
- The tablet-oriented `/hospital/shift` screen provides the shift roster, AMKA lookup, action timeline, and clinical-entry form.
- The active shift can prepare an on-screen handover summary for its assigned patients. It includes the latest stored measurements only where the current consent permits vitals access, currently visible active alerts and their notification-provider state, plus shift events the staff member is allowed to view. Staff can print or save this locally as PDF; the summary is not saved by MEDICE as a second copy. A provider acceptance state is not proof that a notification reached a device.
- The handover summary reports recorded facts only. It does not mark checks due or overdue because measurement intervals and escalation rules require a hospital-approved clinical protocol.
- The patient or guardian has a separate `clinical_records` consent scope. Diagnoses, infection entries, medication orders, administration notes, lab and diagnostic results, and medical/nursing notes are append-only. Nurses may enter nursing observations and medication administration; doctors may author diagnoses, admission records, medication orders, and medical notes. Medication administration must refer to an existing order for the same patient.
- Clinical text payloads and free-text shift notes are encrypted before storage with `MEDICE_CLINICAL_RECORD_KEY`. Key rotation and recovery must be designed before this is used with real data.
- A temperature observation is routed to the staff member responsible for the patient on an active shift, with the same-ward supervisor as backup. When the patient is not assigned to a shift, the route uses active shift staff for the recorded bed ward, then that ward's supervisor. An unassigned patient is routed only to hospital department supervisors. It does not broadcast to every staff account.
- The nurse PWA can register a browser Push API subscription through a service worker. Subscription data is encrypted at rest with `MEDICE_PUSH_SUBSCRIPTION_KEY`; messages use VAPID Web Push, with FCM as an optional fallback for devices that already register an FCM token. The message has no patient name, measurement, or health identifier. Push attempt status is recorded per staff account, and `provider_accepted` means a push provider accepted the request, not that it arrived or appeared on a phone.
- The public demo's department-supervisor, ward-scheduling, and nurse-PWA push walkthrough remains front-end-only. It does not create live accounts or shifts, send real pushes, or validate delivery. Real background delivery still requires configured keys and testing on the hospital's actual Android/iOS devices. This notification is not an emergency-call channel; alert thresholds, response times, redundancy, and escalation must be approved by the hospital before clinical use.

## Data and access boundaries

- Every patient lookup, roster read, shift event, and clinical record read/write is limited to the hospital in the staff token and requires active access plus unexpired, chain-confirmed consent.
- `clinical_records` must be explicitly present in consent; `care_summary` alone does not grant access to the clinical record.
- No clinical text, patient identifier, or measurement is written to the public blockchain. The chain is only intended to anchor a consent digest, and the current service has no independent finality observer.
- A nurse's action and system timestamps provide an audit trail; they are not a cryptographically immutable legal record. Production requires retention controls, independent audit review, backup/restore drills, and verified identity/signature workflows.

## Still to build and validate with the hospital

- Measurement schedules, due-task completion and missed-check escalation need a clinically approved observation protocol. Current events record a reviewed measurement; they do not prove that every scheduled observation occurred.
- Bed availability remains a MEDICE-local list. HIS/EMR/ADT admission, discharge and bed assignment integration needs a hospital-approved interface and acceptance testing.
- Cross-hospital transfer is not enabled. The next design should use an agreed FHIR R4 Bundle profile, explicit recipient authorization, patient/guardian consent for the destination, authenticated encrypted transport, and a receipt/audit exchange. No record should be sent to a different hospital by AMKA lookup alone.
- The current director charts show operational counts for one tenant only. Population-level statistics, export, comparisons across hospitals, and any future model training need a de-identification plan, minimum cohort suppression, purpose limitation, access review, and clinical validation. No AI diagnosis or decision support is provided by this prototype.
- Android/iOS builds, BLE compatibility, background notifications, real-device delivery receipts, accessibility, and tablet testing remain to be verified on supported equipment.
- Browser push configuration needs the Fernet subscription-encryption key, a VAPID key pair and subject, plus the optional FCM fallback settings if used. Rotating the Fernet key requires re-registering device subscriptions; losing it makes stored subscriptions unreadable. Rotating the VAPID pair requires devices to register again.

## Pilot test sequence

1. Use synthetic profiles and a separate staging database with all authentication, HMAC, and clinical-encryption secrets configured.
2. Verify consent scope, role denial, patient isolation, shift start/assignment/close, event chronology, encryption at rest, notification status, revoked/expired consent, and key-unavailable behavior.
3. Review the workflow with the hospital's nursing lead, clinical lead, IT/security team, and DPO. Agree on required measurement schedules, clinical vocabularies, responsibilities, retention, notification SLA, and approved integration boundary.
4. Do not load real clinical data until written pilot terms, verified identity and consent, the blockchain finality path, key rotation/recovery, the hospital integration boundary, and institutional/legal approvals are complete.
