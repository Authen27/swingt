# swingT design notes

This is the agreed type scale and the rules that go with it (owner decision Q3, 2026-12-09; plan step 11.6). Colours live in `web/app/globals.css` as CSS variables, including the colour-blind palette (`html[data-palette="cb"]`). This file only covers what the code can't say on its own.

## Type scale
Four sizes, defined in `web/app/globals.css` under `@theme` and used through their Tailwind classes. Nothing on screen is smaller than **12 px**.

| Token | Class | Size / line height | Use for |
|---|---|---|---|
| caption | `text-caption` | 12 / 16 px | Labels, table headers, hints, sub-values, chart ticks, chips |
| body-small | `text-body-sm` | 13 / 20 px | Table cells, list rows, panel text |
| body | `text-body` | 14 / 20 px | Page default (`body`) and form fields |
| title | `text-title` | 20 / 28 px | Page titles (`PageHeader`) and KPI values |

Rules:
- Don't write a pixel size such as `text-[11px]`; use a class from the scale. Chart libraries that take a number (Recharts `fontSize`) use 12.
- Labels and table headers are in **sentence case**, not capitals.
- Numbers use tabular figures (already set on `body`).

## Touch and click targets
- Icon-only buttons are at least **32 × 32 px** (`min-h-8 min-w-8`).
- Phone navigation targets are at least **44 px** tall (bottom bar, More page).

## Phones (375 px)
- KPI values shrink with the screen (`clamp`) and never cut off a figure. Sparklines hide below `sm`.
- Wide tables scroll sideways inside their panel; everything else stacks.

## Checked by tests
- `@guardrail` "no text under 12 px" checks every rendered text on Overview, Journal and the stock page.
- `@shell` checks that the Portfolio KPI value isn't clipped at 375 px.
