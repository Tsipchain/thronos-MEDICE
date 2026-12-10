# thronos-MEDICE

**ThronomedICE** is a health technology prototype exploring how connected devices, family-facing software, and healthcare organizations might work together.

## Current release boundary

The public Railway deployment is a **technical preview**, not a patient service. As of 10 December 2026, its API does not expose the guardian registration, login, patient, or reading routes expected by the app. The hospital integration router is also disabled in the preview until its identity and guardian-consent flow is complete. The public site therefore provides a static preview with synthetic values and keeps account registration and login disabled.

Do not submit names, health identifiers, device readings, or other real patient data. Do not use the preview to make or support clinical decisions. Hospital identity, access controls, guardian consent, privacy documentation, and device/software regulatory readiness must be completed before any real-data evaluation is considered.

## Target architecture

The following describes the intended system, not the current deployment:

```
[ESP32-S3 Wristband]
    │  BLE
    ▼
[Mobile App] ──HTTPS──► [FastAPI Service]
                              │
                ┌─────────────┼──────────────┐
                ▼             ▼              ▼
             [Redis]     [TimescaleDB]   [Thronos Chain]
          (planned state) (planned data) (optional anchor)
                              │
                       [Hospital API]
```

## Repository components

| Path | Status / purpose |
|------|------------------|
| `main.py` | FastAPI health endpoint and router setup; core guardian/patient API is not implemented in the current release. |
| `hospital_api.py` | Hospital integration prototype; authentication and consent flow need completion before real use. |
| `vital_analyzer.py`, `local_analyzer.py` | Prototype vital-sign analysis logic; thresholds are not clinically validated. |
| `blockchain.py` | Prototype Thronos anchoring client. |
| `node_heartbeat.py` | Prototype node heartbeat/reward client; not an active MEDICE feature. |
| `contracts/` | Solidity prototypes for fever records and node rewards. |
| `firmware/`, `hardware/` | Device firmware and draft hardware specifications. Device measurements and safety require independent verification. |
| `mobile/` | React Native BLE/FCM prototype. |
| `frontend/` | Next.js technical preview; hospital pages use synthetic data only. |

## Local development

The frontend can be run locally from `frontend/` with `npm install` and `npm run dev`. The backend health endpoint can be run with the repository's Python dependencies and `uvicorn main:app`.

The currently deployed backend does not support guardian registration, login, patient records, or readings. Do not connect real users or devices to this preview.

## Railway

Railway hosts a frontend preview and a separate backend service. A successful deployment only confirms that the service started; it does not mean the clinical, privacy, security, or device requirements for a patient pilot have been met. Do not deploy patient-facing functionality until the required API and safeguards are implemented and reviewed.

## Planned reward pool

The repository includes a `NodeRewardPool` contract and heartbeat client. Reward-pool operation is not part of the current MEDICE preview and must not be presented as an active production feature until deployment and monitoring are verified.
