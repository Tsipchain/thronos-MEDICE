'use client';

import Link from 'next/link';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { clearSession, login, setActivePatient } from '@/lib/api';

export default function LoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [response, setResponse] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const submit = async () => {
    setError('');
    setBusy(true);
    try {
      clearSession();
      const data = await login(email.trim(), password);
      localStorage.setItem('medice_access_token', data.access_token);
      localStorage.setItem('medice_guardian', JSON.stringify({ id: data.guardian_id, name: data.name, email: data.email }));
      setResponse(data);
      if (data.patients.length === 1) await choosePatient(data, data.patients[0]);
    } catch (reason: any) {
      setError(reason?.message || 'Δεν ολοκληρώθηκε η σύνδεση.');
    } finally {
      setBusy(false);
    }
  };

  const choosePatient = async (data: any, patient: any) => {
    try {
      await setActivePatient(data.guardian_id, patient.id);
      localStorage.setItem('medice_patient', JSON.stringify(patient));
      router.replace('/dashboard');
    } catch (reason: any) {
      setError(reason?.message || 'Δεν επιλέχθηκε το προφίλ ασθενή.');
    }
  };

  if (response?.patients?.length > 1) return (
    <main className="min-h-screen bg-slate-50 px-4 py-12">
      <div className="mx-auto max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
        <p className="text-sm font-semibold uppercase tracking-widest text-cyan-800">ThronomedICE</p>
        <h1 className="mt-2 text-2xl font-bold text-slate-950">Επίλεξε προφίλ</h1>
        <p className="mt-1 text-sm text-slate-500">Καλώς ήρθες, {response.name}.</p>
        <div className="mt-5 space-y-3">
          {response.patients.map((patient: any) => <button key={patient.id} onClick={() => choosePatient(response, patient)} className="w-full rounded-xl border border-slate-200 p-4 text-left hover:border-cyan-700 hover:bg-cyan-50">
            <span className="block font-semibold text-slate-900">{patient.name}</span>
            <span className="mt-1 block text-sm text-slate-500">{patient.billing?.status === 'free_minor' ? 'Ανήλικος · δωρεάν' : patient.subscription === 'bp' ? '€15/μήνα · με πίεση' : '€10/μήνα · βασικό'}</span>
          </button>)}
        </div>
        {error && <p role="alert" className="mt-4 text-sm text-red-700">{error}</p>}
      </div>
    </main>
  );

  return (
    <main className="min-h-screen bg-slate-50 px-4 py-12">
      <div className="mx-auto max-w-md">
        <Link href="/" className="text-sm font-semibold text-slate-500 hover:text-slate-900">← ThronomedICE</Link>
        <div className="mb-6 mt-5">
          <p className="text-sm font-semibold uppercase tracking-widest text-cyan-800">Ασφαλής σύνδεση</p>
          <h1 className="mt-2 text-3xl font-bold text-slate-950">Καλώς ήρθες ξανά</h1>
        </div>
        <div className="space-y-4 rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
          <label className="block text-sm font-medium text-slate-700">Email<input value={email} onChange={e => setEmail(e.target.value)} type="email" autoComplete="email" className={inputClass} /></label>
          <label className="block text-sm font-medium text-slate-700">Κωδικός<input value={password} onChange={e => setPassword(e.target.value)} type="password" autoComplete="current-password" onKeyDown={e => e.key === 'Enter' && submit()} className={inputClass} /></label>
          {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
          <button onClick={submit} disabled={busy || !email || !password} className="w-full rounded-xl bg-slate-900 px-4 py-3 font-semibold text-white hover:bg-slate-700 disabled:opacity-50">{busy ? 'Σύνδεση…' : 'Σύνδεση'}</button>
          <p className="text-center text-sm text-slate-500">Νέος χρήστης; <Link href="/register" className="font-semibold text-cyan-800 underline">Δημιουργία λογαριασμού</Link></p>
        </div>
      </div>
    </main>
  );
}

const inputClass = 'mt-1.5 block w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm focus:border-cyan-700 focus:outline-none focus:ring-2 focus:ring-cyan-100';
