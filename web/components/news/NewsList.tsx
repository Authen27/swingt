import Link from "next/link";
import { istDateTime, pct, tone } from "@/lib/format";
import { bestImpact, DIRECTION_TEXT, HORIZON_TEXT, IMPACT_TEXT, OUTCOME_TEXT, sourceText, themeText, trackLine, VIEW_HORIZON_TEXT, VIEW_LABEL, type AnalystView, type NewsItem, type TrackRow } from "@/lib/news";
import { stockHref } from "@/lib/links";

/** What the measurement says for one linked stock: the label, then the move beyond its index and over what span. */
export function ImpactLine({ item, symbol, from, showSymbol = true }: { item: NewsItem; symbol: string; from: string; showSymbol?: boolean }) {
  const i = bestImpact(item, symbol);
  return (
    <span className="inline-flex flex-wrap items-baseline gap-x-1.5 text-caption">
      {showSymbol && <Link href={stockHref(symbol, from)} className="font-semibold hover:text-[var(--accent)]">{symbol}</Link>}
      {i ? (<>
        <span className={i.label === "usual" ? "text-[var(--muted)]" : "font-medium"}>{IMPACT_TEXT[i.label]}</span>
        <span className={`num ${tone(i.excessPct)}`}>{pct(i.excessPct, 1)} vs index</span>
        <span className="text-[var(--muted)]">{HORIZON_TEXT[i.horizon]}</span>
      </>) : <span className="text-[var(--muted)]">Not measured yet</span>}
    </span>
  );
}

/** One analyst view: target, direction, horizon, confidence and its reason. Never a number (guardrail 10). */
export function ViewLine({ v, showTarget = true }: { v: AnalystView; showTarget?: boolean }) {
  const target = v.kind === "theme" ? themeText(v.target) : v.target;
  return (
    <p className="text-caption">
      {showTarget && <span className="font-semibold">{target} </span>}
      <span className="font-medium">{DIRECTION_TEXT[v.direction]}</span>
      <span className="text-[var(--muted)]"> {VIEW_HORIZON_TEXT[v.horizon]} · {v.confidence} confidence · </span>
      <span>{v.reason}</span>
      {v.score && <span className="ml-1 whitespace-nowrap font-medium"> · Scored: {OUTCOME_TEXT[v.score.outcome]} <span className={`num ${tone(v.score.excessPct)}`}>({pct(v.score.excessPct, 1)} vs index)</span></span>}
    </p>
  );
}

/** The analyst's views on one headline, under the label guardrail 10 requires, with the track-record line. */
export function AnalystViews({ views, record }: { views: AnalystView[]; record: TrackRow[] }) {
  if (!views.length) return null;
  return (
    <div className="mt-2 rounded-md border border-dashed border-[var(--line)] px-2.5 py-1.5" role="group" aria-label={VIEW_LABEL}>
      <p className="text-caption font-semibold uppercase tracking-wide text-[var(--muted)]">{VIEW_LABEL}</p>
      <div className="mt-0.5 space-y-0.5">{views.map((v) => <ViewLine key={`${v.kind}-${v.target}`} v={v} />)}</div>
      <p className="mt-0.5 text-caption text-[var(--muted)]">{trackLine(record, views[0].confidence)}</p>
    </div>
  );
}

const Chip = ({ children }: { children: React.ReactNode }) => (
  <span className="rounded bg-[var(--panel2)] px-1.5 py-0.5 text-caption text-[var(--muted)]">{children}</span>
);

/** Headlines and filings with their linked stocks, sectors and themes, and the measured move for each stock.
 *  With `symbol`, only that stock's measurement is shown. */
export default function NewsList({ items, from, symbol, record }: { items: NewsItem[]; from: string; symbol?: string; record: TrackRow[] }) {
  return (
    <ul className="divide-y divide-[var(--line)]" aria-label="News">
      {items.map((n) => (
        <li key={n.id} className="px-4 py-3">
          <div className="flex flex-wrap items-baseline justify-between gap-x-3">
            <h3 className="text-body-sm font-medium">
              {n.url ? <a href={n.url} target="_blank" rel="noopener noreferrer" className="hover:text-[var(--accent)]">{n.headline}</a> : n.headline}
            </h3>
            <span className="num text-caption text-[var(--muted)]">{istDateTime(n.publishedAt)}</span>
          </div>
          <p className="text-caption text-[var(--muted)]">{sourceText(n.source)} · {n.kind === "filing" ? "Filing" : "News"}</p>
          {n.summary && <p className="mt-1 text-body-sm text-[var(--muted)]">{n.summary}</p>}
          <div className="mt-1.5 flex flex-col gap-1">
            {(symbol ? [symbol] : n.symbols).map((s) => <ImpactLine key={s} item={n} symbol={s} from={from} />)}
          </div>
          <AnalystViews record={record} views={symbol ? n.views.filter((v) => v.kind !== "symbol" || v.target === symbol) : n.views} />
          {(n.sectors.length > 0 || n.themes.length > 0) && (
            <div className="mt-1.5 flex flex-wrap gap-1">
              {n.themes.map((t) => <Chip key={t}>{themeText(t)}</Chip>)}
              {n.sectors.map((s) => <Chip key={s}>{s}</Chip>)}
            </div>
          )}
        </li>
      ))}
    </ul>
  );
}

/** One line on what the measurements mean; shown wherever news moves are. */
export const MEASURE_NOTE = "Moves are measured against the stock's index and its usual daily range. They show what happened after a headline, not that the headline caused it.";
