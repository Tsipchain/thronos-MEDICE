'use client';

import Link from 'next/link';
import { FormEvent, useCallback, useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  createHospitalClinicalRecord,
  createHospitalShiftEvent,
  endHospitalShift,
  getCurrentHospitalShift,
  getHospitalClinicalRecords,
  getHospitalMe,
  getHospitalPatientSummary,
  getHospitalShiftEvents,
  getHospitalToken,
  HospitalClinicalRecord,
  HospitalShift,
  HospitalShiftEvent,
  HospitalStaff,
  lookupPatient,
  startHospitalShift,
  assignPatientToShift,
} from '@/lib/hospitalApi';
import { clearHospitalSession } from '@/lib/hospitalApi';

type SelectedPatient = { patient_id: number; name: string; allowed_scopes: string[]; reading_history?: Array<{ id: number; temperature: number; timestamp: string | null }> };

const nurseRecords = ['nursing_note', 'measurement_observation', 'medication_administration'];
const doctorRecords = ['admission', 'diagnosis', 'infection', 'medication_order', 'lab_result', 'diagnostic_result', 'medical_note'];
const recordLabels: Record<string, string> = {
  admission: 'Εισαγωγή', diagnosis: 'Διάγνωση', infection: 'Λοίμωξη',
  medication_order: 'Ιατρική αγωγή', medication_administration: 'Χορήγηση αγωγής',
  lab_result: 'Εξέταση αίματος', diagnostic_result: 'Διαγνωστική εξέταση',
  medical_note: 'Ιατρική σημείωση', nursing_note: 'Νοσηλευτική σημείωση',
  measurement_observation: 'Παρατήρηση μέτρησης',
};
const recordExamples: Record<string, Record<string, string>> = {
  admission: { reason: 'συνθετικό παράδειγμα', diagnosis: 'εκκρεμεί αξιολόγηση' },
  diagnosis: { diagnosis: 'συνθετικό παράδειγμα' },
  infection: { condition: 'συνθετικό παράδειγμα' },
  medication_order: { medication: 'συνθετικό παράδειγμα', dose: '—', route: '—', frequency: '—' },
  medication_administration: { order_record_id: '1', medication: 'συνθετικό παράδειγμα', dose: '—', administered_at: '2026-01-01T10:00:00Z' },
  lab_result: { test: 'συνθετικό παράδειγμα', result: '—', units: '—' },
  diagnostic_result: { examination: 'συνθετικό παράδειγμα', result: '—' },
  medical_note: { text: 'Συνθετικό παράδειγμα. Μην εισάγεις πραγματικά δεδομένα σε δοκιμές.' },
  nursing_note: { text: 'Συνθετικό παράδειγμα. Μην εισάγεις πραγματικά δεδομένα σε δοκιμές.' },
  measurement_observation: { reading_id: '1', note: 'Συνθετικό παράδειγμα' },
};

