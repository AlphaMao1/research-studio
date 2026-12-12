import { memo, useId, type CSSProperties } from 'react';
import {
  RiArrowLeftLine,
  RiArrowRightLine,
  RiCheckDoubleLine,
  RiCompass3Line,
  RiErrorWarningLine,
  RiLinksLine,
  RiScales3Line,
  RiSparkling2Line,
} from '@remixicon/react';
import { cx } from '@/utils/cx';
import type {
  BeliefItem,
  ModelFormulaNode,
  ModelRunResult,
} from '../../../api/types';
import { formatValue } from '../../../lib/format';
import { useI18n } from '../../../lib/i18n';
import { computeSliderBounds } from '../../../lib/modelView';
import { buildRsUri } from '../../../lib/rsLinks';
import { Button } from '../../ui';

function readScalar(runData: ModelRunResult | null, id: string): number | null {
  const out = runData?.outputs?.[id];
  if (!out || typeof out.value !== 'number' || !Number.isFinite(out.value)) return null;
  return out.value;
}

export function isOptionPricingModel(runData: ModelRunResult | null): boolean {
  if (!runData) return false;
  if (runData.model_id === 'human_option_pricing') return true;
  return Boolean(
    runData.outputs?.total_option_adjusted_fair_value &&
      runData.outputs?.visible_core_expected_value &&
      runData.outputs?.unseen_tam_option_value,
  );
}

interface CoreToOptionBridgeCardProps {
  qualitativeNodes: ModelFormulaNode[];
  optionModelId: string;
  onSelectModel: (modelId: string) => void;
}

