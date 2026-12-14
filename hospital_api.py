"""Role-scoped hospital staff API; all patient access is consent and finality gated."""
from __future__ import annotations

import base64
import json
import hashlib
import hmac
import os
import re
import secrets
from datetime import datetime, timedelta, timezone
from typing import Any, Literal
from urllib.parse import urlsplit

from fastapi import APIRouter, Body, Depends, HTTPException
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import func
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session
from cryptography.fernet import Fernet, InvalidToken

from auth import get_db, hash_password, verify_password
from hospital_auth import (
    create_hospital_access_token,
    get_current_hospital_staff,
    get_hospital_staff_for_password_change,
    require_hospital_clinical_staff,
    require_hospital_auth_configuration,
    require_hospital_admin,
    require_hospital_staff_manager,
)
from platform_auth import (
    TOKEN_LIFETIME_SECONDS as PLATFORM_TOKEN_LIFETIME_SECONDS,
    create_platform_access_token,
    get_current_platform_admin,
    require_platform_auth_configuration,
)
from models import (
    FeverEvent,
    Hospital,
    HospitalAccess,
    HospitalAccessAudit,
    HospitalAlert,
    HospitalAlertDelivery,
    HospitalBed,
    HospitalBedAssignment,
    HospitalConsent,
    HospitalStaff,
    HospitalShift,
    HospitalShiftAssignment,
    HospitalShiftEvent,
    HospitalShiftPlan,
    HospitalPushSubscription,
    HospitalClinicalRecord,
    ThronosPlatformAdmin,
    ThronosPlatformAdminAudit,
    Patient,
    PatientHealthIdentifier,
    PatientPreferences,
    TempReading,
    HEALTH_ID_TYPES,
)
from validators import validate_health_id
from hospital_push import encrypt_subscription, vapid_public_key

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


class PlatformLoginInput(BaseModel):
    email: str = Field(min_length=5, max_length=254)
    password: str = Field(min_length=1, max_length=128)

    @field_validator("email")
    @classmethod
    def normalize_email(cls, value: str) -> str:
        value = value.strip().lower()
        if not re.fullmatch(r"[^\s@]+@[^\s@]+\.[^\s@]+", value):
            raise ValueError("Enter a valid work email address")
        return value


class PlatformHospitalCreateInput(BaseModel):
    name: str = Field(min_length=3, max_length=180)
    country: str = Field(min_length=2, max_length=2)
    contact_email: str = Field(min_length=5, max_length=254)
    contact_phone: str | None = Field(default=None, max_length=40)
    first_admin_name: str = Field(min_length=2, max_length=150)
    first_admin_email: str = Field(min_length=5, max_length=254)
    verification_reference: str = Field(min_length=3, max_length=100)
    institution_verified: bool
    representative_verified: bool

    @field_validator("name", "first_admin_name")
    @classmethod
    def clean_names(cls, value: str) -> str:
        value = value.strip()
        if len(value) < 2:
            raise ValueError("Enter the full name")
        return value

    @field_validator("country")
    @classmethod
    def normalize_country(cls, value: str) -> str:
        value = value.strip().upper()
        if not re.fullmatch(r"[A-Z]{2}", value):
            raise ValueError("Country must be a two-letter ISO country code")
        return value

    @field_validator("contact_email", "first_admin_email")
    @classmethod
    def normalize_platform_emails(cls, value: str) -> str:
        value = value.strip().lower()
        if not re.fullmatch(r"[^\s@]+@[^\s@]+\.[^\s@]+", value):
            raise ValueError("Enter a valid email address")
        return value

    @field_validator("verification_reference")
    @classmethod
    def clean_reference(cls, value: str) -> str:
        value = value.strip()
        if len(value) < 3:
            raise ValueError("Enter a non-sensitive verification reference")
        return value


class PlatformHospitalAdminInput(BaseModel):
    name: str = Field(min_length=2, max_length=150)
    email: str = Field(min_length=5, max_length=254)
    representative_verified: bool
    verification_reference: str = Field(min_length=3, max_length=100)

    @field_validator("name")
    @classmethod
    def clean_name(cls, value: str) -> str:
        value = value.strip()
        if len(value) < 2:
            raise ValueError("Enter the administrator's full name")
        return value

    @field_validator("email")
    @classmethod
    def normalize_email(cls, value: str) -> str:
        value = value.strip().lower()
        if not re.fullmatch(r"[^\s@]+@[^\s@]+\.[^\s@]+", value):
            raise ValueError("Enter a valid work email address")
        return value

    @field_validator("verification_reference")
    @classmethod
    def clean_reference(cls, value: str) -> str:
        value = value.strip()
        if len(value) < 3:
            raise ValueError("Enter a non-sensitive verification reference")
        return value


class PlatformHospitalActivationInput(BaseModel):
    final_review_completed: bool
    deposit_received: bool
    verification_reference: str = Field(min_length=3, max_length=100)

    @field_validator("verification_reference")
    @classmethod
    def clean_reference(cls, value: str) -> str:
        value = value.strip()
        if len(value) < 3:
            raise ValueError("Enter a non-sensitive verification reference")
        return value


class PlatformHospitalSuspensionInput(BaseModel):
    verification_reference: str = Field(min_length=3, max_length=100)

    @field_validator("verification_reference")
    @classmethod
    def clean_reference(cls, value: str) -> str:
        value = value.strip()
        if len(value) < 3:
            raise ValueError("Enter a non-sensitive suspension reference")
        return value


class StaffPasswordChangeInput(BaseModel):
    current_password: str = Field(min_length=1, max_length=128)
    new_password: str = Field(min_length=12, max_length=128)


class StaffProvisionInput(BaseModel):
    name: str = Field(min_length=2, max_length=150)
    email: str = Field(min_length=5, max_length=254)
    temporary_password: str | None = Field(default=None, min_length=12, max_length=128)
    role: Literal["nurse", "doctor"] = "nurse"
    ward: str | None = Field(default=None, max_length=100)
    is_department_supervisor: bool = False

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

    @field_validator("ward")
    @classmethod
    def clean_staff_ward(cls, value: str | None) -> str | None:
        value = value.strip() if value else None
        return value or None


class StaffBulkEntry(BaseModel):
    name: str = Field(min_length=2, max_length=150)
    email: str = Field(min_length=5, max_length=254)
    role: Literal["nurse", "doctor"]
    ward: str | None = Field(default=None, max_length=100)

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
            raise ValueError("Enter a valid staff email address")
        return value

    @field_validator("ward")
    @classmethod
    def clean_staff_ward(cls, value: str | None) -> str | None:
        value = value.strip() if value else None
        return value or None


class StaffBulkInput(BaseModel):
    staff: list[StaffBulkEntry] = Field(min_length=1, max_length=100)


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


class PushSubscriptionKeysInput(BaseModel):
    p256dh: str = Field(min_length=40, max_length=200)
    auth: str = Field(min_length=16, max_length=100)

    @field_validator("p256dh")
    @classmethod
    def validate_p256dh(cls, value: str) -> str:
        if not re.fullmatch(r"[A-Za-z0-9_-]+", value):
            raise ValueError("Invalid browser push public key")
        try:
            decoded = base64.urlsafe_b64decode(value + "=" * (-len(value) % 4))
        except Exception as exc:
            raise ValueError("Invalid browser push public key") from exc
        if len(decoded) != 65 or decoded[0] != 4:
            raise ValueError("Invalid browser push public key")
        return value

    @field_validator("auth")
    @classmethod
    def validate_auth_secret(cls, value: str) -> str:
        if not re.fullmatch(r"[A-Za-z0-9_-]+", value):
            raise ValueError("Invalid browser push authentication secret")
        try:
            decoded = base64.urlsafe_b64decode(value + "=" * (-len(value) % 4))
        except Exception as exc:
            raise ValueError("Invalid browser push authentication secret") from exc
        if len(decoded) != 16:
            raise ValueError("Invalid browser push authentication secret")
        return value


class PushSubscriptionInput(BaseModel):
    endpoint: str = Field(min_length=20, max_length=2048)
    keys: PushSubscriptionKeysInput

    @field_validator("endpoint")
    @classmethod
    def validate_push_endpoint(cls, value: str) -> str:
        value = value.strip()
        parts = urlsplit(value)
        host = (parts.hostname or "").lower().rstrip(".")
        allowed = (
            host == "fcm.googleapis.com"
            or host == "web.push.apple.com"
            or host.endswith(".push.services.mozilla.com")
            or host == "push.services.mozilla.com"
            or host.endswith(".notify.windows.com")
        )
        if parts.scheme != "https" or not host or parts.port not in (None, 443) or parts.username or parts.password or not allowed:
            raise ValueError("Push endpoint must use HTTPS and a supported browser push service.")
        return value


class BedAssignmentInput(BaseModel):
    bed_id: int = Field(gt=0)


class ShiftInput(BaseModel):
    responsible_staff_id: int | None = Field(default=None, gt=0)


