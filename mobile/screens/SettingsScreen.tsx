import React, { useContext, useEffect, useRef, useState } from "react";
import {
  ActivityIndicator, Alert, AppState, KeyboardAvoidingView, Linking, Platform, ScrollView,
  StyleSheet, Text, TextInput, TouchableOpacity, View,
} from "react-native";
import { APIContext } from "../context/APIContext";
import { BLEContext } from "../context/BLEContext";

const HEALTH_ID_TYPES: Record<string, string> = {
  amka: "ΑΜΚΑ (Ελλάδα)", kvnr: "KVNR (Γερμανία)", svnr: "SVNR (Αυστρία)",
  snils: "СНИЛС (Ρωσία)", nhs: "NHS (Ηνωμένο Βασίλειο)", nir: "NIR (Γαλλία)",
  bsn: "BSN (Ολλανδία)", phn: "PHN (Καναδάς)", ssn: "SSN (ΗΠΑ)",
};

function under18(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const dob = new Date(`${value}T00:00:00`);
  const now = new Date();
  let age = now.getFullYear() - dob.getFullYear();
  if (now.getMonth() < dob.getMonth() || (now.getMonth() === dob.getMonth() && now.getDate() < dob.getDate())) age--;
  return age < 18;
}

export default function SettingsScreen() {
  const { guardian, patient, patients, createPatient, setActivePatient, validateHealthId, saveHealthId, createCheckoutSession, fetchPatients, logout } = useContext(APIContext);
  const { connected, scanning, bleState, connect, disconnect, provision, deviceType, setDeviceType, pendingReadings, lastSyncTime } = useContext(BLEContext);
  const [newName, setNewName] = useState("");
  const [newBirthDate, setNewBirthDate] = useState("");
  const [newPlan, setNewPlan] = useState<"basic" | "bp">("basic");
  const [adding, setAdding] = useState(false);
  const [healthId, setHealthId] = useState("");
  const [healthType, setHealthType] = useState("amka");
  const [healthStatus, setHealthStatus] = useState("");
  const [healthValid, setHealthValid] = useState(false);
  const [ssid, setSsid] = useState("");
  const [wifiPassword, setWifiPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const fetchPatientsRef = useRef(fetchPatients);
  fetchPatientsRef.current = fetchPatients;

  useEffect(() => {
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") void fetchPatientsRef.current();
    });
    return () => subscription.remove();
  }, []);

  const addPatient = async () => {
    if (!newName.trim() || !newBirthDate) { Alert.alert("Στοιχεία ασθενή", "Συμπλήρωσε όνομα και ημερομηνία γέννησης."); return; }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(newBirthDate)) { Alert.alert("Ημερομηνία", "Χρησιμοποίησε τη μορφή YYYY-MM-DD."); return; }
    setAdding(true);
    try {
      await createPatient({ name: newName.trim(), birth_date: newBirthDate, subscription: under18(newBirthDate) ? "basic" : newPlan });
      setNewName(""); setNewBirthDate(""); setNewPlan("basic");
      Alert.alert("Έτοιμο", "Το προφίλ ασθενή προστέθηκε.");
    } catch (reason: any) {
      Alert.alert("Δεν προστέθηκε", reason?.response?.data?.detail?.message || reason?.response?.data?.detail || reason?.message || "Δοκίμασε ξανά.");
    } finally { setAdding(false); }
  };

  const switchPatient = async (id: number) => {
    try { await disconnect(); await setActivePatient(guardian.id, id); }
    catch (reason: any) { Alert.alert("Αλλαγή προφίλ", reason?.message || "Δεν άλλαξε το προφίλ."); }
  };

  const checkHealthId = async () => {
    if (!patient?.id || !healthId.trim()) { setHealthStatus("Συμπλήρωσε πρώτα τον αριθμό."); setHealthValid(false); return; }
    setBusy(true);
    try {
      const result = await validateHealthId(patient.id, healthType, healthId.trim());
      setHealthValid(!!result.valid); setHealthStatus(result.message || (result.valid ? "Έγκυρος αριθμός." : "Μη έγκυρος αριθμός."));
    } catch (reason: any) {
      setHealthValid(false); setHealthStatus(reason?.response?.data?.detail || "Δεν είναι διαθέσιμος ο έλεγχος ΑΜΚΑ.");
    } finally { setBusy(false); }
  };

  const storeHealthId = async () => {
    if (!healthValid || !patient?.id) return;
    setBusy(true);
    try {
      await saveHealthId(patient.id, healthType, healthId.trim());
      setHealthId(""); setHealthStatus("Ο αριθμός αποθηκεύτηκε σε προστατευμένη μορφή."); setHealthValid(false);
    } catch (reason: any) {
      setHealthStatus(reason?.response?.data?.detail || "Δεν αποθηκεύτηκε ο αριθμός.");
    } finally { setBusy(false); }
  };

  const pay = async () => {
    setBusy(true);
    try {
      const result = await createCheckoutSession(patient.id, patient.subscription === "bp" ? "bp" : "basic");
      await Linking.openURL(result.checkout_url);
    } catch (reason: any) {
      Alert.alert("Πληρωμή", reason?.response?.data?.detail || "Η πληρωμή δεν είναι διαθέσιμη αυτή τη στιγμή.");
    } finally { setBusy(false); }
  };

  const trialDaysLeft = patient?.billing?.status === "trial" && patient?.billing?.current_period_end
    ? Math.max(0, Math.ceil((new Date(patient.billing.current_period_end).getTime() - Date.now()) / 86_400_000))
    : 0;

  const sendWifi = async () => {
    if (!ssid.trim()) { Alert.alert("Wi‑Fi", "Συμπλήρωσε το όνομα του δικτύου."); return; }
    setBusy(true);
    try { await provision(String(patient.id), ssid.trim(), wifiPassword); Alert.alert("Συσκευή", "Οι ρυθμίσεις στάλθηκαν στη συνδεδεμένη συσκευή."); }
    catch (reason: any) { Alert.alert("Συσκευή", reason?.message || "Δεν στάλθηκαν οι ρυθμίσεις."); }
    finally { setBusy(false); }
  };

  return <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : undefined}>
    <ScrollView style={s.page} contentContainerStyle={{ paddingBottom: 36 }} keyboardShouldPersistTaps="handled">
      <Section title="Λογαριασμός">
        <Info label="Κηδεμόνας / κάτοχος" value={guardian?.name || "—"} />
        <Info label="Email" value={guardian?.email || "—"} />
        <Info label="Ενεργό προφίλ" value={patient?.name || "—"} />
        {patients.map((row: any) => <TouchableOpacity key={row.id} onPress={() => switchPatient(row.id)} style={[s.profile, row.id === patient?.id && s.profileActive]}>
          <Text style={s.strong}>{row.name}{row.id === patient?.id ? "  ✓" : ""}</Text>
          <Text style={s.muted}>{row.billing?.status === "free_minor" ? "Ανήλικος · δωρεάν" : row.subscription === "bp" ? "Ενήλικος · €15/μήνα" : "Ενήλικος · €10/μήνα"}</Text>
        </TouchableOpacity>)}
        {(patient?.billing?.requires_payment || patient?.billing?.status === "trial") && <View style={s.warning}>
          <Text style={s.warningText}>{patient?.billing?.status === "trial"
            ? patient?.billing?.payment_method_on_file
              ? `Η κάρτα έχει καταχωρηθεί. Απομένουν ${trialDaysLeft} ημέρες· μετά ξεκινά αυτόματα η χρέωση €${patient?.subscription === "bp" ? 15 : 10}/μήνα.`
              : `Δωρεάν δοκιμή: απομένουν ${trialDaysLeft} ημέρες. Πρόσθεσε κάρτα για αυτόματη μηνιαία χρέωση €${patient?.subscription === "bp" ? 15 : 10} μετά τη δοκιμή.`
            : `Η συνδρομή ενηλίκου χρειάζεται ενεργοποίηση: €${patient?.subscription === "bp" ? 15 : 10} τον μήνα.`}</Text>
          {!patient?.billing?.payment_method_on_file && <Btn title={patient?.billing?.status === "trial" ? "Προσθήκη κάρτας για συνέχεια" : "Μετάβαση στην πληρωμή"} onPress={pay} busy={busy} />}
        </View>}
        <Btn title="Αποσύνδεση" onPress={logout} secondary />
      </Section>

      <Section title="Προσθήκη προφίλ ασθενή">
        <Field label="Ονοματεπώνυμο"><TextInput value={newName} onChangeText={setNewName} style={s.input} /></Field>
        <Field label="Ημερομηνία γέννησης (YYYY-MM-DD)"><TextInput value={newBirthDate} onChangeText={setNewBirthDate} placeholder="2015-06-15" style={s.input} autoCapitalize="none" /></Field>
        {!!newBirthDate && (under18(newBirthDate) ? <Text style={s.free}>Ανήλικος · δωρεάν. Η συγκατάθεση για κοινοποίηση σε νοσοκομείο θα δίνεται από τον κηδεμόνα.</Text> : <View style={s.row}>
          <Plan label="Βασικό · €10/μήνα" selected={newPlan === "basic"} onPress={() => setNewPlan("basic")} />
          <Plan label="Με πίεση · €15/μήνα" selected={newPlan === "bp"} onPress={() => setNewPlan("bp")} />
        </View>)}
        {!!newBirthDate && !under18(newBirthDate) && <Text style={s.muted}>Η δοκιμή των 7 ημερών είναι μία ανά λογαριασμό. Όσα ενήλικα προφίλ προστεθούν στη διάρκειά της ακολουθούν την ίδια ημερομηνία λήξης.</Text>}
        <Btn title="Προσθήκη ασθενή" onPress={addPatient} busy={adding} />
      </Section>

      <Section title="Σύνδεση Bluetooth">
        <Text style={s.muted}>Η native εφαρμογή υποστηρίζει Android και iOS. Επίλεξε μία από τις συσκευές που έχουμε ενσωματώσει.</Text>
        <View style={s.row}>
          {(["ThronomedICE", "ThermoDOC", "GenialT31"] as const).map((type) => <Plan key={type} label={type === "GenialT31" ? "Genial T31" : type} selected={deviceType === type} onPress={() => setDeviceType(type)} />)}
        </View>
        <View style={s.statusRow}><View style={[s.dot, { backgroundColor: connected ? "#15966B" : scanning ? "#D28B12" : "#8A98A4" }]} /><Text style={s.strong}>{scanning ? "Αναζήτηση συσκευής…" : connected ? "Συνδεδεμένη" : bleState === "error" ? "Δεν έγινε σύνδεση" : "Αποσυνδεδεμένη"}</Text></View>
        <Btn title={connected ? "Αποσύνδεση" : "Σύνδεση συσκευής"} onPress={connected ? disconnect : connect} busy={scanning} />
        {!!pendingReadings.length && <Text style={s.muted}>Σε αναμονή συγχρονισμού: {pendingReadings.length}</Text>}
        {!!lastSyncTime && <Text style={s.muted}>Τελευταίος συγχρονισμός: {lastSyncTime.toLocaleString("el-GR")}</Text>}
        {connected && deviceType === "ThronomedICE" && <View style={{ marginTop: 10 }}>
          <Field label="Όνομα Wi‑Fi"><TextInput value={ssid} onChangeText={setSsid} style={s.input} autoCapitalize="none" /></Field>
          <Field label="Κωδικός Wi‑Fi"><TextInput value={wifiPassword} onChangeText={setWifiPassword} style={s.input} secureTextEntry autoCapitalize="none" /></Field>
          <Btn title="Αποστολή ρυθμίσεων στη συσκευή" onPress={sendWifi} busy={busy} secondary />
        </View>}
      </Section>

      <Section title="ΑΜΚΑ και νοσοκομειακή σύνδεση">
        <Text style={s.muted}>Ο ΑΜΚΑ είναι προαιρετικός. Δεν γράφεται στο blockchain· η νοσοκομειακή πρόσβαση θα χρειάζεται ξεχωριστή συγκατάθεση.</Text>
        <Field label="Τύπος αναγνωριστικού"><View style={s.row}>{Object.entries(HEALTH_ID_TYPES).slice(0, 1).map(([key, label]) => <Plan key={key} label={label} selected={healthType === key} onPress={() => setHealthType(key)} />)}</View></Field>
        <Field label="ΑΜΚΑ"><TextInput value={healthId} onChangeText={(value) => { setHealthId(value.replace(/\D/g, "").slice(0, 11)); setHealthValid(false); setHealthStatus(""); }} style={s.input} keyboardType="number-pad" maxLength={11} /></Field>
        {!!healthStatus && <Text style={healthValid ? s.success : s.muted}>{healthStatus}</Text>}
        <View style={s.row}><Btn title="Έλεγχος" onPress={checkHealthId} busy={busy} secondary /><Btn title="Αποθήκευση" onPress={storeHealthId} busy={busy || !healthValid} /></View>
        {patient?.has_health_id && <Text style={s.success}>Υπάρχει προστατευμένο αναγνωριστικό για αυτό το προφίλ.</Text>}
      </Section>
    </ScrollView>
  </KeyboardAvoidingView>;
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return <View style={s.section}><Text style={s.sectionTitle}>{title}</Text>{children}</View>;
}
function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return <View style={s.field}><Text style={s.label}>{label}</Text>{children}</View>;
}
function Info({ label, value }: { label: string; value: string }) {
  return <View style={s.info}><Text style={s.muted}>{label}</Text><Text style={s.strong}>{value}</Text></View>;
}
function Plan({ label, selected, onPress }: { label: string; selected: boolean; onPress: () => void }) {
  return <TouchableOpacity onPress={onPress} style={[s.plan, selected && s.planSelected]}><Text style={s.planText}>{label}</Text></TouchableOpacity>;
}
function Btn({ title, onPress, busy, secondary }: { title: string; onPress: () => void; busy?: boolean; secondary?: boolean }) {
  return <TouchableOpacity disabled={busy} onPress={onPress} style={[s.button, secondary && s.secondary, busy && { opacity: 0.6 }]}>
    {busy ? <ActivityIndicator color={secondary ? "#183444" : "#fff"} /> : <Text style={[s.buttonText, secondary && s.secondaryText]}>{title}</Text>}
  </TouchableOpacity>;
}

