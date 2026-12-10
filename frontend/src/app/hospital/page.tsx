import Link from 'next/link';

const steps = [
      ['1', 'Συνάντηση οριοθέτησης', 'Κλινικός υπεύθυνος, IT/ασφάλεια και DPO ορίζουν σκοπό, ρόλους και όρια χρήσης.'],
      ['2', 'Τεχνική αξιολόγηση', 'Εξετάζονται η αναζήτηση ΑΜΚΑ, το ιστορικό, οι ειδοποιήσεις πυρετού, οι προτιμήσεις ασθενή και η κλινική ροή κλινών.'],
      ['3', 'Πρωτόκολλο και εγκρίσεις', 'Πριν από πραγματικά δεδομένα ενεργοποιούνται ξεχωριστοί λογαριασμοί προσωπικού, δικαιώματα, συγκατάθεση και επιβεβαίωση blockchain.'],
];

export default function HospitalCollaborationPage() {
  return (
    <main className="min-h-screen bg-slate-50">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-5xl items-center justify-between px-5 py-4">
          <Link href="/" className="font-bold text-slate-900">🏥 ThronomedICE</Link>
          <Link href="/hospital/demo" className="text-sm font-medium text-cyan-800 hover:text-cyan-950">Συνθετικό demo →</Link>
        </div>
      </header>

      <section className="mx-auto max-w-5xl px-5 py-14 sm:py-20">
        <p className="text-sm font-semibold uppercase tracking-[0.16em] text-cyan-800">Πρόταση τεχνικής συνεργασίας</p>
        <h1 className="mt-3 max-w-3xl text-3xl font-bold leading-tight text-slate-950 sm:text-5xl">
          Να σχεδιάσουμε μαζί ένα ασφαλές επόμενο βήμα για το MEDICE
        </h1>
        <p className="mt-5 max-w-3xl text-lg leading-8 text-slate-600">
          Αναζητούμε νοσοκομειακό συνεργάτη για να αξιολογήσει το πρωτότυπο,
          να ορίσει τις πραγματικές ανάγκες του και να διαμορφώσει μαζί μας
          τις προϋποθέσεις μιας μελλοντικής, περιορισμένης πιλοτικής αξιολόγησης.
        </p>
        <div className="mt-8 flex flex-wrap gap-3">
          <Link href="/hospital/demo" className="rounded-xl bg-slate-900 px-5 py-3 font-semibold text-white hover:bg-slate-700">
            Άνοιγμα συνθετικού demo
          </Link>
          <Link href="/" className="rounded-xl border border-slate-300 bg-white px-5 py-3 font-semibold text-slate-700 hover:bg-slate-100">
            Αρχική σελίδα
          </Link>
        </div>
      </section>

      <section className="mx-auto grid max-w-5xl gap-5 px-5 pb-10 md:grid-cols-[1.2fr_0.8fr]">
        <div className="rounded-2xl border border-slate-200 bg-white p-6 sm:p-8">
          <h2 className="text-xl font-bold text-slate-900">Προτεινόμενη διαδικασία</h2>
          <ol className="mt-6 space-y-5">
            {steps.map(([number, title, description]) => (
              <li key={number} className="flex gap-4">
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-cyan-100 text-sm font-bold text-cyan-900">{number}</span>
                <div>
                  <h3 className="font-semibold text-slate-900">{title}</h3>
                  <p className="mt-1 text-sm leading-6 text-slate-600">{description}</p>
                </div>
              </li>
            ))}
          </ol>
        </div>
        <aside className="rounded-2xl border border-amber-300 bg-amber-50 p-6 sm:p-8">
          <h2 className="text-lg font-bold text-amber-950">Τρέχον όριο ετοιμότητας</h2>
          <p className="mt-3 text-sm leading-6 text-amber-950">
            Η εγγραφή ασθενών είναι σχεδιασμένη ως ανεξάρτητη υπηρεσία. Το νοσοκομειακό
            περιβάλλον παραμένει προεπισκόπηση: αναζήτηση ΑΜΚΑ, ιστορικό, ειδοποιήσεις
            βάρδιας και ανάθεση κλίνης δεν συνδέονται ακόμη με πραγματικά μητρώα.
            Χρειάζονται λογαριασμοί προσωπικού με ρόλους και επιβεβαιωμένη συγκατάθεση
            πριν ανοίξει πρόσβαση σε δεδομένα.
          </p>
          <p className="mt-3 text-sm font-semibold leading-6 text-amber-950">
            Προς το παρόν: αξιολόγηση με συνθετικά δεδομένα. Όχι αναζήτηση πραγματικού
            ΑΜΚΑ, ειδοποιήσεις βάρδιας, ανάθεση κλίνης ή κλινικές αποφάσεις.
          </p>
        </aside>
      </section>

      <section className="mx-auto max-w-5xl px-5 pb-16">
        <div className="rounded-2xl bg-slate-900 p-6 text-slate-200 sm:p-8">
          <h2 className="text-xl font-bold text-white">Τι θα χρειαστεί από την πλευρά του νοσοκομείου</h2>
          <ul className="mt-4 grid gap-3 text-sm leading-6 sm:grid-cols-3">
            <li className="rounded-xl bg-white/5 p-4">Κλινικός εκπρόσωπος για τον ορισμό του σκοπού και των ορίων.</li>
            <li className="rounded-xl bg-white/5 p-4">IT/ασφάλεια και DPO για τις απαιτήσεις υποδομής και δεδομένων.</li>
            <li className="rounded-xl bg-white/5 p-4">Συμφωνία σε πρωτόκολλο, ευθύνες και εγκρίσεις πριν από πιλοτική χρήση.</li>
          </ul>
          <p className="mt-6 text-xs leading-5 text-slate-400">
            Το παρόν περιγράφει διερευνητική συνεργασία. Δεν αποτελεί ιατρική υπηρεσία,
            επιβεβαίωση κανονιστικής συμμόρφωσης ή προσφορά με δεσμευτικό κόστος.
          </p>
        </div>
      </section>
    </main>
  );
}
