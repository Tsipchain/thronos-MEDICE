from sqlalchemy import Column, Integer, Float, String, DateTime, Boolean, ForeignKey, UniqueConstraint, Index, text
from sqlalchemy.orm import relationship
from sqlalchemy.ext.declarative import declarative_base
from pydantic import BaseModel
from typing import Optional
from datetime import datetime

Base = declarative_base()

# Supported national health ID types
HEALTH_ID_TYPES = {
    "amka":  {"country": "GR", "label": "ΑΜΚΑ (Ελλάδα)",            "digits": 11},
    "kvnr":  {"country": "DE", "label": "Krankenversicherungsnr. (DE)", "digits": None},
    "svnr":  {"country": "AT", "label": "Sozialversicherungsnr. (AT)", "digits": 10},
    "snils": {"country": "RU", "label": "СНИЛС (Россия)",             "digits": 11},
    "nhs":   {"country": "GB", "label": "NHS Number (UK)",            "digits": 10},
    "nir":   {"country": "FR", "label": "NIR / INSEE (France)",       "digits": 15},
    "bsn":   {"country": "NL", "label": "BSN (Nederland)",            "digits": 9},
    "phn":   {"country": "CA", "label": "Provincial Health No. (CA)", "digits": None},
    "ssn":   {"country": "US", "label": "SSN (USA)",                  "digits": 9},
}


class Guardian(Base):
    __tablename__ = "guardians"
    id            = Column(Integer, primary_key=True)
    name          = Column(String)
    email         = Column(String, unique=True)
    password_hash = Column(String, nullable=True)
    fcm_token     = Column(String, nullable=True)
    # Multi-child support: track currently active patient
    active_patient_id = Column(Integer, ForeignKey("patients.id"), nullable=True)
    # Subscription & billing
    subscription_tier    = Column(String, default="free")  # free | basic | premium | family
    subscription_status  = Column(String, default="active")  # active | cancelled | past_due | trial
    stripe_customer_id   = Column(String, nullable=True, unique=True)
    stripe_subscription_id = Column(String, nullable=True, unique=True)
    trial_ends_at        = Column(DateTime, nullable=True)
    subscription_renews_at = Column(DateTime, nullable=True)
    created_at           = Column(DateTime, default=datetime.utcnow)
    # Guardian.active_patient_id is a second FK to patients; keep this
    # collection explicitly bound to Patient.guardian_id.
    patients      = relationship("Patient", back_populates="guardian", foreign_keys="Patient.guardian_id")


class Patient(Base):
    __tablename__ = "patients"
    id              = Column(Integer, primary_key=True)
    name            = Column(String)
    birth_date      = Column(DateTime, nullable=True)
    guardian_id     = Column(Integer, ForeignKey("guardians.id"))
    subscription    = Column(String, default="basic")   # "basic" | "bp"
    free_until      = Column(DateTime, nullable=True)
    # National health ID — used for hospital integration
    national_health_id      = Column(String, nullable=True)
    national_health_id_type = Column(String, nullable=True)  # amka | kvnr | svnr | snils | nhs | nir | bsn | phn | ssn
    country                 = Column(String, nullable=True, default="GR")
    # Fever velocity tracking (for rapid fever detection)
    last_fever_check_time = Column(DateTime, nullable=True)
    last_fever_rate       = Column(Float, nullable=True)  # °C per minute
    guardian        = relationship("Guardian", back_populates="patients", foreign_keys=[guardian_id])
    readings        = relationship("TempReading", back_populates="patient")
    fever_events    = relationship("FeverEvent", back_populates="patient")
    devices         = relationship("Device", back_populates="patient")

    @property
    def bp_subscription(self) -> bool:
        if self.free_until and datetime.utcnow() < self.free_until:
            return True
        return self.subscription == "bp"


