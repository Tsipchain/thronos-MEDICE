"""Patient-owned account, subscription and measurement API."""
from __future__ import annotations

import hashlib
import hmac
import json
import os
import re
import secrets
import stripe
import uuid
from datetime import date, datetime, time, timedelta
from typing import Optional
from zoneinfo import ZoneInfo

from fastapi import APIRouter, BackgroundTasks, Body, Depends, Header, HTTPException, Request
from pydantic import BaseModel, Field, field_validator
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from auth import create_access_token, get_current_guardian, get_db, hash_password, require_auth_configuration, verify_password
from models import (
    Device,
    FeverEvent,
    Guardian,
    Hospital,
    HospitalConsent,
    Patient,
    PatientBilling,
    PatientHealthIdentifier,
    PatientPreferences,
    HospitalAccess,
    HospitalAlert,
    HospitalAlertDelivery,
    HospitalStaff,
    HospitalBed,
    HospitalBedAssignment,
    HospitalShift,
    HospitalShiftAssignment,
    HospitalPushSubscription,
    TempReading,
)
from notifications import send_hospital_observation_alert
from hospital_push import send_webpush_observation
from validators import validate_health_id

router = APIRouter(tags=["patient accounts"])
stripe.api_key = os.getenv("STRIPE_API_KEY", "")
CONSENT_VERSION = "medice-hospital-sharing-v1"
PATIENT_TRIAL_DAYS = 7


class GuardianInput(BaseModel):
    name: str = Field(min_length=2, max_length=150)
    email: str = Field(min_length=5, max_length=254)
    password: str = Field(min_length=12, max_length=128)

    @field_validator("email")
    @classmethod
    def normalize_email(cls, value: str) -> str:
        value = value.strip().lower()
        if not re.fullmatch(r"[^\s@]+@[^\s@]+\.[^\s@]+", value):
            raise ValueError("Enter a valid email address")
        return value


class PatientInput(BaseModel):
    name: str = Field(min_length=2, max_length=150)
    birth_date: date
    subscription: str = "basic"
    country: str = Field(default="GR", min_length=2, max_length=2)
    national_health_id: Optional[str] = Field(default=None, max_length=40)
    national_health_id_type: Optional[str] = Field(default=None, max_length=20)

    @field_validator("subscription")
    @classmethod
    def valid_plan(cls, value: str) -> str:
        if value not in {"basic", "bp"}:
            raise ValueError("Plan must be basic or bp")
        return value


class RegistrationInput(BaseModel):
    guardian: GuardianInput
    patient: PatientInput


class LoginInput(BaseModel):
    email: str = Field(min_length=5, max_length=254)
    password: str = Field(min_length=1, max_length=128)


class CheckoutSessionVerifyInput(BaseModel):
    session_id: str = Field(min_length=10, max_length=255)


class HealthIdentifierInput(BaseModel):
    health_id_type: str
    health_id: str = Field(min_length=4, max_length=40)


class DeviceRegistrationInput(BaseModel):
    patient_id: int
    device_id: str = Field(min_length=2, max_length=120)
    device_type: Optional[str] = None
    firmware_version: Optional[str] = None
    connection_mode: Optional[str] = "ble"
    manufacturer: Optional[str] = None
    model: Optional[str] = None
    ble_profile: Optional[str] = None
    service_uuids_json: Optional[str] = None
    temperature_unit: Optional[str] = "C"


class ConsentInput(BaseModel):
    hospital_id: int = Field(gt=0)
    consenting_role: str
    signer_name: str = Field(min_length=2, max_length=150)
    confirmation: bool
    scopes: list[str] = Field(min_length=1, max_length=6)
    validity_days: int = Field(default=90, ge=1, le=365)


class PatientPreferencesInput(BaseModel):
    language: str = Field(default="el", min_length=2, max_length=3)
    preferred_environment: str = "no_preference"
    mobility_assistance: bool = False
    interpreter_required: bool = False
    interpreter_language: Optional[str] = Field(default=None, min_length=2, max_length=3)

    @field_validator("preferred_environment")
    @classmethod
    def valid_environment(cls, value: str) -> str:
        if value not in {"no_preference", "quiet", "near_nursing_station"}:
            raise ValueError("Unsupported environment preference")
        return value


class ReadingInput(BaseModel):
    patient_id: int
    device_id: str = Field(min_length=2, max_length=120)
    temperature: float = Field(ge=25, le=45)
    spo2: Optional[float] = Field(default=None, ge=50, le=100)
    bpm: Optional[int] = Field(default=None, ge=20, le=250)
    systolic: Optional[int] = Field(default=None, ge=40, le=300)
    diastolic: Optional[int] = Field(default=None, ge=20, le=200)
    spo2_valid: bool = False
    bpm_valid: bool = False
    bp_valid: bool = False
    timestamp: Optional[datetime] = None


def _age_on(dob: datetime | date, today: Optional[date] = None) -> int:
    born = dob.date() if isinstance(dob, datetime) else dob
    current = today or datetime.now(ZoneInfo("Europe/Athens")).date()
    return current.year - born.year - ((current.month, current.day) < (born.month, born.day))


def _is_minor(dob: datetime | date) -> bool:
    return _age_on(dob) < 18


def _health_hmac(value: str, identifier_type: str) -> str:
    key = os.getenv("MEDICE_PII_HMAC_KEY", "").encode("utf-8")
    if len(key) < 32:
        raise HTTPException(status_code=503, detail="Secure health-ID lookup is not configured.")
    normalized = re.sub(r"\s+", "", value).upper()
    material = f"medice-health-id-v1:{identifier_type}:{normalized}".encode("utf-8")
    return hmac.new(key, material, hashlib.sha256).hexdigest()


def _save_health_identifier(db: Session, patient: Patient, payload: PatientInput | HealthIdentifierInput, country: str = "GR") -> None:
    raw = getattr(payload, "national_health_id", None) or getattr(payload, "health_id", None)
    kind = getattr(payload, "national_health_id_type", None) or getattr(payload, "health_id_type", None)
    if not raw and not kind:
        return
    if not raw or not kind:
        raise HTTPException(status_code=400, detail="Provide both the health-ID type and number.")
    valid, message = validate_health_id(kind, raw)
    if not valid:
        raise HTTPException(status_code=400, detail=f"Invalid health ID: {message}")
    digest = _health_hmac(raw, kind)
    duplicate = db.query(PatientHealthIdentifier.id).filter(
        PatientHealthIdentifier.identifier_hmac == digest,
        PatientHealthIdentifier.patient_id != patient.id,
    ).first()
    if duplicate:
        raise HTTPException(status_code=409, detail="This health ID is already linked to another patient profile.")
    db.query(PatientHealthIdentifier).filter(PatientHealthIdentifier.patient_id == patient.id).delete()
    db.add(PatientHealthIdentifier(
        patient_id=patient.id,
        identifier_type=kind,
        identifier_hmac=digest,
        country=country,
    ))
    # Keep only the type in the legacy patient row. Never persist the raw identifier.
    patient.national_health_id = None
    patient.national_health_id_type = kind
    patient.country = country


