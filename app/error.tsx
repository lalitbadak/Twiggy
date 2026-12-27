"use client";

// Shown when a page or the signed-in layout fails to load, such as when the database is slow
// to answer. What went wrong is in the server's log and is not shown here.
export default function PageError({ retry }: { retry: () => void }) {
  return (
    <main className="mx-auto max-w-md px-4 py-16">
      <div className="card space-y-3">
        <h1 className="text-2xl font-semibold">Twiggy couldn&apos;t load this page</h1>
        <p className="problem" role="alert">
          Something went wrong on our side. Your cart and orders are not affected.
        </p>
        <button type="button" className="btn-primary" onClick={() => retry()}>
          Try again
        </button>
      </div>
    </main>
  );
}