class TempReading(Base):
    __tablename__ = "temp_readings"
    id          = Column(Integer, primary_key=True)
    patient_id  = Column(Integer, ForeignKey("patients.id"))
    device_id   = Column(String)
    temperature = Column(Float)
    spo2        = Column(Float,   nullable=True)
    bpm         = Column(Integer, nullable=True)
    systolic    = Column(Integer, nullable=True)
    diastolic   = Column(Integer, nullable=True)
    spo2_valid  = Column(Boolean, default=False)
    bpm_valid   = Column(Boolean, default=False)
    bp_valid    = Column(Boolean, default=False)
    # Fever velocity (calculated, not stored during input)
    fever_rate  = Column(Float, nullable=True)  # °C per minute
    timestamp   = Column(DateTime, default=datetime.utcnow)
    patient     = relationship("Patient", back_populates="readings")


class FeverEvent(Base):
    __tablename__ = "fever_events"
    id                = Column(Integer, primary_key=True)
    patient_id        = Column(Integer, ForeignKey("patients.id"))
    start_time        = Column(DateTime)
    end_time          = Column(DateTime, nullable=True)
    peak_temp         = Column(Float)
    min_spo2          = Column(Float, nullable=True)
    avg_bpm           = Column(Float, nullable=True)
    antipyretic_given = Column(Boolean, default=False)
    rapid_rise        = Column(Boolean, default=False)  # Fever rose >0.8°C in 30 min
    blockchain_tx     = Column(String, nullable=True)
    patient           = relationship("Patient", back_populates="fever_events")


class Device(Base):
    __tablename__ = "devices"
    id                = Column(Integer, primary_key=True)
    patient_id        = Column(Integer, ForeignKey("patients.id"))
    device_id         = Column(String, unique=True)
    device_type       = Column(String, nullable=True)
    firmware_version  = Column(String, nullable=True)
    connection_mode   = Column(String, nullable=True)
    last_seen_at      = Column(DateTime, nullable=True)
    battery_level     = Column(Integer, nullable=True)
    manufacturer      = Column(String, nullable=True)
    model             = Column(String, nullable=True)
    ble_profile       = Column(String, nullable=True)
    service_uuids_json = Column(String, nullable=True)
    last_raw_payload  = Column(String, nullable=True)
    temperature_unit  = Column(String, nullable=True)
    created_at        = Column(DateTime, default=datetime.utcnow)
    patient           = relationship("Patient", back_populates="devices")


class PatientBilling(Base):
    """Per-patient subscription state. Minors are free; adult access is paid."""
    __tablename__ = "patient_billing"
    id                      = Column(Integer, primary_key=True)
    patient_id              = Column(Integer, ForeignKey("patients.id"), unique=True, nullable=False)
    plan                    = Column(String, nullable=False, default="basic")  # basic | bp
    status                  = Column(String, nullable=False, default="payment_required")
    monthly_amount_cents    = Column(Integer, nullable=False, default=1000)
    stripe_checkout_id      = Column(String, nullable=True, unique=True)
    stripe_subscription_id  = Column(String, nullable=True, unique=True)
    current_period_end      = Column(DateTime, nullable=True)
    created_at              = Column(DateTime, default=datetime.utcnow)
    updated_at              = Column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow)


class PatientHealthIdentifier(Base):
    """Lookup-only pseudonymous identifier; raw AMKA/health IDs are never persisted here."""
    __tablename__ = "patient_health_identifiers"
    id               = Column(Integer, primary_key=True)
    patient_id       = Column(Integer, ForeignKey("patients.id"), nullable=False, index=True)
    identifier_type  = Column(String, nullable=False)
    identifier_hmac  = Column(String, nullable=False, unique=True, index=True)
    country          = Column(String, nullable=False, default="GR")
    created_at       = Column(DateTime, default=datetime.utcnow)


class PatientPreferences(Base):
    __tablename__ = "patient_preferences"
    id                       = Column(Integer, primary_key=True)
    patient_id               = Column(Integer, ForeignKey("patients.id"), unique=True, nullable=False)
    language                 = Column(String, nullable=False, default="el")
    preferred_environment    = Column(String, nullable=False, default="no_preference")
    mobility_assistance      = Column(Boolean, nullable=False, default=False)
    interpreter_required    = Column(Boolean, nullable=False, default=False)
    interpreter_language     = Column(String, nullable=True)
    updated_at               = Column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow)


