'use client';

import Link from 'next/link';
import { FormEvent, useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  activatePlatformHospital,
  clearHospitalSession,
  createPlatformHospital,
  createPlatformHospitalAdmin,
  deactivatePlatformHospitalAdmin,
  getHospitalToken,
  getPlatformAdminMe,
  getPlatformAdminAudit,
  getPlatformHospitalAdmins,
  getPlatformHospitals,
  platformAdminLogin,
  PlatformAdmin,
  PlatformAuditEntry,
  PlatformHospital,
  PlatformHospitalAdmin,
  resetPlatformHospitalAdminPassword,
  setHospitalToken,
  suspendPlatformHospital,
} from '@/lib/hospitalApi';

type OneTimeCredential = { hospital: string; name: string; email: string; password: string; note: string };

function displayDate(value: string | null) {
  return value ? new Date(value).toLocaleString('el-GR') : '—';
}

function errorStatus(error: unknown): number | undefined {
  return typeof error === 'object' && error !== null && 'status' in error
    ? Number((error as { status?: number }).status)
    : undefined;
}

const auditLabels: Record<string, string> = {
  platform_admin_signed_in: 'Σύνδεση super admin',
  platform_hospital_list_viewed: 'Προβολή καταλόγου νοσοκομείων',
  platform_hospital_admins_viewed: 'Προβολή hospital admins',
  hospital_tenant_created_pending_activation: 'Δημιουργία tenant σε αναμονή',
  hospital_admin_provisioned: 'Δημιουργία hospital admin',
  hospital_admin_password_reset: 'Επαναφορά κωδικού hospital admin',
  hospital_admin_deactivated: 'Απενεργοποίηση hospital admin',
  hospital_activated_after_final_review_and_deposit: 'Ενεργοποίηση μετά από έλεγχο και προκαταβολή',
  hospital_suspended: 'Αναστολή πρόσβασης νοσοκομείου',
};

