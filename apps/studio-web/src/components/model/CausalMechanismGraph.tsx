import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  RiAlertLine,
  RiCloseLine,
  RiCrosshair2Line,
  RiEditLine,
  RiGitBranchLine,
  RiLinksLine,
  RiMindMap,
  RiSparkling2Line,
} from '@remixicon/react';
import { cx } from '@/utils/cx';
import type {
  BeliefAlert,
  BeliefItem,
  ModelFormulaNode,
  ModelGraph,
  ModelGraphEdge,
  ModelGraphNode,
  ModelOutput,
  ModelRunResult,
} from '../../api/types';
import { formatValue } from '../../lib/format';
import { trLocale, useI18n, type Locale } from '../../lib/i18n';
import { buildRsUri } from '../../lib/rsLinks';
import { Button } from '../ui';

interface CausalMechanismGraphProps {
  projectSlug: string;
  modelId: string;
  runData: ModelRunResult;
  beliefsById: Map<string, BeliefItem>;
  fragileAssumptionIds: Set<string>;
  selectedNodeId: string | null;
  onSelectNode: (nodeId: string | null) => void;
  onPinToFocus?: (uri: string, label: string, quote?: string) => void;
  onAnnotateTarget?: (uri: string, label: string, quote?: string) => void;
  onNavigateRsUri?: (uri: string) => void;
  onEditQualitativeNode?: (nodeId: string) => void;
  onEditAssumption?: (assumptionId: string) => void;
}

interface EdgePath {
  key: string;
  edge: ModelGraphEdge;
  d: string;
}

function offsetRelativeTo(el: HTMLElement, ancestor: HTMLElement): { left: number; top: number } {
  let left = 0;
  let top = 0;
  let cur: HTMLElement | null = el;
  while (cur && cur !== ancestor) {
    left += cur.offsetLeft;
    top += cur.offsetTop;
    cur = cur.offsetParent as HTMLElement | null;
  }
  return { left, top };
}

const CATEGORY_META: Record<
  ModelGraphNode['category'],
  { labelZh: string; labelEn: string; dot: string; stripe: string; pill: string; border: string }
> = {
  input: {
    labelZh: '底表输入',
    labelEn: 'Table Input',
    dot: 'bg-slate-400',
    stripe: 'bg-slate-400',
    pill: 'bg-slate-100 text-slate-600 dark:bg-slate-800/80 dark:text-slate-300',
    border: 'border-[var(--border-card)]',
  },
  assumption: {
    labelZh: '关键假设',
    labelEn: 'Assumption',
    dot: 'bg-[var(--assumption)]',
    stripe: 'bg-[var(--assumption)]',
    pill: 'bg-[var(--assumption-soft)] text-amber-800 dark:text-amber-300',
    border: 'border-[color-mix(in_oklab,var(--assumption)_34%,transparent)]',
  },
  qualitative: {
    labelZh: '定性骨架',
    labelEn: 'Qualitative',
    dot: 'bg-violet-500',
    stripe: 'bg-violet-500 dark:bg-violet-400',
    pill: 'bg-violet-50 text-violet-700 dark:bg-violet-950/70 dark:text-violet-300',
    border: 'border-dashed border-violet-300 dark:border-violet-700/80',
  },
  driver: {
    labelZh: '经营驱动',
    labelEn: 'Driver',
    dot: 'bg-[var(--accent)]',
    stripe: 'bg-[var(--accent)]',
    pill: 'bg-[var(--accent-soft)] text-accent-700 dark:text-accent-300',
    border: 'border-[var(--border-card)]',
  },
  output: {
    labelZh: '核心产出',
    labelEn: 'Core Output',
    dot: 'bg-emerald-500',
    stripe: 'bg-emerald-500 dark:bg-emerald-400',
    pill: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/70 dark:text-emerald-300',
    border: 'border-emerald-300/80 dark:border-emerald-800/60',
  },
};

function layerHeading(nodes: ModelGraphNode[], idx: number, total: number, locale: Locale): string {
  const cats = new Set(nodes.map((n) => n.category));
  if (idx === 0 && (cats.has('input') || cats.has('assumption'))) {
    return cats.has('qualitative')
      ? trLocale('输入 · 假设 · 骨架', 'Inputs · Drivers · Qualitative', locale)
      : trLocale('输入与关键假设', 'Inputs & Key Assumptions', locale);
  }
  if (idx === total - 1 && cats.has('output')) {
    return trLocale('核心财务与估值产出', 'Core Financial & Valuation Outputs', locale);
  }
  if (cats.has('qualitative') && cats.size === 1) {
    return trLocale('定性因果骨架', 'Qualitative Skeleton', locale);
  }
  if (cats.has('output') && !cats.has('driver')) {
    return trLocale('核心产出', 'Core Outputs', locale);
  }
  return trLocale(`推演层 ${idx + 1}`, `Layer ${idx + 1}`, locale);
}

