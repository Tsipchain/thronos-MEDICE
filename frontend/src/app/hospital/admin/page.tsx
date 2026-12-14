'use client';

import Link from 'next/link';
import { FormEvent, useCallback, useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  bulkProvisionHospitalStaff,
  cancelHospitalShiftPlan,
  clearHospitalSession,
  createHospitalShiftPlan,
  deactivateHospitalStaff,
  endHospitalShift,
  getHospitalActiveShifts,
  getHospitalAdminDashboardStats,
  getHospitalMe,
  getHospitalShiftPlans,
  getHospitalToken,
  getManagedHospitalStaff,
  provisionHospitalStaff,
  HospitalActiveShift,
  HospitalAdminDashboardStats,
  HospitalShiftPlan,
  InitialHospitalCredential,
  ManagedHospitalStaff,
  resetHospitalStaffPassword,
  startHospitalShiftPlan,
} from '@/lib/hospitalApi';

function localDateTime(hoursFromNow: number): string {
  const date = new Date(Date.now() + hoursFromNow * 60 * 60 * 1000);
  date.setMinutes(0, 0, 0);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

function displayDate(value: string | null): string {
  return value ? new Date(value).toLocaleString('el-GR') : 'Δεν έχει συνδεθεί ακόμη';
}

function roleLabel(role: string): string {
  return role === 'doctor' ? 'Γιατρός' : role === 'admin' ? 'Διαχειριστής' : 'Νοσηλευτής';
}

function normalizeRole(value: string): 'nurse' | 'doctor' | null {
  const role = value.trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  if (role === 'nurse' || role.startsWith('νοσηλευ')) return 'nurse';
  if (role === 'doctor' || role === 'ιατρος' || role === 'γιατρος') return 'doctor';
  return null;
}

function parseLine(line: string, delimiter: string): string[] {
  const cells: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < line.length; i += 1) {
    const character = line[i];
    if (character === '"' && quoted && line[i + 1] === '"') {
      cell += '"';
      i += 1;
    } else if (character === '"') {
      quoted = !quoted;
    } else if (character === delimiter && !quoted) {
      cells.push(cell.trim());
      cell = '';
    } else {
      cell += character;
    }
  }
  cells.push(cell.trim());
  return cells;
}

function parseRoster(value: string): { staff: Array<{ name: string; email: string; role: 'nurse' | 'doctor'; ward?: string }>; errors: string[] } {
  const lines = value.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  if (!lines.length) return { staff: [], errors: [] };
  const first = lines[0];
  const delimiter = first.includes(';') ? ';' : first.includes('\t') ? '\t' : ',';
  const rows = lines.map(line => parseLine(line, delimiter));
  const firstRow = rows[0].map(cell => cell.toLowerCase());
  const hasHeader = firstRow.some(cell => /^(name|όνομα|ονοματεπώνυμο|full name)$/.test(cell)) || firstRow.some(cell => /^(email|work email|email εργασίας)$/.test(cell));
  const dataRows = hasHeader ? rows.slice(1) : rows;
  const offset = hasHeader ? 2 : 1;
  const staff: Array<{ name: string; email: string; role: 'nurse' | 'doctor'; ward?: string }> = [];
  const errors: string[] = [];
  const seen = new Set<string>();
  if (dataRows.length > 100) return { staff: [], errors: ['Το αρχείο ξεπερνά το όριο των 100 λογαριασμών ανά εισαγωγή.'] };
  dataRows.forEach((row, index) => {
    if (row.length < 3 || row.length > 4) {
      errors.push(`Γραμμή ${index + offset}: χρειάζονται 3 πεδία και προαιρετικά 4ο για τμήμα (όνομα, email, ρόλος, τμήμα).`);
      return;
    }
    const [name, rawEmail, rawRole, rawWard] = row;
    const email = rawEmail.toLowerCase();
    const role = normalizeRole(rawRole);
    if (name.length < 2 || name.length > 150) errors.push(`Γραμμή ${index + offset}: έλεγξε το ονοματεπώνυμο.`);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) errors.push(`Γραμμή ${index + offset}: έλεγξε το υπηρεσιακό email.`);
    if (!role) errors.push(`Γραμμή ${index + offset}: ο ρόλος πρέπει να είναι nurse/doctor ή Νοσηλευτής/Γιατρός.`);
    if (rawWard && rawWard.length > 100) errors.push(`Γραμμή ${index + offset}: το τμήμα πρέπει να είναι έως 100 χαρακτήρες.`);
    if (seen.has(email)) errors.push(`Γραμμή ${index + offset}: το email υπάρχει ήδη στο αρχείο.`);
    seen.add(email);
    if (name.length >= 2 && name.length <= 150 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) && role) {
      if (!rawWard || rawWard.length <= 100) staff.push({ name, email, role, ...(rawWard ? { ward: rawWard } : {}) });
    }
  });
  return { staff, errors };
}

