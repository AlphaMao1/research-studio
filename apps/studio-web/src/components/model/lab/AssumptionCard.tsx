import { memo } from 'react';
import { Button as AriaButton } from 'react-aria-components';
import {
  RiAlertLine,
  RiChatQuoteLine,
  RiCrosshair2Line,
  RiEditLine,
  RiFileTextLine,
  RiInformationLine,
  RiLinksLine,
} from '@remixicon/react';
import { Slider } from '@/components/base/slider/slider';
import { Tooltip, TooltipTrigger } from '@/components/base/tooltip/tooltip';
import { cx } from '@/utils/cx';
import type { AssumptionSpec, BeliefAlert, BeliefItem } from '../../../api/types';
import { formatValue, scaleSuffix, stanceBadgeMeta } from '../../../lib/format';
import { useI18n } from '../../../lib/i18n';
import { computeSliderBounds } from '../../../lib/modelView';
import { buildRsUri } from '../../../lib/rsLinks';
import { NumberInputField } from '../../ui';

export interface AssumptionCardProps {
  projectSlug: string;
  modelId: string;
  spec: AssumptionSpec;
  baseVal: number;
  currentVal: number;
  isOverridden: boolean;
  isHighlighted: boolean;
  isFragile: boolean;
  noteExpanded: boolean;
  alerts: BeliefAlert[];
  beliefsById: Map<string, BeliefItem>;
  onOverrideChange: (assumptionId: string, next: number) => void;
  onToggleNote: (assumptionId: string) => void;
  onEdit: (spec: AssumptionSpec) => void;
  onPinToFocus?: (uri: string, label: string, quote?: string) => void;
  onAnnotateTarget?: (uri: string, label: string, quote?: string) => void;
  onNavigateRsUri?: (uri: string) => void;
  onOpenSourceRef?: (ref: string) => void;
}

