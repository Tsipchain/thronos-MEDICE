from __future__ import annotations

from datetime import datetime, timedelta, timezone

from auth import hash_password
from hospital_auth import create_hospital_access_token
from models import Hospital, HospitalStaff


def _account(db, hospital_id: int, name: str, email: str, role: str, *, ward=None, supervisor=False):
    row = HospitalStaff(
        hospital_id=hospital_id,
        name=name,
        email=email,
        password_hash=hash_password("temporary-test-password-2026"),
        role=role,
        ward=ward,
        is_department_supervisor=supervisor,
        is_active=True,
        password_reset_required=False,
    )
    db.add(row)
    db.flush()
    return row


def test_department_supervisor_can_manage_only_nurses_and_shifts_in_own_ward(api, monkeypatch):
    client, sessions = api
    monkeypatch.setenv("MEDICE_HOSPITAL_AUTH_SECRET", "test-hospital-auth-key-with-32-bytes-minimum")
    with sessions() as db:
        hospital = Hospital(name="Synthetic Hospital", country="GR", is_active=True)
        db.add(hospital)
        db.flush()
        hospital_id = hospital.id
        admin = _account(db, hospital.id, "Hospital Admin", "admin@example.test", "admin")
        supervisor = _account(
            db, hospital.id, "Ward Supervisor", "supervisor@example.test", "nurse",
            ward="Παθολογική", supervisor=True,
        )
        nurse = _account(db, hospital.id, "Ward Nurse", "nurse@example.test", "nurse", ward="Παθολογική")
        cross_ward_nurse = _account(db, hospital.id, "Other Nurse", "other@example.test", "nurse", ward="Καρδιολογική")
        admin_id, supervisor_id, nurse_id, other_id = admin.id, supervisor.id, nurse.id, cross_ward_nurse.id
        db.commit()

    supervisor_headers = {"Authorization": f"Bearer {create_hospital_access_token(supervisor_id)}"}
    admin_headers = {"Authorization": f"Bearer {create_hospital_access_token(admin_id)}"}

    roster = client.get("/hospital/staff", headers=supervisor_headers)
    assert roster.status_code == 200
    assert {row["id"] for row in roster.json()} == {supervisor_id, nurse_id}

    created = client.post("/hospital/staff/bulk", headers=supervisor_headers, json={
        "staff": [{"name": "New Nurse", "email": "new-nurse@example.test", "role": "nurse"}],
    })
    assert created.status_code == 200
    assert created.json()["staff"][0]["ward"] == "Παθολογική"

    doctor = client.post("/hospital/staff/bulk", headers=supervisor_headers, json={
        "staff": [{"name": "Doctor Example", "email": "doctor@example.test", "role": "doctor", "ward": "Παθολογική"}],
    })
    assert doctor.status_code == 403
    cross_ward = client.post("/hospital/staff/bulk", headers=supervisor_headers, json={
        "staff": [{"name": "Another Nurse", "email": "another@example.test", "role": "nurse", "ward": "Καρδιολογική"}],
    })
    assert cross_ward.status_code == 403

    starts = datetime.now(timezone.utc) + timedelta(days=1)
    ends = starts + timedelta(hours=8)
    payload = {
        "responsible_staff_id": nurse_id,
        "ward": "Παθολογική",
        "starts_at": starts.isoformat(),
        "ends_at": ends.isoformat(),
    }
    plan = client.post("/hospital/shifts/plans", headers=supervisor_headers, json=payload)
    assert plan.status_code == 200
    plans = client.get("/hospital/shifts/plans", headers=supervisor_headers)
    assert plans.status_code == 200
    assert len(plans.json()) == 1

    wrong_ward = {**payload, "ward": "Καρδιολογική"}
    assert client.post("/hospital/shifts/plans", headers=supervisor_headers, json=wrong_ward).status_code == 403
    wrong_staff = {**payload, "responsible_staff_id": other_id}
    assert client.post("/hospital/shifts/plans", headers=supervisor_headers, json=wrong_staff).status_code == 404

    plan_id = plan.json()["id"]
    started = client.post(f"/hospital/shifts/plans/{plan_id}/start", headers=supervisor_headers)
    assert started.status_code == 200
    assert started.json()["ward"] == "Παθολογική"
    active = client.get("/hospital/shifts/active", headers=supervisor_headers)
    assert active.status_code == 200
    assert len(active.json()) == 1
    assert active.json()[0]["ward"] == "Παθολογική"

    admin_roster = client.get("/hospital/staff", headers=admin_headers)
    assert admin_roster.status_code == 200
    assert {row["id"] for row in admin_roster.json()} >= {supervisor_id, nurse_id, other_id}


def test_only_hospital_admin_can_appoint_a_department_supervisor(api, monkeypatch):
    client, sessions = api
    monkeypatch.setenv("MEDICE_HOSPITAL_AUTH_SECRET", "test-hospital-auth-key-with-32-bytes-minimum")
    with sessions() as db:
        hospital = Hospital(name="Synthetic Hospital", country="GR", is_active=True)
        db.add(hospital)
        db.flush()
        admin = _account(db, hospital.id, "Hospital Admin", "admin@example.test", "admin")
        nurse = _account(db, hospital.id, "Ward Nurse", "nurse@example.test", "nurse", ward="Παθολογική")
        admin_id, nurse_id = admin.id, nurse.id
        db.commit()
    admin_headers = {"Authorization": f"Bearer {create_hospital_access_token(admin_id)}"}
    nurse_headers = {"Authorization": f"Bearer {create_hospital_access_token(nurse_id)}"}
    payload = {
        "name": "New Supervisor", "email": "new-supervisor@example.test",
        "role": "nurse",
        "ward": "Παθολογική", "is_department_supervisor": True,
    }
    forbidden = client.post("/hospital/staff", headers=nurse_headers, json=payload)
    assert forbidden.status_code == 403
    created = client.post("/hospital/staff", headers=admin_headers, json=payload)
    assert created.status_code == 200
    assert created.json()["is_department_supervisor"] is True
    assert created.json()["ward"] == "Παθολογική"
    assert len(created.json()["initial_password"]) >= 12
    assert created.json()["password_reset_required"] is True
