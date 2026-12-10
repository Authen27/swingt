/** Shown at once while a page renders on the server (interaction audit I2): the usual page shape, no spinner.
 *  Each page folder re-exports it as loading.tsx. Not used for /stock/[ticker], so an unknown symbol can still answer 404. */
export default function PageSkeleton() {
  return (
    <div role="status" aria-label="Loading the page">
      <span className="sr-only">Loading…</span>
      <div className="mb-4">
        <div className="sk h-7 w-48" />
        <div className="sk mt-2 h-4 w-80 max-w-full" />
      </div>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {[0, 1, 2, 3].map((i) => <div key={i} className="sk h-20" />)}
      </div>
      <div className="mt-3 grid gap-3 xl:grid-cols-3">
        <div className="sk h-72 xl:col-span-2" />
        <div className="sk h-72" />
      </div>
    </div>
  );
}
