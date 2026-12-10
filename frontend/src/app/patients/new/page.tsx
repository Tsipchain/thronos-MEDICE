'use client';

import Link from 'next/link';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { createPatient, setActivePatient } from '@/lib/api';

function under18(value: string) {
  if (!value) return false;
  const dob = new Date(`${value}T00:00:00`);
  const now = new Date();
  let age = now.getFullYear() - dob.getFullYear();
  if (now.getMonth() < dob.getMonth() || (now.getMonth() === dob.getMonth() && now.getDate() < dob.getDate())) age--;
  return age < 18;
}

function todayLocal() {
  const today = new Date();
  return `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
}

export default function NewPatientPage() {
  const router = useRouter();
  const [name, setName] = useState('');
  const [birthDate, setBirthDate] = useState('');
  const [plan, setPlan] = useState<'basic' | 'bp'>('basic');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const save = async () => {
    setError('');
    if (!name.trim() || !birthDate) { setError('Συμπλήρωσε όνομα και ημερομηνία γέννησης.'); return; }
    setBusy(true);
    try {
      const created = await createPatient({ name: name.trim(), birth_date: birthDate, subscription: under18(birthDate) ? 'basic' : plan, country: 'GR' });
      const guardian = JSON.parse(localStorage.getItem('medice_guardian') || 'null');
      if (guardian?.id) await setActivePatient(guardian.id, created.id);
      localStorage.setItem('medice_patient', JSON.stringify(created));
      router.replace('/dashboard');
    } catch (reason: any) {
      setError(reason?.message || 'Δεν προστέθηκε το προφίλ.');
    } finally { setBusy(false); }
  };

  const minor = under18(birthDate);
  return <main className="min-h-screen bg-slate-50 px-4 py-10"><div className="mx-auto max-w-lg">
    <Link href="/dashboard" className="text-sm font-semibold text-slate-500">← Πίσω στο προφίλ</Link>
    <h1 className="mt-5 text-3xl font-bold text-slate-950">Προσθήκη ασθενή</h1>
    <p className="mt-2 text-slate-600">Το νέο προφίλ συνδέεται με τον λογαριασμό σου και μπορεί να χρησιμοποιηθεί ανεξάρτητα από νοσοκομείο.</p>
    <div className="mt-6 space-y-5 rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
      <label className="block text-sm font-medium text-slate-700">Ονοματεπώνυμο<input value={name} onChange={e => setName(e.target.value)} className={inputClass} /></label>
      <label className="block text-sm font-medium text-slate-700">Ημερομηνία γέννησης<input value={birthDate} onChange={e => setBirthDate(e.target.value)} type="date" max={todayLocal()} className={inputClass} /></label>
      {birthDate && (minor ? <p className="rounded-xl bg-emerald-50 p-4 text-sm text-emerald-900">Ανήλικος ασθενής · δωρεάν. Για κοινοποίηση στο νοσοκομείο απαιτείται συγκατάθεση κηδεμόνα.</p> : <div>
        <p className="mb-2 text-sm text-slate-600">Μηνιαίο πρόγραμμα</p><div className="grid grid-cols-2 gap-3">
          <button onClick={() => setPlan('basic')} className={`rounded-xl border p-3 text-left ${plan === 'basic' ? 'border-cyan-700 bg-cyan-50' : 'border-slate-200'}`}><b>Βασικό</b><span className="mt-1 block text-lg font-bold">€10/μήνα</span></button>
          <button onClick={() => setPlan('bp')} className={`rounded-xl border p-3 text-left ${plan === 'bp' ? 'border-cyan-700 bg-cyan-50' : 'border-slate-200'}`}><b>Με πίεση</b><span className="mt-1 block text-lg font-bold">€15/μήνα</span></button>
        </div><p className="mt-2 text-xs leading-5 text-slate-500">Η δοκιμή των 7 ημερών είναι μία ανά λογαριασμό. Αν προστεθεί ενήλικο προφίλ όσο διαρκεί, λήγει μαζί με την ίδια δοκιμή· μετά απαιτείται μηνιαία συνδρομή για κάθε ενήλικο.</p></div>)}
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      <button onClick={save} disabled={busy} className="w-full rounded-xl bg-slate-900 px-4 py-3 font-semibold text-white disabled:opacity-50">{busy ? 'Προσθήκη…' : 'Προσθήκη προφίλ'}</button>
    </div>
  </div></main>;
}

const inputClass = 'mt-1.5 block w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm';
