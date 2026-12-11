'use client';

import Link from 'next/link';
import useSWR from 'swr';
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { getPatientPreferences, updatePatientPreferences } from '@/lib/api';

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

  useEffect(() => {
    const raw = localStorage.getItem('medice_patient');
    if (!raw || !localStorage.getItem('medice_session_active')) { router.replace('/login'); return; }
    setPatient(JSON.parse(raw));
  }, [router]);

  const { data } = useSWR(patient?.id ? ['prefs', patient.id] : null, () => getPatientPreferences(patient.id));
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
