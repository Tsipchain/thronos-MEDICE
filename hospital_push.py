"""Encrypted browser push subscriptions and content-free Web Push delivery."""
from __future__ import annotations

import asyncio
import json
import os

from cryptography.fernet import Fernet, InvalidToken
from fastapi import HTTPException


def _subscription_cipher() -> Fernet:
    value = os.getenv("MEDICE_PUSH_SUBSCRIPTION_KEY", "")
    try:
        return Fernet(value.encode("ascii"))
    except Exception as exc:
        raise HTTPException(status_code=503, detail="Hospital push subscription encryption is not configured.") from exc


def encrypt_subscription(subscription: dict) -> str:
    serialized = json.dumps(subscription, separators=(",", ":"), ensure_ascii=True).encode("utf-8")
    return _subscription_cipher().encrypt(serialized).decode("ascii")


def decrypt_subscription(ciphertext: str) -> dict:
    try:
        decoded = _subscription_cipher().decrypt(ciphertext.encode("ascii"))
        value = json.loads(decoded.decode("utf-8"))
        if not isinstance(value, dict):
            raise ValueError("subscription is not an object")
        return value
    except HTTPException:
        raise
    except (InvalidToken, ValueError, UnicodeError) as exc:
        raise HTTPException(status_code=503, detail="Hospital push subscription is unavailable with the configured encryption key.") from exc


def vapid_public_key() -> str:
    value = os.getenv("MEDICE_WEBPUSH_VAPID_PUBLIC_KEY", "").strip()
    if not value:
        raise HTTPException(status_code=503, detail="Hospital Web Push is not configured.")
    return value


def _send_webpush(subscription: dict, alert_id: int) -> dict[str, str | None]:
    private_key = os.getenv("MEDICE_WEBPUSH_VAPID_PRIVATE_KEY", "").strip()
    subject = os.getenv("MEDICE_WEBPUSH_SUBJECT", "").strip()
    if not private_key or not subject:
        return {"status": "not_configured", "error_code": None}
    try:
        from pywebpush import WebPushException, webpush
    except ImportError:
        return {"status": "not_configured", "error_code": "provider_dependency_missing"}

    payload = json.dumps({
        "title": "Νέα ειδοποίηση MEDICE",
        "body": "Υπάρχει συμβάν για έλεγχο. Συνδεθείτε στο MEDICE.",
        "url": "/hospital/worklist",
    }, separators=(",", ":"))
    try:
        response = webpush(
            subscription_info=subscription,
            data=payload,
            vapid_private_key=private_key,
            vapid_claims={"sub": subject},
            ttl=60,
        )
        status = getattr(response, "status_code", 201)
        return {"status": "provider_accepted" if 200 <= status < 300 else "failed",
                "error_code": None if 200 <= status < 300 else f"http_{status}"}
    except WebPushException as exc:
        response = getattr(exc, "response", None)
        status_code = getattr(exc, "status_code", None) or getattr(response, "status_code", None)
        if status_code in (404, 410):
            return {"status": "failed", "error_code": "subscription_expired"}
        return {"status": "failed", "error_code": f"http_{status_code}" if status_code else "provider_error"}
    except Exception:
        return {"status": "failed", "error_code": "provider_error"}


async def send_webpush_observation(ciphertext: str, alert_id: int) -> dict[str, str | None]:
    """Send generic content only; a push-service response is not handset delivery proof."""
    try:
        subscription = decrypt_subscription(ciphertext)
    except HTTPException:
        return {"status": "failed", "error_code": "subscription_decryption_error"}
    return await asyncio.to_thread(_send_webpush, subscription, alert_id)
