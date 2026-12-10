import Link from 'next/link';

const sampleReadings = [
  { time: '08:00', temperature: '36.7', spo2: '98', bpm: '91' },
  { time: '09:00', temperature: '36.8', spo2: '98', bpm: '93' },
  { time: '10:00', temperature: '36.8', spo2: '97', bpm: '90' },
  { time: '11:00', temperature: '36.9', spo2: '98', bpm: '92' },
  { time: '12:00', temperature: '36.8', spo2: '98', bpm: '89' },
];

const latestReading = sampleReadings[sampleReadings.length - 1];

export default function HospitalDemoPage() {
  return (
    <main className="min-h-screen bg-slate-100">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-5 py-4">
          <Link href="/" className="font-bold text-slate-900">🏥 ThronomedICE</Link>
          <Link href="/hospital" className="text-sm font-medium text-cyan-800 hover:text-cyan-950">Συνεργασία νοσοκομείων →</Link>
        </div>
      </header>

      <div className="mx-auto max-w-6xl px-5 py-8 sm:py-12">
        <div role="status" className="mb-6 rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm leading-6 text-amber-950">
          <strong>ΣΥΝΘΕΤΙΚΟ DEMO — </strong>
          Όλα τα ονόματα και οι μετρήσεις είναι φανταστικά και δημιουργήθηκαν μόνο για
          επίδειξη της διάταξης. Δεν συνδέεται με συσκευή, ασθενή ή ζωντανό API· δεν
          παρέχει κλινική ερμηνεία.
        </div>

        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="text-sm font-semibold uppercase tracking-widest text-cyan-800">Προβολή επίδειξης</p>
            <h1 className="mt-2 text-3xl font-bold text-slate-950">Παράδειγμα πίνακα μετρήσεων</h1>
            <p className="mt-2 text-sm text-slate-600">Υποθετικό προφίλ · δείγμα δεδομένων · χωρίς κλινική αξιολόγηση</p>
          </div>
          <span className="rounded-full border border-slate-300 bg-white px-3 py-1 text-xs font-semibold text-slate-600">Στατική προεπισκόπηση</span>
        </div>

        <section aria-label="Συνθετικές μετρήσεις" className="mt-7 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {[
            { label: 'Τελευταία θερμοκρασία', value: `${latestReading.temperature}°C`, note: 'Συνθετικό δείγμα' },
            { label: 'Τελευταίο SpO₂', value: `${latestReading.spo2}%`, note: 'Συνθετικό δείγμα' },
            { label: 'Τελευταίοι παλμοί', value: `${latestReading.bpm} bpm`, note: 'Συνθετικό δείγμα' },
            { label: 'Χρόνος δείγματος', value: latestReading.time, note: 'Υποθετική ημέρα' },
          ].map((item) => (
            <article key={item.label} className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
              <p className="text-sm font-medium text-slate-500">{item.label}</p>
              <p className="mt-3 text-3xl font-bold tracking-tight text-slate-900">{item.value}</p>
              <p className="mt-2 text-xs text-slate-400">{item.note}</p>
            </article>
          ))}
        </section>

        <section className="mt-6 overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
          <div className="border-b border-slate-200 px-5 py-4">
            <h2 className="font-semibold text-slate-900">Χρονολογική προβολή</h2>
            <p className="mt-1 text-xs text-slate-500">Οι τιμές δεν είναι πραγματικές μετρήσεις και δεν πρέπει να ερμηνευτούν ιατρικά.</p>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[560px] text-left text-sm">
              <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
                <tr>
                  <th scope="col" className="px-5 py-3 font-semibold">Ώρα</th>
                  <th scope="col" className="px-5 py-3 font-semibold">Θερμοκρασία</th>
                  <th scope="col" className="px-5 py-3 font-semibold">SpO₂</th>
                  <th scope="col" className="px-5 py-3 font-semibold">Παλμοί</th>
                  <th scope="col" className="px-5 py-3 font-semibold">Προέλευση</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {sampleReadings.map((reading) => (
                  <tr key={reading.time}>
                    <td className="px-5 py-3 font-medium text-slate-800">{reading.time}</td>
                    <td className="px-5 py-3 text-slate-700">{reading.temperature}°C</td>
                    <td className="px-5 py-3 text-slate-700">{reading.spo2}%</td>
                    <td className="px-5 py-3 text-slate-700">{reading.bpm} bpm</td>
                    <td className="px-5 py-3"><span className="rounded-full bg-slate-100 px-2 py-1 text-xs text-slate-600">Συνθετικό</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <p className="mt-5 text-xs leading-5 text-slate-500">
          Οι ενδείξεις εμφανίζονται αποκλειστικά για να συζητηθεί η παρουσίαση πληροφοριών.
          Δεν έχουν παραχθεί από συσκευή, δεν έχουν επικυρωθεί κλινικά και δεν προορίζονται
          για διάγνωση, παρακολούθηση θεραπείας ή απόφαση φροντίδας.
        </p>
      </div>
    </main>
  );
}
