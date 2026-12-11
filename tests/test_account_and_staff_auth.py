from __future__ import annotations

from datetime import datetime, timedelta, timezone
from types import SimpleNamespace

import patient_api
from models import Guardian, Hospital, HospitalAccessAudit, HospitalStaff, Patient, PatientHealthIdentifier
from auth import hash_password


def registration(email: str = "parent@example.test", *, birth_date: str = "1988-04-03") -> dict:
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


def test_minor_cannot_create_account_or_register_as_the_patient(api, monkeypatch):
    client, sessions = api
    monkeypatch.setenv("MEDICE_AUTH_SECRET", "test-auth-key-with-at-least-32-bytes-long")

    response = client.post("/register", json=registration(birth_date="2015-04-03"))

    assert response.status_code == 400
    assert "adult must create the account first" in response.json()["detail"]
    with sessions() as db:
        assert db.query(Guardian).count() == 0
        assert db.query(Patient).count() == 0


def test_guardian_can_add_amka_later_without_storing_raw_identifier(api, monkeypatch):
    client, sessions = api
    monkeypatch.setenv("MEDICE_AUTH_SECRET", "test-auth-key-with-at-least-32-bytes-long")
    monkeypatch.setenv("MEDICE_PII_HMAC_KEY", "test-health-id-hmac-key-with-at-least-32-bytes")
    account = client.post("/register", json=registration()).json()
    headers = {"Authorization": f"Bearer {account['access_token']}"}

    response = client.post(f"/patients/{account['patient_id']}/health-id", headers=headers, json={
        "health_id_type": "amka", "health_id": "00000101006",
    })

    assert response.status_code == 200
    assert response.json() == {"status": "stored", "health_id_type": "amka", "raw_identifier_stored": False}
    with sessions() as db:
        patient = db.get(Patient, account["patient_id"])
        stored = db.query(PatientHealthIdentifier).filter_by(patient_id=patient.id).one()
        assert patient.national_health_id is None
        assert patient.national_health_id_type == "amka"
        assert stored.identifier_hmac != "00000101006"
        assert "00000101006" not in stored.identifier_hmac

    listed = client.get("/guardians/me/patients", headers=headers).json()[0]
    assert listed["has_health_id"] is True
    assert listed["national_health_id_type"] == "amka"
    assert "health_id" not in listed



def test_adult_signup_gets_seven_day_trial_and_parent_can_add_free_child(api, monkeypatch):
    client, sessions = api
    monkeypatch.setenv("MEDICE_AUTH_SECRET", "test-auth-key-with-at-least-32-bytes-long")
    created = client.post("/register", json=registration("parent@example.test"))
    assert created.status_code == 200
    body = created.json()
    adult = body["patients"][0]
    assert adult["billing"]["status"] == "trial"
    assert adult["billing"]["monthly_amount_eur"] == 10
    trial_end = datetime.fromisoformat(adult["billing"]["current_period_end"])
    remaining = trial_end - datetime.utcnow()
    assert timedelta(days=6, hours=23) < remaining <= timedelta(days=7)

    auth = {"Authorization": f"Bearer {body['access_token']}"}
    created_child = client.post("/patients", headers=auth, json={
        "name": "Child Example", "birth_date": "2015-04-03", "subscription": "basic", "country": "GR",
    })
    assert created_child.status_code == 200
    assert created_child.json()["billing"]["status"] == "free_minor"
    assert created_child.json()["billing"]["monthly_amount_eur"] == 0
    assert client.get("/guardians/me/patients", headers=auth).json()[1]["name"] == "Child Example"

    # Every adult profile is billed separately, but uses the account's same trial expiry.
    created_adult = client.post("/patients", headers=auth, json={
        "name": "Second Adult", "birth_date": "1991-04-03", "subscription": "bp", "country": "GR",
    })
    assert created_adult.status_code == 200
    assert created_adult.json()["billing"]["status"] == "trial"
    assert created_adult.json()["billing"]["monthly_amount_eur"] == 15
    assert created_adult.json()["billing"]["current_period_end"] == adult["billing"]["current_period_end"]

    signed_in = client.post("/login", json={"email": "PARENT@example.test", "password": "a-long-test-password-2026"})
    assert signed_in.status_code == 200
    assert signed_in.json()["guardian_id"] == body["guardian_id"]


def test_additional_adult_after_account_trial_requires_its_monthly_plan(api, monkeypatch):
    client, sessions = api
    monkeypatch.setenv("MEDICE_AUTH_SECRET", "test-auth-key-with-at-least-32-bytes-long")
    created = client.post("/register", json=registration()).json()
    with sessions() as db:
        guardian = db.get(Guardian, created["guardian_id"])
        guardian.trial_ends_at = datetime.utcnow() - timedelta(seconds=1)
        db.commit()

    response = client.post(
        "/patients",
        headers={"Authorization": f"Bearer {created['access_token']}"},
        json={"name": "Additional Adult", "birth_date": "1991-04-03", "subscription": "bp", "country": "GR"},
    )

    assert response.status_code == 200
    assert response.json()["billing"]["status"] == "payment_required"
    assert response.json()["billing"]["monthly_amount_eur"] == 15