def _billing_for(db: Session, patient: Patient, ensure: bool = False) -> dict:
    billing = db.query(PatientBilling).filter(PatientBilling.patient_id == patient.id).first()
    plan = patient.subscription if patient.subscription in {"basic", "bp"} else "basic"
    minor = bool(patient.birth_date and _is_minor(patient.birth_date))
    amount = 0 if minor else (1500 if plan == "bp" else 1000)
    if billing and billing.status == "free_minor" and not minor:
        billing.plan = plan
        billing.monthly_amount_cents = amount
        billing.status = "payment_required"
        if ensure:
            db.commit()
    if billing:
        now = datetime.utcnow()
        period_expired = not billing.current_period_end or billing.current_period_end <= now
        checkout_needs_refresh = bool(billing.stripe_checkout_id and not billing.stripe_subscription_id)
        period_needs_refresh = billing.status in {"active", "trial", "checkout_pending"} and period_expired
        if stripe.api_key and (checkout_needs_refresh or period_needs_refresh):
            refreshed = _refresh_stripe_billing(billing)
            if not refreshed and period_expired and billing.status in {"active", "trial", "checkout_pending"}:
                billing.status = "payment_required"
            if ensure:
                db.commit()
    if not billing and ensure:
        billing = PatientBilling(
            patient_id=patient.id,
            plan=plan,
            status="free_minor" if minor else "payment_required",
            monthly_amount_cents=amount,
        )
        db.add(billing)
        db.commit()
        db.refresh(billing)
    status = "free_minor" if minor else (billing.status if billing else "payment_required")
    return {
        "plan": billing.plan if billing else plan,
        "status": status,
        "monthly_amount_eur": (billing.monthly_amount_cents if billing else amount) / 100,
        "currency": "EUR",
        "current_period_end": billing.current_period_end.isoformat() if billing and billing.current_period_end else None,
        "payment_method_on_file": bool(billing and billing.stripe_subscription_id),
        "requires_payment": status not in {"active", "trial", "free_minor"},
    }


def _stripe_period_end(subscription) -> Optional[datetime]:
    timestamp = subscription.get("current_period_end")
    if not timestamp:
        items = subscription.get("items", {}).get("data", [])
        timestamp = next((item.get("current_period_end") for item in items if item.get("current_period_end")), None)
    return datetime.utcfromtimestamp(timestamp) if timestamp else None


def _stripe_billing_status(subscription) -> str:
    status = subscription.get("status")
    if status == "trialing":
        return "trial"
    if status == "active":
        return "active"
    if status in {"past_due", "unpaid", "incomplete"}:
        return "past_due"
    if status in {"canceled", "incomplete_expired", "paused"}:
        return "cancelled"
    return "payment_required"


def _refresh_stripe_billing(billing: PatientBilling) -> bool:
    """Refresh an expired local period against Stripe, failing closed on errors."""
    if not stripe.api_key:
        return False
    try:
        subscription_id = billing.stripe_subscription_id
        if not subscription_id and billing.stripe_checkout_id:
            session = stripe.checkout.Session.retrieve(billing.stripe_checkout_id)
            metadata = session.get("metadata", {}) or {}
            if (
                session.get("status") != "complete"
                or session.get("mode") != "subscription"
                or str(session.get("client_reference_id") or "") != str(billing.patient_id)
                or str(metadata.get("patient_id") or "") != str(billing.patient_id)
            ):
                return False
            subscription_id = session.get("subscription")
        if not subscription_id:
            return False
        subscription = stripe.Subscription.retrieve(subscription_id)
        period_end = _stripe_period_end(subscription)
        status = _stripe_billing_status(subscription)
        billing.stripe_subscription_id = subscription.get("id") or subscription_id
        if period_end:
            billing.current_period_end = period_end
        if status == "trial" and (not period_end or period_end <= datetime.utcnow()):
            status = "payment_required"
        billing.status = status
        return status in {"active", "trial"} and bool(period_end and period_end > datetime.utcnow())
    except Exception:
        return False


def _patient_json(db: Session, patient: Patient) -> dict:
    billing = _billing_for(db, patient, ensure=True)
    return {
        "id": patient.id,
        "name": patient.name,
        "birth_date": patient.birth_date.date().isoformat() if patient.birth_date else None,
        "subscription": patient.subscription,
        "billing": billing,
        "has_health_id": db.query(PatientHealthIdentifier.id).filter(
            PatientHealthIdentifier.patient_id == patient.id
        ).first() is not None,
        "national_health_id_type": patient.national_health_id_type,
    }


def _owned_patient(db: Session, guardian: Guardian, patient_id: int) -> Patient:
    patient = db.query(Patient).filter(
        Patient.id == patient_id,
        Patient.guardian_id == guardian.id,
    ).first()
    if not patient:
        raise HTTPException(status_code=404, detail="Patient profile not found.")
    return patient


def _require_active_plan(db: Session, patient: Patient) -> dict:
    billing = _billing_for(db, patient, ensure=True)
    if billing["requires_payment"]:
        raise HTTPException(
            status_code=402,
            detail={
                "code": "subscription_required",
                "message": "Choose and activate this adult patient's monthly plan before using monitoring features.",
                "monthly_amount_eur": billing["monthly_amount_eur"],
                "plan": billing["plan"],
            },
        )
    return billing


def _new_patient(db: Session, guardian: Guardian, payload: PatientInput) -> Patient:
    if payload.birth_date > datetime.now(ZoneInfo("Europe/Athens")).date():
        raise HTTPException(status_code=400, detail="Birth date cannot be in the future.")
    if payload.birth_date < date(1900, 1, 1):
        raise HTTPException(status_code=400, detail="Birth date is outside the supported range.")
    minor = _is_minor(payload.birth_date)
    trial_end = None
    if not minor:
        now = datetime.utcnow()
        trial_end = guardian.trial_ends_at
        if trial_end and trial_end <= now:
            trial_end = None
        elif not trial_end:
            previous_adults = db.query(Patient).filter(
                Patient.guardian_id == guardian.id,
                Patient.birth_date.is_not(None),
            ).all()
            if not any(
                row.birth_date and not _is_minor(row.birth_date)
                for row in previous_adults
            ):
                trial_end = now + timedelta(days=PATIENT_TRIAL_DAYS)
                guardian.trial_ends_at = trial_end
                guardian.subscription_status = "trial"
    dob = datetime.combine(payload.birth_date, time.min)
    patient = Patient(
        name=payload.name.strip(),
        birth_date=dob,
        guardian_id=guardian.id,
        subscription=payload.subscription,
        country=payload.country.upper(),
    )
    db.add(patient)
    db.flush()
    _save_health_identifier(db, patient, payload, payload.country.upper())
    amount = 0 if minor else (1500 if payload.subscription == "bp" else 1000)
    db.add(PatientBilling(
        patient_id=patient.id,
        plan=payload.subscription,
        status="free_minor" if minor else ("trial" if trial_end else "payment_required"),
        monthly_amount_cents=amount,
        current_period_end=trial_end,
    ))
    if guardian.active_patient_id is None:
        guardian.active_patient_id = patient.id
    db.flush()
    return patient