export default function PlatformAdminPage() {
  const router = useRouter();
  const [admin, setAdmin] = useState<PlatformAdmin | null>(null);
  const [hospitals, setHospitals] = useState<PlatformHospital[]>([]);
  const [audit, setAudit] = useState<PlatformAuditEntry[]>([]);
  const [hospitalAdmins, setHospitalAdmins] = useState<PlatformHospitalAdmin[]>([]);
  const [selectedHospital, setSelectedHospital] = useState<number | null>(null);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [hospitalName, setHospitalName] = useState('');
  const [country, setCountry] = useState('GR');
  const [contactEmail, setContactEmail] = useState('');
  const [contactPhone, setContactPhone] = useState('');
  const [firstAdminName, setFirstAdminName] = useState('');
  const [firstAdminEmail, setFirstAdminEmail] = useState('');
  const [verificationReference, setVerificationReference] = useState('');
  const [institutionVerified, setInstitutionVerified] = useState(false);
  const [representativeVerified, setRepresentativeVerified] = useState(false);
  const [newAdminName, setNewAdminName] = useState('');
  const [newAdminEmail, setNewAdminEmail] = useState('');
  const [newAdminReference, setNewAdminReference] = useState('');
  const [newAdminVerified, setNewAdminVerified] = useState(false);
  const [finalReviewCompleted, setFinalReviewCompleted] = useState(false);
  const [depositReceived, setDepositReceived] = useState(false);
  const [activationReference, setActivationReference] = useState('');
  const [suspensionReference, setSuspensionReference] = useState('');
  const [credentials, setCredentials] = useState<OneTimeCredential[]>([]);
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  const refresh = useCallback(async () => {
    const [rows, auditRows] = await Promise.all([getPlatformHospitals(), getPlatformAdminAudit()]);
    setHospitals(rows);
    setAudit(auditRows);
    setSelectedHospital(current => current && rows.some(row => row.id === current) ? current : rows[0]?.id ?? null);
  }, []);

  const refreshAdmins = useCallback(async (hospitalId: number) => {
    setHospitalAdmins(await getPlatformHospitalAdmins(hospitalId));
  }, []);

  useEffect(() => {
    if (!getHospitalToken()) return;
    void (async () => {
      try {
        setAdmin(await getPlatformAdminMe());
        await refresh();
      } catch (reason) {
        if (errorStatus(reason) === 401) clearHospitalSession();
        else setError(reason instanceof Error ? reason.message : 'Δεν φορτώθηκε ο πίνακας super admin.');
      }
    })();
  }, [refresh]);

  useEffect(() => {
    if (selectedHospital) void refreshAdmins(selectedHospital).catch(reason => {
      setError(reason instanceof Error ? reason.message : 'Δεν φορτώθηκαν οι διαχειριστές νοσοκομείου.');
    });
  }, [refreshAdmins, selectedHospital]);

  async function signIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true); setError('');
    try {
      await platformAdminLogin(email, password);
      setHospitalToken();
      setAdmin(await getPlatformAdminMe());
      await refresh();
      setPassword('');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Η σύνδεση απέτυχε.');
    } finally { setBusy(false); }
  }

  async function createHospital(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true); setError(''); setMessage(''); setCredentials([]); setCopied(false);
    try {
      const result = await createPlatformHospital({
        name: hospitalName.trim(), country: country.toUpperCase(), contact_email: contactEmail.trim(),
        contact_phone: contactPhone.trim() || undefined,
        first_admin_name: firstAdminName.trim(), first_admin_email: firstAdminEmail.trim(),
        verification_reference: verificationReference.trim(),
        institution_verified: institutionVerified, representative_verified: representativeVerified,
      });
      setCredentials([{
        hospital: result.hospital_name, name: result.hospital_admin.name,
        email: result.hospital_admin.email, password: result.hospital_admin.initial_password,
        note: result.credential_note,
      }]);
      setHospitalName(''); setContactEmail(''); setContactPhone(''); setFirstAdminName(''); setFirstAdminEmail('');
      setVerificationReference(''); setInstitutionVerified(false); setRepresentativeVerified(false);
      setMessage(`Δημιουργήθηκε ο χώρος «${result.hospital_name}» σε αναμονή τελικού ελέγχου και προκαταβολής.`);
      await refresh();
      setSelectedHospital(result.hospital_id);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Δεν δημιουργήθηκε ο χώρος νοσοκομείου.');
    } finally { setBusy(false); }
  }

  async function createHospitalAdmin(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedHospital) return;
    const hospital = hospitals.find(row => row.id === selectedHospital);
    if (!hospital) return;
    setBusy(true); setError(''); setMessage(''); setCredentials([]); setCopied(false);
    try {
      const result = await createPlatformHospitalAdmin(selectedHospital, {
        name: newAdminName.trim(), email: newAdminEmail.trim(),
        representative_verified: newAdminVerified, verification_reference: newAdminReference.trim(),
      });
      setCredentials([{
        hospital: hospital.name, name: result.name, email: result.email,
        password: result.initial_password, note: result.credential_note,
      }]);
      setMessage(`Δημιουργήθηκε λογαριασμός διαχειριστή για το ${hospital.name}.`);
      setNewAdminName(''); setNewAdminEmail(''); setNewAdminReference(''); setNewAdminVerified(false);
      await refreshAdmins(selectedHospital);
      await refresh();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Δεν δημιουργήθηκε ο λογαριασμός.');
    } finally { setBusy(false); }
  }

  async function activateHospital(hospital: PlatformHospital) {
    if (!finalReviewCompleted || !depositReceived || !activationReference.trim()) {
      setError('Για ενεργοποίηση απαιτούνται τελικός έλεγχος, επιβεβαίωση προκαταβολής και αναφορά ελέγχου.');
      return;
    }
    setBusy(true); setError(''); setMessage('');
    try {
      await activatePlatformHospital(hospital.id, {
        final_review_completed: true, deposit_received: true,
        verification_reference: activationReference.trim(),
      });
      setMessage(`Ο χώρος «${hospital.name}» ενεργοποιήθηκε μετά τον τελικό έλεγχο.`);
      setFinalReviewCompleted(false); setDepositReceived(false); setActivationReference('');
      await refresh();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Η ενεργοποίηση απέτυχε.');
    } finally { setBusy(false); }
  }

  async function suspendHospital(hospital: PlatformHospital) {
    if (!suspensionReference.trim() || !window.confirm(`Να ανασταλεί η πρόσβαση του ${hospital.name}; Οι νοσοκομειακοί λογαριασμοί δεν θα μπορούν να συνδεθούν.`)) return;
    setBusy(true); setError(''); setMessage('');
    try {
      await suspendPlatformHospital(hospital.id, suspensionReference.trim());
      setMessage(`Η πρόσβαση του «${hospital.name}» ανεστάλη.`);
      setSuspensionReference(''); await refresh();
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Η αναστολή απέτυχε.'); }
    finally { setBusy(false); }
  }

  async function resetHospitalAdminPassword(member: PlatformHospitalAdmin) {
    if (!selectedHospital) return;
    const hospital = hospitals.find(row => row.id === selectedHospital);
    if (!hospital) return;
    setBusy(true); setError(''); setMessage(''); setCredentials([]); setCopied(false);
    try {
      const result = await resetPlatformHospitalAdminPassword(selectedHospital, member.id);
      setCredentials([{ hospital: hospital.name, name: result.name, email: result.email, password: result.initial_password, note: result.credential_note }]);
      setMessage(`Εκδόθηκε νέος προσωρινός κωδικός για τον/την ${result.name}.`);
      await refreshAdmins(selectedHospital); await refresh();
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Η επαναφορά κωδικού απέτυχε.'); }
    finally { setBusy(false); }
  }

  async function deactivateHospitalAdmin(member: PlatformHospitalAdmin) {
    if (!selectedHospital || !window.confirm(`Να απενεργοποιηθεί ο λογαριασμός ${member.name};`)) return;
    setBusy(true); setError(''); setMessage('');
    try {
      await deactivatePlatformHospitalAdmin(selectedHospital, member.id);
      setMessage(`Ο λογαριασμός ${member.name} απενεργοποιήθηκε.`);
      await refreshAdmins(selectedHospital); await refresh();
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Η απενεργοποίηση απέτυχε.'); }
    finally { setBusy(false); }
  }

  async function copyCredential() {
    if (!credentials.length) return;
    try {
      await navigator.clipboard.writeText(credentials.map(item => `${item.hospital}\t${item.name}\t${item.email}\t${item.password}`).join('\n'));
      setCopied(true);
    } catch { setError('Δεν ήταν διαθέσιμη η αντιγραφή. Επίλεξε χειροκίνητα τον κωδικό και στείλ’ τον από εγκεκριμένο ασφαλές κανάλι.'); }
  }

  function signOut() { clearHospitalSession(); setAdmin(null); router.replace('/hospital/platform-admin'); }

  if (!admin) return <main className="min-h-screen bg-slate-100 px-4 py-10">
    <div className="mx-auto max-w-lg">
      <Link href="/hospital" className="text-sm font-semibold text-cyan-900">← ThronomedICE</Link>
      <section className="mt-5 rounded-2xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8">
        <p className="text-xs font-semibold uppercase tracking-widest text-cyan-800">ThronosLabs · control plane</p>
        <h1 className="mt-2 text-2xl font-bold text-slate-950">Super admin νοσοκομείων</h1>
        <p className="mt-3 text-sm leading-6 text-slate-600">Πρόσβαση μόνο σε νοσοκομειακούς χώρους, λογαριασμούς admin και κατάσταση ενεργοποίησης. Δεν εμφανίζονται στοιχεία ή ιατρικά αρχεία ασθενών.</p>
        <form onSubmit={signIn} className="mt-6 space-y-4">
          <label className="block text-sm font-medium text-slate-800">Υπηρεσιακό email<input autoComplete="username" type="email" required value={email} onChange={event => setEmail(event.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2.5" /></label>
          <label className="block text-sm font-medium text-slate-800">Κωδικός<input autoComplete="current-password" type="password" required value={password} onChange={event => setPassword(event.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2.5" /></label>
          {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-800">{error}</p>}
          <button disabled={busy} className="w-full rounded-lg bg-slate-900 px-4 py-3 font-semibold text-white disabled:opacity-60">{busy ? 'Σύνδεση…' : 'Σύνδεση super admin'}</button>
        </form>
      </section>
      <p className="mt-4 text-xs leading-5 text-slate-500">Ο λογαριασμός δημιουργείται από έμπιστο περιβάλλον με το `provision_platform_admin.py`. Η προεπιλεγμένη επίδειξη παραμένει συνθετική.</p>
    </div>
  </main>;

  const chosenHospital = hospitals.find(hospital => hospital.id === selectedHospital) || null;

  return <main className="min-h-screen bg-slate-100">
    <header className="border-b border-slate-200 bg-white"><div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-4 sm:px-6">
      <div><Link href="/hospital" className="font-bold text-slate-950">🏥 ThronomedICE</Link><p className="text-xs text-slate-500">ThronosLabs · super admin νοσοκομείων</p></div>
      <div className="flex items-center gap-2 text-sm"><span className="hidden text-slate-600 sm:inline">{admin.name}</span><Link href="/hospital/demo" className="rounded-lg border border-cyan-300 px-3 py-2 font-semibold text-cyan-900">Συνθετικό demo</Link><button onClick={signOut} className="rounded-lg border border-slate-300 px-3 py-2 font-semibold text-slate-700">Έξοδος</button></div>
    </div></header>

    <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6">
      <div className="mb-5 rounded-xl border-2 border-amber-300 bg-amber-50 p-4 text-sm leading-6 text-amber-950"><strong>Control plane, όχι κλινικό περιβάλλον.</strong> Δημιουργία tenant, τελικός έλεγχος και λογαριασμοί hospital admin μόνο. Δεν υπάρχει εισαγωγή αρχείων ασθενών ή πρόσβαση σε ιατρικό ιστορικό. Οι χώροι ξεκινούν ανενεργοί και ενεργοποιούνται μόνο μετά από τελικό έλεγχο και επιβεβαίωση προκαταβολής.</div>
      {(error || message) && <div role={error ? 'alert' : 'status'} className={`mb-4 rounded-lg p-3 text-sm ${error ? 'bg-red-50 text-red-800' : 'bg-emerald-50 text-emerald-900'}`}>{error || message}</div>}

      {credentials.length > 0 && <section className="mb-5 rounded-xl border-2 border-amber-400 bg-amber-50 p-4"><div className="flex flex-wrap items-start justify-between gap-3"><div><h2 className="font-bold text-amber-950">Προσωρινός κωδικός · εμφανίζεται μία φορά</h2><p className="mt-1 text-sm text-amber-900">{credentials[0].note}</p></div><button onClick={() => void copyCredential()} className="rounded-lg border border-amber-500 bg-white px-3 py-2 text-sm font-semibold text-amber-950">{copied ? 'Αντιγράφηκε' : 'Αντιγραφή'}</button></div><div className="mt-3 overflow-x-auto rounded-lg border border-amber-200 bg-white"><table className="w-full min-w-[600px] text-left text-sm"><thead className="bg-amber-100 text-amber-950"><tr><th className="p-2">Νοσοκομείο</th><th className="p-2">Όνομα</th><th className="p-2">Email</th><th className="p-2">Κωδικός</th></tr></thead><tbody><tr><td className="p-2">{credentials[0].hospital}</td><td className="p-2">{credentials[0].name}</td><td className="p-2">{credentials[0].email}</td><td className="p-2 font-mono">{credentials[0].password}</td></tr></tbody></table></div><button onClick={() => { setCredentials([]); setCopied(false); }} className="mt-3 text-xs font-semibold text-amber-950 underline">Κλείσιμο εμφάνισης κωδικού</button></section>}

      <div className="grid gap-5 xl:grid-cols-[1fr_1.2fr]">
        <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <h1 className="text-xl font-bold text-slate-950">Δημιουργία νοσοκομειακού χώρου</h1>
          <p className="mt-1 text-sm leading-6 text-slate-600">Δημιούργησε τον χώρο και τον πρώτο hospital admin μετά την επιβεβαίωση της ταυτότητας του ιδρύματος και της εξουσιοδότησης του εκπροσώπου. Ο χώρος θα περιμένει πριν δεχτεί σύνδεση.</p>
          <form onSubmit={createHospital} className="mt-4 grid gap-3 sm:grid-cols-2">
            <label className="text-sm font-medium text-slate-700 sm:col-span-2">Επίσημη ονομασία<input required minLength={3} value={hospitalName} onChange={event => setHospitalName(event.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2.5" /></label>
            <label className="text-sm font-medium text-slate-700">Χώρα<input required maxLength={2} value={country} onChange={event => setCountry(event.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2.5" /></label>
            <label className="text-sm font-medium text-slate-700">Τηλέφωνο επικοινωνίας<input value={contactPhone} onChange={event => setContactPhone(event.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2.5" /></label>
            <label className="text-sm font-medium text-slate-700 sm:col-span-2">Επιβεβαιωμένο υπηρεσιακό email ιδρύματος<input required type="email" value={contactEmail} onChange={event => setContactEmail(event.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2.5" /></label>
            <label className="text-sm font-medium text-slate-700">Όνομα πρώτου hospital admin<input required value={firstAdminName} onChange={event => setFirstAdminName(event.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2.5" /></label>
            <label className="text-sm font-medium text-slate-700">Υπηρεσιακό email admin<input required type="email" value={firstAdminEmail} onChange={event => setFirstAdminEmail(event.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2.5" /></label>
            <label className="text-sm font-medium text-slate-700 sm:col-span-2">Μη ευαίσθητη αναφορά ελέγχου<input required minLength={3} value={verificationReference} onChange={event => setVerificationReference(event.target.value)} placeholder="π.χ. DEMO-2026-001" className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2.5" /></label>
            <label className="flex gap-2 text-sm leading-5 text-slate-700 sm:col-span-2"><input type="checkbox" checked={institutionVerified} onChange={event => setInstitutionVerified(event.target.checked)} className="mt-1" />Επιβεβαίωσα την επίσημη ταυτότητα και το υπηρεσιακό στοιχείο επικοινωνίας του ιδρύματος.</label>
            <label className="flex gap-2 text-sm leading-5 text-slate-700 sm:col-span-2"><input type="checkbox" checked={representativeVerified} onChange={event => setRepresentativeVerified(event.target.checked)} className="mt-1" />Επιβεβαίωσα ότι ο πρώτος hospital admin έχει εξουσιοδοτηθεί από το ίδρυμα.</label>
            <button disabled={busy || !institutionVerified || !representativeVerified} className="rounded-lg bg-slate-900 px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-50 sm:col-span-2">{busy ? 'Δημιουργία…' : 'Δημιουργία σε αναμονή ελέγχου'}</button>
          </form>
        </section>

        <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="flex flex-wrap items-end justify-between gap-2"><div><h2 className="text-xl font-bold text-slate-950">Νοσοκομεία</h2><p className="mt-1 text-sm text-slate-600">Μόνο στοιχεία tenant, λογαριασμών admin και κατάστασης. Χωρίς δεδομένα ασθενών.</p></div><span className="text-xs text-slate-500">{hospitals.length} χώροι</span></div>
          {hospitals.length === 0 ? <p className="mt-4 rounded-lg bg-slate-50 p-4 text-sm text-slate-600">Δεν έχουν δημιουργηθεί νοσοκομειακοί χώροι.</p> : <div className="mt-4 space-y-3">{hospitals.map(hospital => <article key={hospital.id} className={`rounded-xl border p-4 ${hospital.is_active ? 'border-emerald-200 bg-emerald-50/40' : 'border-amber-200 bg-amber-50/50'}`}>
            <div className="flex flex-wrap items-start justify-between gap-2"><div><h3 className="font-semibold text-slate-950">{hospital.name}</h3><p className="mt-1 text-xs text-slate-600">{hospital.country} · {hospital.contact_email} · δημιουργήθηκε {displayDate(hospital.created_at)}</p><p className="mt-1 text-xs text-slate-600">{hospital.active_admin_count} ενεργοί admins · {hospital.active_staff_count} ενεργοί λογαριασμοί προσωπικού</p></div><span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${hospital.is_active ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-900'}`}>{hospital.is_active ? 'Ενεργό' : 'Αναμονή ελέγχου και προκαταβολής'}</span></div>
            <button onClick={() => setSelectedHospital(hospital.id)} className={`mt-3 rounded-lg border px-3 py-2 text-xs font-semibold ${selectedHospital === hospital.id ? 'border-cyan-800 bg-cyan-900 text-white' : 'border-slate-300 bg-white text-slate-700'}`}>Διαχείριση admin</button>
            {!hospital.is_active ? <div className="mt-4 rounded-lg border border-amber-200 bg-white p-3"><h4 className="text-sm font-semibold text-slate-900">Τελικός έλεγχος ενεργοποίησης</h4><div className="mt-2 grid gap-2 sm:grid-cols-2"><label className="flex gap-2 text-xs leading-5 text-slate-700"><input type="checkbox" checked={finalReviewCompleted} onChange={event => setFinalReviewCompleted(event.target.checked)} />Ολοκληρώθηκε ο τελικός έλεγχος</label><label className="flex gap-2 text-xs leading-5 text-slate-700"><input type="checkbox" checked={depositReceived} onChange={event => setDepositReceived(event.target.checked)} />Επιβεβαιώθηκε η προκαταβολή</label></div><label className="mt-2 block text-xs font-medium text-slate-700">Αναφορά ελέγχου<input value={activationReference} onChange={event => setActivationReference(event.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" /></label><button disabled={busy || !finalReviewCompleted || !depositReceived || activationReference.trim().length < 3} onClick={() => void activateHospital(hospital)} className="mt-2 rounded-lg bg-emerald-800 px-3 py-2 text-xs font-semibold text-white disabled:opacity-50">Ενεργοποίηση χώρου</button></div> : <div className="mt-4 rounded-lg border border-red-200 bg-white p-3"><label className="block text-xs font-medium text-slate-700">Αναφορά αναστολής πρόσβασης<input value={suspensionReference} onChange={event => setSuspensionReference(event.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" /></label><button disabled={busy || suspensionReference.trim().length < 3} onClick={() => void suspendHospital(hospital)} className="mt-2 rounded-lg border border-red-300 px-3 py-2 text-xs font-semibold text-red-800 disabled:opacity-50">Αναστολή πρόσβασης</button></div>}
          </article>)}</div>}
        </section>
      </div>

      {chosenHospital && <section className="mt-5 grid gap-5 xl:grid-cols-[0.8fr_1.2fr]">
        <article className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"><h2 className="text-lg font-bold text-slate-950">Hospital admins · {chosenHospital.name}</h2><p className="mt-1 text-sm text-slate-600">Οι admin λογαριασμοί δημιουργούνται από ThronosLabs. Ο κάθε admin θα αλλάξει προσωρινό κωδικό στην πρώτη σύνδεση.</p>
          <form onSubmit={createHospitalAdmin} className="mt-4 space-y-3"><label className="block text-sm font-medium text-slate-700">Ονοματεπώνυμο<input required value={newAdminName} onChange={event => setNewAdminName(event.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2.5" /></label><label className="block text-sm font-medium text-slate-700">Υπηρεσιακό email<input required type="email" value={newAdminEmail} onChange={event => setNewAdminEmail(event.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2.5" /></label><label className="block text-sm font-medium text-slate-700">Αναφορά εξουσιοδότησης<input required minLength={3} value={newAdminReference} onChange={event => setNewAdminReference(event.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2.5" /></label><label className="flex gap-2 text-sm text-slate-700"><input type="checkbox" checked={newAdminVerified} onChange={event => setNewAdminVerified(event.target.checked)} />Επιβεβαίωσα την εξουσιοδότηση του συγκεκριμένου admin.</label><button disabled={busy || !newAdminVerified} className="rounded-lg bg-cyan-900 px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-50">Δημιουργία hospital admin</button></form>
        </article>
        <article className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"><h2 className="text-lg font-bold text-slate-950">Κατάλογος νοσοκομειακών admins</h2>{hospitalAdmins.length === 0 ? <p className="mt-4 rounded-lg bg-slate-50 p-4 text-sm text-slate-600">Δεν υπάρχουν λογαριασμοί admin για αυτόν τον χώρο.</p> : <div className="mt-4 overflow-x-auto rounded-lg border border-slate-200"><table className="w-full min-w-[850px] text-left text-sm"><thead className="bg-slate-50 text-xs text-slate-500"><tr><th className="p-3">Όνομα</th><th className="p-3">Υπηρεσιακό email</th><th className="p-3">Κατάσταση</th><th className="p-3">Τελευταία σύνδεση</th><th className="p-3">Ενέργειες</th></tr></thead><tbody className="divide-y divide-slate-100">{hospitalAdmins.map(item => { const activeAdmins = hospitalAdmins.filter(row => row.is_active).length; return <tr key={item.id}><td className="p-3 font-semibold">{item.name}</td><td className="p-3">{item.email}</td><td className="p-3">{!item.is_active ? 'Ανενεργός' : item.password_reset_required ? 'Αλλαγή προσωρινού κωδικού' : 'Ενεργός'}</td><td className="p-3">{displayDate(item.last_login_at)}</td><td className="p-3"><div className="flex flex-wrap gap-2">{item.is_active && <><button disabled={busy} onClick={() => void resetHospitalAdminPassword(item)} className="rounded-md border border-slate-300 px-2.5 py-1.5 text-xs font-semibold text-slate-700 disabled:opacity-50">Επαναφορά κωδικού</button><button disabled={busy || activeAdmins < 2} onClick={() => void deactivateHospitalAdmin(item)} title={activeAdmins < 2 ? 'Πρόσθεσε πρώτα δεύτερο ενεργό admin' : undefined} className="rounded-md border border-red-200 px-2.5 py-1.5 text-xs font-semibold text-red-800 disabled:opacity-40">Απενεργοποίηση</button></>}</div></td></tr>; })}</tbody></table></div>}</article>
      </section>}
      <section className="mt-5 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"><div className="flex flex-wrap items-end justify-between gap-2"><div><h2 className="text-lg font-bold text-slate-950">Ιστορικό ελέγχων super admin</h2><p className="mt-1 text-sm text-slate-600">Τελευταίες 100 ενέργειες onboarding και ελέγχου· χωρίς κωδικούς ή κλινικά στοιχεία.</p></div><span className="text-xs text-slate-500">{audit.length} καταγραφές</span></div>{audit.length === 0 ? <p className="mt-4 rounded-lg bg-slate-50 p-4 text-sm text-slate-600">Δεν έχουν γίνει ακόμη ενέργειες.</p> : <div className="mt-4 overflow-x-auto rounded-lg border border-slate-200"><table className="w-full min-w-[850px] text-left text-sm"><thead className="bg-slate-50 text-xs text-slate-500"><tr><th className="p-3">Ημερομηνία</th><th className="p-3">Χρήστης</th><th className="p-3">Ενέργεια</th><th className="p-3">Νοσοκομείο</th><th className="p-3">Αναφορά ελέγχου</th></tr></thead><tbody className="divide-y divide-slate-100">{audit.map(entry => <tr key={entry.id}><td className="whitespace-nowrap p-3">{displayDate(entry.created_at)}</td><td className="p-3">{entry.actor_name}<span className="block text-xs text-slate-500">{entry.actor_email}</span></td><td className="p-3 font-medium">{auditLabels[entry.action] || entry.action}</td><td className="p-3">{entry.hospital_name || 'ThronosLabs'}</td><td className="p-3 font-mono text-xs">{typeof entry.details.verification_reference === 'string' ? entry.details.verification_reference : '—'}</td></tr>)}</tbody></table></div>}</section>
      <p className="mt-5 text-xs leading-5 text-slate-500">Οι χώροι ξεκινούν κλειστοί. Το hospital admin δημιουργεί τον επιχειρησιακό κατάλογο προσωπικού και τις βάρδιες. Η εισαγωγή αρχείων ασθενών/HIS/EMR δεν παρέχεται από αυτό το panel.</p>
    </div>
  </main>;
}
