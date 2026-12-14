"""Short-lived, individually scoped hospital staff sessions."""
from __future__ import annotations

import base64
import hashlib
import hmac
import json
import os
import time

from fastapi import Depends, HTTPException
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy.orm import Session

from auth import get_db
from models import Hospital, HospitalStaff

bearer = HTTPBearer(auto_error=False)
TOKEN_LIFETIME_SECONDS = 8 * 60 * 60


def _secret() -> bytes:
    value = os.getenv("MEDICE_HOSPITAL_AUTH_SECRET", "")
    if len(value.encode("utf-8")) < 32:
        raise HTTPException(status_code=503, detail="Hospital staff authentication is not configured.")
    return value.encode("utf-8")


def require_hospital_auth_configuration() -> None:
    """Fail before recording a hospital login when the session key is absent."""
    _secret()


def _b64(value: bytes) -> str:
    return base64.urlsafe_b64encode(value).rstrip(b"=").decode("ascii")


def create_hospital_access_token(staff_id: int) -> str:
    now = int(time.time())
    header = _b64(json.dumps({"alg": "HS256", "typ": "JWT"}, separators=(",", ":")).encode())
    payload = _b64(json.dumps({
        "sub": str(staff_id),
        "iat": now,
        "exp": now + TOKEN_LIFETIME_SECONDS,
        "aud": "thronomedice-hospital-api",
    }, separators=(",", ":")).encode())
    signed = f"{header}.{payload}".encode("ascii")
    signature = hmac.new(_secret(), signed, hashlib.sha256).digest()
    return f"{header}.{payload}.{_b64(signature)}"


def _decode(token: str) -> int:
    try:
        header, payload, signature = token.split(".")
        signed = f"{header}.{payload}".encode("ascii")
        supplied = base64.urlsafe_b64decode(signature + "=" * (-len(signature) % 4))
        if not hmac.compare_digest(hmac.new(_secret(), signed, hashlib.sha256).digest(), supplied):
            raise ValueError("bad signature")
        body = json.loads(base64.urlsafe_b64decode(payload + "=" * (-len(payload) % 4)))
        staff_id = int(body["sub"])
        if body.get("aud") != "thronomedice-hospital-api" or int(body["exp"]) <= int(time.time()) or staff_id <= 0:
            raise ValueError("invalid or expired token")
        return staff_id
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=401, detail="Invalid or expired hospital session.") from exc


def _load_hospital_staff(
    credentials: HTTPAuthorizationCredentials | None = Depends(bearer),
    db: Session = Depends(get_db),
) -> HospitalStaff:
    if not credentials or credentials.scheme.lower() != "bearer":
        raise HTTPException(status_code=401, detail="Hospital staff sign-in is required.", headers={"WWW-Authenticate": "Bearer"})
    staff_id = _decode(credentials.credentials)
    staff = db.query(HospitalStaff).filter(HospitalStaff.id == staff_id, HospitalStaff.is_active == True).first()
    if not staff or not db.query(Hospital.id).filter(Hospital.id == staff.hospital_id, Hospital.is_active == True).first():
        raise HTTPException(status_code=401, detail="Hospital staff account is inactive.", headers={"WWW-Authenticate": "Bearer"})
    return staff


def get_current_hospital_staff(staff: HospitalStaff = Depends(_load_hospital_staff)) -> HospitalStaff:
    if staff.password_reset_required:
        raise HTTPException(status_code=403, detail={
            "code": "password_reset_required",
            "message": "Change your initial password before using the hospital worklist.",
        })
    return staff


def get_hospital_staff_for_password_change(staff: HospitalStaff = Depends(_load_hospital_staff)) -> HospitalStaff:
    return staff


def require_hospital_admin(staff: HospitalStaff = Depends(get_current_hospital_staff)) -> HospitalStaff:
    if staff.role != "admin":
        raise HTTPException(status_code=403, detail="Hospital administrator access is required.")
    return staff


def require_hospital_staff_manager(staff: HospitalStaff = Depends(get_current_hospital_staff)) -> HospitalStaff:
    if staff.role == "admin":
        return staff
    if staff.role == "nurse" and staff.is_department_supervisor and staff.ward:
        return staff
    raise HTTPException(status_code=403, detail="Hospital administrator or assigned department supervisor access is required.")


def require_hospital_clinical_staff(staff: HospitalStaff = Depends(get_current_hospital_staff)) -> HospitalStaff:
    if staff.role not in {"nurse", "doctor"}:
        raise HTTPException(status_code=403, detail="A nurse or doctor account is required for patient-level clinical data.")
    return staff
