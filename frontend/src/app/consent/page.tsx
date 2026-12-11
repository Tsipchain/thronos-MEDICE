'use client';

import Link from 'next/link';
import useSWR from 'swr';
import { useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { createHospitalConsent, getHospitals, getPatientConsents, revokeHospitalConsent } from '@/lib/api';

const choices = [
  ['care_summary', 'Σύνοψη φροντίδας'],
  ['vitals', 'Μετρήσεις ζωτικών σημείων'],
  ['fever_history', 'Ιστορικό πυρετού'],
  ['preferences', 'Προτιμήσεις και ανάγκες υποστήριξης'],
  ['clinical_records', 'Κλινικός φάκελος (διαγνώσεις, αγωγή, εξετάσεις και σημειώσεις)'],
];

function under18(value: string) {
  if (!value) return false;
  const dob = new Date(`${value.slice(0, 10)}T00:00:00`);
  const now = new Date();
  let age = now.getFullYear() - dob.getFullYear();
  if (now.getMonth() < dob.getMonth() || (now.getMonth() === dob.getMonth() && now.getDate() < dob.getDate())) age--;
  return age < 18;
}

export default function ConsentPage() {
  const router = useRouter();
  const [patient, setPatient] = useState<any>(null);
  const [guardian, setGuardian] = useState<any>(null);
  const [hospitalId, setHospitalId] = useState('');
  const [signer, setSigner] = useState('');
  const [scopes, setScopes] = useState<string[]>(['care_summary', 'vitals', 'fever_history', 'preferences']);
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<any>(null);

  useEffect(() => {
    const rawPatient = localStorage.getItem('medice_patient');
    const rawGuardian = localStorage.getItem('medice_guardian');
    if (!rawPatient || !localStorage.getItem('medice_session_active')) { router.replace('/login'); return; }
    const currentPatient = JSON.parse(rawPatient);
    const currentGuardian = rawGuardian ? JSON.parse(rawGuardian) : null;
    setPatient(currentPatient); setGuardian(currentGuardian);
    setSigner(under18(currentPatient.birth_date || '') ? currentGuardian?.name || '' : currentPatient.name || '');
  }, [router]);

  const { data: hospitals, isLoading } = useSWR(patient?.id ? 'available-hospitals' : null, getHospitals);
  const { data: consents, mutate: mutateConsents } = useSWR(
    patient?.id ? ['patient-consents', patient.id] : null,
    () => getPatientConsents(patient.id),
  );
  useEffect(() => { if (!hospitalId && hospitals?.length) setHospitalId(String(hospitals[0].id)); }, [hospitalId, hospitals]);
  const minor = useMemo(() => under18(patient?.birth_date || ''), [patient?.birth_date]);

  const submit = async () => {
    setError(''); setBusy(true);
    try {
      const response = await createHospitalConsent(Number(patient.id), {
        hospital_id: Number(hospitalId),
        consenting_role: minor ? 'guardian' : 'patient',
        signer_name: signer.trim(),
        confirmation: confirmed,
        scopes,
        validity_days: 90,
      });
      setResult(response);
      await mutateConsents();
    } catch (reason: any) {
      setError(reason?.message || 'Δεν αποθηκεύτηκε η συγκατάθεση.');
    } finally { setBusy(false); }
  };

  const toggleScope = (scope: string) => setScopes(prev => prev.includes(scope) ? prev.filter(item => item !== scope) : [...prev, scope]);

  const revoke = async (consentId: string) => {
    if (!patient?.id || !window.confirm('Να ανακληθεί τώρα η πρόσβαση αυτής της δήλωσης;')) return;
    setError(''); setBusy(true);
    try { await revokeHospitalConsent(patient.id, consentId); await mutateConsents(); }
    catch (reason: any) { setError(reason?.message || 'Δεν ανακλήθηκε η δήλωση.'); }
    finally { setBusy(false); }
  };

  return <main className="min-h-screen bg-slate-50 px-4 py-9"><div className="mx-auto max-w-2xl">
    <Link href="/dashboard" className="text-sm font-semibold text-slate-500">← Πίσω στο προφίλ</Link>
    <p className="mt-5 text-sm font-semibold uppercase tracking-widest text-cyan-800">Έλεγχος ασθενή</p>
    <h1 className="mt-2 text-3xl font-bold text-slate-950">Συγκατάθεση νοσοκομείου</h1>
      <p className="mt-2 text-slate-600">Το προφίλ παραμένει ιδιωτικό. Επίλεξε συγκεκριμένο νοσοκομείο και τα πεδία που ζητάς να κοινοποιηθούν.</p>

    <div className="mt-6 space-y-5 rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
      <div className="rounded-xl bg-slate-50 p-4 text-sm"><strong>Ασθενής:</strong> {patient?.name || '—'}<br/><strong>Συγκατάθεση από:</strong> {minor ? 'Κηδεμόνα (ανήλικος)' : 'Ασθενή (ενήλικος)'}</div>
      {isLoading ? <p className="text-sm text-slate-500">Φόρτωση νοσοκομείων…</p> : !hospitals?.length ? <div className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm leading-6 text-amber-950">Δεν έχουν εγγραφεί ακόμη νοσοκομεία στο περιβάλλον. Η εγγραφή ασθενή λειτουργεί κανονικά ανεξάρτητα από νοσοκομείο.</div> : <label className="block text-sm font-medium text-slate-700">Νοσοκομείο<select value={hospitalId} onChange={e => setHospitalId(e.target.value)} className={inputClass}>{hospitals.map(h => <option key={h.id} value={h.id}>{h.name}</option>)}</select></label>}

      <fieldset><legend className="text-sm font-semibold text-slate-800">Τι επιτρέπεις να δει;</legend><div className="mt-2 grid gap-2 sm:grid-cols-2">{choices.map(([scope, label]) => <label key={scope} className="flex items-center gap-2 rounded-lg border border-slate-200 p-3 text-sm text-slate-700"><input type="checkbox" checked={scopes.includes(scope)} onChange={() => toggleScope(scope)} />{label}</label>)}</div></fieldset>

      <label className="block text-sm font-medium text-slate-700">Ονοματεπώνυμο ασθενή ή κηδεμόνα<input value={signer} onChange={e => setSigner(e.target.value)} autoComplete="name" className={inputClass} /></label>
      <label className="flex items-start gap-3 rounded-xl border border-slate-200 p-4 text-sm leading-6 text-slate-700"><input type="checkbox" checked={confirmed} onChange={e => setConfirmed(e.target.checked)} className="mt-1" /><span>Καταχωρίζω τη δήλωση για τα πεδία που επέλεξα και κατανοώ ότι μπορώ να ζητήσω ανάκληση.</span></label>
      <p className="text-xs leading-5 text-slate-500">Το όνομα και το checkbox καταγράφουν τη δήλωση, αλλά δεν επαληθεύουν ταυτότητα ούτε αποτελούν ηλεκτρονική υπογραφή. Αποστέλλεται μόνο κρυπτογραφικό αποτύπωμα στην αλυσίδα. Δεν γίνεται κοινοποίηση δεδομένων πριν ολοκληρωθούν ανεξάρτητη επαλήθευση ταυτότητας και επιβεβαίωση blockchain. Ο κλινικός φάκελος είναι ξεχωριστή συγκατάθεση και απαιτείται ενεργό κλειδί κρυπτογράφησης στην υπηρεσία.</p>
      {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      {result ? <div role="status" className="rounded-xl border border-cyan-200 bg-cyan-50 p-4 text-sm text-cyan-950"><strong>Η δήλωση καταγράφηκε ως εκκρεμής.</strong><p className="mt-1">Κατάσταση blockchain: {result.anchor_status}. Πρόσβαση νοσοκομείου: δεν ενεργοποιήθηκε.</p>{result.anchor_tx_id && <p className="mt-1 break-all font-mono text-xs">Αναφορά: {result.anchor_tx_id}</p>}</div> : <button onClick={submit} disabled={busy || !confirmed || !hospitalId || scopes.length === 0} className="w-full rounded-xl bg-slate-900 px-4 py-3 font-semibold text-white disabled:opacity-50">{busy ? 'Καταχώριση…' : 'Καταχώριση δήλωσης'}</button>}
    </div>
    <section className="mt-6 rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
      <h2 className="text-lg font-bold text-slate-900">Ιστορικό δηλώσεων</h2>
      <p className="mt-1 text-xs leading-5 text-slate-500">Η ανάκληση κλειδώνει άμεσα την πρόσβαση στην υπηρεσία. Η καταχώριση blockchain της ανάκλησης και η ταυτοποίηση υπογράφοντος δεν έχουν ακόμη ενεργοποιηθεί.</p>
      {!consents?.length ? <p className="mt-4 text-sm text-slate-500">Δεν υπάρχουν δηλώσεις για αυτό το προφίλ.</p> : <div className="mt-4 space-y-3">{consents.map((item: any) => <article key={item.consent_id} className="rounded-xl border border-slate-200 p-4">
        <div className="flex flex-wrap items-start justify-between gap-3"><div><h3 className="font-semibold text-slate-900">{item.hospital_name}</h3><p className="mt-1 text-xs text-slate-500">{new Date(item.signed_at).toLocaleString('el-GR')} · Blockchain: {item.anchor_status}</p></div>
          {!item.is_revoked && !item.is_expired && <button onClick={() => revoke(item.consent_id)} disabled={busy} className="rounded-lg border border-red-300 px-3 py-1.5 text-xs font-semibold text-red-800 disabled:opacity-50">Ανάκληση</button>}
        </div>
        <p className="mt-2 text-xs leading-5 text-slate-600">Πεδία: {item.scopes.map((scope: string) => choices.find(([key]) => key === scope)?.[1] || scope).join(', ')}</p>
        <p className="mt-1 text-xs text-slate-500">{item.is_revoked ? 'Ανακλήθηκε' : item.is_expired ? 'Έληξε' : 'Εκκρεμής δήλωση · η κοινοποίηση δεν είναι ενεργή'}{item.revoked_at ? ` · ${new Date(item.revoked_at).toLocaleString('el-GR')}` : ''}</p>
      </article>)}</div>}
    </section>
  </div></main>;
}

const inputClass = 'mt-1.5 block w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm';
