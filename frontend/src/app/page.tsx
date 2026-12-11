import Link from 'next/link';

export default function Home() {
  return (
    <main className="min-h-screen bg-slate-50">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-5 py-4">
          <Link href="/" className="font-bold tracking-tight text-slate-900">🏥 ThronomedICE</Link>
          <nav className="flex items-center gap-4 text-sm font-medium text-slate-600">
            <Link href="/hospital" className="hover:text-slate-950">Νοσοκομεία</Link>
            <Link href="/login" className="hover:text-slate-950">Σύνδεση</Link>
          </nav>
        </div>
      </header>

      <section className="bg-slate-900 text-white">
        <div className="mx-auto max-w-6xl px-5 py-16 sm:py-24">
          <p className="text-sm font-semibold uppercase tracking-[0.18em] text-cyan-300">Οικογένεια · ασθενής · συσκευές</p>
          <h1 className="mt-4 max-w-3xl text-4xl font-bold leading-tight sm:text-6xl">Η φροντίδα ξεκινά από τον ασθενή</h1>
          <p className="mt-5 max-w-2xl text-lg leading-8 text-slate-300">Δημιούργησε λογαριασμό ανεξάρτητα από νοσοκομείο, πρόσθεσε προφίλ ασθενών και σύνδεσε υποστηριζόμενη συσκευή από την εφαρμογή Android ή iOS.</p>
          <div className="mt-8 flex flex-wrap gap-3">
            <Link href="/register" className="rounded-xl bg-cyan-300 px-5 py-3 font-semibold text-slate-950 hover:bg-cyan-200">Εγγραφή ασθενή</Link>
            <Link href="/hospital/demo" className="rounded-xl border border-slate-500 px-5 py-3 font-semibold text-white hover:bg-slate-800">Νοσοκομειακή επίδειξη</Link>
          </div>
        </div>
      </section>

      <section className="mx-auto grid max-w-6xl gap-5 px-5 py-12 md:grid-cols-3">
        <article className="rounded-2xl border border-slate-200 bg-white p-6"><p className="text-sm font-bold text-cyan-800">01 · Προφίλ</p><h2 className="mt-2 text-lg font-semibold">Ένας λογαριασμός, περισσότερα προφίλ</h2><p className="mt-2 text-sm leading-6 text-slate-600">Ο κηδεμόνας εγγράφεται πρώτα και προσθέτει μέλη της οικογένειας. Τα προφίλ ανηλίκων είναι δωρεάν.</p></article>
        <article className="rounded-2xl border border-slate-200 bg-white p-6"><p className="text-sm font-bold text-cyan-800">02 · Συνδρομή</p><h2 className="mt-2 text-lg font-semibold">Καθαρή μηνιαία χρέωση</h2><p className="mt-2 text-sm leading-6 text-slate-600">Ενήλικος: €10/μήνα βασικό ή €15/μήνα με υποστήριξη μετρήσεων πίεσης.</p></article>
        <article className="rounded-2xl border border-slate-200 bg-white p-6"><p className="text-sm font-bold text-cyan-800">03 · Συσκευές</p><h2 className="mt-2 text-lg font-semibold">Σύνδεση Bluetooth</h2><p className="mt-2 text-sm leading-6 text-slate-600">Το PWA μπορεί να συνδεθεί απευθείας με BLE συσκευή μέσω Chrome σε Android. Σε iPhone απαιτείται η native εφαρμογή ThronomedICE. Η native εφαρμογή υποστηρίζει Android και iOS.</p></article>
      </section>

      <section className="mx-auto max-w-6xl px-5 pb-14">
        <div role="status" className="rounded-2xl border border-amber-300 bg-amber-50 p-5 text-sm leading-6 text-amber-950">
          <strong className="block">Η νοσοκομειακή πρόσβαση παραμένει υπό ενεργοποίηση.</strong>
          Η εγγραφή ασθενή δεν εξαρτάται από νοσοκομείο. Αναζήτηση ΑΜΚΑ από νοσηλευτικό προσωπικό,
          ειδοποιήσεις κλινικού χώρου και πρόσβαση σε ιστορικό θα ενεργοποιηθούν μόνο μετά από
          επαληθευμένη συγκατάθεση και επιβεβαίωση blockchain. Μην χρησιμοποιείς την εφαρμογή
          για επείγουσα φροντίδα ή κλινικές αποφάσεις.
        </div>
      </section>
    </main>
  );
}
