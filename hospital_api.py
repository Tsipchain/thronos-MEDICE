from fastapi import APIRouter, Depends, HTTPException, Header
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session
from datetime import datetime, timedelta
import os
import hashlib
import hmac
import json

from models import Patient, PatientHealthIdentifier, PatientPreferences, HospitalConsent, FeverEvent, HospitalAccess, TempReading, HEALTH_ID_TYPES, Hospital
from validators import validate_health_id

router = APIRouter(prefix="/hospital", tags=["hospital"])

class PatientLookupInput(BaseModel):
    health_id_type: str
    health_id: str = Field(min_length=4, max_length=40)


class ConsentAccessInput(BaseModel):
    consent_id: str = Field(min_length=20, max_length=64)


def get_db():
    from main import SessionLocal
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()


def _verify_hospital_key(x_hospital_key: str = Header(...), db: Session = Depends(get_db)):
    """Verify hospital API key from header."""
    if not x_hospital_key:
        raise HTTPException(status_code=403, detail="Missing X-Hospital-Key header")
    hospital = db.query(Hospital).filter(Hospital.api_key == x_hospital_key, Hospital.is_active == True).first()
    if not hospital:
        raise HTTPException(status_code=403, detail="Invalid or inactive hospital API key")
    return hospital


def _has_access(patient_id: int, hospital_id: int, db: Session) -> bool:
    return db.query(HospitalAccess).filter(
        HospitalAccess.patient_id  == patient_id,
        HospitalAccess.hospital_id == hospital_id,
        HospitalAccess.is_active   == True,
    ).first() is not None


def _active_consent(patient_id: int, hospital_id: int, db: Session) -> HospitalConsent | None:
    now = datetime.utcnow()
    return db.query(HospitalConsent).filter(
        HospitalConsent.patient_id == patient_id,
        HospitalConsent.hospital_id == hospital_id,
        HospitalConsent.revoked_at.is_(None),
        HospitalConsent.expires_at > now,
        HospitalConsent.anchor_status == "confirmed",
    ).order_by(HospitalConsent.signed_at.desc()).first()


def _lookup_hmac(identifier_type: str, value: str) -> str:
    key = os.getenv("MEDICE_PII_HMAC_KEY", "").encode("utf-8")
    if len(key) < 32:
        raise HTTPException(503, "Secure health-ID lookup is not configured.")
    normalized = "".join(value.split()).upper()
    material = f"medice-health-id-v1:{identifier_type}:{normalized}".encode("utf-8")
    return hmac.new(key, material, hashlib.sha256).hexdigest()


# ────── HOSPITAL REGISTRATION & MANAGEMENT ──────────────────────────────────

@router.post("/register", response_model=dict)
def register_hospital():
    raise HTTPException(403, "Hospital onboarding is managed by ThronosLabs after identity and security review.")


@router.get("/{hospital_id}/dashboard", response_model=dict)
def hospital_dashboard(
    hospital_id: int,
    hospital: Hospital = Depends(_verify_hospital_key),
    db: Session = Depends(get_db),
):
    """Get hospital dashboard with summary of active patients."""
    if hospital_id != hospital.id:
        raise HTTPException(404, "Hospital not found.")
    accesses = db.query(HospitalAccess).filter(
        HospitalAccess.hospital_id == hospital.id,
        HospitalAccess.is_active == True,
    ).all()
    # A stale access row never counts as active once consent expires, is revoked,
    # or loses its chain-confirmed state.
    accesses = [row for row in accesses if _active_consent(row.patient_id, hospital.id, db)]

    total_patients = len(accesses)
    patient_ids = [a.patient_id for a in accesses]
    recent_readings = db.query(TempReading).filter(
        TempReading.patient_id.in_(patient_ids),
        TempReading.timestamp >= datetime.utcnow() - timedelta(hours=24),
    ).count() if patient_ids else 0

    active_fevers = db.query(FeverEvent).filter(
        FeverEvent.patient_id.in_(patient_ids),
        FeverEvent.end_time == None,
    ).count() if patient_ids else 0

    return {
        "hospital_id": hospital.id,
        "hospital_name": hospital.name,
        "total_patients_with_access": total_patients,
        "readings_last_24h": recent_readings,
        "active_fever_events": active_fevers,
    }


# ────── PATIENT ACCESS ──────────────────────────────────────────────────────

@router.post("/patients/{patient_id}/access")
def grant_access(
    patient_id:            int,
    payload: ConsentAccessInput,
    hospital: Hospital = Depends(_verify_hospital_key),
    db: Session = Depends(get_db),
):
    """Activate access only when a matching, unrevoked consent is chain-confirmed."""
    patient = db.query(Patient).filter(Patient.id == patient_id).first()
    if not patient:
        raise HTTPException(404, "Patient not found")

    consent = db.query(HospitalConsent).filter(
        HospitalConsent.consent_id == payload.consent_id,
        HospitalConsent.patient_id == patient.id,
        HospitalConsent.hospital_id == hospital.id,
        HospitalConsent.revoked_at.is_(None),
        HospitalConsent.expires_at > datetime.utcnow(),
        HospitalConsent.anchor_status == "confirmed",
    ).first()
    if not consent:
        raise HTTPException(403, "No matching confirmed patient consent is available.")

    # Check if access already exists
    row = db.query(HospitalAccess).filter(
        HospitalAccess.patient_id == patient_id,
        HospitalAccess.hospital_id == hospital.id,
    ).first()

    if row:
        row.is_active = True
        row.revoked_at = None
        row.emr_push_url = None
    else:
        db.add(HospitalAccess(
            patient_id = patient_id,
            hospital_id = hospital.id,
            emr_push_url = None,
        ))

    db.commit()
    return {
        "status": "access_granted",
        "patient_id": patient_id,
        "hospital_id": hospital.id,
        "hospital_name": hospital.name,
    }