def _auth_response(db: Session, guardian: Guardian, patient: Patient, access_token: str) -> dict:
    return {
        "guardian_id": guardian.id,
        "name": guardian.name,
        "email": guardian.email,
        "patients": [_patient_json(db, p) for p in guardian.patients],
        "patient_id": patient.id,
        "access_token": access_token,
        "token_type": "bearer",
        "expires_in": 12 * 60 * 60,
    }


@router.post("/register")
def register(payload: RegistrationInput, db: Session = Depends(get_db)):
    require_auth_configuration()
    if _is_minor(payload.patient.birth_date):
        raise HTTPException(
            status_code=400,
            detail="An adult must create the account first. Sign in as the parent or guardian, then add the child profile for free.",
        )
    email = payload.guardian.email
    if db.query(Guardian.id).filter(Guardian.email == email).first():
        raise HTTPException(status_code=409, detail="An account with this email already exists.")
    guardian = Guardian(
        name=payload.guardian.name.strip(),
        email=email,
        password_hash=hash_password(payload.guardian.password),
    )
    db.add(guardian)
    db.flush()
    patient = _new_patient(db, guardian, payload.patient)
    # Mint the session before committing, so a bad/missing key cannot leave an
    # account that was created successfully but cannot sign in.
    access_token = create_access_token(guardian.id)
    response = _auth_response(db, guardian, patient, access_token)
    try:
        db.commit()
    except Exception:
        db.rollback()
        raise
    return response


@router.post("/login")
def login(payload: LoginInput, db: Session = Depends(get_db)):
    require_auth_configuration()
    email = payload.email.strip().lower()
    guardian = db.query(Guardian).filter(Guardian.email == email).first()
    if not guardian or not verify_password(payload.password, guardian.password_hash):
        raise HTTPException(status_code=401, detail="Email or password is incorrect.")
    if guardian.password_hash and not guardian.password_hash.startswith("pbkdf2_sha256$"):
        guardian.password_hash = hash_password(payload.password)
    patients = db.query(Patient).filter(Patient.guardian_id == guardian.id).order_by(Patient.id).all()
    if not patients:
        raise HTTPException(status_code=409, detail="This account has no patient profile. Contact support.")
    access_token = create_access_token(guardian.id)
    patient = next((p for p in patients if p.id == guardian.active_patient_id), patients[0])
    guardian.active_patient_id = patient.id
    response = _auth_response(db, guardian, patient, access_token)
    db.commit()
    return response


@router.get("/guardians/me")
def get_me(guardian: Guardian = Depends(get_current_guardian), db: Session = Depends(get_db)):
    patients = db.query(Patient).filter(Patient.guardian_id == guardian.id).order_by(Patient.id).all()
    return {"id": guardian.id, "name": guardian.name, "email": guardian.email,
            "patients": [_patient_json(db, patient) for patient in patients]}


@router.get("/guardians/me/patients")
def list_my_patients(guardian: Guardian = Depends(get_current_guardian), db: Session = Depends(get_db)):
    patients = db.query(Patient).filter(Patient.guardian_id == guardian.id).order_by(Patient.id).all()
    return [_patient_json(db, patient) for patient in patients]


@router.get("/guardians/{guardian_id}/patients")
def list_patients_for_legacy_client(guardian_id: int, guardian: Guardian = Depends(get_current_guardian), db: Session = Depends(get_db)):
    if guardian_id != guardian.id:
        raise HTTPException(status_code=403, detail="You can only view your own patient profiles.")
    return list_my_patients(guardian, db)


@router.post("/patients")
def add_patient(payload: PatientInput, guardian: Guardian = Depends(get_current_guardian), db: Session = Depends(get_db)):
    patient = _new_patient(db, guardian, payload)
    db.commit()
    db.refresh(patient)
    return _patient_json(db, patient)


@router.put("/guardians/{guardian_id}/active-patient")
def set_active_patient(guardian_id: int, payload: dict, guardian: Guardian = Depends(get_current_guardian), db: Session = Depends(get_db)):
    if guardian_id != guardian.id:
        raise HTTPException(status_code=403, detail="You can only change your own account.")
    try:
        patient_id = int(payload.get("patient_id"))
    except (TypeError, ValueError):
        raise HTTPException(status_code=400, detail="A valid patient_id is required.")
    _owned_patient(db, guardian, patient_id)
    guardian.active_patient_id = patient_id
    db.commit()
    return {"status": "active_patient_updated", "patient_id": patient_id}


@router.get("/patients/{patient_id}/vitals")
def patient_vitals(patient_id: int, guardian: Guardian = Depends(get_current_guardian), db: Session = Depends(get_db)):
    patient = _owned_patient(db, guardian, patient_id)
    _require_active_plan(db, patient)
    reading = db.query(TempReading).filter(TempReading.patient_id == patient.id).order_by(TempReading.timestamp.desc()).first()
    if not reading:
        return {"temperature": None, "spo2": None, "bpm": None, "systolic": None, "diastolic": None, "bp_valid": False, "timestamp": None}
    return {"temperature": reading.temperature, "spo2": reading.spo2, "bpm": reading.bpm,
            "systolic": reading.systolic, "diastolic": reading.diastolic,
            "spo2_valid": reading.spo2_valid, "bpm_valid": reading.bpm_valid,
            "bp_valid": reading.bp_valid, "timestamp": reading.timestamp.isoformat() if reading.timestamp else None}


@router.get("/patients/{patient_id}/fever-history")
def patient_fever_history(patient_id: int, guardian: Guardian = Depends(get_current_guardian), db: Session = Depends(get_db)):
    patient = _owned_patient(db, guardian, patient_id)
    _require_active_plan(db, patient)
    events = db.query(FeverEvent).filter(FeverEvent.patient_id == patient.id).order_by(FeverEvent.start_time.desc()).limit(100).all()
    return [{"id": event.id, "start_time": event.start_time.isoformat() if event.start_time else None,
             "end_time": event.end_time.isoformat() if event.end_time else None,
             "peak_temp": event.peak_temp, "min_spo2": event.min_spo2, "avg_bpm": event.avg_bpm,
             "antipyretic_given": bool(event.antipyretic_given), "rapid_rise": bool(event.rapid_rise),
             "blockchain_tx": event.blockchain_tx} for event in events]


