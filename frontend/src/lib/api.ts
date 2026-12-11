function apiBase(): string { return '/api/medice'; }

async function req<T>(path: string, init?: RequestInit): Promise<T> {
  const headers = new Headers(init?.headers || {});
  headers.set('Accept', 'application/json');
  if (init?.body && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json');
  if (typeof window !== 'undefined') localStorage.removeItem('medice_access_token');

  const response = await fetch(`${apiBase()}/${path.replace(/^\/+/, '')}`, {
    ...init,
    headers,
    credentials: 'same-origin',
    cache: 'no-store',
  });
  if (!response.ok) {
    let message = `HTTP ${response.status}`;
    let apiError: any = null;
    try {
      apiError = await response.json();
      message = typeof apiError.detail === 'string'
        ? apiError.detail
        : apiError.detail?.message || apiError.message || message;
    } catch { /* use the HTTP status */ }
    if (response.status === 404 && ['/register', '/login'].includes(path.replace(/^\/+/, ''))) {
      message = 'Η υπηρεσία εγγραφής και σύνδεσης δεν είναι ακόμη ενεργή. Δοκίμασε αργότερα ή επικοινώνησε με την υποστήριξη.';
    }
    if (response.status === 503 && ['/register', '/login'].includes(path.replace(/^\/+/, ''))) {
      message = 'Η υπηρεσία σύνδεσης δεν έχει ρυθμιστεί ακόμη. Δεν δημιουργήθηκε λογαριασμός· δοκίμασε ξανά αργότερα.';
    }
    const error = new Error(message) as Error & { status?: number; code?: string };
    error.status = response.status;
    error.code = apiError?.detail?.code;
    throw error;
  }
  return response.json();
}

export const clearSession = () => {
  if (typeof window === 'undefined') return;
  for (const key of ['medice_access_token', 'medice_session_active', 'medice_guardian', 'medice_patient']) localStorage.removeItem(key);
  void fetch('/api/medice/session/logout?scope=patient', { method: 'POST', credentials: 'same-origin' }).catch(() => {});
};

export const setPatientSessionHint = () => {
  if (typeof window !== 'undefined') localStorage.setItem('medice_session_active', '1');
};

export const getVitals = (id: number) => req<any>(`/patients/${id}/vitals`);
export const getFeverHistory = (id: number) => req<any[]>(`/patients/${id}/fever-history`);
export const getPatientPlan = (id: number) => req<any>(`/patients/${id}/plan`);
export const savePatientHealthId = (id: number, healthId: string, healthIdType: string = 'amka') =>
  req<any>(`/patients/${id}/health-id`, {
    method: 'POST', body: JSON.stringify({ health_id_type: healthIdType, health_id: healthId }),
  });
export const getPatientDevices = (id: number) => req<any[]>(`/patients/${id}/devices`);
export const checkActivationCode = (code: string) => req<any>(`/reseller/code/${encodeURIComponent(code)}`);
export const activateDeviceCode = (code: string, guardianId: number, patientId: number) => req<any>('/reseller/activate', {
  method: 'POST', body: JSON.stringify({ code, guardian_id: guardianId, patient_id: patientId }),
});

export type PatientInput = {
  name: string;
  birth_date: string;
  subscription: 'basic' | 'bp';
  national_health_id?: string;
  national_health_id_type?: string;
  country?: string;
};

export type AuthResponse = {
  guardian_id: number;
  name: string;
  email: string;
  patients: any[];
  patient_id: number;
  token_type: 'bearer';
  expires_in: number;
};

export const registerGuardianAndPatient = (payload: {
  guardian: { name: string; email: string; password: string };
  patient: PatientInput;
}) => req<AuthResponse>('/register', {
  method: 'POST',
  body: JSON.stringify(payload),
});

export const login = (email: string, password: string) =>
  req<AuthResponse>('/login', {
    method: 'POST',
    body: JSON.stringify({ email, password }),
  });

export const getMyPatients = () => req<any[]>('/guardians/me/patients');

export const createPatient = (data: PatientInput) =>
  req<any>('/patients', { method: 'POST', body: JSON.stringify(data) });

export const setActivePatient = (guardianId: number, patientId: number) =>
  req<any>(`/guardians/${guardianId}/active-patient`, {
    method: 'PUT', body: JSON.stringify({ patient_id: patientId }),
  });

export const createCheckoutSession = (patientId: number, plan: 'basic' | 'bp') =>
  req<{ checkout_url: string; monthly_amount_eur: number; currency: string }>(
    `/patients/${patientId}/billing/checkout`,
    { method: 'POST', body: JSON.stringify({ plan }) },
  );

export const verifyCheckoutSession = (patientId: number, sessionId: string) =>
  req<{ status: string; payment_method_on_file: boolean; plan: 'basic' | 'bp'; current_period_end: string | null; monthly_amount_eur: number; currency: string }>(
    `/patients/${patientId}/billing/verify-checkout`,
    { method: 'POST', body: JSON.stringify({ session_id: sessionId }) },
  );

export const postReading = (data: {
  patient_id: string;
  device_id: string;
  temperature: number;
  spo2?: number;
  bpm?: number;
  systolic?: number;
  diastolic?: number;
  spo2_valid?: boolean;
  bpm_valid?: boolean;
  bp_valid?: boolean;
  timestamp?: string;
}) => req<any>('/readings', { method: 'POST', body: JSON.stringify({ ...data, patient_id: Number(data.patient_id) }) });

/**
 * Local-only demo. It does not call the API, create a patient record, or store readings.
 * These simple display bands are for checking the demo UI; they are not clinical advice.
 */
export const simulate = async (input: {
  temperature: number;
  spo2?: number;
  bpm?: number;
  systolic?: number;
  diastolic?: number;
}) => {
  const { temperature, spo2, bpm, systolic, diastolic } = input;
  const hasBp = systolic !== undefined && diastolic !== undefined;
  const bpLevel = !hasBp
    ? 'unknown'
    : systolic! > 180 || diastolic! > 120 ? 'crisis'
    : systolic! >= 140 || diastolic! >= 90 ? 'high_stage2'
    : systolic! >= 130 || diastolic! >= 80 ? 'high_stage1'
    : systolic! < 90 || diastolic! < 60 ? 'low'
    : systolic! >= 120 ? 'elevated'
    : 'normal';

  return {
    simulation_only: true,
    fever_level: temperature >= 39 ? 'high_fever' : temperature >= 38 ? 'fever' : 'normal',
    spo2_level: spo2 === undefined ? 'unknown' : spo2 < 90 ? 'critical' : spo2 < 94 ? 'low' : 'normal',
    hr_level: bpm === undefined ? 'unknown' : bpm < 60 ? 'bradycardia' : bpm > 130 ? 'tachycardia' : 'normal',
    bp_level: bpLevel,
  };
};

export const registerDevice = (data: {
  patient_id: number;
  device_id: string;
  device_type?: string;
  firmware_version?: string;
  connection_mode?: string;
  manufacturer?: string;
  model?: string;
  ble_profile?: string;
  service_uuids_json?: string;
  temperature_unit?: string;
}) => req<{ status: string; id: number; device_id: string }>('/devices/register', {
  method: 'POST', body: JSON.stringify(data),
});

export const postDeviceHeartbeat = (deviceId: string, data: {
  battery_level?: number;
  manufacturer?: string;
  model?: string;
  ble_profile?: string;
  service_uuids_json?: string;
  temperature_unit?: string;
}) => req<{ status: string; device_id: string; last_seen_at: string }>(
  `/devices/${encodeURIComponent(deviceId)}/heartbeat`,
  { method: 'POST', body: JSON.stringify(data) },
);

export const createHospitalConsent = (patientId: number, payload: {
  hospital_id: number;
  consenting_role: 'guardian' | 'patient';
  signer_name: string;
  confirmation: boolean;
  scopes: string[];
  validity_days: number;
}) => req<any>(`/patients/${patientId}/hospital-consents`, {
  method: 'POST', body: JSON.stringify(payload),
});

export const getPatientConsents = (patientId: number) => req<any[]>(`/patients/${patientId}/hospital-consents`);
export const revokeHospitalConsent = (patientId: number, consentId: string) =>
  req<any>(`/patients/${patientId}/hospital-consents/${encodeURIComponent(consentId)}`, { method: 'DELETE' });

export const getHospitals = () => req<Array<{ id: number; name: string; country: string }>>('/hospitals');
export const getPatientPreferences = (patientId: number) => req<any>(`/patients/${patientId}/preferences`);
export const updatePatientPreferences = (patientId: number, preferences: {
  language: string;
  preferred_environment: 'no_preference' | 'quiet' | 'near_nursing_station';
  mobility_assistance: boolean;
  interpreter_required: boolean;
  interpreter_language?: string | null;
}) => req<any>(`/patients/${patientId}/preferences`, {
  method: 'PUT', body: JSON.stringify(preferences),
});
