"""Role-scoped hospital staff API; all patient access is consent and finality gated."""
from __future__ import annotations

import json
import hashlib
import hmac
import os
import re
from datetime import datetime

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field, field_validator
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from auth import get_db, hash_password, verify_password
from hospital_auth import (
    create_hospital_access_token,
    get_current_hospital_staff,
    get_hospital_staff_for_password_change,
    require_hospital_auth_configuration,
    require_hospital_admin,
)
from models import (
    FeverEvent,
    Hospital,
    HospitalAccess,
    HospitalAccessAudit,
    HospitalAlert,
    HospitalBed,
    HospitalBedAssignment,
    HospitalConsent,
    HospitalStaff,
    Patient,
    PatientHealthIdentifier,
    PatientPreferences,
    TempReading,
    HEALTH_ID_TYPES,
)
from validators import validate_health_id

router = APIRouter(prefix="/hospital", tags=["hospital staff"])
DUMMY_PASSWORD_HASH = hash_password("medice-invalid-account-timing-only")


class StaffLoginInput(BaseModel):
    email: str = Field(min_length=5, max_length=254)
    password: str = Field(min_length=1, max_length=128)

    @field_validator("email")
    @classmethod
    def normalize_email(cls, value: str) -> str:
        value = value.strip().lower()
        if not re.fullmatch(r"[^\s@]+@[^\s@]+\.[^\s@]+", value):
            raise ValueError("Enter a valid email address")
        return value


class StaffPasswordChangeInput(BaseModel):
    current_password: str = Field(min_length=1, max_length=128)
    new_password: str = Field(min_length=12, max_length=128)


class StaffProvisionInput(BaseModel):
    name: str = Field(min_length=2, max_length=150)
    email: str = Field(min_length=5, max_length=254)
    temporary_password: str = Field(min_length=12, max_length=128)
    role: str = "nurse"

    @field_validator("name")
    @classmethod
    def clean_name(cls, value: str) -> str:
        value = value.strip()
        if len(value) < 2:
            raise ValueError("Enter the staff member's name")
        return value

    @field_validator("email")
    @classmethod
    def normalize_email(cls, value: str) -> str:
        value = value.strip().lower()
        if not re.fullmatch(r"[^\s@]+@[^\s@]+\.[^\s@]+", value):
            raise ValueError("Enter a valid email address")
        return value


class PatientLookupInput(BaseModel):
    health_id_type: str = Field(min_length=2, max_length=20)
    health_id: str = Field(min_length=4, max_length=40)


class ConsentAccessInput(BaseModel):
    consent_id: str = Field(min_length=20, max_length=64)