class HospitalConsent(Base):
    """Auditable, revocable patient/guardian consent; only a salted digest is anchored."""
    __tablename__ = "hospital_consents"
    consent_id          = Column(String, primary_key=True)
    patient_id          = Column(Integer, ForeignKey("patients.id"), nullable=False, index=True)
    guardian_id         = Column(Integer, ForeignKey("guardians.id"), nullable=False)
    hospital_id         = Column(Integer, ForeignKey("hospitals.id"), nullable=False)
    consenting_role     = Column(String, nullable=False)  # guardian | patient
    signer_name         = Column(String, nullable=False)
    consent_version     = Column(String, nullable=False)
    scopes_json         = Column(String, nullable=False)
    consent_payload_json = Column(String, nullable=False)
    signed_at           = Column(DateTime, nullable=False, default=datetime.utcnow)
    expires_at          = Column(DateTime, nullable=False)
    revoked_at          = Column(DateTime, nullable=True)
    consent_hash        = Column(String, nullable=False)
    anchor_tx_id        = Column(String, nullable=True)
    anchor_status       = Column(String, nullable=False, default="pending")
    created_at          = Column(DateTime, default=datetime.utcnow)


class Hospital(Base):
    """Hospital node for Thronos MEDICE network."""
    __tablename__ = "hospitals"
    id                    = Column(Integer, primary_key=True)
    name                  = Column(String)
    country               = Column(String)  # e.g. "GR", "DE", "AT"
    contact_email         = Column(String, unique=True)
    contact_phone         = Column(String, nullable=True)
    api_key               = Column(String, unique=True)
    # Optional: hospital can receive real-time alerts
    alert_webhook_url     = Column(String, nullable=True)
    alert_webhook_secret  = Column(String, nullable=True)
    # Alert triggers: what conditions should trigger webhooks
    alert_spo2_threshold  = Column(Integer, default=90)   # SpO2 < this %
    alert_hr_min          = Column(Integer, default=60)   # HR < this bpm
    alert_hr_max          = Column(Integer, default=130)  # HR > this bpm
    is_active             = Column(Boolean, default=True)
    created_at            = Column(DateTime, default=datetime.utcnow)


class ThronosPlatformAdmin(Base):
    """Individually authenticated ThronosLabs control-plane administrator."""
    __tablename__ = "thronos_platform_admins"
    id              = Column(Integer, primary_key=True)
    name            = Column(String(150), nullable=False)
    email           = Column(String(254), nullable=False, unique=True, index=True)
    password_hash   = Column(String(300), nullable=False)
    is_active       = Column(Boolean, nullable=False, default=True)
    last_login_at   = Column(DateTime, nullable=True)
    created_at      = Column(DateTime, nullable=False, default=datetime.utcnow)


class ThronosPlatformAdminAudit(Base):
    """Audit of platform-level hospital onboarding and account administration."""
    __tablename__ = "thronos_platform_admin_audit"
    id                 = Column(Integer, primary_key=True)
    platform_admin_id  = Column(Integer, ForeignKey("thronos_platform_admins.id"), nullable=False, index=True)
    hospital_id        = Column(Integer, ForeignKey("hospitals.id"), nullable=True, index=True)
    action             = Column(String(80), nullable=False)
    details_json       = Column(String, nullable=True)
    created_at         = Column(DateTime, nullable=False, default=datetime.utcnow)


class HospitalAccess(Base):
    __tablename__ = "hospital_access"
    id               = Column(Integer, primary_key=True)
    patient_id       = Column(Integer, ForeignKey("patients.id"))
    hospital_id      = Column(Integer, ForeignKey("hospitals.id"))
    granted_at       = Column(DateTime, default=datetime.utcnow)
    # Optional webhook: hospital provides their EMR endpoint for auto-push
    emr_push_url     = Column(String, nullable=True)
    is_active        = Column(Boolean, default=True)
    revoked_at       = Column(DateTime, nullable=True)


