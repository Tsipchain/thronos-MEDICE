'use client';

import Link from 'next/link';
import { FormEvent, useCallback, useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  bulkProvisionHospitalStaff,
  cancelHospitalShiftPlan,
  clearHospitalSession,
  createHospitalShiftPlan,
  endHospitalShift,
  getHospitalActiveShifts,
  getHospitalMe,
  getHospitalShiftPlans,
  getHospitalToken,
  getManagedHospitalStaff,
  HospitalActiveShift,
  HospitalShiftPlan,
  HospitalStaff,
  InitialHospitalCredential,
  ManagedHospitalStaff,
  startHospitalShiftPlan,
} from '@/lib/hospitalApi';

function dateTime(hours: number): string {
  const date = new Date(Date.now() + hours * 60 * 60 * 1000);
  date.setMinutes(0, 0, 0);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

function displayDate(value: string): string {
  return new Date(value).toLocaleString('el-GR');
}

export default function HospitalDepartmentPage() {
  const router = useRouter();
  const [staff, setStaff] = useState<HospitalStaff | null>(null);
  const [roster, setRoster] = useState<ManagedHospitalStaff[]>([]);
  const [plans, setPlans] = useState<HospitalShiftPlan[]>([]);
  const [activeShifts, setActiveShifts] = useState<HospitalActiveShift[]>([]);
  const [credentials, setCredentials] = useState<InitialHospitalCredential[]>([]);
  const [nurseName, setNurseName] = useState('');
  const [nurseEmail, setNurseEmail] = useState('');
  const [responsibleId, setResponsibleId] = useState('');
  const [startsAt, setStartsAt] = useState(() => dateTime(1));
  const [endsAt, setEndsAt] = useState(() => dateTime(9));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  const refresh = useCallback(async () => {
    const current = await getHospitalMe();
    if (current.role === 'admin') { router.replace('/hospital/admin'); return; }
    if (!current.is_department_supervisor || !current.ward) { router.replace('/hospital/worklist'); return; }
    const [nextRoster, nextPlans, nextActive] = await Promise.all([
      getManagedHospitalStaff(), getHospitalShiftPlans(), getHospitalActiveShifts(),
    ]);
    setStaff(current);
    setRoster(nextRoster);
    setPlans(nextPlans);
    setActiveShifts(nextActive);
  }, [router]);

  useEffect(() => {
    if (!getHospitalToken()) { router.replace('/hospital/login'); return; }
    void refresh().catch(reason => {
      setError(reason instanceof Error ? reason.message : 'Δεν φορτώθηκε το τμήμα.');
    });
  }, [refresh, router]);

  const nurses = useMemo(() => roster.filter(member => member.is_active && member.role === 'nurse' && !member.is_department_supervisor), [roster]);

  async function createNurse(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!staff?.ward) return;
    setError(''); setMessage(''); setBusy(true); setCredentials([]);
    try {
      const result = await bulkProvisionHospitalStaff([{ name: nurseName.trim(), email: nurseEmail.trim(), role: 'nurse', ward: staff.ward }]);
      setCredentials(result.staff);
      setNurseName(''); setNurseEmail('');
      setMessage('Ο λογαριασμός δημιουργήθηκε για το τμήμα. Ο προσωρινός κωδικός εμφανίζεται μία φορά.');
      await refresh();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Δεν δημιουργήθηκε ο λογαριασμός.');
    } finally { setBusy(false); }
  }

  async function scheduleShift(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!staff?.ward) return;
    setError(''); setMessage(''); setBusy(true);
    try {
      await createHospitalShiftPlan({
        responsible_staff_id: Number(responsibleId), ward: staff.ward,
        starts_at: new Date(startsAt).toISOString(), ends_at: new Date(endsAt).toISOString(),
      });
      setResponsibleId('');
      setMessage('Η βάρδια προγραμματίστηκε για το τμήμα. Η έναρξη θα καταγράψει τον πραγματικό χρόνο.');
      await refresh();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Δεν προγραμματίστηκε η βάρδια.');
    } finally { setBusy(false); }
  }

  async function act(action: () => Promise<unknown>, success: string) {
    setError(''); setMessage(''); setBusy(true);
    try { await action(); await refresh(); setMessage(success); }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'Η ενέργεια απέτυχε.'); }
    finally { setBusy(false); }
  }

  function signOut() {
    clearHospitalSession();
    router.replace('/hospital/login');
  }

  return <main className="min-h-screen bg-slate-100">
    <header className="border-b border-slate-200 bg-white">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-4 sm:px-6">
        <div><Link href="/hospital" className="font-bold text-slate-950">🏥 ThronomedICE</Link><p className="text-xs text-slate-500">Προϊσταμένη τμήματος · {staff?.ward || 'Φόρτωση τμήματος…'}</p></div>
        <div className="flex items-center gap-2 text-sm"><Link href="/hospital/worklist" className="rounded-lg bg-cyan-900 px-3 py-2 font-semibold text-white">Νοσηλευτικό PWA</Link><button onClick={signOut} className="rounded-lg border border-slate-300 px-3 py-2 font-semibold text-slate-700">Έξοδος</button></div>
      </div>
    </header>
    <div className="mx-auto max-w-6xl px-4 py-6 sm:px-6">
      <div className="mb-5 rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm leading-6 text-amber-950"><strong>Δικαιώματα τμήματος.</strong> Μπορείς να καταχωρίζεις νοσηλευτές και βάρδιες μόνο για το {staff?.ward || 'τμήμα σου'}. Δεν μπορείς να δημιουργήσεις διαχειριστή, γιατρό ή άλλη προϊσταμένη. Τα στοιχεία ασθενών παραμένουν πίσω από ατομική σύνδεση και επιβεβαιωμένη συγκατάθεση.</div>
      {(error || message) && <div role={error ? 'alert' : 'status'} className={`mb-4 rounded-lg p-3 text-sm ${error ? 'bg-red-50 text-red-800' : 'bg-emerald-50 text-emerald-900'}`}>{error || message}</div>}
      <div className="grid gap-5 lg:grid-cols-2">
        <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <h1 className="text-xl font-bold text-slate-950">Νοσηλευτές τμήματος</h1>
          <p className="mt-1 text-sm text-slate-600">Κάθε νοσηλευτής έχει δικό του λογαριασμό και αλλάζει τον προσωρινό κωδικό στην πρώτη σύνδεση.</p>
          <form onSubmit={createNurse} className="mt-4 grid gap-3">
            <label className="text-sm font-medium text-slate-700">Ονοματεπώνυμο<input required minLength={2} maxLength={150} value={nurseName} onChange={event => setNurseName(event.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2.5" /></label>
            <label className="text-sm font-medium text-slate-700">Υπηρεσιακό email<input required type="email" maxLength={254} value={nurseEmail} onChange={event => setNurseEmail(event.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2.5" /></label>
            <button disabled={busy || !staff?.ward} className="rounded-lg bg-slate-900 px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-50">Δημιουργία νοσηλευτή</button>
          </form>
          {credentials.length > 0 && <div className="mt-4 rounded-xl border-2 border-amber-300 bg-amber-50 p-4"><h2 className="font-semibold text-amber-950">Προσωρινός κωδικός · εμφανίζεται μία φορά</h2>{credentials.map(item => <p key={item.id} className="mt-2 break-all font-mono text-sm">{item.email} · {item.initial_password}</p>)}<p className="mt-2 text-xs leading-5 text-amber-900">Μοιράσου τον από εγκεκριμένο ασφαλές κανάλι και κλείσε την εμφάνιση αφού τον παραδώσεις.</p><button onClick={() => setCredentials([])} className="mt-2 text-xs font-semibold underline">Κλείσιμο</button></div>}
          <div className="mt-5 divide-y divide-slate-100 rounded-xl border border-slate-200">{roster.length === 0 ? <p className="p-4 text-sm text-slate-500">Δεν έχουν καταχωριστεί μέλη προσωπικού.</p> : roster.map(member => <div key={member.id} className="flex items-center justify-between gap-3 p-3"><div><p className="font-semibold text-slate-900">{member.name}{member.is_department_supervisor ? ' · Προϊσταμένη' : ''}</p><p className="text-xs text-slate-500">{member.email}</p></div><span className={`text-xs ${member.is_active ? 'text-emerald-800' : 'text-slate-400'}`}>{member.is_active ? member.password_reset_required ? 'Αναμονή αλλαγής κωδικού' : 'Ενεργός' : 'Ανενεργός'}</span></div>)}</div>
        </section>
        <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <h2 className="text-xl font-bold text-slate-950">Πρόγραμμα βαρδιών</h2>
          <p className="mt-1 text-sm text-slate-600">Ανάθεσε υπεύθυνο νοσηλευτή και ώρα. Η ενεργή βάρδια μπορεί να συνδεθεί με ασθενείς από το νοσηλευτικό PWA.</p>
          <form onSubmit={scheduleShift} className="mt-4 grid gap-3">
            <label className="text-sm font-medium text-slate-700">Υπεύθυνος νοσηλευτής<select required value={responsibleId} onChange={event => setResponsibleId(event.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5"><option value="">Επίλεξε νοσηλευτή</option>{nurses.map(nurse => <option key={nurse.id} value={nurse.id}>{nurse.name}</option>)}</select></label>
            <label className="text-sm font-medium text-slate-700">Έναρξη<input required type="datetime-local" value={startsAt} onChange={event => setStartsAt(event.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2.5" /></label>
            <label className="text-sm font-medium text-slate-700">Λήξη<input required type="datetime-local" value={endsAt} onChange={event => setEndsAt(event.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2.5" /></label>
            <button disabled={busy || nurses.length === 0} className="rounded-lg bg-cyan-900 px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-50">Προγραμματισμός βάρδιας</button>
          </form>
          {nurses.length === 0 && <p className="mt-2 text-xs text-amber-800">Πρόσθεσε πρώτα νοσηλευτές στο τμήμα.</p>}
        </section>
      </div>
      <section className="mt-5 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <h2 className="text-lg font-bold text-slate-950">Προγραμματισμένες βάρδιες</h2>
        {plans.length === 0 ? <p className="mt-3 rounded-lg bg-slate-50 p-4 text-sm text-slate-500">Δεν έχουν καταχωριστεί βάρδιες.</p> : <div className="mt-3 overflow-x-auto rounded-lg border border-slate-200"><table className="w-full min-w-[700px] text-left text-sm"><thead className="bg-slate-50 text-xs text-slate-500"><tr><th className="p-3">Νοσηλευτής</th><th className="p-3">Έναρξη</th><th className="p-3">Λήξη</th><th className="p-3">Κατάσταση</th><th className="p-3">Ενέργεια</th></tr></thead><tbody className="divide-y divide-slate-100">{plans.map(plan => <tr key={plan.id}><td className="p-3 font-semibold">{plan.responsible_staff_name}</td><td className="whitespace-nowrap p-3">{displayDate(plan.starts_at)}</td><td className="whitespace-nowrap p-3">{displayDate(plan.ends_at)}</td><td className="p-3">{plan.status === 'scheduled' ? 'Προγραμματισμένη' : plan.status === 'started' ? 'Σε εξέλιξη' : plan.status === 'completed' ? 'Ολοκληρώθηκε' : 'Ακυρώθηκε'}</td><td className="p-3"><div className="flex gap-2">{plan.status === 'scheduled' && <><button disabled={busy} onClick={() => void act(() => startHospitalShiftPlan(plan.id), 'Η βάρδια ξεκίνησε.')} className="rounded-md bg-cyan-900 px-2.5 py-1.5 text-xs font-semibold text-white disabled:opacity-50">Έναρξη τώρα</button><button disabled={busy} onClick={() => void act(() => cancelHospitalShiftPlan(plan.id), 'Η βάρδια ακυρώθηκε.')} className="rounded-md border border-slate-300 px-2.5 py-1.5 text-xs font-semibold disabled:opacity-50">Ακύρωση</button></>}</div></td></tr>)}</tbody></table></div>}
      </section>
      <section className="mt-5 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <h2 className="text-lg font-bold text-slate-950">Ενεργές βάρδιες</h2>
        {activeShifts.length === 0 ? <p className="mt-3 text-sm text-slate-500">Δεν υπάρχει ενεργή βάρδια στο τμήμα.</p> : <div className="mt-3 grid gap-3 md:grid-cols-2">{activeShifts.map(shift => <article key={shift.id} className="rounded-xl border border-emerald-200 bg-emerald-50 p-4"><h3 className="font-semibold">{shift.responsible_staff_name}</h3><p className="mt-1 text-sm text-slate-600">Έναρξη {displayDate(shift.started_at)} · {shift.assigned_patient_count} αναθέσεις ασθενών</p><button disabled={busy} onClick={() => window.confirm('Να κλείσει η βάρδια και να αποδεσμευτούν οι ενεργές αναθέσεις;') && void act(() => endHospitalShift(shift.id), 'Η βάρδια έκλεισε και οι αναθέσεις αποδεσμεύτηκαν.')} className="mt-3 rounded-lg border border-red-300 bg-white px-3 py-2 text-xs font-semibold text-red-800 disabled:opacity-50">Κλείσιμο βάρδιας</button></article>)}</div>}
      </section>
    </div>
  </main>;
}
