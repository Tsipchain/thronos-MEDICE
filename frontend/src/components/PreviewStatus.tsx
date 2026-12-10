import Link from 'next/link';

export default function PreviewStatus({ title }: { title: string }) {
  return (
    <main className="min-h-screen bg-slate-50 px-5 py-16">
      <section className="mx-auto max-w-xl rounded-2xl border border-slate-200 bg-white p-7 shadow-sm sm:p-9">
        <p className="text-sm font-semibold uppercase tracking-widest text-cyan-800">ThronomedICE · τεχνικό πρωτότυπο</p>
        <h1 className="mt-3 text-2xl font-bold text-slate-950">{title}</h1>
        <p className="mt-4 text-sm leading-6 text-slate-600">
          Η εγγραφή και η σύνδεση λογαριασμών δεν είναι διαθέσιμες στην τρέχουσα
          δημόσια έκδοση. Οι αντίστοιχες διαδρομές του API και οι απαιτούμενοι
          έλεγχοι ταυτότητας και συναίνεσης δεν έχουν ολοκληρωθεί.
        </p>
        <p className="mt-4 rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm leading-6 text-amber-950">
          Μην καταχωρίζετε ονόματα, στοιχεία υγείας ή πραγματικές μετρήσεις.
          Χρησιμοποιήστε μόνο τη συνθετική τεχνική επίδειξη.
        </p>
        <div className="mt-6 flex flex-wrap gap-3">
          <Link href="/hospital/demo" className="rounded-lg bg-slate-900 px-4 py-2.5 text-sm font-semibold text-white hover:bg-slate-700">
            Συνθετικό demo
          </Link>
          <Link href="/hospital" className="rounded-lg border border-slate-300 px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50">
            Πληροφορίες συνεργασίας
          </Link>
        </div>
      </section>
    </main>
  );
}
