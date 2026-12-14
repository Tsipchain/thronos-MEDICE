"""Short-lived authentication for the ThronosLabs control plane."""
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
from models import ThronosPlatformAdmin

bearer = HTTPBearer(auto_error=False)
TOKEN_LIFETIME_SECONDS = 4 * 60 * 60


def _secret() -> bytes:
    value = os.getenv("MEDICE_PLATFORM_AUTH_SECRET", "")
    if len(value.encode("utf-8")) < 32:
        raise HTTPException(status_code=503, detail="ThronosLabs platform authentication is not configured.")
    return value.encode("utf-8")


def require_platform_auth_configuration() -> None:
    _secret()


def _b64(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def create_platform_access_token(admin_id: int) -> str:
    now = int(time.time())
    header = _b64(json.dumps({"alg": "HS256", "typ": "JWT"}, separators=(",", ":")).encode())
    payload = _b64(json.dumps({
        "sub": str(admin_id),
        "iat": now,
        "exp": now + TOKEN_LIFETIME_SECONDS,
        "aud": "thronomedice-platform-admin",
    }, separators=(",", ":")).encode())
    signed = f"{header}.{payload}".encode("ascii")
    signature = hmac.new(_secret(), signed, hashlib.sha256).digest()
    return f"{header}.{payload}.{_b64(signature)}"


def _decode(token: str) -> int:
    try:
        header_part, payload_part, signature_part = token.split(".")
        header = json.loads(base64.urlsafe_b64decode(header_part + "=" * (-len(header_part) % 4)))
        if header.get("alg") != "HS256" or header.get("typ") != "JWT":
            raise ValueError("unsupported token header")
        signed = f"{header_part}.{payload_part}".encode("ascii")
        supplied = base64.urlsafe_b64decode(signature_part + "=" * (-len(signature_part) % 4))
        expected = hmac.new(_secret(), signed, hashlib.sha256).digest()
        if not hmac.compare_digest(expected, supplied):
            raise ValueError("bad signature")
        payload = json.loads(base64.urlsafe_b64decode(payload_part + "=" * (-len(payload_part) % 4)))
        issued_at = int(payload["iat"])
        expires_at = int(payload["exp"])
        admin_id = int(payload["sub"])
        now = int(time.time())
        if (
            payload.get("aud") != "thronomedice-platform-admin"
            or issued_at > now + 30
            or expires_at <= now
            or expires_at - issued_at > TOKEN_LIFETIME_SECONDS
            or admin_id <= 0
        ):
            raise ValueError("invalid or expired token")
        return admin_id
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=401, detail="Invalid or expired platform administrator session.") from exc


def get_current_platform_admin(
    credentials: HTTPAuthorizationCredentials | None = Depends(bearer),
    db: Session = Depends(get_db),
) -> ThronosPlatformAdmin:
    if not credentials or credentials.scheme.lower() != "bearer":
        raise HTTPException(status_code=401, detail="ThronosLabs administrator sign-in is required.", headers={"WWW-Authenticate": "Bearer"})
    admin_id = _decode(credentials.credentials)
    admin = db.query(ThronosPlatformAdmin).filter(
        ThronosPlatformAdmin.id == admin_id,
        ThronosPlatformAdmin.is_active == True,
    ).first()
    if not admin:
        raise HTTPException(status_code=401, detail="Platform administrator account is inactive.", headers={"WWW-Authenticate": "Bearer"})
    return admin
