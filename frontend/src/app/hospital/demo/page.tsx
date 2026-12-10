'use client';

import Link from 'next/link';
import { useMemo, useState } from 'react';

const cases = [
  {
    code: 'DEMO-00000000001', name: 'Δείγμα Ασθενή Α', age: 46, type: 'Ενήλικος', consent: 'Συγκατάθεση ασθενή · συνθετικό δείγμα',
    temperature: '38.4°C', spo2: '97%', bpm: '94 bpm', alert: 'Ενδεικτική ειδοποίηση πυρετού', environment: 'Ήσυχο περιβάλλον', support: 'Χωρίς πρόσθετη υποστήριξη',
    history: [['10:30', '38.4°C', 'Συνθετικό'], ['09:30', '38.1°C', 'Συνθετικό'], ['08:30', '37.6°C', 'Συνθετικό']], bed: 'A-12',
  },
  {
    code: 'DEMO-00000000002', name: 'Δείγμα Ασθενή Β', age: 12, type: 'Ανήλικος', consent: 'Συγκατάθεση κηδεμόνα · συνθετικό δείγμα',
    temperature: '37.2°C', spo2: '98%', bpm: '88 bpm', alert: '', environment: 'Κοντά στο νοσηλευτικό σταθμό', support: 'Βοήθεια μετακίνησης',
    history: [['10:30', '37.2°C', 'Συνθετικό'], ['09:30', '37.1°C', 'Συνθετικό'], ['08:30', '36.9°C', 'Συνθετικό']], bed: '—',
  },
];

