# Exploration Round: Wiring the $451.6B Pre-2031 Irrevocable Compute Floor Into the 3-Statement Model

## 1. Why This Structural Revision Matters

In Model 1 v1, customer-serving inference COGS and frontier R&D scale smoothly with revenue or assumed growth; if demand slows, management can throttle R&D growth to 14% and shrink inference spend proportionally, keeping 2030E Bear EBIT positive at +$23.3B.

However, Form 424B4 P.140 [@source:sec_424b4_20261119#commitments_901b] locks in **$900.9B in multi-year irrevocable compute and infrastructure commitments** (**$70.7B NTM**, **$451.6B before Dec 31, 2030**, with zero netting across AWS, Google, and Broadcom). Paired with [Low Switching Costs](rs://anthropic-s1/belief/b_val_switching_cost_v2) and [Org Friction & Commitment Wall](rs://anthropic-s1/belief/b_commitment_wall_and_friction), any model-lead slip that drives developer/API defection leaves cash outflows trapped at the contractual floor.

## 2. Sandbox Structural Changes (Model v1 → Model v2)

- **Promote `qual_901b_commitment_floor` into a hard 3-statement constraint**: adds `committed_2030_compute_floor` (default **$132B**; 2027E $81.8B → 2028E $100.3B → 2029E $117.5B → 2030E $132.0B plus Q4'26 $20B = exact **$451.6B**) and `burst_spillover_surcharge_pct` (4.5%).
- **Add explicit P&L line `unutilized_commitment_charge`**: `max(0, annual floor - serving COGS - R&D - CapEx)`, flowing cleanly through Net Income, Free Cash Flow, Ending Cash, and Stockholders' Equity (0.00 balance-sheet error across every period and scenario).

## 3. Cross-Scenario Sandbox Diff Results (Same Underlying Data)

| Scenario | 2027E–2030E Idle Compute Loss | 2030E EBIT (v1 → v2) | 2030E Net Cash (v1 → v2) | Value / Share (v1 → v2) | Delta |
| :--- | :---: | :---: | :---: | :---: | :---: |
| **Bull (Frontier Lead + Red-Queen)** | $4.4B ($0 in 2028–2030) | $156.1B → $154.3B | $543.1B → $535.3B (-$7.8B) | **$185.28 → $183.26** | **-1.1%** |
| **Base (Coding Density + Gradual Non-Coding)** | $24.1B (modest friction) | $75.4B → $71.3B | $392.6B → $369.3B (-$23.3B) | **$91.64 → $86.64** | **-5.5%** |
| **Bear (Lead Slip + Churn + Price War)** | **$91.6B** ($33.7B in 2030E) | **+$23.3B → -$11.3B** | **$279.2B → $201.5B (-$77.7B)** | **$32.67 → $12.30** | **-62.4%** |

**Key Takeaway**: Financially, the $900.9B commitment schedule is not a linear cost—it is a **massive short put** written against Anthropic's own frontier lead. Bull is virtually unscathed (-1.1%), Base trims modestly (widening the market-implied unseen TAM premium at $111.78 to **+$25.14/share**), while Bear triggers a -$77.7B cash drain that collapses intrinsic value toward net-cash salvage ($12.30/share).
