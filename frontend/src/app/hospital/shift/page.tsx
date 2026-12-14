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
  getHospitalAlerts,
  getHospitalMe,
  getHospitalPatientSummary,
  getHospitalShiftEvents,
  getHospitalToken,
  HospitalClinicalRecord,
  HospitalAlert,
  HospitalShift,
  HospitalShiftEvent,
  HospitalStaff,
  lookupPatient,
  startHospitalShift,
  assignPatientToShift,
} from '@/lib/hospitalApi';
import { clearHospitalSession } from '@/lib/hospitalApi';

type SelectedPatient = { patient_id: number; name: string; allowed_scopes: string[]; reading_history?: Array<{ id: number; temperature: number; timestamp: string | null }> };
type HandoverPatient = {
  patient_id: number;
  name: string;
  assigned_at: string;
  allowed_scopes: string[];
  reading_history?: Array<{
    id: number; temperature: number; spo2: number | null; bpm: number | null;
    systolic: number | null; diastolic: number | null; timestamp: string | null;
  }>;
  active_alerts: HospitalAlert[];
  events: HospitalShiftEvent[];
};

const nurseRecords = ['nursing_note', 'measurement_observation', 'medication_administration'];
const doctorRecords = ['admission', 'diagnosis', 'infection', 'medication_order', 'lab_result', 'diagnostic_result', 'medical_note'];
const recordLabels: Record<string, string> = {
  admission: 'Εισαγωγή', diagnosis: 'Διάγνωση', infection: 'Λοίμωξη',
  medication_order: 'Ιατρική αγωγή', medication_administration: 'Χορήγηση αγωγής',
  lab_result: 'Εξέταση αίματος', diagnostic_result: 'Διαγνωστική εξέταση',
  medical_note: 'Ιατρική σημείωση', nursing_note: 'Νοσηλευτική σημείωση',
  measurement_observation: 'Παρατήρηση μέτρησης',
};
const eventLabels: Record<string, string> = {
  measurement_reviewed: 'Έλεγχος μέτρησης', intervention: 'Παρέμβαση',
  handover_note: 'Παράδοση βάρδιας', alert_acknowledged: 'Επιβεβαίωση ειδοποίησης',
  alert_resolved: 'Επίλυση ειδοποίησης',
};
const clinicalFieldLabels: Record<string, string> = {
  reason: 'Αιτία εισαγωγής', diagnosis: 'Διάγνωση', condition: 'Κατάσταση / λοίμωξη',
  medication: 'Φάρμακο', dose: 'Δόση', route: 'Οδός χορήγησης', frequency: 'Συχνότητα',
  order_record_id: 'Εγκεκριμένη ιατρική εντολή', administered_at: 'Χρόνος χορήγησης',
  test: 'Εξέταση', result: 'Αποτέλεσμα', units: 'Μονάδες', examination: 'Διαγνωστική εξέταση',
  text: 'Κείμενο σημείωσης', reading_id: 'Καταγεγραμμένη μέτρηση', note: 'Παρατήρηση',
};
const clinicalFields: Record<string, Array<{ key: string; kind?: 'textarea' | 'datetime' }>> = {
  admission: [{ key: 'reason' }],
  diagnosis: [{ key: 'diagnosis' }],
  infection: [{ key: 'condition' }],
  medication_order: [{ key: 'medication' }, { key: 'dose' }, { key: 'route' }, { key: 'frequency' }],
  medication_administration: [{ key: 'order_record_id' }, { key: 'medication' }, { key: 'dose' }, { key: 'administered_at', kind: 'datetime' }],
  lab_result: [{ key: 'test' }, { key: 'result' }, { key: 'units' }],
  diagnostic_result: [{ key: 'examination' }, { key: 'result' }],
  medical_note: [{ key: 'text', kind: 'textarea' }],
  nursing_note: [{ key: 'text', kind: 'textarea' }],
  measurement_observation: [{ key: 'reading_id' }, { key: 'note', kind: 'textarea' }],
};

