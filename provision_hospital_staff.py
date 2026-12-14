"""Provision an individually authenticated staff account after hospital review."""
from __future__ import annotations

import argparse
import getpass
import re

from auth import hash_password
from main import Base, DB_URL, SessionLocal, engine
from models import Hospital, HospitalStaff


def main() -> None:
    parser = argparse.ArgumentParser(description="Provision a MEDICE hospital staff account")
    parser.add_argument("--hospital-id", type=int, required=True)
    parser.add_argument("--name", required=True)
    parser.add_argument("--email", required=True)
    parser.add_argument("--role", choices=("nurse", "doctor"), default="nurse")
    args = parser.parse_args()

    email = args.email.strip().lower()
    if not re.fullmatch(r"[^\s@]+@[^\s@]+\.[^\s@]+", email):
        raise SystemExit("Enter a valid staff email address.")
    password = getpass.getpass("Temporary password (12+ characters): ")
    repeated = getpass.getpass("Repeat temporary password: ")
    if len(password) < 12 or password != repeated:
        raise SystemExit("Passwords must match and be at least 12 characters.")

    Base.metadata.create_all(engine)
    db = SessionLocal()
    try:
        hospital = db.query(Hospital).filter(Hospital.id == args.hospital_id, Hospital.is_active == True).first()
        if not hospital:
            raise SystemExit("No active hospital with that ID.")
        if db.query(HospitalStaff.id).filter(HospitalStaff.email == email).first():
            raise SystemExit("That work email already belongs to a hospital account; use a unique account email.")
        staff = HospitalStaff(
            hospital_id=hospital.id,
            name=args.name.strip(),
            email=email,
            password_hash=hash_password(password),
            role=args.role,
        )
        db.add(staff)
        db.commit()
        print(f"Provisioned {args.role} staff account ID {staff.id} for {hospital.name}.")
        print("Share the temporary password through the hospital's approved secure channel.")
    finally:
        db.close()


if __name__ == "__main__":
    main()
