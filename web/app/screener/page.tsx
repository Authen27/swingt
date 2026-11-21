import { latestAsOf, screener } from "@/lib/data";
import { Empty, NO_DATA, PageHeader } from "@/components/ui";
import ScreenerTable from "./ScreenerTable";

export const revalidate = 300;

export default async function ScreenerPage() {
  const [asOf, rows] = await Promise.all([latestAsOf(), screener()]);
  return (
    <>
      <PageHeader title="Screener" sub="Technical and fundamental metrics side by side. Click a column to sort, a name to open it." asOf={asOf} />
      {rows.length ? <ScreenerTable rows={rows} /> : <Empty>{NO_DATA}</Empty>}
    </>
  );
}
