# Anthropic (`NASDAQ: ANT`) Fundamental Reconstruction: 3-Statement Core × Human Option Pricing

> Institutional English edition (finalized Dec 3, 2026; exact 1:1 mirror of the analyst-led Chinese ledger `anthropic-ant-zh`). Built on a **two-layer research architecture**: **Model 1** enforces strict 3-statement closure and contractual compute-floor stress testing, while **Model 2** keeps pricing sovereignty over the two irreducible options—"frontier leadership" and "AI-native pure incremental TAM"—squarely in human hands.

## 1. Key Facts & Valuation Watermark (as of Dec 2, 2026)

1. **V-Shaped Post-IPO Rally & Passive Index Flows**: Listed on Nov 19, 2026 at **$83.00**, broke issue intraday to **$75.61** on Nov 24 (Nov 25 close **$82.79**), and rallied post-Thanksgiving on **MSCI Global Standard Index fast-track inclusion** (effective close Nov 30) to close at **$111.78 on Dec 2** (**+34.7%** vs. IPO) [@source:post_ipo_market_20261202#price_and_msci_20261202].
2. **Post-Greenshoe Share Count & Pro Forma Balance Sheet**: Following full exercise of the 147M-share Class A greenshoe on Nov 20, basic issued shares stand at **13.367B** (~15.5B fully diluted). Layering the greenshoe onto Form 424B4 P.131 gives pro forma Total Assets of **$267.03B** (Cash **$244.55B** + Non-Cash Assets **$22.48B**) = Total Liabilities **$125.94B** (Convertible Notes **$109.74B** + Operating Liabilities **$16.20B**) + Stockholders' Equity **$141.09B**, or **$134.81B pro forma net cash** ($10.09/sh) [@source:sec_424b4_20261119#three_statement_pro_forma_bs] [@source:post_ipo_market_20261202#greenshoe_exercised].
3. **Current Valuation Multiple**: **$111.78** × **13.367B basic shares** = **$1,494.2B market cap** → **$1,359.4B basic EV**, or **16.8x Oct $81B ARR** and **11.1x 2027E Base revenue ($122.7B)**.
4. **Operating & Frontier Cadence Tension**: Opus 5.5 cut list pricing ~20% to **$4/$20** and typical task spend ~40% margin-neutrally [@source:ipo_roadshow_vtt#opus_pricing_neutrality]; meanwhile, in late November CEO Dario Amodei delayed the next frontier pretraining run by 6 weeks to Jan 2027 and CFO Krishna Rao sold 830k shares via Form 4 [@source:post_ipo_market_20261202#pretraining_pause_and_form4].

## 2. Belief Evolution & How Price Elasticity Drove the 3-Statement Decomposition

- **Valuation Anchor Evolution (`v1 → v2`)**: Revised from initial intuition [10x–15x ARR Looks Reasonable](rs://anthropic-s1/belief/b_val_10x_arr_v1) to [Low Switching Costs Make Frontier Lead Duration the Real Anchor](rs://anthropic-s1/belief/b_val_switching_cost_v2)—codebases live locally and on GitHub, so high-paying users can switch from one AI coding tool to another effortlessly. Multiples must price model-lead half-life and 3-statement steady-state cash flow, not legacy SaaS lock-in.
- **Payer-Level Revenue Penetration**: Grounded in [Price Elasticity & True Payer Segmentation](rs://anthropic-s1/belief/b_price_elasticity_user_split), rather than projecting a single cloud-channel top-line number or fragmenting C-end tiers into fake precision, revenue is split into three auditable engines: **① C-End Personal Subscriptions (2026E ~$8.5B)**, **② B-End Coding & Developer Ecosystem (~$27.5B)**, and **③ B-End Non-Coding Enterprise Workflows (~$17.5B)**, explicitly measuring net B-end price elasticity via `(1 + volume growth) × (1 - effective price cut)`.
- **Why Options Must Be Separated from Ordinary Drivers**: Per [Unseen Incremental Market Option](rs://anthropic-s1/belief/b_incremental_market_option), any factor that creates a **large reverse-engineered expectation gap**, **distorts into fake precision if forced into line items**, or **triggers a non-linear regime cliff** belongs in Model 2 for explicit human option pricing rather than polluting Model 1's 3-statement core.

## 3. Model 1: 3-Statement Visible Core & $451.6B Commitment-Floor Stress Test

::model-view{ref="snap:operating_cash_valuation/dec2026_three_statement_v1#implied_share_price"}

- **Base Case 3-Statement Closure (v1, 0.00 BS reconciliation error)**: 2027E revenue **$122.7B** → 2030E revenue **$218.3B** (C-end $27.3B + Coding $75.4B + Non-Coding $115.6B), 2030E EBIT **$75.4B** (**34.6% margin**, tracking management's 35%+ roadshow target [@source:ipo_roadshow_vtt#long_term_target]), 2030E net cash **$392.6B**, and visible-core intrinsic value **$91.64/share**.
- **Isolated Sandbox Diff ([Stress-Testing the $451.6B Pre-2031 Compute Floor](rs://anthropic-s1/thread/r01_commitment_wall_stress_test))**: Wiring Form 424B4's irrevocable $451.6B pre-2031 commitment schedule into all three statements exposes an extreme asymmetric cliff—

::table{ref="regime_valuation_anchors"}

- **Bull** is barely touched ($185.28 → **$183.26**, -1.1%; $0 idle compute loss in 2028–2030); **Base** trims modestly ($91.64 → **$86.64**, -5.5%; -$23.3B ending net cash); **Bear** triggers low-switching-cost churn straight into the fixed floor, causing **$91.6B in cumulative idle compute losses**, **-$77.7B in cash burn**, and a **-62.4% valuation collapse** ($32.67 → **$12.30/share**).

## 4. Model 2: Human Option Pricing & Direct Decision ([Final Decision Belief](rs://anthropic-s1/belief/b_human_option_pricing_decision))

With Model 1's audited regime anchors locked, pricing sovereignty over the two decisive real options rests explicitly with the analyst:
1. **Option 1 (Anthropic Frontier Leadership Odds)**: **Strong Lead 10% ($183.26) / Moderate Base 70% ($86.64) / Lose Lead 20% ($12.30)** → floor-adjusted visible-core expected value of **$81.43/share** (the $451.6B commitment wall alone subtracts **-$7.78/share** in expected value).
2. **Option 2 (AI-Native Pure Incremental Market)**: **50% hit probability** × **80% survival odds in the frontier tier** (**40% effective capture**) × **$125B** 2030E incremental revenue scale ($100B–$150B midpoint; $31.55/sh PV per $100B) → **+$15.78/share** option value.

::model-view{ref="snap:human_option_pricing/user_option_decision_v1#total_option_adjusted_fair_value"}

- **Valuation Verdict**: Combining both options gives my all-in fair value of **$97.21/share** ($94.05–$100.36 across the $100B–$150B scale), sitting **-$14.57 below Dec 2's $111.78 close** (**-13.0% expected return**). Because the 20% lead-loss tail and $451.6B commitment wall are already priced into the probability-weighted expectation, layering an arbitrary safety margin on top is redundant—**$97.21 is itself the clean buy/hold decision line**. Reverse-engineering the market price: under my `10%/70%/20%` lead odds, breaking even at $111.78 requires **$240.5B** of unseen 2030E pure incremental revenue (or a **96.2% hit probability** at the $125B scale)—clearly stretched.
- **Actionable Playbook & Falsifiers**:
  - **Current Stance**: **Wait / Do Not Chase** (avoid adding into $110+ MSCI/Nasdaq-100 passive inflows; keep any low-basis IPO position strictly sized with zero leverage);
  - **Left-Side Entry**: Pullbacks below **$97.21** flip expected return positive;
  - **Right-Side Upgrade Trigger**: If Q4 2026 / Q1 2027 proves non-coding enterprise scale pushing 2027E revenue to **$140B+** and the Jan 2027 pretraining run re-widens the frontier gap, lift Bull odds to 25%+ and cut Bear to 10%, moving fair value to **$125+**;
  - **Hard Stop-Loss Falsifier**: If rivals close the gap and trigger batch Top-5/coding migration or >20% price deflation into idle compute losses, execute tail-risk exit decisively.