class HospitalStaff(Base):
    """Individually authenticated hospital staff provisioned after institution review."""
    __tablename__ = "hospital_staff"
    __table_args__ = (UniqueConstraint("hospital_id", "email", name="uq_hospital_staff_email"),)
    id              = Column(Integer, primary_key=True)
    hospital_id     = Column(Integer, ForeignKey("hospitals.id"), nullable=False, index=True)
    name            = Column(String(150), nullable=False)
    email           = Column(String(254), nullable=False)
    password_hash   = Column(String(300), nullable=False)
    role            = Column(String(20), nullable=False, default="nurse")  # admin | nurse
    ward            = Column(String(100), nullable=True, index=True)
    is_department_supervisor = Column(Boolean, nullable=False, default=False, server_default=text("false"))
    fcm_token       = Column(String(4096), nullable=True)
    is_active       = Column(Boolean, nullable=False, default=True)
    password_reset_required = Column(Boolean, nullable=False, default=True, server_default=text("true"))
    last_login_at   = Column(DateTime, nullable=True)
    created_at      = Column(DateTime, default=datetime.utcnow, nullable=False)


class HospitalAlert(Base):
    """Non-diagnostic observation alert requiring staff review."""
    __tablename__ = "hospital_alerts"
    id              = Column(Integer, primary_key=True)
    hospital_id     = Column(Integer, ForeignKey("hospitals.id"), nullable=False, index=True)
    patient_id      = Column(Integer, ForeignKey("patients.id"), nullable=False, index=True)
    consent_id      = Column(String, ForeignKey("hospital_consents.consent_id"), nullable=False)
    reading_id      = Column(Integer, ForeignKey("temp_readings.id"), nullable=False)
    alert_type      = Column(String(40), nullable=False, default="temperature_observation")
    value_celsius   = Column(Float, nullable=False)
    status          = Column(String(20), nullable=False, default="open")  # open | acknowledged | resolved
    active_key      = Column(String(100), unique=True, nullable=True)
    acknowledged_by = Column(Integer, ForeignKey("hospital_staff.id"), nullable=True)
    acknowledged_at = Column(DateTime, nullable=True)
    resolved_by     = Column(Integer, ForeignKey("hospital_staff.id"), nullable=True)
    resolved_at     = Column(DateTime, nullable=True)
    created_at      = Column(DateTime, default=datetime.utcnow, nullable=False)


class HospitalAlertDelivery(Base):
    """Per-staff notification attempt; provider acceptance is not handset delivery."""
    __tablename__ = "hospital_alert_deliveries"
    __table_args__ = (UniqueConstraint("alert_id", "staff_id", name="uq_hospital_alert_staff_delivery"),)
    id                       = Column(Integer, primary_key=True)
    alert_id                 = Column(Integer, ForeignKey("hospital_alerts.id"), nullable=False, index=True)
    hospital_id              = Column(Integer, ForeignKey("hospitals.id"), nullable=False, index=True)
    staff_id                 = Column(Integer, ForeignKey("hospital_staff.id"), nullable=False, index=True)
    token_sha256             = Column(String(64), nullable=True)
    status                   = Column(String(30), nullable=False)  # not_registered | queued | provider_accepted | not_configured | failed
    provider                 = Column(String(20), nullable=True)  # fcm | webpush
    queued_at                = Column(DateTime, nullable=False, default=datetime.utcnow)
    attempted_at             = Column(DateTime, nullable=True)
    provider_accepted_at     = Column(DateTime, nullable=True)
    error_code               = Column(String(40), nullable=True)


class HospitalPushSubscription(Base):
    """Encrypted browser Push API subscription for one authenticated staff device."""
    __tablename__ = "hospital_push_subscriptions"
    id                       = Column(Integer, primary_key=True)
    hospital_id              = Column(Integer, ForeignKey("hospitals.id"), nullable=False, index=True)
    staff_id                 = Column(Integer, ForeignKey("hospital_staff.id"), nullable=False, index=True)
    endpoint_hash            = Column(String(64), nullable=False, unique=True, index=True)
    subscription_ciphertext  = Column(String, nullable=False)
    is_active                = Column(Boolean, nullable=False, default=True, server_default=text("true"))
    created_at               = Column(DateTime, nullable=False, default=datetime.utcnow)
    updated_at               = Column(DateTime, nullable=False, default=datetime.utcnow)


