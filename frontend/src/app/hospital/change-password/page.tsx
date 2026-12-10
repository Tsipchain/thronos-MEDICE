'use client';

import Link from 'next/link';
import { FormEvent, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { changeHospitalPassword, getHospitalToken, setHospitalToken } from '@/lib/hospitalApi';

export default function HospitalChangePasswordPage() {
  const router = useRouter();
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [repeatPassword, setRepeatPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!getHospitalToken()) router.replace('/hospital/login');
  }, [router]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');
    if (newPassword !== repeatPassword) {
      setError('Οι δύο νέοι κωδικοί δεν ταιριάζουν.');
      return;
    }
    setBusy(true);
    try {
      const result = await changeHospitalPassword(currentPassword, newPassword);
      setHospitalToken(result.access_token);
      router.replace('/hospital/worklist');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Δεν ήταν δυνατή η αλλαγή κωδικού.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="min-h-screen bg-slate-100 px-4 py-10">
      <div className="mx-auto max-w-md">
        <Link href="/hospital" className="text-sm font-semibold text-cyan-900">← ThronomedICE</Link>
        <section className="mt-5 rounded-2xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8">
          <p className="text-sm font-semibold uppercase tracking-wider text-cyan-800">Απαιτείται αλλαγή κωδικού</p>
          <h1 className="mt-2 text-2xl font-bold text-slate-950">Προσωπικός κωδικός</h1>
          <p className="mt-3 text-sm leading-6 text-slate-600">Ο αρχικός κωδικός δεν δίνει πρόσβαση στη λίστα εργασίας. Όρισε νέο κωδικό τουλάχιστον 12 χαρακτήρων.</p>
          <form onSubmit={submit} className="mt-6 space-y-4">
            <label className="block text-sm font-medium text-slate-800">Αρχικός κωδικός<input required type="password" autoComplete="current-password" value={currentPassword} onChange={event => setCurrentPassword(event.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2.5" /></label>
            <label className="block text-sm font-medium text-slate-800">Νέος κωδικός<input required type="password" minLength={12} autoComplete="new-password" value={newPassword} onChange={event => setNewPassword(event.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2.5" /></label>
            <label className="block text-sm font-medium text-slate-800">Επανάληψη νέου κωδικού<input required type="password" minLength={12} autoComplete="new-password" value={repeatPassword} onChange={event => setRepeatPassword(event.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2.5" /></label>
            {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-800">{error}</p>}
            <button disabled={busy} className="w-full rounded-lg bg-slate-900 px-4 py-3 font-semibold text-white disabled:opacity-60">{busy ? 'Αποθήκευση…' : 'Αλλαγή και συνέχεια'}</button>
          </form>
        </section>
      </div>
    </main>
  );
}