@router.delete("/patients/{patient_id}/access")
def revoke_access(
    patient_id: int,
    hospital: Hospital = Depends(_verify_hospital_key),
    db: Session = Depends(get_db),
):
    """Revoke hospital access to a patient."""
    row = db.query(HospitalAccess).filter(
        HospitalAccess.patient_id == patient_id,
        HospitalAccess.hospital_id == hospital.id,
        HospitalAccess.is_active == True,
    ).first()
    if not row:
        raise HTTPException(404, "No active access found")
    row.is_active = False
    row.revoked_at = datetime.utcnow()
    db.commit()
    return {"status": "access_revoked", "patient_id": patient_id}


@router.post("/patients/lookup")
def lookup_by_health_id(
    payload: PatientLookupInput,
    hospital: Hospital = Depends(_verify_hospital_key),
    db: Session = Depends(get_db),
):
    """
    Look up a patient by their national health ID (e.g. AMKA, KVNR, NHS number).
    Returns patient summary if the hospital has been granted access.

    Supported types: amka (GR), kvnr (DE), svnr (AT), snils (RU),
                     nhs (UK), nir (FR), bsn (NL), phn (CA), ssn (US)
    """
    health_id_type = payload.health_id_type
    if health_id_type not in HEALTH_ID_TYPES:
        raise HTTPException(400, f"Unknown health_id_type. Supported: {list(HEALTH_ID_TYPES.keys())}")

    # Validate the format first
    is_valid, msg = validate_health_id(health_id_type, payload.health_id)
    if not is_valid:
        raise HTTPException(400, f"Invalid {health_id_type}: {msg}")

    identifier_hash = _lookup_hmac(health_id_type, payload.health_id)
    identifier = db.query(PatientHealthIdentifier).filter(
        PatientHealthIdentifier.identifier_type == health_id_type,
        PatientHealthIdentifier.identifier_hmac == identifier_hash,
    ).first()

    if not identifier:
        raise HTTPException(404, "No patient found with this health ID")
    patient = db.query(Patient).filter(Patient.id == identifier.patient_id).first()
    if not patient:
        raise HTTPException(404, "No patient found with this health ID")

    consent = _active_consent(patient.id, hospital.id, db)
    if not consent or not _has_access(patient.id, hospital.id, db):
        raise HTTPException(403, "Hospital does not have chain-confirmed access to this patient.")
    try:
        scopes = set(json.loads(consent.scopes_json))
    except Exception:
        scopes = set()

    result = {
        "patient_id": patient.id,
        "name": patient.name,
        "birth_date": patient.birth_date.isoformat() if patient.birth_date else None,
        "health_id_type": patient.national_health_id_type,
        "health_id_label": HEALTH_ID_TYPES[health_id_type]["label"],
        "country": patient.country,
        "consent_id": consent.consent_id,
        "consent_expires_at": consent.expires_at.isoformat(),
        "allowed_scopes": sorted(scopes),
    }

    if "vitals" in scopes or "care_summary" in scopes:
        last_reading = (
            db.query(TempReading)
            .filter(TempReading.patient_id == patient.id)
            .order_by(TempReading.timestamp.desc())
            .first()
        )
        result["last_reading"] = {
            "temperature": last_reading.temperature,
            "spo2": last_reading.spo2,
            "bpm": last_reading.bpm,
            "timestamp": last_reading.timestamp.isoformat(),
        } if last_reading else None

    if "fever_history" in scopes or "care_summary" in scopes:
        result["fever_history"] = [
            {"start_time": event.start_time.isoformat() if event.start_time else None,
             "end_time": event.end_time.isoformat() if event.end_time else None,
             "peak_temp": event.peak_temp}
            for event in db.query(FeverEvent).filter(FeverEvent.patient_id == patient.id)
                .order_by(FeverEvent.start_time.desc()).limit(100).all()
        ]

    if "preferences" in scopes:
        preferences = db.query(PatientPreferences).filter(PatientPreferences.patient_id == patient.id).first()
        result["preferences"] = {
            "language": preferences.language,
            "preferred_environment": preferences.preferred_environment,
            "mobility_assistance": preferences.mobility_assistance,
            "interpreter_required": preferences.interpreter_required,
            "interpreter_language": preferences.interpreter_language,
        } if preferences else None

    return result


@router.post("/patients/{patient_id}/push-to-emr")
async def push_to_emr(
    patient_id: int,
    hospital: Hospital = Depends(_verify_hospital_key),
    db: Session = Depends(get_db),
):
    raise HTTPException(501, "Direct EMR push is not enabled. Use a reviewed, allow-listed integration endpoint.")


@router.get("/health-id-types")
def list_health_id_types():
    """Return all supported national health ID types with labels."""
    return {"types": [
        {"type": k, **v} for k, v in HEALTH_ID_TYPES.items()
    ]}