class ShiftPlanInput(BaseModel):
    responsible_staff_id: int = Field(gt=0)
    ward: str = Field(min_length=1, max_length=100)
    starts_at: datetime
    ends_at: datetime

    @field_validator("ward")
    @classmethod
    def clean_ward(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("Enter the ward or department")
        return value

    @field_validator("starts_at", "ends_at")
    @classmethod
    def require_timezone_and_normalize(cls, value: datetime) -> datetime:
        if value.tzinfo is None or value.utcoffset() is None:
            raise ValueError("Shift times must include a time zone")
        return value.astimezone(timezone.utc).replace(tzinfo=None)


class ShiftEventInput(BaseModel):
    patient_id: int = Field(gt=0)
    event_type: Literal["measurement_reviewed", "intervention", "handover_note"]
    related_reading_id: int | None = Field(default=None, gt=0)
    occurred_at: datetime | None = None
    details: str | None = Field(default=None, max_length=1000)


class ClinicalRecordInput(BaseModel):
    patient_id: int = Field(gt=0)
    record_type: Literal[
        "admission", "diagnosis", "infection", "medication_order",
        "medication_administration", "lab_result", "diagnostic_result",
        "medical_note", "nursing_note", "measurement_observation",
    ]
    occurred_at: datetime | None = None
    content: dict[str, Any]


class ShiftReleaseInput(BaseModel):
    patient_id: int = Field(gt=0)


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


def _is_department_manager(staff: HospitalStaff) -> bool:
    return staff.role == "nurse" and bool(staff.is_department_supervisor) and bool(staff.ward)


def _require_manager_ward(staff: HospitalStaff, ward: str) -> None:
    if staff.role == "admin":
        return
    if not _is_department_manager(staff) or staff.ward != ward:
        raise HTTPException(403, "This action is limited to the department assigned to your supervisor account.")


def _require_manageable_staff(manager: HospitalStaff, member: HospitalStaff) -> None:
    if manager.role == "admin":
        if member.role == "admin":
            raise HTTPException(403, "Hospital administrator accounts are managed by ThronosLabs.")
        return
    if not _is_department_manager(manager):
        raise HTTPException(403, "Department supervisor access is required.")
    if member.hospital_id != manager.hospital_id or member.ward != manager.ward:
        raise HTTPException(404, "Staff member not found in your department.")
    if member.role != "nurse" or member.is_department_supervisor:
        raise HTTPException(403, "Department supervisors can manage only nurse accounts in their department.")


def _platform_audit(
    db: Session,
    admin: ThronosPlatformAdmin,
    hospital_id: int | None,
    action: str,
    details: dict[str, Any] | None = None,
) -> None:
    db.add(ThronosPlatformAdminAudit(
        platform_admin_id=admin.id,
        hospital_id=hospital_id,
        action=action,
        details_json=json.dumps(details, ensure_ascii=False, sort_keys=True) if details else None,
    ))


@router.post("/platform/login")
def platform_admin_login(payload: PlatformLoginInput, db: Session = Depends(get_db)):
    require_platform_auth_configuration()
    admin = db.query(ThronosPlatformAdmin).filter(
        ThronosPlatformAdmin.email == payload.email,
        ThronosPlatformAdmin.is_active == True,
    ).first()
    valid = verify_password(payload.password, admin.password_hash if admin else DUMMY_PASSWORD_HASH)
    if not admin or not valid:
        raise HTTPException(401, "Invalid email or password.")
    admin.last_login_at = datetime.utcnow()
    _platform_audit(db, admin, None, "platform_admin_signed_in")
    db.commit()
    return {
        "access_token": create_platform_access_token(admin.id),
        "token_type": "bearer",
        "expires_in": PLATFORM_TOKEN_LIFETIME_SECONDS,
        "platform_admin": {"id": admin.id, "name": admin.name, "email": admin.email},
    }


@router.get("/platform/me")
def platform_admin_me(admin: ThronosPlatformAdmin = Depends(get_current_platform_admin)):
    return {"id": admin.id, "name": admin.name, "email": admin.email, "role": "thronos_platform_admin"}


@router.get("/platform/hospitals")
def platform_list_hospitals(
    admin: ThronosPlatformAdmin = Depends(get_current_platform_admin),
    db: Session = Depends(get_db),
):
    hospitals = db.query(Hospital).order_by(Hospital.created_at.desc(), Hospital.id.desc()).all()
    result = []
    for hospital in hospitals:
        admins = db.query(HospitalStaff.id).filter(
            HospitalStaff.hospital_id == hospital.id,
            HospitalStaff.role == "admin",
            HospitalStaff.is_active == True,
        ).count()
        staff_total = db.query(HospitalStaff.id).filter(
            HospitalStaff.hospital_id == hospital.id,
            HospitalStaff.is_active == True,
        ).count()
        result.append({
            "id": hospital.id,
            "name": hospital.name,
            "country": hospital.country,
            "contact_email": hospital.contact_email,
            "is_active": bool(hospital.is_active),
            "created_at": hospital.created_at.isoformat() if hospital.created_at else None,
            "active_admin_count": admins,
            "active_staff_count": staff_total,
        })
    _platform_audit(db, admin, None, "platform_hospital_list_viewed")
    db.commit()
    return result


@router.get("/platform/audit")
def platform_admin_audit(
    admin: ThronosPlatformAdmin = Depends(get_current_platform_admin),
    db: Session = Depends(get_db),
):
    rows = db.query(
        ThronosPlatformAdminAudit,
        Hospital.name,
        ThronosPlatformAdmin.name,
        ThronosPlatformAdmin.email,
    ).outerjoin(
        Hospital, Hospital.id == ThronosPlatformAdminAudit.hospital_id,
    ).outerjoin(
        ThronosPlatformAdmin, ThronosPlatformAdmin.id == ThronosPlatformAdminAudit.platform_admin_id,
    ).order_by(ThronosPlatformAdminAudit.created_at.desc()).limit(100).all()
    return [{
        "id": entry.id,
        "action": entry.action,
        "hospital_id": entry.hospital_id,
        "hospital_name": hospital_name,
        "actor_name": actor_name or "Ανενεργός λογαριασμός",
        "actor_email": actor_email or "",
        "details": json.loads(entry.details_json) if entry.details_json else {},
        "created_at": entry.created_at.isoformat() if entry.created_at else None,
    } for entry, hospital_name, actor_name, actor_email in rows]


@router.post("/platform/hospitals")
def platform_create_hospital(
    payload: PlatformHospitalCreateInput,
    admin: ThronosPlatformAdmin = Depends(get_current_platform_admin),
    db: Session = Depends(get_db),
):
    if not payload.institution_verified or not payload.representative_verified:
        raise HTTPException(400, "Verify the institution and its authorized representative before creating the tenant.")
    if db.query(Hospital.id).filter(Hospital.contact_email == payload.contact_email).first():
        raise HTTPException(409, "A hospital already uses that institutional contact email.")
    if db.query(HospitalStaff.id).filter(HospitalStaff.email == payload.first_admin_email).first():
        raise HTTPException(409, "That work email already belongs to a hospital account. Use a unique account email.")
    temporary_password = secrets.token_urlsafe(18)
    hospital = Hospital(
        name=payload.name,
        country=payload.country,
        contact_email=payload.contact_email,
        contact_phone=payload.contact_phone.strip() if payload.contact_phone else None,
        is_active=False,
    )
    db.add(hospital)
    try:
        db.flush()
        hospital_admin = HospitalStaff(
            hospital_id=hospital.id,
            name=payload.first_admin_name,
            email=payload.first_admin_email,
            password_hash=hash_password(temporary_password),
            role="admin",
            password_reset_required=True,
        )
        db.add(hospital_admin)
        _platform_audit(db, admin, hospital.id, "hospital_tenant_created_pending_activation", {
            "country": payload.country,
            "institution_verified": True,
            "representative_verified": True,
            "verification_reference": payload.verification_reference,
            "first_admin_email": payload.first_admin_email,
        })
        db.flush()
        hospital_admin_id = hospital_admin.id
        hospital_id = hospital.id
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(409, "A hospital or administrator with this email already exists. Refresh and retry.") from exc
    return {
        "hospital_id": hospital_id,
        "hospital_name": payload.name,
        "status": "pending_final_review_and_deposit",
        "hospital_admin": {
            "id": hospital_admin_id,
            "name": payload.first_admin_name,
            "email": payload.first_admin_email,
            "initial_password": temporary_password,
            "password_reset_required": True,
        },
        "credential_note": "Shown once. Deliver through an approved secure channel. The hospital account remains unavailable until final review and deposit confirmation.",
    }


@router.get("/platform/hospitals/{hospital_id}/admins")
def platform_list_hospital_admins(
    hospital_id: int,
    admin: ThronosPlatformAdmin = Depends(get_current_platform_admin),
    db: Session = Depends(get_db),
):
    hospital = db.query(Hospital).filter(Hospital.id == hospital_id).first()
    if not hospital:
        raise HTTPException(404, "Hospital tenant not found.")
    rows = db.query(HospitalStaff).filter(
        HospitalStaff.hospital_id == hospital_id,
        HospitalStaff.role == "admin",
    ).order_by(HospitalStaff.created_at.asc()).all()
    _platform_audit(db, admin, hospital_id, "platform_hospital_admins_viewed")
    db.commit()
    return [{
        "id": row.id,
        "name": row.name,
        "email": row.email,
        "is_active": row.is_active,
        "password_reset_required": row.password_reset_required,
        "last_login_at": row.last_login_at.isoformat() if row.last_login_at else None,
    } for row in rows]


@router.post("/platform/hospitals/{hospital_id}/admins")
def platform_create_hospital_admin(
    hospital_id: int,
    payload: PlatformHospitalAdminInput,
    admin: ThronosPlatformAdmin = Depends(get_current_platform_admin),
    db: Session = Depends(get_db),
):
    if not payload.representative_verified:
        raise HTTPException(400, "Verify that the named administrator is authorized by the hospital.")
    hospital = db.query(Hospital).filter(Hospital.id == hospital_id).first()
    if not hospital:
        raise HTTPException(404, "Hospital tenant not found.")
    if db.query(HospitalStaff.id).filter(HospitalStaff.email == payload.email).first():
        raise HTTPException(409, "That work email already belongs to a hospital account. Use a unique account email.")
    temporary_password = secrets.token_urlsafe(18)
    row = HospitalStaff(
        hospital_id=hospital_id,
        name=payload.name,
        email=payload.email,
        password_hash=hash_password(temporary_password),
        role="admin",
        password_reset_required=True,
    )
    db.add(row)
    _platform_audit(db, admin, hospital_id, "hospital_admin_provisioned", {
        "email": payload.email,
        "verification_reference": payload.verification_reference,
    })
    try:
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(409, "An account with that email was created concurrently. Refresh and retry.") from exc
    return {
        "id": row.id,
        "name": row.name,
        "email": row.email,
        "initial_password": temporary_password,
        "password_reset_required": True,
        "credential_note": "Shown once. Deliver through an approved secure channel; change is required on first sign-in.",
    }


@router.post("/platform/hospitals/{hospital_id}/admins/{staff_id}/reset-password")
def platform_reset_hospital_admin_password(
    hospital_id: int,
    staff_id: int,
    admin: ThronosPlatformAdmin = Depends(get_current_platform_admin),
    db: Session = Depends(get_db),
):
    member = db.query(HospitalStaff).filter(
        HospitalStaff.id == staff_id,
        HospitalStaff.hospital_id == hospital_id,
        HospitalStaff.role == "admin",
        HospitalStaff.is_active == True,
    ).first()
    if not member:
        raise HTTPException(404, "Active hospital administrator not found.")
    temporary_password = secrets.token_urlsafe(18)
    member.password_hash = hash_password(temporary_password)
    member.password_reset_required = True
    member.fcm_token = None
    _platform_audit(db, admin, hospital_id, "hospital_admin_password_reset", {"email": member.email})
    db.commit()
    return {
        "id": member.id,
        "name": member.name,
        "email": member.email,
        "initial_password": temporary_password,
        "password_reset_required": True,
        "credential_note": "Shown once. Deliver through an approved secure channel; change is required at first sign-in.",
    }


@router.patch("/platform/hospitals/{hospital_id}/admins/{staff_id}/deactivate")
def platform_deactivate_hospital_admin(
    hospital_id: int,
    staff_id: int,
    admin: ThronosPlatformAdmin = Depends(get_current_platform_admin),
    db: Session = Depends(get_db),
):
    member = db.query(HospitalStaff).filter(
        HospitalStaff.id == staff_id,
        HospitalStaff.hospital_id == hospital_id,
        HospitalStaff.role == "admin",
        HospitalStaff.is_active == True,
    ).first()
    if not member:
        raise HTTPException(404, "Active hospital administrator not found.")
    other_admins = db.query(HospitalStaff.id).filter(
        HospitalStaff.hospital_id == hospital_id,
        HospitalStaff.role == "admin",
        HospitalStaff.is_active == True,
        HospitalStaff.id != member.id,
    ).count()
    if other_admins == 0:
        raise HTTPException(409, "Add another verified hospital administrator before deactivating the last active admin.")
    member.is_active = False
    member.fcm_token = None
    _platform_audit(db, admin, hospital_id, "hospital_admin_deactivated", {"email": member.email})
    db.commit()
    return {"status": "deactivated", "staff_id": member.id}


@router.post("/platform/hospitals/{hospital_id}/activate")
def platform_activate_hospital(
    hospital_id: int,
    payload: PlatformHospitalActivationInput,
    admin: ThronosPlatformAdmin = Depends(get_current_platform_admin),
    db: Session = Depends(get_db),
):
    if not payload.final_review_completed or not payload.deposit_received:
        raise HTTPException(400, "Activation requires completed final review and confirmed deposit.")
    hospital = db.query(Hospital).filter(Hospital.id == hospital_id).with_for_update().first()
    if not hospital:
        raise HTTPException(404, "Hospital tenant not found.")
    if hospital.is_active:
        raise HTTPException(409, "Hospital tenant is already active.")
    hospital.is_active = True
    _platform_audit(db, admin, hospital_id, "hospital_activated_after_final_review_and_deposit", {
        "final_review_completed": True,
        "deposit_received": True,
        "verification_reference": payload.verification_reference,
    })
    db.commit()
    return {"hospital_id": hospital.id, "status": "active"}


@router.post("/platform/hospitals/{hospital_id}/suspend")
def platform_suspend_hospital(
    hospital_id: int,
    payload: PlatformHospitalSuspensionInput,
    admin: ThronosPlatformAdmin = Depends(get_current_platform_admin),
    db: Session = Depends(get_db),
):
    hospital = db.query(Hospital).filter(Hospital.id == hospital_id).with_for_update().first()
    if not hospital:
        raise HTTPException(404, "Hospital tenant not found.")
    if not hospital.is_active:
        raise HTTPException(409, "Hospital tenant is already inactive.")
    hospital.is_active = False
    _platform_audit(db, admin, hospital_id, "hospital_suspended", {
        "verification_reference": payload.verification_reference,
    })
    db.commit()
    return {"hospital_id": hospital.id, "status": "inactive"}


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
    return scopes & {"care_summary", "vitals", "fever_history", "preferences", "clinical_records"}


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
    has_required_scope = required <= scopes if required and "clinical_records" not in required else bool(required and "clinical_records" in scopes)
    if required and not (has_required_scope or ("clinical_records" not in required and "care_summary" in scopes)):
        raise HTTPException(403, "The active patient consent does not include this information.")
    patient = db.query(Patient).filter(Patient.id == patient_id).first()
    if not patient:
        raise HTTPException(404, "Patient not found.")
    return patient, consent, scopes


@router.post("/staff/login")
def staff_login(payload: StaffLoginInput, db: Session = Depends(get_db)):
    require_hospital_auth_configuration()
    email = str(payload.email).strip().lower()
    matches = db.query(HospitalStaff).filter(HospitalStaff.email == email).limit(2).all()
    staff = matches[0] if len(matches) == 1 else None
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
        "staff": {"id": staff.id, "name": staff.name, "email": staff.email, "role": staff.role, "hospital_id": staff.hospital_id,
                  "ward": staff.ward, "is_department_supervisor": bool(staff.is_department_supervisor)},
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
            "hospital_id": hospital.id, "hospital_name": hospital.name,
            "ward": staff.ward, "is_department_supervisor": bool(staff.is_department_supervisor)}


