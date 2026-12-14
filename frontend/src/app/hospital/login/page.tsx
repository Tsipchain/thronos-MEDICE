'use client';

import Link from 'next/link';
import { FormEvent, useState } from 'react';
import { useRouter } from 'next/navigation';
import { hospitalLogin, setHospitalToken } from '@/lib/hospitalApi';

export default function HospitalLoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const session = await hospitalLogin(email, password);
      setHospitalToken();
      router.replace(session.password_reset_required ? '/hospital/change-password' : session.staff.role === 'admin' ? '/hospital/admin' : session.staff.is_department_supervisor ? '/hospital/department' : '/hospital/worklist');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Η σύνδεση απέτυχε.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="min-h-screen bg-slate-100 px-4 py-10">
      <div className="mx-auto max-w-md">
        <Link href="/hospital" className="text-sm font-semibold text-cyan-900">← Συνεργασία νοσοκομείων</Link>
        <section className="mt-5 rounded-2xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8">
          <p className="text-sm font-semibold uppercase tracking-wider text-cyan-800">ThronomedICE · προσωπικό</p>
          <h1 className="mt-2 text-2xl font-bold text-slate-950">Σύνδεση νοσηλευτικού προσωπικού</h1>
          <p className="mt-3 text-sm leading-6 text-slate-600">Χρησιμοποίησε τον ατομικό λογαριασμό που έχει εκδώσει ο διαχειριστής του νοσοκομείου.</p>
          <form onSubmit={submit} className="mt-6 space-y-4">
            <label className="block text-sm font-medium text-slate-800">Email
              <input autoComplete="username" type="email" required value={email} onChange={event => setEmail(event.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2.5" />
            </label>
            <label className="block text-sm font-medium text-slate-800">Κωδικός
              <input autoComplete="current-password" type="password" required value={password} onChange={event => setPassword(event.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2.5" />
            </label>
            {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-800">{error}</p>}
            <button disabled={busy} className="w-full rounded-lg bg-slate-900 px-4 py-3 font-semibold text-white disabled:opacity-60">{busy ? 'Σύνδεση…' : 'Σύνδεση'}</button>
          </form>
          <p className="mt-5 text-xs leading-5 text-slate-500">Η συνεδρία φυλάσσεται σε HttpOnly cookie και δεν είναι προσβάσιμη από JavaScript της σελίδας. Για πρόσβαση σε στοιχεία ασθενή απαιτούνται ενεργός λογαριασμός και συγκατάθεση επιβεβαιωμένη στο blockchain.</p>
        </section>
      </div>
    </main>
  );
}
