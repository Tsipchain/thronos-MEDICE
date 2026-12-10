const FALLBACK_API_URL = 'https://thronos-medice.up.railway.app';
const TOKEN_KEY = 'medice_hospital_access_token';

function apiBase(): string {
  return (process.env.NEXT_PUBLIC_API_URL || FALLBACK_API_URL).trim().replace(/\/+$/, '');
}

export function getHospitalToken(): string | null {
  if (typeof window === 'undefined') return null;
  return window.sessionStorage.getItem(TOKEN_KEY);
}

export function setHospitalToken(token: string): void {
  window.sessionStorage.setItem(TOKEN_KEY, token);
}

export function clearHospitalSession(): void {
  if (typeof window !== 'undefined') window.sessionStorage.removeItem(TOKEN_KEY);
}

async function request<T>(path: string, init: RequestInit = {}, publicRequest = false): Promise<T> {
  const headers = new Headers(init.headers || {});
  headers.set('Accept', 'application/json');
  if (init.body && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json');
  const token = publicRequest ? null : getHospitalToken();
  if (token) headers.set('Authorization', `Bearer ${token}`);

  const response = await fetch(`${apiBase()}/${path.replace(/^\/+/, '')}`, {
    ...init,
    headers,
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
  role: 'admin' | 'nurse';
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
};

export type HospitalBed = { id: number; ward: string; bed_code: string; occupied: boolean };
export type PatientLookup = {
  patient_id: number;
  name: string;
  birth_date: string | null;
  health_id_label: string;
  consent_id: string;
  consent_expires_at: string;
  allowed_scopes: string[];
  reading_history?: Array<{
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
  request<{ access_token: string; token_type: string; expires_in: number; staff: HospitalStaff; password_reset_required: boolean }>(
    '/hospital/staff/login',
    { method: 'POST', body: JSON.stringify({ email, password }) },
    true,
  );

export const changeHospitalPassword = (currentPassword: string, newPassword: string) =>
  request<{ status: string; access_token: string; token_type: string; expires_in: number }>(
    '/hospital/staff/password',
    { method: 'POST', body: JSON.stringify({ current_password: currentPassword, new_password: newPassword }) },
  );

export const getHospitalMe = () => request<HospitalStaff>('/hospital/staff/me');
export const getHospitalAlerts = () => request<HospitalAlert[]>('/hospital/alerts');
export const lookupPatient = (healthIdType: string, healthId: string) =>
  request<PatientLookup>('/hospital/patients/lookup', {
    method: 'POST', body: JSON.stringify({ health_id_type: healthIdType, health_id: healthId }),
  });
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
  name: string; email: string; temporary_password: string; role: 'admin' | 'nurse';
}) => request('/hospital/staff', { method: 'POST', body: JSON.stringify(payload) });