function emptyClinicalForm(type: string): Record<string, string> {
  return Object.fromEntries((clinicalFields[type] || []).map(({ key }) => [key, '']));
}

function localDateTimeValue(date = new Date()): string {
  const offset = date.getTimezoneOffset() * 60_000;
  return new Date(date.getTime() - offset).toISOString().slice(0, 16);
}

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
  const [eventOccurredAt, setEventOccurredAt] = useState(() => localDateTimeValue());
  const [recordType, setRecordType] = useState('nursing_note');
  const [recordForm, setRecordForm] = useState<Record<string, string>>(() => emptyClinicalForm('nursing_note'));
  const [recordOccurredAt, setRecordOccurredAt] = useState(() => localDateTimeValue());
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [handoverBusy, setHandoverBusy] = useState(false);
  const [handover, setHandover] = useState<HandoverPatient[] | null>(null);
  const [handoverGeneratedAt, setHandoverGeneratedAt] = useState('');

  const refresh = useCallback(async () => {
    try {
      const currentStaff = await getHospitalMe();
      if (currentStaff.role === 'admin') {
        router.replace('/hospital/admin');
        return;
      }
      const currentShift = await getCurrentHospitalShift();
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
  const allowedEventTypes = useMemo(() => {
    const scopes = selected?.allowed_scopes || [];
    const options: Array<typeof eventType> = [];
    if (scopes.includes('vitals') || scopes.includes('care_summary')) options.push('measurement_reviewed');
    if (scopes.includes('clinical_records')) options.push('intervention', 'handover_note');
    return options;
  }, [selected]);

  useEffect(() => {
    if (!recordOptions.includes(recordType)) {
      const nextType = recordOptions[0];
      setRecordType(nextType);
      setRecordForm(emptyClinicalForm(nextType));
    }
  }, [recordOptions, recordType]);

  useEffect(() => {
    if (allowedEventTypes.length && !allowedEventTypes.includes(eventType)) setEventType(allowedEventTypes[0]);
  }, [allowedEventTypes, eventType]);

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
      setHandover(null); setLookup(null); await refresh(); await selectPatient(assigned); setMessage('Ο ασθενής ανατέθηκε στη βάρδια.');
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
    if (!shift || !selected || !allowedEventTypes.includes(eventType)) return;
    setBusy(true); setError(''); setMessage('');
    try {
      await createHospitalShiftEvent(shift.id, {
        patient_id: selected.patient_id, event_type: eventType,
        related_reading_id: eventType === 'measurement_reviewed' ? Number(readingId) : undefined,
        occurred_at: new Date(eventOccurredAt).toISOString(),
        details: eventDetails || undefined,
      });
      setHandover(null); setEventDetails(''); setEventOccurredAt(localDateTimeValue()); await selectPatient(selected); setMessage('Η ενέργεια καταγράφηκε με χρήστη και χρόνο.');
    } catch (reason: any) { setError(reason?.message || 'Δεν καταγράφηκε η ενέργεια.'); }
    finally { setBusy(false); }
  }

  async function saveRecord(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selected || !canWriteClinical) return;
    setBusy(true); setError(''); setMessage('');
    try {
      const content = { ...recordForm } as Record<string, string | number | boolean>;
      if (recordType === 'medication_administration') {
        content.order_record_id = Number(recordForm.order_record_id);
        content.administered_at = new Date(recordForm.administered_at).toISOString();
      } else if (recordType === 'measurement_observation') {
        content.reading_id = Number(recordForm.reading_id);
      }
      const occurredAt = recordType === 'medication_administration' ? String(content.administered_at) : new Date(recordOccurredAt).toISOString();
      await createHospitalClinicalRecord({ patient_id: selected.patient_id, record_type: recordType, content, occurred_at: occurredAt });
      await selectPatient(selected);
      const cleared = emptyClinicalForm(recordType);
      if (recordType === 'medication_administration') cleared.administered_at = localDateTimeValue();
      setRecordForm(cleared);
      setRecordOccurredAt(localDateTimeValue());
      setMessage('Η εγγραφή προστέθηκε στον κλινικό φάκελο.');
    } catch (reason: any) { setError(reason?.message || 'Έλεγξε τα υποχρεωτικά πεδία και την επιλεγμένη εγγραφή.'); }
    finally { setBusy(false); }
  }

  async function closeShift() {
    if (!shift || !window.confirm('Να κλείσει η βάρδια και να αποδεσμευτούν οι ασθενείς;')) return;
    setBusy(true); setError('');
    try { await endHospitalShift(shift.id); setSelected(null); setEvents([]); setRecords([]); setHandover(null); await refresh(); setMessage('Η βάρδια έκλεισε και οι αναθέσεις αποδεσμεύτηκαν.'); }
    catch (reason: any) { setError(reason?.message || 'Δεν έκλεισε η βάρδια.'); }
    finally { setBusy(false); }
  }

  async function prepareHandover() {
    if (!shift || shift.patients.length === 0) return;
    setHandoverBusy(true); setError(''); setMessage(''); setHandover(null);
    try {
      const [patients, activeAlerts] = await Promise.all([
        Promise.all(shift.patients.map(async patient => {
          const [summary, patientEvents] = await Promise.all([
            getHospitalPatientSummary(patient.patient_id),
            getHospitalShiftEvents(shift.id, patient.patient_id),
          ]);
          return {
            patient_id: patient.patient_id,
            name: summary.name,
            assigned_at: patient.assigned_at,
            allowed_scopes: summary.allowed_scopes,
            reading_history: summary.reading_history,
            events: patientEvents,
          };
        })),
        getHospitalAlerts(),
      ]);
      setHandover(patients.map(patient => ({
        ...patient,
        active_alerts: activeAlerts.filter(alert => alert.patient_id === patient.patient_id),
      })));
      setHandoverGeneratedAt(new Date().toISOString());
      setMessage('Η σύνοψη παράδοσης ετοιμάστηκε.');
    } catch (reason: any) {
      setError(reason?.message || 'Δεν ετοιμάστηκε η σύνοψη. Έλεγξε τη σύνδεση και την ενεργή συγκατάθεση.');
    } finally { setHandoverBusy(false); }
  }

  return (
  <main className="min-h-screen bg-slate-100 px-3 py-4 sm:px-6 sm:py-7 print:bg-white print:px-0 print:py-0">
    {handover && shift && <section className="mx-auto mb-5 max-w-5xl rounded-2xl border border-slate-200 bg-white p-5 shadow-sm print:mb-0 print:max-w-none print:rounded-none print:border-0 print:p-0 print:shadow-none">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3 print:hidden">
        <div><h2 className="text-xl font-bold text-slate-950">Σύνοψη παράδοσης βάρδιας</h2><p className="text-sm text-slate-600">{handover.length} ασθενείς · δημιουργήθηκε {new Date(handoverGeneratedAt).toLocaleString('el-GR')}</p></div>
        <div className="flex gap-2"><button onClick={() => window.print()} className="rounded-lg bg-cyan-900 px-4 py-2.5 font-semibold text-white">Εκτύπωση / αποθήκευση PDF</button><button onClick={() => setHandover(null)} className="rounded-lg border border-slate-300 px-4 py-2.5 font-semibold text-slate-700">Κλείσιμο</button></div>
      </div>
      <header className="mb-5 hidden border-b border-slate-300 pb-3 print:block">
        <p className="text-xs font-semibold uppercase tracking-wide text-slate-600">MEDICE · Νοσοκομειακή λειτουργία</p>
        <h1 className="mt-1 text-2xl font-bold text-slate-950">Σύνοψη παράδοσης βάρδιας</h1>
        <p className="mt-1 text-sm text-slate-700">Υπεύθυνος: {shift.responsible_staff_name || staff?.name || '—'} · Έναρξη: {new Date(shift.started_at).toLocaleString('el-GR')} · Δημιουργία: {new Date(handoverGeneratedAt).toLocaleString('el-GR')}</p>
      </header>
      <p className="mb-4 rounded-lg bg-amber-50 p-3 text-xs leading-5 text-amber-950 print:border print:border-amber-300 print:bg-white">Οι μετρήσεις και οι ενέργειες παρατίθενται όπως καταγράφηκαν. Το νοσοκομείο δεν έχει ορίσει εγκεκριμένο πρόγραμμα μετρήσεων μέσα στην εφαρμογή· η σύνοψη δεν χαρακτηρίζει μετρήσεις ως καθυστερημένες ή παραλειφθείσες.</p>
      <div className="space-y-4">{handover.map(patient => {
        const hasVitalsScope = patient.allowed_scopes.includes('vitals') || patient.allowed_scopes.includes('care_summary');
        const latest = patient.reading_history?.[0];
        const vitalValues = latest ? [
          `Θερμοκρασία ${latest.temperature.toFixed(1)}°C`,
          latest.spo2 === null ? null : `SpO₂ ${latest.spo2}%`,
          latest.bpm === null ? null : `Σφύξεις ${latest.bpm}/min`,
          latest.systolic === null || latest.diastolic === null ? null : `Πίεση ${latest.systolic}/${latest.diastolic}`,
        ].filter((value): value is string => value !== null).join(' · ') : '';
        return <article key={patient.patient_id} className="break-inside-avoid rounded-xl border border-slate-200 p-4 print:rounded-none print:border-slate-400">
          <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-slate-100 pb-2 print:border-slate-300"><h2 className="text-lg font-bold text-slate-950">{patient.name}</h2><span className="text-xs text-slate-600">Ανάθεση: {new Date(patient.assigned_at).toLocaleString('el-GR')}</span></div>
          <h3 className="mt-3 text-sm font-semibold text-slate-800">Τελευταία αποθηκευμένη μέτρηση</h3>
          {!hasVitalsScope ? <p className="mt-1 text-sm text-slate-600">Οι μετρήσεις δεν περιλαμβάνονται στο πεδίο συγκατάθεσης.</p> : latest ? <p className="mt-1 text-sm text-slate-800">{latest.timestamp ? new Date(latest.timestamp).toLocaleString('el-GR') : 'Χωρίς καταγεγραμμένο χρόνο'} · {vitalValues}</p> : <p className="mt-1 text-sm text-slate-600">Δεν βρέθηκε αποθηκευμένη μέτρηση.</p>}
          <h3 className="mt-3 text-sm font-semibold text-slate-800">Ενεργές ειδοποιήσεις</h3>
          {patient.active_alerts.length === 0 ? <p className="mt-1 text-sm text-slate-600">Δεν υπάρχουν ενεργές ειδοποιήσεις.</p> : <ul className="mt-1 space-y-1">{patient.active_alerts.map(alert => <li key={alert.id} className="text-sm text-slate-800"><strong>{alert.type === 'temperature_observation' ? 'Παρατήρηση θερμοκρασίας' : alert.type}</strong> · {alert.value_celsius.toFixed(1)}°C · {alert.status === 'acknowledged' ? 'Επιβεβαιωμένη' : 'Αναμένει επιβεβαίωση'} · {new Date(alert.created_at).toLocaleString('el-GR')}<span className="block text-xs text-slate-600">Κατάσταση ειδοποίησης: {alert.notification_status === 'provider_accepted' ? 'ο πάροχος αποδέχτηκε το αίτημα (δεν επιβεβαιώνει παραλαβή)' : alert.notification_status === 'failed' ? 'αποτυχία αποστολής' : alert.notification_status === 'queued' ? 'σε αναμονή αποστολής' : alert.notification_status === 'attempted' ? 'στάλθηκε αίτημα' : 'χωρίς επιβεβαιωμένη αποστολή'}</span></li>)}</ul>}
          <h3 className="mt-3 text-sm font-semibold text-slate-800">Καταγεγραμμένες ενέργειες βάρδιας</h3>
          {patient.events.length === 0 ? <p className="mt-1 text-sm text-slate-600">Δεν υπάρχουν ενέργειες καταγεγραμμένες στη βάρδια.</p> : <ul className="mt-1 space-y-1">{patient.events.map(item => <li key={item.id} className="text-sm text-slate-800"><strong>{eventLabels[item.event_type] || item.event_type}</strong> · {item.staff_name || `#${item.staff_id}`} · {new Date(item.occurred_at).toLocaleString('el-GR')}{item.details ? <span className="block whitespace-pre-wrap pl-2 text-slate-600">{item.details}</span> : null}</li>)}</ul>}
        </article>;
      })}</div>
      <p className="mt-4 border-t border-slate-200 pt-3 text-xs text-slate-500 print:border-slate-400">Η σύνοψη περιέχει προστατευμένα δεδομένα. Εκτύπωσε ή αποθήκευσέ την μόνο σε εγκεκριμένο χώρο και σύμφωνα με τις διαδικασίες του νοσοκομείου.</p>
    </section>}
    <div className="mx-auto max-w-7xl print:hidden">
      <header className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-4">
        <div><Link href="/hospital/worklist" className="text-sm font-semibold text-cyan-800">← Νοσοκομειακή λίστα</Link><h1 className="mt-1 text-2xl font-bold text-slate-950">Βάρδια & φάκελος ασθενούς</h1><p className="text-sm text-slate-500">{staff?.name || 'Φόρτωση'} · {staff?.role || ''}</p></div>
        {!shift ? <button onClick={beginShift} disabled={busy} className="rounded-xl bg-slate-900 px-4 py-3 font-semibold text-white disabled:opacity-50">Έναρξη βάρδιας</button> : <div className="flex flex-wrap items-center gap-2"><span className="rounded-full bg-emerald-100 px-3 py-2 text-sm font-semibold text-emerald-900">Βάρδια από {new Date(shift.started_at).toLocaleTimeString('el-GR')}</span><button onClick={prepareHandover} disabled={busy || handoverBusy || shift.patients.length === 0} className="rounded-xl bg-cyan-900 px-4 py-3 text-sm font-semibold text-white disabled:opacity-50">{handoverBusy ? 'Σύνταξη σύνοψης…' : 'Σύνοψη παράδοσης'}</button><button onClick={closeShift} disabled={busy || handoverBusy} className="rounded-xl border border-red-300 px-4 py-3 text-sm font-semibold text-red-800 disabled:opacity-50">Κλείσιμο βάρδιας</button></div>}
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
              {allowedEventTypes.length ? <form onSubmit={saveEvent} className="mt-4 grid gap-3 sm:grid-cols-2"><label className="text-sm font-medium text-slate-700">Ενέργεια<select value={eventType} onChange={event => setEventType(event.target.value as typeof eventType)} className={inputClass}>{allowedEventTypes.map(type => <option key={type} value={type}>{eventLabels[type]}</option>)}</select></label>{eventType === 'measurement_reviewed' && <label className="text-sm font-medium text-slate-700">Μέτρηση<select required value={readingId} onChange={event => setReadingId(event.target.value)} className={inputClass}><option value="">Επίλεξε αποθηκευμένη μέτρηση</option>{(selected.reading_history || []).map(reading => <option key={reading.id} value={reading.id}>{reading.timestamp ? new Date(reading.timestamp).toLocaleString('el-GR') : 'Χωρίς χρόνο'} · {reading.temperature.toFixed(1)}°C</option>)}</select></label>}<label className="text-sm font-medium text-slate-700">Χρόνος ενέργειας (τοπική ώρα)<input required type="datetime-local" value={eventOccurredAt} onChange={event => setEventOccurredAt(event.target.value)} className={inputClass}/></label><label className="text-sm font-medium text-slate-700 sm:col-span-2">Σημείωση ενέργειας{eventType === 'measurement_reviewed' ? ' (προαιρετική)' : ''}<textarea required={eventType !== 'measurement_reviewed'} value={eventDetails} onChange={event => setEventDetails(event.target.value)} maxLength={1000} className={`${inputClass} min-h-20`} /></label><button disabled={busy || !shift || (eventType === 'measurement_reviewed' && !(selected.reading_history || []).length)} className="rounded-lg bg-slate-900 px-4 py-3 font-semibold text-white disabled:opacity-50 sm:col-span-2">Καταχώριση ενέργειας</button></form> : <p className="mt-4 rounded-lg bg-amber-50 p-3 text-sm text-amber-900">Η συγκατάθεση δεν επιτρέπει καταχώριση μέτρησης ή νοσηλευτικής ενέργειας σε αυτό το προφίλ.</p>}
            </section>

            {canWriteClinical ? <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"><h2 className="font-bold text-slate-900">Κλινική εγγραφή · κρυπτογραφημένη αποθήκευση</h2><form onSubmit={saveRecord} className="mt-3 space-y-3"><label className="block text-sm font-medium text-slate-700">Τύπος εγγραφής<select value={recordType} onChange={event => { const nextType = event.target.value; setRecordType(nextType); setRecordForm(emptyClinicalForm(nextType)); }} className={inputClass}>{recordOptions.map(type => <option key={type} value={type}>{recordLabels[type]}</option>)}</select></label><div className="grid gap-3 sm:grid-cols-2">{clinicalFields[recordType].map(({ key, kind }) => <label key={key} className={`block text-sm font-medium text-slate-700 ${kind === 'textarea' ? 'sm:col-span-2' : ''}`}>{clinicalFieldLabels[key]}{kind === 'textarea' ? <textarea required value={recordForm[key] || ''} onChange={event => setRecordForm(current => ({ ...current, [key]: event.target.value }))} maxLength={4000} className={`${inputClass} min-h-24`} /> : key === 'reading_id' ? <select required value={recordForm[key] || ''} onChange={event => setRecordForm(current => ({ ...current, [key]: event.target.value }))} className={inputClass}><option value="">Επίλεξε αποθηκευμένη μέτρηση</option>{(selected.reading_history || []).map(reading => <option key={reading.id} value={reading.id}>{reading.timestamp ? new Date(reading.timestamp).toLocaleString('el-GR') : 'Χωρίς χρόνο'} · {reading.temperature.toFixed(1)}°C</option>)}</select> : key === 'order_record_id' ? <select required value={recordForm[key] || ''} onChange={event => { const orderId = event.target.value; const order = records.find(item => item.id === Number(orderId) && item.record_type === 'medication_order'); setRecordForm(current => ({ ...current, order_record_id: orderId, medication: String(order?.content.medication || ''), dose: String(order?.content.dose || '') })); }} className={inputClass}><option value="">Επίλεξε εγκεκριμένη ιατρική εντολή</option>{records.filter(item => item.record_type === 'medication_order').map(order => <option key={order.id} value={order.id}>#{order.id} · {String(order.content.medication || 'Αγωγή')} · {String(order.content.dose || '')}</option>)}</select> : <input required type={kind === 'datetime' ? 'datetime-local' : 'text'} value={recordForm[key] || ''} onChange={event => setRecordForm(current => ({ ...current, [key]: event.target.value }))} maxLength={kind === 'datetime' ? undefined : 500} className={inputClass} />}</label>)}</div>{recordType !== 'medication_administration' && <label className="block text-sm font-medium text-slate-700">Χρόνος συμβάντος (τοπική ώρα)<input required type="datetime-local" value={recordOccurredAt} onChange={event => setRecordOccurredAt(event.target.value)} className={inputClass}/></label>}{recordType === 'medication_administration' && <p className="rounded-lg bg-amber-50 p-3 text-xs leading-5 text-amber-900">Η καταχώριση επιτρέπεται μόνο για ιατρική εντολή του ίδιου ασθενούς. Ο χρόνος χορήγησης καταγράφεται ως χρόνος συμβάντος.</p>}{recordType === 'measurement_observation' && !(selected.reading_history || []).length && <p className="rounded-lg bg-amber-50 p-3 text-xs text-amber-900">Δεν υπάρχουν αποθηκευμένες μετρήσεις για σύνδεση με την παρατήρηση.</p>}<p className="text-xs leading-5 text-slate-500">Η εφαρμογή δεν επιβεβαιώνει ιατρική ορθότητα ούτε αντικαθιστά HIS/EMR. Οι εγγραφές αποθηκεύονται ως χρονολογημένες προσθήκες.</p><button disabled={busy || (recordType === 'measurement_observation' && !(selected.reading_history || []).length) || (recordType === 'medication_administration' && !records.some(item => item.record_type === 'medication_order'))} className="w-full rounded-lg bg-cyan-900 px-4 py-3 font-semibold text-white disabled:opacity-50">Προσθήκη στον φάκελο</button></form></section> : <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-950">Η συγκατάθεση αυτού του ασθενούς δεν περιλαμβάνει τον κλινικό φάκελο. Διαθέσιμη είναι μόνο η καταγραφή συμβάντων που αντιστοιχεί στα ενεργά δικαιώματα.</div>}

            <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"><h2 className="font-bold text-slate-900">Χρονολόγιο βάρδιας</h2>{events.length === 0 ? <p className="mt-3 text-sm text-slate-500">Δεν υπάρχουν ενέργειες σε αυτή τη βάρδια.</p> : <ul className="mt-3 space-y-2">{events.map(item => <li key={item.id} className="rounded-lg bg-slate-50 p-3 text-sm"><strong>{eventLabels[item.event_type] || item.event_type}</strong> · {item.staff_name || `#${item.staff_id}`}<p className="text-xs text-slate-500">Συνέβη {new Date(item.occurred_at).toLocaleString('el-GR')} · καταγράφηκε {new Date(item.recorded_at).toLocaleString('el-GR')}</p>{item.details && <p className="mt-1 text-slate-700">{item.details}</p>}</li>)}</ul>}</section>
            {canWriteClinical && <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"><h2 className="font-bold text-slate-900">Κλινικό ιστορικό</h2>{records.length === 0 ? <p className="mt-3 text-sm text-slate-500">Δεν υπάρχουν κλινικές εγγραφές.</p> : <ul className="mt-3 space-y-2">{records.map(item => <li key={item.id} className="rounded-lg border border-slate-100 p-3 text-sm"><strong>{recordLabels[item.record_type] || item.record_type}</strong> · {item.created_by_name || `#${item.created_by}`}<p className="text-xs text-slate-500">Συνέβη {new Date(item.occurred_at).toLocaleString('el-GR')} · καταγράφηκε {new Date(item.recorded_at).toLocaleString('el-GR')}</p><dl className="mt-2 grid gap-2 sm:grid-cols-2">{Object.entries(item.content).map(([key, value]) => <div key={key}><dt className="text-xs font-semibold text-slate-500">{clinicalFieldLabels[key] || key}</dt><dd className="whitespace-pre-wrap break-words text-slate-800">{String(value)}</dd></div>)}</dl></li>)}</ul>}</section>}
          </>}
        </section>
      </div>
    </div>
  </main>
  );
}

const inputClass = 'mt-1.5 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5';