@router.post("/staff")
def provision_staff(
    payload: StaffProvisionInput,
    admin: HospitalStaff = Depends(require_hospital_admin),
    db: Session = Depends(get_db),
):
    if payload.is_department_supervisor and (payload.role != "nurse" or not payload.ward):
        raise HTTPException(400, "A department supervisor must be a nurse assigned to a named department.")
    email = str(payload.email).strip().lower()
    if db.query(HospitalStaff.id).filter(HospitalStaff.email == email).first():
        raise HTTPException(409, "That work email already belongs to a hospital account. Use a unique account email.")
    initial_password = payload.temporary_password or secrets.token_urlsafe(18)
    staff = HospitalStaff(
        hospital_id=admin.hospital_id,
        name=payload.name.strip(),
        email=email,
        password_hash=hash_password(initial_password),
        role=payload.role,
        ward=payload.ward,
        is_department_supervisor=payload.is_department_supervisor,
        password_reset_required=True,
    )
    db.add(staff)
    _audit(db, admin, None, "staff_provisioned")
    db.commit()
    return {"id": staff.id, "name": staff.name, "email": staff.email, "role": staff.role,
            "ward": staff.ward, "is_department_supervisor": bool(staff.is_department_supervisor),
            "initial_password": initial_password, "password_reset_required": True,
            "credential_note": "This temporary password is shown once. Deliver it through a hospital-approved secure channel; the staff member must change it at first sign-in."}


@router.get("/staff")
def list_staff(manager: HospitalStaff = Depends(require_hospital_staff_manager), db: Session = Depends(get_db)):
    query = db.query(HospitalStaff).filter(HospitalStaff.hospital_id == manager.hospital_id)
    if manager.role != "admin":
        _require_manager_ward(manager, manager.ward or "")
        query = query.filter(HospitalStaff.ward == manager.ward)
    rows = query.order_by(HospitalStaff.is_active.desc(), HospitalStaff.name.asc()).all()
    if manager.role != "admin":
        rows = [member for member in rows if member.role == "nurse" and (
            not member.is_department_supervisor or member.id == manager.id
        )]
    _audit(db, manager, None, "staff_roster_viewed")
    db.commit()
    return [{
        "id": member.id,
        "name": member.name,
        "email": member.email,
        "role": member.role,
        "ward": member.ward,
        "is_department_supervisor": bool(member.is_department_supervisor),
        "is_active": member.is_active,
        "password_reset_required": member.password_reset_required,
        "last_login_at": member.last_login_at.isoformat() if member.last_login_at else None,
        "created_at": member.created_at.isoformat() if member.created_at else None,
    } for member in rows]


