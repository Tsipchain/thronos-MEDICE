import React, { createContext, useEffect, useState } from "react";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { clearAccessToken, readAccessToken, saveAccessToken } from "../services/secureAuth";
import axios from "axios";

const DEFAULT_API_URL = "https://thronos-medice.up.railway.app";
export const APIContext = createContext<any>({});

export function APIProvider({ children }: { children: React.ReactNode }) {
  const [guardian, setGuardian] = useState<any>(null);
  const [patients, setPatients] = useState<any[]>([]);
  const [patient, setPatient] = useState<any>(null);
  const [token, setToken] = useState<string | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [feverHistory, setFeverHistory] = useState<any[]>([]);
  const [lastBpLevel, setLastBpLevel] = useState<string>("normal");

  const authHeaders = () => token ? { Authorization: `Bearer ${token}` } : {};

  useEffect(() => {
    (async () => {
      try {
        const [savedToken, savedGuardian, savedPatient] = await Promise.all([
          readAccessToken(),
          AsyncStorage.getItem("medice_guardian"),
          AsyncStorage.getItem("medice_patient"),
        ]);
        if (savedToken) setToken(savedToken);
        if (savedGuardian) setGuardian(JSON.parse(savedGuardian));
        if (savedPatient) setPatient(JSON.parse(savedPatient));
      } catch {
        setToken(null);
        setGuardian(null);
        setPatient(null);
      } finally {
        setAuthReady(true);
      }
    })();
  }, []);

  useEffect(() => { if (patient?.id && token) fetchFeverHistory(patient.id); }, [patient?.id, token]);
  useEffect(() => { if (guardian?.id && token) fetchPatients(); }, [guardian?.id, token]);

  const saveSession = async (data: any, selectedPatient?: any) => {
    const newGuardian = { id: data.guardian_id, name: data.name, email: data.email };
    const selected = selectedPatient || data.patients?.find((p: any) => p.id === data.patient_id) || data.patients?.[0] || null;
    await saveAccessToken(data.access_token);
    setToken(data.access_token);
    setGuardian(newGuardian);
    setPatients(data.patients || []);
    setPatient(selected);
    await AsyncStorage.multiSet([
      ["medice_guardian", JSON.stringify(newGuardian)],
      ["medice_patients", JSON.stringify(data.patients || [])],
      ["medice_patient", JSON.stringify(selected)],
    ]);
  };

  const registerAccount = async (input: {
    guardian: { name: string; email: string; password: string };
    patient: { name: string; birth_date: string; subscription: "basic" | "bp"; country?: string };
  }) => {
    const response = await axios.post(`${DEFAULT_API_URL}/register`, input);
    await saveSession(response.data);
  };

  const loginAccount = async (email: string, password: string) => {
    const response = await axios.post(`${DEFAULT_API_URL}/login`, { email, password });
    const data = response.data;
    await saveSession(data, data.patients?.length === 1 ? data.patients[0] : null);
    return data;
  };

  const logout = async () => {
    setGuardian(null); setPatient(null); setPatients([]); setToken(null); setFeverHistory([]);
    await AsyncStorage.multiRemove(["medice_access_token", "medice_guardian", "medice_patient", "medice_patients"]);
    await clearAccessToken();
  };

  const createPatient = async (data: {
    name: string;
    birth_date: string;
    subscription: "basic" | "bp";
    country?: string;
  }) => {
    const response = await axios.post(`${DEFAULT_API_URL}/patients`, data, { headers: authHeaders() });
    const newPatient = response.data;
    const nextPatients = [...patients.filter((p) => p.id !== newPatient.id), newPatient];
    setPatients(nextPatients);
    setPatient(newPatient);
    await AsyncStorage.setItem("medice_patients", JSON.stringify(nextPatients));
    await AsyncStorage.setItem("medice_patient", JSON.stringify(newPatient));
    if (guardian?.id) await axios.put(`${DEFAULT_API_URL}/guardians/${guardian.id}/active-patient`, { patient_id: newPatient.id }, { headers: authHeaders() });
    return newPatient.id as number;
  };

  const postReading = async (data: {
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
  }): Promise<boolean> => {
    try {
      const response = await axios.post(`${DEFAULT_API_URL}/readings`, {
        ...data,
        patient_id: Number(data.patient_id),
        timestamp: data.timestamp || new Date().toISOString(),
      }, { headers: authHeaders() });
      if (response.data?.bp_level) setLastBpLevel(response.data.bp_level);
      return true;
    } catch (error) {
      console.warn("Reading was not synced.");
      return false;
    }
  };

  const postAntipyretic = async (eventId: string) => {
    await axios.put(`${DEFAULT_API_URL}/fever-events/${eventId}/antipyretic`, {}, { headers: authHeaders() });
    if (patient?.id) await fetchFeverHistory(patient.id);
  };

  const fetchFeverHistory = async (patientId: number) => {
    try {
      const response = await axios.get(`${DEFAULT_API_URL}/patients/${patientId}/fever-history`, { headers: authHeaders() });
      setFeverHistory(response.data);
    } catch { setFeverHistory([]); }
  };

  const fetchPatients = async () => {
    try {
      const response = await axios.get(`${DEFAULT_API_URL}/guardians/me/patients`, { headers: authHeaders() });
      const refreshed = response.data;
      setPatients(refreshed);
      await AsyncStorage.setItem("medice_patients", JSON.stringify(refreshed));
      const activePatient = refreshed.find((item: any) => item.id === patient?.id);
      if (activePatient) {
        setPatient(activePatient);
        await AsyncStorage.setItem("medice_patient", JSON.stringify(activePatient));
      }
    } catch { /* keep the last local list; the next authenticated request can retry */ }
  };

  const setActivePatient = async (_guardianId: number, patientId: number) => {
    await axios.put(`${DEFAULT_API_URL}/guardians/${guardian?.id}/active-patient`, { patient_id: patientId }, { headers: authHeaders() });
    const selected = patients.find((item) => item.id === patientId);
    if (selected) {
      setPatient(selected);
      await AsyncStorage.setItem("medice_patient", JSON.stringify(selected));
    }
  };

  const validateHealthId = async (patientId: number, type: string, value: string) => {
    const response = await axios.post(`${DEFAULT_API_URL}/patients/${patientId}/health-id/validate`,
      { health_id_type: type, health_id: value }, { headers: authHeaders() });
    return response.data;
  };

  const saveHealthId = async (patientId: number, type: string, value: string) => {
    const response = await axios.post(`${DEFAULT_API_URL}/patients/${patientId}/health-id`,
      { health_id_type: type, health_id: value }, { headers: authHeaders() });
    if (patient) {
      const updated = { ...patient, has_health_id: true, national_health_id_type: type };
      setPatient(updated);
      await AsyncStorage.setItem("medice_patient", JSON.stringify(updated));
    }
    return response.data;
  };

  const registerDevice = async (data: {
    patient_id: number; device_id: string; device_type: string; model?: string; manufacturer?: string; connection_mode?: string;
  }) => {
    const response = await axios.post(`${DEFAULT_API_URL}/devices/register`, data, { headers: authHeaders() });
    return response.data;
  };

  const createCheckoutSession = async (patientId: number, plan: "basic" | "bp") => {
    const response = await axios.post(`${DEFAULT_API_URL}/patients/${patientId}/billing/checkout`, { plan }, { headers: authHeaders() });
    return response.data;
  };

  return (
    <APIContext.Provider value={{
      apiUrl: DEFAULT_API_URL, guardian, patient, patients, token, authReady,
      feverHistory, lastBpLevel, authHeaders,
      registerAccount, loginAccount, logout,
      createPatient, postReading, postAntipyretic,
      fetchPatients, setActivePatient, validateHealthId, saveHealthId, registerDevice, createCheckoutSession,
    }}>
      {children}
    </APIContext.Provider>
  );
}
