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

const directorSamples = {
  staff: [
    { label: 'Νοσηλευτές', value: 24, color: '#0891b2' },
    { label: 'Γιατροί', value: 8, color: '#4f46e5' },
    { label: 'Διαχειριστές', value: 2, color: '#0f766e' },
  ],
  shifts: [
    { label: 'Σε εξέλιξη', value: 7, color: '#16a34a' },
    { label: 'Προγραμματισμένες', value: 5, color: '#0891b2' },
    { label: 'Ολοκληρωμένες σήμερα', value: 18, color: '#6366f1' },
  ],
  alerts: [
    { label: 'Ανοικτές', value: 3, color: '#dc2626' },
    { label: 'Σε αναγνώριση', value: 4, color: '#f59e0b' },
    { label: 'Επιλυμένες σήμερα', value: 16, color: '#16a34a' },
  ],
};

const workflowSteps = [
  'Έγκριση νοσοκομείου',
  'Λογαριασμοί και ρόλοι',
  'Βάρδιες τμήματος',
  'Push στο PWA νοσηλευτή',
];

function DemoDonut({ title, slices }: { title: string; slices: Array<{ label: string; value: number; color: string }> }) {
  const total = slices.reduce((sum, item) => sum + item.value, 0);
  let cursor = 0;
  const stops = slices.map(item => {
    const start = cursor;
    cursor += item.value / total * 100;
    return `${item.color} ${start}% ${cursor}%`;
  });
  return <article className="rounded-xl border border-slate-200 bg-white p-4">
    <h3 className="text-sm font-semibold text-slate-900">{title}</h3>
    <div className="mt-3 flex flex-wrap items-center gap-4">
      <div role="img" aria-label={`${title}: ${total} συνθετικές εγγραφές`} className="grid h-24 w-24 place-items-center rounded-full" style={{ background: `conic-gradient(${stops.join(', ')})` }}>
        <div className="grid h-14 w-14 place-items-center rounded-full bg-white text-lg font-bold text-slate-900">{total}</div>
      </div>
      <ul className="space-y-1.5 text-xs text-slate-700">{slices.map(item => <li key={item.label} className="flex items-center gap-2"><span aria-hidden="true" className="h-2.5 w-2.5 rounded-sm" style={{ backgroundColor: item.color }} />{item.label}: <strong>{item.value}</strong></li>)}</ul>
    </div>
  </article>;
}