@router.post("/staff/bulk")
def bulk_provision_staff(
    payload: StaffBulkInput,
    admin: HospitalStaff = Depends(require_hospital_staff_manager),
    db: Session = Depends(get_db),
):
    for member in payload.staff:
        if admin.role == "admin":
            if member.ward and len(member.ward) > 100:
                raise HTTPException(400, "Department name is too long.")
        else:
            _require_manager_ward(admin, member.ward or admin.ward or "")
            if member.role != "nurse":
                raise HTTPException(403, "Department supervisors can add nurses only in their assigned department.")
    emails = [member.email for member in payload.staff]
    if len(set(emails)) != len(emails):
        raise HTTPException(400, "The import contains duplicate work emails. Remove duplicates and try again.")
    existing = db.query(HospitalStaff.email).filter(HospitalStaff.email.in_(emails)).all()
    if existing:
        raise HTTPException(409, "One or more work emails already have an account. Refresh the staff list and correct the import.")

    provisioned = []
    for member in payload.staff:
        initial_password = secrets.token_urlsafe(18)
        row = HospitalStaff(
            hospital_id=admin.hospital_id,
            name=member.name,
            email=member.email,
            password_hash=hash_password(initial_password),
            role=member.role,
            ward=member.ward or (admin.ward if admin.role != "admin" else None),
            password_reset_required=True,
        )
        db.add(row)
        provisioned.append((row, initial_password))
    _audit(db, admin, None, "staff_bulk_provisioned")
    try:
        db.flush()
        response = [{
            "id": row.id,
            "name": row.name,
            "email": row.email,
            "role": row.role,
            "ward": row.ward,
            "initial_password": initial_password,
            "password_reset_required": True,
        } for row, initial_password in provisioned]
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(409, "A staff account changed during import. Refresh the roster and try again.") from exc
    return {
        "created": len(response),
        "staff": response,
        "credential_note": "Initial passwords are shown once. Deliver each through a hospital-approved secure channel; each staff member must change it at first sign-in.",
    }


@router.patch("/staff/{staff_id}/deactivate")
def deactivate_staff(
    staff_id: int,
    admin: HospitalStaff = Depends(require_hospital_staff_manager),
    db: Session = Depends(get_db),
):
    staff = db.query(HospitalStaff).filter(HospitalStaff.id == staff_id, HospitalStaff.hospital_id == admin.hospital_id).first()
    if not staff:
        raise HTTPException(404, "Staff member not found.")
    if staff.id == admin.id:
        raise HTTPException(409, "An administrator cannot deactivate their own account.")
    _require_manageable_staff(admin, staff)
    if db.query(HospitalShift.id).filter(
        HospitalShift.hospital_id == admin.hospital_id,
        HospitalShift.responsible_staff_id == staff.id,
        HospitalShift.status == "active",
    ).first():
        raise HTTPException(409, "Close this staff member's active shift before deactivation.")
    if db.query(HospitalShiftPlan.id).filter(
        HospitalShiftPlan.hospital_id == admin.hospital_id,
        HospitalShiftPlan.responsible_staff_id == staff.id,
        HospitalShiftPlan.status == "scheduled",
    ).first():
        raise HTTPException(409, "Cancel this staff member's scheduled shifts before deactivation.")
    staff.is_active = False
    staff.fcm_token = None
    db.query(HospitalPushSubscription).filter(
        HospitalPushSubscription.staff_id == staff.id,
        HospitalPushSubscription.hospital_id == admin.hospital_id,
    ).update({HospitalPushSubscription.is_active: False}, synchronize_session=False)
    _audit(db, admin, None, "staff_deactivated")
    db.commit()
    return {"status": "deactivated", "staff_id": staff.id}


@router.post("/staff/{staff_id}/reset-password")
def reset_staff_password(
    staff_id: int,
    admin: HospitalStaff = Depends(require_hospital_staff_manager),
    db: Session = Depends(get_db),
):
    member = db.query(HospitalStaff).filter(
        HospitalStaff.id == staff_id,
        HospitalStaff.hospital_id == admin.hospital_id,
        HospitalStaff.is_active == True,
    ).first()
    if not member:
        raise HTTPException(404, "Active staff member not found.")
    _require_manageable_staff(admin, member)
    if db.query(HospitalShift.id).filter(
        HospitalShift.hospital_id == admin.hospital_id,
        HospitalShift.responsible_staff_id == member.id,
        HospitalShift.status == "active",
    ).first():
        raise HTTPException(409, "Close or hand over this staff member's active shift before resetting access.")
    temporary_password = secrets.token_urlsafe(18)
    member.password_hash = hash_password(temporary_password)
    member.password_reset_required = True
    member.fcm_token = None
    db.query(HospitalPushSubscription).filter(
        HospitalPushSubscription.staff_id == member.id,
        HospitalPushSubscription.hospital_id == admin.hospital_id,
    ).update({HospitalPushSubscription.is_active: False}, synchronize_session=False)
    _audit(db, admin, None, "staff_password_reset")
    db.commit()
    return {
        "staff_id": member.id,
        "name": member.name,
        "email": member.email,
        "initial_password": temporary_password,
        "password_reset_required": True,
        "credential_note": "Deliver this password through a hospital-approved secure channel. It is shown once and must be changed at first sign-in.",
    }


@router.post("/staff/me/fcm-token")
def save_staff_fcm_token(payload: FcmTokenInput, staff: HospitalStaff = Depends(get_current_hospital_staff), db: Session = Depends(get_db)):
    staff.fcm_token = payload.token
    db.commit()
    return {"status": "registered"}


@router.get("/staff/push/vapid-public-key")
def get_staff_push_vapid_key(staff: HospitalStaff = Depends(get_current_hospital_staff)):
    return {"public_key": vapid_public_key()}


@router.post("/staff/me/push-subscription")
def save_staff_push_subscription(
    payload: PushSubscriptionInput,
    staff: HospitalStaff = Depends(get_current_hospital_staff),
    db: Session = Depends(get_db),
):
    subscription = {"endpoint": payload.endpoint, "keys": payload.keys.model_dump()}
    endpoint_hash = hashlib.sha256(payload.endpoint.encode("utf-8")).hexdigest()
    ciphertext = encrypt_subscription(subscription)
    row = db.query(HospitalPushSubscription).filter(HospitalPushSubscription.endpoint_hash == endpoint_hash).first()
    if row and (row.hospital_id != staff.hospital_id or row.staff_id != staff.id):
        raise HTTPException(409, "This browser push subscription is already assigned to another staff account.")
    if not row and db.query(HospitalPushSubscription.id).filter(
        HospitalPushSubscription.staff_id == staff.id,
        HospitalPushSubscription.hospital_id == staff.hospital_id,
        HospitalPushSubscription.is_active == True,
    ).count() >= 5:
        raise HTTPException(409, "Remove a registered device before adding another one (limit: 5 devices).")
    if row:
        row.subscription_ciphertext = ciphertext
        row.is_active = True
        row.updated_at = datetime.utcnow()
    else:
        row = HospitalPushSubscription(
            hospital_id=staff.hospital_id,
            staff_id=staff.id,
            endpoint_hash=endpoint_hash,
            subscription_ciphertext=ciphertext,
            is_active=True,
        )
        db.add(row)
    _audit(db, staff, None, "hospital_push_subscription_registered")
    db.commit()
    return {"status": "registered"}


@router.delete("/staff/me/push-subscription")
def remove_staff_push_subscription(
    payload: PushSubscriptionInput,
    staff: HospitalStaff = Depends(get_current_hospital_staff),
    db: Session = Depends(get_db),
):
    endpoint_hash = hashlib.sha256(payload.endpoint.encode("utf-8")).hexdigest()
    row = db.query(HospitalPushSubscription).filter(
        HospitalPushSubscription.hospital_id == staff.hospital_id,
        HospitalPushSubscription.staff_id == staff.id,
        HospitalPushSubscription.endpoint_hash == endpoint_hash,
    ).first()
    if row:
        row.is_active = False
        row.updated_at = datetime.utcnow()
        _audit(db, staff, None, "hospital_push_subscription_removed")
        db.commit()
    return {"status": "removed"}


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