export const CoreToOptionBridgeCard = memo(function CoreToOptionBridgeCard({
  qualitativeNodes,
  optionModelId,
  onSelectModel,
}: CoreToOptionBridgeCardProps) {
  const { tr } = useI18n();
  const visibleNodes = qualitativeNodes.slice(0, 3);

  return (
    <section className="studio-card border-l-[3px] border-l-[var(--accent)] px-5 py-4">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0 flex-1 space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1 rounded-full bg-[var(--accent-soft)] px-2.5 py-0.5 text-[11px] font-semibold text-accent-700 dark:text-accent-300">
              <RiCompass3Line className="size-3.5" />
              <span>{tr('双模型分层 · 期权发现桥', 'Two-Layer Research · Option Discovery Bridge')}</span>
            </span>
            <h3 className="text-body-1-semibold text-text-primary">
              {tr(
                'Model 1 负责三表严谨闭环；拆不细或触发悬崖跳变的期权交由 Model 2 人类独立定价',
                'Model 1 closes the 3-statement core; irreducible options hand off to Model 2 for human pricing',
              )}
            </h3>
          </div>

          {visibleNodes.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {visibleNodes.map((node) => (
                <div
                  key={node.id}
                  className="inline-flex max-w-full items-center gap-1.5 rounded-xl border border-dashed border-violet-300/80 bg-[var(--bg-well)]/75 px-2.5 py-1 text-[11.5px] text-text-secondary dark:border-violet-800/70"
                >
                  <RiSparkling2Line className="size-3 shrink-0 text-violet-600 dark:text-violet-300" />
                  <span className="truncate font-medium text-text-primary">
                    {node.label || node.id}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>

        <Button
          variant="primary"
          size="sm"
          icon={<RiArrowRightLine className="size-3.5" />}
          onPress={() => onSelectModel(optionModelId)}
        >
          {tr('进入期权定价与决策层', 'Open Option Pricing Layer')}
        </Button>
      </div>
    </section>
  );
});

interface OptionPricingDecisionStageProps {
  projectSlug: string;
  runData: ModelRunResult;
  overrides: Record<string, number>;
  beliefsById: Map<string, BeliefItem>;
  coreModelId?: string | null;
  onOverrideChange: (assumptionId: string, next: number) => void;
  onSelectModel?: (modelId: string) => void;
  onNavigateRsUri?: (uri: string) => void;
}

export const OptionPricingDecisionStage = memo(function OptionPricingDecisionStage({
  projectSlug,
  runData,
  overrides,
  beliefsById,
  coreModelId,
  onOverrideChange,
  onSelectModel,
  onNavigateRsUri,
}: OptionPricingDecisionStageProps) {
  const { tr } = useI18n();
  const headingId = useId();
  const bullInputId = useId();
  const bearInputId = useId();
  const hitInputId = useId();
  const revInputId = useId();

  const fairValue = readScalar(runData, 'total_option_adjusted_fair_value');
  const spotPrice = readScalar(runData, 'market_spot_price');
  const visibleCore = readScalar(runData, 'visible_core_expected_value');
  const unseenOption = readScalar(runData, 'unseen_tam_option_value');
  const wallDrag = readScalar(runData, 'commitment_wall_expected_drag');
  const expectedReturn = readScalar(runData, 'expected_return_vs_spot');
  const priceGap = readScalar(runData, 'price_vs_fair_value_gap');
  const pBase = readScalar(runData, 'p_moderate_base');
  const effCaptureProb = readScalar(runData, 'effective_unseen_tam_prob');
  const impliedUnseenRev = readScalar(runData, 'implied_market_unseen_rev_2030e');
  const impliedHitProb = readScalar(runData, 'implied_market_unseen_hit_prob');

  const bullAnchor = readScalar(runData, 'bull_regime_anchor');
  const baseAnchor = readScalar(runData, 'base_regime_anchor');
  const bearAnchor = readScalar(runData, 'bear_regime_anchor');

  const pBullSpec = runData.assumption_specs.p_frontier_lead_bull;
  const pBearSpec = runData.assumption_specs.p_lead_loss_bear;
  const pHitSpec = runData.assumption_specs.p_unseen_tam_hit;
  const revScaleSpec = runData.assumption_specs.unseen_tam_2030_rev_b;

  const pBull = overrides.p_frontier_lead_bull ?? runData.assumptions.p_frontier_lead_bull ?? 10;
  const pBear = overrides.p_lead_loss_bear ?? runData.assumptions.p_lead_loss_bear ?? 20;
  const pHit = overrides.p_unseen_tam_hit ?? runData.assumptions.p_unseen_tam_hit ?? 50;
  const revScale = overrides.unseen_tam_2030_rev_b ?? runData.assumptions.unseen_tam_2030_rev_b ?? 125;

  const pBaseSafe = typeof pBase === 'number' ? pBase : Math.max(0, 100 - pBull - pBear);
  const probOverflow = pBull + pBear > 100;
  const isPositiveEv =
    typeof fairValue === 'number' && typeof spotPrice === 'number' ? fairValue >= spotPrice : false;

  const maxScalePrice = Math.max(fairValue ?? 0, spotPrice ?? 0, 1) * 1.12;
  const visibleWidthPct = Math.min(100, Math.max(0, ((visibleCore ?? 0) / maxScalePrice) * 100));
  const unseenWidthPct = Math.min(
    100 - visibleWidthPct,
    Math.max(0, ((unseenOption ?? 0) / maxScalePrice) * 100),
  );
  const spotMarkerPct = Math.min(98, Math.max(2, ((spotPrice ?? 0) / maxScalePrice) * 100));

  const opt1Node = runData.formulas?.qual_option1_formation;
  const opt2Node = runData.formulas?.qual_option2_formation;

  const isLegacyAnthropic = projectSlug.startsWith('anthropic');
  const stripBracketPrefix = (raw: string | undefined | null): string =>
    (raw ?? '').replace(/^【[^】]+】\s*/, '').replace(/^[①②]\s*/, '').trim();

  const spotSubtitle = isLegacyAnthropic
    ? tr('2026-12-02 收盘', 'Dec 2, 2026 close')
    : stripBracketPrefix(runData.outputs?.market_spot_price?.label) ||
      tr('最新收盘参考价', 'Latest close');
  const dragLabel = isLegacyAnthropic
    ? tr('算力墙折价', 'Floor drag')
    : stripBracketPrefix(runData.outputs?.commitment_wall_expected_drag?.label) ||
      tr('压测折价', 'Stress drag');
  const opt1Heading = isLegacyAnthropic
    ? tr('Anthropic 保持前沿领先的概率分布', 'Probability Anthropic Holds Frontier Lead')
    : stripBracketPrefix(opt1Node?.label) ||
      tr('核心基本盘状态概率分布', 'Core Regime Probability Distribution');
  const opt2Heading = isLegacyAnthropic
    ? tr('AI 创造“有人挣到新钱”的纯增量新市场', 'AI-Native Pure Incremental Value Creation')
    : stripBracketPrefix(opt2Node?.label) ||
      stripBracketPrefix(runData.outputs?.unseen_tam_option_value?.label) ||
      tr('远期增量期权定价', 'Long-Term Incremental Option');
  const opt2ShortName = isLegacyAnthropic
    ? tr('纯增量期权', 'Incremental')
    : stripBracketPrefix(runData.outputs?.unseen_tam_option_value?.label) ||
      tr('远期期权', 'Option 2');
  const bullShortLabel = isLegacyAnthropic
    ? tr('强领先 ', 'Bull ')
    : tr('乐观态 ', 'Bull ');
  const baseShortLabel = isLegacyAnthropic
    ? tr('温和基准 ', 'Base ')
    : tr('维持基准 ', 'Base ');
  const bearShortLabel = isLegacyAnthropic
    ? tr('不再领先 ', 'Bear ')
    : tr('恶化左尾 ', 'Bear ');
  const bullSliderLabel = isLegacyAnthropic
    ? tr('强领先破圈概率', 'Strong Frontier Lead (Bull)')
    : stripBracketPrefix(pBullSpec?.label) || tr('乐观态概率', 'Bull Probability');
  const bearSliderLabel = isLegacyAnthropic
    ? tr('不再领先 / 撞穿算力墙概率', 'Lose Lead / Hit Commitment Wall (Bear)')
    : stripBracketPrefix(pBearSpec?.label) || tr('悲观左尾概率', 'Bear Probability');
  const hitSliderLabel = isLegacyAnthropic
    ? tr('2030 前长出纯增量大市场的成功概率', 'Pure Incremental Market Hit Probability')
    : stripBracketPrefix(pHitSpec?.label) || tr('新期权跑通概率', 'Option Hit Probability');
  const revSliderLabel = isLegacyAnthropic
    ? tr('若兑现，2030E Anthropic 额外分得营收标尺', '2030E Incremental Revenue Scale if Hit')
    : stripBracketPrefix(revScaleSpec?.label) || tr('若兑现，远期额外年营收标尺', 'Incremental Revenue Scale if Hit');
  const revCondPrefix = isLegacyAnthropic
    ? tr('× 仍在领先 ', '× lead ')
    : tr('× 守住基本盘 ', '× survive ');

  const bullBounds = pBullSpec ? computeSliderBounds(pBullSpec, pBull) : { min: 0, max: 50, step: 5 };
  const bearBounds = pBearSpec ? computeSliderBounds(pBearSpec, pBear) : { min: 5, max: 45, step: 5 };
  const hitBounds = pHitSpec ? computeSliderBounds(pHitSpec, pHit) : { min: 10, max: 85, step: 5 };
  const revBounds = revScaleSpec
    ? computeSliderBounds(revScaleSpec, revScale)
    : { min: 60, max: 255, step: 15 };

  const sliderStyle = (val: number, min: number, max: number): CSSProperties =>
    ({
      '--attr-min': min,
      '--attr-max': max,
      '--control-value': val,
    }) as CSSProperties;

  return (
    <form
      onSubmit={(e) => e.preventDefault()}
      aria-labelledby={headingId}
      className="space-y-4"
    >
      {/* Top Executive Verdict Card */}
      <section className="studio-card-hero overflow-hidden p-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0 space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1 rounded-full bg-[var(--accent-soft)] px-2.5 py-0.5 text-[11px] font-semibold text-accent-700 dark:text-accent-300">
                <RiScales3Line className="size-3.5" />
                <span>{tr('人类期权定价与直接决策层', 'Human Option Pricing & Direct Verdict')}</span>
              </span>
              {coreModelId && onSelectModel && (
                <button
                  type="button"
                  onClick={() => onSelectModel(coreModelId)}
                  className="inline-flex cursor-pointer items-center gap-1 rounded-full border border-[var(--border-card)] bg-[var(--bg-surface)] px-2.5 py-0.5 text-[11px] font-medium text-text-secondary transition-colors hover:border-accent-500 hover:text-accent-700 dark:hover:text-accent-300"
                >
                  <RiArrowLeftLine className="size-3" />
                  <span>{tr('返回 Model 1 三表闭环', 'Back to Model 1 Core')}</span>
                </button>
              )}
            </div>
            <h2 id={headingId} className="text-title-3-semibold text-text-primary">
              {tr(
                '已计入全部状态概率与左尾底线，公允价值本身就是直接买卖分界线',
                'Regime probabilities & tail floor already priced in — fair value is the direct decision line',
              )}
            </h2>
          </div>

          {/* Live Decision Verdict Badge */}
          <div
            role="status"
            aria-live="polite"
            className={cx(
              'inline-flex items-center gap-2 rounded-2xl border px-3.5 py-2 text-body-2-semibold tabular-nums',
              probOverflow
                ? 'border-rose-300 bg-rose-50 text-rose-800 dark:border-rose-800 dark:bg-rose-950/60 dark:text-rose-200'
                : isPositiveEv
                  ? 'border-emerald-300/80 bg-emerald-50/90 text-emerald-900 dark:border-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-200'
                  : 'border-amber-300/85 bg-amber-50/90 text-amber-950 dark:border-amber-800 dark:bg-amber-950/60 dark:text-amber-200',
            )}
          >
            {probOverflow ? (
              <>
                <RiErrorWarningLine className="size-4 shrink-0" />
                <span>
                  {isLegacyAnthropic
                    ? tr('强领先与断档概率之和超过 100%', 'Regime probabilities exceed 100%')
                    : tr('乐观与恶化概率之和超过 100%', 'Regime probabilities exceed 100%')}
                </span>
              </>
            ) : isPositiveEv ? (
              <>
                <RiCheckDoubleLine className="size-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
                <span>
                  {tr(
                    `正期望买点 · 现价低于公允价 ${formatValue(Math.abs(priceGap ?? 0), { unit: 'USD/share' })}`,
                    `Positive EV · Spot ${formatValue(Math.abs(priceGap ?? 0), { unit: 'USD/share' })} below fair value`,
                  )}
                </span>
              </>
            ) : (
              <>
                <RiErrorWarningLine className="size-4 shrink-0 text-amber-700 dark:text-amber-400" />
                <span>
                  {tr(
                    `暂不追高 · 现价高出公允价 +${formatValue(Math.abs(priceGap ?? 0), { unit: 'USD/share' })}`,
                    `Wait / Hold · Spot +${formatValue(Math.abs(priceGap ?? 0), { unit: 'USD/share' })} above fair value`,
                  )}
                </span>
              </>
            )}
          </div>
        </div>

        {/* Fair Value vs Spot Price Numbers + Composition Bar */}
        <div className="mt-4 grid grid-cols-1 gap-4 @[780px]:grid-cols-12">
          <div className="grid grid-cols-3 gap-3 @[780px]:col-span-6">
            <div className="rounded-2xl border border-[var(--border-card)] bg-[var(--bg-surface)] px-3.5 py-3">
              <div className="text-[11px] font-medium text-text-tertiary">
                {tr('你的综合公允价值', 'Your Fair Value')}
              </div>
              <div className="mt-1 text-[26px] font-semibold tracking-tight text-text-primary tabular-nums">
                {formatValue(fairValue, { unit: 'USD/share' })}
              </div>
              <div className="mt-0.5 text-[11px] text-text-secondary">
                {tr('直接买卖分界线', 'Direct buy/hold line')}
              </div>
            </div>

            <div className="rounded-2xl border border-[var(--border-card)] bg-[var(--bg-surface)] px-3.5 py-3">
              <div className="text-[11px] font-medium text-text-tertiary">
                {tr('当前市场现价', 'Market Price')}
              </div>
              <div className="mt-1 text-[26px] font-semibold tracking-tight text-text-primary tabular-nums">
                {formatValue(spotPrice, { unit: 'USD/share' })}
              </div>
              <div className="mt-0.5 text-[11px] text-text-secondary">
                {spotSubtitle}
              </div>
            </div>

            <div className="rounded-2xl border border-[var(--border-card)] bg-[var(--bg-surface)] px-3.5 py-3">
              <div className="text-[11px] font-medium text-text-tertiary">
                {tr('相对现价期望回报', 'Expected Return')}
              </div>
              <div
                className={cx(
                  'mt-1 text-[26px] font-semibold tracking-tight tabular-nums',
                  isPositiveEv
                    ? 'text-emerald-700 dark:text-emerald-400'
                    : 'text-rose-700 dark:text-rose-400',
                )}
              >
                {formatValue(expectedReturn, { unit: '%', signed: true })}
              </div>
              <div className="mt-0.5 text-[11px] text-text-secondary tabular-nums">
                {wallDrag !== null
                  ? `${dragLabel} ${formatValue(wallDrag, { unit: 'USD/share', signed: true })}`
                  : '—'}
              </div>
            </div>
          </div>

          {/* Stacked Valuation Bridge Bar */}
          <div className="flex flex-col justify-center rounded-2xl border border-[var(--border-card)] bg-[var(--bg-surface)] px-4 py-3.5 @[780px]:col-span-6">
            <div className="flex flex-wrap items-center justify-between gap-2 text-[11.5px]">
              <span className="font-semibold text-text-primary">
                {tr('公允价值构成 vs 现价位置', 'Fair Value Stack vs. Spot Price')}
              </span>
              <span className="tabular-nums text-text-secondary">
                {tr('可见盘 ', 'Core ')}
                <strong className="text-text-primary">
                  {formatValue(visibleCore, { unit: 'USD/share' })}
                </strong>
                {' + '}
                {opt2ShortName}{' '}
                <strong className="text-amber-800 dark:text-amber-300">
                  {formatValue(unseenOption, { unit: 'USD/share', signed: true })}
                </strong>
              </span>
            </div>

            <div className="relative mt-3 pt-4 pb-1">
              {/* Spot Price Reference Marker */}
              <div
                className="pointer-events-none absolute top-0 bottom-0 z-10 flex flex-col items-center"
                style={{ insetInlineStart: `${spotMarkerPct}%`, transform: 'translateX(-50%)' }}
              >
                <span className="rounded-md bg-text-primary px-1.5 py-0.5 text-[10px] font-semibold whitespace-nowrap text-[var(--bg-surface)] tabular-nums">
                  {tr('现价 ', 'Spot ')}
                  {formatValue(spotPrice, { unit: 'USD/share' })}
                </span>
                <span className="h-full w-px border-l border-dashed border-text-primary/70" />
              </div>

              {/* Stacked Horizontal Bar */}
              <div className="flex h-7 w-full overflow-hidden rounded-lg bg-[var(--bg-well)] p-0.5">
                <div
                  className="flex h-full items-center justify-center rounded-l-md bg-[var(--accent)] px-1.5 text-[11px] font-semibold text-[var(--accent-contrast)] transition-all duration-200 tabular-nums"
                  style={{ width: `${visibleWidthPct}%` }}
                >
                  {visibleWidthPct > 18 && formatValue(visibleCore, { unit: 'USD/share' })}
                </div>
                <div
                  className="flex h-full items-center justify-center rounded-r-md bg-[var(--assumption)] px-1 text-[11px] font-semibold text-[var(--assumption-contrast)] transition-all duration-200 tabular-nums"
                  style={{ width: `${unseenWidthPct}%` }}
                >
                  {unseenWidthPct > 11 && formatValue(unseenOption, { unit: 'USD/share', signed: true })}
                </div>
              </div>
            </div>

            <div className="mt-1.5 flex flex-wrap items-center gap-3 text-[11px] text-text-tertiary">
              <span className="inline-flex items-center gap-1.5">
                <span className="size-2 rounded-full bg-[var(--accent)]" />
                {tr('期权一：可见基本盘期望', 'Option 1: Visible Core EV')}
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="size-2 rounded-full bg-[var(--assumption)]" />
                {tr(`期权二：${opt2ShortName}`, `Option 2: ${opt2ShortName}`)}
              </span>
            </div>
          </div>
        </div>
      </section>

      {/* Two Side-by-Side Human Option Pricing & Formation Cards */}
      <div className="grid grid-cols-1 gap-4 @[820px]:grid-cols-2">
        {/* Option 1 Card: Frontier Leadership Regime Probabilities */}
        <fieldset className="studio-card m-0 flex min-w-0 flex-col justify-between p-4">
          <legend className="sr-only">
            {opt1Heading}
          </legend>

          <div className="space-y-3.5">
            <div className="flex items-start justify-between gap-2">
              <div>
                <div className="text-[11px] font-semibold tracking-wide uppercase text-accent-700 dark:text-accent-300">
                  {tr('期权一 · 状态切换概率', 'Option 1 · Regime Probability')}
                </div>
                <h3 className="mt-0.5 text-body-1-semibold text-text-primary">
                  {opt1Heading}
                </h3>
              </div>
              <div className="text-right tabular-nums">
                <div className="text-[18px] font-semibold text-text-primary">
                  {formatValue(visibleCore, { unit: 'USD/share' })}
                </div>
                <div className="text-[11px] text-text-tertiary">
                  {tr('可见基本盘期望', 'Core EV')}
                </div>
              </div>
            </div>

            {/* 3-Regime Probability Allocation Bar */}
            <div>
              <div className="flex h-6 w-full overflow-hidden rounded-lg bg-[var(--bg-well)] text-[11px] font-semibold text-white tabular-nums">
                <div
                  className="flex items-center justify-center bg-emerald-600 transition-all duration-150"
                  style={{ width: `${Math.max(0, Math.min(100, pBull))}%` }}
                >
                  {pBull >= 10 && `${pBull.toFixed(0)}%`}
                </div>
                <div
                  className="flex items-center justify-center bg-[var(--accent)] text-[var(--accent-contrast)] transition-all duration-150"
                  style={{ width: `${Math.max(0, Math.min(100, pBaseSafe))}%` }}
                >
                  {pBaseSafe >= 14 && `${pBaseSafe.toFixed(0)}%`}
                </div>
                <div
                  className="flex items-center justify-center bg-rose-600 transition-all duration-150"
                  style={{ width: `${Math.max(0, Math.min(100, pBear))}%` }}
                >
                  {pBear >= 10 && `${pBear.toFixed(0)}%`}
                </div>
              </div>

              <div className="mt-2 grid grid-cols-3 gap-2 text-[11px] tabular-nums">
                <div className="rounded-lg bg-emerald-50/75 px-2 py-1.5 dark:bg-emerald-950/40">
                  <div className="font-semibold text-emerald-800 dark:text-emerald-300">
                    {bullShortLabel}
                    {pBull.toFixed(0)}%
                  </div>
                  <div className="text-text-secondary">
                    {formatValue(bullAnchor, { unit: 'USD/share' })}
                  </div>
                </div>
                <div className="rounded-lg bg-[var(--accent-soft)]/75 px-2 py-1.5">
                  <div className="font-semibold text-accent-800 dark:text-accent-300">
                    {baseShortLabel}
                    {pBaseSafe.toFixed(0)}%
                  </div>
                  <div className="text-text-secondary">
                    {formatValue(baseAnchor, { unit: 'USD/share' })}
                  </div>
                </div>
                <div className="rounded-lg bg-rose-50/75 px-2 py-1.5 dark:bg-rose-950/40">
                  <div className="font-semibold text-rose-800 dark:text-rose-300">
                    {bearShortLabel}
                    {pBear.toFixed(0)}%
                  </div>
                  <div className="text-text-secondary">
                    {formatValue(bearAnchor, { unit: 'USD/share' })}
                  </div>
                </div>
              </div>
            </div>

            {/* Interactive Native Range Sliders synced with overrides */}
            <div className="space-y-2.5 pt-1">
              <div>
                <div className="flex items-center justify-between text-[12px]">
                  <label htmlFor={bullInputId} className="font-medium text-text-primary">
                    {bullSliderLabel}
                  </label>
                  <span className="font-semibold text-emerald-700 tabular-nums dark:text-emerald-400">
                    {pBull.toFixed(0)}%
                  </span>
                </div>
                <input
                  id={bullInputId}
                  name="p_frontier_lead_bull"
                  type="range"
                  className="studio-option-range"
                  data-tone="emerald"
                  min={bullBounds.min}
                  max={bullBounds.max}
                  step={bullBounds.step}
                  value={pBull}
                  aria-invalid={probOverflow}
                  aria-valuetext={`${pBull.toFixed(0)}%`}
                  style={sliderStyle(pBull, bullBounds.min, bullBounds.max)}
                  onChange={(e) => onOverrideChange('p_frontier_lead_bull', Number(e.target.value))}
                />
              </div>

              <div>
                <div className="flex items-center justify-between text-[12px]">
                  <label htmlFor={bearInputId} className="font-medium text-text-primary">
                    {bearSliderLabel}
                  </label>
                  <span className="font-semibold text-rose-700 tabular-nums dark:text-rose-400">
                    {pBear.toFixed(0)}%
                  </span>
                </div>
                <input
                  id={bearInputId}
                  name="p_lead_loss_bear"
                  type="range"
                  className="studio-option-range"
                  data-tone="rose"
                  min={bearBounds.min}
                  max={bearBounds.max}
                  step={bearBounds.step}
                  value={pBear}
                  aria-invalid={probOverflow}
                  aria-valuetext={`${pBear.toFixed(0)}%`}
                  style={sliderStyle(pBear, bearBounds.min, bearBounds.max)}
                  onChange={(e) => onOverrideChange('p_lead_loss_bear', Number(e.target.value))}
                />
              </div>
            </div>
          </div>

          {/* Option 1 Formation Provenance */}
          <div className="mt-4 rounded-xl border border-dashed border-[var(--border-strong)] bg-[var(--bg-well)]/75 p-3">
            <div className="flex flex-wrap items-center justify-between gap-1.5">
              <span className="text-[11px] font-semibold text-text-primary">
                {tr('期权形成溯源 · 悬崖凸性尺', 'Option Formation · Regime Cliff Test')}
              </span>
              {opt1Node?.belief_refs?.[0] && onNavigateRsUri && (
                <button
                  type="button"
                  onClick={() =>
                    onNavigateRsUri(buildRsUri(projectSlug, 'belief', opt1Node.belief_refs![0]))
                  }
                  className="inline-flex cursor-pointer items-center gap-1 rounded-full bg-[var(--bg-surface)] px-2 py-0.5 text-[10.5px] font-medium text-accent-700 hover:underline dark:text-accent-300"
                >
                  <RiLinksLine className="size-2.5" />
                  <span>
                    {beliefsById.get(opt1Node.belief_refs[0])?.title.slice(0, 16) ||
                      tr('查看关联判断', 'View Belief')}
                    …
                  </span>
                </button>
              )}
            </div>
            <p className="mt-1 text-[11.5px] leading-relaxed text-text-secondary">
              {opt1Node?.mechanism ||
                tr(
                  '低迁移成本叠加 $451.6B 合约底线，使领先与断档撕出 $183 / $87 / $12 悬崖，必须独立为状态概率期权。',
                  'Low switching cost + $451.6B floor create a $183 / $87 / $12 cliff that cannot be modeled as a linear driver.',
                )}
            </p>
          </div>
        </fieldset>

        {/* Option 2 Card: AI Pure Incremental Market + Reverse-Engineered Expectations */}
        <fieldset className="studio-card m-0 flex min-w-0 flex-col justify-between p-4">
          <legend className="sr-only">
            {opt2Heading}
          </legend>

          <div className="space-y-3.5">
            <div className="flex items-start justify-between gap-2">
              <div>
                <div className="text-[11px] font-semibold tracking-wide uppercase text-[var(--assumption)]">
                  {tr('期权二 · 远期增量真实期权', 'Option 2 · Long-Term Incremental Option')}
                </div>
                <h3 className="mt-0.5 text-body-1-semibold text-text-primary">
                  {opt2Heading}
                </h3>
              </div>
              <div className="text-right tabular-nums">
                <div className="text-[18px] font-semibold text-[var(--assumption)]">
                  {formatValue(unseenOption, { unit: 'USD/share', signed: true })}
                </div>
                <div className="text-[11px] text-text-tertiary">
                  {tr(
                    `有效捕获 ${formatValue(effCaptureProb, { unit: '%' })}`,
                    `Effective ${formatValue(effCaptureProb, { unit: '%' })}`,
                  )}
                </div>
              </div>
            </div>

            {/* Reverse-Engineered Market Expectations Callout */}
            <div className="rounded-xl border border-[var(--assumption)]/35 bg-[var(--assumption-soft)] px-3.5 py-2.5">
              <div className="text-[11px] font-semibold text-[var(--assumption)]">
                {tr('现价反推考题（无需凭空拍大数）', 'Reverse-Engineered Market Bar')}
              </div>
              <p className="mt-1 text-[12px] leading-relaxed text-text-primary tabular-nums">
                {typeof impliedUnseenRev === 'number' && impliedUnseenRev > 0
                  ? tr(
                      `在你的概率分布下，要让现价 ${formatValue(spotPrice, { unit: 'USD/share' })} 打平回本，市场隐含要求远期新业务营收达到 $${impliedUnseenRev.toFixed(1)}B（或在 $${revScale.toFixed(0)}B 标尺下隐含成功率需达到 ${formatValue(impliedHitProb, { unit: '%' })}）。`,
                      `Under your regime odds, ${formatValue(spotPrice, { unit: 'USD/share' })} implies $${impliedUnseenRev.toFixed(1)}B of incremental revenue (or ${formatValue(impliedHitProb, { unit: '%' })} hit probability at a $${revScale.toFixed(0)}B pool).`,
                    )
                  : tr(
                      `仅靠可见基本盘概率期望已高于当前市场价，${opt2ShortName}等于市场白送的免费看涨期权。`,
                      `Visible core expected value already exceeds spot — ${opt2ShortName} is priced as a free call option.`,
                    )}
              </p>
            </div>

            {/* Interactive Native Range Sliders synced with overrides */}
            <div className="space-y-2.5 pt-1">
              <div>
                <div className="flex items-center justify-between text-[12px]">
                  <label htmlFor={hitInputId} className="font-medium text-text-primary">
                    {hitSliderLabel}
                  </label>
                  <span className="font-semibold text-[var(--assumption)] tabular-nums">
                    {pHit.toFixed(0)}%{' '}
                    <span className="font-normal text-text-tertiary">
                      ({revCondPrefix}
                      {(100 - pBear).toFixed(0)}% = {((pHit * (100 - pBear)) / 100).toFixed(0)}%)
                    </span>
                  </span>
                </div>
                <input
                  id={hitInputId}
                  name="p_unseen_tam_hit"
                  type="range"
                  className="studio-option-range"
                  data-tone="ochre"
                  min={hitBounds.min}
                  max={hitBounds.max}
                  step={hitBounds.step}
                  value={pHit}
                  aria-valuetext={`${pHit.toFixed(0)}%`}
                  style={sliderStyle(pHit, hitBounds.min, hitBounds.max)}
                  onChange={(e) => onOverrideChange('p_unseen_tam_hit', Number(e.target.value))}
                />
              </div>

              <div>
                <div className="flex items-center justify-between text-[12px]">
                  <label htmlFor={revInputId} className="font-medium text-text-primary">
                    {revSliderLabel}
                  </label>
                  <span className="font-semibold text-text-primary tabular-nums">
                    ${revScale.toFixed(0)}B
                  </span>
                </div>
                <input
                  id={revInputId}
                  name="unseen_tam_2030_rev_b"
                  type="range"
                  className="studio-option-range"
                  data-tone="ochre"
                  min={revBounds.min}
                  max={revBounds.max}
                  step={revBounds.step}
                  value={revScale}
                  aria-valuetext={`$${revScale.toFixed(0)}B`}
                  style={sliderStyle(revScale, revBounds.min, revBounds.max)}
                  onChange={(e) => onOverrideChange('unseen_tam_2030_rev_b', Number(e.target.value))}
                />
              </div>
            </div>
          </div>

          {/* Option 2 Formation Provenance */}
          <div className="mt-4 rounded-xl border border-dashed border-[var(--border-strong)] bg-[var(--bg-well)]/75 p-3">
            <div className="flex flex-wrap items-center justify-between gap-1.5">
              <span className="text-[11px] font-semibold text-text-primary">
                {tr('期权形成溯源 · 价差反推尺 + 拆解失真尺', 'Option Formation · Gap & Anti-Fake-Precision Test')}
              </span>
              {opt2Node?.belief_refs?.[0] && onNavigateRsUri && (
                <button
                  type="button"
                  onClick={() =>
                    onNavigateRsUri(buildRsUri(projectSlug, 'belief', opt2Node.belief_refs![0]))
                  }
                  className="inline-flex cursor-pointer items-center gap-1 rounded-full bg-[var(--bg-surface)] px-2 py-0.5 text-[10.5px] font-medium text-accent-700 hover:underline dark:text-accent-300"
                >
                  <RiLinksLine className="size-2.5" />
                  <span>
                    {beliefsById.get(opt2Node.belief_refs[0])?.title.slice(0, 16) ||
                      tr('查看关联判断', 'View Belief')}
                    …
                  </span>
                </button>
              )}
            </div>
            <p className="mt-1 text-[11.5px] leading-relaxed text-text-secondary">
              {opt2Node?.mechanism ||
                tr(
                  '排除“玩的逻辑”和“变相替代”，大增量必须有人挣新钱；当下拆不细就不污染三表，改为概率 × 标尺独立定价。',
                  'Excludes toys and disguised substitution; un-modelable value creation stays out of the 3-statement core and is priced here.',
                )}
            </p>
          </div>
        </fieldset>
      </div>
    </form>
  );
});
