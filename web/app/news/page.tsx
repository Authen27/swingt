import type { Metadata } from "next";
import * as repo from "@/lib/repo";
import { PageHeader, Panel, Empty } from "@/components/kit";
import { PageContext } from "@/components/shell/ShellContext";
import NewsList, { MEASURE_NOTE } from "@/components/news/NewsList";
import { getMode } from "@/lib/mode";

export const metadata: Metadata = { title: "News" };

export default async function NewsPage() {
  const [items, mode, record] = await Promise.all([repo.news(), getMode(), repo.newsTrackRecord()]);
  return (
    <>
      <PageContext data={{ page: "news", items: items.length }} />
      <PageHeader title="News" sub="Headlines and filings linked to stocks, sectors and themes, with the move measured after each." asOf={null} />
      <Panel title="Latest" pad={false} right={<span className="text-caption text-[var(--muted)]">{items.length} items</span>}>
        {items.length ? (<>
          <p className="border-b border-[var(--line)] px-4 py-2 text-caption text-[var(--muted)]">{MEASURE_NOTE}</p>
          <NewsList items={items} from="news" record={record} />
        </>) : <Empty>{mode === "demo" ? "No sample news today." : "No news yet. It appears once a news source is switched on in the worker."}</Empty>}
      </Panel>
    </>
  );
}