@router.get("/admin/dashboard/stats")
def hospital_admin_dashboard_stats(
    admin: HospitalStaff = Depends(require_hospital_admin),
    db: Session = Depends(get_db),
):
    """Return tenant-scoped counts only; no patient names, identifiers, or measurements."""
    hospital_id = admin.hospital_id
    hospital = _hospital(db, admin)
    staff_rows = db.query(HospitalStaff.role, func.count(HospitalStaff.id)).filter(
        HospitalStaff.hospital_id == hospital_id,
        HospitalStaff.is_active == True,
    ).group_by(HospitalStaff.role).all()
    shift_rows = db.query(HospitalShift.status, func.count(HospitalShift.id)).filter(
        HospitalShift.hospital_id == hospital_id,
    ).group_by(HospitalShift.status).all()
    plan_rows = db.query(HospitalShiftPlan.status, func.count(HospitalShiftPlan.id)).filter(
        HospitalShiftPlan.hospital_id == hospital_id,
    ).group_by(HospitalShiftPlan.status).all()
    bed_rows = db.query(
        HospitalBed.ward,
        func.count(HospitalBed.id),
        func.count(func.distinct(HospitalBedAssignment.bed_id)),
    ).outerjoin(
        HospitalBedAssignment,
        (HospitalBedAssignment.bed_id == HospitalBed.id) &
        (HospitalBedAssignment.hospital_id == hospital_id) &
        (HospitalBedAssignment.released_at.is_(None)),
    ).filter(
        HospitalBed.hospital_id == hospital_id,
        HospitalBed.is_active == True,
    ).group_by(HospitalBed.ward).all()
    alert_rows = db.query(HospitalAlert.status, func.count(func.distinct(HospitalAlert.id))).join(
        HospitalConsent, HospitalConsent.consent_id == HospitalAlert.consent_id,
    ).join(
        HospitalAccess,
        (HospitalAccess.patient_id == HospitalAlert.patient_id) &
        (HospitalAccess.hospital_id == HospitalAlert.hospital_id),
    ).filter(
        HospitalAlert.hospital_id == hospital_id,
        HospitalAccess.is_active == True,
        HospitalAccess.revoked_at.is_(None),
        HospitalConsent.revoked_at.is_(None),
        HospitalConsent.expires_at > datetime.utcnow(),
        HospitalConsent.anchor_status == "confirmed",
    ).group_by(HospitalAlert.status).all()
    patient_count = db.query(func.count(func.distinct(HospitalAccess.patient_id))).join(
        HospitalConsent,
        (HospitalConsent.patient_id == HospitalAccess.patient_id) &
        (HospitalConsent.hospital_id == HospitalAccess.hospital_id),
    ).filter(
        HospitalAccess.hospital_id == hospital_id,
        HospitalAccess.is_active == True,
        HospitalAccess.revoked_at.is_(None),
        HospitalConsent.revoked_at.is_(None),
        HospitalConsent.expires_at > datetime.utcnow(),
        HospitalConsent.anchor_status == "confirmed",
    ).scalar() or 0
    _audit(db, admin, None, "hospital_admin_dashboard_stats_viewed")
    db.commit()
    return {
        "hospital_id": hospital_id,
        "hospital_name": hospital.name,
        "active_staff_by_role": {str(role): int(count) for role, count in staff_rows},
        "shift_status_counts": {str(status): int(count) for status, count in shift_rows},
        "planned_shift_status_counts": {str(status): int(count) for status, count in plan_rows},
        "beds_by_ward": [{
            "ward": ward,
            "total": int(total),
            "occupied": int(occupied),
            "available": max(0, int(total) - int(occupied)),
        } for ward, total, occupied in bed_rows],
        "visible_alert_status_counts": {str(status): int(count) for status, count in alert_rows},
        "patients_with_confirmed_access": int(patient_count),
        "patient_details_included": False,
    }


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
    staff: HospitalStaff = Depends(require_hospital_clinical_staff),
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
            "id": reading.id,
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
        if alert:
            delivery = db.query(HospitalAlertDelivery.id).filter(
                HospitalAlertDelivery.alert_id == alert.id,
                HospitalAlertDelivery.staff_id == staff.id,
            ).first()
            if not delivery and not _has_current_shift_assignment(db, staff, patient.id):
                alert = None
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


@router.get("/patients/{patient_id}/summary")
def get_patient_hospital_summary(
    patient_id: int,
    staff: HospitalStaff = Depends(require_hospital_clinical_staff),
    db: Session = Depends(get_db),
):
    patient, consent, scopes = _require_patient_access(db, staff, patient_id)
    result: dict[str, Any] = {
        "patient_id": patient.id,
        "name": patient.name,
        "birth_date": patient.birth_date.date().isoformat() if patient.birth_date else None,
        "consent_expires_at": consent.expires_at.isoformat(),
        "allowed_scopes": sorted(scopes),
    }
    if "vitals" in scopes or "care_summary" in scopes:
        readings = db.query(TempReading).filter(TempReading.patient_id == patient.id).order_by(
            TempReading.timestamp.desc()
        ).limit(100).all()
        result["reading_history"] = [{
            "id": reading.id, "temperature": reading.temperature,
            "spo2": reading.spo2 if reading.spo2_valid else None,
            "bpm": reading.bpm if reading.bpm_valid else None,
            "systolic": reading.systolic if reading.bp_valid else None,
            "diastolic": reading.diastolic if reading.bp_valid else None,
            "timestamp": reading.timestamp.isoformat() if reading.timestamp else None,
        } for reading in readings]
    _audit(db, staff, patient.id, "patient_summary_viewed", scopes)
    db.commit()
    return result


@router.get("/alerts")
def list_alerts(staff: HospitalStaff = Depends(require_hospital_clinical_staff), db: Session = Depends(get_db)):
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
    result = []
    for alert, patient_name in visible_rows:
        delivery = db.query(HospitalAlertDelivery).filter(
            HospitalAlertDelivery.alert_id == alert.id,
            HospitalAlertDelivery.staff_id == staff.id,
        ).first()
        if not delivery and not _has_current_shift_assignment(db, staff, alert.patient_id):
            continue
        result.append({
            "id": alert.id,
            "patient_id": alert.patient_id,
            "patient_name": patient_name,
            "type": alert.alert_type,
            "value_celsius": alert.value_celsius,
            "status": alert.status,
            "created_at": alert.created_at.isoformat(),
            "acknowledged_at": alert.acknowledged_at.isoformat() if alert.acknowledged_at else None,
            "acknowledged_by": alert.acknowledged_by,
            "resolved_at": alert.resolved_at.isoformat() if alert.resolved_at else None,
            "resolved_by": alert.resolved_by,
            "notification_status": delivery.status if delivery else "not_queued",
            "notification_attempted_at": delivery.attempted_at.isoformat() if delivery and delivery.attempted_at else None,
            "notification_provider_accepted_at": delivery.provider_accepted_at.isoformat() if delivery and delivery.provider_accepted_at else None,
            "notification_error_code": delivery.error_code if delivery else None,
            "notification_provider": delivery.provider if delivery else None,
        })
    return result


def _has_current_shift_assignment(db: Session, staff: HospitalStaff, patient_id: int) -> bool:
    shift = _active_shift(db, staff)
    if not shift:
        return False
    return db.query(HospitalShiftAssignment.id).filter(
        HospitalShiftAssignment.hospital_id == staff.hospital_id,
        HospitalShiftAssignment.shift_id == shift.id,
        HospitalShiftAssignment.patient_id == patient_id,
        HospitalShiftAssignment.released_at.is_(None),
    ).first() is not None


def _require_alert_delivery(db: Session, staff: HospitalStaff, alert: HospitalAlert) -> HospitalAlertDelivery | None:
    delivery = db.query(HospitalAlertDelivery).filter(
        HospitalAlertDelivery.alert_id == alert.id,
        HospitalAlertDelivery.hospital_id == staff.hospital_id,
        HospitalAlertDelivery.staff_id == staff.id,
    ).first()
    if not delivery and not _has_current_shift_assignment(db, staff, alert.patient_id):
        raise HTTPException(403, "This observation was not routed to your account.")
    return delivery


@router.post("/alerts/{alert_id}/acknowledge")
def acknowledge_alert(alert_id: int, staff: HospitalStaff = Depends(require_hospital_clinical_staff), db: Session = Depends(get_db)):
    alert = db.query(HospitalAlert).filter(HospitalAlert.id == alert_id, HospitalAlert.hospital_id == staff.hospital_id).first()
    if not alert:
        raise HTTPException(404, "Alert not found.")
    _require_alert_delivery(db, staff, alert)
    _require_patient_access(db, staff, alert.patient_id, {"vitals"})
    if alert.status == "resolved":
        raise HTTPException(409, "This alert is already resolved.")
    if alert.status == "open":
        alert.status = "acknowledged"
        alert.acknowledged_by = staff.id
        alert.acknowledged_at = datetime.utcnow()
        _log_alert_in_active_shift(db, staff, alert, "alert_acknowledged", alert.acknowledged_at)
    _audit(db, staff, alert.patient_id, "temperature_alert_acknowledged", {"vitals"})
    db.commit()
    return {"status": alert.status, "alert_id": alert.id}


@router.post("/alerts/{alert_id}/resolve")
def resolve_alert(alert_id: int, staff: HospitalStaff = Depends(require_hospital_clinical_staff), db: Session = Depends(get_db)):
    alert = db.query(HospitalAlert).filter(HospitalAlert.id == alert_id, HospitalAlert.hospital_id == staff.hospital_id).first()
    if not alert:
        raise HTTPException(404, "Alert not found.")
    _require_alert_delivery(db, staff, alert)
    _require_patient_access(db, staff, alert.patient_id, {"vitals"})
    if alert.status != "resolved":
        alert.status = "resolved"
        alert.resolved_by = staff.id
        alert.resolved_at = datetime.utcnow()
        alert.active_key = None
        _log_alert_in_active_shift(db, staff, alert, "alert_resolved", alert.resolved_at)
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
    staff: HospitalStaff = Depends(require_hospital_clinical_staff),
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
    staff: HospitalStaff = Depends(require_hospital_clinical_staff),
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
    staff: HospitalStaff = Depends(require_hospital_clinical_staff),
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


def _clinical_fernet() -> Fernet:
    key = os.getenv("MEDICE_CLINICAL_RECORD_KEY", "").encode("ascii", errors="ignore")
    try:
        return Fernet(key)
    except Exception as exc:
        raise HTTPException(503, "Hospital clinical-record encryption is not configured.") from exc


def _encrypt_clinical_payload(value: dict[str, Any]) -> str:
    try:
        raw = json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":"))
    except (TypeError, ValueError) as exc:
        raise HTTPException(400, "Clinical record content must be valid JSON data.") from exc
    if len(raw.encode("utf-8")) > 8000:
        raise HTTPException(413, "Clinical record content exceeds the 8 KB limit.")
    return _clinical_fernet().encrypt(raw.encode("utf-8")).decode("ascii")


def _decrypt_clinical_payload(value: str) -> dict[str, Any]:
    try:
        decoded = _clinical_fernet().decrypt(value.encode("ascii"))
        result = json.loads(decoded)
        if not isinstance(result, dict):
            raise ValueError("payload is not an object")
        return result
    except HTTPException:
        raise
    except (InvalidToken, ValueError, UnicodeError) as exc:
        raise HTTPException(503, "Clinical record is unavailable with the configured encryption key.") from exc


