const SESSION_HINT_KEY = 'medice_hospital_session_active';
const LEGACY_TOKEN_KEY = 'medice_hospital_access_token';

function apiBase(): string { return '/api/medice'; }

export function getHospitalToken(): string | null {
  if (typeof window === 'undefined') return null;
  window.sessionStorage.removeItem(LEGACY_TOKEN_KEY);
  return window.localStorage.getItem(SESSION_HINT_KEY) ? 'cookie-session' : null;
}

export function setHospitalToken(_token?: string): void {
  window.localStorage.setItem(SESSION_HINT_KEY, '1');
}

export function clearHospitalSession(): void {
  if (typeof window !== 'undefined') {
    window.sessionStorage.removeItem(LEGACY_TOKEN_KEY);
    window.localStorage.removeItem(SESSION_HINT_KEY);
    void fetch('/api/medice/session/logout?scope=hospital', { method: 'POST', credentials: 'same-origin' }).catch(() => {});
  }
}

async function request<T>(path: string, init: RequestInit = {}, publicRequest = false): Promise<T> {
  const headers = new Headers(init.headers || {});
  headers.set('Accept', 'application/json');
  if (init.body && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json');
  void publicRequest;

  const response = await fetch(`${apiBase()}/${path.replace(/^\/+/, '')}`, {
    ...init,
    headers,
    credentials: 'same-origin',
    cache: 'no-store',
  });
  if (!response.ok) {
    let message = `HTTP ${response.status}`;
    try {
      const body = await response.json();
      message = typeof body.detail === 'string' ? body.detail : body.message || message;
    } catch { /* use the HTTP status */ }
    const error = new Error(message) as Error & { status?: number };
    error.status = response.status;
    throw error;
  }
  return response.json();
}

export type HospitalStaff = {
  id: number;
  name: string;
  email: string;
  role: 'admin' | 'nurse' | 'doctor';
  hospital_id: number;
  hospital_name?: string;
};

export type HospitalAlert = {
  id: number;
  patient_id: number;
  patient_name: string;
  type: string;
  value_celsius: number;
  status: 'open' | 'acknowledged';
  created_at: string;
  acknowledged_at: string | null;
  acknowledged_by?: number | null;
  resolved_at?: string | null;
  resolved_by?: number | null;
  notification_status?: string;
  notification_attempted_at?: string | null;
  notification_provider_accepted_at?: string | null;
  notification_error_code?: string | null;
};

export type HospitalBed = { id: number; ward: string; bed_code: string; occupied: boolean };
export type HospitalShift = {
  id: number;
  status: 'active' | 'closed';
  started_at: string;
  responsible_staff_id: number;
  responsible_staff_name: string | null;
  patients: Array<{ patient_id: number; name: string; assigned_at: string; allowed_scopes: string[] }>;
};
export type HospitalPatientSummary = {
  patient_id: number; name: string; birth_date: string | null;
  consent_expires_at: string; allowed_scopes: string[];
  reading_history?: NonNullable<PatientLookup['reading_history']>;
};
export type HospitalShiftEvent = {
  id: number; event_type: string; staff_id: number; staff_name: string | null;
  related_reading_id: number | null; occurred_at: string; recorded_at: string; details: string | null;
};
export type HospitalClinicalRecord = {
  id: number; record_type: string; created_by: number; created_by_name: string | null;
  shift_id: number | null; occurred_at: string; recorded_at: string; content: Record<string, string | number | boolean>;
};
export type PatientLookup = {
  patient_id: number;
  name: string;
  birth_date: string | null;
  health_id_label: string;
  consent_id: string;
  consent_expires_at: string;
  allowed_scopes: string[];
  reading_history?: Array<{
    id: number;
    temperature: number;
    spo2: number | null;
    bpm: number | null;
    systolic: number | null;
    diastolic: number | null;
    timestamp: string | null;
  }>;
  fever_history?: Array<{ start_time: string | null; end_time: string | null; peak_temp: number }>;
  preferences?: {
    language: string;
    preferred_environment: string;
    mobility_assistance: boolean;
    interpreter_required: boolean;
    interpreter_language: string | null;
  } | null;
  bed_assignment?: { ward: string; bed_code: string } | null;
  active_alert?: { id: number; type: string; status: string; value_celsius: number; created_at: string } | null;
};

export const hospitalLogin = (email: string, password: string) =>
  request<{ token_type: string; expires_in: number; staff: HospitalStaff; password_reset_required: boolean }>(
    '/hospital/staff/login',
    { method: 'POST', body: JSON.stringify({ email, password }) },
    true,
  );

export const changeHospitalPassword = (currentPassword: string, newPassword: string) =>
  request<{ status: string; token_type: string; expires_in: number }>(
    '/hospital/staff/password',
    { method: 'POST', body: JSON.stringify({ current_password: currentPassword, new_password: newPassword }) },
  );

export const getHospitalMe = () => request<HospitalStaff>('/hospital/staff/me');
export const getHospitalAlerts = () => request<HospitalAlert[]>('/hospital/alerts');
export const lookupPatient = (healthIdType: string, healthId: string) =>
  request<PatientLookup>('/hospital/patients/lookup', {
    method: 'POST', body: JSON.stringify({ health_id_type: healthIdType, health_id: healthId }),
  });
export const getHospitalPatientSummary = (patientId: number) =>
  request<HospitalPatientSummary>(`/hospital/patients/${patientId}/summary`);
export const acknowledgeHospitalAlert = (alertId: number) =>
  request(`/hospital/alerts/${alertId}/acknowledge`, { method: 'POST' });
export const resolveHospitalAlert = (alertId: number) =>
  request(`/hospital/alerts/${alertId}/resolve`, { method: 'POST' });
export const getHospitalBeds = () => request<HospitalBed[]>('/hospital/beds');
export const createHospitalBed = (ward: string, bedCode: string) =>
  request('/hospital/beds', { method: 'POST', body: JSON.stringify({ ward, bed_code: bedCode }) });
export const assignHospitalBed = (patientId: number, bedId: number) =>
  request(`/hospital/patients/${patientId}/bed`, { method: 'PUT', body: JSON.stringify({ bed_id: bedId }) });
export const releaseHospitalBed = (patientId: number) =>
  request(`/hospital/patients/${patientId}/bed`, { method: 'DELETE' });
export const releaseHospitalBedByInventory = (bedId: number) =>
  request(`/hospital/beds/${bedId}/release`, { method: 'POST' });
export const provisionHospitalStaff = (payload: {
  name: string; email: string; temporary_password: string; role: 'admin' | 'nurse' | 'doctor';
}) => request('/hospital/staff', { method: 'POST', body: JSON.stringify(payload) });

export const startHospitalShift = (responsibleStaffId?: number) => request<{
  id: number; responsible_staff_id: number; responsible_staff_name: string; status: string; started_at: string;
}>('/hospital/shifts', { method: 'POST', body: JSON.stringify(responsibleStaffId ? { responsible_staff_id: responsibleStaffId } : {}) });
export const getCurrentHospitalShift = () => request<HospitalShift | null>('/hospital/shifts/current');
export const assignPatientToShift = (shiftId: number, patientId: number) =>
  request(`/hospital/shifts/${shiftId}/patients/${patientId}`, { method: 'POST' });
export const releasePatientFromShift = (shiftId: number, patientId: number) =>
  request(`/hospital/shifts/${shiftId}/patients/${patientId}`, { method: 'DELETE' });
export const endHospitalShift = (shiftId: number) =>
  request(`/hospital/shifts/${shiftId}/end`, { method: 'POST' });
export const createHospitalShiftEvent = (shiftId: number, payload: {
  patient_id: number; event_type: 'measurement_reviewed' | 'intervention' | 'handover_note';
  related_reading_id?: number; occurred_at?: string; details?: string;
}) => request(`/hospital/shifts/${shiftId}/events`, { method: 'POST', body: JSON.stringify(payload) });
export const getHospitalShiftEvents = (shiftId: number, patientId: number) =>
  request<HospitalShiftEvent[]>(`/hospital/shifts/${shiftId}/patients/${patientId}/events`);
export const createHospitalClinicalRecord = (payload: {
  patient_id: number; record_type: string; content: Record<string, string | number | boolean>;
  occurred_at?: string;
}) => request('/hospital/clinical-records', { method: 'POST', body: JSON.stringify(payload) });
export const getHospitalClinicalRecords = (patientId: number) =>
  request<HospitalClinicalRecord[]>(`/hospital/patients/${patientId}/clinical-records`);
