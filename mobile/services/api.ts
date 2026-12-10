import AsyncStorage from "@react-native-async-storage/async-storage";
import axios from "axios";

export async function registerFCMToken(token: string): Promise<void> {
  const apiUrl   = "https://thronos-medice.up.railway.app";
  const accessToken = await AsyncStorage.getItem("medice_access_token");
  const patientRaw = await AsyncStorage.getItem("medice_patient");
  if (!patientRaw || !accessToken) return;
  const patient = JSON.parse(patientRaw);
  await axios.post(`${apiUrl}/patients/${patient.id}/fcm-token`, { token }, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
}