class HospitalBed(Base):
    """Hospital-local bed inventory; not synchronized with an EMR/ADT system."""
    __tablename__ = "hospital_beds"
    __table_args__ = (UniqueConstraint("hospital_id", "ward", "bed_code", name="uq_hospital_bed_code"),)
    id              = Column(Integer, primary_key=True)
    hospital_id     = Column(Integer, ForeignKey("hospitals.id"), nullable=False, index=True)
    ward            = Column(String(100), nullable=False)
    bed_code        = Column(String(40), nullable=False)
    is_active       = Column(Boolean, nullable=False, default=True)
    created_by      = Column(Integer, ForeignKey("hospital_staff.id"), nullable=False)
    created_at      = Column(DateTime, default=datetime.utcnow, nullable=False)


class HospitalBedAssignment(Base):
    __tablename__ = "hospital_bed_assignments"
    __table_args__ = (
        Index(
            "uq_hospital_assignment_active_bed",
            "hospital_id", "bed_id",
            unique=True,
            sqlite_where=text("released_at IS NULL"),
            postgresql_where=text("released_at IS NULL"),
        ),
        Index(
            "uq_hospital_assignment_active_patient",
            "hospital_id", "patient_id",
            unique=True,
            sqlite_where=text("released_at IS NULL"),
            postgresql_where=text("released_at IS NULL"),
        ),
    )
    id              = Column(Integer, primary_key=True)
    hospital_id     = Column(Integer, ForeignKey("hospitals.id"), nullable=False, index=True)
    patient_id      = Column(Integer, ForeignKey("patients.id"), nullable=False, index=True)
    bed_id          = Column(Integer, ForeignKey("hospital_beds.id"), nullable=False, index=True)
    assigned_by     = Column(Integer, ForeignKey("hospital_staff.id"), nullable=False)
    assigned_at     = Column(DateTime, default=datetime.utcnow, nullable=False)
    released_by     = Column(Integer, ForeignKey("hospital_staff.id"), nullable=True)
    released_at     = Column(DateTime, nullable=True)


class HospitalAccessAudit(Base):
    __tablename__ = "hospital_access_audit"
    id              = Column(Integer, primary_key=True)
    hospital_id     = Column(Integer, ForeignKey("hospitals.id"), nullable=False, index=True)
    staff_id        = Column(Integer, ForeignKey("hospital_staff.id"), nullable=False, index=True)
    patient_id      = Column(Integer, ForeignKey("patients.id"), nullable=True, index=True)
    action          = Column(String(60), nullable=False)
    scopes_json     = Column(String, nullable=True)
    created_at      = Column(DateTime, default=datetime.utcnow, nullable=False)


class HospitalShift(Base):
    """Hospital-local staff shift; records responsibility without making a clinical claim."""
    __tablename__ = "hospital_shifts"
    __table_args__ = (
        Index(
            "uq_hospital_shift_active_staff",
            "hospital_id", "responsible_staff_id",
            unique=True,
            sqlite_where=text("ended_at IS NULL"),
            postgresql_where=text("ended_at IS NULL"),
        ),
    )
    id                    = Column(Integer, primary_key=True)
    hospital_id           = Column(Integer, ForeignKey("hospitals.id"), nullable=False, index=True)
    responsible_staff_id  = Column(Integer, ForeignKey("hospital_staff.id"), nullable=False, index=True)
    created_by             = Column(Integer, ForeignKey("hospital_staff.id"), nullable=False)
    ward                   = Column(String(100), nullable=True, index=True)
    started_at             = Column(DateTime, nullable=False, default=datetime.utcnow)
    ended_at               = Column(DateTime, nullable=True)
    status                 = Column(String(20), nullable=False, default="active")  # active | closed
    created_at             = Column(DateTime, nullable=False, default=datetime.utcnow)


