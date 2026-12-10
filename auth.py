"""Short-lived bearer authentication for patient and guardian API routes."""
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

from models import Guardian

bearer = HTTPBearer(auto_error=False)
TOKEN_LIFETIME_SECONDS = 12 * 60 * 60


def _secret() -> bytes:
    value = os.getenv("MEDICE_AUTH_SECRET", "")
    if len(value.encode("utf-8")) < 32:
        raise HTTPException(
            status_code=503,
            detail="Patient authentication is not configured on this service.",
        )
    return value.encode("utf-8")


def require_auth_configuration() -> None:
    """Fail before account changes when the patient session key is unavailable."""
    _secret()


def _b64(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def create_access_token(guardian_id: int) -> str:
    now = int(time.time())
    header = _b64(json.dumps({"alg": "HS256", "typ": "JWT"}, separators=(",", ":")).encode())
    payload = _b64(json.dumps({
        "sub": str(guardian_id),
        "iat": now,
        "exp": now + TOKEN_LIFETIME_SECONDS,
        "aud": "thronomedice-patient-api",
    }, separators=(",", ":")).encode())
    signing_input = f"{header}.{payload}".encode("ascii")
    signature = hmac.new(_secret(), signing_input, hashlib.sha256).digest()
    return f"{header}.{payload}.{_b64(signature)}"


def _decode_access_token(token: str) -> int:
    try:
        header_part, payload_part, signature_part = token.split(".")
        signing_input = f"{header_part}.{payload_part}".encode("ascii")
        expected = hmac.new(_secret(), signing_input, hashlib.sha256).digest()
        padding = "=" * (-len(signature_part) % 4)
        supplied = base64.urlsafe_b64decode(signature_part + padding)
        if not hmac.compare_digest(expected, supplied):
            raise ValueError("bad signature")
        payload_padding = "=" * (-len(payload_part) % 4)
        payload = json.loads(base64.urlsafe_b64decode(payload_part + payload_padding))
        now = int(time.time())
        guardian_id = int(payload["sub"])
        if payload.get("aud") != "thronomedice-patient-api" or int(payload["exp"]) <= now:
            raise ValueError("expired or wrong audience")
        if guardian_id <= 0:
            raise ValueError("invalid subject")
        return guardian_id
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=401, detail="Invalid or expired session.") from exc


def get_db():
    # Delayed import avoids a main -> router -> main import cycle.
    from main import SessionLocal

    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()


def get_current_guardian(
    credentials: HTTPAuthorizationCredentials | None = Depends(bearer),
    db: Session = Depends(get_db),
) -> Guardian:
    if not credentials or credentials.scheme.lower() != "bearer":
        raise HTTPException(status_code=401, detail="Sign in to continue.", headers={"WWW-Authenticate": "Bearer"})
    guardian_id = _decode_access_token(credentials.credentials)
    guardian = db.query(Guardian).filter(Guardian.id == guardian_id).first()
    if not guardian:
        raise HTTPException(status_code=401, detail="Account not found.", headers={"WWW-Authenticate": "Bearer"})
    return guardian


def hash_password(password: str) -> str:
    salt = os.urandom(16)
    iterations = 310_000
    digest = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt, iterations)
    return f"pbkdf2_sha256${iterations}${_b64(salt)}${_b64(digest)}"


def verify_password(password: str, stored: str | None) -> bool:
    if not stored:
        return False
    try:
        if stored.startswith("pbkdf2_sha256$"):
            _, rounds, salt_part, digest_part = stored.split("$", 3)
            iterations = int(rounds)
            if iterations < 100_000 or iterations > 2_000_000:
                return False
            salt = base64.urlsafe_b64decode(salt_part + "=" * (-len(salt_part) % 4))
            expected = base64.urlsafe_b64decode(digest_part + "=" * (-len(digest_part) % 4))
        else:
            # Existing accounts used 100,000-round PBKDF2 in the earlier prototype.
            salt_part, digest_part = stored.split(":", 1)
            salt, expected, iterations = salt_part.encode("utf-8"), bytes.fromhex(digest_part), 100_000
        actual = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt, iterations)
        return hmac.compare_digest(actual, expected)
    except Exception:
        return False