def test_trial_checkout_keeps_original_expiry_and_monthly_price(api, monkeypatch):
    client, sessions = api
    monkeypatch.setenv("MEDICE_AUTH_SECRET", "test-auth-key-with-at-least-32-bytes-long")
    monkeypatch.setattr(patient_api.stripe, "api_key", "sk_test_medice")
    created = client.post("/register", json=registration()).json()
    captured = {}

    def create_checkout(**kwargs):
        captured.update(kwargs)
        return SimpleNamespace(id="cs_test_trial", url="https://checkout.example.test/session")

    monkeypatch.setattr(patient_api.stripe.checkout.Session, "create", create_checkout)
    response = client.post(
        f"/patients/{created['patient_id']}/billing/checkout",
        headers={"Authorization": f"Bearer {created['access_token']}"},
        json={"plan": "bp"},
    )

    assert response.status_code == 200
    assert response.json()["monthly_amount_eur"] == 15
    assert captured["subscription_data"]["trial_end"] == int(
        datetime.fromisoformat(created["patients"][0]["billing"]["current_period_end"])
        .replace(tzinfo=timezone.utc).timestamp()
    )
    assert captured["subscription_data"]["metadata"]["plan"] == "bp"
    plan = client.get(
        f"/patients/{created['patient_id']}/plan",
        headers={"Authorization": f"Bearer {created['access_token']}"},
    ).json()
    assert plan["billing"]["status"] == "trial"


def test_stripe_checkout_is_verified_and_existing_card_cannot_create_duplicate_subscription(api, monkeypatch):
    client, _ = api
    monkeypatch.setenv("MEDICE_AUTH_SECRET", "test-auth-key-with-at-least-32-bytes-long")
    monkeypatch.setattr(patient_api.stripe, "api_key", "sk_test_medice")
    created = client.post("/register", json=registration()).json()
    headers = {"Authorization": f"Bearer {created['access_token']}"}
    monkeypatch.setattr(patient_api.stripe.checkout.Session, "create", lambda **kwargs: SimpleNamespace(
        id="cs_test_verify", url="https://checkout.example.test/session"))
    checkout = client.post(
        f"/patients/{created['patient_id']}/billing/checkout",
        headers=headers,
        json={"plan": "bp"},
    )
    assert checkout.status_code == 200

    period_end = int((datetime.utcnow() + timedelta(days=7)).timestamp())
    monkeypatch.setattr(patient_api.stripe.checkout.Session, "retrieve", lambda session_id: {
        "id": session_id,
        "mode": "subscription",
        "status": "complete",
        "client_reference_id": str(created["patient_id"]),
        "metadata": {
            "guardian_id": str(created["guardian_id"]),
            "patient_id": str(created["patient_id"]),
            "plan": "bp",
        },
        "subscription": "sub_test_verify",
    })
    monkeypatch.setattr(patient_api.stripe.Subscription, "retrieve", lambda subscription_id: {
        "id": subscription_id,
        "status": "trialing",
        "current_period_end": period_end,
        "metadata": {
            "guardian_id": str(created["guardian_id"]),
            "patient_id": str(created["patient_id"]),
            "plan": "bp",
        },
    })

    verified = client.post(
        f"/patients/{created['patient_id']}/billing/verify-checkout",
        headers=headers,
        json={"session_id": "cs_test_verify"},
    )
    assert verified.status_code == 200
    assert verified.json()["status"] == "trial"
    assert verified.json()["payment_method_on_file"] is True
    assert verified.json()["monthly_amount_eur"] == 15

    duplicate = client.post(
        f"/patients/{created['patient_id']}/billing/checkout",
        headers=headers,
        json={"plan": "basic"},
    )
    assert duplicate.status_code == 409


def test_patient_list_refreshes_completed_stripe_checkout_for_mobile_return(api, monkeypatch):
    client, _ = api
    monkeypatch.setenv("MEDICE_AUTH_SECRET", "test-auth-key-with-at-least-32-bytes-long")
    monkeypatch.setattr(patient_api.stripe, "api_key", "sk_test_medice")
    created = client.post("/register", json=registration()).json()
    headers = {"Authorization": f"Bearer {created['access_token']}"}
    monkeypatch.setattr(patient_api.stripe.checkout.Session, "create", lambda **kwargs: SimpleNamespace(
        id="cs_test_mobile", url="https://checkout.example.test/session"))
    client.post(
        f"/patients/{created['patient_id']}/billing/checkout",
        headers=headers,
        json={"plan": "basic"},
    )
    period_end = int((datetime.utcnow() + timedelta(days=7)).timestamp())
    monkeypatch.setattr(patient_api.stripe.checkout.Session, "retrieve", lambda session_id: {
        "id": session_id,
        "mode": "subscription",
        "status": "complete",
        "client_reference_id": str(created["patient_id"]),
        "metadata": {"guardian_id": str(created["guardian_id"]), "patient_id": str(created["patient_id"]), "plan": "basic"},
        "subscription": "sub_test_mobile",
    })
    monkeypatch.setattr(patient_api.stripe.Subscription, "retrieve", lambda subscription_id: {
        "id": subscription_id,
        "status": "trialing",
        "current_period_end": period_end,
        "metadata": {"guardian_id": str(created["guardian_id"]), "patient_id": str(created["patient_id"]), "plan": "basic"},
    })

    patients = client.get("/guardians/me/patients", headers=headers)

    assert patients.status_code == 200
    assert patients.json()[0]["billing"]["status"] == "trial"
    assert patients.json()[0]["billing"]["payment_method_on_file"] is True


def test_adult_profiles_remain_owner_scoped(api, monkeypatch):
    client, _ = api
    monkeypatch.setenv("MEDICE_AUTH_SECRET", "test-auth-key-with-at-least-32-bytes-long")
    first = client.post("/register", json=registration("first@example.test")).json()
    second = client.post("/register", json=registration("second@example.test")).json()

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