class HospitalShiftPlan(Base):
    """Hospital-local roster plan. It stores staffing, not patient data."""
    __tablename__ = "hospital_shift_plans"
    __table_args__ = (
        UniqueConstraint(
            "hospital_id", "responsible_staff_id", "starts_at",
            name="uq_hospital_shift_plan_staff_start",
        ),
        Index("ix_hospital_shift_plan_hospital_start", "hospital_id", "starts_at"),
    )
    id                    = Column(Integer, primary_key=True)
    hospital_id           = Column(Integer, ForeignKey("hospitals.id"), nullable=False, index=True)
    responsible_staff_id  = Column(Integer, ForeignKey("hospital_staff.id"), nullable=False, index=True)
    ward                  = Column(String(100), nullable=False)
    starts_at             = Column(DateTime, nullable=False)
    ends_at               = Column(DateTime, nullable=False)
    created_by            = Column(Integer, ForeignKey("hospital_staff.id"), nullable=False)
    started_shift_id      = Column(Integer, ForeignKey("hospital_shifts.id"), nullable=True)
    status                = Column(String(20), nullable=False, default="scheduled")  # scheduled | started | completed | cancelled
    created_at            = Column(DateTime, nullable=False, default=datetime.utcnow)


class HospitalShiftAssignment(Base):
    """Patient responsibility assignment during one shift, revocable by release."""
    __tablename__ = "hospital_shift_assignments"
    __table_args__ = (
        Index(
            "uq_hospital_shift_assignment_active_patient",
            "hospital_id", "patient_id",
            unique=True,
            sqlite_where=text("released_at IS NULL"),
            postgresql_where=text("released_at IS NULL"),
        ),
    )
    id              = Column(Integer, primary_key=True)
    hospital_id     = Column(Integer, ForeignKey("hospitals.id"), nullable=False, index=True)
    shift_id        = Column(Integer, ForeignKey("hospital_shifts.id"), nullable=False, index=True)
    patient_id      = Column(Integer, ForeignKey("patients.id"), nullable=False, index=True)
    assigned_by     = Column(Integer, ForeignKey("hospital_staff.id"), nullable=False)
    assigned_at     = Column(DateTime, nullable=False, default=datetime.utcnow)
    released_by     = Column(Integer, ForeignKey("hospital_staff.id"), nullable=True)
    released_at     = Column(DateTime, nullable=True)


class HospitalShiftEvent(Base):
    """Append-only shift event; free-text details are encrypted before persistence."""
    __tablename__ = "hospital_shift_events"
    id                 = Column(Integer, primary_key=True)
    hospital_id        = Column(Integer, ForeignKey("hospitals.id"), nullable=False, index=True)
    shift_id           = Column(Integer, ForeignKey("hospital_shifts.id"), nullable=False, index=True)
    staff_id           = Column(Integer, ForeignKey("hospital_staff.id"), nullable=False, index=True)
    patient_id         = Column(Integer, ForeignKey("patients.id"), nullable=False, index=True)
    event_type         = Column(String(40), nullable=False)
    related_reading_id = Column(Integer, ForeignKey("temp_readings.id"), nullable=True)
    occurred_at        = Column(DateTime, nullable=False)
    recorded_at        = Column(DateTime, nullable=False, default=datetime.utcnow)
    details_ciphertext = Column(String, nullable=True)


class HospitalClinicalRecord(Base):
    """Append-only hospital record entry; the clinical payload is encrypted at rest."""
    __tablename__ = "hospital_clinical_records"
    id                 = Column(Integer, primary_key=True)
    hospital_id        = Column(Integer, ForeignKey("hospitals.id"), nullable=False, index=True)
    patient_id         = Column(Integer, ForeignKey("patients.id"), nullable=False, index=True)
    created_by         = Column(Integer, ForeignKey("hospital_staff.id"), nullable=False, index=True)
    shift_id           = Column(Integer, ForeignKey("hospital_shifts.id"), nullable=True)
    record_type        = Column(String(40), nullable=False)
    occurred_at        = Column(DateTime, nullable=False)
    recorded_at        = Column(DateTime, nullable=False, default=datetime.utcnow)
    content_ciphertext = Column(String, nullable=False)


class Reseller(Base):
    """Pharmacy, medical supply store, or any B2B reseller of the device."""
    __tablename__ = "resellers"
    id                  = Column(Integer, primary_key=True)
    name                = Column(String)                    # "Φαρμακείο Παπαδόπουλος"
    contact_email       = Column(String, unique=True)
    contact_phone       = Column(String, nullable=True)
    address             = Column(String, nullable=True)
    country             = Column(String, default="GR")
    reseller_type       = Column(String, default="pharmacy") # pharmacy | medical_supply | online | distributor
    api_key             = Column(String, unique=True)        # secret key for reseller API calls
    commission_pct      = Column(Float, default=15.0)        # % of subscription revenue credited
    is_active           = Column(Boolean, default=True)
    created_at          = Column(DateTime, default=datetime.utcnow)
    devices             = relationship("DeviceActivationCode", back_populates="reseller")