class BedInput(BaseModel):
    ward: str = Field(min_length=1, max_length=100)
    bed_code: str = Field(min_length=1, max_length=40)

    @field_validator("ward", "bed_code")
    @classmethod
    def clean_bed_label(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("Ward and bed code cannot be empty")
        return value


class FcmTokenInput(BaseModel):
    token: str = Field(min_length=1, max_length=4096)


class BedAssignmentInput(BaseModel):
    bed_id: int = Field(gt=0)


def _hospital(db: Session, staff: HospitalStaff) -> Hospital:
    hospital = db.query(Hospital).filter(Hospital.id == staff.hospital_id, Hospital.is_active == True).first()
    if not hospital:
        raise HTTPException(403, "Hospital account is inactive.")
    return hospital


def _audit(db: Session, staff: HospitalStaff, patient_id: int | None, action: str, scopes: set[str] | None = None) -> None:
    db.add(HospitalAccessAudit(
        hospital_id=staff.hospital_id,
        staff_id=staff.id,
        patient_id=patient_id,
        action=action,
        scopes_json=json.dumps(sorted(scopes)) if scopes is not None else None,
    ))


def _active_consent(db: Session, hospital_id: int, patient_id: int) -> HospitalConsent | None:
    return db.query(HospitalConsent).filter(
        HospitalConsent.hospital_id == hospital_id,
        HospitalConsent.patient_id == patient_id,
        HospitalConsent.revoked_at.is_(None),
        HospitalConsent.expires_at > datetime.utcnow(),
        HospitalConsent.anchor_status == "confirmed",
    ).order_by(HospitalConsent.signed_at.desc()).first()


def _scopes(consent: HospitalConsent) -> set[str]:
    try:
        scopes = set(json.loads(consent.scopes_json))
    except Exception:
        return set()
    return scopes & {"care_summary", "vitals", "fever_history", "preferences"}


def _require_patient_access(db: Session, staff: HospitalStaff, patient_id: int, required: set[str] | None = None) -> tuple[Patient, HospitalConsent, set[str]]:
    access = db.query(HospitalAccess.id).filter(
        HospitalAccess.hospital_id == staff.hospital_id,
        HospitalAccess.patient_id == patient_id,
        HospitalAccess.is_active == True,
        HospitalAccess.revoked_at.is_(None),
    ).first()
    consent = _active_consent(db, staff.hospital_id, patient_id)
    if not access or not consent:
        raise HTTPException(403, "No active, chain-confirmed consent is available for this patient.")
    scopes = _scopes(consent)
    if required and not (required <= scopes or "care_summary" in scopes):
        raise HTTPException(403, "The active patient consent does not include this information.")
    patient = db.query(Patient).filter(Patient.id == patient_id).first()
    if not patient:
        raise HTTPException(404, "Patient not found.")
    return patient, consent, scopes


@router.post("/staff/login")
def staff_login(payload: StaffLoginInput, db: Session = Depends(get_db)):
    require_hospital_auth_configuration()
    email = str(payload.email).strip().lower()
    staff = db.query(HospitalStaff).filter(HospitalStaff.email == email).first()
    password_ok = verify_password(payload.password, staff.password_hash if staff else DUMMY_PASSWORD_HASH)
    if not staff or not password_ok or not staff.is_active:
        raise HTTPException(401, "Email or password is incorrect.", headers={"WWW-Authenticate": "Bearer"})
    _hospital(db, staff)
    access_token = create_hospital_access_token(staff.id)
    staff.last_login_at = datetime.utcnow()
    _audit(db, staff, None, "staff_login")
    db.commit()
    return {
        "access_token": access_token,
        "token_type": "bearer",
        "expires_in": 8 * 60 * 60,
        "staff": {"id": staff.id, "name": staff.name, "email": staff.email, "role": staff.role, "hospital_id": staff.hospital_id},
        "password_reset_required": staff.password_reset_required,
    }


@router.post("/staff/password")
def change_staff_password(
    payload: StaffPasswordChangeInput,
    staff: HospitalStaff = Depends(get_hospital_staff_for_password_change),
    db: Session = Depends(get_db),
):
    if not verify_password(payload.current_password, staff.password_hash):
        raise HTTPException(401, "Current password is incorrect.")
    if payload.current_password == payload.new_password:
        raise HTTPException(400, "Choose a new password different from the initial password.")
    staff.password_hash = hash_password(payload.new_password)
    staff.password_reset_required = False
    staff.last_login_at = datetime.utcnow()
    _audit(db, staff, None, "staff_password_changed")
    token = create_hospital_access_token(staff.id)
    db.commit()
    return {"status": "password_updated", "access_token": token, "token_type": "bearer", "expires_in": 8 * 60 * 60}


@router.get("/staff/me")
def staff_me(staff: HospitalStaff = Depends(get_current_hospital_staff), db: Session = Depends(get_db)):
    hospital = _hospital(db, staff)
    return {"id": staff.id, "name": staff.name, "email": staff.email, "role": staff.role,
            "hospital_id": hospital.id, "hospital_name": hospital.name}


@router.post("/staff")
def provision_staff(
    payload: StaffProvisionInput,
    admin: HospitalStaff = Depends(require_hospital_admin),
    db: Session = Depends(get_db),
):
    if payload.role not in {"admin", "nurse"}:
        raise HTTPException(400, "Role must be admin or nurse.")
    email = str(payload.email).strip().lower()
    if db.query(HospitalStaff.id).filter(HospitalStaff.hospital_id == admin.hospital_id, HospitalStaff.email == email).first():
        raise HTTPException(409, "A staff account with that email already exists for this hospital.")
    staff = HospitalStaff(
        hospital_id=admin.hospital_id,
        name=payload.name.strip(),
        email=email,
        password_hash=hash_password(payload.temporary_password),
        role=payload.role,
    )
    db.add(staff)
    _audit(db, admin, None, "staff_provisioned")
    db.commit()
    return {"id": staff.id, "name": staff.name, "email": staff.email, "role": staff.role}


@router.patch("/staff/{staff_id}/deactivate")
def deactivate_staff(
    staff_id: int,
    admin: HospitalStaff = Depends(require_hospital_admin),
    db: Session = Depends(get_db),
):
    staff = db.query(HospitalStaff).filter(HospitalStaff.id == staff_id, HospitalStaff.hospital_id == admin.hospital_id).first()
    if not staff:
        raise HTTPException(404, "Staff member not found.")
    if staff.id == admin.id:
        raise HTTPException(409, "An administrator cannot deactivate their own account.")
    staff.is_active = False
    staff.fcm_token = None
    _audit(db, admin, None, "staff_deactivated")
    db.commit()
    return {"status": "deactivated", "staff_id": staff.id}


@router.post("/staff/me/fcm-token")
def save_staff_fcm_token(payload: FcmTokenInput, staff: HospitalStaff = Depends(get_current_hospital_staff), db: Session = Depends(get_db)):
    staff.fcm_token = payload.token
    db.commit()
    return {"status": "registered"}


@router.get("/{hospital_id}/dashboard")
def hospital_dashboard(
    hospital_id: int,
    staff: HospitalStaff = Depends(get_current_hospital_staff),
    db: Session = Depends(get_db),
):
    if hospital_id != staff.hospital_id:
        raise HTTPException(404, "Hospital not found.")
    hospital = _hospital(db, staff)
    active_accesses = db.query(HospitalAccess).join(
        HospitalConsent,
        (HospitalConsent.patient_id == HospitalAccess.patient_id) &
        (HospitalConsent.hospital_id == HospitalAccess.hospital_id),
    ).filter(
        HospitalAccess.hospital_id == hospital.id,
        HospitalAccess.is_active == True,
        HospitalAccess.revoked_at.is_(None),
        HospitalConsent.revoked_at.is_(None),
        HospitalConsent.expires_at > datetime.utcnow(),
        HospitalConsent.anchor_status == "confirmed",
    ).all()
    patient_ids = sorted({row.patient_id for row in active_accesses})
    open_alerts = db.query(HospitalAlert.id).join(
        HospitalConsent, HospitalConsent.consent_id == HospitalAlert.consent_id
    ).join(
        HospitalAccess,
        (HospitalAccess.patient_id == HospitalAlert.patient_id) &
        (HospitalAccess.hospital_id == HospitalAlert.hospital_id),
    ).filter(
        HospitalAlert.hospital_id == hospital.id,
        HospitalAlert.status.in_(["open", "acknowledged"]),
        HospitalAccess.is_active == True,
        HospitalAccess.revoked_at.is_(None),
        HospitalConsent.revoked_at.is_(None),
        HospitalConsent.expires_at > datetime.utcnow(),
        HospitalConsent.anchor_status == "confirmed",
    ).count()
    _audit(db, staff, None, "dashboard_viewed")
    db.commit()
    return {"hospital_id": hospital.id, "hospital_name": hospital.name,
            "patients_with_confirmed_access": len(patient_ids), "open_observation_alerts": open_alerts}


@router.post("/patients/{patient_id}/access")
def grant_access(
    patient_id: int,
    payload: ConsentAccessInput,
    admin: HospitalStaff = Depends(require_hospital_admin),
    db: Session = Depends(get_db),
):
    consent = db.query(HospitalConsent).filter(
        HospitalConsent.consent_id == payload.consent_id,
        HospitalConsent.patient_id == patient_id,
        HospitalConsent.hospital_id == admin.hospital_id,
        HospitalConsent.revoked_at.is_(None),
        HospitalConsent.expires_at > datetime.utcnow(),
        HospitalConsent.anchor_status == "confirmed",
    ).first()
    if not consent:
        raise HTTPException(403, "No matching confirmed patient consent is available.")
    row = db.query(HospitalAccess).filter(
        HospitalAccess.patient_id == patient_id,
        HospitalAccess.hospital_id == admin.hospital_id,
    ).first()
    if row:
        row.is_active = True
        row.revoked_at = None
        row.emr_push_url = None
    else:
        db.add(HospitalAccess(patient_id=patient_id, hospital_id=admin.hospital_id, emr_push_url=None))
    _audit(db, admin, patient_id, "patient_access_granted")
    db.commit()
    return {"status": "access_granted", "patient_id": patient_id, "consent_id": consent.consent_id}


@router.delete("/patients/{patient_id}/access")
def revoke_access(
    patient_id: int,
    admin: HospitalStaff = Depends(require_hospital_admin),
    db: Session = Depends(get_db),
):
    row = db.query(HospitalAccess).filter(
        HospitalAccess.patient_id == patient_id,
        HospitalAccess.hospital_id == admin.hospital_id,
        HospitalAccess.is_active == True,
    ).first()
    if not row:
        raise HTTPException(404, "No active access found.")
    row.is_active = False
    row.revoked_at = datetime.utcnow()
    _audit(db, admin, patient_id, "patient_access_revoked")
    db.commit()
    return {"status": "access_revoked", "patient_id": patient_id}


@router.post("/patients/lookup")
def lookup_by_health_id(
    payload: PatientLookupInput,
    staff: HospitalStaff = Depends(get_current_hospital_staff),
    db: Session = Depends(get_db),
):
    health_id_type = payload.health_id_type.strip().lower()
    if health_id_type not in HEALTH_ID_TYPES:
        raise HTTPException(400, "Unsupported health-ID type.")
    valid, message = validate_health_id(health_id_type, payload.health_id)
    if not valid:
        raise HTTPException(400, f"Invalid {health_id_type}: {message}")

    key = os.getenv("MEDICE_PII_HMAC_KEY", "").encode("utf-8")
    if len(key) < 32:
        raise HTTPException(503, "Secure health-ID lookup is not configured.")
    normalized = "".join(payload.health_id.split()).upper()
    identifier_hash = hmac.new(
        key, f"medice-health-id-v1:{health_id_type}:{normalized}".encode("utf-8"), hashlib.sha256
    ).hexdigest()
    identifier = db.query(PatientHealthIdentifier).filter(
        PatientHealthIdentifier.identifier_type == health_id_type,
        PatientHealthIdentifier.identifier_hmac == identifier_hash,
    ).first()
    if not identifier:
        raise HTTPException(404, "No patient with an active sharing grant was found.")
    try:
        patient, consent, scopes = _require_patient_access(db, staff, identifier.patient_id)
    except HTTPException as error:
        # Do not let health-ID searches reveal whether a registered patient exists
        # when this hospital has no current sharing grant.
        if error.status_code == 403:
            raise HTTPException(404, "No patient with an active sharing grant was found.") from error
        raise
    result = {
        "patient_id": patient.id,
        "name": patient.name,
        "birth_date": patient.birth_date.date().isoformat() if patient.birth_date else None,
        "health_id_type": patient.national_health_id_type,
        "health_id_label": HEALTH_ID_TYPES[health_id_type]["label"],
        "consent_id": consent.consent_id,
        "consent_expires_at": consent.expires_at.isoformat(),
        "allowed_scopes": sorted(scopes),
    }

    if "vitals" in scopes or "care_summary" in scopes:
        readings = db.query(TempReading).filter(TempReading.patient_id == patient.id).order_by(
            TempReading.timestamp.desc()
        ).limit(100).all()
        result["reading_history"] = [{
            "temperature": reading.temperature,
            "spo2": reading.spo2 if reading.spo2_valid else None,
            "bpm": reading.bpm if reading.bpm_valid else None,
            "systolic": reading.systolic if reading.bp_valid else None,
            "diastolic": reading.diastolic if reading.bp_valid else None,
            "timestamp": reading.timestamp.isoformat() if reading.timestamp else None,
        } for reading in readings]
        alert = db.query(HospitalAlert).filter(
            HospitalAlert.hospital_id == staff.hospital_id,
            HospitalAlert.patient_id == patient.id,
            HospitalAlert.consent_id == consent.consent_id,
            HospitalAlert.status.in_(["open", "acknowledged"]),
        ).order_by(HospitalAlert.created_at.desc()).first()
        result["active_alert"] = {
            "id": alert.id,
            "type": alert.alert_type,
            "status": alert.status,
            "value_celsius": alert.value_celsius,
            "created_at": alert.created_at.isoformat(),
        } if alert else None

    if "fever_history" in scopes or "care_summary" in scopes:
        result["fever_history"] = [{
            "start_time": event.start_time.isoformat() if event.start_time else None,
            "end_time": event.end_time.isoformat() if event.end_time else None,
            "peak_temp": event.peak_temp,
        } for event in db.query(FeverEvent).filter(FeverEvent.patient_id == patient.id)
            .order_by(FeverEvent.start_time.desc()).limit(100).all()]

    if "preferences" in scopes:
        preferences = db.query(PatientPreferences).filter(PatientPreferences.patient_id == patient.id).first()
        result["preferences"] = {
            "language": preferences.language,
            "preferred_environment": preferences.preferred_environment,
            "mobility_assistance": preferences.mobility_assistance,
            "interpreter_required": preferences.interpreter_required,
            "interpreter_language": preferences.interpreter_language,
        } if preferences else None
        assignment = db.query(HospitalBedAssignment).filter(
            HospitalBedAssignment.hospital_id == staff.hospital_id,
            HospitalBedAssignment.patient_id == patient.id,
            HospitalBedAssignment.released_at.is_(None),
        ).first()
        if assignment:
            bed = db.query(HospitalBed).filter(HospitalBed.id == assignment.bed_id).first()
            result["bed_assignment"] = {"ward": bed.ward, "bed_code": bed.bed_code} if bed else None
        else:
            result["bed_assignment"] = None

    _audit(db, staff, patient.id, "patient_lookup", scopes)
    db.commit()
    return result


@router.get("/alerts")
def list_alerts(staff: HospitalStaff = Depends(get_current_hospital_staff), db: Session = Depends(get_db)):
    rows = db.query(HospitalAlert, Patient.name, HospitalConsent.scopes_json).join(
        Patient, Patient.id == HospitalAlert.patient_id
    ).join(
        HospitalAccess,
        (HospitalAccess.patient_id == HospitalAlert.patient_id) &
        (HospitalAccess.hospital_id == HospitalAlert.hospital_id),
    ).join(
        HospitalConsent, HospitalConsent.consent_id == HospitalAlert.consent_id
    ).filter(
        HospitalAlert.hospital_id == staff.hospital_id,
        HospitalAlert.status.in_(["open", "acknowledged"]),
        HospitalAccess.is_active == True,
        HospitalAccess.revoked_at.is_(None),
        HospitalConsent.revoked_at.is_(None),
        HospitalConsent.expires_at > datetime.utcnow(),
        HospitalConsent.anchor_status == "confirmed",
    ).order_by(HospitalAlert.created_at.desc()).limit(100).all()
    visible_rows = []
    for alert, patient_name, raw_scopes in rows:
        try:
            scopes = set(json.loads(raw_scopes))
        except (TypeError, ValueError):
            continue
        if "vitals" in scopes or "care_summary" in scopes:
            visible_rows.append((alert, patient_name))
    _audit(db, staff, None, "alert_list_viewed")
    db.commit()
    return [{
        "id": alert.id,
        "patient_id": alert.patient_id,
        "patient_name": patient_name,
        "type": alert.alert_type,
        "value_celsius": alert.value_celsius,
        "status": alert.status,
        "created_at": alert.created_at.isoformat(),
        "acknowledged_at": alert.acknowledged_at.isoformat() if alert.acknowledged_at else None,
    } for alert, patient_name in visible_rows]


@router.post("/alerts/{alert_id}/acknowledge")
def acknowledge_alert(alert_id: int, staff: HospitalStaff = Depends(get_current_hospital_staff), db: Session = Depends(get_db)):
    alert = db.query(HospitalAlert).filter(HospitalAlert.id == alert_id, HospitalAlert.hospital_id == staff.hospital_id).first()
    if not alert:
        raise HTTPException(404, "Alert not found.")
    _require_patient_access(db, staff, alert.patient_id, {"vitals"})
    if alert.status == "resolved":
        raise HTTPException(409, "This alert is already resolved.")
    if alert.status == "open":
        alert.status = "acknowledged"
        alert.acknowledged_by = staff.id
        alert.acknowledged_at = datetime.utcnow()
    _audit(db, staff, alert.patient_id, "temperature_alert_acknowledged", {"vitals"})
    db.commit()
    return {"status": alert.status, "alert_id": alert.id}


@router.post("/alerts/{alert_id}/resolve")
def resolve_alert(alert_id: int, staff: HospitalStaff = Depends(get_current_hospital_staff), db: Session = Depends(get_db)):
    alert = db.query(HospitalAlert).filter(HospitalAlert.id == alert_id, HospitalAlert.hospital_id == staff.hospital_id).first()
    if not alert:
        raise HTTPException(404, "Alert not found.")
    _require_patient_access(db, staff, alert.patient_id, {"vitals"})
    if alert.status != "resolved":
        alert.status = "resolved"
        alert.resolved_by = staff.id
        alert.resolved_at = datetime.utcnow()
        alert.active_key = None
    _audit(db, staff, alert.patient_id, "temperature_alert_resolved", {"vitals"})
    db.commit()
    return {"status": alert.status, "alert_id": alert.id}


@router.get("/beds")
def list_beds(staff: HospitalStaff = Depends(get_current_hospital_staff), db: Session = Depends(get_db)):
    beds = db.query(HospitalBed).filter(
        HospitalBed.hospital_id == staff.hospital_id,
        HospitalBed.is_active == True,
    ).order_by(HospitalBed.ward, HospitalBed.bed_code).all()
    occupied = {row.bed_id for row in db.query(HospitalBedAssignment.bed_id).filter(
        HospitalBedAssignment.hospital_id == staff.hospital_id,
        HospitalBedAssignment.released_at.is_(None),
    ).all()}
    _audit(db, staff, None, "bed_list_viewed")
    db.commit()
    return [{"id": bed.id, "ward": bed.ward, "bed_code": bed.bed_code, "occupied": bed.id in occupied} for bed in beds]


@router.post("/beds")
def create_bed(payload: BedInput, admin: HospitalStaff = Depends(require_hospital_admin), db: Session = Depends(get_db)):
    ward, bed_code = payload.ward.strip(), payload.bed_code.strip()
    if db.query(HospitalBed.id).filter(
        HospitalBed.hospital_id == admin.hospital_id,
        HospitalBed.ward == ward,
        HospitalBed.bed_code == bed_code,
    ).first():
        raise HTTPException(409, "That bed already exists.")
    bed = HospitalBed(hospital_id=admin.hospital_id, ward=ward, bed_code=bed_code, created_by=admin.id)
    db.add(bed)
    _audit(db, admin, None, "bed_created")
    db.commit()
    return {"id": bed.id, "ward": bed.ward, "bed_code": bed.bed_code}


@router.put("/patients/{patient_id}/bed")
def assign_bed(
    patient_id: int,
    payload: BedAssignmentInput,
    staff: HospitalStaff = Depends(get_current_hospital_staff),
    db: Session = Depends(get_db),
):
    patient, consent, scopes = _require_patient_access(db, staff, patient_id, {"preferences"})
    bed = db.query(HospitalBed).filter(
        HospitalBed.id == payload.bed_id,
        HospitalBed.hospital_id == staff.hospital_id,
        HospitalBed.is_active == True,
    ).first()
    if not bed:
        raise HTTPException(404, "Available bed not found.")
    occupied = db.query(HospitalBedAssignment).filter(
        HospitalBedAssignment.hospital_id == staff.hospital_id,
        HospitalBedAssignment.bed_id == bed.id,
        HospitalBedAssignment.released_at.is_(None),
        HospitalBedAssignment.patient_id != patient.id,
    ).first()
    if occupied:
        raise HTTPException(409, "That bed is already assigned.")
    current = db.query(HospitalBedAssignment).filter(
        HospitalBedAssignment.hospital_id == staff.hospital_id,
        HospitalBedAssignment.patient_id == patient.id,
        HospitalBedAssignment.released_at.is_(None),
    ).first()
    if current and current.bed_id == bed.id:
        return {"status": "already_assigned", "ward": bed.ward, "bed_code": bed.bed_code}
    if current:
        current.released_at = datetime.utcnow()
        current.released_by = staff.id
    try:
        db.add(HospitalBedAssignment(
            hospital_id=staff.hospital_id,
            patient_id=patient.id,
            bed_id=bed.id,
            assigned_by=staff.id,
        ))
        db.flush()
    except IntegrityError:
        db.rollback()
        raise HTTPException(409, "The patient or bed was assigned by another staff member. Refresh the bed list and retry.")
    _audit(db, staff, patient.id, "bed_assigned", {"preferences"})
    db.commit()
    return {"status": "assigned", "patient_id": patient.id, "ward": bed.ward, "bed_code": bed.bed_code,
            "consent_id": consent.consent_id, "integration": "medice-local-only"}


@router.delete("/patients/{patient_id}/bed")
def release_bed(
    patient_id: int,
    staff: HospitalStaff = Depends(get_current_hospital_staff),
    db: Session = Depends(get_db),
):
    _require_patient_access(db, staff, patient_id, {"preferences"})
    current = db.query(HospitalBedAssignment).filter(
        HospitalBedAssignment.hospital_id == staff.hospital_id,
        HospitalBedAssignment.patient_id == patient_id,
        HospitalBedAssignment.released_at.is_(None),
    ).first()
    if not current:
        raise HTTPException(404, "No active MEDICE bed assignment was found.")
    current.released_at = datetime.utcnow()
    current.released_by = staff.id
    _audit(db, staff, patient_id, "bed_assignment_released", {"preferences"})
    db.commit()
    return {"status": "released", "patient_id": patient_id}


@router.post("/beds/{bed_id}/release")
def release_bed_by_inventory(
    bed_id: int,
    staff: HospitalStaff = Depends(get_current_hospital_staff),
    db: Session = Depends(get_db),
):
    bed = db.query(HospitalBed).filter(
        HospitalBed.id == bed_id,
        HospitalBed.hospital_id == staff.hospital_id,
    ).first()
    if not bed:
        raise HTTPException(404, "Bed not found.")
    assignment = db.query(HospitalBedAssignment).filter(
        HospitalBedAssignment.hospital_id == staff.hospital_id,
        HospitalBedAssignment.bed_id == bed.id,
        HospitalBedAssignment.released_at.is_(None),
    ).first()
    if not assignment:
        raise HTTPException(404, "No active assignment was found for this bed.")
    assignment.released_at = datetime.utcnow()
    assignment.released_by = staff.id
    _audit(db, staff, assignment.patient_id, "bed_assignment_released_by_inventory")
    db.commit()
    return {"status": "released", "bed_id": bed.id}


@router.post("/patients/{patient_id}/push-to-emr")
def push_to_emr(patient_id: int, staff: HospitalStaff = Depends(get_current_hospital_staff)):
    raise HTTPException(501, "Direct EMR push is not enabled. Use a reviewed, allow-listed integration endpoint.")


@router.get("/health-id-types")
def list_health_id_types():
    return {"types": [{"type": key, **value} for key, value in HEALTH_ID_TYPES.items()]}
