# Screenshots Inventory — Flagsmith Dry-Run Lab

All screenshots must be captured in **Sandbox** or **local seeded Compose** mode with **zero secrets or server keys** visible.

| Filename | What It Shows | State / Inputs |
|---|---|---|
| `01-population-flow.png` | **ConnectionBar**, **Preflight Linter**, and **Population Flow** Sankey (`checkout_flow`) showing `enterprise_users` overriding `1,501` users to `variant_a` (`+11.8 pp`) and the measured evaluation timing pill. | `10,000` users, Seed `42`, Profile `Default` |
| `02-overlap-heatmap-drawer.png` | **Overlap Exposure** `3 × 3` heatmap (`checkout_flow × pricing_layout` glowing at `29.4% - 2,937 users`) with the right-side **UserDrawer** open showing colliding synthetic users (`user_42_10`, etc.). | `10,000` users, Seed `42`, `15%` threshold, clicked `checkout_flow × pricing_layout` |
| `03-whatif-diff-lab.png` | **What-If Lab** after simulating the demo draft (`checkout_flow` at `80/10/10` + `enterprise_users` override disabled): `4,773 users` (`47.7%`, `High`), stacked migration bars, `enterprise_users` High shock, and overlap dropping `29.4% → 9.6%`. | Demo draft (**Try the demo** → **Simulate Blast Radius**) |
| `04-pr-export-modal.png` | **PR Markdown Impact Report** modal (`ExportReportModal`) showing deterministic PR Markdown ready to copy or download (`dry-run-checkout_flow-seed-42.md`). | Clicked **Export PR report** after simulating demo draft |
| `05-flagsmith-oss-flags.png` *(optional live Compose capture)* | **Flagsmith OSS** dashboard (`http://localhost:8000`) showing the 4 seeded features (`checkout_flow`, `pricing_layout`, `onboarding_tour`, `dark_mode_v2`) used in the demo video intro (`0:00–0:20`). | Local Docker Compose stack running (`http://localhost:8000`) |

