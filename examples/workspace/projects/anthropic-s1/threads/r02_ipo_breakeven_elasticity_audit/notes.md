# Post-IPO $83 Watermark Audit: Serving Margin Resilience vs. Burst Compute Roll-Off

**Round:** `r02_ipo_breakeven_elasticity_audit` | **Relation:** supports | **Parents:** [b_note8_and_burst_v2](rs://anthropic-s1/belief/b_note8_and_burst_v2), [operating_cash_valuation](rs://anthropic-s1/model/operating_cash_valuation)

## 1. Question

Which assumptions in `operating_cash_valuation` drive the largest $/share sensitivity around the $83.00 IPO offer price (close $82.79), and what margin/growth corridor keeps intrinsic value above $83?

## 2. Anchor facts

- Customer-serving cost of revenue was $4,812M over 9M 2026, an 85.52% gross margin. Q3 was $2,432M on $16,956M revenue, 85.66% [@source:sec_424b4_20261119#note8_functional_9m].
- The Q3 GAAP operating swing to -$567M came from $5.0B of short-term burst compute and $2,086M of non-cash donation matching. Q3 compute was $9,863M, 58.2% of revenue [@source:sec_424b4_20261119#quarterly_trajectory].
- Pro forma net cash is $122,609M ($232,351M cash less $109,742M notes), about $9.27/share on 13.220B issued shares [@source:sec_424b4_20261119#cash_bridge_and_pro_forma].
- Commitments total $900.9B: $70.7B in the next 12 months and $451.6B before end-2030 [@source:sec_424b4_20261119#commitments_901b].

The serving margin evidence supports [b_note8_and_burst_v2](rs://anthropic-s1/belief/b_note8_and_burst_v2). The model has no node that holds R&D plus compute at a contractual floor, so downside is only partly captured (see section 6).

## 3. Scenario outputs (`studio_model_inspect`, `implied_share_price`, USD/share)

| Scenario | $/share | vs $83.00 | 2030E revenue ($B) | 2030E core op. margin |
|---|---|---|---|---|
| base | 94.43277466482883 | +11.43 | 229.34112583661985 | 42.58996159705786% |
| commitment_overhang | 15.497708141487058 | -67.50 | 116.32809820179008 | 11.620672570545752% |
| enterprise_breakthrough | 161.3166765419282 | +78.32 | 313.02100686594235 | 50.447976775413544% |

Base 2030E serving COGS is $31.893B, 13.9% of revenue. This is inside the 22% falsifier in b_note8_and_burst_v2. Bear 2030E serving COGS is $20.940B, 18.0% of revenue, which is also inside the falsifier.

## 4. Elasticity ranking (one-at-a-time, range_hint bounds)

### Base (94.43277466482883)

| Rank | Assumption | Base | Low -> $/sh | High -> $/sh | Swing $ | Evidence tier |
|---|---|---|---|---|---|---|
| 1 | usage_growth_2027 | 92 | 40 -> 33.90202407696761 | 125 -> 159.0631239157179 | 125.1610998387503 | weak |
| 2 | annual_price_cut | 14 | 5 -> 146.57487988473494 | 28 -> 40.25218417930538 | 106.32269570542957 | partial |
| 3 | seat_growth_2027 | 92 | 35 -> 62.070371496279115 | 135 -> 139.38964556099006 | 77.31927406471094 | weak |
| 4 | rd_annual_growth_rate | 24 | 10 -> 118.47848677870589 | 40 -> 54.96575862005324 | 63.51272815865265 | weak |
| 5 | exit_nopat_multiple_2030 | 24 | 15 -> 62.498424785790334 | 30 -> 115.7223412508545 | 53.223916465064164 | weak |
| 6 | seat_compute_intensity | 1.15 | 0.85 -> 102.5177378801592 | 1.8 -> 76.91535436494637 | 25.60238351521283 | strong |
| 7 | unit_inference_efficiency_gain | 22 | 8 -> 88.87004356368273 | 35 -> 99.59816783017878 | 10.728124266496064 | contested |

### commitment_overhang (base 15.497708141487058)

Ranking: usage_growth_2027 (swing 60.59643418524854), seat_growth_2027 (50.22663100808633), annual_price_cut (40.31345017246156), rd_annual_growth_rate (22.74785748407882), seat_compute_intensity (11.252309171817156), exit_nopat_multiple_2030 (5.1859998506340705), unit_inference_efficiency_gain (5.139682572841295). Several downside bounds return 9.274508320726172, which equals the $9.27/share net-cash level, so the value appears floored at net cash.

### enterprise_breakthrough (base 161.3166765419282)

Ranking: usage_growth_2027 (152.16604287388566), annual_price_cut (145.68708479455566), exit_nopat_multiple_2030 (87.71663551223193), seat_growth_2027 (85.7431156118985), rd_annual_growth_rate (68.80545550520704), seat_compute_intensity (35.176279078816336), unit_inference_efficiency_gain (14.86110225662653).

**Reading.** Demand growth and price compression rank 1 and 2 in all three scenarios. The serving-cost assumptions, `seat_compute_intensity` (strong evidence) and `unit_inference_efficiency_gain` (contested), rank 6 and 7 with swings of $25.60 and $10.73 in base. The $/share result is therefore driven by revenue durability, not by Note 8 serving margin. Serving margin is the best-evidenced input and is not the main risk.

## 5. Breakeven corridor vs. $83.00 (base scenario, temporary overrides, read-only)

Two extra `studio_model_inspect` runs on base, each changing one assumption:

| Override | $/share | 2030E core op. margin | 2030E revenue ($B) |
|---|---|---|---|
| usage_growth_2027 = 82 (base 92) | 79.3323136333358 | 39.2718350410182% | 206.129090407294 |
| annual_price_cut = 17 (base 14) | 80.3473633470795 | 39.235439387012% | 209.140456732677 |

Both overrides land below $83.00. Linear interpolation between each override and the base point gives these approximate breakevens, to be confirmed by a dense sweep:

- `usage_growth_2027` of about 84.4. The base point is 92, so the cushion is roughly 7.6 points.
- `annual_price_cut` of about 16.4%. The base point is 14%, so the cushion is roughly 2.4 points.

The base case stays above $83 only while 2030E core operating margin is about 40% or higher and 2030E revenue is about $210B or higher. Both overrides above sit at roughly 39% margin and $206-209B revenue and fall below $83. Price compression has the narrower cushion, because each point of price cut costs about $4.7/share against about $1.5/share per point of 2027E usage growth in this range.

## 6. Caveats

- The `commitment_overhang` output of $15.50 uses a smooth cost curve. Annotation [ann_commitment_floor](rs://anthropic-s1/annotation/ann_commitment_floor) asks for an explicit contractual floor. The `qual_901b_commitment_floor` node is qualitative, so the $451.6B pre-2031 commitment schedule does not bind the numbers above. Belief alerts on it are `belief_contested`, severity high (see [b_901b_commitment_wall](rs://anthropic-s1/belief/b_901b_commitment_wall)). The $/share figures above are likely too high wherever growth falls short.
- The three highest-ranked drivers have weak or partial evidence tiers.
- Interpolated breakevens assume local linearity. One-at-a-time swings ignore interactions between demand and price.
- No ledger or model asset was edited. The only proposal is the belief draft below.

## 7. Proposal

One atomic `propose_belief` item: `b_ipo_breakeven_corridor`, a `my_call` with `evidence_status: partial` for human review. It links to [operating_cash_valuation#node=implied_share_price](rs://anthropic-s1/model/operating_cash_valuation#node=implied_share_price) and the [b_broken_ipo_83_debate](rs://anthropic-s1/belief/b_broken_ipo_83_debate) open question.
