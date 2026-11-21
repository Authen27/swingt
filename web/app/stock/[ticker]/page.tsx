import Link from "next/link";
import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { bars as loadBars, latestAsOf, type ScreenRow, type SetupRow } from "@/lib/data";
import { big, CURRENCY_BY_MARKET, money, num, pct, tone } from "@/lib/format";
import { label, MARKET_NAMES, SETUP_NAMES } from "@/lib/labels";
import { PageHeader, Stat } from "@/components/ui";
import PriceChart from "./PriceChart";

export const revalidate = 300;

type Fund = Record<string, number | string | null>;

function Row({ k, v }: { k: string; v: React.ReactNode }) {
  return (
    <div className="flex justify-between border-b border-[var(--line)] py-1.5 text-sm last:border-0">
      <span className="text-[var(--muted)]">{label(k)}</span><span>{v}</span>
    </div>
  );
}

export default async function StockPage({ params }: { params: Promise<{ ticker: string }> }) {
  const ticker = decodeURIComponent((await params).ticker);
  const sb = await createClient();
  const [inst, snap, fund, st, bars, asOf] = await Promise.all([
    sb.from("instruments").select("*").eq("ticker", ticker).maybeSingle(),
    sb.from("v_screener").select("*").eq("ticker", ticker).maybeSingle(),
    sb.from("fundamentals").select("*").eq("ticker", ticker).maybeSingle(),
    sb.from("v_setups").select("*").eq("ticker", ticker),
    loadBars(ticker),
    latestAsOf(),
  ]);
  if (!inst.data) notFound();
  const i = inst.data as { name: string | null; market: string; sector: string | null; asset_class: string };
  const s = snap.data as ScreenRow | null;
  const f = (fund.data ?? null) as Fund | null;
  const cur = (f?.currency as string) || CURRENCY_BY_MARKET[i.market] || "INR";
  const n = (k: string) => (f && typeof f[k] === "number" ? (f[k] as number) : null);
  const setups = (st.data ?? []) as SetupRow[];

  return (
    <>
      <p className="mb-2 text-sm"><Link href="/screener" className="text-[var(--muted)] hover:underline">← Screener</Link></p>
      <PageHeader title={i.name ?? ticker}
        sub={`${ticker} · ${MARKET_NAMES[i.market] ?? i.market} · ${i.sector ?? "—"}${f?.industry ? ` · ${f.industry}` : ""}`} asOf={asOf} />

      <section className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="Last close" value={money(s?.close ?? bars.at(-1)?.close, cur)}
          sub={<span className={tone(s?.chg_1d_pct)}>{pct(s?.chg_1d_pct)} today</span>} />
        <Stat label="From 52-week high" value={pct(s?.pct_from_52w_high)} cls={tone(s?.pct_from_52w_high)}
          sub={s?.new_52w_high ? "New 52-week high" : s?.new_52w_low ? "New 52-week low" : undefined} />
        <Stat label="RSI (14)" value={num(s?.rsi, 0)} sub={s?.rsi == null ? undefined : s.rsi >= 70 ? "Overbought zone" : s.rsi <= 30 ? "Oversold zone" : "Neutral range"} />
        <Stat label="Trend" value={s?.above_200dma == null ? "—" : s.above_200dma ? "Above 200-day avg" : "Below 200-day avg"}
          sub={s?.above_50ema == null ? undefined : s.above_50ema ? "Above 50-day avg" : "Below 50-day avg"} />
      </section>

      <section className="mt-4">
        {bars.length ? <PriceChart bars={bars} /> : <div className="card p-6 text-sm text-[var(--muted)]">No price history stored for this symbol yet.</div>}
      </section>

      {setups.length > 0 && (
        <section className="card mt-4 p-4">
          <h2 className="mb-2 font-medium">Rule-based setups</h2>
          {setups.map((x) => (
            <p key={x.setup} className="text-sm">
              <span className="font-medium">{SETUP_NAMES[x.setup] ?? x.setup}</span> — {x.status === "triggered" ? "triggered at the last close" : `needs ${pct(x.needs_pct, 1, false)} to trigger at ${money(x.trigger, cur)}`}
              {x.stop != null && <> · stop {money(x.stop, cur)} · target {money(x.target, cur)}</>}
              {x.note && <span className="text-[var(--muted)]"> · {x.note}</span>}
            </p>
          ))}
        </section>
      )}

      <section className="mt-4 grid gap-4 md:grid-cols-3">
        <div className="card p-4">
          <h2 className="mb-2 font-medium">Technical</h2>
          <Row k="chg_1w_pct" v={<span className={tone(s?.chg_1w_pct)}>{pct(s?.chg_1w_pct)}</span>} />
          <Row k="chg_1m_pct" v={<span className={tone(s?.chg_1m_pct)}>{pct(s?.chg_1m_pct)}</span>} />
          <Row k="rs_vs_bench_3m_pct" v={<span className={tone(s?.rs_vs_bench_3m_pct)}>{pct(s?.rs_vs_bench_3m_pct)}</span>} />
          <Row k="vol_x_avg" v={s?.vol_x_avg == null ? "—" : `${num(s.vol_x_avg, 1)}×`} />
          <Row k="beta" v={num(n("beta"), 2)} />
        </div>
        <div className="card p-4">
          <h2 className="mb-2 font-medium">Valuation</h2>
          <Row k="market_cap" v={big(n("market_cap"), cur)} />
          <Row k="pe_ttm" v={num(n("pe_ttm"), 1)} />
          <Row k="pe_forward" v={num(n("pe_forward"), 1)} />
          <Row k="pb" v={num(n("pb"), 2)} />
          <Row k="ps_ttm" v={num(n("ps_ttm"), 2)} />
          <Row k="ev_ebitda" v={num(n("ev_ebitda"), 1)} />
          <Row k="dividend_yield" v={pct(n("dividend_yield"), 2, false)} />
          <Row k="target_mean_price" v={money(n("target_mean_price"), cur)} />
        </div>
        <div className="card p-4">
          <h2 className="mb-2 font-medium">Profitability and balance sheet</h2>
          <Row k="roe" v={pct(n("roe"), 1, false)} />
          <Row k="roa" v={pct(n("roa"), 1, false)} />
          <Row k="operating_margin" v={pct(n("operating_margin"), 1, false)} />
          <Row k="profit_margin" v={pct(n("profit_margin"), 1, false)} />
          <Row k="revenue_growth" v={<span className={tone(n("revenue_growth"))}>{pct(n("revenue_growth"))}</span>} />
          <Row k="earnings_growth" v={<span className={tone(n("earnings_growth"))}>{pct(n("earnings_growth"))}</span>} />
          <Row k="debt_to_equity" v={n("debt_to_equity") == null ? "—" : `${num(n("debt_to_equity")! / 100, 2)}×`} />
          <Row k="current_ratio" v={num(n("current_ratio"), 2)} />
          <Row k="revenue" v={big(n("revenue"), cur)} />
          <Row k="free_cash_flow" v={big(n("free_cash_flow"), cur)} />
        </div>
      </section>

      {f?.summary && (
        <section className="card mt-4 p-4">
          <h2 className="mb-1 font-medium">Business</h2>
          <p className="text-sm leading-relaxed text-[var(--muted)]">{String(f.summary)}</p>
        </section>
      )}
      <p className="mt-3 text-xs text-[var(--muted)]">
        {f?.updated_at ? `Fundamentals updated ${new Date(String(f.updated_at)).toLocaleDateString("en-IN")} from Yahoo Finance.` : "No fundamentals stored for this symbol yet."} Decision support only; you place all orders.
      </p>
    </>
  );
}
