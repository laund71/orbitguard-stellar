# OrbitGuard Web UI — Design System (DESIGN.md)

Grounded in Microsoft Fluent 2 (4px spacing grid, focus/state stability) and IBM Carbon (dense fintech data tables).

## Color Tokens
- Canvas background: `#F8FAFC`
- Surface (cards/panels): `#FFFFFF`
- Subtle surface (secondary buttons/table headers): `#F1F5F9`
- Border subtle: `#E2E8F0`, border strong: `#CBD5E1`
- Text primary: `#0F172A` (contrast > 15:1 on white)
- Text secondary: `#475569` (contrast > 7:1 on white)
- Text muted: `#64748B`
- Primary brand action: `#1D4ED8` (hover `#1E40AF`, white ink)
- Soft-tinted status chips (never dark saturated backgrounds):
  - Active / Allowed / Settled: bg `#ECFDF5`, border `#A7F3D0`, ink `#065F46`
  - Paused / Warning: bg `#FFFBEB`, border `#FDE68A`, ink `#92400E`
  - Blocked / Error: bg `#FFF1F2`, border `#FECDD3`, ink `#9F1239`
  - Info / Testnet: bg `#EFF6FF`, border `#BFDBFE`, ink `#1E40AF`

## Typography
- Sans: `Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif`
- Mono (addresses, hashes, amounts): `"JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace` with `font-variant-numeric: tabular-nums`
- Normal-case labels only (no ALL-CAPS form labels).

## Spacing, Radii & Ergonomics
- 4px base grid: 4, 8, 12, 16, 20, 24, 32px
- Card radius: 12px; input/button radius: 8px; chip radius: 999px
- Interactive hit targets: 44px height for inputs, selects, and buttons
- High-contrast `:focus-visible` ring: `2px solid #1D4ED8` with `2px` offset
- Breakpoints: Desktop `>= 1024px`, Tablet `768px..1023px`, Mobile `< 768px`
