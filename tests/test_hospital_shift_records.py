from __future__ import annotations

import asyncio
import json
from datetime import datetime, timedelta

from cryptography.fernet import Fernet

from hospital_auth import create_hospital_access_token
import patient_api
from models import (
    Guardian,
    Hospital,
    HospitalAccess,
    HospitalAlert,
    HospitalAlertDelivery,
    HospitalBed,
    HospitalBedAssignment,
    HospitalClinicalRecord,
    HospitalConsent,
    HospitalShiftEvent,
    HospitalStaff,
    HospitalShift,
    HospitalShiftAssignment,
    Patient,
    TempReading,
)


def hospital_fixture(sessions, monkeypatch, *, scopes=None, role="nurse"):
    monkeypatch.setenv("MEDICE_HOSPITAL_AUTH_SECRET", "test-hospital-auth-key-with-32-bytes-minimum")
    monkeypatch.setenv("MEDICE_CLINICAL_RECORD_KEY", Fernet.generate_key().decode("ascii"))
    now = datetime.utcnow()
    with sessions() as db:
        guardian = Guardian(name="Test Guardian", email="guardian@example.test", password_hash="unused")
        hospital = Hospital(name="Synthetic Hospital", country="GR", is_active=True)
        db.add_all([guardian, hospital])
        db.flush()
        patient = Patient(name="Synthetic Patient", guardian_id=guardian.id)
        db.add(patient)
        db.flush()
        staff = HospitalStaff(
            hospital_id=hospital.id, name="Test Staff", email="staff@example.test",
            password_hash="unused", role=role, is_active=True,
            password_reset_required=False,
        )
        db.add(staff)
        consent = HospitalConsent(
            consent_id="synthetic-consent-id-00000001", patient_id=patient.id,
            guardian_id=guardian.id, hospital_id=hospital.id, consenting_role="guardian",
            signer_name="Test Guardian", consent_version="test-v1",
            scopes_json=json.dumps(scopes or ["vitals", "clinical_records"]),
            consent_payload_json="{}", signed_at=now,
            expires_at=now + timedelta(days=30), consent_hash="a" * 64,
            anchor_status="confirmed",
        )
        db.add(consent)
        db.add(HospitalAccess(patient_id=patient.id, hospital_id=hospital.id, is_active=True))
        reading = TempReading(
            patient_id=patient.id, device_id="synthetic-device", temperature=38.4,
            timestamp=now,
        )
        db.add(reading)
        db.commit()
        staff_id, patient_id, reading_id = staff.id, patient.id, reading.id
        hospital_id = hospital.id
    token = create_hospital_access_token(staff_id)
    return {"Authorization": f"Bearer {token}"}, staff_id, patient_id, reading_id, hospital_id


def test_shift_assignment_and_append_only_event_are_scoped_and_encrypted(api, monkeypatch):
    client, sessions = api
    headers, staff_id, patient_id, reading_id, _hospital_id = hospital_fixture(sessions, monkeypatch)

    started = client.post("/hospital/shifts", headers=headers)
    assert started.status_code == 200
    shift_id = started.json()["id"]
    assigned = client.post(f"/hospital/shifts/{shift_id}/patients/{patient_id}", headers=headers)
    assert assigned.status_code == 200

    recorded = client.post(f"/hospital/shifts/{shift_id}/events", headers=headers, json={
        "patient_id": patient_id,
        "event_type": "measurement_reviewed",
        "related_reading_id": reading_id,
        "details": "Reviewed in synthetic test",
    })
    assert recorded.status_code == 200
    event_id = recorded.json()["id"]
    with sessions() as db:
        event = db.get(HospitalShiftEvent, event_id)
        assert event.staff_id == staff_id
        assert event.details_ciphertext is not None
        assert "Reviewed in synthetic test" not in event.details_ciphertext

    history = client.get(
        f"/hospital/shifts/{shift_id}/patients/{patient_id}/events", headers=headers,
    )
    assert history.status_code == 200
    assert history.json()[0]["staff_name"] == "Test Staff"
    assert history.json()[0]["details"] == "Reviewed in synthetic test"