export const AssumptionCard = memo(function AssumptionCard({
  projectSlug,
  modelId,
  spec,
  baseVal,
  currentVal,
  isOverridden,
  isHighlighted,
  isFragile,
  noteExpanded,
  alerts,
  beliefsById,
  onOverrideChange,
  onToggleNote,
  onEdit,
  onPinToFocus,
  onAnnotateTarget,
  onNavigateRsUri,
  onOpenSourceRef,
}: AssumptionCardProps) {
  const { tr } = useI18n();
  const { min, max, step } = computeSliderBounds(spec, baseVal);
  const badge = stanceBadgeMeta(spec.stance_kind);
  const hasNote = Boolean(
    spec.rationale || spec.falsifier || spec.mechanism || (spec.source_refs?.length ?? 0) > 0,
  );
  const unitHint = scaleSuffix(spec.scale, spec.currency, spec.unit);
  const highAlerts = alerts.filter((a) => a.severity === 'high');
  const assumptionUri = buildRsUri(projectSlug, 'model', modelId, {
    fragment: `assumption=${spec.id}`,
  });

  return (
    <div
      className={cx(
        'studio-card p-3.5 transition-all duration-150',
        isHighlighted
          ? 'ring-2 ring-accent-500/70'
          : highAlerts.length > 0
            ? 'ring-1 ring-amber-400/70 dark:ring-amber-600/60'
            : isOverridden && 'ring-1 ring-accent-500/55',
      )}
    >
      <div className="flex items-start justify-between gap-2.5">
        <div className="min-w-0 flex-1">
          <div className="flex items-start gap-1">
            <span className="line-clamp-2 text-[13px] font-semibold leading-snug text-text-primary">
              {spec.label}
            </span>
            {hasNote && (
              <TooltipTrigger delay={120}>
                <AriaButton
                  aria-label={tr(
                    `查看 ${spec.label} 依据与风险说明`,
                    `Inspect rationale & falsifier for ${spec.label}`,
                  )}
                  onPress={() => onToggleNote(spec.id)}
                  className="inline-flex size-5 shrink-0 cursor-pointer items-center justify-center rounded-full text-foreground-icon-tertiary transition-colors hover:bg-[var(--bg-well)] hover:text-accent-600 focus-visible:ring-2 focus-visible:ring-border-focus-ring focus-visible:outline-none"
                >
                  <RiInformationLine className="size-3.5" />
                </AriaButton>
                <Tooltip size="sm" className="max-w-[260px]">
                  <div className="space-y-1 leading-relaxed">
                    {spec.rationale && <div>{spec.rationale}</div>}
                    {spec.falsifier && (
                      <div className="text-text-secondary">
                        {tr('跟踪风险：', 'Falsifier: ')}
                        {spec.falsifier}
                      </div>
                    )}
                  </div>
                </Tooltip>
              </TooltipTrigger>
            )}
          </div>

          <div className="mt-1.5 flex items-center justify-between gap-2 text-caption-2-regular text-text-tertiary">
            <div className="flex min-w-0 flex-wrap items-center gap-1.5">
              <span
                className="size-1.5 shrink-0 rounded-full"
                style={{ backgroundColor: badge.dotColor }}
              />
              <span className="truncate">{badge.label}</span>
              {unitHint && <span className="shrink-0">· {unitHint}</span>}
              {isFragile && (
                <span className="shrink-0 rounded-full bg-rose-50 px-1.5 py-0.5 text-[10px] font-medium leading-none text-rose-700 ring-1 ring-rose-200/80 dark:bg-rose-950/70 dark:text-rose-200 dark:ring-rose-800/70">
                  {tr('优先核验', 'Verify First')}
                </span>
              )}
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
              <button
                type="button"
                onClick={() => onEdit(spec)}
                title={tr(
                  '编辑假设逻辑、证伪条件与绑定判断',
                  'Edit assumption logic, falsifier & linked beliefs',
                )}
                className="inline-flex cursor-pointer items-center text-text-tertiary transition-colors hover:text-text-primary"
              >
                <RiEditLine className="size-3.5" />
              </button>
              {onPinToFocus && (
                <button
                  type="button"
                  onClick={() =>
                    onPinToFocus(assumptionUri, spec.label, spec.rationale || undefined)
                  }
                  title={tr('将此假设加入协同焦点', 'Pin assumption to Live Focus')}
                  className="inline-flex cursor-pointer items-center text-text-tertiary transition-colors hover:text-accent-600 dark:hover:text-accent-400"
                >
                  <RiCrosshair2Line className="size-3.5" />
                </button>
              )}
              {onAnnotateTarget && (
                <button
                  type="button"
                  onClick={() =>
                    onAnnotateTarget(assumptionUri, spec.label, spec.rationale || undefined)
                  }
                  title={tr('针对此假设写页边批注', 'Add margin note on this assumption')}
                  className="inline-flex cursor-pointer items-center text-text-tertiary transition-colors hover:text-text-primary"
                >
                  <RiChatQuoteLine className="size-3.5" />
                </button>
              )}
            </div>
          </div>
        </div>

        <NumberInputField
          ariaLabel={`${spec.label} ${tr('数值', 'value')}`}
          value={currentVal}
          min={min}
          max={max}
          step={step}
          onChange={(next) => onOverrideChange(spec.id, next)}
        />
      </div>

      {highAlerts.length > 0 && (
        <div className="mt-2 space-y-1">
          {highAlerts.map((alert, idx) => {
            const targetBeliefId = alert.latest_belief_id || alert.belief_id;
            const beliefTitle =
              alert.latest_belief_title ||
              beliefsById.get(alert.belief_id)?.title ||
              tr('关联认知判断', 'Linked Belief');
            return (
              <button
                key={`${alert.belief_id}-${idx}`}
                type="button"
                onClick={() =>
                  onNavigateRsUri?.(buildRsUri(projectSlug, 'belief', targetBeliefId))
                }
                className={cx(
                  'flex w-full cursor-pointer items-center gap-1.5 rounded-xl px-2.5 py-1.5 text-left text-[11px] font-medium transition-colors',
                  alert.code === 'belief_superseded'
                    ? 'bg-amber-100/90 text-amber-900 hover:bg-amber-200/80 dark:bg-amber-950/70 dark:text-amber-200'
                    : 'bg-rose-100/80 text-rose-800 hover:bg-rose-200/70 dark:bg-rose-950/70 dark:text-rose-200',
                )}
              >
                <RiAlertLine className="size-3.5 shrink-0" />
                <span className="truncate">
                  {alert.code === 'belief_superseded'
                    ? tr(
                        `前提已修订 → 查看新版「${beliefTitle}」`,
                        `Premise revised → "${beliefTitle}"`,
                      )
                    : tr(
                        `关联判断存疑：「${beliefTitle}」`,
                        `Linked belief contested: "${beliefTitle}"`,
                      )}
                </span>
              </button>
            );
          })}
        </div>
      )}

      {(spec.belief_refs?.length ?? 0) > 0 && highAlerts.length === 0 && (
        <div className="mt-1.5 flex flex-wrap items-center gap-1">
          {spec.belief_refs!.map((bid) => {
            const b = beliefsById.get(bid);
            return (
              <button
                key={bid}
                type="button"
                onClick={() => onNavigateRsUri?.(buildRsUri(projectSlug, 'belief', bid))}
                className="inline-flex max-w-full cursor-pointer items-center gap-1 rounded-full bg-background-secondary-default px-2 py-0.5 text-[10.5px] text-text-secondary transition-colors hover:text-accent-600"
              >
                <RiLinksLine className="size-2.5 shrink-0" />
                <span className="truncate">{b?.title || tr('关联判断', 'Linked Belief')}</span>
              </button>
            );
          })}
        </div>
      )}

      <div className="mt-1.5">
        <Slider
          showTooltip={false}
          thumbLabel={spec.label}
          minValue={min}
          maxValue={max}
          step={step}
          value={currentVal}
          onChange={(val) => onOverrideChange(spec.id, val)}
        />
        <div className="tabular-nums -mt-1 flex justify-between text-[10.5px] text-text-tertiary">
          <span>{formatValue(min, { unit: spec.unit })}</span>
          <span>{formatValue(max, { unit: spec.unit })}</span>
        </div>
      </div>

      {hasNote && noteExpanded && (
        <div className="mt-2.5 space-y-1.5 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-well)] px-3 py-2 text-caption-1-regular leading-relaxed text-text-secondary">
          {spec.rationale && <p>{spec.rationale}</p>}
          {spec.mechanism && (
            <p className="text-caption-2-regular">
              <span className="font-semibold text-text-primary">
                {tr('因果机制：', 'Mechanism: ')}
              </span>
              {spec.mechanism}
            </p>
          )}
          {spec.falsifier && (
            <p className="text-caption-2-regular text-text-tertiary">
              <span className="font-semibold text-amber-800 dark:text-amber-300">
                {tr('风险与证伪：', 'Falsifier: ')}
              </span>
              {spec.falsifier}
            </p>
          )}
          {spec.source_refs && spec.source_refs.length > 0 && onOpenSourceRef && (
            <div className="flex flex-wrap gap-1 pt-0.5">
              {spec.source_refs.map((ref, idx) => {
                const raw = typeof ref === 'string' ? ref : String(ref);
                return (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => onOpenSourceRef(raw)}
                    className="inline-flex cursor-pointer items-center gap-1 rounded-md bg-background-inner-default px-2 py-0.5 text-[10.5px] font-medium text-accent-700 hover:underline dark:text-accent-300"
                  >
                    <RiFileTextLine className="size-3" />
                    <span>{tr('查看依据原文', 'Inspect Source')}</span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
});