function errorStatus(error: unknown): number | undefined {
  return typeof error === 'object' && error !== null && 'status' in error
    ? Number((error as { status?: number }).status)
    : undefined;
}

type ChartSlice = { label: string; value: number; color: string };

function DonutChart({ title, slices }: { title: string; slices: ChartSlice[] }) {
  const total = slices.reduce((sum, item) => sum + item.value, 0);
  let cursor = 0;
  const stops = slices.filter(item => item.value > 0).map(item => {
    const start = cursor;
    cursor += item.value / Math.max(total, 1) * 100;
    return `${item.color} ${start}% ${cursor}%`;
  });
  return <article className="rounded-xl border border-slate-200 bg-white p-4">
    <h3 className="text-sm font-semibold text-slate-900">{title}</h3>
    <div className="mt-3 flex flex-wrap items-center gap-4">
      <div aria-label={`${title}: ${total} συνολικά`} role="img" className="grid h-28 w-28 shrink-0 place-items-center rounded-full" style={{ background: total ? `conic-gradient(${stops.join(', ')})` : '#e2e8f0' }}>
        <div className="grid h-[4.25rem] w-[4.25rem] place-items-center rounded-full bg-white text-lg font-bold text-slate-900">{total}</div>
      </div>
      <ul className="space-y-1.5 text-xs text-slate-700">{slices.map(item => <li key={item.label} className="flex items-center gap-2"><span aria-hidden="true" className="h-2.5 w-2.5 rounded-sm" style={{ backgroundColor: item.color }} />{item.label}: <strong>{item.value}</strong></li>)}</ul>
    </div>
  </article>;
}

