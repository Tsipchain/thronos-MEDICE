'use client';

import Link from 'next/link';
import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import type { ReactNode } from 'react';
import { registerGuardianAndPatient } from '@/lib/api';

function isMinor(birthDate: string): boolean {
  if (!birthDate) return false;
  const dob = new Date(`${birthDate}T00:00:00`);
  const today = new Date();
  let age = today.getFullYear() - dob.getFullYear();
  if (today.getMonth() < dob.getMonth() || (today.getMonth() === dob.getMonth() && today.getDate() < dob.getDate())) age--;
  return age < 18;
}

function todayLocal(): string {
  const today = new Date();
  return `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
}

export default function RegisterPage() {
  const router = useRouter();
  const [guardianName, setGuardianName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [patientName, setPatientName] = useState('');
  const [birthDate, setBirthDate] = useState('');
  const [plan, setPlan] = useState<'basic' | 'bp'>('basic');
  const [amka, setAmka] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const minor = useMemo(() => isMinor(birthDate), [birthDate]);

  const submit = async () => {
    setError('');
    if (!guardianName.trim() || !email.trim() || !patientName.trim() || !birthDate || !password) {
      setError('Συμπλήρωσε όλα τα υποχρεωτικά πεδία.');
      return;
    }
    if (minor) {
      setError('Ο ανήλικος δεν δημιουργεί μόνος του λογαριασμό. Ο γονέας ή κηδεμόνας εγγράφεται πρώτα ως ενήλικος και προσθέτει μετά το παιδί δωρεάν.');
      return;
    }
    if (password.length < 12) {
      setError('Ο κωδικός πρέπει να έχει τουλάχιστον 12 χαρακτήρες.');
      return;
    }
    if (password !== confirmPassword) {
      setError('Οι δύο κωδικοί δεν ταιριάζουν.');
      return;
    }
    if (amka && !/^\d{11}$/.test(amka)) {
      setError('Ο ΑΜΚΑ πρέπει να έχει 11 ψηφία. Μπορείς να τον προσθέσεις αργότερα.');
      return;
    }
    setBusy(true);
    try {
      const response = await registerGuardianAndPatient({
        guardian: { name: guardianName.trim(), email: email.trim(), password },
        patient: {
          name: patientName.trim(),
          birth_date: birthDate,
          subscription: minor ? 'basic' : plan,
          country: 'GR',
          ...(amka ? { national_health_id: amka, national_health_id_type: 'amka' } : {}),
        },
      });
      const patient = response.patients.find((row: any) => row.id === response.patient_id) || response.patients[0];
      localStorage.setItem('medice_access_token', response.access_token);
      localStorage.setItem('medice_guardian', JSON.stringify({ id: response.guardian_id, name: response.name, email: response.email }));
      localStorage.setItem('medice_patient', JSON.stringify(patient));
      router.replace('/dashboard');
    } catch (reason: any) {
      setError(reason?.message || 'Δεν ολοκληρώθηκε η εγγραφή. Δοκίμασε ξανά.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="min-h-screen bg-slate-50 px-4 py-10">
      <div className="mx-auto max-w-xl">
        <Link href="/" className="text-sm font-semibold text-slate-500 hover:text-slate-900">← ThronomedICE</Link>
        <div className="mb-6 mt-5">
          <p className="text-sm font-semibold uppercase tracking-widest text-cyan-800">Λογαριασμός ασθενούς</p>
          <h1 className="mt-2 text-3xl font-bold text-slate-950">Εγγραφή ενηλίκου</h1>
          <p className="mt-2 text-slate-600">Ο ενήλικος δημιουργεί πρώτα τον λογαριασμό και το δικό του προφίλ. Μετά τη σύνδεση προσθέτει τα παιδιά δωρεάν ή άλλα ενήλικα προφίλ με ξεχωριστή μηνιαία χρέωση.</p>
        </div>

        <div className="space-y-6 rounded-2xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8">
          <section className="space-y-4">
            <h2 className="font-semibold text-slate-900">Στοιχεία λογαριασμού</h2>
            <Field label="Ονοματεπώνυμο ενήλικου κατόχου λογαριασμού">
              <input value={guardianName} onChange={e => setGuardianName(e.target.value)} autoComplete="name" className={inputClass} />
            </Field>
            <Field label="Email">
              <input value={email} onChange={e => setEmail(e.target.value)} type="email" autoComplete="email" className={inputClass} />
            </Field>
            <Field label="Κωδικός (τουλάχιστον 12 χαρακτήρες)">
              <input value={password} onChange={e => setPassword(e.target.value)} type="password" autoComplete="new-password" className={inputClass} />
            </Field>
            <Field label="Επιβεβαίωση κωδικού">
              <input value={confirmPassword} onChange={e => setConfirmPassword(e.target.value)} type="password" autoComplete="new-password" className={inputClass} />
            </Field>
          </section>

          <section className="space-y-4 border-t border-slate-100 pt-5">
            <h2 className="font-semibold text-slate-900">Πρώτο προφίλ: ο ενήλικος που εγγράφεται</h2>
            <Field label="Ονοματεπώνυμο ασθενή">
              <input value={patientName} onChange={e => setPatientName(e.target.value)} className={inputClass} />
            </Field>
            <Field label="Ημερομηνία γέννησης">
              <input value={birthDate} onChange={e => setBirthDate(e.target.value)} type="date" max={todayLocal()} className={inputClass} />
            </Field>
            {birthDate && (minor ? (
              <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
                Για παιδί, ο γονέας ή κηδεμόνας πρέπει πρώτα να συνδεθεί στον δικό του λογαριασμό και να προσθέσει το παιδικό προφίλ δωρεάν.
              </div>
            ) : (
              <div>
                <p className="mb-2 text-sm text-slate-600">Δωρεάν δοκιμή 7 ημερών και μετά μηνιαία χρέωση ανά ενήλικο προφίλ</p>
                <div className="grid grid-cols-2 gap-3">
                  <PlanButton selected={plan === 'basic'} onClick={() => setPlan('basic')} title="Βασικό" price="€10 / μήνα" detail="Παρακολούθηση θερμοκρασίας" />
                  <PlanButton selected={plan === 'bp'} onClick={() => setPlan('bp')} title="Με πίεση" price="€15 / μήνα" detail="Μετρήσεις και πίεσης" />
                </div>
                <p className="mt-2 text-xs leading-5 text-slate-500">Η δοκιμή ξεκινά με την εγγραφή. Για αυτόματη συνέχιση μετά τις 7 ημέρες, πρόσθεσε κάρτα από τον πίνακα ελέγχου. Κάθε παιδικό προφίλ είναι δωρεάν.</p>
              </div>
            ))}
            <Field label="ΑΜΚΑ (προαιρετικό — μπορεί να προστεθεί αργότερα)">
              <input value={amka} onChange={e => setAmka(e.target.value.replace(/\D/g, '').slice(0, 11))} inputMode="numeric" autoComplete="off" className={inputClass} />
            </Field>
            <p className="text-xs leading-5 text-slate-500">Ο ΑΜΚΑ δεν εμφανίζεται στην αλυσίδα blockchain. Η πρόσβαση νοσοκομείου παραμένει κλειστή μέχρι να ενεργοποιηθούν και να επαληθευτούν οι σχετικές συγκαταθέσεις.</p>
          </section>

          {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
          <button onClick={submit} disabled={busy} className="w-full rounded-xl bg-slate-900 px-4 py-3 font-semibold text-white hover:bg-slate-700 disabled:opacity-50">
            {busy ? 'Δημιουργία λογαριασμού…' : 'Δημιουργία λογαριασμού'}
          </button>
          <p className="text-center text-sm text-slate-500">Έχεις λογαριασμό; <Link href="/login" className="font-semibold text-cyan-800 underline">Σύνδεση</Link></p>
        </div>
      </div>
    </main>
  );
}

const inputClass = 'w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm focus:border-cyan-700 focus:outline-none focus:ring-2 focus:ring-cyan-100';

function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label className="block text-sm font-medium text-slate-700">{label}<span className="mt-1.5 block">{children}</span></label>;
}

function PlanButton({ selected, onClick, title, price, detail }: { selected: boolean; onClick: () => void; title: string; price: string; detail: string }) {
  return <button type="button" onClick={onClick} className={`rounded-xl border p-3 text-left ${selected ? 'border-cyan-700 bg-cyan-50 ring-1 ring-cyan-700' : 'border-slate-200 hover:border-slate-400'}`}>
    <span className="block font-semibold text-slate-900">{title}</span><span className="mt-1 block text-lg font-bold text-cyan-900">{price}</span><span className="mt-1 block text-xs text-slate-500">{detail}</span>
  </button>;
}