def test_clinical_record_requires_consent_shift_role_and_encryption(api, monkeypatch):
    client, sessions = api
    headers, _staff_id, patient_id, _reading_id, _hospital_id = hospital_fixture(sessions, monkeypatch)
    blocked = client.post("/hospital/clinical-records", headers=headers, json={
        "patient_id": patient_id, "record_type": "nursing_note", "content": {"text": "synthetic note"},
    })
    assert blocked.status_code == 409

    shift_id = client.post("/hospital/shifts", headers=headers).json()["id"]
    assert client.post(f"/hospital/shifts/{shift_id}/patients/{patient_id}", headers=headers).status_code == 200
    created = client.post("/hospital/clinical-records", headers=headers, json={
        "patient_id": patient_id, "record_type": "nursing_note", "content": {"text": "synthetic nursing note"},
    })
    assert created.status_code == 200
    record_id = created.json()["id"]
    with sessions() as db:
        record = db.get(HospitalClinicalRecord, record_id)
        assert "synthetic nursing note" not in record.content_ciphertext

    listed = client.get(f"/hospital/patients/{patient_id}/clinical-records", headers=headers)
    assert listed.status_code == 200
    assert listed.json()[0]["content"] == {"text": "synthetic nursing note"}

    forbidden = client.post("/hospital/clinical-records", headers=headers, json={
        "patient_id": patient_id, "record_type": "diagnosis", "content": {"diagnosis": "synthetic diagnosis"},
    })
    assert forbidden.status_code == 403


def test_clinical_records_need_explicit_scope_even_when_care_summary_is_granted(api, monkeypatch):
    client, sessions = api
    headers, _staff_id, patient_id, _reading_id, _hospital_id = hospital_fixture(
        sessions, monkeypatch, scopes=["care_summary"],
    )
    response = client.get(f"/hospital/patients/{patient_id}/clinical-records", headers=headers)
    assert response.status_code == 403


def test_hospital_summary_stays_blocked_for_pending_or_expired_consent(api, monkeypatch):
    client, sessions = api
    headers, _staff_id, patient_id, _reading_id, _hospital_id = hospital_fixture(sessions, monkeypatch)
    with sessions() as db:
        consent = db.query(HospitalConsent).filter(HospitalConsent.patient_id == patient_id).one()
        consent.anchor_status = "pending"
        db.commit()
    pending = client.get(f"/hospital/patients/{patient_id}/summary", headers=headers)
    assert pending.status_code == 403

    with sessions() as db:
        consent = db.query(HospitalConsent).filter(HospitalConsent.patient_id == patient_id).one()
        consent.anchor_status = "confirmed"
        consent.expires_at = datetime.utcnow() - timedelta(seconds=1)
        db.commit()
    expired = client.get(f"/hospital/patients/{patient_id}/summary", headers=headers)
    assert expired.status_code == 403


def test_missing_clinical_encryption_key_fails_before_writing(api, monkeypatch):
    client, sessions = api
    headers, _staff_id, patient_id, _reading_id, _hospital_id = hospital_fixture(sessions, monkeypatch)
    monkeypatch.delenv("MEDICE_CLINICAL_RECORD_KEY", raising=False)
    shift_id = client.post("/hospital/shifts", headers=headers).json()["id"]
    assert client.post(f"/hospital/shifts/{shift_id}/patients/{patient_id}", headers=headers).status_code == 200
    response = client.post("/hospital/clinical-records", headers=headers, json={
        "patient_id": patient_id, "record_type": "nursing_note", "content": {"text": "must not persist"},
    })
    assert response.status_code == 503
    with sessions() as db:
        assert db.query(HospitalClinicalRecord).count() == 0


