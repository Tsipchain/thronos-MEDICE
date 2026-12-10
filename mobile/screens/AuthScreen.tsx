import React, { useContext, useState } from "react";
import { ActivityIndicator, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View } from "react-native";
import { APIContext } from "../context/APIContext";

function under18(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const dob = new Date(`${value}T00:00:00`);
  const now = new Date();
  let age = now.getFullYear() - dob.getFullYear();
  if (now.getMonth() < dob.getMonth() || (now.getMonth() === dob.getMonth() && now.getDate() < dob.getDate())) age--;
  return age < 18;
}

export default function AuthScreen() {
  const { guardian, patient, patients, authReady, loginAccount, registerAccount, setActivePatient } = useContext(APIContext);
  const [mode, setMode] = useState<"login" | "register">("login");
  const [guardianName, setGuardianName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [patientName, setPatientName] = useState("");
  const [birthDate, setBirthDate] = useState("");
  const [plan, setPlan] = useState<"basic" | "bp">("basic");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  if (!authReady) return <View style={s.center}><ActivityIndicator size="large" color="#138A9E" /></View>;
  if (guardian && !patient && patients.length) return <ScrollView contentContainerStyle={s.container}>
    <Text style={s.brand}>🏥 ThronomedICE</Text><Text style={s.title}>Επίλεξε ασθενή</Text>
    {patients.map((item: any) => <TouchableOpacity key={item.id} style={s.patient} onPress={() => setActivePatient(guardian.id, item.id)}>
      <Text style={s.patientName}>{item.name}</Text>
      <Text style={s.muted}>{item.billing?.status === "free_minor" ? "Ανήλικος · δωρεάν" : item.subscription === "bp" ? "€15/μήνα · με πίεση" : "€10/μήνα · βασικό"}</Text>
    </TouchableOpacity>)}
  </ScrollView>;

  const submit = async () => {
    setError("");
    setLoading(true);
    try {
      if (mode === "login") {
        await loginAccount(email.trim(), password);
        return;
      }
      if (!guardianName.trim() || !patientName.trim() || !birthDate) throw new Error("Συμπλήρωσε τα στοιχεία λογαριασμού και την ημερομηνία γέννησης.");
      if (password.length < 12) throw new Error("Ο κωδικός πρέπει να έχει τουλάχιστον 12 χαρακτήρες.");
      if (password !== confirmPassword) throw new Error("Οι κωδικοί δεν ταιριάζουν.");
      if (!/^\d{4}-\d{2}-\d{2}$/.test(birthDate)) throw new Error("Η ημερομηνία πρέπει να είναι YYYY-MM-DD.");
      if (under18(birthDate)) throw new Error("Ο ανήλικος δεν δημιουργεί μόνος του λογαριασμό. Ο γονέας ή κηδεμόνας εγγράφεται πρώτα ως ενήλικος και προσθέτει μετά το παιδί δωρεάν.");
      await registerAccount({
        guardian: { name: guardianName.trim(), email: email.trim(), password },
        patient: { name: patientName.trim(), birth_date: birthDate, subscription: under18(birthDate) ? "basic" : plan, country: "GR" },
      });
    } catch (reason: any) {
      const status = reason?.response?.status;
      setError(status === 404
        ? "Η υπηρεσία εγγραφής και σύνδεσης δεν είναι ακόμη ενεργή. Δοκίμασε αργότερα ή επικοινώνησε με την υποστήριξη."
        : status === 503
          ? "Η υπηρεσία σύνδεσης δεν έχει ρυθμιστεί ακόμη. Δεν δημιουργήθηκε λογαριασμός· δοκίμασε ξανά αργότερα."
        : reason?.response?.data?.detail || reason?.message || "Δεν ολοκληρώθηκε η ενέργεια.");
    } finally { setLoading(false); }
  };

  return <ScrollView contentContainerStyle={s.container} keyboardShouldPersistTaps="handled">
    <Text style={s.brand}>🏥 ThronomedICE</Text>
    <Text style={s.title}>{mode === "login" ? "Σύνδεση" : "Εγγραφή ενηλίκου"}</Text>
    <Text style={s.muted}>{mode === "register" ? "Ο ενήλικος εγγράφεται πρώτα με το δικό του προφίλ. Μετά προσθέτει παιδιά δωρεάν ή άλλα ενήλικα προφίλ με μηνιαία χρέωση." : "Ο λογαριασμός λειτουργεί ανεξάρτητα από νοσοκομείο."}</Text>
    {mode === "register" && <Field label="Ονοματεπώνυμο ενήλικου κατόχου"><TextInput style={s.input} value={guardianName} onChangeText={setGuardianName} autoComplete="name" /></Field>}
    <Field label="Email"><TextInput style={s.input} value={email} onChangeText={setEmail} keyboardType="email-address" autoCapitalize="none" autoComplete="email" /></Field>
    <Field label={mode === "register" ? "Κωδικός (12 χαρακτήρες ή περισσότερο)" : "Κωδικός"}><TextInput style={s.input} value={password} onChangeText={setPassword} secureTextEntry autoCapitalize="none" autoComplete={mode === "register" ? "new-password" : "current-password"} /></Field>
    {mode === "register" && <>
      <Field label="Επιβεβαίωση κωδικού"><TextInput style={s.input} value={confirmPassword} onChangeText={setConfirmPassword} secureTextEntry autoCapitalize="none" /></Field>
      <Field label="Ονοματεπώνυμο πρώτου προφίλ (ενήλικος) "><TextInput style={s.input} value={patientName} onChangeText={setPatientName} /></Field>
      <Field label="Ημερομηνία γέννησης (YYYY-MM-DD)"><TextInput style={s.input} value={birthDate} onChangeText={setBirthDate} placeholder="2015-06-15" keyboardType="numbers-and-punctuation" /></Field>
      {!!birthDate && (under18(birthDate) ? <Text style={s.free}>Για παιδί, πρώτα συνδέεται ο γονέας ή κηδεμόνας και μετά το προσθέτει δωρεάν από τις Ρυθμίσεις.</Text> : <View>
        <View style={s.plans}>
          <TouchableOpacity onPress={() => setPlan("basic")} style={[s.plan, plan === "basic" && s.selected]}><Text style={s.patientName}>Βασικό · €10/μήνα</Text></TouchableOpacity>
          <TouchableOpacity onPress={() => setPlan("bp")} style={[s.plan, plan === "bp" && s.selected]}><Text style={s.patientName}>Με πίεση · €15/μήνα</Text></TouchableOpacity>
        </View>
        <Text style={s.muted}>Δωρεάν δοκιμή 7 ημερών ανά λογαριασμό. Πρόσθεσε κάρτα στον πίνακα ελέγχου για αυτόματη μηνιαία χρέωση μετά τη δοκιμή.</Text>
      </View>)}
    </>}
    {!!error && <Text style={s.error}>{error}</Text>}
    <TouchableOpacity disabled={loading} style={s.primary} onPress={submit}>{loading ? <ActivityIndicator color="#fff" /> : <Text style={s.primaryText}>{mode === "login" ? "Σύνδεση" : "Δημιουργία λογαριασμού"}</Text>}</TouchableOpacity>
    <TouchableOpacity style={s.switch} onPress={() => { setError(""); setMode(mode === "login" ? "register" : "login"); }}><Text style={s.switchText}>{mode === "login" ? "Νέος χρήστης; Εγγραφή" : "Έχεις λογαριασμό; Σύνδεση"}</Text></TouchableOpacity>
  </ScrollView>;
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return <View style={s.field}><Text style={s.label}>{label}</Text>{children}</View>;
}

const s = StyleSheet.create({
  center: { flex: 1, alignItems: "center", justifyContent: "center" },
  container: { flexGrow: 1, justifyContent: "center", padding: 22, backgroundColor: "#F4F7F9" },
  brand: { color: "#138A9E", fontWeight: "700", fontSize: 15, marginBottom: 8 },
  title: { color: "#142A38", fontSize: 28, fontWeight: "700", marginBottom: 6 },
  muted: { color: "#637381", fontSize: 14, marginBottom: 16 },
  field: { marginTop: 12 }, label: { color: "#536471", fontSize: 12, marginBottom: 5 },
  input: { borderWidth: 1, borderColor: "#D6DEE4", borderRadius: 9, backgroundColor: "#fff", padding: 12, color: "#142A38" },
  primary: { marginTop: 20, backgroundColor: "#142A38", borderRadius: 10, padding: 14, alignItems: "center" },
  primaryText: { color: "#fff", fontWeight: "700" }, switch: { alignItems: "center", padding: 16 }, switchText: { color: "#117C90", fontWeight: "600" },
  error: { marginTop: 14, padding: 10, borderRadius: 8, backgroundColor: "#FDECEC", color: "#9B2C2C" },
  free: { marginTop: 14, color: "#155E43", backgroundColor: "#E7F7EF", borderRadius: 9, padding: 12 },
  plans: { flexDirection: "row", gap: 8, marginTop: 12 }, plan: { flex: 1, borderWidth: 1, borderColor: "#D6DEE4", backgroundColor: "#fff", padding: 12, borderRadius: 9 }, selected: { borderColor: "#138A9E", backgroundColor: "#EAF8FA" },
  patient: { backgroundColor: "#fff", padding: 16, borderRadius: 12, borderWidth: 1, borderColor: "#D6DEE4", marginTop: 10 }, patientName: { color: "#142A38", fontWeight: "700" },
});
