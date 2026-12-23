import Link from "next/link";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import * as repo from "@/lib/repo";
import { big, money, num, pct, tone } from "@/lib/format";
import { Kpi, Panel, ScoreBar, SignalBadge } from "@/components/kit";
import PriceChart from "@/components/charts/PriceChart";
import AskButton from "@/components/AskButton";
import { PageContext } from "@/components/shell/ShellContext";
import WatchButton from "@/app/watchlist/WatchButton";
import { LiveChange, LivePrice } from "@/components/live/LiveQuotes";
import { backTo } from "@/lib/links";
import { getMode } from "@/lib/mode";
import { getOwner } from "@/lib/supabase/server";
import NewsList, { MEASURE_NOTE } from "@/components/news/NewsList";

function Row({ k, v, cls = "" }: { k: string; v: React.ReactNode; cls?: string }) {
  return <div className="flex justify-between border-b border-[var(--line)] py-1.5 text-body-sm last:border-0"><span className="text-[var(--muted)]">{k}</span><span className={`num ${cls}`}>{v}</span></div>;
}

type Props = { params: Promise<{ ticker: string }>; searchParams: Promise<{ from?: string | string[] }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  return { title: decodeURIComponent((await params).ticker) };
}

export default async function StockPage({ params, searchParams }: Props) {
  const ticker = decodeURIComponent((await params).ticker);
  const back = backTo((await searchParams).from);
  // LIVE and signed in: chart lines come from (and save to) the owner's account; otherwise the browser keeps them.
  const account = (await getMode()) === "live" && (await getOwner()) ? { lines: await repo.chartDrawings(ticker) } : null;
  const [{ row: s, bars, summary }, sigs, news, record] = await Promise.all([repo.stockDetail(ticker), repo.signals(), repo.news(ticker, 20), repo.newsTrackRecord()]);
  if (!s) notFound();
  const mine = sigs.filter((x) => x.ticker === ticker);
  const c = s.currency;
  const hi = bars.length ? Math.max(...bars.slice(-252).map((b) => b.high)) : null;
  const lo = bars.length ? Math.min(...bars.slice(-252).map((b) => b.low)) : null;
  const levels = mine[0] ? [{ y: mine[0].stop, label: "Stop", color: "var(--down)" }, { y: mine[0].target, label: "Target", color: "var(--up)" }]
    .filter((l): l is { y: number; label: string; color: string } => l.y != null) : [];
  const checks: [string, boolean | null][] = [
    ["Above 200-day avg", s.above200], ["Above 50-day avg", s.above50], ["Within 25% of 52W high", s.pctFrom52wHigh == null ? null : s.pctFrom52wHigh >= -25],
    ["Outperforming index (3M)", s.rsVsBench == null ? null : s.rsVsBench > 0], ["ROE ≥ 15%", s.roe == null ? null : s.roe >= 15], ["Debt/equity ≤ 1×", s.de == null ? null : s.de <= 100],
  ];

  return (
    <>
      <PageContext data={{ page: "stock", ticker: s.ticker, price: s.price, signal: s.signal, score: s.score }} />
      <p className="mb-2 text-xs"><Link href={back.href} className="text-[var(--muted)] hover:text-[var(--accent)]">← {back.label}</Link></p>
      <header className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-xl font-semibold tracking-tight">{s.name}</h1><SignalBadge s={s.signal} />
            {s.setup && <span className="rounded bg-[var(--accent-soft)] px-1.5 py-0.5 text-caption font-semibold text-[var(--accent)]">{s.setup.toUpperCase()}</span>}
          </div>
          <p className="text-xs text-[var(--muted)]">{s.ticker} · {s.exchange} · {s.sector} · {s.industry}</p>
          <p className="num mt-1 text-2xl font-semibold">
            <LivePrice ticker={s.ticker} price={s.price} chgPct={s.chgPct} currency={c} />{" "}
            <span className="text-sm"><LiveChange ticker={s.ticker} price={s.price} chgPct={s.chgPct} abs /> (<LiveChange ticker={s.ticker} price={s.price} chgPct={s.chgPct} />)</span>
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <WatchButton ticker={s.ticker} />
          <Link href={`/trade?ticker=${encodeURIComponent(s.ticker)}&entry=${s.price.toFixed(2)}`} className="btn">Size position</Link>
          <AskButton prompt={`Analyze ${s.ticker}`} agent="swing" label="Technical view" />
          <AskButton prompt={`Analyze ${s.ticker}`} agent="value" label="Fundamental view" />
        </div>
      </header>

      <section className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <Kpi label="Score" hint="score" value={<ScoreBar v={s.score} />} sub="Trend · momentum · quality" />
        <Kpi label="RSI (14)" hint="rsi" value={num(s.rsi, 0)} sub={s.rsi == null ? "" : s.rsi >= 70 ? "Overbought" : s.rsi <= 30 ? "Oversold" : "Neutral"} />
        <Kpi label="From 52-week high" hint="high52w" value={pct(s.pctFrom52wHigh)} cls={tone(s.pctFrom52wHigh)} sub={hi && lo ? `${num(lo, 0)} – ${num(hi, 0)}` : ""} />
        <Kpi label="1Y return" value={pct(s.ret1y)} cls={tone(s.ret1y)} sub={`3M ${pct(s.ret3m)}`} />
        <Kpi label="Market cap" value={big(s.mcap, c)} sub={`P/E ${num(s.pe, 1)} · P/B ${num(s.pb, 1)}`} />
      </section>

      <div className="mt-3 grid gap-3 xl:grid-cols-4">
        <Panel className="xl:col-span-3"><PriceChart bars={bars} price={s.price} chgPct={s.chgPct} levels={levels} ticker={s.ticker} account={account} /></Panel>
        <Panel title="Checklist">
          <ul className="space-y-1.5 text-body-sm">
            {checks.map(([k, ok]) => (
              <li key={k} className="flex items-center gap-2"><span className={ok == null ? "text-[var(--muted)]" : ok ? "up" : "down"}>{ok == null ? "○" : ok ? "✓" : "✕"}</span>{k}</li>
            ))}
          </ul>
          <p className="mt-3 text-caption text-[var(--muted)]">{checks.filter(([, o]) => o).length} of {checks.length} pass.</p>
          {mine.length > 0 && (
            <div className="mt-4 space-y-2 border-t border-[var(--line)] pt-3">
              <p className="text-caption font-semibold uppercase tracking-wide text-[var(--muted)]">Active signals</p>
              {mine.map((m) => (
                <div key={m.id} className="rounded-md bg-[var(--panel2)] p-2 text-xs">
                  <div className="flex justify-between"><span>{m.horizon} · {m.strategy}</span><SignalBadge s={m.side} /></div>
                  <p className="num mt-1 text-[var(--muted)]">{m.stop == null ? <>Near trigger at {money(m.entry, m.currency)} · stop and target are set when it triggers</> : <>Entry {money(m.entry, m.currency)} · Stop {money(m.stop, m.currency)} · Target {money(m.target, m.currency)}</>}</p>
                </div>
              ))}
            </div>
          )}
        </Panel>
      </div>

      <section id="news" className="mt-3">
        <Panel title="News" pad={false} right={<Link href="/news" className="text-xs text-[var(--accent)]">All news →</Link>}>
          {news.length ? (<>
            <NewsList items={news} from="news" symbol={s.ticker} record={record} />
            <p className="border-t border-[var(--line)] px-4 py-2 text-caption text-[var(--muted)]">{MEASURE_NOTE}</p>
          </>) : <p className="px-4 py-6 text-center text-body-sm text-[var(--muted)]">No news linked to {s.ticker} yet.</p>}
        </Panel>
      </section>

      <div className="mt-3 grid gap-3 lg:grid-cols-3">
        <Panel title="Technical">
          <Row k="1 week" v={pct(s.ret1w)} cls={tone(s.ret1w)} /><Row k="1 month" v={pct(s.ret1m)} cls={tone(s.ret1m)} />
          <Row k="3 months" v={pct(s.ret3m)} cls={tone(s.ret3m)} /><Row k="vs index, 3 months" v={pct(s.rsVsBench)} cls={tone(s.rsVsBench)} />
          <Row k="Volume vs 20-day avg" v={s.volX == null ? "—" : `${num(s.volX, 1)}×`} /><Row k="Beta" v={num(s.beta, 2)} />
        </Panel>
        <Panel title="Valuation">
          <Row k="P/E" v={num(s.pe, 1)} /><Row k="Price / book" v={num(s.pb, 1)} /><Row k="Dividend yield" v={pct(s.divYield, 2, false)} />
          <Row k="Market cap" v={big(s.mcap, c)} />
        </Panel>
        <Panel title="Profitability & balance sheet">
          <Row k="Return on equity" v={pct(s.roe, 1, false)} /><Row k="Operating margin" v={pct(s.opm, 1, false)} />
          <Row k="Revenue growth (yoy)" v={pct(s.revGrowth)} cls={tone(s.revGrowth)} /><Row k="EPS growth (yoy)" v={pct(s.epsGrowth)} cls={tone(s.epsGrowth)} />
          <Row k="Debt / equity" v={s.de == null ? "—" : `${num(s.de / 100, 2)}×`} />
        </Panel>
      </div>
      {summary && <Panel title="Business" className="mt-3"><p className="text-body-sm leading-relaxed text-[var(--fg2)]">{summary}</p></Panel>}
    </>
  );
}
