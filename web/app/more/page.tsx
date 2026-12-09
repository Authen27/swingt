import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader, Panel } from "@/components/kit";
import Icon from "@/components/shell/Icon";
import { NAV } from "@/components/shell/nav";

export const metadata: Metadata = { title: "More" };

/** Every page in one list, grouped as in the sidebar. The phone bottom bar's More tab opens it. */
export default function MorePage() {
  return (
    <>
      <PageHeader title="More" sub="Every page in swingT, grouped as in the sidebar." />
      <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-4">
        {NAV.map((g) => (
          <Panel key={g.group || "other"} title={g.group || "Other"} pad={false}>
            <ul>
              {g.items.map((i) => (
                <li key={i.href} className="border-b border-[var(--line)] last:border-0">
                  <Link href={i.href} className="flex min-h-11 items-center gap-3 px-4 py-2.5 text-[13px] text-[var(--fg2)] hover:bg-[var(--chip)]">
                    <Icon name={i.icon} />{i.label}
                  </Link>
                </li>
              ))}
            </ul>
          </Panel>
        ))}
      </div>
    </>
  );
}
