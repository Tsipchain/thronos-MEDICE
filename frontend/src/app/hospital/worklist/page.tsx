'use client';

import Link from 'next/link';
import { FormEvent, useCallback, useEffect, useState } from 'react';
import {
  acknowledgeHospitalAlert,
  assignHospitalBed,
  clearHospitalSession,
  createHospitalBed,
  getHospitalAlerts,
  getHospitalBeds,
  getHospitalMe,
  getHospitalPushVapidPublicKey,
  getHospitalToken,
  HospitalAlert,
  HospitalBed,
  HospitalStaff,
  lookupPatient,
  PatientLookup,
  provisionHospitalStaff,
  releaseHospitalBed,
  releaseHospitalBedByInventory,
  resolveHospitalAlert,
  removeHospitalPushSubscription,
  saveHospitalPushSubscription,
} from '@/lib/hospitalApi';
import { useRouter } from 'next/navigation';

function statusCode(error: unknown): number | undefined {
  return typeof error === 'object' && error !== null && 'status' in error
    ? Number((error as { status?: number }).status)
    : undefined;
}

function displayDate(value: string | null | undefined): string {
  return value ? new Date(value).toLocaleString('el-GR') : '—';
}

function decodeVapidKey(value: string): Uint8Array {
  const padded = value.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - value.length % 4) % 4);
  const raw = window.atob(padded);
  return Uint8Array.from(raw, character => character.charCodeAt(0));
}

const scopeLabels: Record<string, string> = {
  care_summary: 'Σύνοψη φροντίδας',
  vitals: 'Μετρήσεις',
  fever_history: 'Ιστορικό πυρετού',
  preferences: 'Προτιμήσεις',
  clinical_records: 'Κλινικός φάκελος',
};

