from __future__ import annotations

from models import Guardian, Hospital, HospitalAccessAudit, HospitalStaff, Patient
from auth import hash_password


def registration(email: str = "parent@example.test", *, birth_date: str = "2015-04-03") -> dict:
    return {
        "guardian": {
            "name": "Parent Example",
            "email": email,
            "password": "a-long-test-password-2026",
        },
        "patient": {
            "name": "Child Example",
            "birth_date": birth_date,
            "subscription": "basic",
            "country": "GR",
        },
    }


def test_missing_patient_secret_rejects_registration_without_partial_account(api, monkeypatch):
    client, sessions = api
    monkeypatch.delenv("MEDICE_AUTH_SECRET", raising=False)

    response = client.post("/register", json=registration())

    assert response.status_code == 503
    assert response.json()["detail"] == "Patient authentication is not configured on this service."
    with sessions() as db:
        assert db.query(Guardian).count() == 0
        assert db.query(Patient).count() == 0


def test_minor_can_register_and_sign_in_with_its_profile(api, monkeypatch):
    client, sessions = api
    monkeypatch.setenv("MEDICE_AUTH_SECRET", "test-auth-key-with-at-least-32-bytes-long")

    created = client.post("/register", json=registration())

    assert created.status_code == 200
    body = created.json()
    assert body["access_token"]
    assert body["patient_id"] == body["patients"][0]["id"]
    assert body["patients"][0]["billing"]["status"] == "free_minor"
    assert client.get(
        "/guardians/me/patients",
        headers={"Authorization": f"Bearer {body['access_token']}"},
    ).json()[0]["name"] == "Child Example"

    signed_in = client.post("/login", json={
        "email": "PARENT@example.test",
        "password": "a-long-test-password-2026",
    })
    assert signed_in.status_code == 200
    assert signed_in.json()["guardian_id"] == body["guardian_id"]


def test_adult_signup_requires_billing_and_patient_profiles_are_owner_scoped(api, monkeypatch):
    client, _ = api
    monkeypatch.setenv("MEDICE_AUTH_SECRET", "test-auth-key-with-at-least-32-bytes-long")
    first = client.post("/register", json=registration("first@example.test", birth_date="1988-03-02")).json()
    second = client.post("/register", json=registration("second@example.test")).json()

    assert first["patients"][0]["billing"]["status"] == "payment_required"
    response = client.put(
        f"/guardians/{second['guardian_id']}/active-patient",
        json={"patient_id": second["patient_id"]},
        headers={"Authorization": f"Bearer {first['access_token']}"},
    )
    assert response.status_code == 403


def test_missing_hospital_secret_rejects_login_without_audit_side_effect(api, monkeypatch):
    client, sessions = api
    monkeypatch.delenv("MEDICE_HOSPITAL_AUTH_SECRET", raising=False)
    with sessions() as db:
        hospital = Hospital(name="Synthetic Hospital", country="GR", is_active=True)
        db.add(hospital)
        db.flush()
        db.add(HospitalStaff(
            hospital_id=hospital.id,
            name="Test Nurse",
            email="nurse@example.test",
            password_hash=hash_password("temporary-test-password-2026"),
            role="nurse",
            is_active=True,
            password_reset_required=True,
        ))
        db.commit()

    response = client.post("/hospital/staff/login", json={
        "email": "nurse@example.test",
        "password": "temporary-test-password-2026",
    })

    assert response.status_code == 503
    with sessions() as db:
        assert db.query(HospitalAccessAudit).count() == 0
        assert db.query(HospitalStaff).one().last_login_at is None


def test_hospital_staff_must_change_temporary_password(api, monkeypatch):
    client, sessions = api
    monkeypatch.setenv("MEDICE_HOSPITAL_AUTH_SECRET", "test-hospital-key-with-at-least-32-bytes")
    with sessions() as db:
        hospital = Hospital(name="Synthetic Hospital", country="GR", is_active=True)
        db.add(hospital)
        db.flush()
        db.add(HospitalStaff(
            hospital_id=hospital.id,
            name="Test Nurse",
            email="nurse@example.test",
            password_hash=hash_password("temporary-test-password-2026"),
            role="nurse",
            is_active=True,
            password_reset_required=True,
        ))
        db.commit()

    login = client.post("/hospital/staff/login", json={
        "email": "nurse@example.test",
        "password": "temporary-test-password-2026",
    })
    assert login.status_code == 200
    assert login.json()["password_reset_required"] is True
    token = login.json()["access_token"]

    blocked = client.get("/hospital/staff/me", headers={"Authorization": f"Bearer {token}"})
    assert blocked.status_code == 403
    assert blocked.json()["detail"]["code"] == "password_reset_required"

    changed = client.post("/hospital/staff/password", json={
        "current_password": "temporary-test-password-2026",
        "new_password": "different-long-password-2026",
    }, headers={"Authorization": f"Bearer {token}"})
    assert changed.status_code == 200

    access = client.get(
        "/hospital/staff/me",
        headers={"Authorization": f"Bearer {changed.json()['access_token']}"},
    )
    assert access.status_code == 200
    assert access.json()["role"] == "nurse"