export default function HospitalDemoPage() {
  const [query, setQuery] = useState('DEMO-00000000001');
  const [selectedCode, setSelectedCode] = useState('DEMO-00000000001');
  const [bed, setBed] = useState('');
  const [message, setMessage] = useState('');
  const [workflowStep, setWorkflowStep] = useState(0);
  const [demoSupervisorCreated, setDemoSupervisorCreated] = useState(false);
  const [demoNurseCreated, setDemoNurseCreated] = useState(false);
  const [demoShiftSaved, setDemoShiftSaved] = useState(false);
  const [demoPushSent, setDemoPushSent] = useState(false);
  const [demoPushOpened, setDemoPushOpened] = useState(false);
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

      <section className="mb-6 rounded-2xl border border-cyan-200 bg-white p-4 shadow-sm sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="text-xs font-semibold uppercase tracking-widest text-cyan-800">Οργάνωση νοσοκομείου · συνθετικό demo</p>
            <h2 className="mt-1 text-xl font-bold text-slate-950">Από τη δημιουργία ρόλων έως την ειδοποίηση βάρδιας</h2>
            <p className="mt-1 max-w-3xl text-sm leading-6 text-slate-600">Παρουσιάζει τη σχεδιαζόμενη ροή διαχείρισης προσωπικού ανά τμήμα και την εμφάνιση μιας ειδοποίησης στο PWA του νοσηλευτή. Τα κουμπιά αλλάζουν μόνο αυτή την προεπισκόπηση· δεν δημιουργούν λογαριασμούς, βάρδιες ή πραγματικά push.</p>
          </div>
          <span className="rounded-full border border-amber-300 bg-amber-50 px-3 py-1 text-xs font-semibold text-amber-900">Δεν αποστέλλεται σε συσκευή</span>
        </div>

        <div role="tablist" aria-label="Βήματα νοσοκομειακής ροής" className="mt-4 grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
          {workflowSteps.map((step, index) => <button key={step} type="button" role="tab" aria-selected={workflowStep === index} onClick={() => setWorkflowStep(index)} className={`rounded-xl border px-3 py-3 text-left text-sm font-semibold transition ${workflowStep === index ? 'border-cyan-800 bg-cyan-900 text-white' : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-cyan-50'}`}><span className="mr-2 opacity-70">0{index + 1}</span>{step}</button>)}
        </div>

        {workflowStep === 0 && <div className="mt-4 grid gap-3 lg:grid-cols-2">
          <article className="rounded-xl border border-slate-200 bg-slate-50 p-4"><p className="text-xs font-bold uppercase tracking-wide text-cyan-800">ThronosLabs · Super Admin</p><h3 className="mt-1 font-semibold text-slate-950">Επαλήθευση και δημιουργία tenant</h3><ol className="mt-2 list-inside list-decimal space-y-1 text-sm leading-6 text-slate-700"><li>Επιβεβαιώνει τον φορέα και τον εξουσιοδοτημένο εκπρόσωπο.</li><li>Δημιουργεί το νοσοκομείο και τον πρώτο Hospital Admin.</li><li>Κρατά τον tenant ανενεργό μέχρι τον τελικό έλεγχο και την καταβολή προκαταβολής.</li></ol></article>
          <article className="rounded-xl border border-slate-200 bg-slate-50 p-4"><p className="text-xs font-bold uppercase tracking-wide text-emerald-800">Hospital Admin · Διοίκηση</p><h3 className="mt-1 font-semibold text-slate-950">Οργάνωση τμημάτων και προσωπικού</h3><p className="mt-2 text-sm leading-6 text-slate-700">Ο admin δημιουργεί τη δομή των τμημάτων, ορίζει υπεύθυνο/η ανά τμήμα, δημιουργεί ή εισάγει τους λογαριασμούς προσωπικού και βλέπει συγκεντρωτικά λειτουργικά στοιχεία. Δεν αποκτά από αυτόν τον ρόλο πρόσβαση σε ιατρικό φάκελο.</p></article>
          <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs leading-5 text-amber-950 lg:col-span-2">Η ενεργοποίηση λογαριασμού ή η προκαταβολή δεν ενεργοποιεί από μόνη της κλινική χρήση. Πρόσβαση σε δεδομένα ασθενών απαιτεί ξεχωριστή έγκριση, κατάλληλο ρόλο, ενεργή συγκατάθεση και συμφωνημένο πρωτόκολλο.</div>
        </div>}

        {workflowStep === 1 && <div className="mt-4 grid gap-3 lg:grid-cols-3">
          <article className="rounded-xl border border-violet-200 bg-violet-50/50 p-4"><p className="text-xs font-bold uppercase tracking-wide text-violet-800">1 · Hospital Admin</p><h3 className="mt-1 font-semibold text-slate-950">Ορίζει προϊσταμένη τμήματος</h3><p className="mt-2 text-sm leading-6 text-slate-700">Συνδέει τον λογαριασμό με ένα τμήμα, π.χ. Παθολογική. Η προϊσταμένη βλέπει και οργανώνει μόνο την ομάδα και τις βάρδιες του τμήματος που της έχουν ανατεθεί.</p><button type="button" onClick={() => setDemoSupervisorCreated(true)} className="mt-3 rounded-lg border border-violet-300 bg-white px-3 py-2 text-sm font-semibold text-violet-900">Προσομοίωση δημιουργίας</button>{demoSupervisorCreated && <p role="status" className="mt-3 rounded-lg bg-white p-3 text-xs text-violet-950">Δημιουργήθηκε συνθετικός ρόλος: Προϊσταμένη Demo-01 · Παθολογική. Δεν αποθηκεύτηκε.</p>}</article>
          <article className="rounded-xl border border-cyan-200 bg-cyan-50/50 p-4"><p className="text-xs font-bold uppercase tracking-wide text-cyan-800">2 · Προϊσταμένη τμήματος</p><h3 className="mt-1 font-semibold text-slate-950">Προσθέτει νοσηλευτές στην ομάδα</h3><p className="mt-2 text-sm leading-6 text-slate-700">Καταχωρίζονται υπηρεσιακό όνομα και email, ρόλος και τμήμα. Τα αρχικά στοιχεία πρόσβασης δίνονται με ελεγχόμενο τρόπο και ζητείται αλλαγή κωδικού στην πρώτη σύνδεση.</p><button type="button" onClick={() => setDemoNurseCreated(true)} className="mt-3 rounded-lg border border-cyan-300 bg-white px-3 py-2 text-sm font-semibold text-cyan-900">Προσομοίωση δημιουργίας νοσηλευτή</button>{demoNurseCreated && <p role="status" className="mt-3 rounded-lg bg-white p-3 text-xs text-cyan-950">Δημιουργήθηκε συνθετικός λογαριασμός: Νοσηλευτής Δ-04 · Παθολογική. Δεν αποθηκεύτηκε.</p>}</article>
          <article className="rounded-xl border border-slate-200 bg-slate-50 p-4"><p className="text-xs font-bold uppercase tracking-wide text-slate-600">3 · Νοσηλευτής</p><h3 className="mt-1 font-semibold text-slate-950">Σύνδεση στο PWA</h3><p className="mt-2 text-sm leading-6 text-slate-700">Ο νοσηλευτής αλλάζει τον αρχικό κωδικό, συνδέεται από κινητό και βλέπει την ενεργή βάρδια και τις εργασίες που του έχουν ανατεθεί. Η ειδοποίηση δεν εμφανίζει στοιχεία ασθενούς στην κλειδωμένη οθόνη.</p></article>
        </div>}

        {workflowStep === 2 && <div className="mt-4 grid gap-4 lg:grid-cols-[1fr_0.85fr]">
          <article className="overflow-hidden rounded-xl border border-slate-200">
            <div className="border-b bg-slate-50 p-4"><h3 className="font-semibold text-slate-950">Πρόγραμμα Παθολογικής · συνθετικό</h3><p className="mt-1 text-xs text-slate-500">Προϊσταμένη Demo-01 · τμήμα Παθολογική</p></div>
            <div className="overflow-x-auto"><table className="w-full min-w-[560px] text-left text-sm"><thead className="text-xs text-slate-500"><tr><th className="border-b p-3">Νοσηλευτής</th><th className="border-b p-3">Βάρδια</th><th className="border-b p-3">Ανάθεση</th><th className="border-b p-3">Κατάσταση</th></tr></thead><tbody className="divide-y divide-slate-100"><tr><td className="p-3">Νοσηλευτής Δ-04</td><td className="p-3">07:00–15:00</td><td className="p-3">Παθολογική</td><td className="p-3">{demoShiftSaved ? <span className="font-semibold text-emerald-700">Καταχωρίστηκε (demo)</span> : 'Προγραμματισμένη'}</td></tr><tr><td className="p-3">Νοσηλεύτρια Δ-07</td><td className="p-3">15:00–23:00</td><td className="p-3">Παθολογική</td><td className="p-3 text-cyan-800">Επόμενη</td></tr></tbody></table></div>
          </article>
          <article className="rounded-xl border border-slate-200 bg-slate-50 p-4"><h3 className="font-semibold text-slate-950">Τι αποτυπώνεται στη βάρδια</h3><ul className="mt-2 list-inside list-disc space-y-1 text-sm leading-6 text-slate-700"><li>Τμήμα, υπεύθυνος/η και χρονικό διάστημα.</li><li>Έναρξη, λήξη, αλλαγή και παράδοση βάρδιας.</li><li>Χρόνος και συντάκτης κάθε καταχωρισμένης ενέργειας.</li><li>Ειδοποίηση, αναγνώριση και ενέργεια που ακολούθησε.</li></ul><button type="button" onClick={() => setDemoShiftSaved(true)} className="mt-3 rounded-lg bg-cyan-900 px-4 py-2.5 text-sm font-semibold text-white">Προσομοίωση καταχώρισης βάρδιας</button><p className="mt-2 text-xs leading-5 text-slate-500">Η παρούσα ενέργεια αλλάζει μόνο την οθόνη επίδειξης και δεν γράφει σε βάση δεδομένων.</p></article>
        </div>}

        {workflowStep === 3 && <div className="mt-4 grid gap-4 lg:grid-cols-[0.8fr_1.2fr]">
          <article className="rounded-xl border border-red-200 bg-red-50/60 p-4"><p className="text-xs font-bold uppercase tracking-wide text-red-800">Προσομοίωση ειδοποίησης</p><h3 className="mt-1 font-semibold text-slate-950">Συμβάν που χρειάζεται άμεσο έλεγχο</h3><p className="mt-2 text-sm leading-6 text-slate-700">Η αποστολή σε πραγματική συσκευή προϋποθέτει επιβεβαιωμένη ρύθμιση push, συμβατότητα PWA/λειτουργικού, εγκεκριμένους κανόνες ειδοποίησης και έλεγχο παραλαβής από το Νοσοκομείο.</p><button type="button" onClick={() => { setDemoPushSent(true); setDemoPushOpened(false); }} className="mt-3 rounded-lg bg-red-700 px-4 py-2.5 text-sm font-semibold text-white">Προσομοίωση έκτακτης ειδοποίησης</button><p className="mt-2 text-xs leading-5 text-slate-500">Δεν καλείται FCM και δεν αποστέλλεται ειδοποίηση σε κινητό.</p></article>
          <article className="rounded-2xl border border-slate-300 bg-slate-900 p-3 text-white shadow-inner sm:p-4">
            <div className="mx-auto max-w-sm rounded-[1.6rem] border-4 border-slate-700 bg-slate-50 p-4 text-slate-900"><div className="flex items-center justify-between text-[11px] font-semibold text-slate-500"><span>09:41</span><span>Νοσηλευτικό PWA · demo</span></div><div className="mt-4 rounded-xl border border-slate-200 bg-white p-4 shadow-sm"><div className="flex items-start gap-3"><span aria-hidden="true" className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-cyan-100 text-lg">✚</span><div><p className="text-xs font-bold text-slate-500">MEDICE · {demoPushSent ? 'ΤΩΡΑ' : 'ΕΙΔΟΠΟΙΗΣΗ'}</p><p className="mt-1 font-bold text-slate-950">{demoPushSent ? 'Απαιτείται έλεγχος' : 'Προεπισκόπηση ειδοποίησης'}</p><p className="mt-1 text-sm leading-5 text-slate-700">{demoPushSent ? 'Υπάρχει νέο συμβάν για την ενεργή βάρδια. Συνδεθείτε στο MEDICE για λεπτομέρειες.' : 'Η ειδοποίηση θα εμφανιστεί εδώ χωρίς στοιχεία ασθενούς.'}</p>{demoPushSent && <button type="button" onClick={() => setDemoPushOpened(true)} className="mt-3 rounded-lg bg-cyan-900 px-3 py-2 text-xs font-semibold text-white">Άνοιγμα MEDICE</button>}</div></div></div>{demoPushOpened && <div role="status" className="mt-3 rounded-lg border border-emerald-300 bg-emerald-50 p-3 text-xs leading-5 text-emerald-900">Στο live flow απαιτείται ασφαλής σύνδεση για να δει ο νοσηλευτής την εξουσιοδοτημένη εργασία και να καταγράψει αναγνώριση/ενέργεια. Εδώ εμφανίζεται μόνο συνθετική επιβεβαίωση.</div>}<p className="mt-3 text-center text-[11px] leading-5 text-slate-300">Η ειδοποίηση δεν αποτελεί διάγνωση ή οδηγία θεραπείας. Οι κανόνες επείγουσας κλιμάκωσης θα συμφωνηθούν με το Νοσοκομείο.</p></div></article>
        </div>}
      </section>

      <section className="mb-6 rounded-2xl border border-slate-200 bg-slate-50 p-4 sm:p-5">
        <div className="flex flex-wrap items-end justify-between gap-2"><div><p className="text-xs font-semibold uppercase tracking-widest text-cyan-800">Πίνακας διεύθυνσης · demo</p><h2 className="mt-1 text-xl font-bold text-slate-950">Στελέχωση, βάρδιες και λειτουργικές ενδείξεις</h2><p className="mt-1 text-sm text-slate-600">Συγκεντρωτικά στοιχεία χωρίς ονόματα ή ιατρικές λεπτομέρειες.</p></div><span className="rounded-full border border-amber-300 bg-amber-100 px-3 py-1 text-xs font-semibold text-amber-900">Συνθετικές μετρήσεις</span></div>
        <div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">{[
          ['Ενεργό προσωπικό', '34'], ['Βάρδιες σε εξέλιξη', '7'], ['Προγραμματισμένες βάρδιες', '5'], ['Ανοικτές παρατηρήσεις', '3'],
        ].map(([label, value]) => <article key={label} className="rounded-xl border border-slate-200 bg-white p-4"><p className="text-sm text-slate-500">{label}</p><p className="mt-1 text-2xl font-bold text-slate-950">{value}</p><p className="mt-1 text-[11px] text-slate-400">Συνθετικό demo</p></article>)}</div>
        <div className="mt-3 grid gap-3 lg:grid-cols-3"><DemoDonut title="Ενεργό προσωπικό ανά ρόλο" slices={directorSamples.staff} /><DemoDonut title="Βάρδιες μέσα στην ημέρα" slices={directorSamples.shifts} /><DemoDonut title="Κατάσταση παρατηρήσεων" slices={directorSamples.alerts} /></div>
        <div className="mt-3 rounded-xl border border-slate-200 bg-white p-4"><div className="flex flex-wrap items-end justify-between gap-2"><div><h3 className="font-semibold text-slate-900">Πίνακας βαρδιών</h3><p className="mt-1 text-xs text-slate-500">Ονόματα και ώρες είναι τεχνητά παραδείγματα.</p></div><span className="text-xs text-slate-500">Τμήματα και υπεύθυνοι</span></div><div className="mt-3 overflow-x-auto"><table className="w-full min-w-[560px] text-left text-sm"><thead className="text-xs text-slate-500"><tr><th className="border-b p-2">Τμήμα</th><th className="border-b p-2">Υπεύθυνος demo</th><th className="border-b p-2">Βάρδια</th><th className="border-b p-2">Κατάσταση</th></tr></thead><tbody className="divide-y divide-slate-100"><tr><td className="p-2">Παθολογική</td><td className="p-2">Νοσηλευτής Δ-04</td><td className="p-2">07:00–15:00</td><td className="p-2 text-emerald-700">Σε εξέλιξη</td></tr><tr><td className="p-2">Καρδιολογική</td><td className="p-2">Γιατρός Δ-02</td><td className="p-2">15:00–23:00</td><td className="p-2 text-cyan-800">Προγραμματισμένη</td></tr><tr><td className="p-2">Παιδιατρική</td><td className="p-2">Νοσηλευτής Δ-11</td><td className="p-2">23:00–07:00</td><td className="p-2 text-slate-600">Ολοκληρώθηκε</td></tr></tbody></table></div></div>
        <p className="mt-3 text-xs leading-5 text-slate-500">Ο νοσοκομειακός admin βλέπει αυτά τα συγκεντρωτικά στοιχεία, διαχειρίζεται προσωπικό/βάρδιες και δεν έχει δυνατότητα εισαγωγής αρχείων ασθενών. Οι κλινικές οθόνες παραμένουν ξεχωριστές για εξουσιοδοτημένους επαγγελματίες.</p>
      </section>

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
