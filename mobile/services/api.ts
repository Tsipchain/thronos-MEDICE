import AsyncStorage from "@react-native-async-storage/async-storage";
import { readAccessToken } from "./secureAuth";
import axios from "axios";

export async function registerFCMToken(token: string): Promise<void> {
  const apiUrl   = "https://thronos-medice.up.railway.app";
  const [accessToken, patientRaw] = await Promise.all([
    readAccessToken(),
    AsyncStorage.getItem("medice_patient"),
  ]);
  if (!patientRaw || !accessToken) return;
  const patient = JSON.parse(patientRaw);
  await axios.post(`${apiUrl}/patients/${patient.id}/fcm-token`, { token }, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
}