export default function HospitalWorklistPage() {
  const router = useRouter();
  const [staff, setStaff] = useState<HospitalStaff | null>(null);
  const [alerts, setAlerts] = useState<HospitalAlert[]>([]);
  const [beds, setBeds] = useState<HospitalBed[]>([]);
  const [patient, setPatient] = useState<PatientLookup | null>(null);
  const [healthIdType, setHealthIdType] = useState('amka');
  const [healthId, setHealthId] = useState('');
  const [selectedBed, setSelectedBed] = useState('');
  const [pageError, setPageError] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [notificationPermission, setNotificationPermission] = useState('unsupported');
  const [pushStatus, setPushStatus] = useState('unknown');
  const [bedWard, setBedWard] = useState('');
  const [bedCode, setBedCode] = useState('');
  const [staffName, setStaffName] = useState('');
  const [staffEmail, setStaffEmail] = useState('');
  const [staffPassword, setStaffPassword] = useState('');
  const [staffRole, setStaffRole] = useState<'nurse' | 'doctor'>('nurse');
  const refresh = useCallback(async () => {
    try {
      const currentStaff = await getHospitalMe();
      if (currentStaff.role === 'admin') {
        router.replace('/hospital/admin');
        return;
      }
      const [nextAlerts, nextBeds] = await Promise.all([getHospitalAlerts(), getHospitalBeds()]);
      setStaff(currentStaff);
      setAlerts(nextAlerts);
      setBeds(nextBeds);
      setPageError('');

    } catch (error) {
      if (statusCode(error) === 401) {
        clearHospitalSession();
        router.replace('/hospital/login');
        return;
      }
      setPageError(error instanceof Error ? error.message : 'Δεν ήταν δυνατή η ανανέωση της λίστας.');
    }
  }, [router]);

  useEffect(() => {
    if (!getHospitalToken()) {
      router.replace('/hospital/login');
      return;
    }
    if (typeof window !== 'undefined' && 'Notification' in window) {
      setNotificationPermission(Notification.permission);
    }
    if (typeof window !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window) {
      void navigator.serviceWorker.getRegistration('/hospital/').then(async registration => {
        const subscription = await registration?.pushManager.getSubscription();
        setPushStatus(subscription ? 'registered' : 'unregistered');
      }).catch(() => setPushStatus('unavailable'));
    } else {
      setPushStatus('unavailable');
    }
    void refresh();
    const timer = window.setInterval(() => void refresh(), 15000);
    return () => window.clearInterval(timer);
  }, [refresh, router]);

  async function signOut() {
    let subscription: PushSubscription | null = null;
    try {
      const registration = await navigator.serviceWorker?.getRegistration('/hospital/');
      subscription = await registration?.pushManager.getSubscription() || null;
      const value = subscription?.toJSON();
      if (subscription && value?.endpoint && value.keys?.p256dh && value.keys?.auth) {
        await removeHospitalPushSubscription({
          endpoint: value.endpoint,
          keys: { p256dh: value.keys.p256dh, auth: value.keys.auth },
        });
      }
    } catch { /* the server-side account remains protected by sign-out and subscription expiry */ }
    try { await subscription?.unsubscribe(); } catch { /* the app session is still cleared below */ }
    clearHospitalSession();
    router.replace('/hospital/login');
  }

  async function searchPatient(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setPageError('');
    setMessage('');
    setPatient(null);
    try {
      const result = await lookupPatient(healthIdType, healthId);
      setPatient(result);
      setSelectedBed('');
      setHealthId('');
    } catch (error) {
      setPageError(error instanceof Error ? error.message : 'Η αναζήτηση δεν ολοκληρώθηκε.');
    } finally {
      setBusy(false);
    }
  }

  async function changeAlert(alertId: number, action: 'acknowledge' | 'resolve') {
    setBusy(true);
    setPageError('');
    try {
      if (action === 'acknowledge') await acknowledgeHospitalAlert(alertId);
      else await resolveHospitalAlert(alertId);
      await refresh();
    } catch (error) {
      setPageError(error instanceof Error ? error.message : 'Η ενημέρωση ειδοποίησης απέτυχε.');
    } finally {
      setBusy(false);
    }
  }

  async function saveBedAssignment() {
    if (!patient || !selectedBed) return;
    setBusy(true);
    setPageError('');
    try {
      await assignHospitalBed(patient.patient_id, Number(selectedBed));
      const bed = beds.find(row => row.id === Number(selectedBed));
      setPatient(current => current ? { ...current, bed_assignment: bed ? { ward: bed.ward, bed_code: bed.bed_code } : null } : current);
      setMessage('Η θέση καταχωρίστηκε στον τοπικό πίνακα MEDICE. Δεν ενημερώθηκε το σύστημα εισαγωγών του νοσοκομείου.');
      setSelectedBed('');
      await refresh();
    } catch (error) {
      setPageError(error instanceof Error ? error.message : 'Δεν ήταν δυνατή η καταχώριση της θέσης.');
    } finally {
      setBusy(false);
    }
  }

  async function removeBedAssignment() {
    if (!patient) return;
    setBusy(true);
    setPageError('');
    try {
      await releaseHospitalBed(patient.patient_id);
      setPatient(current => current ? { ...current, bed_assignment: null } : current);
      setMessage('Η τοπική ανάθεση κλίνης αποδεσμεύτηκε.');
      await refresh();
    } catch (error) {
      setPageError(error instanceof Error ? error.message : 'Δεν ήταν δυνατή η αποδέσμευση της θέσης.');
    } finally {
      setBusy(false);
    }
  }

  async function releaseInventoryBed(bedId: number) {
    setBusy(true);
    setPageError('');
    try {
      await releaseHospitalBedByInventory(bedId);
      const released = beds.find(bed => bed.id === bedId);
      setPatient(current => current && released && current.bed_assignment?.ward === released.ward && current.bed_assignment?.bed_code === released.bed_code
        ? { ...current, bed_assignment: null }
        : current);
      setMessage('Η τοπική θέση αποδεσμεύτηκε. Δεν ενημερώθηκε το σύστημα εισαγωγών του νοσοκομείου.');
      await refresh();
    } catch (error) {
      setPageError(error instanceof Error ? error.message : 'Δεν ήταν δυνατή η αποδέσμευση της θέσης.');
    } finally {
      setBusy(false);
    }
  }

  async function addBed(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setPageError('');
    setMessage('');
    try {
      await createHospitalBed(bedWard, bedCode);
      setBedWard('');
      setBedCode('');
      setMessage('Η κλίνη προστέθηκε στον τοπικό κατάλογο MEDICE.');
      await refresh();
    } catch (error) {
      setPageError(error instanceof Error ? error.message : 'Δεν ήταν δυνατή η προσθήκη κλίνης.');
    } finally {
      setBusy(false);
    }
  }

  async function addStaff(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setPageError('');
    setMessage('');
    try {
      await provisionHospitalStaff({ name: staffName, email: staffEmail, temporary_password: staffPassword, role: staffRole });
      setStaffName('');
      setStaffEmail('');
      setStaffPassword('');
      setMessage('Ο λογαριασμός δημιουργήθηκε. Δώσε τον προσωρινό κωδικό στο μέλος προσωπικού από εγκεκριμένο ασφαλές κανάλι.');
    } catch (error) {
      setPageError(error instanceof Error ? error.message : 'Δεν ήταν δυνατή η δημιουργία λογαριασμού.');
    } finally {
      setBusy(false);
    }
  }

  async function enableNotifications() {
    if (!('Notification' in window) || !('serviceWorker' in navigator) || !('PushManager' in window)) {
      setNotificationPermission('unsupported');
      setPushStatus('unavailable');
      setPageError('Η συσκευή ή το πρόγραμμα περιήγησης δεν υποστηρίζει push ειδοποιήσεις PWA. Η λίστα παραμένει διαθέσιμη όσο η εφαρμογή είναι ανοιχτή.');
      return;
    }
    const isIos = /iphone|ipad|ipod/i.test(navigator.userAgent);
    const isInstalled = window.matchMedia('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
    if (isIos && !isInstalled) {
      setPageError('Σε iPhone/iPad οι ειδοποιήσεις push λειτουργούν όταν το MEDICE έχει προστεθεί στην Αρχική οθόνη και ανοίγει ως εφαρμογή.');
      return;
    }
    setPageError('');
    try {
      const permission = await Notification.requestPermission();
      setNotificationPermission(permission);
      if (permission !== 'granted') {
        setPushStatus(permission === 'denied' ? 'denied' : 'unregistered');
        return;
      }
      const registration = await navigator.serviceWorker.register('/medice-hospital-sw.js', { scope: '/hospital/' });
      await navigator.serviceWorker.ready;
      const vapid = await getHospitalPushVapidPublicKey();
      let subscription = await registration.pushManager.getSubscription();
      if (!subscription) {
        subscription = await registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: decodeVapidKey(vapid.public_key) as BufferSource,
        });
      }
      const value = subscription.toJSON();
      if (!value.endpoint || !value.keys?.p256dh || !value.keys?.auth) {
        throw new Error('Το πρόγραμμα περιήγησης δεν επέστρεψε πλήρη στοιχεία εγγραφής push.');
      }
      await saveHospitalPushSubscription({ endpoint: value.endpoint, keys: { p256dh: value.keys.p256dh, auth: value.keys.auth } });
      setPushStatus('registered');
      setMessage('Οι push ειδοποιήσεις ενεργοποιήθηκαν για αυτή τη συσκευή. Το μήνυμα δεν περιέχει στοιχεία ασθενή.');
    } catch (error) {
      setPushStatus('failed');
      setPageError(error instanceof Error ? error.message : 'Δεν ολοκληρώθηκε η εγγραφή push. Έλεγξε τη ρύθμιση VAPID του περιβάλλοντος.');
    }
  }

  const canManagePreferences = Boolean(patient?.allowed_scopes.includes('preferences') || patient?.allowed_scopes.includes('care_summary'));
  const availableBeds = beds.filter(bed => !bed.occupied || patient?.bed_assignment?.ward === bed.ward && patient?.bed_assignment?.bed_code === bed.bed_code);

  return (
    <main className="min-h-screen bg-slate-100">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-4 sm:px-6">
          <div><Link href="/hospital" className="font-bold text-slate-950">🏥 ThronomedICE</Link><p className="text-xs text-slate-500">Νοσηλευτικό περιβάλλον · τοπική λειτουργία MEDICE</p></div>
          <div className="flex items-center gap-3 text-sm"><span className="hidden text-slate-600 sm:inline">{staff ? `${staff.name} · ${staff.hospital_name || `Νοσοκομείο ${staff.hospital_id}`}` : 'Φόρτωση λογαριασμού…'}</span>{staff?.role === 'admin' && <Link href="/hospital/admin" className="rounded-lg border border-cyan-800 px-3 py-2 font-semibold text-cyan-900">Προσωπικό & βάρδιες</Link>}{staff?.is_department_supervisor && <Link href="/hospital/department" className="rounded-lg border border-cyan-800 px-3 py-2 font-semibold text-cyan-900">Το τμήμα μου</Link>}<Link href="/hospital/shift" className="rounded-lg bg-cyan-900 px-3 py-2 font-semibold text-white">Βάρδια & φάκελος</Link><button onClick={() => void signOut()} className="rounded-lg border border-slate-300 px-3 py-2 font-semibold text-slate-700">Έξοδος</button></div>
        </div>
      </header>

      <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6">
        <div role="status" className="mb-5 rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm leading-6 text-amber-950">
          <strong>Ελεγχόμενη νοσοκομειακή προεπισκόπηση.</strong> Οι μετρήσεις εμφανίζονται μόνο με ενεργή, επιβεβαιωμένη συγκατάθεση. Η ειδοποίηση θερμοκρασίας είναι ένδειξη προς έλεγχο, όχι διάγνωση. Οι κλίνες τηρούνται μόνο στο MEDICE και δεν ενημερώνουν HIS/EMR/ADT.
        </div>

        {(pageError || message) && <div role={pageError ? 'alert' : 'status'} className={`mb-4 rounded-lg p-3 text-sm ${pageError ? 'bg-red-50 text-red-800' : 'bg-emerald-50 text-emerald-900'}`}>{pageError || message}</div>}

        <div className="grid gap-5 lg:grid-cols-[1.05fr_0.95fr]">
          <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div><h1 className="text-xl font-bold text-slate-950">Λίστα παρατηρήσεων</h1><p className="mt-1 text-sm text-slate-600">Ανανέωση ανά 15 δευτερόλεπτα όσο η οθόνη είναι ανοιχτή.</p></div>
              {pushStatus !== 'registered' && pushStatus !== 'unavailable' && notificationPermission !== 'denied' && <button onClick={() => void enableNotifications()} className="rounded-lg border border-cyan-800 px-3 py-2 text-xs font-semibold text-cyan-900">Ενεργοποίηση push στο PWA</button>}
              {pushStatus === 'registered' && <span className="rounded-full bg-emerald-50 px-3 py-1 text-xs font-semibold text-emerald-800">Push εγγεγραμμένο στη συσκευή</span>}
              {pushStatus === 'unavailable' && <span className="text-xs text-slate-500">Push μη διαθέσιμο σε αυτό το περιβάλλον</span>}
            </div>
            {alerts.length === 0 ? <p className="mt-5 rounded-lg bg-slate-50 p-4 text-sm text-slate-600">Δεν υπάρχουν ενεργές παρατηρήσεις με διαθέσιμη συγκατάθεση.</p> :
              <div className="mt-4 space-y-3">{alerts.map(alert => <article key={alert.id} className="rounded-xl border border-rose-200 bg-rose-50/60 p-4">
                <div className="flex flex-wrap items-start justify-between gap-3"><div><p className="font-semibold text-slate-950">{alert.patient_name}</p><p className="mt-1 text-sm text-slate-700">Παρατήρηση θερμοκρασίας: <strong>{alert.value_celsius.toFixed(1)}°C</strong></p><p className="mt-1 text-xs text-slate-500">{displayDate(alert.created_at)} · {alert.status === 'open' ? 'Νέα' : 'Έχει αναληφθεί'}</p><p className="mt-1 text-xs text-slate-500">Ειδοποίηση: {alert.notification_status === 'provider_accepted' ? `ο πάροχος ${alert.notification_provider || 'push'} την αποδέχθηκε ${alert.notification_provider_accepted_at ? `στις ${displayDate(alert.notification_provider_accepted_at)}` : ''} (χωρίς επιβεβαίωση παραλαβής στη συσκευή)` : alert.notification_status === 'queued' ? 'σε αναμονή αποστολής' : alert.notification_status === 'not_configured' ? 'η αποστολή push δεν έχει ρυθμιστεί' : alert.notification_status === 'failed' ? 'αποτυχία αποστολής' : alert.notification_status === 'not_registered' ? 'δεν έχει καταχωριστεί συσκευή προσωπικού' : 'δεν υπάρχει καταγραφή αποστολής'}</p>{alert.acknowledged_at && <p className="mt-1 text-xs text-slate-500">Ανάληψη από # {alert.acknowledged_by} · {displayDate(alert.acknowledged_at)}</p>}</div><div className="flex gap-2">{alert.status === 'open' && <button disabled={busy} onClick={() => void changeAlert(alert.id, 'acknowledge')} className="rounded-lg bg-slate-900 px-3 py-2 text-xs font-semibold text-white disabled:opacity-50">Ανάληψη</button>}<button disabled={busy} onClick={() => void changeAlert(alert.id, 'resolve')} className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 disabled:opacity-50">Ολοκλήρωση</button></div></div>
              </article>)}</div>}
            <p className="mt-3 text-xs text-slate-500">Οι ειδοποιήσεις είναι γενικές και ζητούν έλεγχο στη σύνδεση του MEDICE· δεν περιέχουν στοιχεία ασθενή και δεν αποτελούν απόδειξη παραλαβής ή υπηρεσία επείγουσας κλήσης. Η λίστα ανανεώνεται ανά 15 δευτερόλεπτα όσο η εφαρμογή είναι ανοιχτή.</p>
            {notificationPermission === 'denied' && <p className="mt-2 text-xs text-amber-800">Οι ειδοποιήσεις έχουν αποκλειστεί από τις ρυθμίσεις της συσκευής. Άλλαξέ το από τις ρυθμίσεις εφαρμογής και άνοιξε ξανά το PWA.</p>}
          </section>

          <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <h2 className="text-xl font-bold text-slate-950">Αναζήτηση ασθενούς</h2>
            <p className="mt-1 text-sm text-slate-600">Η αναζήτηση ΑΜΚΑ επιστρέφει δεδομένα μόνο για ενεργή πρόσβαση με συγκατάθεση επιβεβαιωμένη στην αλυσίδα.</p>
            <form onSubmit={searchPatient} className="mt-4 flex flex-col gap-2 sm:flex-row">
              <select aria-label="Τύπος αναγνωριστικού" value={healthIdType} onChange={event => setHealthIdType(event.target.value)} className="rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm"><option value="amka">ΑΜΚΑ</option><option value="nhs">NHS</option><option value="kvnr">KVNR</option><option value="svnr">SVNR</option></select>
              <input aria-label="Αριθμός ταυτοποίησης υγείας" inputMode="numeric" autoComplete="off" required minLength={4} maxLength={40} value={healthId} onChange={event => setHealthId(event.target.value)} placeholder="Αριθμός υγείας" className="min-w-0 flex-1 rounded-lg border border-slate-300 px-3 py-2.5 text-sm" />
              <button disabled={busy} className="rounded-lg bg-cyan-900 px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-50">Αναζήτηση</button>
            </form>
            {patient && <div className="mt-5 border-t border-slate-200 pt-5">
              <div className="flex flex-wrap items-start justify-between gap-3"><div><h3 className="text-lg font-bold text-slate-950">{patient.name}</h3><p className="text-sm text-slate-600">{patient.birth_date ? `Ημ. γέννησης: ${patient.birth_date}` : 'Δεν υπάρχει ημερομηνία γέννησης'} · {patient.health_id_label}</p></div><span className="rounded-full bg-emerald-50 px-3 py-1 text-xs font-semibold text-emerald-800">Συγκατάθεση ενεργή έως {new Date(patient.consent_expires_at).toLocaleDateString('el-GR')}</span></div>
              <div className="mt-3 flex flex-wrap gap-2">{patient.allowed_scopes.map(scope => <span key={scope} className="rounded-full bg-slate-100 px-2.5 py-1 text-xs text-slate-700">{scopeLabels[scope] || scope}</span>)}</div>
              {patient.active_alert && <p className="mt-4 rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-900">Ενεργή παρατήρηση: {patient.active_alert.value_celsius.toFixed(1)}°C · {patient.active_alert.status}</p>}

              {patient.preferences && <div className="mt-4 rounded-lg bg-slate-50 p-3 text-sm"><h4 className="font-semibold text-slate-900">Προτιμήσεις ασθενούς</h4><p className="mt-2 text-slate-700">Γλώσσα: {patient.preferences.language} · Περιβάλλον: {patient.preferences.preferred_environment}</p><p className="mt-1 text-slate-700">Υποστήριξη μετακίνησης: {patient.preferences.mobility_assistance ? 'Ναι' : 'Όχι'} · Διερμηνεία: {patient.preferences.interpreter_required ? patient.preferences.interpreter_language || 'Ναι' : 'Όχι'}</p></div>}

              {patient.reading_history && <div className="mt-4"><h4 className="font-semibold text-slate-900">Πρόσφατες μετρήσεις</h4>{patient.reading_history.length === 0 ? <p className="mt-2 text-sm text-slate-500">Δεν έχουν αποθηκευτεί μετρήσεις.</p> : <div className="mt-2 overflow-x-auto rounded-lg border border-slate-200"><table className="w-full text-left text-xs"><thead className="bg-slate-50 text-slate-500"><tr><th className="p-2">Χρόνος</th><th className="p-2">Θερμοκρ.</th><th className="p-2">SpO₂</th><th className="p-2">Παλμοί</th><th className="p-2">Πίεση</th></tr></thead><tbody className="divide-y divide-slate-100">{patient.reading_history.slice(0, 20).map((reading, index) => <tr key={`${reading.timestamp}-${index}`}><td className="whitespace-nowrap p-2">{displayDate(reading.timestamp)}</td><td className="p-2">{reading.temperature.toFixed(1)}°C</td><td className="p-2">{reading.spo2 === null ? '—' : `${reading.spo2}%`}</td><td className="p-2">{reading.bpm === null ? '—' : reading.bpm}</td><td className="p-2">{reading.systolic === null || reading.diastolic === null ? '—' : `${reading.systolic}/${reading.diastolic}`}</td></tr>)}</tbody></table></div>}</div>}

              {patient.fever_history && <div className="mt-4"><h4 className="font-semibold text-slate-900">Ιστορικό επεισοδίων πυρετού</h4>{patient.fever_history.length === 0 ? <p className="mt-2 text-sm text-slate-500">Δεν υπάρχει καταγεγραμμένο επεισόδιο.</p> : <ul className="mt-2 space-y-1 text-sm text-slate-700">{patient.fever_history.slice(0, 20).map((event, index) => <li key={`${event.start_time}-${index}`}>{displayDate(event.start_time)} · μέγιστη τιμή {event.peak_temp.toFixed(1)}°C</li>)}</ul>}</div>}

              <div className="mt-5 rounded-xl border border-slate-200 p-4"><div className="flex flex-wrap items-start justify-between gap-2"><div><h4 className="font-semibold text-slate-900">Τοπική θέση κλίνης</h4><p className="mt-1 text-xs leading-5 text-slate-500">Η εγγραφή είναι μόνο στο MEDICE. Δεν αποτελεί εισαγωγή/μεταφορά και δεν συγχρονίζεται με HIS/EMR/ADT.</p></div>{patient.bed_assignment && <p className="text-sm font-semibold text-cyan-900">{patient.bed_assignment.ward} · {patient.bed_assignment.bed_code}</p>}</div>
                {canManagePreferences ? <div className="mt-3 flex flex-col gap-2 sm:flex-row">{patient.bed_assignment ? <button disabled={busy} onClick={() => void removeBedAssignment()} className="rounded-lg border border-slate-300 px-3 py-2 text-sm font-semibold text-slate-700 disabled:opacity-50">Αποδέσμευση τοπικής θέσης</button> : <><select value={selectedBed} onChange={event => setSelectedBed(event.target.value)} className="min-w-0 flex-1 rounded-lg border border-slate-300 px-3 py-2 text-sm"><option value="">Επιλογή διαθέσιμης θέσης</option>{availableBeds.map(bed => <option key={bed.id} value={bed.id}>{bed.ward} · {bed.bed_code}</option>)}</select><button disabled={busy || !selectedBed} onClick={() => void saveBedAssignment()} className="rounded-lg bg-cyan-900 px-3 py-2 text-sm font-semibold text-white disabled:opacity-50">Καταχώριση</button></>}</div> : <p className="mt-2 text-xs text-amber-800">Η συγκατάθεση δεν περιλαμβάνει προτιμήσεις/διαχείριση θέσης.</p>}
              </div>
            </div>}
          </section>
        </div>

        <section className="mt-5 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"><div className="flex flex-wrap items-end justify-between gap-2"><div><h2 className="text-lg font-bold text-slate-950">Κλίνες MEDICE</h2><p className="mt-1 text-sm text-slate-600">Τοπικός κατάλογος για τη συγκεκριμένη προεπισκόπηση. Δεν είναι επίσημη διαθεσιμότητα νοσοκομείου.</p></div><span className="text-xs text-slate-500">{beds.filter(bed => !bed.occupied).length} διαθέσιμες · {beds.filter(bed => bed.occupied).length} κατειλημμένες</span></div>
          {beds.length === 0 ? <p className="mt-4 rounded-lg bg-slate-50 p-4 text-sm text-slate-600">Δεν έχουν καταχωριστεί κλίνες από διαχειριστή.</p> : <div className="mt-4 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">{beds.map(bed => <article key={bed.id} className="flex items-center justify-between gap-3 rounded-lg border border-slate-200 p-3"><div><p className="font-semibold text-slate-900">{bed.ward} · {bed.bed_code}</p><p className={`mt-1 text-xs ${bed.occupied ? 'text-amber-800' : 'text-emerald-800'}`}>{bed.occupied ? 'Κατειλημμένη στο MEDICE' : 'Διαθέσιμη στο MEDICE'}</p></div>{bed.occupied && <button disabled={busy} onClick={() => void releaseInventoryBed(bed.id)} className="shrink-0 rounded-lg border border-slate-300 px-2.5 py-2 text-xs font-semibold text-slate-700 disabled:opacity-50">Αποδέσμευση</button>}</article>)}</div>}
        </section>

        {staff?.role === 'admin' && <section className="mt-5 grid gap-5 lg:grid-cols-2">
          <form onSubmit={addBed} className="rounded-2xl border border-slate-200 bg-white p-5"><h2 className="font-bold text-slate-950">Προσθήκη κλίνης MEDICE</h2><p className="mt-1 text-sm text-slate-600">Ο κατάλογος παραμένει τοπικός μέχρι να υπάρξει εγκεκριμένη διασύνδεση νοσοκομείου.</p><div className="mt-3 grid gap-2 sm:grid-cols-[1fr_1fr_auto]"><input required value={bedWard} onChange={event => setBedWard(event.target.value)} placeholder="Πτέρυγα" className="rounded-lg border border-slate-300 px-3 py-2 text-sm"/><input required value={bedCode} onChange={event => setBedCode(event.target.value)} placeholder="Κωδικός κλίνης" className="rounded-lg border border-slate-300 px-3 py-2 text-sm"/><button disabled={busy} className="rounded-lg bg-slate-900 px-3 py-2 text-sm font-semibold text-white disabled:opacity-50">Προσθήκη</button></div></form>

          <form onSubmit={addStaff} className="rounded-2xl border border-slate-200 bg-white p-5"><h2 className="font-bold text-slate-950">Λογαριασμός προσωπικού</h2><p className="mt-1 text-sm text-slate-600">Ατομικός λογαριασμός. Ο προσωρινός κωδικός δεν αποστέλλεται από την εφαρμογή.</p><div className="mt-3 grid gap-2 sm:grid-cols-2"><input required minLength={2} value={staffName} onChange={event => setStaffName(event.target.value)} placeholder="Ονοματεπώνυμο" className="rounded-lg border border-slate-300 px-3 py-2 text-sm"/><input required type="email" value={staffEmail} onChange={event => setStaffEmail(event.target.value)} placeholder="Email εργασίας" className="rounded-lg border border-slate-300 px-3 py-2 text-sm"/><input required minLength={12} type="password" autoComplete="new-password" value={staffPassword} onChange={event => setStaffPassword(event.target.value)} placeholder="Προσωρινός κωδικός · 12+ χαρακτήρες" className="rounded-lg border border-slate-300 px-3 py-2 text-sm"/><select value={staffRole} onChange={event => setStaffRole(event.target.value as 'nurse' | 'doctor')} className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"><option value="nurse">Νοσηλευτής</option><option value="doctor">Γιατρός</option></select></div><button disabled={busy} className="mt-3 rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">Δημιουργία λογαριασμού</button></form>
        </section>}

        <p className="mt-5 text-xs leading-5 text-slate-500">Η ροή εργασίας και η αποθήκευση είναι έτοιμες για ελεγχόμενο staging. Ειδοποιήσεις λειτουργούν κατά την ανανέωση της ανοιχτής οθόνης· δεν έχει ρυθμιστεί background push σε Android/iOS. Χωρίς τελικότητα blockchain, εγκεκριμένη νοσοκομειακή σύνδεση και πραγματικές δοκιμές συσκευών, δεν ανοίγει χρήση πραγματικών ασθενών.</p>
      </div>
    </main>
  );
}