export default function HospitalAdminPage() {
  const router = useRouter();
  const [adminName, setAdminName] = useState('');
  const [hospitalName, setHospitalName] = useState('');
  const [staff, setStaff] = useState<ManagedHospitalStaff[]>([]);
  const [activeShifts, setActiveShifts] = useState<HospitalActiveShift[]>([]);
  const [plans, setPlans] = useState<HospitalShiftPlan[]>([]);
  const [stats, setStats] = useState<HospitalAdminDashboardStats | null>(null);
  const [rosterText, setRosterText] = useState('');
  const [credentials, setCredentials] = useState<InitialHospitalCredential[]>([]);
  const [supervisorName, setSupervisorName] = useState('');
  const [supervisorEmail, setSupervisorEmail] = useState('');
  const [supervisorWard, setSupervisorWard] = useState('');
  const [supervisorCredential, setSupervisorCredential] = useState<{
    name: string; email: string; initial_password: string; ward: string;
  } | null>(null);
  const [copied, setCopied] = useState(false);
  const [responsibleStaffId, setResponsibleStaffId] = useState('');
  const [ward, setWard] = useState('');
  const [startsAt, setStartsAt] = useState(() => localDateTime(1));
  const [endsAt, setEndsAt] = useState(() => localDateTime(9));
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const parsedRoster = useMemo(() => parseRoster(rosterText), [rosterText]);
  const clinicalStaff = useMemo(() => staff.filter(member => member.is_active && (member.role === 'nurse' || member.role === 'doctor')), [staff]);

  const refresh = useCallback(async () => {
    const [roster, currentShifts, shiftPlans, dashboard] = await Promise.all([
      getManagedHospitalStaff(), getHospitalActiveShifts(), getHospitalShiftPlans(), getHospitalAdminDashboardStats(),
    ]);
    setStaff(roster);
    setActiveShifts(currentShifts);
    setPlans(shiftPlans);
    setStats(dashboard);
  }, []);

  useEffect(() => {
    if (!getHospitalToken()) { router.replace('/hospital/login'); return; }
    void (async () => {
      try {
        const current = await getHospitalMe();
        if (current.role !== 'admin') { router.replace('/hospital/worklist'); return; }
        setAdminName(current.name);
        setHospitalName(current.hospital_name || `Νοσοκομείο ${current.hospital_id}`);
        await refresh();
      } catch (reason) {
        if (errorStatus(reason) === 401) {
          clearHospitalSession();
          router.replace('/hospital/login');
        } else {
          setError(reason instanceof Error ? reason.message : 'Δεν φορτώθηκε η διαχείριση νοσοκομείου.');
        }
      }
    })();
  }, [refresh, router]);

  async function importStaff(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(''); setMessage(''); setCopied(false);
    if (parsedRoster.errors.length || parsedRoster.staff.length === 0) {
      setError(parsedRoster.errors[0] || 'Πρόσθεσε τουλάχιστον ένα έγκυρο μέλος προσωπικού.');
      return;
    }
    setBusy(true);
    try {
      const result = await bulkProvisionHospitalStaff(parsedRoster.staff);
      setCredentials(result.staff);
      setRosterText('');
      setMessage(`Δημιουργήθηκαν ${result.created} ατομικοί λογαριασμοί. Οι προσωρινοί κωδικοί εμφανίζονται μία φορά παρακάτω.`);
      await refresh();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Η εισαγωγή προσωπικού απέτυχε.');
    } finally { setBusy(false); }
  }

  async function addSupervisor(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(''); setMessage(''); setBusy(true);
    try {
      const created = await provisionHospitalStaff({
        name: supervisorName, email: supervisorEmail,
        role: 'nurse', ward: supervisorWard, is_department_supervisor: true,
      });
      setSupervisorCredential({
        name: created.name, email: created.email, initial_password: created.initial_password,
        ward: created.ward || supervisorWard,
      });
      setSupervisorName(''); setSupervisorEmail('');
      setMessage(`Ο λογαριασμός προϊσταμένης για το τμήμα ${supervisorWard} δημιουργήθηκε. Ο προσωρινός κωδικός εμφανίζεται μία φορά παρακάτω.`);
      setSupervisorWard('');
      await refresh();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Δεν δημιουργήθηκε ο λογαριασμός προϊσταμένης.');
    } finally { setBusy(false); }
  }

  async function scheduleShift(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(''); setMessage(''); setBusy(true);
    try {
      await createHospitalShiftPlan({
        responsible_staff_id: Number(responsibleStaffId), ward: ward.trim(),
        starts_at: new Date(startsAt).toISOString(), ends_at: new Date(endsAt).toISOString(),
      });
      setMessage('Η βάρδια προγραμματίστηκε. Η έναρξη της πραγματικής βάρδιας θα καταγραφεί όταν ενεργοποιηθεί.');
      setWard('');
      await refresh();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Δεν δημιουργήθηκε η προγραμματισμένη βάρδια.');
    } finally { setBusy(false); }
  }

  async function runAction(action: () => Promise<unknown>, success: string) {
    setError(''); setMessage(''); setBusy(true);
    try { await action(); await refresh(); setMessage(success); }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'Η ενέργεια απέτυχε.'); }
    finally { setBusy(false); }
  }

  async function resetPassword(member: ManagedHospitalStaff) {
    setError(''); setMessage(''); setBusy(true); setCopied(false);
    try {
      const result = await resetHospitalStaffPassword(member.id);
      setCredentials([{ id: result.staff_id, name: result.name, email: result.email, role: member.role === 'doctor' ? 'doctor' : 'nurse', initial_password: result.initial_password, password_reset_required: true }]);
      setMessage(`Δημιουργήθηκε νέος προσωρινός κωδικός για τον/την ${result.name}.`);
      await refresh();
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Δεν έγινε επαναφορά κωδικού.'); }
    finally { setBusy(false); }
  }

  async function copyCredentials() {
    const value = credentials.map(item => `${item.name}\t${item.email}\t${roleLabel(item.role)}\t${item.initial_password}`).join('\n');
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
    } catch {
      setError('Δεν ήταν διαθέσιμη η αντιγραφή. Επίλεξε χειροκίνητα τους κωδικούς και μοίρασέ τους από εγκεκριμένο ασφαλές κανάλι.');
    }
  }

  function signOut() {
    clearHospitalSession();
    router.replace('/hospital/login');
  }

  const importedEntries = parsedRoster.staff.length;

  return <main className="min-h-screen bg-slate-100">
    <header className="border-b border-slate-200 bg-white">
      <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-4 sm:px-6">
        <div><Link href="/hospital" className="font-bold text-slate-950">🏥 ThronomedICE</Link><p className="text-xs text-slate-500">Διαχείριση προσωπικού και βαρδιών · {hospitalName || 'Φόρτωση νοσοκομείου…'}</p></div>
        <div className="flex items-center gap-2 text-sm"><span className="hidden text-slate-600 sm:inline">{adminName}</span><Link href="/hospital" className="rounded-lg border border-slate-300 px-3 py-2 font-semibold text-slate-700">Πύλη νοσοκομείου</Link><button onClick={signOut} className="rounded-lg border border-slate-300 px-3 py-2 font-semibold text-slate-700">Έξοδος</button></div>
      </div>
    </header>

    <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6">
      <div className="mb-5 rounded-xl border-2 border-amber-300 bg-amber-50 p-4 text-sm leading-6 text-amber-950">
        <strong>Ελεγχόμενη διαχείριση.</strong> Εδώ καταχωρίζονται μόνο υπηρεσιακά στοιχεία προσωπικού και πρόγραμμα βαρδιών. Μην εισάγεις ΑΜΚΑ, στοιχεία ασθενών ή κλινικό αρχείο. Η εισαγωγή δεδομένων από HIS/EMR δεν είναι ενεργή· παραμένει πίσω από την εγκεκριμένη διασύνδεση και τη συγκατάθεση ασθενούς.
      </div>
      {(error || message) && <div role={error ? 'alert' : 'status'} className={`mb-4 rounded-lg p-3 text-sm ${error ? 'bg-red-50 text-red-800' : 'bg-emerald-50 text-emerald-900'}`}>{error || message}</div>}

      <section className="mb-5 rounded-2xl border border-cyan-200 bg-white p-5 shadow-sm">
        <h2 className="text-lg font-bold text-slate-950">Ορισμός προϊσταμένης τμήματος</h2>
        <p className="mt-1 text-sm leading-6 text-slate-600">Ο λογαριασμός παραμένει νοσηλευτικός και αποκτά επιπλέον δικαιώματα μόνο για το δηλωμένο τμήμα: δημιουργία νοσηλευτών και οργάνωση βαρδιών.</p>
        <form onSubmit={addSupervisor} className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <label className="text-sm font-medium text-slate-700">Ονοματεπώνυμο<input required minLength={2} maxLength={150} value={supervisorName} onChange={event => setSupervisorName(event.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2.5" /></label>
          <label className="text-sm font-medium text-slate-700">Υπηρεσιακό email<input required type="email" value={supervisorEmail} onChange={event => setSupervisorEmail(event.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2.5" /></label>
          <label className="text-sm font-medium text-slate-700">Τμήμα<input required maxLength={100} value={supervisorWard} onChange={event => setSupervisorWard(event.target.value)} placeholder="π.χ. Παθολογική" className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2.5" /></label>
          <button disabled={busy} className="self-end rounded-lg bg-cyan-900 px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-50">Δημιουργία προϊσταμένης</button>
        </form>
        {supervisorCredential && <div className="mt-4 rounded-xl border-2 border-amber-300 bg-amber-50 p-4">
          <div className="flex flex-wrap items-start justify-between gap-3"><div><h3 className="font-bold text-amber-950">Προσωρινός κωδικός προϊσταμένης · εμφανίζεται μία φορά</h3><p className="mt-1 text-xs text-amber-900">{supervisorCredential.name} · {supervisorCredential.email} · {supervisorCredential.ward}</p></div><button onClick={() => void navigator.clipboard.writeText(`${supervisorCredential.email}\t${supervisorCredential.initial_password}`).catch(() => setError('Η αντιγραφή δεν είναι διαθέσιμη. Επίλεξε χειροκίνητα τον κωδικό και παράδωσέ τον από εγκεκριμένο ασφαλές κανάλι.'))} className="rounded-lg border border-amber-500 bg-white px-3 py-2 text-xs font-semibold text-amber-950">Αντιγραφή</button></div>
          <p className="mt-3 break-all rounded-lg border border-amber-200 bg-white p-3 font-mono text-sm text-slate-900">{supervisorCredential.initial_password}</p>
          <p className="mt-2 text-xs leading-5 text-amber-900">Παράδωσέ τον από εγκεκριμένο ασφαλές κανάλι. Η προϊσταμένη θα τον αλλάξει στην πρώτη σύνδεση.</p>
          <button onClick={() => setSupervisorCredential(null)} className="mt-2 text-xs font-semibold text-amber-950 underline">Κλείσιμο εμφάνισης κωδικού</button>
        </div>}
      </section>

      {stats && <section className="mb-5 rounded-2xl border border-slate-200 bg-slate-50 p-4 sm:p-5">
        <div className="flex flex-wrap items-end justify-between gap-2"><div><h2 className="text-xl font-bold text-slate-950">Συγκεντρωτική εικόνα διοίκησης</h2><p className="mt-1 text-sm text-slate-600">Αριθμοί για λειτουργική εποπτεία· χωρίς ονόματα, ΑΜΚΑ ή μετρήσεις ασθενών.</p></div><span className="text-xs font-medium text-slate-500">Ανανέωση μαζί με τον πίνακα</span></div>
        <div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
          {[
            ['Ενεργό προσωπικό', Object.values(stats.active_staff_by_role).reduce((sum, count) => sum + count, 0)],
            ['Ενεργές βάρδιες', stats.shift_status_counts.active || 0],
            ['Προγραμματισμένες βάρδιες', stats.planned_shift_status_counts.scheduled || 0],
            ['Ανοικτές παρατηρήσεις', stats.visible_alert_status_counts.open || 0],
            ['Διαθέσιμες κλίνες', stats.beds_by_ward.reduce((sum, item) => sum + item.available, 0)],
          ].map(([label, value]) => <article key={label} className="rounded-xl border border-slate-200 bg-white p-4"><p className="text-sm text-slate-500">{label}</p><p className="mt-1 text-2xl font-bold text-slate-950">{value}</p></article>)}
        </div>
        <div className="mt-3 grid gap-3 lg:grid-cols-2 xl:grid-cols-4">
          <DonutChart title="Προσωπικό ανά ρόλο" slices={[
            { label: 'Διαχειριστές', value: stats.active_staff_by_role.admin || 0, color: '#0f766e' },
            { label: 'Νοσηλευτές', value: stats.active_staff_by_role.nurse || 0, color: '#0891b2' },
            { label: 'Γιατροί', value: stats.active_staff_by_role.doctor || 0, color: '#6366f1' },
          ]} />
          <DonutChart title="Κατάσταση προγράμματος βαρδιών" slices={[
            { label: 'Προγραμματισμένες', value: stats.planned_shift_status_counts.scheduled || 0, color: '#0891b2' },
            { label: 'Σε εξέλιξη', value: stats.planned_shift_status_counts.started || 0, color: '#16a34a' },
            { label: 'Ολοκληρωμένες', value: stats.planned_shift_status_counts.completed || 0, color: '#6366f1' },
            { label: 'Ακυρωμένες', value: stats.planned_shift_status_counts.cancelled || 0, color: '#94a3b8' },
          ]} />
          <DonutChart title="Κατάσταση ενεργών παρατηρήσεων" slices={[
            { label: 'Ανοικτές', value: stats.visible_alert_status_counts.open || 0, color: '#dc2626' },
            { label: 'Σε αναγνώριση', value: stats.visible_alert_status_counts.acknowledged || 0, color: '#f59e0b' },
            { label: 'Επιλυμένες', value: stats.visible_alert_status_counts.resolved || 0, color: '#16a34a' },
          ]} />
          <DonutChart title="Κατάσταση διαθέσιμων κλινών" slices={[
            { label: 'Κατειλημμένες', value: stats.beds_by_ward.reduce((sum, item) => sum + item.occupied, 0), color: '#f59e0b' },
            { label: 'Διαθέσιμες', value: stats.beds_by_ward.reduce((sum, item) => sum + item.available, 0), color: '#0f766e' },
          ]} />
        </div>
        {stats.beds_by_ward.length > 0 && <div className="mt-3 flex flex-wrap gap-2">{stats.beds_by_ward.map(item => <span key={item.ward} className="rounded-full border border-slate-200 bg-white px-3 py-1 text-xs text-slate-700">{item.ward}: {item.occupied}/{item.total} κατειλημμένες</span>)}</div>}
        <p className="mt-3 text-xs leading-5 text-slate-500">Ασθενείς με ενεργή, επιβεβαιωμένη συγκατάθεση: {stats.patients_with_confirmed_access}. Αυτός είναι συγκεντρωτικός αριθμός· η προβολή ιατρικών στοιχείων γίνεται μόνο από εξουσιοδοτημένο κλινικό προσωπικό.</p>
      </section>}

      <div className="grid gap-5 xl:grid-cols-[1fr_1.2fr]">
        <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <h1 className="text-xl font-bold text-slate-950">Μαζική καταχώριση προσωπικού</h1>
          <p className="mt-1 text-sm leading-6 text-slate-600">Κάνε επικόλληση με ονοματεπώνυμο, υπηρεσιακό email, ρόλο και προαιρετικά τμήμα. Δεκτοί ρόλοι: Νοσηλευτής ή Γιατρός. Έως 100 λογαριασμοί ανά εισαγωγή.</p>
          <p className="mt-3 rounded-lg bg-slate-50 p-3 font-mono text-xs leading-5 text-slate-700">Ονοματεπώνυμο;email;ρόλος;τμήμα<br/>Ελένη Παπαδοπούλου;eleni@example.gr;nurse;Παθολογική<br/>Νίκος Γεωργίου;nikos@example.gr;doctor;Καρδιολογική</p>
          <form onSubmit={importStaff} className="mt-4">
            <label htmlFor="staff-roster" className="mb-2 block text-sm font-semibold text-slate-800">Λίστα προσωπικού</label>
            <textarea id="staff-roster" value={rosterText} onChange={event => setRosterText(event.target.value)} rows={8} maxLength={50000} placeholder="Ονοματεπώνυμο;email;ρόλος;τμήμα" className="w-full rounded-lg border border-slate-300 px-3 py-3 font-mono text-sm" />
            {rosterText.trim() && <div className="mt-2 rounded-lg bg-slate-50 p-3 text-xs text-slate-700"><p>Έτοιμες εγγραφές: {importedEntries}{parsedRoster.errors.length ? ` · Σφάλματα: ${parsedRoster.errors.length}` : ''}</p>{parsedRoster.errors.length > 0 && <ul className="mt-1 list-disc pl-5 text-red-700">{parsedRoster.errors.slice(0, 5).map((item, index) => <li key={`${index}-${item}`}>{item}</li>)}</ul>}</div>}
            <button disabled={busy || !importedEntries || parsedRoster.errors.length > 0} className="mt-3 rounded-lg bg-slate-900 px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-50">{busy ? 'Επεξεργασία…' : `Δημιουργία ${importedEntries || ''} λογαριασμών`}</button>
          </form>
          {credentials.length > 0 && <div className="mt-5 rounded-xl border-2 border-amber-300 bg-amber-50 p-4">
            <div className="flex flex-wrap items-start justify-between gap-3"><div><h2 className="font-bold text-amber-950">Προσωρινοί κωδικοί, εμφανίζονται μία φορά</h2><p className="mt-1 text-xs leading-5 text-amber-900">Μοίρασε κάθε κωδικό από εγκεκριμένο ασφαλές κανάλι. Τα μέλη πρέπει να αλλάξουν κωδικό στην πρώτη σύνδεση. Μην αποθηκεύσεις το αρχείο ή τους κωδικούς σε κοινόχρηστο φάκελο.</p></div><button onClick={() => void copyCredentials()} className="rounded-lg border border-amber-500 bg-white px-3 py-2 text-xs font-semibold text-amber-950">{copied ? 'Αντιγράφηκαν' : 'Αντιγραφή λίστας'}</button></div>
            <div className="mt-3 overflow-x-auto rounded-lg border border-amber-200 bg-white"><table className="w-full min-w-[620px] text-left text-xs"><thead className="bg-amber-100 text-amber-950"><tr><th className="p-2">Όνομα</th><th className="p-2">Email</th><th className="p-2">Ρόλος</th><th className="p-2">Προσωρινός κωδικός</th></tr></thead><tbody className="divide-y divide-amber-100">{credentials.map(item => <tr key={item.id}><td className="p-2">{item.name}</td><td className="p-2">{item.email}</td><td className="p-2">{roleLabel(item.role)}</td><td className="p-2 font-mono">{item.initial_password}</td></tr>)}</tbody></table></div>
            <button onClick={() => { setCredentials([]); setCopied(false); }} className="mt-3 text-xs font-semibold text-amber-950 underline">Κλείσιμο εμφάνισης κωδικών</button>
          </div>}
        </section>

        <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <h2 className="text-xl font-bold text-slate-950">Προγραμματισμός βάρδιας</h2>
          <p className="mt-1 text-sm leading-6 text-slate-600">Διάλεξε ενεργό νοσηλευτή ή γιατρό, τμήμα και χρονικό διάστημα. Το σύστημα αποτρέπει επικαλυπτόμενες προγραμματισμένες βάρδιες για το ίδιο μέλος προσωπικού.</p>
          <form onSubmit={scheduleShift} className="mt-4 grid gap-3 sm:grid-cols-2">
            <label className="text-sm font-medium text-slate-700 sm:col-span-2">Υπεύθυνος βάρδιας<select required value={responsibleStaffId} onChange={event => setResponsibleStaffId(event.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5"><option value="">Επίλεξε προσωπικό</option>{clinicalStaff.map(member => <option key={member.id} value={member.id}>{member.name} · {roleLabel(member.role)}</option>)}</select></label>
            <label className="text-sm font-medium text-slate-700 sm:col-span-2">Τμήμα / πτέρυγα<input required maxLength={100} value={ward} onChange={event => setWard(event.target.value)} placeholder="π.χ. Παθολογική" className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2.5" /></label>
            <label className="text-sm font-medium text-slate-700">Έναρξη<input required type="datetime-local" value={startsAt} onChange={event => setStartsAt(event.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2.5" /></label>
            <label className="text-sm font-medium text-slate-700">Λήξη<input required type="datetime-local" value={endsAt} onChange={event => setEndsAt(event.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2.5" /></label>
            <button disabled={busy || !clinicalStaff.length} className="rounded-lg bg-cyan-900 px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-50 sm:col-span-2">Καταχώριση προγράμματος</button>
          </form>
          {!clinicalStaff.length && <p className="mt-2 text-xs text-amber-800">Πρόσθεσε πρώτα προσωπικό για να προγραμματίσεις βάρδια.</p>}
        </section>
      </div>

      <section className="mt-5 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="flex flex-wrap items-end justify-between gap-2"><div><h2 className="text-lg font-bold text-slate-950">Προγραμματισμένες βάρδιες</h2><p className="mt-1 text-sm text-slate-600">Η έναρξη καταγράφει τον πραγματικό χρόνο και δημιουργεί την ενεργή ανάθεση ευθύνης.</p></div><span className="text-xs text-slate-500">{plans.filter(plan => plan.status === 'scheduled').length} προγραμματισμένες</span></div>
        {plans.length === 0 ? <p className="mt-4 rounded-lg bg-slate-50 p-4 text-sm text-slate-600">Δεν έχουν καταχωριστεί βάρδιες.</p> : <div className="mt-4 overflow-x-auto rounded-lg border border-slate-200"><table className="w-full min-w-[850px] text-left text-sm"><thead className="bg-slate-50 text-xs text-slate-500"><tr><th className="p-3">Υπεύθυνος</th><th className="p-3">Τμήμα</th><th className="p-3">Έναρξη</th><th className="p-3">Λήξη</th><th className="p-3">Κατάσταση</th><th className="p-3">Ενέργεια</th></tr></thead><tbody className="divide-y divide-slate-100">{plans.map(plan => <tr key={plan.id}><td className="p-3"><span className="font-semibold text-slate-900">{plan.responsible_staff_name}</span><span className="block text-xs text-slate-500">{roleLabel(plan.responsible_staff_role)}</span></td><td className="p-3">{plan.ward}</td><td className="whitespace-nowrap p-3">{displayDate(plan.starts_at)}</td><td className="whitespace-nowrap p-3">{displayDate(plan.ends_at)}</td><td className="p-3">{plan.status === 'scheduled' ? 'Προγραμματισμένη' : plan.status === 'started' ? 'Σε εξέλιξη' : plan.status === 'completed' ? 'Ολοκληρώθηκε' : 'Ακυρώθηκε'}</td><td className="p-3"><div className="flex gap-2">{plan.status === 'scheduled' && <><button disabled={busy} onClick={() => void runAction(() => startHospitalShiftPlan(plan.id), 'Η βάρδια ξεκίνησε και ο υπεύθυνος καταγράφηκε.')} className="rounded-md bg-cyan-900 px-2.5 py-1.5 text-xs font-semibold text-white disabled:opacity-50">Έναρξη τώρα</button><button disabled={busy} onClick={() => window.confirm('Να ακυρωθεί η προγραμματισμένη βάρδια;') && void runAction(() => cancelHospitalShiftPlan(plan.id), 'Η βάρδια ακυρώθηκε.')} className="rounded-md border border-slate-300 px-2.5 py-1.5 text-xs font-semibold text-slate-700 disabled:opacity-50">Ακύρωση</button></>}</div></td></tr>)}</tbody></table></div>}
      </section>

      <section className="mt-5 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="flex flex-wrap items-end justify-between gap-2"><div><h2 className="text-lg font-bold text-slate-950">Ενεργές βάρδιες</h2><p className="mt-1 text-sm text-slate-600">Κλείσιμο βάρδιας αποδεσμεύει τις ενεργές αναθέσεις ασθενών, κρατώντας το ιστορικό ενεργειών.</p></div><span className="text-xs text-slate-500">{activeShifts.length} ενεργές</span></div>
        {activeShifts.length === 0 ? <p className="mt-4 rounded-lg bg-slate-50 p-4 text-sm text-slate-600">Δεν υπάρχει ενεργή βάρδια.</p> : <div className="mt-4 grid gap-3 md:grid-cols-2 xl:grid-cols-3">{activeShifts.map(shift => <article key={shift.id} className="rounded-xl border border-emerald-200 bg-emerald-50/50 p-4"><h3 className="font-semibold text-slate-950">{shift.responsible_staff_name}</h3><p className="mt-1 text-sm text-slate-600">{roleLabel(shift.responsible_staff_role)} · από {displayDate(shift.started_at)}</p><p className="mt-1 text-xs text-slate-500">Ενεργές αναθέσεις: {shift.assigned_patient_count}</p><button disabled={busy} onClick={() => window.confirm('Να κλείσει η βάρδια και να αποδεσμευτούν οι ενεργές αναθέσεις;') && void runAction(() => endHospitalShift(shift.id), 'Η βάρδια έκλεισε.')} className="mt-3 rounded-lg border border-red-300 bg-white px-3 py-2 text-xs font-semibold text-red-800 disabled:opacity-50">Κλείσιμο βάρδιας</button></article>)}</div>}
      </section>

      <section className="mt-5 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="flex flex-wrap items-end justify-between gap-2"><div><h2 className="text-lg font-bold text-slate-950">Κατάλογος προσωπικού</h2><p className="mt-1 text-sm text-slate-600">Οι λογαριασμοί είναι ατομικοί. Η πρώτη σύνδεση απαιτεί αλλαγή προσωρινού κωδικού.</p></div><span className="text-xs text-slate-500">{staff.filter(member => member.is_active).length} ενεργοί · {staff.length} συνολικά</span></div>
        {staff.length === 0 ? <p className="mt-4 rounded-lg bg-slate-50 p-4 text-sm text-slate-600">Δεν έχει καταχωριστεί προσωπικό.</p> : <div className="mt-4 overflow-x-auto rounded-lg border border-slate-200"><table className="w-full min-w-[850px] text-left text-sm"><thead className="bg-slate-50 text-xs text-slate-500"><tr><th className="p-3">Όνομα</th><th className="p-3">Υπηρεσιακό email</th><th className="p-3">Ρόλος / τμήμα</th><th className="p-3">Κατάσταση</th><th className="p-3">Τελευταία σύνδεση</th><th className="p-3">Ενέργειες</th></tr></thead><tbody className="divide-y divide-slate-100">{staff.map(member => { const hasActiveShift = activeShifts.some(shift => shift.responsible_staff_id === member.id); const hasPlannedShift = plans.some(plan => plan.responsible_staff_id === member.id && plan.status === 'scheduled'); return <tr key={member.id}><td className="p-3 font-semibold text-slate-900">{member.name}</td><td className="p-3">{member.email}</td><td className="p-3">{roleLabel(member.role)}{member.is_department_supervisor ? ' · Προϊσταμένη' : ''}{member.ward ? <span className="block text-xs text-slate-500">{member.ward}</span> : null}</td><td className="p-3">{!member.is_active ? 'Ανενεργός' : member.password_reset_required ? 'Αναμονή πρώτης αλλαγής κωδικού' : 'Ενεργός'}</td><td className="p-3">{displayDate(member.last_login_at)}</td><td className="p-3"><div className="flex flex-wrap gap-2">{member.is_active && member.role !== 'admin' && <><button disabled={busy || hasActiveShift} onClick={() => void resetPassword(member)} className="rounded-md border border-slate-300 px-2.5 py-1.5 text-xs font-semibold text-slate-700 disabled:opacity-40">Νέος προσωρινός κωδικός</button><button disabled={busy || hasActiveShift || hasPlannedShift} onClick={() => window.confirm(`Να απενεργοποιηθεί ο λογαριασμός ${member.name};`) && void runAction(() => deactivateHospitalStaff(member.id), 'Ο λογαριασμός απενεργοποιήθηκε.')} className="rounded-md border border-red-200 px-2.5 py-1.5 text-xs font-semibold text-red-800 disabled:opacity-40">Απενεργοποίηση</button></>}</div></td></tr>; })}</tbody></table></div>}
      </section>
    </div>
  </main>;
}
