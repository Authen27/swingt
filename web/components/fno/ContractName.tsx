import { istToday } from "@/lib/dates";
import { num } from "@/lib/format";
import { daysToExpiry, parseContract } from "@/lib/fno";

/** A futures or options trade in a table: its contract, direction, lots and, while open, the days left. Not a link: an
 *  underlying may have no stock page. */
export default function ContractName({ t, open = false, over = false }: {
  t: { contract?: string | null; lotSize?: number | null; qty: number; side?: "LONG" | "SHORT" }; open?: boolean; over?: boolean;
}) {
  const lots = t.lotSize ? t.qty / t.lotSize : null, c = parseContract(t.contract ?? "");
  const days = open && c ? daysToExpiry(c.expiry, istToday()) : -1;
  const facts = [t.side === "SHORT" ? "Short" : "Bought", lots && `${num(lots, 0)} lot${lots === 1 ? "" : "s"}`,
    days === 0 ? "expires today" : days > 0 && `${days} day${days === 1 ? "" : "s"} left`].filter(Boolean);
  return (<>
    <span className="whitespace-nowrap font-medium">{t.contract}</span>
    <div className="text-caption text-[var(--muted)]">{facts.join(" · ")}</div>
    {over && <div className="text-caption text-[var(--warn)]">Over your limit</div>}
  </>);
}