function formatNodeMetric(
  node: ModelGraphNode,
  runData: ModelRunResult,
  focusPeriod: string | null,
): string | null {
  if (node.category === 'assumption') {
    const val = runData.assumptions[node.id];
    const spec = runData.assumption_specs[node.id];
    if (val === null || val === undefined) return null;
    return formatValue(val, { unit: spec?.unit, currency: spec?.currency, scale: spec?.scale });
  }
  const out: ModelOutput | undefined = runData.outputs[node.id];
  if (!out || out.kind === 'qualitative') return null;
  const val =
    typeof out.value === 'object' && out.value !== null
      ? focusPeriod
        ? out.value[focusPeriod]
        : Object.values(out.value).find((v) => typeof v === 'number') ?? null
      : out.value;
  if (val === null || val === undefined) return null;
  return formatValue(val, {
    unit: out.unit,
    currency: out.currency,
    scale: out.scale,
    compact: out.scale === 1,
  });
}

function readableFormulaLines(
  spec: ModelFormulaNode | undefined,
  labelMap: Map<string, string>,
  locale: Locale,
): Array<{ tag: string; text: string }> {
  if (!spec) return [];
  const humanize = (expr: string) =>
    expr.replace(/\b[A-Za-z_\u4e00-\u9fa5][A-Za-z0-9_\u4e00-\u9fa5]*\b/g, (tok) => {
      const label = labelMap.get(tok);
      return label ? (locale === 'en' ? `[${label}]` : `「${label}」`) : tok;
    });
  const lines: Array<{ tag: string; text: string }> = [];
  if (spec.actuals) lines.push({ tag: trLocale('实绩期', 'Actuals', locale), text: humanize(spec.actuals) });
  if (spec.forecast) lines.push({ tag: trLocale('预测期', 'Forecast', locale), text: humanize(spec.forecast) });
  if (spec.period_expressions && typeof spec.period_expressions === 'object') {
    for (const [period, expr] of Object.entries(spec.period_expressions)) {
      if (typeof expr === 'string' && expr.trim()) {
        lines.push({ tag: period, text: humanize(expr) });
      }
    }
  }
  if (spec.expression) {
    lines.push({
      tag: lines.length ? trLocale('默认回退', 'Fallback', locale) : trLocale('计算关系', 'Formula', locale),
      text: humanize(spec.expression),
    });
  }
  return lines;
}

/** Minimum legible auto-fit scale. Below it the graph falls back to 1:1 horizontal scroll. */
const MIN_FIT_SCALE = 0.72;

