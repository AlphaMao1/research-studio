# Exploration Notes — Quantifying Form 424B4's $900.9B Commitment Floor

## Scope
Reviewed the margin challenge on Annual Unit Inference Efficiency Gain, the contested belief on Anthropic's $900.9B commitment wall, and the post-IPO per-share valuation model across Base, Commitment Overhang, and Enterprise Breakthrough scenarios.

## Structural Finding
In the current baseline model, Customer-Serving Cost of Revenue scales down smoothly with inference efficiency while Frontier R&D compounds independently — meaning total modeled compute plus R&D can dip below Anthropic's legally binding minimum purchase commitments in slower-growth scenarios.

Per **Form 424B4 (P. 140)**, Anthropic has committed **$900.9B** in aggregate compute and infrastructure spend:
- **$70.7B** due in the 12 months following September 30, 2026;
- **$451.6B** expected to be incurred before December 31, 2030 (~$98B-$115B/yr by 2030E).

## Candidate Sandbox Proposals
1. **Bind 2027–2030 Compute + R&D to the $451.6B Contractual Floor**: Promotes the qualitative $900.9B Commitment Schedule node into an explicit contractual floor ($98B in 2030E) plus a 4.5% residual burst compute surcharge. Click **Preview Sandbox Diff** and switch between **Base** (`-1.5%`) and **Bear Case** (`-33.2%`) to inspect the asymmetric per-share impact before adopting.
2. **Red-Team Multi-Agent Seat Intensity**: Flags background multi-step execution in fixed-fee Enterprise Cowork seats as an upside compute-intensity risk if token overage tiers are relaxed.
3. **Resolve Margin Challenge**: Marks the margin note on pre-2031 compute commitments addressed.