@router.get("/patients/{patient_id}/plan")
def patient_plan(patient_id: int, guardian: Guardian = Depends(get_current_guardian), db: Session = Depends(get_db)):
    patient = _owned_patient(db, guardian, patient_id)
    billing = _billing_for(db, patient, ensure=True)
    period_end = billing.get("current_period_end")
    days_left = 0
    if period_end and billing["status"] == "trial":
        seconds_left = (datetime.fromisoformat(period_end) - datetime.utcnow()).total_seconds()
        days_left = max(0, int((seconds_left + 86_399) // 86_400))
    return {"subscription": patient.subscription, "in_trial": billing["status"] == "trial", "trial_days_left": days_left,
            "billing": billing, "national_health_id_type": patient.national_health_id_type,
            "has_health_id": db.query(PatientHealthIdentifier.id).filter(PatientHealthIdentifier.patient_id == patient.id).first() is not None}


@router.get("/patients/{patient_id}/devices")
def patient_devices(patient_id: int, guardian: Guardian = Depends(get_current_guardian), db: Session = Depends(get_db)):
    patient = _owned_patient(db, guardian, patient_id)
    _require_active_plan(db, patient)
    devices = db.query(Device).filter(Device.patient_id == patient.id).order_by(Device.created_at.desc()).all()
    return [{"id": d.id, "device_id": d.device_id, "device_type": d.device_type, "manufacturer": d.manufacturer,
             "model": d.model, "connection_mode": d.connection_mode, "last_seen_at": d.last_seen_at.isoformat() if d.last_seen_at else None,
             "battery_level": d.battery_level, "ble_profile": d.ble_profile} for d in devices]


def _store_reading(data: ReadingInput, db: Session, guardian: Guardian) -> TempReading:
    patient = _owned_patient(db, guardian, data.patient_id)
    _require_active_plan(db, patient)
    timestamp = data.timestamp or datetime.utcnow()
    if timestamp.tzinfo is not None:
        timestamp = timestamp.astimezone().replace(tzinfo=None)
    if timestamp < datetime.utcnow() - timedelta(days=7) or timestamp > datetime.utcnow() + timedelta(minutes=10):
        raise HTTPException(status_code=400, detail="Reading timestamp is outside the accepted synchronization window.")
    reading = TempReading(
        patient_id=patient.id, device_id=data.device_id.strip(), temperature=data.temperature,
        spo2=data.spo2, bpm=data.bpm, systolic=data.systolic, diastolic=data.diastolic,
        spo2_valid=data.spo2_valid, bpm_valid=data.bpm_valid, bp_valid=data.bp_valid,
        timestamp=timestamp,
    )
    db.add(reading)
    device = db.query(Device).filter(Device.device_id == data.device_id.strip()).first()
    if device and device.patient_id != patient.id:
        raise HTTPException(status_code=409, detail="This device is already linked to another profile.")
    if device:
        device.last_seen_at = datetime.utcnow()
        device.last_sync_at = datetime.utcnow()
    return reading


def _stage_hospital_observation(reading: TempReading, db: Session) -> list[tuple[int, int]]:
    """Create a non-diagnostic worklist alert only for live, consented hospital access."""
    try:
        threshold = float(os.getenv("MEDICE_TEMPERATURE_OBSERVATION_C", "38.0"))
    except ValueError:
        threshold = 38.0
    if not 25.0 <= threshold <= 45.0:
        threshold = 38.0
    if reading.temperature < threshold:
        return []

    now = datetime.utcnow()
    consents = db.query(HospitalConsent, HospitalAccess).join(
        HospitalAccess,
        (HospitalAccess.hospital_id == HospitalConsent.hospital_id) &
        (HospitalAccess.patient_id == HospitalConsent.patient_id),
    ).join(
        Hospital, Hospital.id == HospitalAccess.hospital_id,
    ).filter(
        HospitalConsent.patient_id == reading.patient_id,
        HospitalConsent.revoked_at.is_(None),
        HospitalConsent.expires_at > now,
        HospitalConsent.anchor_status == "confirmed",
        HospitalAccess.is_active == True,
        HospitalAccess.revoked_at.is_(None),
        Hospital.is_active == True,
    ).all()

    notification_jobs: list[tuple[int, int]] = []
    for consent, access in consents:
        try:
            scopes = set(json.loads(consent.scopes_json))
        except (TypeError, ValueError):
            continue
        if not ({"vitals", "care_summary"} & scopes):
            continue

        active_key = f"{access.hospital_id}:{reading.patient_id}:{consent.consent_id}"
        existing = db.query(HospitalAlert.id).filter(
            HospitalAlert.active_key == active_key,
            HospitalAlert.status.in_(["open", "acknowledged"]),
        ).first()
        if existing:
            continue

        alert = HospitalAlert(
            hospital_id=access.hospital_id,
            patient_id=reading.patient_id,
            consent_id=consent.consent_id,
            reading_id=reading.id,
            alert_type="temperature_observation",
            value_celsius=reading.temperature,
            status="open",
            active_key=active_key,
        )
        try:
            # The unique active key closes the race between simultaneous readings.
            with db.begin_nested():
                db.add(alert)
                db.flush()
        except IntegrityError:
            continue

        assigned_shift_staff = db.query(HospitalShift.responsible_staff_id, HospitalShift.ward).join(
            HospitalShiftAssignment, HospitalShiftAssignment.shift_id == HospitalShift.id,
        ).filter(
            HospitalShift.hospital_id == access.hospital_id,
            HospitalShiftAssignment.patient_id == reading.patient_id,
            HospitalShiftAssignment.released_at.is_(None),
            HospitalShift.status == "active",
            HospitalShift.ended_at.is_(None),
        ).all()
        ward = next((shift_ward for _staff_id, shift_ward in assigned_shift_staff if shift_ward), None)
        bed_assignment = db.query(HospitalBed.ward).join(
            HospitalBedAssignment, HospitalBedAssignment.bed_id == HospitalBed.id,
        ).filter(
            HospitalBedAssignment.hospital_id == access.hospital_id,
            HospitalBedAssignment.patient_id == reading.patient_id,
            HospitalBedAssignment.released_at.is_(None),
        ).first()
        if not ward and bed_assignment:
            ward = bed_assignment[0]

        recipient_ids = {int(staff_id) for staff_id, _shift_ward in assigned_shift_staff}
        if not recipient_ids and ward:
            active_ward_staff = db.query(HospitalShift.responsible_staff_id).join(
                HospitalStaff, HospitalStaff.id == HospitalShift.responsible_staff_id,
            ).filter(
                HospitalShift.hospital_id == access.hospital_id,
                HospitalShift.status == "active",
                HospitalShift.ended_at.is_(None),
                HospitalShift.ward == ward,
                HospitalStaff.is_active == True,
            ).all()
            recipient_ids.update(row[0] for row in active_ward_staff)
            if not recipient_ids:
                recipient_ids.update(row[0] for row in db.query(HospitalStaff.id).filter(
                    HospitalStaff.hospital_id == access.hospital_id,
                    HospitalStaff.is_active == True,
                    HospitalStaff.role == "nurse",
                    HospitalStaff.ward == ward,
                ).all())
        supervisor_query = db.query(HospitalStaff.id).filter(
            HospitalStaff.hospital_id == access.hospital_id,
            HospitalStaff.is_active == True,
            HospitalStaff.is_department_supervisor == True,
        )
        if ward:
            supervisor_query = supervisor_query.filter(HospitalStaff.ward == ward)
        recipient_ids.update(row[0] for row in supervisor_query.all())
        if not recipient_ids and not ward:
            # Unassigned home-linked patients go to hospital department supervisors only.
            recipient_ids.update(row[0] for row in db.query(HospitalStaff.id).filter(
                HospitalStaff.hospital_id == access.hospital_id,
                HospitalStaff.is_active == True,
                HospitalStaff.is_department_supervisor == True,
            ).all())

        for staff_id in sorted(recipient_ids):
            staff_member = db.query(HospitalStaff).filter(
                HospitalStaff.id == staff_id,
                HospitalStaff.hospital_id == access.hospital_id,
                HospitalStaff.is_active == True,
            ).first()
            if not staff_member:
                continue
            has_subscription = db.query(HospitalPushSubscription.id).filter(
                HospitalPushSubscription.staff_id == staff_id,
                HospitalPushSubscription.hospital_id == access.hospital_id,
                HospitalPushSubscription.is_active == True,
            ).first() is not None
            has_fcm_token = bool(staff_member.fcm_token)
            db.add(HospitalAlertDelivery(
                alert_id=alert.id,
                hospital_id=access.hospital_id,
                staff_id=staff_id,
                token_sha256=hashlib.sha256(staff_member.fcm_token.encode("utf-8")).hexdigest() if has_fcm_token else None,
                provider="mixed" if has_subscription and has_fcm_token else "webpush" if has_subscription else "fcm" if has_fcm_token else None,
                status="queued" if has_subscription or has_fcm_token else "not_registered",
            ))
            if has_subscription or has_fcm_token:
                notification_jobs.append((alert.id, staff_id))

    return notification_jobs


async def _send_and_record_hospital_observation(alert_id: int, staff_id: int) -> None:
    """Record push-provider acceptance without retaining tokens or claiming handset delivery."""
    db_generator = get_db()
    db = next(db_generator)
    try:
        delivery = db.query(HospitalAlertDelivery).filter(
            HospitalAlertDelivery.alert_id == alert_id,
            HospitalAlertDelivery.staff_id == staff_id,
        ).first()
        if not delivery:
            return
        staff_member = db.query(HospitalStaff).filter(
            HospitalStaff.id == staff_id,
            HospitalStaff.hospital_id == delivery.hospital_id,
            HospitalStaff.is_active == True,
        ).first()
        if not staff_member:
            delivery.status = "failed"
            delivery.error_code = "staff_account_inactive"
            db.commit()
            return
        subscriptions = db.query(HospitalPushSubscription).filter(
            HospitalPushSubscription.staff_id == staff_id,
            HospitalPushSubscription.hospital_id == delivery.hospital_id,
            HospitalPushSubscription.is_active == True,
        ).all()
        delivery.attempted_at = datetime.utcnow()
        db.commit()
        results: list[tuple[str, dict]] = []
        if staff_member.fcm_token:
            results.append(("fcm", await send_hospital_observation_alert(staff_member.fcm_token)))
        for subscription in subscriptions:
            result = await send_webpush_observation(subscription.subscription_ciphertext, alert_id)
            results.append(("webpush", result))
            if result.get("error_code") == "subscription_expired":
                subscription.is_active = False
                subscription.updated_at = datetime.utcnow()

        accepted = [provider for provider, result in results if result.get("status") == "provider_accepted"]
        delivery.provider = "+".join(sorted(set(provider for provider, _result in results))) or delivery.provider
        if accepted:
            delivery.status = "provider_accepted"
            delivery.error_code = None
        elif results and all(result.get("status") == "not_configured" for _provider, result in results):
            delivery.status = "not_configured"
            delivery.error_code = next((result.get("error_code") for _provider, result in results if result.get("error_code")), None)
        else:
            delivery.status = "failed"
            delivery.error_code = next((result.get("error_code") for _provider, result in results if result.get("error_code")), "provider_error")
        if delivery.status == "provider_accepted":
            delivery.provider_accepted_at = datetime.utcnow()
        db.commit()
    except Exception:
        db.rollback()
        try:
            delivery = db.query(HospitalAlertDelivery).filter(
                HospitalAlertDelivery.alert_id == alert_id,
                HospitalAlertDelivery.staff_id == staff_id,
            ).first()
            if delivery:
                delivery.status = "failed"
                delivery.error_code = "delivery_recording_error"
                db.commit()
        except Exception:
            db.rollback()
    finally:
        db_generator.close()


@router.post("/readings")
def create_reading(payload: ReadingInput, background_tasks: BackgroundTasks, guardian: Guardian = Depends(get_current_guardian), db: Session = Depends(get_db)):
    reading = _store_reading(payload, db, guardian)
    notification_jobs = _stage_hospital_observation(reading, db)
    db.commit()
    db.refresh(reading)
    for alert_id, staff_id in notification_jobs:
        background_tasks.add_task(_send_and_record_hospital_observation, alert_id, staff_id)
    return {"id": reading.id, "status": "stored", "timestamp": reading.timestamp.isoformat()}


@router.post("/readings/bulk")
def create_readings_bulk(background_tasks: BackgroundTasks, payload: list[ReadingInput] = Body(max_length=100), guardian: Guardian = Depends(get_current_guardian), db: Session = Depends(get_db)):
    if len(payload) > 100:
        raise HTTPException(status_code=413, detail="A batch may contain at most 100 readings.")
    try:
        notification_jobs: list[tuple[int, int]] = []
        for item in payload:
            reading = _store_reading(item, db, guardian)
            notification_jobs.extend(_stage_hospital_observation(reading, db))
        db.commit()
    except Exception:
        db.rollback()
        raise
    for alert_id, staff_id in notification_jobs:
        background_tasks.add_task(_send_and_record_hospital_observation, alert_id, staff_id)
    return {"processed": len(payload), "status": "stored"}


@router.post("/devices/register")
def register_device(payload: DeviceRegistrationInput, guardian: Guardian = Depends(get_current_guardian), db: Session = Depends(get_db)):
    patient = _owned_patient(db, guardian, payload.patient_id)
    _require_active_plan(db, patient)
    device_id = payload.device_id.strip()
    device = db.query(Device).filter(Device.device_id == device_id).first()
    if device and device.patient_id != patient.id:
        raise HTTPException(status_code=409, detail="This device is already linked to another profile.")
    if not device:
        device = Device(patient_id=patient.id, device_id=device_id)
        db.add(device)
    device.device_type = payload.device_type
    device.firmware_version = payload.firmware_version
    device.connection_mode = payload.connection_mode
    device.manufacturer = payload.manufacturer
    device.model = payload.model
    device.ble_profile = payload.ble_profile
    device.service_uuids_json = payload.service_uuids_json
    device.temperature_unit = payload.temperature_unit
    device.last_seen_at = datetime.utcnow()
    db.commit()
    db.refresh(device)
    return {"status": "registered", "id": device.id, "device_id": device.device_id}


@router.post("/devices/{device_id}/heartbeat")
def device_heartbeat(device_id: str, payload: dict, guardian: Guardian = Depends(get_current_guardian), db: Session = Depends(get_db)):
    device = db.query(Device).filter(Device.device_id == device_id).first()
    if not device:
        raise HTTPException(status_code=404, detail="Device is not registered.")
    patient = _owned_patient(db, guardian, device.patient_id)
    _require_active_plan(db, patient)
    allowed = {"battery_level", "manufacturer", "model", "ble_profile", "service_uuids_json", "temperature_unit"}
    for key in allowed:
        if key in payload:
            setattr(device, key, payload[key])
    device.last_seen_at = datetime.utcnow()
    device.last_sync_at = datetime.utcnow()
    db.commit()
    return {"status": "updated", "device_id": device.device_id, "last_seen_at": device.last_seen_at.isoformat()}


@router.post("/patients/{patient_id}/health-id/validate")
def validate_patient_health_id(patient_id: int, payload: HealthIdentifierInput, guardian: Guardian = Depends(get_current_guardian), db: Session = Depends(get_db)):
    _owned_patient(db, guardian, patient_id)
    if not payload.health_id_type or payload.health_id_type not in {"amka", "kvnr", "svnr", "nhs", "bsn", "phn", "nir", "snils", "ssn"}:
        raise HTTPException(status_code=400, detail="Unsupported health-ID type.")
    valid, message = validate_health_id(payload.health_id_type, payload.health_id)
    return {"valid": valid, "message": message}


@router.post("/patients/{patient_id}/health-id")
def save_patient_health_id(patient_id: int, payload: HealthIdentifierInput, guardian: Guardian = Depends(get_current_guardian), db: Session = Depends(get_db)):
    patient = _owned_patient(db, guardian, patient_id)
    _save_health_identifier(db, patient, payload, patient.country or "GR")
    db.commit()
    return {"status": "stored", "health_id_type": patient.national_health_id_type, "raw_identifier_stored": False}


@router.post("/patients/{patient_id}/fcm-token")
def save_fcm_token(patient_id: int, payload: dict, guardian: Guardian = Depends(get_current_guardian), db: Session = Depends(get_db)):
    _owned_patient(db, guardian, patient_id)
    token = payload.get("token")
    if not isinstance(token, str) or not token or len(token) > 4096:
        raise HTTPException(status_code=400, detail="Invalid notification token.")
    guardian.fcm_token = token
    db.commit()
    return {"status": "registered"}


@router.get("/patients/{patient_id}/preferences")
def get_patient_preferences(patient_id: int, guardian: Guardian = Depends(get_current_guardian), db: Session = Depends(get_db)):
    patient = _owned_patient(db, guardian, patient_id)
    preferences = db.query(PatientPreferences).filter(PatientPreferences.patient_id == patient.id).first()
    if not preferences:
        return {"language": "el", "preferred_environment": "no_preference", "mobility_assistance": False,
                "interpreter_required": False, "interpreter_language": None, "has_preferences": False}
    return {"language": preferences.language, "preferred_environment": preferences.preferred_environment,
            "mobility_assistance": preferences.mobility_assistance, "interpreter_required": preferences.interpreter_required,
            "interpreter_language": preferences.interpreter_language, "has_preferences": True,
            "updated_at": preferences.updated_at.isoformat() if preferences.updated_at else None}


@router.put("/patients/{patient_id}/preferences")
def update_patient_preferences(patient_id: int, payload: PatientPreferencesInput, guardian: Guardian = Depends(get_current_guardian), db: Session = Depends(get_db)):
    patient = _owned_patient(db, guardian, patient_id)
    language = payload.language.lower()
    interpreter_language = payload.interpreter_language.lower() if payload.interpreter_language else None
    if not re.fullmatch(r"[a-z]{2,3}", language) or (interpreter_language and not re.fullmatch(r"[a-z]{2,3}", interpreter_language)):
        raise HTTPException(status_code=400, detail="Language values must be short language codes.")
    if payload.interpreter_required and not interpreter_language:
        raise HTTPException(status_code=400, detail="Choose the interpreter language.")
    preferences = db.query(PatientPreferences).filter(PatientPreferences.patient_id == patient.id).first()
    if not preferences:
        preferences = PatientPreferences(patient_id=patient.id)
        db.add(preferences)
    preferences.language = language
    preferences.preferred_environment = payload.preferred_environment
    preferences.mobility_assistance = payload.mobility_assistance
    preferences.interpreter_required = payload.interpreter_required
    preferences.interpreter_language = interpreter_language
    db.commit()
    return {"status": "saved", "patient_id": patient.id}


@router.put("/fever-events/{event_id}/antipyretic")
def mark_antipyretic(event_id: int, guardian: Guardian = Depends(get_current_guardian), db: Session = Depends(get_db)):
    event = db.query(FeverEvent).join(Patient, Patient.id == FeverEvent.patient_id).filter(
        FeverEvent.id == event_id, Patient.guardian_id == guardian.id
    ).first()
    if not event:
        raise HTTPException(status_code=404, detail="Fever event not found.")
    event.antipyretic_given = True
    db.commit()
    return {"status": "updated", "event_id": event.id}


@router.post("/patients/{patient_id}/billing/checkout")
def create_billing_checkout(patient_id: int, payload: dict, request: Request, guardian: Guardian = Depends(get_current_guardian), db: Session = Depends(get_db)):
    patient = _owned_patient(db, guardian, patient_id)
    if not patient.birth_date or _is_minor(patient.birth_date):
        raise HTTPException(status_code=400, detail="Minor profiles do not require a paid subscription.")
    plan = payload.get("plan", patient.subscription)
    if plan not in {"basic", "bp"}:
        raise HTTPException(status_code=400, detail="Plan must be basic or bp.")
    if not stripe.api_key:
        raise HTTPException(status_code=503, detail="Card payments are not configured yet.")
    billing = db.query(PatientBilling).filter(PatientBilling.patient_id == patient.id).first()
    if not billing:
        billing = PatientBilling(patient_id=patient.id, plan=plan, status="payment_required", monthly_amount_cents=1000 if plan == "basic" else 1500)
        db.add(billing)
    if billing.stripe_subscription_id:
        raise HTTPException(status_code=409, detail="A Stripe subscription is already attached to this profile. Use the existing subscription or contact support to change plans.")
    billing.plan = plan
    billing.monthly_amount_cents = 1000 if plan == "basic" else 1500
    patient.subscription = plan
    subscription_data = {"metadata": {"guardian_id": str(guardian.id), "patient_id": str(patient.id), "plan": plan}}
    if billing.status == "trial" and billing.current_period_end and billing.current_period_end > datetime.utcnow():
        subscription_data["trial_end"] = int(billing.current_period_end.replace(tzinfo=ZoneInfo("UTC")).timestamp())
    web_origin = os.getenv("MEDICE_WEB_APP_URL", "https://medice.thronoschain.org").rstrip("/")
    if not web_origin.startswith("https://"):
        raise HTTPException(status_code=503, detail="The patient app billing return address is not configured securely.")
    try:
        session = stripe.checkout.Session.create(
            mode="subscription",
            line_items=[{
                "price_data": {
                    "currency": "eur",
                    "unit_amount": billing.monthly_amount_cents,
                    "recurring": {"interval": "month"},
                    "product_data": {"name": "ThronomedICE " + ("Βασική" if plan == "basic" else "Με πίεση")},
                },
                "quantity": 1,
            }],
            customer_email=guardian.email,
            client_reference_id=str(patient.id),
            metadata={"guardian_id": str(guardian.id), "patient_id": str(patient.id), "plan": plan},
            subscription_data=subscription_data,
            success_url=f"{web_origin}/dashboard?billing=success&session_id={{CHECKOUT_SESSION_ID}}",
            cancel_url=f"{web_origin}/dashboard?billing=cancelled",
        )
    except Exception as exc:
        db.rollback()
        raise HTTPException(status_code=502, detail="Could not create the payment session.") from exc
    # Keep an already running account trial active if checkout is abandoned. The
    # local trial began at signup; the Stripe checkout only attaches a payment
    # method so billing can begin automatically on that same expiry date.
    if not (billing.status == "trial" and billing.current_period_end and billing.current_period_end > datetime.utcnow()):
        billing.status = "checkout_pending"
    billing.stripe_checkout_id = session.id
    db.commit()
    return {"checkout_url": session.url, "session_id": session.id, "plan": plan,
            "monthly_amount_eur": billing.monthly_amount_cents / 100, "currency": "EUR"}


@router.post("/patients/{patient_id}/billing/verify-checkout")
def verify_billing_checkout(patient_id: int, payload: CheckoutSessionVerifyInput, guardian: Guardian = Depends(get_current_guardian), db: Session = Depends(get_db)):
    patient = _owned_patient(db, guardian, patient_id)
    if not patient.birth_date or _is_minor(patient.birth_date):
        raise HTTPException(status_code=400, detail="Minor profiles do not require a paid subscription.")
    if not stripe.api_key:
        raise HTTPException(status_code=503, detail="Card payments are not configured yet.")
    billing = db.query(PatientBilling).filter(PatientBilling.patient_id == patient.id).first()
    if not billing or not billing.stripe_checkout_id or not hmac.compare_digest(billing.stripe_checkout_id, payload.session_id):
        raise HTTPException(status_code=404, detail="Checkout session not found for this patient profile.")
    try:
        session = stripe.checkout.Session.retrieve(payload.session_id)
        metadata = session.get("metadata", {}) or {}
        if (
            session.get("mode") != "subscription"
            or session.get("status") != "complete"
            or str(session.get("client_reference_id") or "") != str(patient.id)
            or str(metadata.get("patient_id") or "") != str(patient.id)
            or str(metadata.get("guardian_id") or "") != str(guardian.id)
        ):
            raise HTTPException(status_code=409, detail="Stripe has not confirmed this checkout for the patient profile.")
        subscription_id = session.get("subscription")
        if not subscription_id:
            raise HTTPException(status_code=409, detail="Stripe checkout has no subscription attached yet.")
        subscription = stripe.Subscription.retrieve(subscription_id)
        subscription_metadata = subscription.get("metadata", {}) or {}
        if (
            str(subscription_metadata.get("patient_id") or "") != str(patient.id)
            or str(subscription_metadata.get("guardian_id") or "") != str(guardian.id)
        ):
            raise HTTPException(status_code=409, detail="Stripe subscription ownership could not be verified.")
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=502, detail="Could not verify the Stripe checkout session.") from exc

    status = _stripe_billing_status(subscription)
    period_end = _stripe_period_end(subscription)
    billing.stripe_subscription_id = subscription.get("id") or subscription_id
    billing.plan = metadata.get("plan") if metadata.get("plan") in {"basic", "bp"} else billing.plan
    billing.monthly_amount_cents = 1500 if billing.plan == "bp" else 1000
    billing.current_period_end = period_end or billing.current_period_end
    billing.status = status
    if status == "trial" and (not period_end or period_end <= datetime.utcnow()):
        billing.status = "payment_required"
    db.commit()
    return {"status": billing.status, "payment_method_on_file": bool(billing.stripe_subscription_id),
            "plan": billing.plan, "current_period_end": billing.current_period_end.isoformat() if billing.current_period_end else None,
            "monthly_amount_eur": billing.monthly_amount_cents / 100, "currency": "EUR"}


@router.post("/billing/stripe-webhook")
async def stripe_webhook(request: Request, stripe_signature: Optional[str] = Header(default=None, alias="Stripe-Signature"), db: Session = Depends(get_db)):
    secret = os.getenv("STRIPE_WEBHOOK_SECRET", "")
    if not secret or not stripe_signature:
        raise HTTPException(status_code=503, detail="Payment webhook is not configured.")
    raw = await request.body()
    try:
        event = stripe.Webhook.construct_event(raw, stripe_signature, secret)
    except Exception as exc:
        raise HTTPException(status_code=400, detail="Invalid payment event signature.") from exc
    data = event.data.object
    event_type = event.type
    metadata = data.get("metadata", {}) or {}
    patient_id_raw = metadata.get("patient_id")
    if event_type == "checkout.session.completed" and not patient_id_raw:
        patient_id_raw = data.get("client_reference_id")
    try:
        patient_id = int(patient_id_raw)
    except (TypeError, ValueError):
        return {"received": True, "processed": False}
    billing = db.query(PatientBilling).filter(PatientBilling.patient_id == patient_id).first()
    if not billing:
        return {"received": True, "processed": False}
    if event_type == "checkout.session.completed":
        if data.get("mode") == "subscription" and data.get("subscription"):
            # Checkout completion alone is not subscription-period confirmation.
            # Keep a not-yet-expired local trial active until Stripe confirms the
            # trialing subscription and its period end in the subscription event.
            if not (billing.status == "trial" and billing.current_period_end and billing.current_period_end > datetime.utcnow()):
                billing.status = "checkout_pending"
            billing.stripe_subscription_id = data.get("subscription")
            billing.stripe_checkout_id = data.get("id")
            billing.plan = metadata.get("plan") or billing.plan
            billing.monthly_amount_cents = 1000 if billing.plan == "basic" else 1500
    elif event_type in {"customer.subscription.deleted", "customer.subscription.paused"}:
        billing.status = "cancelled"
        billing.current_period_end = datetime.utcfromtimestamp(data["current_period_end"]) if data.get("current_period_end") else billing.current_period_end
    elif event_type in {"customer.subscription.created", "customer.subscription.updated"}:
        billing.status = "trial" if data.get("status") == "trialing" else "active" if data.get("status") == "active" else "past_due" if data.get("status") == "past_due" else "cancelled"
        billing.stripe_subscription_id = data.get("id") or billing.stripe_subscription_id
        billing.current_period_end = datetime.utcfromtimestamp(data["current_period_end"]) if data.get("current_period_end") else billing.current_period_end
        subscription_plan = (data.get("metadata", {}) or {}).get("plan")
        if subscription_plan in {"basic", "bp"}:
            billing.plan = subscription_plan
            billing.monthly_amount_cents = 1000 if subscription_plan == "basic" else 1500
    elif event_type == "invoice.payment_failed":
        billing.status = "past_due"
    db.commit()
    return {"received": True, "processed": True}


@router.get("/hospitals")
def list_available_hospitals(guardian: Guardian = Depends(get_current_guardian), db: Session = Depends(get_db)):
    hospitals = db.query(Hospital).filter(Hospital.is_active == True).order_by(Hospital.name).all()
    return [{"id": hospital.id, "name": hospital.name, "country": hospital.country} for hospital in hospitals]


@router.get("/patients/{patient_id}/hospital-consents")
def list_hospital_consents(patient_id: int, guardian: Guardian = Depends(get_current_guardian), db: Session = Depends(get_db)):
    patient = _owned_patient(db, guardian, patient_id)
    rows = db.query(HospitalConsent, Hospital.name).outerjoin(
        Hospital, Hospital.id == HospitalConsent.hospital_id
    ).filter(
        HospitalConsent.patient_id == patient.id,
        HospitalConsent.guardian_id == guardian.id,
    ).order_by(HospitalConsent.signed_at.desc()).limit(100).all()
    now = datetime.utcnow()
    return [{
        "consent_id": consent.consent_id,
        "hospital_id": consent.hospital_id,
        "hospital_name": hospital_name or "Νοσοκομείο",
        "signer_name": consent.signer_name,
        "scopes": json.loads(consent.scopes_json),
        "signed_at": consent.signed_at.isoformat(),
        "expires_at": consent.expires_at.isoformat(),
        "anchor_status": consent.anchor_status,
        "is_revoked": consent.revoked_at is not None,
        "is_expired": consent.expires_at <= now,
        "revoked_at": consent.revoked_at.isoformat() if consent.revoked_at else None,
    } for consent, hospital_name in rows]


@router.post("/patients/{patient_id}/hospital-consents")
async def create_hospital_consent(patient_id: int, payload: ConsentInput, guardian: Guardian = Depends(get_current_guardian), db: Session = Depends(get_db)):
    patient = _owned_patient(db, guardian, patient_id)
    if not payload.confirmation:
        raise HTTPException(status_code=400, detail="Consent confirmation is required.")
    hospital_id = payload.hospital_id
    hospital = db.query(Hospital).filter(Hospital.id == hospital_id, Hospital.is_active == True).first()
    if not hospital:
        raise HTTPException(status_code=404, detail="Hospital is not available for consent.")
    minor = bool(patient.birth_date and _is_minor(patient.birth_date))
    expected_role = "guardian" if minor else "patient"
    if payload.consenting_role != expected_role:
        raise HTTPException(status_code=403, detail="Consent must be signed by the patient or legal guardian as appropriate.")
    expected_signer_name = guardian.name if minor else patient.name
    if payload.signer_name.strip().casefold() != expected_signer_name.strip().casefold():
        raise HTTPException(status_code=403, detail="The typed name must match the patient or guardian profile.")
    allowed_scopes = {"care_summary", "vitals", "preferences", "fever_history", "clinical_records"}
    scopes = sorted(set(payload.scopes))
    if not scopes or any(scope not in allowed_scopes for scope in scopes):
        raise HTTPException(status_code=400, detail="One or more requested consent scopes are not supported.")
    now = datetime.utcnow()
    consent_id = str(uuid.uuid4())
    # A renewal or scope change replaces the prior grant immediately. This is
    # fail-closed while the new digest is still awaiting chain confirmation.
    previous_consents = db.query(HospitalConsent).filter(
        HospitalConsent.patient_id == patient.id,
        HospitalConsent.hospital_id == hospital.id,
        HospitalConsent.revoked_at.is_(None),
    ).all()
    for previous in previous_consents:
        previous.revoked_at = now
        previous.anchor_status = "revoked_pending_anchor"
    previous_access = db.query(HospitalAccess).filter(
        HospitalAccess.patient_id == patient.id,
        HospitalAccess.hospital_id == hospital.id,
        HospitalAccess.is_active == True,
    ).all()
    for access in previous_access:
        access.is_active = False
        access.revoked_at = now
    private_nonce = secrets.token_hex(32)
    canonical = json.dumps({
        "consent_id": consent_id,
        "patient_id": patient.id,
        "guardian_id": guardian.id,
        "hospital_id": hospital.id,
        "role": payload.consenting_role,
        "signer": payload.signer_name.strip(),
        "version": CONSENT_VERSION,
        "scopes": scopes,
        "signed_at": now.isoformat(),
        "expires_at": (now + timedelta(days=payload.validity_days)).isoformat(),
        "nonce": private_nonce,
    }, sort_keys=True, separators=(",", ":"), ensure_ascii=False)
    digest = hashlib.sha256(canonical.encode("utf-8")).hexdigest()
    consent = HospitalConsent(
        consent_id=consent_id, patient_id=patient.id, guardian_id=guardian.id, hospital_id=hospital.id,
        consenting_role=payload.consenting_role, signer_name=payload.signer_name.strip(),
        consent_version=CONSENT_VERSION, scopes_json=json.dumps(scopes), consent_payload_json=canonical, signed_at=now,
        expires_at=now + timedelta(days=payload.validity_days), consent_hash=digest,
        anchor_status="pending",
    )
    db.add(consent)
    db.commit()
    # Blockchain payload contains only the digest. The chain is not treated as final
    # until a confirmation mechanism reports finality.
    from blockchain import record_consent_anchor
    try:
        anchor_id = await record_consent_anchor(digest, consent_id, int(now.timestamp()))
        if anchor_id:
            consent.anchor_tx_id = anchor_id
            consent.anchor_status = "pending" if anchor_id.startswith("offline:") else "submitted"
            db.commit()
    except Exception:
        # A recorded signature remains revocable and locally auditable when the
        # blockchain is unavailable; no hospital access is granted in that state.
        pass
    return {"consent_id": consent.consent_id, "hospital_id": hospital.id,
            "signed_at": consent.signed_at.isoformat(), "expires_at": consent.expires_at.isoformat(),
            "scopes": scopes, "anchor_status": consent.anchor_status,
            "anchor_tx_id": consent.anchor_tx_id, "hospital_access": "not_enabled_until_chain_confirmation"}


@router.delete("/patients/{patient_id}/hospital-consents/{consent_id}")
def revoke_hospital_consent(patient_id: int, consent_id: str, guardian: Guardian = Depends(get_current_guardian), db: Session = Depends(get_db)):
    patient = _owned_patient(db, guardian, patient_id)
    consent = db.query(HospitalConsent).filter(
        HospitalConsent.consent_id == consent_id,
        HospitalConsent.patient_id == patient.id,
        HospitalConsent.guardian_id == guardian.id,
        HospitalConsent.revoked_at.is_(None),
    ).first()
    if not consent:
        raise HTTPException(status_code=404, detail="Active consent not found.")
    consent.revoked_at = datetime.utcnow()
    consent.anchor_status = "revoked_pending_anchor"
    accesses = db.query(HospitalAccess).filter(
        HospitalAccess.patient_id == patient.id,
        HospitalAccess.hospital_id == consent.hospital_id,
        HospitalAccess.is_active == True,
    ).all()
    for access in accesses:
        access.is_active = False
        access.revoked_at = consent.revoked_at
    db.commit()
    return {"status": "revoked", "consent_id": consent_id}