def _decrypt_clinical_text(value: str) -> str:
    try:
        return _clinical_fernet().decrypt(value.encode("ascii")).decode("utf-8")
    except HTTPException:
        raise
    except (InvalidToken, UnicodeError) as exc:
        raise HTTPException(503, "Clinical record is unavailable with the configured encryption key.") from exc


def _utc_naive(value: datetime | None) -> datetime:
    value = value or datetime.utcnow()
    if value.tzinfo is not None:
        return value.astimezone(timezone.utc).replace(tzinfo=None)
    return value


def _get_shift(db: Session, staff: HospitalStaff, shift_id: int, *, active: bool = True) -> HospitalShift:
    shift = db.query(HospitalShift).filter(
        HospitalShift.id == shift_id,
        HospitalShift.hospital_id == staff.hospital_id,
    ).first()
    if not shift:
        raise HTTPException(404, "Shift not found.")
    if shift.responsible_staff_id != staff.id and staff.role != "admin":
        _require_manager_ward(staff, shift.ward or "")
        responsible = db.query(HospitalStaff).filter(
            HospitalStaff.id == shift.responsible_staff_id,
            HospitalStaff.hospital_id == staff.hospital_id,
        ).first()
        if not responsible or responsible.role != "nurse" or responsible.is_department_supervisor:
            raise HTTPException(404, "Shift not found in your department.")
    if active and shift.status != "active":
        raise HTTPException(409, "This shift is closed.")
    return shift


def _active_shift(db: Session, staff: HospitalStaff) -> HospitalShift | None:
    return db.query(HospitalShift).filter(
        HospitalShift.hospital_id == staff.hospital_id,
        HospitalShift.responsible_staff_id == staff.id,
        HospitalShift.status == "active",
    ).order_by(HospitalShift.started_at.desc()).first()


def _log_alert_in_active_shift(db: Session, staff: HospitalStaff, alert: HospitalAlert, event_type: str, occurred_at: datetime) -> None:
    shift = _active_shift(db, staff)
    if not shift:
        return
    assignment = db.query(HospitalShiftAssignment.id).filter(
        HospitalShiftAssignment.shift_id == shift.id,
        HospitalShiftAssignment.patient_id == alert.patient_id,
        HospitalShiftAssignment.released_at.is_(None),
    ).first()
    if not assignment:
        return
    db.add(HospitalShiftEvent(
        hospital_id=staff.hospital_id, shift_id=shift.id, staff_id=staff.id,
        patient_id=alert.patient_id, event_type=event_type,
        related_reading_id=alert.reading_id, occurred_at=occurred_at,
    ))


def _require_shift_patient(db: Session, shift: HospitalShift, patient_id: int) -> HospitalShiftAssignment:
    assignment = db.query(HospitalShiftAssignment).filter(
        HospitalShiftAssignment.hospital_id == shift.hospital_id,
        HospitalShiftAssignment.shift_id == shift.id,
        HospitalShiftAssignment.patient_id == patient_id,
        HospitalShiftAssignment.released_at.is_(None),
    ).first()
    if not assignment:
        raise HTTPException(409, "Assign this patient to the active shift before recording care activity.")
    return assignment


@router.post("/shifts")
def start_shift(payload: ShiftInput = Body(default=ShiftInput()), staff: HospitalStaff = Depends(get_current_hospital_staff), db: Session = Depends(get_db)):
    responsible_id = payload.responsible_staff_id or staff.id
    if staff.role != "admin" and responsible_id != staff.id:
        if not _is_department_manager(staff):
            raise HTTPException(403, "Only an administrator or department supervisor can start a shift for another staff member.")
    responsible = db.query(HospitalStaff).filter(
        HospitalStaff.id == responsible_id,
        HospitalStaff.hospital_id == staff.hospital_id,
        HospitalStaff.is_active == True,
    ).first()
    if not responsible:
        raise HTTPException(404, "Active hospital staff member not found.")
    if responsible.role not in {"nurse", "doctor"}:
        raise HTTPException(400, "Only a nurse or doctor can be assigned clinical shift responsibility.")
    if staff.role != "admin" and responsible.id != staff.id and (
        responsible.ward != staff.ward
        or responsible.role != "nurse"
        or responsible.is_department_supervisor
    ):
        raise HTTPException(404, "Active nurse not found in your department.")
    shift_ward = responsible.ward or (staff.ward if staff.role != "admin" else None)
    if _active_shift(db, responsible):
        raise HTTPException(409, "This staff member already has an active shift.")
    shift = HospitalShift(
        hospital_id=staff.hospital_id,
        responsible_staff_id=responsible.id,
        created_by=staff.id,
        ward=shift_ward,
    )
    db.add(shift)
    _audit(db, staff, None, "shift_started")
    try:
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(409, "An active shift was started for this staff member at the same time.") from exc
    db.refresh(shift)
    return {"id": shift.id, "responsible_staff_id": shift.responsible_staff_id,
            "responsible_staff_name": responsible.name, "status": shift.status,
            "started_at": shift.started_at.isoformat()}


@router.get("/shifts/active")
def list_active_shifts(admin: HospitalStaff = Depends(require_hospital_staff_manager), db: Session = Depends(get_db)):
    rows = db.query(HospitalShift, HospitalStaff).join(
        HospitalStaff, HospitalStaff.id == HospitalShift.responsible_staff_id,
    ).filter(
        HospitalShift.hospital_id == admin.hospital_id,
        HospitalShift.status == "active",
    )
    if admin.role != "admin":
        _require_manager_ward(admin, admin.ward or "")
        rows = rows.filter(HospitalShift.ward == admin.ward)
    rows = rows.order_by(HospitalShift.started_at.asc()).all()
    result = []
    for shift, responsible in rows:
        if admin.role != "admin" and (responsible.role != "nurse" or (
            responsible.is_department_supervisor and responsible.id != admin.id
        )):
            continue
        assigned_count = db.query(HospitalShiftAssignment.id).filter(
            HospitalShiftAssignment.shift_id == shift.id,
            HospitalShiftAssignment.released_at.is_(None),
        ).count()
        result.append({
            "id": shift.id,
            "responsible_staff_id": responsible.id,
            "responsible_staff_name": responsible.name,
            "responsible_staff_role": responsible.role,
            "ward": shift.ward,
            "started_at": shift.started_at.isoformat(),
            "assigned_patient_count": assigned_count,
        })
    _audit(db, admin, None, "active_shifts_viewed")
    db.commit()
    return result


@router.get("/shifts/plans")
def list_shift_plans(admin: HospitalStaff = Depends(require_hospital_staff_manager), db: Session = Depends(get_db)):
    query = db.query(HospitalShiftPlan).filter(
        HospitalShiftPlan.hospital_id == admin.hospital_id,
    )
    if admin.role != "admin":
        _require_manager_ward(admin, admin.ward or "")
        query = query.filter(HospitalShiftPlan.ward == admin.ward)
    plans = query.order_by(HospitalShiftPlan.starts_at.desc()).limit(250).all()
    result = []
    for plan in plans:
        responsible = db.query(HospitalStaff.name, HospitalStaff.email, HospitalStaff.role).filter(
            HospitalStaff.id == plan.responsible_staff_id,
            HospitalStaff.hospital_id == admin.hospital_id,
        ).first()
        if admin.role != "admin":
            responsible_flags = db.query(HospitalStaff.is_department_supervisor).filter(
                HospitalStaff.id == plan.responsible_staff_id,
                HospitalStaff.hospital_id == admin.hospital_id,
            ).scalar()
            if not responsible or responsible.role != "nurse" or (responsible_flags and plan.responsible_staff_id != admin.id):
                continue
        creator_name = db.query(HospitalStaff.name).filter(
            HospitalStaff.id == plan.created_by,
            HospitalStaff.hospital_id == admin.hospital_id,
        ).scalar()
        result.append({
            "id": plan.id,
            "responsible_staff_id": plan.responsible_staff_id,
            "responsible_staff_name": responsible.name if responsible else "—",
            "responsible_staff_email": responsible.email if responsible else "",
            "responsible_staff_role": responsible.role if responsible else "",
            "ward": plan.ward,
            "starts_at": plan.starts_at.replace(tzinfo=timezone.utc).isoformat(),
            "ends_at": plan.ends_at.replace(tzinfo=timezone.utc).isoformat(),
            "status": plan.status,
            "created_by_name": creator_name or "—",
            "started_shift_id": plan.started_shift_id,
        })
    _audit(db, admin, None, "shift_plans_viewed")
    db.commit()
    return result


