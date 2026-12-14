"""Provision a ThronosLabs control-plane administrator from a trusted shell."""
from __future__ import annotations

import argparse
import getpass
import json
import os
import re

from auth import hash_password
from main import Base, SessionLocal, engine
from models import ThronosPlatformAdmin, ThronosPlatformAdminAudit


def main() -> None:
    parser = argparse.ArgumentParser(description="Provision an individual ThronosLabs MEDICE platform administrator")
    parser.add_argument("--name", required=True, help="Named ThronosLabs administrator")
    parser.add_argument("--email", required=True, help="Individual ThronosLabs work email")
    parser.add_argument("--rotate-existing", action="store_true", help="Rotate the password of the matching existing account")
    args = parser.parse_args()

    if len(os.getenv("MEDICE_PLATFORM_AUTH_SECRET", "").encode("utf-8")) < 32:
        raise SystemExit("Set MEDICE_PLATFORM_AUTH_SECRET to a random value with at least 32 bytes before provisioning.")
    name = args.name.strip()
    email = args.email.strip().lower()
    if len(name) < 2 or not re.fullmatch(r"[^\s@]+@[^\s@]+\.[^\s@]+", email):
        raise SystemExit("Enter a named administrator and a valid individual work email.")

    print(f"ThronosLabs platform administrator: {name} <{email}>")
    phrase = "ROTATE-THRONOSLABS-SUPERADMIN" if args.rotate_existing else "CREATE-THRONOSLABS-SUPERADMIN"
    if input(f"Type {phrase} to continue: ") != phrase:
        raise SystemExit("Platform administrator change cancelled.")
    password = getpass.getpass("Strong platform password (16+ characters): ")
    repeated = getpass.getpass("Repeat password: ")
    if len(password) < 16 or password != repeated:
        raise SystemExit("Passwords must match and be at least 16 characters.")

    Base.metadata.create_all(engine)
    db = SessionLocal()
    try:
        admin = db.query(ThronosPlatformAdmin).filter(ThronosPlatformAdmin.email == email).first()
        if admin and not args.rotate_existing:
            raise SystemExit("A platform administrator already uses that email. Use --rotate-existing to rotate it.")
        if not admin and args.rotate_existing:
            raise SystemExit("No existing platform administrator uses that email.")
        if admin:
            admin.name = name
            admin.password_hash = hash_password(password)
            db.add(ThronosPlatformAdminAudit(
                platform_admin_id=admin.id,
                action="platform_admin_password_rotated_from_cli",
                details_json=json.dumps({"channel": "trusted_cli"}),
            ))
        else:
            admin = ThronosPlatformAdmin(name=name, email=email, password_hash=hash_password(password))
            db.add(admin)
        db.commit()
        print(f"{'Rotated' if args.rotate_existing else 'Created'} platform administrator ID {admin.id}. Keep the account password private and do not share it in chat.")
    except Exception:
        db.rollback()
        raise
    finally:
        db.close()


if __name__ == "__main__":
    main()
