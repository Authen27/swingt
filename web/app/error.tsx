"use client";

import Link from "next/link";
import { PageHeader } from "@/components/kit";

/** Any page that fails to render (interaction audit I5): say so plainly and offer two ways forward. */
export default function ErrorPage({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <>
      <PageHeader title="This page didn't load" />
      <div className="card px-4 py-10 text-center text-body-sm text-[var(--muted)]">
        <p>Something went wrong while loading this page. Your data is unchanged.</p>
        <div className="mt-3 flex justify-center gap-2">
          <button type="button" className="btn btn-primary" onClick={reset}>Try again</button>
          <Link href="/overview" className="btn">Open overview</Link>
        </div>
        {error.digest && <p className="mt-3 text-caption">Reference {error.digest}</p>}
      </div>
    </>
  );
}