@router.post("/shifts/plans")
def create_shift_plan(
    payload: ShiftPlanInput,
    admin: HospitalStaff = Depends(require_hospital_staff_manager),
    db: Session = Depends(get_db),
):
    now = datetime.utcnow()
    if payload.ends_at <= payload.starts_at:
        raise HTTPException(400, "Shift end must be later than shift start.")
    if payload.ends_at - payload.starts_at > timedelta(hours=24):
        raise HTTPException(400, "A planned shift cannot exceed 24 hours.")
    if payload.starts_at < now - timedelta(minutes=5) or payload.starts_at > now + timedelta(days=180):
        raise HTTPException(400, "Choose a shift start between now and the next 180 days.")
    _require_manager_ward(admin, payload.ward)

    responsible = db.query(HospitalStaff).filter(
        HospitalStaff.id == payload.responsible_staff_id,
        HospitalStaff.hospital_id == admin.hospital_id,
        HospitalStaff.is_active == True,
    ).with_for_update().first()
    if not responsible or responsible.role not in {"nurse", "doctor"}:
        raise HTTPException(404, "Choose an active nurse or doctor from this hospital.")
    if admin.role != "admin" and (
        responsible.role != "nurse" or responsible.ward != admin.ward
        or (responsible.is_department_supervisor and responsible.id != admin.id)
    ):
        raise HTTPException(404, "Choose an active nurse from your assigned department.")
    overlap = db.query(HospitalShiftPlan.id).filter(
        HospitalShiftPlan.hospital_id == admin.hospital_id,
        HospitalShiftPlan.responsible_staff_id == responsible.id,
        HospitalShiftPlan.status == "scheduled",
        HospitalShiftPlan.starts_at < payload.ends_at,
        HospitalShiftPlan.ends_at > payload.starts_at,
    ).first()
    if overlap:
        raise HTTPException(409, "This staff member already has a shift scheduled during that time.")

    plan = HospitalShiftPlan(
        hospital_id=admin.hospital_id,
        responsible_staff_id=responsible.id,
        ward=payload.ward,
        starts_at=payload.starts_at,
        ends_at=payload.ends_at,
        created_by=admin.id,
    )
    db.add(plan)
    _audit(db, admin, None, "shift_plan_created")
    try:
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(409, "A conflicting shift plan was created at the same time. Refresh and retry.") from exc
    db.refresh(plan)
    return {
        "id": plan.id,
        "responsible_staff_id": responsible.id,
        "responsible_staff_name": responsible.name,
        "ward": plan.ward,
        "starts_at": plan.starts_at.replace(tzinfo=timezone.utc).isoformat(),
        "ends_at": plan.ends_at.replace(tzinfo=timezone.utc).isoformat(),
        "status": plan.status,
    }


@router.post("/shifts/plans/{plan_id}/start")
def start_planned_shift(
    plan_id: int,
    admin: HospitalStaff = Depends(require_hospital_staff_manager),
    db: Session = Depends(get_db),
):
    plan = db.query(HospitalShiftPlan).filter(
        HospitalShiftPlan.id == plan_id,
        HospitalShiftPlan.hospital_id == admin.hospital_id,
    ).with_for_update().first()
    if not plan:
        raise HTTPException(404, "Shift plan not found.")
    _require_manager_ward(admin, plan.ward)
    if plan.status != "scheduled":
        raise HTTPException(409, "Only a scheduled shift can be started.")
    now = datetime.utcnow()
    if now > plan.ends_at:
        raise HTTPException(409, "This planned shift has already ended. Create a new shift plan.")
    responsible = db.query(HospitalStaff).filter(
        HospitalStaff.id == plan.responsible_staff_id,
        HospitalStaff.hospital_id == admin.hospital_id,
        HospitalStaff.is_active == True,
    ).with_for_update().first()
    if not responsible or responsible.role not in {"nurse", "doctor"}:
        raise HTTPException(409, "The assigned staff member is inactive or is not clinical staff.")
    if admin.role != "admin" and (
        responsible.role != "nurse" or responsible.ward != admin.ward
        or (responsible.is_department_supervisor and responsible.id != admin.id)
    ):
        raise HTTPException(409, "The shift plan is outside the staff permitted for your department.")
    if _active_shift(db, responsible):
        raise HTTPException(409, "This staff member already has an active shift.")
    shift = HospitalShift(
        hospital_id=admin.hospital_id,
        responsible_staff_id=responsible.id,
        created_by=admin.id,
        ward=plan.ward,
        started_at=now,
    )
    db.add(shift)
    db.flush()
    plan.started_shift_id = shift.id
    plan.status = "started"
    _audit(db, admin, None, "planned_shift_started")
    try:
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(409, "An active shift was started for this staff member at the same time.") from exc
    db.refresh(shift)
    return {
        "id": shift.id,
        "plan_id": plan.id,
        "responsible_staff_id": responsible.id,
        "responsible_staff_name": responsible.name,
        "ward": plan.ward,
        "status": shift.status,
        "started_at": shift.started_at.isoformat(),
    }


@router.post("/shifts/plans/{plan_id}/cancel")
def cancel_shift_plan(
    plan_id: int,
    admin: HospitalStaff = Depends(require_hospital_staff_manager),
    db: Session = Depends(get_db),
):
    plan = db.query(HospitalShiftPlan).filter(
        HospitalShiftPlan.id == plan_id,
        HospitalShiftPlan.hospital_id == admin.hospital_id,
    ).first()
    if not plan:
        raise HTTPException(404, "Shift plan not found.")
    _require_manager_ward(admin, plan.ward)
    if plan.status != "scheduled":
        raise HTTPException(409, "Only a scheduled shift can be cancelled.")
    plan.status = "cancelled"
    _audit(db, admin, None, "shift_plan_cancelled")
    db.commit()
    return {"status": plan.status, "plan_id": plan.id}


@router.get("/shifts/current")
def current_shift(staff: HospitalStaff = Depends(require_hospital_clinical_staff), db: Session = Depends(get_db)):
    shift = _active_shift(db, staff)
    if not shift:
        return None
    assignments = db.query(HospitalShiftAssignment, Patient).join(
        Patient, Patient.id == HospitalShiftAssignment.patient_id,
    ).filter(
        HospitalShiftAssignment.shift_id == shift.id,
        HospitalShiftAssignment.released_at.is_(None),
    ).order_by(HospitalShiftAssignment.assigned_at.asc()).all()
    visible = []
    for assignment, patient in assignments:
        try:
            _patient, consent, scopes = _require_patient_access(db, staff, patient.id)
        except HTTPException:
            continue
        if not ({"vitals", "clinical_records", "care_summary"} & scopes):
            continue
        visible.append({"patient_id": patient.id, "name": patient.name,
                        "assigned_at": assignment.assigned_at.isoformat(),
                        "consent_expires_at": consent.expires_at.isoformat(),
                        "allowed_scopes": sorted(scopes)})
    _audit(db, staff, None, "current_shift_viewed")
    db.commit()
    responsible = db.query(HospitalStaff).filter(HospitalStaff.id == shift.responsible_staff_id).first()
    return {"id": shift.id, "status": shift.status, "started_at": shift.started_at.isoformat(),
            "responsible_staff_id": shift.responsible_staff_id,
            "responsible_staff_name": responsible.name if responsible else None,
            "patients": visible}


@router.post("/shifts/{shift_id}/patients/{patient_id}")
def assign_patient_to_shift(
    shift_id: int, patient_id: int,
    staff: HospitalStaff = Depends(require_hospital_clinical_staff), db: Session = Depends(get_db),
):
    shift = _get_shift(db, staff, shift_id)
    _patient, consent, scopes = _require_patient_access(db, staff, patient_id)
    if not ({"vitals", "clinical_records", "care_summary"} & scopes):
        raise HTTPException(403, "Patient consent does not include shift worklist access.")
    existing = db.query(HospitalShiftAssignment).filter(
        HospitalShiftAssignment.hospital_id == staff.hospital_id,
        HospitalShiftAssignment.patient_id == patient_id,
        HospitalShiftAssignment.released_at.is_(None),
    ).first()
    if existing:
        raise HTTPException(409, "This patient is already assigned to an active hospital shift.")
    assignment = HospitalShiftAssignment(
        hospital_id=staff.hospital_id, shift_id=shift.id, patient_id=patient_id, assigned_by=staff.id,
    )
    db.add(assignment)
    _audit(db, staff, patient_id, "patient_assigned_to_shift", scopes)
    try:
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(409, "The patient was assigned to another shift at the same time. Refresh and retry.") from exc
    return {"status": "assigned", "patient_id": patient_id, "shift_id": shift.id,
            "consent_id": consent.consent_id}


@router.delete("/shifts/{shift_id}/patients/{patient_id}")
def release_patient_from_shift(
    shift_id: int, patient_id: int,
    staff: HospitalStaff = Depends(require_hospital_clinical_staff), db: Session = Depends(get_db),
):
    shift = _get_shift(db, staff, shift_id)
    assignment = _require_shift_patient(db, shift, patient_id)
    assignment.released_at = datetime.utcnow()
    assignment.released_by = staff.id
    _audit(db, staff, patient_id, "patient_released_from_shift")
    db.commit()
    return {"status": "released", "patient_id": patient_id, "shift_id": shift.id}


@router.post("/shifts/{shift_id}/end")
def end_shift(shift_id: int, staff: HospitalStaff = Depends(get_current_hospital_staff), db: Session = Depends(get_db)):
    shift = _get_shift(db, staff, shift_id)
    now = datetime.utcnow()
    assignments = db.query(HospitalShiftAssignment).filter(
        HospitalShiftAssignment.shift_id == shift.id,
        HospitalShiftAssignment.released_at.is_(None),
    ).all()
    for assignment in assignments:
        assignment.released_at = now
        assignment.released_by = staff.id
    shift.status = "closed"
    shift.ended_at = now
    plan = db.query(HospitalShiftPlan).filter(
        HospitalShiftPlan.hospital_id == staff.hospital_id,
        HospitalShiftPlan.started_shift_id == shift.id,
        HospitalShiftPlan.status == "started",
    ).first()
    if plan:
        plan.status = "completed"
    _audit(db, staff, None, "shift_ended")
    db.commit()
    return {"status": "closed", "shift_id": shift.id, "ended_at": now.isoformat(),
            "patients_released": len(assignments)}