export default function HospitalDemoPage() {
  const [query, setQuery] = useState('DEMO-00000000001');
  const [selectedCode, setSelectedCode] = useState('DEMO-00000000001');
  const [bed, setBed] = useState('');
  const [message, setMessage] = useState('');
  const result = useMemo(() => cases.find(patient => patient.code === selectedCode), [selectedCode]);

  const search = () => {
    const found = cases.find(patient => patient.code.toLowerCase() === query.trim().toLowerCase());
    setMessage(found ? '' : 'Δεν βρέθηκε δείγμα. Στην πραγματική υπηρεσία η αναζήτηση θα γίνεται μόνο με ενεργή συγκατάθεση ασθενή.');
    if (found) { setSelectedCode(found.code); setBed(''); }
  };

  return <main className="min-h-screen bg-slate-100">
    <header className="border-b border-slate-200 bg-white"><div className="mx-auto flex max-w-6xl items-center justify-between px-5 py-4"><Link href="/" className="font-bold text-slate-900">🏥 ThronomedICE</Link><Link href="/hospital" className="text-sm font-medium text-cyan-800">Συνεργασία νοσοκομείων →</Link></div></header>
    <div className="mx-auto max-w-6xl px-4 py-7 sm:px-6">
      <div role="status" className="mb-5 rounded-xl border-2 border-amber-400 bg-amber-50 p-4 text-sm leading-6 text-amber-950"><strong>ΣΥΝΘΕΤΙΚΗ ΠΡΟΕΠΙΣΚΟΠΗΣΗ — </strong>Όλα τα στοιχεία, οι αριθμοί DEMO, οι μετρήσεις και οι θέσεις κλίνης είναι τεχνητά δείγματα. Δεν γίνεται σύνδεση με ασθενή, ΑΜΚΑ, συσκευή ή νοσοκομειακό σύστημα.</div>

      <div className="flex flex-wrap items-end justify-between gap-4"><div><p className="text-sm font-semibold uppercase tracking-widest text-cyan-800">Νοσηλευτικό περιβάλλον · demo</p><h1 className="mt-1 text-3xl font-bold text-slate-950">Επισκόπηση ασθενούς</h1><p className="mt-1 text-sm text-slate-600">Ιστορικό · ειδοποιήσεις · προτιμήσεις · ενδεικτική τοποθέτηση κλίνης</p></div><span className="rounded-full border border-slate-300 bg-white px-3 py-1 text-xs font-semibold text-slate-600">Δείγματα μόνο</span></div>

      <section className="mt-6 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
        <label htmlFor="demo-id" className="mb-2 block text-sm font-semibold text-slate-800">Αναζήτηση ασθενούς · πεδίο επίδειξης</label>
        <div className="flex flex-col gap-2 sm:flex-row"><input id="demo-id" value={query} onChange={event => setQuery(event.target.value)} onKeyDown={event => event.key === 'Enter' && search()} className="min-w-0 flex-1 rounded-lg border border-slate-300 px-3 py-2.5 font-mono text-sm" placeholder="DEMO-00000000001"/><button onClick={search} className="rounded-lg bg-slate-900 px-4 py-2.5 text-sm font-semibold text-white">Αναζήτηση δείγματος</button></div>
        {message && <p role="status" className="mt-3 text-sm text-amber-800">{message}</p>}
      </section>

      {result && <>
        {result.alert && <div className="mt-5 rounded-xl border-2 border-red-300 bg-red-50 p-4 text-sm font-semibold text-red-900">⚠️ {result.alert} — όχι κλινική ειδοποίηση</div>}
        <section className="mt-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">{[
          ['Προφίλ', `${result.name} · ${result.age} ετών`], ['Θερμοκρασία', result.temperature], ['SpO₂', result.spo2], ['Καρδιακοί παλμοί', result.bpm],
        ].map(([label, value]) => <article key={label} className="rounded-2xl border border-slate-200 bg-white p-5"><p className="text-sm text-slate-500">{label}</p><p className="mt-2 text-xl font-bold text-slate-900">{value}</p><p className="mt-1 text-xs text-slate-400">Συνθετικό δείγμα</p></article>)}</section>

        <section className="mt-5 grid gap-5 lg:grid-cols-[1.2fr_0.8fr]">
          <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
            <div className="border-b border-slate-200 p-5"><h2 className="font-semibold text-slate-900">Ιστορικό δειγμάτων</h2><p className="mt-1 text-xs text-slate-500">Ο χρόνος και οι τιμές είναι εικονικά δεδομένα επίδειξης.</p></div>
            <div className="overflow-x-auto"><table className="w-full text-left text-sm"><thead className="bg-slate-50 text-xs uppercase text-slate-500"><tr><th className="px-5 py-3">Ώρα</th><th className="px-5 py-3">Θερμοκρασία</th><th className="px-5 py-3">Πηγή</th></tr></thead><tbody className="divide-y divide-slate-100">{result.history.map(([time, temperature, source]) => <tr key={time}><td className="px-5 py-3">{time}</td><td className="px-5 py-3">{temperature}</td><td className="px-5 py-3">{source}</td></tr>)}</tbody></table></div>
          </div>
          <div className="space-y-5">
            <article className="rounded-2xl border border-slate-200 bg-white p-5"><h2 className="font-semibold text-slate-900">Συγκατάθεση και προτιμήσεις</h2><p className="mt-3 rounded-lg bg-emerald-50 p-3 text-sm text-emerald-900">{result.consent}</p><p className="mt-3 text-sm text-slate-700"><strong>Περιβάλλον:</strong> {result.environment}</p><p className="mt-1 text-sm text-slate-700"><strong>Υποστήριξη:</strong> {result.support}</p><p className="mt-3 text-xs leading-5 text-slate-500">Στο live περιβάλλον αυτά εμφανίζονται μόνο αν ο ασθενής ή ο κηδεμόνας έχει επιτρέψει το συγκεκριμένο πεδίο.</p></article>
            <article className="rounded-2xl border border-slate-200 bg-white p-5"><h2 className="font-semibold text-slate-900">Ενδεικτική κλίνη</h2><p className="mt-2 text-sm text-slate-600">Διαθέσιμες θέσεις demo: A-12, A-14, B-03.</p><div className="mt-3 flex gap-2"><select value={bed} onChange={event => setBed(event.target.value)} className="min-w-0 flex-1 rounded-lg border border-slate-300 px-3 py-2 text-sm"><option value="">Επίλεξε θέση</option>{['A-12', 'A-14', 'B-03'].map(value => <option key={value}>{value}</option>)}</select><button disabled={!bed} onClick={() => setMessage(`Demo: επιλέχθηκε η θέση ${bed}. Δεν αποθηκεύτηκε σε σύστημα νοσοκομείου.`)} className="rounded-lg bg-cyan-800 px-3 py-2 text-sm font-semibold text-white disabled:opacity-40">Επιλογή</button></div>{result.bed !== '—' && <p className="mt-2 text-xs text-slate-500">Προηγούμενο δείγμα θέσης: {result.bed}</p>}</article>
          </div>
        </section>
      </>}

      <p className="mt-6 text-xs leading-5 text-slate-500">Η οθόνη σχεδιάζει ροή εργασίας για νοσηλευτικό προσωπικό. Δεν ειδοποιεί βάρδια, δεν αναζητά σε πραγματικό μητρώο και δεν προτείνει ή αποφασίζει κλίνη.</p>
    </div>
  </main>;
}
