import Link from 'next/link';

const evaluationAreas = [
  {
    number: '01',
    title: 'Συσκευές και μετρήσεις',
    description: 'Καταγραφή των συσκευών, των μετρήσεων και των περιορισμών τους πριν οριστεί οποιαδήποτε δοκιμή.',
  },
  {
    number: '02',
    title: 'Ροή δεδομένων και πρόσβαση',
    description: 'Σχεδιασμός ρόλων, γονικής συναίνεσης, ανάκλησης πρόσβασης και ασφαλούς διασύνδεσης.',
  },
  {
    number: '03',
    title: 'Πιλοτικό πρωτόκολλο',
    description: 'Κοινός ορισμός σκοπού, ευθυνών και προϋποθέσεων πριν εξεταστεί χρήση πραγματικών δεδομένων.',
  },
];

export default function Home() {
  return (
    <main className="min-h-screen bg-slate-50">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-5 py-4">
          <Link href="/" className="text-lg font-bold tracking-tight text-slate-900">
            🏥 ThronomedICE
          </Link>
          <nav className="flex items-center gap-5 text-sm font-medium text-slate-600">
            <Link href="/hospital" className="hover:text-slate-950">Συνεργασία</Link>
            <Link href="/hospital/demo" className="hover:text-slate-950">Τεχνική επίδειξη</Link>
          </nav>
        </div>
      </header>

      <section className="bg-slate-900 text-white">
        <div className="mx-auto max-w-6xl px-5 py-20 sm:py-28">
          <p className="mb-5 text-sm font-semibold uppercase tracking-[0.18em] text-cyan-300">
            Τεχνικό πρωτότυπο · υπό αξιολόγηση
          </p>
          <h1 className="max-w-3xl text-4xl font-bold leading-tight sm:text-6xl">
            ThronomedICE
          </h1>
          <p className="mt-5 max-w-2xl text-lg leading-8 text-slate-300">
            Μια υπό ανάπτυξη πλατφόρμα για να διερευνηθεί πώς μπορούν να συνδεθούν
            φορητές συσκευές, οικογένειες και μονάδες υγείας με σαφείς κανόνες
            πρόσβασης και προστασίας δεδομένων.
          </p>
          <div className="mt-8 flex flex-wrap gap-3">
            <Link href="/hospital" className="rounded-xl bg-cyan-300 px-5 py-3 font-semibold text-slate-950 hover:bg-cyan-200">
              Πρόταση συνεργασίας
            </Link>
            <Link href="/hospital/demo" className="rounded-xl border border-slate-500 px-5 py-3 font-semibold text-white hover:bg-slate-800">
              Δείτε συνθετικό demo
            </Link>
          </div>
        </div>
      </section>

      <section className="mx-auto max-w-6xl px-5 py-12">
        <div role="status" className="rounded-2xl border border-amber-300 bg-amber-50 p-5 text-sm leading-6 text-amber-950">
          <strong className="block text-base">Η δημόσια έκδοση δεν είναι έτοιμη για δεδομένα ασθενών.</strong>
          <span>
            Η εγγραφή και η σύνδεση λογαριασμών είναι προσωρινά απενεργοποιημένες.
            Χρησιμοποιήστε μόνο το συνθετικό demo· μην καταχωρίζετε ονόματα, αριθμούς
            υγείας ή πραγματικές μετρήσεις.
          </span>
        </div>
      </section>

      <section className="mx-auto max-w-6xl px-5 pb-20">
        <div className="mb-8 max-w-2xl">
          <p className="text-sm font-semibold uppercase tracking-widest text-cyan-700">Προτεινόμενα πεδία συνεργασίας</p>
          <h2 className="mt-2 text-2xl font-bold text-slate-900 sm:text-3xl">Πρώτα ορίζουμε σωστά το πλαίσιο</h2>
        </div>
        <div className="grid gap-4 md:grid-cols-3">
          {evaluationAreas.map((area) => (
            <article key={area.number} className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
              <p className="text-sm font-bold text-cyan-700">{area.number}</p>
              <h3 className="mt-3 text-lg font-semibold text-slate-900">{area.title}</h3>
              <p className="mt-2 text-sm leading-6 text-slate-600">{area.description}</p>
            </article>
          ))}
        </div>
        <p className="mt-8 text-xs leading-5 text-slate-500">
          Η επίδειξη προορίζεται για τεχνική συζήτηση. Δεν παρέχει διάγνωση ή θεραπεία
          και δεν πρέπει να χρησιμοποιείται για κλινικές αποφάσεις.
        </p>
      </section>
    </main>
  );
}