@router.post("/shifts/{shift_id}/events")
def create_shift_event(
    shift_id: int, payload: ShiftEventInput,
    staff: HospitalStaff = Depends(require_hospital_clinical_staff), db: Session = Depends(get_db),
):
    shift = _get_shift(db, staff, shift_id)
    _require_shift_patient(db, shift, payload.patient_id)
    required_scope = {"vitals"} if payload.event_type == "measurement_reviewed" else {"clinical_records"}
    _patient, _consent, scopes = _require_patient_access(db, staff, payload.patient_id, required_scope)
    if payload.event_type == "measurement_reviewed":
        if payload.related_reading_id is None:
            raise HTTPException(400, "Choose the stored reading being reviewed.")
        reading = db.query(TempReading).filter(
            TempReading.id == payload.related_reading_id,
            TempReading.patient_id == payload.patient_id,
        ).first()
        if not reading:
            raise HTTPException(404, "The reading was not found for this patient.")
    elif not payload.details or not payload.details.strip():
        raise HTTPException(400, "Describe the action or handover note.")
    occurred_at = _utc_naive(payload.occurred_at)
    if occurred_at > datetime.utcnow() + timedelta(minutes=5):
        raise HTTPException(400, "Event time cannot be more than five minutes in the future.")
    encrypted = _clinical_fernet().encrypt(payload.details.strip().encode("utf-8")).decode("ascii") if payload.details else None
    event = HospitalShiftEvent(
        hospital_id=staff.hospital_id, shift_id=shift.id, staff_id=staff.id,
        patient_id=payload.patient_id, event_type=payload.event_type,
        related_reading_id=payload.related_reading_id, occurred_at=occurred_at,
        details_ciphertext=encrypted,
    )
    db.add(event)
    _audit(db, staff, payload.patient_id, f"shift_{payload.event_type}", scopes)
    db.commit()
    db.refresh(event)
    return {"id": event.id, "shift_id": shift.id, "patient_id": event.patient_id,
            "event_type": event.event_type, "occurred_at": event.occurred_at.isoformat(),
            "recorded_at": event.recorded_at.isoformat()}


@router.get("/shifts/{shift_id}/patients/{patient_id}/events")
def list_shift_events(
    shift_id: int, patient_id: int,
    staff: HospitalStaff = Depends(require_hospital_clinical_staff), db: Session = Depends(get_db),
):
    shift = _get_shift(db, staff, shift_id, active=False)
    _patient, _consent, scopes = _require_patient_access(db, staff, patient_id)
    rows = db.query(HospitalShiftEvent).filter(
        HospitalShiftEvent.hospital_id == staff.hospital_id,
        HospitalShiftEvent.shift_id == shift.id,
        HospitalShiftEvent.patient_id == patient_id,
    ).order_by(HospitalShiftEvent.occurred_at.desc()).limit(100).all()
    result = []
    for event in rows:
        needed = {"vitals"} if event.event_type in {"measurement_reviewed", "alert_acknowledged", "alert_resolved"} else {"clinical_records"}
        if "care_summary" not in scopes and not (needed & scopes):
            continue
        details = None
        if event.details_ciphertext:
            details = _decrypt_clinical_text(event.details_ciphertext)
        actor = db.query(HospitalStaff.name).filter(HospitalStaff.id == event.staff_id).scalar()
        result.append({"id": event.id, "event_type": event.event_type, "staff_id": event.staff_id,
                       "staff_name": actor, "related_reading_id": event.related_reading_id,
                       "occurred_at": event.occurred_at.isoformat(), "recorded_at": event.recorded_at.isoformat(),
                       "details": details})
    _audit(db, staff, patient_id, "shift_events_viewed", scopes)
    db.commit()
    return result


_CLINICAL_REQUIRED_FIELDS = {
    "admission": {"reason"}, "diagnosis": {"diagnosis"}, "infection": {"condition"},
    "medication_order": {"medication", "dose", "route", "frequency"},
    "medication_administration": {"order_record_id", "medication", "dose", "administered_at"},
    "lab_result": {"test", "result", "units"},
    "diagnostic_result": {"examination", "result"},
    "medical_note": {"text"}, "nursing_note": {"text"},
    "measurement_observation": {"reading_id", "note"},
}
_DOCTOR_RECORD_TYPES = {"admission", "diagnosis", "infection", "medication_order", "lab_result", "diagnostic_result", "medical_note"}
_NURSE_RECORD_TYPES = {"medication_administration", "nursing_note", "measurement_observation"}


@router.post("/clinical-records")
def create_clinical_record(
    payload: ClinicalRecordInput,
    staff: HospitalStaff = Depends(require_hospital_clinical_staff), db: Session = Depends(get_db),
):
    if staff.role == "doctor" and payload.record_type not in _DOCTOR_RECORD_TYPES:
        raise HTTPException(403, "A doctor account cannot write nursing administration records.")
    if staff.role == "nurse" and payload.record_type not in _NURSE_RECORD_TYPES:
        raise HTTPException(403, "A nurse account cannot author diagnoses, orders, or medical notes.")
    if staff.role not in {"doctor", "nurse"}:
        raise HTTPException(403, "A clinical staff account is required to write a patient record.")
    required_fields = _CLINICAL_REQUIRED_FIELDS[payload.record_type]
    if not required_fields <= set(payload.content):
        raise HTTPException(400, "The clinical entry is missing required fields for its record type.")
    if any(not isinstance(value, (str, int, float, bool)) for value in payload.content.values()):
        raise HTTPException(400, "Clinical entry fields must be scalar values.")
    if any(isinstance(value, str) and not value.strip() for key, value in payload.content.items() if key in required_fields):
        raise HTTPException(400, "Required clinical entry fields cannot be blank.")
    _patient, _consent, scopes = _require_patient_access(db, staff, payload.patient_id, {"clinical_records"})
    shift = _active_shift(db, staff)
    if not shift:
        raise HTTPException(409, "Start a staff shift before entering a clinical record.")
    _require_shift_patient(db, shift, payload.patient_id)
    if payload.record_type == "medication_administration":
        try:
            order_id = int(payload.content["order_record_id"])
        except (TypeError, ValueError) as exc:
            raise HTTPException(400, "Medication administration must reference an authorized medication order.") from exc
        order = db.query(HospitalClinicalRecord).filter(
            HospitalClinicalRecord.id == order_id,
            HospitalClinicalRecord.hospital_id == staff.hospital_id,
            HospitalClinicalRecord.patient_id == payload.patient_id,
            HospitalClinicalRecord.record_type == "medication_order",
        ).first()
        if not order:
            raise HTTPException(409, "The referenced medication order was not found for this patient.")
    if payload.record_type == "measurement_observation":
        try:
            reading_id = int(payload.content["reading_id"])
        except (TypeError, ValueError) as exc:
            raise HTTPException(400, "A measurement observation must reference a stored reading.") from exc
        reading = db.query(TempReading.id).filter(
            TempReading.id == reading_id,
            TempReading.patient_id == payload.patient_id,
        ).first()
        if not reading:
            raise HTTPException(404, "The referenced measurement was not found for this patient.")
    encrypted = _encrypt_clinical_payload(payload.content)
    record = HospitalClinicalRecord(
        hospital_id=staff.hospital_id, patient_id=payload.patient_id, created_by=staff.id,
        shift_id=shift.id, record_type=payload.record_type,
        occurred_at=_utc_naive(payload.occurred_at), content_ciphertext=encrypted,
    )
    db.add(record)
    _audit(db, staff, payload.patient_id, f"clinical_record_{payload.record_type}_created", scopes)
    db.commit()
    db.refresh(record)
    return {"id": record.id, "record_type": record.record_type, "patient_id": record.patient_id,
            "shift_id": record.shift_id, "occurred_at": record.occurred_at.isoformat(),
            "recorded_at": record.recorded_at.isoformat(), "status": "recorded"}


@router.get("/patients/{patient_id}/clinical-records")
def list_clinical_records(
    patient_id: int,
    staff: HospitalStaff = Depends(require_hospital_clinical_staff), db: Session = Depends(get_db),
):
    _patient, _consent, scopes = _require_patient_access(db, staff, patient_id, {"clinical_records"})
    rows = db.query(HospitalClinicalRecord).filter(
        HospitalClinicalRecord.hospital_id == staff.hospital_id,
        HospitalClinicalRecord.patient_id == patient_id,
    ).order_by(HospitalClinicalRecord.occurred_at.desc()).limit(200).all()
    result = []
    for record in rows:
        actor = db.query(HospitalStaff.name).filter(HospitalStaff.id == record.created_by).scalar()
        result.append({"id": record.id, "record_type": record.record_type,
                       "created_by": record.created_by, "created_by_name": actor,
                       "shift_id": record.shift_id, "occurred_at": record.occurred_at.isoformat(),
                       "recorded_at": record.recorded_at.isoformat(),
                       "content": _decrypt_clinical_payload(record.content_ciphertext)})
    _audit(db, staff, patient_id, "clinical_records_viewed", scopes)
    db.commit()
    return result


@router.post("/patients/{patient_id}/push-to-emr")
def push_to_emr(patient_id: int, staff: HospitalStaff = Depends(require_hospital_clinical_staff)):
    raise HTTPException(501, "Direct EMR push is not enabled. Use a reviewed, allow-listed integration endpoint.")


@router.get("/health-id-types")
def list_health_id_types():
    return {"types": [{"type": key, **value} for key, value in HEALTH_ID_TYPES.items()]}
