'use client';

import Link from 'next/link';
import useSWR from 'swr';
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { getPatientPlan, getPatientPreferences, savePatientHealthId, updatePatientPreferences } from '@/lib/api';

export default function PreferencesPage() {
  const router = useRouter();
  const [patient, setPatient] = useState<any>(null);
  const [language, setLanguage] = useState('el');
  const [environment, setEnvironment] = useState<'no_preference' | 'quiet' | 'near_nursing_station'>('no_preference');
  const [mobility, setMobility] = useState(false);
  const [interpreter, setInterpreter] = useState(false);
  const [interpreterLanguage, setInterpreterLanguage] = useState('el');
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const [healthId, setHealthId] = useState('');
  const [healthIdStatus, setHealthIdStatus] = useState('');
  const [healthIdBusy, setHealthIdBusy] = useState(false);

  useEffect(() => {
    const raw = localStorage.getItem('medice_patient');
    if (!raw || !localStorage.getItem('medice_session_active')) { router.replace('/login'); return; }
    setPatient(JSON.parse(raw));
  }, [router]);

  const { data } = useSWR(patient?.id ? ['prefs', patient.id] : null, () => getPatientPreferences(patient.id));
  const { data: plan, mutate: refreshPlan } = useSWR(patient?.id ? ['patient-plan', patient.id] : null, () => getPatientPlan(patient.id));
  useEffect(() => {
    if (!data) return;
    setLanguage(data.language || 'el'); setEnvironment(data.preferred_environment || 'no_preference');
    setMobility(!!data.mobility_assistance); setInterpreter(!!data.interpreter_required);
    setInterpreterLanguage(data.interpreter_language || 'el');
  }, [data]);

  const save = async () => {
    setBusy(true); setStatus('');
    try {
      await updatePatientPreferences(patient.id, {
        language, preferred_environment: environment, mobility_assistance: mobility,
        interpreter_required: interpreter, interpreter_language: interpreter ? interpreterLanguage : null,
      });
      setStatus('Οι προτιμήσεις αποθηκεύτηκαν στο ιδιωτικό προφίλ. Κοινοποιούνται μόνο με ξεχωριστή συγκατάθεση.');
    } catch (error: any) { setStatus(error?.message || 'Δεν αποθηκεύτηκαν οι προτιμήσεις.'); }
    finally { setBusy(false); }
  };

  const saveHealthId = async () => {
    const normalized = healthId.replace(/\D/g, '');
    setHealthIdStatus('');
    if (normalized.length !== 11) {
      setHealthIdStatus('Ο ΑΜΚΑ πρέπει να έχει 11 ψηφία.');
      return;
    }
    setHealthIdBusy(true);
    try {
      await savePatientHealthId(patient.id, normalized);
      setHealthId('');
      await refreshPlan();
      setHealthIdStatus('Ο ΑΜΚΑ καταχωρίστηκε. Δεν αποθηκεύουμε τον πλήρη αριθμό.');
    } catch (error: any) {
      setHealthIdStatus(error?.message || 'Δεν καταχωρίστηκε ο ΑΜΚΑ. Έλεγξε τα ψηφία και δοκίμασε ξανά.');
    } finally { setHealthIdBusy(false); }
  };

  return <main className="min-h-screen bg-slate-50 px-4 py-9"><div className="mx-auto max-w-xl">
    <Link href="/dashboard" className="text-sm font-semibold text-slate-500">← Πίσω στο προφίλ</Link>
    <p className="mt-5 text-sm font-semibold uppercase tracking-widest text-cyan-800">Προσωπικό προφίλ</p>
    <h1 className="mt-2 text-3xl font-bold text-slate-950">Προτιμήσεις ασθενή</h1>
    <p className="mt-2 text-slate-600">{patient?.name || 'Ο ασθενής'} · Στοιχεία για υποστήριξη και άνεση κατά τη νοσηλεία.</p>
    <div className="mt-6 space-y-5 rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
      <label className="block text-sm font-medium text-slate-700">Γλώσσα επικοινωνίας<select value={language} onChange={e => setLanguage(e.target.value)} className={inputClass}><option value="el">Ελληνικά</option><option value="en">English</option></select></label>
      <fieldset><legend className="text-sm font-semibold text-slate-800">Περιβάλλον θαλάμου</legend><div className="mt-2 space-y-2">{[
        ['no_preference', 'Χωρίς ιδιαίτερη προτίμηση'], ['quiet', 'Ήσυχο περιβάλλον'], ['near_nursing_station', 'Κοντά στο νοσηλευτικό σταθμό'],
      ].map(([value, label]) => <label key={value} className="flex items-center gap-2 rounded-lg border border-slate-200 p-3 text-sm text-slate-700"><input type="radio" name="environment" checked={environment === value} onChange={() => setEnvironment(value as any)} />{label}</label>)}</div></fieldset>
      <Toggle checked={mobility} onChange={setMobility} label="Χρειάζεται βοήθεια μετακίνησης" />
      <Toggle checked={interpreter} onChange={setInterpreter} label="Χρειάζεται διερμηνέα" />
      {interpreter && <label className="block text-sm font-medium text-slate-700">Γλώσσα διερμηνείας<input value={interpreterLanguage} onChange={e => setInterpreterLanguage(e.target.value.slice(0, 3).toLowerCase())} placeholder="el" className={inputClass} /></label>}
      <div className="rounded-xl bg-slate-50 p-4 text-xs leading-5 text-slate-600">Οι προτιμήσεις παραμένουν ιδιωτικές. Για να τις δει συγκεκριμένο νοσοκομείο, απαιτείται ξεχωριστή συγκατάθεση.</div>
      <section className="rounded-xl border border-slate-200 p-4">
        <h2 className="font-semibold text-slate-900">Σύνδεση με νοσοκομείο</h2>
        <p className="mt-1 text-sm leading-6 text-slate-600">Ο ΑΜΚΑ είναι προαιρετικός και μπορεί να προστεθεί ή να αλλάξει αργότερα. Χρησιμοποιείται για αναζήτηση από συμβεβλημένο νοσοκομείο· από μόνος του δεν δίνει πρόσβαση.</p>
        <p className="mt-2 text-xs leading-5 text-slate-500">{plan?.has_health_id ? `Υπάρχει καταχωρισμένος ${plan.national_health_id_type === 'amka' ? 'ΑΜΚΑ' : 'αριθμός υγείας'}· ο αριθμός δεν εμφανίζεται εδώ.` : 'Δεν υπάρχει καταχωρισμένος ΑΜΚΑ.'} Κρατάμε μόνο keyed αποτύπωμα για αντιστοίχιση. Ο αριθμός δεν αποθηκεύεται ως απλό κείμενο ούτε γράφεται στο blockchain. Απαιτείται επίσης ξεχωριστή συγκατάθεση για το συγκεκριμένο νοσοκομείο και επιβεβαίωση της πρόσβασης.</p>
        <label className="mt-3 block text-sm font-medium text-slate-700">{plan?.has_health_id ? 'Νέος ΑΜΚΑ' : 'ΑΜΚΑ'}
          <input value={healthId} onChange={event => setHealthId(event.target.value.replace(/\D/g, '').slice(0, 11))} inputMode="numeric" autoComplete="off" maxLength={11} placeholder="11 ψηφία" className={inputClass} />
        </label>
        <button onClick={saveHealthId} disabled={healthIdBusy || healthId.length !== 11} className="mt-3 rounded-lg bg-cyan-900 px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-50">{healthIdBusy ? 'Αποθήκευση…' : plan?.has_health_id ? 'Αντικατάσταση ΑΜΚΑ' : 'Αποθήκευση ΑΜΚΑ'}</button>
        {healthIdStatus && <p role="status" className="mt-2 text-sm text-cyan-900">{healthIdStatus}</p>}
      </section>
      {status && <p role="status" className="text-sm text-cyan-900">{status}</p>}
      <button onClick={save} disabled={busy} className="w-full rounded-xl bg-slate-900 px-4 py-3 font-semibold text-white disabled:opacity-50">{busy ? 'Αποθήκευση…' : 'Αποθήκευση προτιμήσεων'}</button>
      <Link href="/consent" className="block text-center text-sm font-semibold text-cyan-800 underline">Διαχείριση συγκατάθεσης νοσοκομείου</Link>
    </div>
  </div></main>;
}

function Toggle({ checked, onChange, label }: { checked: boolean; onChange: (value: boolean) => void; label: string }) {
  return <label className="flex items-center gap-3 rounded-lg border border-slate-200 p-3 text-sm text-slate-700"><input type="checkbox" checked={checked} onChange={e => onChange(e.target.checked)} />{label}</label>;
}
const inputClass = 'mt-1.5 block w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm';