const s = StyleSheet.create({
  page: { flex: 1, backgroundColor: "#F0F3F5" }, section: { backgroundColor: "#fff", marginHorizontal: 12, marginTop: 14, padding: 16, borderRadius: 14 },
  sectionTitle: { fontSize: 16, fontWeight: "700", color: "#183444", marginBottom: 12 }, info: { flexDirection: "row", justifyContent: "space-between", paddingVertical: 5 }, strong: { color: "#183444", fontWeight: "600" }, muted: { color: "#647581", fontSize: 13, lineHeight: 19 },
  profile: { borderWidth: 1, borderColor: "#DFE6EA", padding: 11, borderRadius: 9, marginTop: 8 }, profileActive: { borderColor: "#138A9E", backgroundColor: "#F0FBFC" },
  warning: { backgroundColor: "#FFF6DF", padding: 12, borderRadius: 9, marginTop: 10 }, warningText: { color: "#694A05", marginBottom: 4, fontSize: 13 }, free: { color: "#155E43", backgroundColor: "#E7F7EF", borderRadius: 9, padding: 11, marginTop: 6 },
  field: { marginTop: 10 }, label: { color: "#647581", fontSize: 12, marginBottom: 5 }, input: { borderWidth: 1, borderColor: "#D3DCE1", borderRadius: 8, padding: 10, backgroundColor: "#FCFDFD", color: "#183444" },
  row: { flexDirection: "row", gap: 8, marginTop: 9 }, plan: { flex: 1, borderWidth: 1, borderColor: "#DFE6EA", borderRadius: 9, padding: 10, backgroundColor: "#fff", marginTop: 5 }, planSelected: { borderColor: "#138A9E", backgroundColor: "#EAF8FA" }, planText: { color: "#183444", fontSize: 12, fontWeight: "600", textAlign: "center" },
  button: { backgroundColor: "#183444", padding: 12, borderRadius: 9, alignItems: "center", marginTop: 10, flex: 1 }, secondary: { backgroundColor: "#E7EEF1", borderWidth: 1, borderColor: "#D3DDE2" }, buttonText: { color: "#fff", fontWeight: "700", fontSize: 13 }, secondaryText: { color: "#183444" },
  statusRow: { flexDirection: "row", alignItems: "center", gap: 8, marginTop: 13 }, dot: { width: 9, height: 9, borderRadius: 5 }, success: { color: "#14724F", fontSize: 13, marginTop: 8 },
});