export function CausalMechanismGraph({
  projectSlug,
  modelId,
  runData,
  beliefsById,
  fragileAssumptionIds,
  selectedNodeId,
  onSelectNode,
  onPinToFocus,
  onAnnotateTarget,
  onNavigateRsUri,
  onEditQualitativeNode,
  onEditAssumption,
}: CausalMechanismGraphProps) {
  const { locale, tr } = useI18n();
  const graph: ModelGraph | undefined = runData.graph;
  const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null);
  const [collapsed, setCollapsed] = useState(false);
  const [showInputs, setShowInputs] = useState(false);
  const [fitToFrame, setFitToFrame] = useState(true);
  const [fitOverflow, setFitOverflow] = useState(false);
  const markerUid = useId().replace(/[^A-Za-z0-9_-]/g, '');
  const arrowId = `studio-edge-arrow-${markerUid}`;
  const arrowActiveId = `studio-edge-arrow-active-${markerUid}`;

  const canvasRef = useRef<HTMLDivElement | null>(null);
  const innerRef = useRef<HTMLDivElement | null>(null);
  const nodeRefs = useRef<Map<string, HTMLButtonElement>>(new Map());
  const [svgBox, setSvgBox] = useState<{ width: number; height: number }>({ width: 0, height: 0 });
  const [fitScale, setFitScale] = useState(1);
  const [edgePaths, setEdgePaths] = useState<EdgePath[]>([]);

  const inputCount = useMemo(
    () => (graph?.nodes ?? []).filter((n) => !n.hidden && n.category === 'input').length,
    [graph],
  );

  const visibleNodes = useMemo(
    () =>
      (graph?.nodes ?? []).filter(
        (n) => !n.hidden && (showInputs || n.category !== 'input'),
      ),
    [graph, showInputs],
  );
  const visibleNodeMap = useMemo(
    () => new Map(visibleNodes.map((n) => [n.id, n])),
    [visibleNodes],
  );
  const visibleEdges = useMemo(
    () =>
      (graph?.edges ?? []).filter(
        (e) => visibleNodeMap.has(e.source) && visibleNodeMap.has(e.target),
      ),
    [graph, visibleNodeMap],
  );

  const columns = useMemo(() => {
    const rawLayers = graph?.layers ?? [];
    const built: ModelGraphNode[][] = [];
    for (const ids of rawLayers) {
      const items = ids
        .map((id) => visibleNodeMap.get(id))
        .filter((n): n is ModelGraphNode => Boolean(n));
      if (items.length > 0) built.push(items);
    }
    return built;
  }, [graph, visibleNodeMap]);

  const labelMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const n of graph?.nodes ?? []) {
      const clean = n.label.split(/[（(]/)[0]?.trim() || n.label;
      map.set(n.id, clean.length > 16 ? `${clean.slice(0, 15)}…` : clean);
    }
    return map;
  }, [graph]);

  const alertsByTarget = useMemo(() => {
    const map = new Map<string, BeliefAlert[]>();
    for (const alert of runData.belief_alerts ?? []) {
      const list = map.get(alert.target_id) ?? [];
      list.push(alert);
      map.set(alert.target_id, list);
    }
    return map;
  }, [runData.belief_alerts]);

  const periods = runData.calendar?.period_ids ?? [];
  const actualThrough = runData.calendar?.actual_through;
  const focusPeriod = useMemo(() => {
    if (!periods.length) return null;
    if (!actualThrough) return periods[periods.length - 1];
    const idx = periods.indexOf(actualThrough);
    return idx >= 0 && idx + 1 < periods.length ? periods[idx + 1] : periods[periods.length - 1];
  }, [periods, actualThrough]);

  const activeFocusId = hoveredNodeId || selectedNodeId;

  // Highlight full upstream ancestors + downstream descendants of activeFocusId
  const highlightedSet = useMemo(() => {
    if (!activeFocusId) return null;
    const set = new Set<string>([activeFocusId]);
    const upstream = new Map<string, string[]>();
    const downstream = new Map<string, string[]>();
    for (const e of visibleEdges) {
      const u = upstream.get(e.target) ?? [];
      u.push(e.source);
      upstream.set(e.target, u);
      const d = downstream.get(e.source) ?? [];
      d.push(e.target);
      downstream.set(e.source, d);
    }
    const walk = (adj: Map<string, string[]>) => {
      const queue = [activeFocusId];
      const seen = new Set<string>([activeFocusId]);
      while (queue.length) {
        const cur = queue.shift()!;
        for (const nxt of adj.get(cur) ?? []) {
          if (!seen.has(nxt)) {
            seen.add(nxt);
            set.add(nxt);
            queue.push(nxt);
          }
        }
      }
    };
    walk(upstream);
    walk(downstream);
    return set;
  }, [activeFocusId, visibleEdges]);

  const recomputePaths = useCallback(() => {
    const viewport = canvasRef.current;
    const inner = innerRef.current;
    if (!viewport || !inner || collapsed) return;
    const naturalW = inner.scrollWidth;
    const naturalH = inner.scrollHeight;
    const availW = Math.max(0, viewport.clientWidth - 24);
    const ratio = fitToFrame && availW > 0 && naturalW > availW ? availW / naturalW : 1;
    // Never shrink node labels below a legible floor: fall back to readable 1:1 scroll instead.
    const overflow = ratio < MIN_FIT_SCALE;
    setSvgBox({ width: naturalW, height: naturalH });
    setFitScale(overflow ? 1 : ratio);
    setFitOverflow(overflow);

    const rects = new Map<string, { left: number; right: number; cy: number; cx: number; top: number; bottom: number }>();
    for (const [id, el] of nodeRefs.current.entries()) {
      const { left, top } = offsetRelativeTo(el, inner);
      const w = el.offsetWidth;
      const h = el.offsetHeight;
      rects.set(id, {
        left,
        right: left + w,
        top,
        bottom: top + h,
        cx: left + w / 2,
        cy: top + h / 2,
      });
    }

    const paths: EdgePath[] = [];
    for (const edge of visibleEdges) {
      const from = rects.get(edge.source);
      const to = rects.get(edge.target);
      if (!from || !to) continue;
      let d: string;
      if (to.left >= from.right - 4) {
        const x1 = from.right;
        const y1 = from.cy;
        const x2 = to.left;
        const y2 = to.cy;
        const dx = Math.max(26, (x2 - x1) * 0.45);
        d = `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`;
      } else if (Math.abs(from.cx - to.cx) < 24) {
        const x = Math.max(from.right, to.right);
        const bulge = 26;
        d = `M ${from.right} ${from.cy} C ${x + bulge} ${from.cy}, ${x + bulge} ${to.cy}, ${to.right} ${to.cy}`;
      } else {
        const x1 = from.left;
        const y1 = from.cy;
        const x2 = to.right;
        const y2 = to.cy;
        const arch = Math.min(from.top, to.top) - 24;
        d = `M ${x1} ${y1} C ${x1 - 24} ${arch}, ${x2 + 24} ${arch}, ${x2} ${y2}`;
      }
      paths.push({ key: `${edge.source}->${edge.target}:${edge.kind}`, edge, d });
    }
    setEdgePaths(paths);
  }, [visibleEdges, collapsed, fitToFrame]);

  useLayoutEffect(() => {
    recomputePaths();
  }, [recomputePaths, columns, runData.run_id]);

  useEffect(() => {
    const container = canvasRef.current;
    if (!container || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => recomputePaths());
    ro.observe(container);
    return () => ro.disconnect();
  }, [recomputePaths]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || !selectedNodeId || e.defaultPrevented) return;
      // Leave Escape to open modal dialogs and in-progress text edits.
      if (document.querySelector('dialog[open]')) return;
      const target = e.target as HTMLElement | null;
      if (target?.closest('input, textarea, select, [contenteditable="true"]')) return;
      onSelectNode(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [selectedNodeId, onSelectNode]);

  if (!visibleNodes.length) return null;

  const selectedNode = selectedNodeId ? visibleNodeMap.get(selectedNodeId) ?? null : null;
  const selectedFormula = selectedNode ? runData.formulas[selectedNode.id] : undefined;
  const selectedAssumption =
    selectedNode?.category === 'assumption' ? runData.assumption_specs[selectedNode.id] : undefined;
  const selectedAlerts = selectedNode ? alertsByTarget.get(selectedNode.id) ?? [] : [];
  const selectedUri = selectedNode
    ? buildRsUri(projectSlug, 'model', modelId, {
        fragment:
          selectedNode.category === 'assumption'
            ? `assumption=${selectedNode.id}`
            : `node=${selectedNode.id}`,
      })
    : null;
  const qualCount = visibleNodes.filter((n) => n.category === 'qualitative').length;
  const highAlertCount = (runData.belief_alerts ?? []).filter((a) => a.severity === 'high').length;

  return (
    <section className="studio-card overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-hairline)] px-5 py-3.5">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <RiMindMap className="size-4 shrink-0 text-accent-600 dark:text-accent-400" />
            <h3 className="text-headline-semibold text-text-primary">
              {tr('经营因果机制图', 'Operating Causal Mechanism Graph')}
            </h3>
          </div>
          <p className="mt-0.5 text-caption-2-regular text-text-tertiary">
            {tr(
              '点击任意节点高亮上下游因果链，可直接发起机制质疑或重构',
              'Click any node to trace upstream/downstream links or challenge the mechanism',
            )}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div
            role="group"
            aria-label={tr('图谱缩放模式', 'Graph zoom mode')}
            className="inline-flex items-center rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-well)] p-0.5 font-mono text-[10.5px]"
          >
            <button
              type="button"
              aria-pressed={fitToFrame}
              onClick={() => setFitToFrame(true)}
              className={cx(
                'cursor-pointer rounded-md px-2 py-0.5 font-semibold transition-colors',
                fitToFrame
                  ? 'bg-[var(--bg-surface)] text-text-primary shadow-2xs'
                  : 'text-text-tertiary hover:text-text-primary',
              )}
            >
              {tr('全览', 'Fit')}
            </button>
            <button
              type="button"
              aria-pressed={!fitToFrame}
              onClick={() => setFitToFrame(false)}
              className={cx(
                'cursor-pointer rounded-md px-2 py-0.5 font-semibold transition-colors',
                !fitToFrame
                  ? 'bg-[var(--bg-surface)] text-text-primary shadow-2xs'
                  : 'text-text-tertiary hover:text-text-primary',
              )}
            >
              1:1
            </button>
          </div>
          {inputCount > 0 && (
            <Button
              variant={showInputs ? 'tertiary' : 'ghost'}
              size="xs"
              onPress={() => setShowInputs((v) => !v)}
            >
              {showInputs
                ? tr(`隐藏底表 (${inputCount})`, `Hide Inputs (${inputCount})`)
                : tr(`底表输入 (${inputCount})`, `Inputs (${inputCount})`)}
            </Button>
          )}
          {qualCount > 0 && (
            <span className="rounded-md bg-violet-100/80 px-2 py-0.5 text-caption-2-medium text-violet-700 dark:bg-violet-950/70 dark:text-violet-300">
              {tr(`${qualCount} 定性`, `${qualCount} qual`)}
            </span>
          )}
          {highAlertCount > 0 && (
            <span className="rounded-md bg-amber-100 px-2 py-0.5 text-caption-2-semibold text-amber-800 dark:bg-amber-950/70 dark:text-amber-300">
              {tr(`${highAlertCount} 预警`, `${highAlertCount} alerts`)}
            </span>
          )}
          <Button variant="ghost" size="xs" onPress={() => setCollapsed((v) => !v)}>
            {collapsed ? tr('展开图谱', 'Expand') : tr('收起', 'Collapse')}
          </Button>
        </div>
      </div>

      {!collapsed && (
        <div className="p-4">
          <div
            ref={canvasRef}
            className={cx(
              'studio-dot-grid relative rounded-xl border border-[var(--border-hairline)] p-3',
              fitToFrame && !fitOverflow ? 'overflow-hidden' : 'studio-scroll studio-scroll-fade-x overflow-x-auto pb-3.5',
            )}
            onMouseLeave={() => setHoveredNodeId(null)}
          >
            <div
              style={{
                height:
                  fitToFrame && svgBox.height > 0 && fitScale < 1
                    ? Math.ceil(svgBox.height * fitScale)
                    : undefined,
              }}
            >
              <div
                ref={innerRef}
                className="relative w-max"
                style={{
                  transform: fitToFrame && fitScale < 1 ? `scale(${fitScale})` : undefined,
                  transformOrigin: 'top left',
                }}
              >
                {/* Dynamic SVG Causal Connectors */}
                <svg
                  aria-hidden="true"
                  width={svgBox.width}
                  height={svgBox.height}
                  className="pointer-events-none absolute top-0 left-0 z-0 overflow-visible"
                >
                  <defs>
                    <marker
                      id={arrowId}
                      viewBox="0 0 8 8"
                      refX="7"
                      refY="4"
                      markerWidth="5"
                      markerHeight="5"
                      orient="auto-start-reverse"
                    >
                      <path d="M 0 1.2 L 7 4 L 0 6.8 z" className="fill-neutral-400 dark:fill-neutral-600" />
                    </marker>
                    <marker
                      id={arrowActiveId}
                      viewBox="0 0 8 8"
                      refX="7"
                      refY="4"
                      markerWidth="5.5"
                      markerHeight="5.5"
                      orient="auto-start-reverse"
                    >
                      <path d="M 0 1 L 7 4 L 0 7 z" className="fill-accent-600 dark:fill-accent-400" />
                    </marker>
                  </defs>
                  {edgePaths.map(({ key, edge, d }) => {
                    const isRelated =
                      !highlightedSet ||
                      (highlightedSet.has(edge.source) && highlightedSet.has(edge.target));
                    const isDirectFocus =
                      Boolean(activeFocusId) && (edge.source === activeFocusId || edge.target === activeFocusId);
                    const showSignalPulse = Boolean(highlightedSet && isRelated && edge.kind !== 'qualitative');
                    let strokeClass = 'stroke-neutral-300 dark:stroke-neutral-700';
                    if (edge.numeric_cycle) {
                      strokeClass = 'stroke-rose-500';
                    } else if (edge.cross_period_reversal) {
                      strokeClass = 'stroke-amber-500';
                    } else if (edge.kind === 'qualitative') {
                      strokeClass = isRelated
                        ? 'stroke-violet-400 dark:stroke-violet-500'
                        : 'stroke-violet-200 dark:stroke-violet-900';
                    } else if (isDirectFocus) {
                      strokeClass = 'stroke-accent-600 dark:stroke-accent-400';
                    } else if (highlightedSet && isRelated) {
                      strokeClass = 'stroke-accent-500/75 dark:stroke-accent-400/75';
                    }

                    return (
                      <g key={key}>
                        <path
                          d={d}
                          fill="none"
                          strokeWidth={isDirectFocus ? 2.1 : 1.45}
                          markerEnd={
                            isDirectFocus || (highlightedSet && isRelated)
                              ? `url(#${arrowActiveId})`
                              : `url(#${arrowId})`
                          }
                          strokeDasharray={
                            edge.kind === 'qualitative'
                              ? '5 4'
                              : edge.kind === 'lagged'
                                ? '2 3'
                                : undefined
                          }
                          className={cx(
                            'transition-opacity duration-150',
                            strokeClass,
                            highlightedSet ? (isRelated ? 'opacity-95' : 'opacity-18') : 'opacity-80',
                          )}
                        />
                        {showSignalPulse && (
                          <path
                            d={d}
                            fill="none"
                            strokeWidth={isDirectFocus ? 2.4 : 1.8}
                            className="studio-edge-pulse stroke-accent-500 opacity-85 dark:stroke-accent-300"
                          />
                        )}
                      </g>
                    );
                  })}
                </svg>

                {/* Layered Columns */}
                <div className="relative z-10 flex min-w-max items-start gap-5 px-1 py-1">
                  {columns.map((col, colIdx) => (
                    <div key={colIdx} className="flex w-[168px] shrink-0 flex-col gap-2">
                      <div className="px-1 font-mono text-[10px] font-semibold tracking-wider uppercase text-text-tertiary">
                        {layerHeading(col, colIdx, columns.length, locale)}
                      </div>
                      {col.map((node) => {
                        const meta = CATEGORY_META[node.category];
                        const catLabel = tr(meta.labelZh, meta.labelEn);
                        const alerts = alertsByTarget.get(node.id) ?? [];
                        const hasHighAlert = alerts.some((a) => a.severity === 'high');
                        const isFragile = fragileAssumptionIds.has(node.id);
                        const isSelected = selectedNodeId === node.id;
                        const dimmed = highlightedSet !== null && !highlightedSet.has(node.id);
                        const valText = formatNodeMetric(node, runData, focusPeriod);

                        return (
                          <button
                            key={node.id}
                            ref={(el) => {
                              if (el) nodeRefs.current.set(node.id, el);
                              else nodeRefs.current.delete(node.id);
                            }}
                            type="button"
                            aria-pressed={isSelected}
                            aria-label={`${catLabel}: ${node.label}`}
                            onClick={() => onSelectNode(isSelected ? null : node.id)}
                            onMouseEnter={() => setHoveredNodeId(node.id)}
                            onFocus={() => setHoveredNodeId(node.id)}
                            onBlur={() => setHoveredNodeId((cur) => (cur === node.id ? null : cur))}
                            className={cx(
                              'group relative flex w-full cursor-pointer flex-col overflow-hidden rounded-xl border bg-[var(--bg-surface)] py-2 ps-3.5 pe-2.5 text-left shadow-2xs transition-all duration-150 focus-visible:ring-2 focus-visible:ring-border-focus-ring focus-visible:outline-none',
                              meta.border,
                              isSelected
                                ? 'ring-2 ring-accent-500 shadow-sm'
                                : 'hover:border-accent-400/70 hover:shadow-sm',
                              dimmed && 'opacity-45',
                            )}
                          >
                            <span
                              aria-hidden="true"
                              className={cx('absolute inset-y-2 start-0 w-[3px] rounded-e-full', meta.stripe)}
                            />
                            <div className="flex items-center justify-between gap-1.5">
                              <div className="flex min-w-0 items-center gap-1.5">
                                <span className="truncate font-mono text-[10px] font-semibold tracking-wider uppercase text-text-tertiary">
                                  {catLabel}
                                </span>
                              </div>
                              <div className="flex shrink-0 items-center gap-1">
                                {hasHighAlert && (
                                  <span
                                    title={tr('关联认知判断存在争议或已修订', 'Linked belief contested or superseded')}
                                    className="inline-flex size-4 items-center justify-center rounded-full bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-300"
                                  >
                                    <RiAlertLine className="size-2.5" />
                                  </span>
                                )}
                                {isFragile && (
                                  <span
                                    title={tr('高影响且证据待补强', 'High impact with weak/contested evidence')}
                                    className="rounded-full bg-rose-50 px-1.5 py-0.5 text-[10px] font-medium leading-none text-rose-700 ring-1 ring-rose-200/80 dark:bg-rose-950/70 dark:text-rose-200 dark:ring-rose-800/70"
                                  >
                                    {tr('脆弱', 'Fragile')}
                                  </span>
                                )}
                                {node.self_lagged && (
                                  <span
                                    title={tr('跨期滚动计算', 'Cross-period lagged roll-forward')}
                                    className="rounded-full bg-[var(--bg-well)] px-1.5 py-0.5 text-[10px] leading-none text-text-tertiary"
                                  >
                                    {tr('跨期', 'Lag')}
                                  </span>
                                )}
                              </div>
                            </div>

                            <div className="mt-1 line-clamp-2 text-[12px] font-semibold leading-snug text-text-primary">
                              {node.label}
                            </div>

                            {valText ? (
                              <div className="tabular-nums mt-1.5 inline-flex items-baseline gap-1 font-mono text-[11.5px] font-semibold text-accent-700 dark:text-accent-300">
                                <span>{valText}</span>
                                {node.category !== 'assumption' && focusPeriod && runData.outputs[node.id]?.kind === 'series' && (
                                  <span className="font-sans text-[10px] font-normal text-text-tertiary">
                                    ({focusPeriod})
                                  </span>
                                )}
                              </div>
                            ) : node.category === 'qualitative' && node.open_question ? (
                              <div className="mt-1 line-clamp-1 text-[10.5px] text-violet-600 dark:text-violet-400">
                                {tr('待解：', 'Open: ')}
                                {node.open_question}
                              </div>
                            ) : null}
                          </button>
                        );
                      })}
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>

          {/* Subtle Legend */}
          <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 px-1 text-[11px] text-text-tertiary">
            <div className="flex flex-wrap items-center gap-3.5">
              <span className="inline-flex items-center gap-1.5">
                <span className="inline-block size-2 rounded-[3px] bg-[var(--assumption)]" />
                {tr('关键假设', 'Assumption')}
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="inline-block h-0.5 w-4 bg-neutral-400" />
                {tr('当期因果公式', 'Numeric Formula')}
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="inline-block h-0.5 w-4 border-t border-dashed border-violet-500" />
                {tr('定性传导关系', 'Qualitative Link')}
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="inline-block h-0.5 w-4 border-t border-dotted border-neutral-500" />
                {tr('跨期递推', 'Lagged Roll-Forward')}
              </span>
            </div>
            {fitToFrame && fitOverflow && (
              <span className="text-caption-2-regular text-text-tertiary">
                {tr('图谱较宽，已按 1:1 显示，可横向滚动', 'Wide graph shown at 1:1 · scroll horizontally')}
              </span>
            )}
            {selectedNodeId && (
              <button
                type="button"
                onClick={() => onSelectNode(null)}
                className="cursor-pointer rounded-md text-caption-2-medium text-text-secondary hover:text-text-primary"
              >
                {tr('清除选中 (Esc)', 'Clear selection (Esc)')}
              </button>
            )}
          </div>

          {/* Selected Node Mechanism & Action Inspector */}
          {selectedNode && (
            <div className="mt-3 rounded-2xl border border-[var(--border-card)] bg-[var(--bg-well)] p-3.5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={cx(
                        'rounded-full px-2 py-0.5 text-[11px] font-medium',
                        CATEGORY_META[selectedNode.category].pill,
                      )}
                    >
                      {tr(CATEGORY_META[selectedNode.category].labelZh, CATEGORY_META[selectedNode.category].labelEn)}
                    </span>
                    <span className="text-body-2-semibold text-text-primary">
                      {selectedNode.label}
                    </span>
                    {formatNodeMetric(selectedNode, runData, focusPeriod) && (
                      <span className="tabular-nums rounded-full bg-[var(--bg-surface)] px-2 py-0.5 text-caption-1-semibold text-accent-700 dark:text-accent-300">
                        {formatNodeMetric(selectedNode, runData, focusPeriod)}
                      </span>
                    )}
                  </div>

                  {(selectedNode.mechanism || selectedAssumption?.rationale) && (
                    <p className="mt-2 text-caption-1-regular leading-relaxed text-text-secondary">
                      <span className="font-semibold text-text-primary">
                        {tr('经营机制：', 'Mechanism: ')}
                      </span>
                      {selectedNode.mechanism || selectedAssumption?.rationale}
                    </p>
                  )}

                  {selectedNode.open_question && (
                    <p className="mt-1.5 text-caption-1-regular leading-relaxed text-violet-700 dark:text-violet-300">
                      <RiSparkling2Line className="me-1 inline size-3.5 align-text-bottom" />
                      <span className="font-semibold">{tr('待量化问题：', 'Open Question: ')}</span>
                      {selectedNode.open_question}
                    </p>
                  )}

                  {selectedAssumption?.falsifier && (
                    <p className="mt-1.5 text-caption-1-regular leading-relaxed text-text-secondary">
                      <span className="font-semibold text-amber-700 dark:text-amber-300">
                        {tr('证伪条件：', 'Falsifier: ')}
                      </span>
                      {selectedAssumption.falsifier}
                    </p>
                  )}

                  {selectedFormula && selectedNode.category !== 'qualitative' && (
                    <div className="mt-2 space-y-1 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-2">
                      {readableFormulaLines(selectedFormula, labelMap, locale).map((line, i) => (
                        <div key={i} className="flex items-start gap-2 text-[11.5px]">
                          <span className="shrink-0 rounded bg-[var(--bg-well)] px-1.5 py-0.5 text-[10.5px] font-medium text-text-tertiary">
                            {line.tag}
                          </span>
                          <span className="break-all text-text-secondary">{line.text}</span>
                        </div>
                      ))}
                    </div>
                  )}

                  {selectedNode.belief_refs.length > 0 && (
                    <div className="mt-2 flex flex-wrap items-center gap-1.5">
                      <RiLinksLine className="size-3.5 text-text-tertiary" />
                      {selectedNode.belief_refs.map((bid) => {
                        const belief = beliefsById.get(bid);
                        const alert = selectedAlerts.find((a) => a.belief_id === bid);
                        const targetUri = buildRsUri(projectSlug, 'belief', bid);
                        return (
                          <button
                            key={bid}
                            type="button"
                            onClick={() => onNavigateRsUri?.(targetUri)}
                            className={cx(
                              'inline-flex cursor-pointer items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-medium transition-colors',
                              alert?.severity === 'high'
                                ? 'bg-amber-100 text-amber-800 hover:bg-amber-200/80 dark:bg-amber-950 dark:text-amber-300'
                                : 'bg-[var(--bg-surface)] text-text-secondary hover:text-accent-700 dark:hover:text-accent-300',
                            )}
                          >
                            {alert?.severity === 'high' && <RiAlertLine className="size-3" />}
                            <span>{belief?.title || tr('关联判断', 'Linked Belief')}</span>
                            {alert?.code === 'belief_superseded' && alert.latest_belief_id && (
                              <span className="text-[10px] opacity-80">
                                · {tr('已有新版', 'Superseded')}
                              </span>
                            )}
                            {alert?.code === 'belief_contested' && (
                              <span className="text-[10px] opacity-80">
                                · {tr('存疑', 'Contested')}
                              </span>
                            )}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>

                <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                  {selectedNode.category === 'qualitative' && onEditQualitativeNode && (
                    <Button
                      variant="secondary"
                      size="xs"
                      icon={<RiEditLine className="size-3.5" />}
                      onPress={() => onEditQualitativeNode(selectedNode.id)}
                    >
                      {tr('编辑骨架', 'Edit Node')}
                    </Button>
                  )}
                  {selectedNode.category === 'assumption' && onEditAssumption && (
                    <Button
                      variant="secondary"
                      size="xs"
                      icon={<RiEditLine className="size-3.5" />}
                      onPress={() => onEditAssumption(selectedNode.id)}
                    >
                      {tr('编辑逻辑', 'Edit Logic')}
                    </Button>
                  )}
                  {selectedUri && onPinToFocus && (
                    <Button
                      variant="secondary"
                      size="xs"
                      icon={<RiCrosshair2Line className="size-3.5" />}
                      onPress={() =>
                        onPinToFocus(
                          selectedUri,
                          selectedNode.label,
                          selectedNode.mechanism || selectedNode.open_question || undefined,
                        )
                      }
                    >
                      {tr('加入焦点', 'Pin')}
                    </Button>
                  )}
                  {selectedUri && onAnnotateTarget && (
                    <Button
                      variant="primary"
                      size="xs"
                      icon={<RiGitBranchLine className="size-3.5" />}
                      onPress={() => {
                        onPinToFocus?.(
                          selectedUri,
                          selectedNode.label,
                          selectedNode.mechanism || selectedNode.open_question || undefined,
                        );
                        onAnnotateTarget(
                          selectedUri,
                          selectedNode.label,
                          selectedNode.mechanism || selectedNode.formula_summary || undefined,
                        );
                      }}
                    >
                      {tr('质疑 / 重构此机制', 'Challenge / Refactor')}
                    </Button>
                  )}
                  <button
                    type="button"
                    aria-label={tr('关闭节点详情', 'Close node inspector')}
                    onClick={() => onSelectNode(null)}
                    className="inline-flex size-7 cursor-pointer items-center justify-center rounded-lg text-text-tertiary hover:bg-[var(--bg-hover)] hover:text-text-primary"
                  >
                    <RiCloseLine className="size-4" />
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