def test_doctor_can_author_diagnosis_but_nurse_cannot(api, monkeypatch):
    client, sessions = api
    headers, _staff_id, patient_id, _reading_id, hospital_id = hospital_fixture(sessions, monkeypatch)
    with sessions() as db:
        doctor = HospitalStaff(
            hospital_id=hospital_id, name="Test Doctor", email="doctor@example.test",
            password_hash="unused", role="doctor", is_active=True,
            password_reset_required=False,
        )
        db.add(doctor)
        db.commit()
        doctor_id = doctor.id
    denied = client.post("/hospital/clinical-records", headers=headers, json={
        "patient_id": patient_id, "record_type": "diagnosis", "content": {"diagnosis": "synthetic"},
    })
    assert denied.status_code == 403

    doctor_headers = {"Authorization": f"Bearer {create_hospital_access_token(doctor_id)}"}
    shift_id = client.post("/hospital/shifts", headers=doctor_headers).json()["id"]
    assert client.post(f"/hospital/shifts/{shift_id}/patients/{patient_id}", headers=doctor_headers).status_code == 200
    created = client.post("/hospital/clinical-records", headers=doctor_headers, json={
        "patient_id": patient_id, "record_type": "diagnosis", "content": {"diagnosis": "synthetic"},
    })
    assert created.status_code == 200


def test_alert_actions_are_attributed_to_shift_and_show_push_provider_state(api, monkeypatch):
    client, sessions = api
    headers, staff_id, patient_id, reading_id, hospital_id = hospital_fixture(sessions, monkeypatch)
    shift_id = client.post("/hospital/shifts", headers=headers).json()["id"]
    assert client.post(f"/hospital/shifts/{shift_id}/patients/{patient_id}", headers=headers).status_code == 200
    with sessions() as db:
        consent = db.query(HospitalConsent).filter(HospitalConsent.patient_id == patient_id).one()
        alert = HospitalAlert(
            hospital_id=hospital_id, patient_id=patient_id, consent_id=consent.consent_id,
            reading_id=reading_id, alert_type="temperature_observation", value_celsius=38.4,
            status="open", active_key="synthetic-alert-active-key",
        )
        db.add(alert)
        db.flush()
        db.add(HospitalAlertDelivery(
            alert_id=alert.id, hospital_id=hospital_id, staff_id=staff_id,
            token_sha256="b" * 64, status="provider_accepted",
            attempted_at=datetime.utcnow(), provider_accepted_at=datetime.utcnow(),
        ))
        alert_id = alert.id
        db.commit()

    response = client.get("/hospital/alerts", headers=headers)
    assert response.status_code == 200
    assert response.json()[0]["notification_status"] == "provider_accepted"
    assert response.json()[0]["notification_provider_accepted_at"]

    acknowledged = client.post(f"/hospital/alerts/{alert_id}/acknowledge", headers=headers)
    assert acknowledged.status_code == 200
    events = client.get(f"/hospital/shifts/{shift_id}/patients/{patient_id}/events", headers=headers)
    assert events.status_code == 200
    assert events.json()[0]["event_type"] == "alert_acknowledged"
    assert events.json()[0]["staff_name"] == "Test Staff"


def test_push_callback_records_provider_acceptance_without_storing_token(api, monkeypatch):
    _client, sessions = api
    _headers, staff_id, patient_id, reading_id, hospital_id = hospital_fixture(sessions, monkeypatch)
    with sessions() as db:
        consent = db.query(HospitalConsent).filter(HospitalConsent.patient_id == patient_id).one()
        alert = HospitalAlert(
            hospital_id=hospital_id, patient_id=patient_id, consent_id=consent.consent_id,
            reading_id=reading_id, alert_type="temperature_observation", value_celsius=38.4,
            status="open", active_key="callback-test-alert",
        )
        db.add(alert)
        db.flush()
        db.add(HospitalAlertDelivery(
            alert_id=alert.id, hospital_id=hospital_id, staff_id=staff_id,
            token_sha256="c" * 64, status="queued",
        ))
        db.get(HospitalStaff, staff_id).fcm_token = "private-device-token"
        alert_id = alert.id
        db.commit()

    def test_db():
        db = sessions()
        try:
            yield db
        finally:
            db.close()

    async def accepted(_token):
        return {"status": "provider_accepted", "error_code": None, "provider_message_id": "projects/test/messages/1"}

    monkeypatch.setattr(patient_api, "get_db", test_db)
    monkeypatch.setattr(patient_api, "send_hospital_observation_alert", accepted)
    asyncio.run(patient_api._send_and_record_hospital_observation(alert_id, staff_id))

    with sessions() as db:
        delivery = db.query(HospitalAlertDelivery).one()
        assert delivery.status == "provider_accepted"
        assert delivery.attempted_at is not None
        assert delivery.provider_accepted_at is not None
        assert delivery.token_sha256 == "c" * 64
        assert "private-device-token" not in delivery.token_sha256