export default function HospitalShiftPage() {
  const router = useRouter();
  const [staff, setStaff] = useState<HospitalStaff | null>(null);
  const [shift, setShift] = useState<HospitalShift | null>(null);
  const [healthId, setHealthId] = useState('');
  const [lookup, setLookup] = useState<any>(null);
  const [selected, setSelected] = useState<SelectedPatient | null>(null);
  const [events, setEvents] = useState<HospitalShiftEvent[]>([]);
  const [records, setRecords] = useState<HospitalClinicalRecord[]>([]);
  const [eventType, setEventType] = useState<'measurement_reviewed' | 'intervention' | 'handover_note'>('measurement_reviewed');
  const [readingId, setReadingId] = useState('');
  const [eventDetails, setEventDetails] = useState('');
  const [recordType, setRecordType] = useState('nursing_note');
  const [recordContent, setRecordContent] = useState(JSON.stringify(recordExamples.nursing_note, null, 2));
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    try {
      const [currentStaff, currentShift] = await Promise.all([getHospitalMe(), getCurrentHospitalShift()]);
      setStaff(currentStaff);
      setShift(currentShift);
    } catch (reason: any) {
      if (reason?.status === 401) {
        clearHospitalSession();
        router.replace('/hospital/login');
      } else setError(reason?.message || 'Δεν φορτώθηκε η βάρδια.');
    }
  }, [router]);

  useEffect(() => {
    if (!getHospitalToken()) { router.replace('/hospital/login'); return; }
    void refresh();
  }, [refresh, router]);

  const recordOptions = useMemo(() => staff?.role === 'doctor' ? doctorRecords : nurseRecords, [staff?.role]);
  const canWriteClinical = Boolean(selected?.allowed_scopes.includes('clinical_records'));

  useEffect(() => {
    if (!recordOptions.includes(recordType)) setRecordType(recordOptions[0]);
  }, [recordOptions, recordType]);

  async function beginShift() {
    setBusy(true); setError(''); setMessage('');
    try { await startHospitalShift(); await refresh(); setMessage('Η βάρδια ξεκίνησε.'); }
    catch (reason: any) { setError(reason?.message || 'Δεν ξεκίνησε η βάρδια.'); }
    finally { setBusy(false); }
  }

  async function findPatient(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true); setError(''); setLookup(null);
    try { setLookup(await lookupPatient('amka', healthId)); setHealthId(''); }
    catch (reason: any) { setError(reason?.message || 'Η αναζήτηση δεν ολοκληρώθηκε.'); }
    finally { setBusy(false); }
  }

  async function addPatient() {
    if (!shift || !lookup) return;
    setBusy(true); setError('');
    try {
      await assignPatientToShift(shift.id, lookup.patient_id);
      const assigned = { patient_id: lookup.patient_id, name: lookup.name, allowed_scopes: lookup.allowed_scopes || [] };
      setLookup(null); await refresh(); await selectPatient(assigned); setMessage('Ο ασθενής ανατέθηκε στη βάρδια.');
    } catch (reason: any) { setError(reason?.message || 'Δεν έγινε η ανάθεση.'); }
    finally { setBusy(false); }
  }

  async function selectPatient(patient: SelectedPatient) {
    setSelected(patient); setError(''); setMessage(''); setEvents([]); setRecords([]);
    if (!shift) return;
    try {
      const [summary, nextEvents] = await Promise.all([
        getHospitalPatientSummary(patient.patient_id),
        getHospitalShiftEvents(shift.id, patient.patient_id),
      ]);
      const enriched = { ...patient, ...summary };
      setSelected(enriched);
      setEvents(nextEvents);
      if (patient.allowed_scopes.includes('clinical_records')) setRecords(await getHospitalClinicalRecords(patient.patient_id));
    } catch (reason: any) { setError(reason?.message || 'Δεν φορτώθηκε το ιστορικό βάρδιας.'); }
  }

  async function saveEvent(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!shift || !selected) return;
    setBusy(true); setError(''); setMessage('');
    try {
      await createHospitalShiftEvent(shift.id, {
        patient_id: selected.patient_id, event_type: eventType,
        related_reading_id: eventType === 'measurement_reviewed' ? Number(readingId) : undefined,
        details: eventDetails || undefined,
      });
      setEventDetails(''); await selectPatient(selected); setMessage('Η ενέργεια καταγράφηκε με χρήστη και χρόνο.');
    } catch (reason: any) { setError(reason?.message || 'Δεν καταγράφηκε η ενέργεια.'); }
    finally { setBusy(false); }
  }

  async function saveRecord(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selected || !canWriteClinical) return;
    setBusy(true); setError(''); setMessage('');
    try {
      const content = JSON.parse(recordContent);
      await createHospitalClinicalRecord({ patient_id: selected.patient_id, record_type: recordType, content });
      await selectPatient(selected); setMessage('Η εγγραφή προστέθηκε στον κλινικό φάκελο.');
    } catch (reason: any) { setError(reason?.message || 'Έλεγξε τη μορφή JSON και τα υποχρεωτικά πεδία.'); }
    finally { setBusy(false); }
  }

  async function closeShift() {
    if (!shift || !window.confirm('Να κλείσει η βάρδια και να αποδεσμευτούν οι ασθενείς;')) return;
    setBusy(true); setError('');
    try { await endHospitalShift(shift.id); setSelected(null); setEvents([]); setRecords([]); await refresh(); setMessage('Η βάρδια έκλεισε και οι αναθέσεις αποδεσμεύτηκαν.'); }
    catch (reason: any) { setError(reason?.message || 'Δεν έκλεισε η βάρδια.'); }
    finally { setBusy(false); }
  }

  return <main className="min-h-screen bg-slate-100 px-3 py-4 sm:px-6 sm:py-7">
    <div className="mx-auto max-w-7xl">
      <header className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-4">
        <div><Link href="/hospital/worklist" className="text-sm font-semibold text-cyan-800">← Νοσοκομειακή λίστα</Link><h1 className="mt-1 text-2xl font-bold text-slate-950">Βάρδια & φάκελος ασθενούς</h1><p className="text-sm text-slate-500">{staff?.name || 'Φόρτωση'} · {staff?.role || ''}</p></div>
        {!shift ? <button onClick={beginShift} disabled={busy} className="rounded-xl bg-slate-900 px-4 py-3 font-semibold text-white disabled:opacity-50">Έναρξη βάρδιας</button> : <div className="flex items-center gap-2"><span className="rounded-full bg-emerald-100 px-3 py-2 text-sm font-semibold text-emerald-900">Βάρδια από {new Date(shift.started_at).toLocaleTimeString('el-GR')}</span><button onClick={closeShift} disabled={busy} className="rounded-xl border border-red-300 px-4 py-3 text-sm font-semibold text-red-800 disabled:opacity-50">Κλείσιμο βάρδιας</button></div>}
      </header>

      <div role="status" className="mb-4 rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm leading-6 text-amber-950"><strong>Συνθετικό περιβάλλον αξιολόγησης.</strong> Τα κλινικά στοιχεία χρειάζονται ενεργή συγκατάθεση `clinical_records`, επιβεβαιωμένη πρόσβαση και κλειδί κρυπτογράφησης. Μην εισάγεις πραγματικά δεδομένα ασθενών. Οι εγγραφές είναι προσθήκες με χρονική σήμανση· διορθώσεις γίνονται ως νέα εγγραφή.</div>
      {(error || message) && <div role={error ? 'alert' : 'status'} className={`mb-4 rounded-xl p-3 text-sm ${error ? 'bg-red-50 text-red-800' : 'bg-emerald-50 text-emerald-900'}`}>{error || message}</div>}

      <div className="grid gap-4 xl:grid-cols-[0.8fr_1.2fr]">
        <section className="space-y-4">
          <form onSubmit={findPatient} className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"><h2 className="font-bold text-slate-900">Ανάθεση ασθενούς στη βάρδια</h2><p className="mt-1 text-sm text-slate-600">Αναζήτηση με ΑΜΚΑ επιτρέπεται μόνο όταν το νοσοκομείο έχει ενεργή, επιβεβαιωμένη πρόσβαση.</p><div className="mt-3 flex gap-2"><input value={healthId} onChange={event => setHealthId(event.target.value)} inputMode="numeric" autoComplete="off" placeholder="ΑΜΚΑ" className="min-w-0 flex-1 rounded-lg border border-slate-300 px-3 py-3"/><button disabled={busy || !shift || !healthId} className="rounded-lg bg-cyan-900 px-4 py-3 font-semibold text-white disabled:opacity-50">Αναζήτηση</button></div></form>
          {lookup && <article className="rounded-2xl border border-cyan-200 bg-white p-5"><p className="font-bold text-slate-900">{lookup.name}</p><p className="mt-1 text-xs text-slate-500">Δικαιώματα: {(lookup.allowed_scopes || []).join(', ') || '—'}</p><button onClick={addPatient} disabled={busy || !shift} className="mt-3 w-full rounded-lg bg-cyan-900 px-4 py-3 font-semibold text-white disabled:opacity-50">Ανάθεση στην ενεργή βάρδια</button></article>}
          <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"><h2 className="font-bold text-slate-900">Ασθενείς βάρδιας ({shift?.patients.length || 0})</h2>{!shift?.patients.length ? <p className="mt-3 text-sm text-slate-500">Δεν υπάρχουν ενεργές αναθέσεις.</p> : <div className="mt-3 space-y-2">{shift.patients.map(patient => <button key={patient.patient_id} onClick={() => void selectPatient(patient)} className={`w-full rounded-xl border p-3 text-left ${selected?.patient_id === patient.patient_id ? 'border-cyan-600 bg-cyan-50' : 'border-slate-200 hover:bg-slate-50'}`}><span className="block font-semibold text-slate-900">{patient.name}</span><span className="text-xs text-slate-500">Ανάθεση {new Date(patient.assigned_at).toLocaleString('el-GR')}</span></button>)}</div>}</section>
        </section>

        <section className="space-y-4">
          {!selected ? <div className="rounded-2xl border border-slate-200 bg-white p-8 text-sm text-slate-500">Επίλεξε ασθενή από τη βάρδια για να δεις το ιστορικό ενεργειών ή να προσθέσεις εγγραφή.</div> : <>
            <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"><div className="flex flex-wrap items-center justify-between gap-2"><div><p className="text-xs uppercase tracking-wide text-slate-500">Επιλεγμένος ασθενής</p><h2 className="text-xl font-bold text-slate-950">{selected.name}</h2></div><span className="text-xs text-slate-500">Δικαιώματα: {selected.allowed_scopes.join(', ')}</span></div>
              <form onSubmit={saveEvent} className="mt-4 grid gap-3 sm:grid-cols-2"><label className="text-sm font-medium text-slate-700">Ενέργεια<select value={eventType} onChange={event => setEventType(event.target.value as typeof eventType)} className={inputClass}><option value="measurement_reviewed">Έλεγχος καταγεγραμμένης μέτρησης</option><option value="intervention">Παρέμβαση</option><option value="handover_note">Παράδοση βάρδιας</option></select></label>{eventType === 'measurement_reviewed' && <label className="text-sm font-medium text-slate-700">Μέτρηση<select required value={readingId} onChange={event => setReadingId(event.target.value)} className={inputClass}><option value="">Επίλεξε αποθηκευμένη μέτρηση</option>{(selected.reading_history || []).map(reading => <option key={reading.id} value={reading.id}>{reading.timestamp ? new Date(reading.timestamp).toLocaleString('el-GR') : 'Χωρίς χρόνο'} · {reading.temperature.toFixed(1)}°C</option>)}</select></label>}<label className="text-sm font-medium text-slate-700 sm:col-span-2">Σημείωση ενεργείας (προαιρετική για έλεγχο μέτρησης)<textarea value={eventDetails} onChange={event => setEventDetails(event.target.value)} maxLength={1000} className={`${inputClass} min-h-20`} /></label><button disabled={busy || !shift} className="rounded-lg bg-slate-900 px-4 py-3 font-semibold text-white disabled:opacity-50 sm:col-span-2">Καταχώριση ενέργειας</button></form>
            </section>

            {canWriteClinical ? <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"><h2 className="font-bold text-slate-900">Κλινική εγγραφή · κρυπτογραφημένη αποθήκευση</h2><form onSubmit={saveRecord} className="mt-3 space-y-3"><label className="block text-sm font-medium text-slate-700">Τύπος εγγραφής<select value={recordType} onChange={event => { setRecordType(event.target.value); setRecordContent(JSON.stringify(recordExamples[event.target.value], null, 2)); }} className={inputClass}>{recordOptions.map(type => <option key={type} value={type}>{recordLabels[type]}</option>)}</select></label><label className="block text-sm font-medium text-slate-700">Πεδία εγγραφής σε JSON<textarea value={recordContent} onChange={event => setRecordContent(event.target.value)} spellCheck={false} className={`${inputClass} min-h-40 font-mono text-xs`} /></label><p className="text-xs leading-5 text-slate-500">Απαιτούμενα πεδία: {Object.keys(recordExamples[recordType]).join(', ')}. Η εφαρμογή δεν επιβεβαιώνει ιατρική ορθότητα ούτε αντικαθιστά HIS/EMR.</p><button disabled={busy} className="w-full rounded-lg bg-cyan-900 px-4 py-3 font-semibold text-white disabled:opacity-50">Προσθήκη στον φάκελο</button></form></section> : <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-950">Η συγκατάθεση αυτού του ασθενούς δεν περιλαμβάνει τον κλινικό φάκελο. Διαθέσιμη είναι μόνο η καταγραφή συμβάντων που αντιστοιχεί στα ενεργά δικαιώματα.</div>}

            <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"><h2 className="font-bold text-slate-900">Χρονολόγιο βάρδιας</h2>{events.length === 0 ? <p className="mt-3 text-sm text-slate-500">Δεν υπάρχουν ενέργειες σε αυτή τη βάρδια.</p> : <ul className="mt-3 space-y-2">{events.map(item => <li key={item.id} className="rounded-lg bg-slate-50 p-3 text-sm"><strong>{item.event_type}</strong> · {item.staff_name || `#${item.staff_id}`}<p className="text-xs text-slate-500">Συνέβη {new Date(item.occurred_at).toLocaleString('el-GR')} · καταγράφηκε {new Date(item.recorded_at).toLocaleString('el-GR')}</p>{item.details && <p className="mt-1 text-slate-700">{item.details}</p>}</li>)}</ul>}</section>
            {canWriteClinical && <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"><h2 className="font-bold text-slate-900">Κλινικό ιστορικό</h2>{records.length === 0 ? <p className="mt-3 text-sm text-slate-500">Δεν υπάρχουν κλινικές εγγραφές.</p> : <ul className="mt-3 space-y-2">{records.map(item => <li key={item.id} className="rounded-lg border border-slate-100 p-3 text-sm"><strong>{recordLabels[item.record_type] || item.record_type}</strong> · {item.created_by_name || `#${item.created_by}`}<p className="text-xs text-slate-500">Συνέβη {new Date(item.occurred_at).toLocaleString('el-GR')} · καταγράφηκε {new Date(item.recorded_at).toLocaleString('el-GR')}</p><pre className="mt-2 whitespace-pre-wrap break-words text-xs text-slate-700">{JSON.stringify(item.content, null, 2)}</pre></li>)}</ul>}</section>}
          </>}
        </section>
      </div>
    </div>
  </main>;
}

const inputClass = 'mt-1.5 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5';