class DeviceActivationCode(Base):
    """One-time activation code bundled inside each physical device box."""
    __tablename__ = "device_activation_codes"
    id              = Column(Integer, primary_key=True)
    code            = Column(String, unique=True)           # e.g. "THR-XXXX-YYYY-ZZZZ"
    reseller_id     = Column(Integer, ForeignKey("resellers.id"))
    guardian_id     = Column(Integer, ForeignKey("guardians.id"), nullable=True)
    batch_id        = Column(String, nullable=True)         # groups codes from same manufacturing run
    is_used         = Column(Boolean, default=False)
    used_at         = Column(DateTime, nullable=True)
    free_months     = Column(Integer, default=5)            # trial duration granted on activation
    device_tier     = Column(String, default="basic")       # default subscription tier after trial
    created_at      = Column(DateTime, default=datetime.utcnow)
    reseller        = relationship("Reseller", back_populates="devices")


# ──── Pydantic schemas ──────────────────────────────────────────────────────

class TempReadingIn(BaseModel):
    patient_id:  str
    device_id:   str
    temperature: float
    spo2:        Optional[float]    = None
    bpm:         Optional[int]      = None
    systolic:    Optional[int]      = None
    diastolic:   Optional[int]      = None
    spo2_valid:  Optional[bool]     = False
    bpm_valid:   Optional[bool]     = False
    bp_valid:    Optional[bool]     = False
    timestamp:   Optional[datetime] = None


class TempReadingOut(BaseModel):
    id:          int
    temperature: float
    spo2:        Optional[float]
    bpm:         Optional[int]
    systolic:    Optional[int]
    diastolic:   Optional[int]
    spo2_valid:  bool
    bpm_valid:   bool
    bp_valid:    bool
    fever_rate:  Optional[float]  # °C per minute
    timestamp:   datetime
    class Config: from_attributes = True


class SimulateIn(BaseModel):
    temperature: float
    spo2:        Optional[float] = None
    bpm:         Optional[int]   = None
    systolic:    Optional[int]   = None
    diastolic:   Optional[int]   = None


class PatientCreate(BaseModel):
    name:                    str
    birth_date:              Optional[datetime] = None
    guardian_id:             int
    subscription:            Optional[str]      = "basic"
    free_until:              Optional[datetime] = None
    national_health_id:      Optional[str]      = None
    national_health_id_type: Optional[str]      = None
    country:                 Optional[str]      = "GR"


class GuardianCreate(BaseModel):
    name:     str
    email:    str
    password: str


class GuardianLogin(BaseModel):
    email:    str
    password: str


class FeverEventOut(BaseModel):
    id:                int
    start_time:        datetime
    end_time:          Optional[datetime]
    peak_temp:         float
    min_spo2:          Optional[float]
    avg_bpm:           Optional[float]
    antipyretic_given: bool
    rapid_rise:        bool
    blockchain_tx:     Optional[str]
    class Config: from_attributes = True


class StripeCheckoutRequest(BaseModel):
    tier: str  # basic | premium | family
    success_url: str
    cancel_url: str


class StripeWebhookRequest(BaseModel):
    type: str
    data: dict


class ResellerCreate(BaseModel):
    name:           str
    contact_email:  str
    contact_phone:  Optional[str]  = None
    address:        Optional[str]  = None
    country:        Optional[str]  = "GR"
    reseller_type:  Optional[str]  = "pharmacy"  # pharmacy | medical_supply | online | distributor
    commission_pct: Optional[float] = 15.0


class ActivateDeviceRequest(BaseModel):
    code:        str   # "THR-XXXX-YYYY-ZZZZ"
    guardian_id: int
    patient_id:  int


class GenerateCodesRequest(BaseModel):
    reseller_id: int
    quantity:    int
    free_months: Optional[int] = 5
    device_tier: Optional[str] = "basic"
    batch_id:    Optional[str] = None