def test_observation_push_targets_current_shift_and_same_ward_supervisor(api, monkeypatch):
    _client, sessions = api
    _headers, staff_id, patient_id, reading_id, hospital_id = hospital_fixture(sessions, monkeypatch)
    with sessions() as db:
        nurse = db.get(HospitalStaff, staff_id)
        nurse.ward = "Παθολογική"
        nurse.fcm_token = "current-nurse-token"
        supervisor = HospitalStaff(
            hospital_id=hospital_id, name="Ward Supervisor", email="supervisor@example.test",
            password_hash="unused", role="nurse", ward="Παθολογική",
            is_department_supervisor=True, is_active=True, password_reset_required=False,
        )
        other_ward = HospitalStaff(
            hospital_id=hospital_id, name="Other Ward", email="other@example.test",
            password_hash="unused", role="nurse", ward="Καρδιολογική",
            fcm_token="other-ward-token", is_active=True, password_reset_required=False,
        )
        db.add_all([supervisor, other_ward])
        db.flush()
        shift = HospitalShift(
            hospital_id=hospital_id, responsible_staff_id=nurse.id,
            created_by=nurse.id, ward="Παθολογική", status="active",
        )
        db.add(shift)
        db.flush()
        db.add(HospitalShiftAssignment(
            hospital_id=hospital_id, shift_id=shift.id, patient_id=patient_id,
            assigned_by=nurse.id,
        ))
        reading = db.get(TempReading, reading_id)
        jobs = patient_api._stage_hospital_observation(reading, db)
        db.commit()
        alert = db.query(HospitalAlert).filter(HospitalAlert.reading_id == reading_id).one()
        delivery_staff_ids = {
            row[0] for row in db.query(HospitalAlertDelivery.staff_id).filter(
                HospitalAlertDelivery.alert_id == alert.id,
            ).all()
        }
        assert delivery_staff_ids == {nurse.id, supervisor.id}
        assert other_ward.id not in delivery_staff_ids
        assert jobs == [(alert.id, nurse.id)]


def test_push_subscription_is_encrypted_and_can_be_removed(api, monkeypatch):
    import base64
    from cryptography.fernet import Fernet
    from hospital_push import decrypt_subscription
    from models import HospitalPushSubscription

    client, sessions = api
    headers, staff_id, _patient_id, _reading_id, hospital_id = hospital_fixture(sessions, monkeypatch)
    monkeypatch.setenv("MEDICE_PUSH_SUBSCRIPTION_KEY", Fernet.generate_key().decode("ascii"))
    monkeypatch.setenv("MEDICE_WEBPUSH_VAPID_PUBLIC_KEY", "synthetic-public-key")
    subscription = {
        "endpoint": "https://fcm.googleapis.com/fcm/send/synthetic-subscription-id-12345",
        "keys": {
            "p256dh": base64.urlsafe_b64encode(b"\x04" + b"x" * 64).decode().rstrip("="),
            "auth": base64.urlsafe_b64encode(b"a" * 16).decode().rstrip("="),
        },
    }
    assert client.get("/hospital/staff/push/vapid-public-key", headers=headers).json() == {"public_key": "synthetic-public-key"}

    registered = client.post("/hospital/staff/me/push-subscription", headers=headers, json=subscription)

    assert registered.status_code == 200
    with sessions() as db:
        row = db.query(HospitalPushSubscription).filter_by(staff_id=staff_id, hospital_id=hospital_id).one()
        assert subscription["endpoint"] not in row.subscription_ciphertext
        assert decrypt_subscription(row.subscription_ciphertext) == subscription

    removed = client.request("DELETE", "/hospital/staff/me/push-subscription", headers=headers, json=subscription)
    assert removed.status_code == 200
    with sessions() as db:
        row = db.query(HospitalPushSubscription).filter_by(staff_id=staff_id).one()
        assert row.is_active is False
