'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { registerDevice } from '@/lib/api';
import { connectDevice, disconnectDevice, discoverDeviceProfile, scanDevices, subscribeTemperature, type BleDevice } from '@/lib/deviceConnection';

export default function ConnectPage() {
  const router = useRouter();
  const stopNotifications = useRef<null | (() => Promise<void>)>(null);
  const [patient, setPatient] = useState<any>(null);
  const [devices, setDevices] = useState<BleDevice[]>([]);
  const [selected, setSelected] = useState<BleDevice | null>(null);
  const [profile, setProfile] = useState<any>(null);
  const [lastReading, setLastReading] = useState<any>(null);
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const raw = localStorage.getItem('medice_patient');
    if (!raw || !localStorage.getItem('medice_session_active')) { router.replace('/login'); return; }
    setPatient(JSON.parse(raw));
    return () => { void stopNotifications.current?.(); };
  }, [router]);

  const scan = async () => {
    setBusy(true); setStatus('Αναζήτηση πραγματικών συσκευών Bluetooth…'); setDevices([]);
    try {
      const found = await scanDevices();
      setDevices(found);
      setStatus(found.length ? `Βρέθηκαν ${found.length} συσκευές.` : 'Δεν βρέθηκε συσκευή. Βεβαιώσου ότι είναι ενεργή και κοντά στο κινητό.');
    } catch (error: any) {
      setStatus(error?.message || 'Η σάρωση Bluetooth δεν είναι διαθέσιμη.');
    } finally { setBusy(false); }
  };

  const connect = async (device: BleDevice) => {
    if (!patient?.id) return;
    setBusy(true); setStatus(`Σύνδεση με ${device.name || device.deviceId}…`);
    try {
      await connectDevice(device.deviceId);
      const discovered = await discoverDeviceProfile(device.deviceId, device.name || '');
      if (!['thronomedice-json', 'standard_health_thermometer', 'thermodoc-ieee11073', 'genial-t31-temperature'].includes(discovered.profile)) {
        throw new Error('Η συσκευή συνδέθηκε, αλλά το πρωτόκολλο μέτρησής της δεν έχει ενσωματωθεί ακόμη. Δεν θα καταχωριστεί ούτε θα αποθηκευτεί εικονική μέτρηση.');
      }
      const row = { ...device, profile: discovered.profile };
      await registerDevice({
        patient_id: patient.id,
        device_id: device.deviceId,
        device_type: device.name || 'Bluetooth thermometer',
        manufacturer: device.name || undefined,
        model: device.name || undefined,
        connection_mode: 'ble',
        ble_profile: discovered.profile,
        service_uuids_json: JSON.stringify(discovered.serviceUuids),
        temperature_unit: 'C',
      });
      setSelected(row); setProfile(discovered); setStatus('Συνδέθηκε. Ενεργοποίησε τη ζωντανή λήψη μετρήσεων.');
    } catch (error: any) {
      await disconnectDevice(device.deviceId);
      setStatus(error?.message || 'Δεν ολοκληρώθηκε η σύνδεση.');
    } finally { setBusy(false); }
  };

  const startLive = async () => {
    if (!selected || !patient?.id) return;
    setBusy(true); setStatus('Αναμονή πραγματικής μέτρησης από τη συσκευή…');
    try {
      stopNotifications.current = await subscribeTemperature(
        selected.deviceId,
        selected.name || '',
        patient.id,
        setLastReading,
        profile,
      );
      setStatus('Η ζωντανή λήψη είναι ενεργή. Οι μετρήσεις αποστέλλονται με τον λογαριασμό σου.');
    } catch (error: any) {
      setStatus(error?.message || 'Δεν ξεκίνησε η ζωντανή λήψη.');
    } finally { setBusy(false); }
  };

  const disconnect = async () => {
    await stopNotifications.current?.(); stopNotifications.current = null;
    if (selected) await disconnectDevice(selected.deviceId);
    setSelected(null); setProfile(null); setStatus('Η συσκευή αποσυνδέθηκε.');
  };

  return <main className="mx-auto min-h-screen max-w-2xl px-4 py-8">
    <Link href="/dashboard" className="text-sm font-semibold text-slate-500 hover:text-slate-900">← Πίσω στο προφίλ</Link>
    <h1 className="mt-4 text-3xl font-bold text-slate-950">Συσκευές Bluetooth</h1>
    <p className="mt-2 text-sm leading-6 text-slate-600">Ενεργό προφίλ: <strong>{patient?.name || '—'}</strong>. Υποστηρίζονται ThronomedICE, θερμόμετρα BLE Health Thermometer, ThermoDOC και Genial T31 με έλεγχο της μορφής κάθε πραγματικής μέτρησης.</p>
    <div className="mt-5 rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm leading-6 text-amber-950">
      Δεν καταχωρίζονται δοκιμαστικές ή τυχαίες τιμές. Η απευθείας σύνδεση απαιτεί εγκατεστημένη εφαρμογή iOS ή Android με ενεργό Bluetooth bridge· το PWA σε browser δεν παρέχει σταθερό BLE, ιδιαίτερα στο iPhone. Η πρώτη σύνδεση ζητά άδεια από το λειτουργικό και αποθηκεύονται μόνο μετρήσεις που περνούν έλεγχο μορφής και ορίων.
    </div>
    <section className="mt-5 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
      <div className="flex flex-wrap gap-3">
        <button onClick={scan} disabled={busy || !!selected} className="rounded-lg bg-slate-900 px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-50">{busy && !selected ? 'Σάρωση…' : 'Σάρωση συσκευών'}</button>
        {selected && <><button onClick={startLive} disabled={busy} className="rounded-lg bg-cyan-800 px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-50">Έναρξη μετρήσεων</button><button onClick={disconnect} className="rounded-lg border border-slate-300 px-4 py-2.5 text-sm font-semibold text-slate-700">Αποσύνδεση</button></>}
      </div>
      {status && <p role="status" className="mt-4 text-sm text-slate-700">{status}</p>}
      {!selected && devices.length > 0 && <div className="mt-4 space-y-2">{devices.map(device => <button key={device.deviceId} onClick={() => connect(device)} className="w-full rounded-xl border border-slate-200 p-3 text-left hover:border-cyan-700 hover:bg-cyan-50"><span className="block font-semibold text-slate-900">{device.name}</span><span className="mt-1 block break-all text-xs text-slate-500">{device.deviceId}</span></button>)}</div>}
      {selected && <div className="mt-4 rounded-xl bg-slate-50 p-4 text-sm"><p><strong>Συσκευή:</strong> {selected.name}</p><p className="mt-1"><strong>Προφίλ:</strong> {profile?.profile}</p>{lastReading && (lastReading.error ? <p className="mt-3 text-red-700">{lastReading.error}</p> : <p className="mt-3 text-lg font-bold text-cyan-900">{lastReading.temperature?.toFixed?.(1)}°C</p>)}</div>}
    </section>
  </main>;
}
