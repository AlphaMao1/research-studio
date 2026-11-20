import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Button as AriaButton } from 'react-aria-components';
import {
  RiAddLine,
  RiAlertLine,
  RiChatQuoteLine,
  RiCodeSSlashLine,
  RiCrosshair2Line,
  RiEditLine,
  RiEqualizer2Line,
  RiFileTextLine,
  RiGitBranchLine,
  RiInformationLine,
  RiLinksLine,
  RiPushpinLine,
  RiRestartLine,
  RiSparkling2Line,
} from '@remixicon/react';
import { Slider } from '@/components/base/slider/slider';
import { Tooltip, TooltipTrigger } from '@/components/base/tooltip/tooltip';
import { cx } from '@/utils/cx';
import { ApiConflictError, studioApi } from '../api/client';
import type {
  AssumptionSpec,
  BeliefAlert,
  BeliefItem,
  ElasticityItem,
  ModelCompareResult,
  ModelDiffResult,
  ModelFormulaNode,
  ModelOutput,
  ModelRunResult,
  ProjectShow,
  ThreadSummary,
} from '../api/types';
import { formatValue, scaleSuffix, stanceBadgeMeta } from '../lib/format';
import { buildRsUri, friendlyErrorMessage } from '../lib/rsLinks';
import {
  ChartCard,
  SensitivityMatrixView,
  SeriesBarLineChart,
  SparklineCard,
  WaterfallBridgeChart,
  type SeriesItem,
} from '../components/charts';
import { CausalMechanismGraph } from '../components/model/CausalMechanismGraph';
import { ElasticityTornadoCard } from '../components/model/ElasticityTornadoCard';
import { ModelDiffPanel } from '../components/model/ModelDiffPanel';
import {
  AssumptionEditorDialog,
  QualitativeNodeDialog,
} from '../components/model/ModelNodeEditors';
import {
  Button,
  NumberInputField,
  SegmentedControl,
  StudioDialog,
  useStudioToast,
} from '../components/ui';

interface AssumptionLabSurfaceProps {
  projectSlug: string;
  projectData: ProjectShow;
  beliefs?: BeliefItem[];
  threads?: ThreadSummary[];
  syncTick: number;
  externalModelId?: string | null;
  highlightedAssumptionId?: string | null;
  highlightedNodeId?: string | null;
  onPinToFocus?: (uri: string, label: string, quote?: string) => void;
  onAnnotateTarget?: (uri: string, label: string, quote?: string) => void;
  onNavigateRsUri?: (uri: string) => void;
  onOpenSourceRef?: (ref: string) => void;
  onOpenThread?: (roundId: string, itemId?: string) => void;
  onProjectMutated: () => void;
}

interface PendingModelRevision {
  roundId: string;
  roundTitle: string;
  itemId: string;
  itemTitle: string;
  changeSummary: string;
}

function shortScenarioLabel(sid: string, rawTitle?: string): string {
  if (rawTitle) {
    const head = rawTitle.split(/[：:]/)[0]?.trim();
    if (head && head.length <= 12) return head;
    return rawTitle.length > 12 ? `${rawTitle.slice(0, 11)}…` : rawTitle;
  }
  if (sid === 'base') return '基准情景';
  return sid;
}

function summarizeFormulaSpec(spec: ModelFormulaNode | undefined): string {
  if (!spec) return '—';
  const parts: string[] = [];
  if (spec.actuals) parts.push(`实绩: ${spec.actuals}`);
  if (spec.forecast) parts.push(`预测: ${spec.forecast}`);
  if (spec.period_expressions && typeof spec.period_expressions === 'object') {
    for (const [p, expr] of Object.entries(spec.period_expressions)) {
      if (expr) parts.push(`${p}: ${expr}`);
    }
  }
  if (spec.expression) parts.push(spec.expression);
  return parts.join(' | ') || '—';
}

export function AssumptionLabSurface({
  projectSlug,
  projectData,
  beliefs = [],
  threads = [],
  syncTick,
  externalModelId,
  highlightedAssumptionId,
  highlightedNodeId,
  onPinToFocus,
  onAnnotateTarget,
  onNavigateRsUri,
  onOpenSourceRef,
  onOpenThread,
  onProjectMutated,
}: AssumptionLabSurfaceProps) {
  const { notify } = useStudioToast();
  const modelAssets = projectData.assets.models ?? [];
  const models = useMemo(() => modelAssets.filter((a) => a.kind === 'model'), [modelAssets]);

  const [modelId, setModelId] = useState('');
  const [scenarioId, setScenarioId] = useState('base');
  const [overrides, setOverrides] = useState<Record<string, number>>({});
  const [expandedNotes, setExpandedNotes] = useState<Record<string, boolean>>({});
  const [runData, setRunData] = useState<ModelRunResult | null>(null);
  const [compareMode, setCompareMode] = useState(false);
  const [compareData, setCompareData] = useState<ModelCompareResult | null>(null);
  const [showFormulas, setShowFormulas] = useState(false);
  const [pinOpen, setPinOpen] = useState(false);
  const [snapshotId, setSnapshotId] = useState('');
  const [savingScenario, setSavingScenario] = useState(false);

  // Stage B state: Causal Graph selection, Elasticity targeting, Editors & Pending Revision Sandbox Diff
  const [selectedGraphNodeId, setSelectedGraphNodeId] = useState<string | null>(null);
  const [elasticityTargetId, setElasticityTargetId] = useState('');
  const [elasticityPeriodId, setElasticityPeriodId] = useState('');
  const [elasticityLoading, setElasticityLoading] = useState(false);

  const [editingAssumption, setEditingAssumption] = useState<AssumptionSpec | null>(null);
  const [qualDialogOpen, setQualDialogOpen] = useState(false);
  const [editingQualNode, setEditingQualNode] = useState<ModelFormulaNode | null>(null);
  const [savingModelMeta, setSavingModelMeta] = useState(false);

  const [pendingRevisions, setPendingRevisions] = useState<PendingModelRevision[]>([]);
  const [activeDiffTarget, setActiveDiffTarget] = useState<PendingModelRevision | null>(null);
  const [diffLoading, setDiffLoading] = useState(false);
  const [diffResult, setDiffResult] = useState<ModelDiffResult | null>(null);
  const [diffError, setDiffError] = useState<string | null>(null);

  const reqSeqRef = useRef(0);
  const elastSeqRef = useRef(0);

  useEffect(() => {
    const ids = models.map((m) => m.aid.split('/')[1]);
    if (externalModelId && ids.includes(externalModelId)) {
      setModelId(externalModelId);
      return;
    }
    if (!modelId || !ids.includes(modelId)) {
      setModelId(ids[0] || '');
      setScenarioId('base');
      setOverrides({});
      setSelectedGraphNodeId(null);
      setElasticityTargetId('');
      setElasticityPeriodId('');
    }
  }, [models, modelId, externalModelId]);

  useEffect(() => {
    if (highlightedNodeId) {
      setSelectedGraphNodeId(highlightedNodeId);
    }
  }, [highlightedNodeId]);

  const beliefsById = useMemo(() => new Map(beliefs.map((b) => [b.belief_id, b])), [beliefs]);

  const scenariosForModel = useMemo(() => {
    const found = modelAssets
      .filter((a) => a.kind === 'scenario' && a.aid.startsWith(`models/${modelId}/scenarios/`))
      .map((a) => a.aid.split('/').pop()!.replace(/\.json$/, ''));
    return Array.from(new Set(['base', ...found]));
  }, [modelAssets, modelId]);

  const scenarioTitles = useMemo(() => {
    const map: Record<string, string> = { base: '基准情景' };
    for (const a of modelAssets) {
      if (a.kind === 'scenario' && a.aid.startsWith(`models/${modelId}/scenarios/`)) {
        const sid = a.aid.split('/').pop()!.replace(/\.json$/, '');
        map[sid] = shortScenarioLabel(sid, a.title ?? undefined);
      }
    }
    return map;
  }, [modelAssets, modelId]);

  const snapshotsForModel = useMemo(
    () =>
      modelAssets
        .filter((a) => a.kind === 'snapshot' && a.aid.startsWith(`models/${modelId}/snapshots/`))
        .map((a) => a.aid.split('/').pop()!.replace(/\.json$/, '')),
    [modelAssets, modelId],
  );

  // Detect open/ready threads with pending `propose_model_revision` items for active modelId
  useEffect(() => {
    if (!modelId) {
      setPendingRevisions([]);
      return;
    }
    const candidates = threads.filter(
      (t) => (t.status === 'ready_for_review' || t.status === 'open') && t.counts.pending > 0,
    );
    if (!candidates.length) {
      setPendingRevisions([]);
      return;
    }
    let cancelled = false;
    Promise.all(
      candidates.slice(0, 6).map((t) => studioApi.getThread(projectSlug, t.round_id).catch(() => null)),
    ).then((details) => {
      if (cancelled) return;
      const found: PendingModelRevision[] = [];
      for (const detail of details) {
        if (!detail?.proposal?.items) continue;
        for (const item of detail.proposal.items) {
          if (
            item.status === 'pending' &&
            item.op === 'propose_model_revision' &&
            item.payload?.model_id === modelId
          ) {
            found.push({
              roundId: detail.round_id,
              roundTitle: detail.title || detail.round_id,
              itemId: item.item_id,
              itemTitle: item.title || '模型结构重构建议',
              changeSummary:
                typeof item.payload?.change_summary === 'string'
                  ? item.payload.change_summary
                  : item.summary || '',
            });
          }
        }
      }
      setPendingRevisions(found);
    });
    return () => {
      cancelled = true;
    };
  }, [projectSlug, modelId, threads, syncTick]);

  // Core interactive model run (fast 35ms debounce for sliders) + deferred elasticity scan (220ms)
  useEffect(() => {
    if (!modelId) return;
    const seq = ++reqSeqRef.current;

    const timer = window.setTimeout(async () => {
      try {
        const initial = await studioApi.runModel(projectSlug, modelId, {
          scenario_id: scenarioId,
          overrides,
        });
        if (seq !== reqSeqRef.current) return;

        const wfNodes = initial.views
          .filter((v) => (v.chart_type || v.type) === 'waterfall' && typeof v.node_id === 'string')
          .map((v) => String(v.node_id));

        const sensView = initial.views.find(
          (v) => (v.chart_type || v.type) === 'sensitivity_heatmap' && v.x && v.y && v.node_id,
        ) as
          | {
              x: { assumption_id: string; values: number[] };
              y: { assumption_id: string; values: number[] };
              node_id: string;
              period_id?: string;
            }
          | undefined;

        if (wfNodes.length > 0 || sensView) {
          const enriched = await studioApi.runModel(projectSlug, modelId, {
            scenario_id: scenarioId,
            overrides,
            waterfall: wfNodes,
            sensitivity: sensView ?? null,
          });
          if (seq === reqSeqRef.current) {
            setRunData((prev) => ({
              ...enriched,
              elasticity: prev?.model_id === enriched.model_id ? prev.elasticity : null,
            }));
          }
        } else {
          setRunData((prev) => ({
            ...initial,
            elasticity: prev?.model_id === initial.model_id ? prev.elasticity : null,
          }));
        }
      } catch {}
    }, 35);

    return () => window.clearTimeout(timer);
  }, [projectSlug, modelId, scenarioId, overrides, syncTick]);

  // Decoupled One-at-a-Time Range Impact (Elasticity) Scan — avoids slider lag
  useEffect(() => {
    if (!modelId) return;
    const seq = ++elastSeqRef.current;
    const timer = window.setTimeout(async () => {
      setElasticityLoading(true);
      try {
        const elasticityParam =
          elasticityTargetId
            ? {
                target_node_id: elasticityTargetId,
                ...(elasticityPeriodId ? { period_id: elasticityPeriodId } : {}),
              }
            : true;
        const res = await studioApi.runModel(projectSlug, modelId, {
          scenario_id: scenarioId,
          overrides,
          elasticity: elasticityParam,
        });
        if (seq !== elastSeqRef.current) return;
        setRunData((prev) =>
          prev && prev.model_id === modelId
            ? { ...prev, elasticity: res.elasticity ?? null, belief_alerts: res.belief_alerts ?? prev.belief_alerts }
            : res,
        );
      } catch {
        // Keep base run intact if elasticity fails
      } finally {
        if (seq === elastSeqRef.current) setElasticityLoading(false);
      }
    }, 220);

    return () => window.clearTimeout(timer);
  }, [projectSlug, modelId, scenarioId, overrides, elasticityTargetId, elasticityPeriodId, syncTick]);

  useEffect(() => {
    if (!compareMode || !modelId || scenariosForModel.length < 2) {
      setCompareData(null);
      return;
    }
    const cases: Array<string | { scenario_id: string; overrides?: Record<string, number>; label?: string }> =
      scenariosForModel.slice(0, 4).map((sid) => ({
        scenario_id: sid,
        label: scenarioTitles[sid] || shortScenarioLabel(sid),
      }));
    if (Object.keys(overrides).length > 0) {
      cases.push({
        scenario_id: scenarioId,
        overrides,
        label: `${scenarioTitles[scenarioId] || scenarioId}（当前调整）`,
      });
    }
    studioApi
      .compareModel(projectSlug, modelId, cases)
      .then((res) => setCompareData(res))
      .catch(() => {});
  }, [compareMode, projectSlug, modelId, scenariosForModel, scenarioId, overrides, scenarioTitles, syncTick]);

  const handlePersistOverridesToScenario = async () => {
    if (!modelId || !Object.keys(overrides).length) return;
    setSavingScenario(true);
    try {
      const aid = `models/${modelId}/scenarios/${scenarioId}.json`;
      let existing: Record<string, unknown> = { scenario_id: scenarioId };
      let etag: string | null = null;
      try {
        const cur = await studioApi.getAsset<Record<string, unknown>>(projectSlug, aid);
        existing = cur.content;
        etag = cur.etag;
      } catch {}
      const mergedOverrides = {
        ...((existing.overrides as Record<string, number> | undefined) ?? {}),
        ...overrides,
      };
      await studioApi.putAsset(projectSlug, aid, { ...existing, overrides: mergedOverrides }, etag);
      setOverrides({});
      notify(`已保存至「${scenarioTitles[scenarioId] || scenarioId}」`);
      onProjectMutated();
    } finally {
      setSavingScenario(false);
    }
  };

  const handlePinSnapshot = async () => {
    const clean = snapshotId.trim().replace(/[^a-zA-Z0-9_-]/g, '_');
    if (!clean || !modelId) return;
    await studioApi.pinSnapshot(projectSlug, modelId, {
      snapshot_id: clean,
      scenario_id: scenarioId,
      overrides,
    });
    setPinOpen(false);
    notify(`快照 ${clean} 已保存`);
    onProjectMutated();
  };

  // Mutate model.json cleanly with optimistic ETag lock
  const mutateModelDefinition = useCallback(
    async (
      updater: (doc: Record<string, unknown>) => Record<string, unknown>,
      successMsg: string,
    ) => {
      if (!modelId) return;
      setSavingModelMeta(true);
      try {
        const aid = `models/${modelId}/model.json`;
        const current = await studioApi.getAsset<Record<string, unknown>>(projectSlug, aid);
        const nextDoc = updater(current.content);
        await studioApi.putAsset(projectSlug, aid, nextDoc, current.etag);
        notify(successMsg);
        onProjectMutated();
      } catch (err) {
        if (err instanceof ApiConflictError) {
          notify('模型文件刚在外部发生变动，已自动刷新，请重新保存', 'error');
          onProjectMutated();
        } else {
          notify(friendlyErrorMessage(err), 'error');
        }
        throw err;
      } finally {
        setSavingModelMeta(false);
      }
    },
    [modelId, projectSlug, notify, onProjectMutated],
  );

  const handleSaveAssumptionMeta = async (patch: {
    rationale: string;
    falsifier: string;
    mechanism: string;
    stance_kind: string;
    belief_refs: string[];
    range_hint?: { min: number; max: number; step?: number };
  }) => {
    if (!editingAssumption) return;
    const targetId = editingAssumption.id;
    await mutateModelDefinition((doc) => {
      const list = Array.isArray(doc.assumptions)
        ? (doc.assumptions as Array<Record<string, unknown>>)
        : [];
      const nextList = list.map((item) => {
        if (item.id !== targetId) return item;
        const updated: Record<string, unknown> = {
          ...item,
          stance_kind: patch.stance_kind,
        };
        if (patch.rationale) updated.rationale = patch.rationale;
        else delete updated.rationale;
        if (patch.falsifier) updated.falsifier = patch.falsifier;
        else delete updated.falsifier;
        if (patch.mechanism) updated.mechanism = patch.mechanism;
        else delete updated.mechanism;
        if (patch.belief_refs.length) updated.belief_refs = patch.belief_refs;
        else delete updated.belief_refs;
        if (patch.range_hint) updated.range_hint = patch.range_hint;
        else delete updated.range_hint;
        return updated;
      });
      return { ...doc, assumptions: nextList };
    }, `已更新「${editingAssumption.label}」的逻辑与绑定判断`);
    setEditingAssumption(null);
  };

  const handleSaveQualitativeNode = async (payload: {
    id: string;
    label: string;
    mechanism: string;
    open_question: string;
    depends_on: string[];
    affects: string[];
    belief_refs: string[];
  }) => {
    await mutateModelDefinition((doc) => {
      const nodes = Array.isArray(doc.nodes)
        ? (doc.nodes as Array<Record<string, unknown>>)
        : [];
      const nextNode: Record<string, unknown> = {
        id: payload.id,
        label: payload.label,
        kind: 'qualitative',
        ...(payload.mechanism ? { mechanism: payload.mechanism } : {}),
        ...(payload.open_question ? { open_question: payload.open_question } : {}),
        ...(payload.depends_on.length ? { depends_on: payload.depends_on } : {}),
        ...(payload.affects.length ? { affects: payload.affects } : {}),
        ...(payload.belief_refs.length ? { belief_refs: payload.belief_refs } : {}),
      };
      const exists = nodes.some((n) => n.id === payload.id);
      const nextNodes = exists
        ? nodes.map((n) => (n.id === payload.id ? nextNode : n))
        : [...nodes, nextNode];
      return { ...doc, nodes: nextNodes };
    }, editingQualNode ? `已更新定性骨架「${payload.label}」` : `已将定性骨架「${payload.label}」加入因果图谱`);
    setQualDialogOpen(false);
    setEditingQualNode(null);
    setSelectedGraphNodeId(payload.id);
  };

  const handleDeleteQualitativeNode = async (nodeId: string) => {
    await mutateModelDefinition((doc) => {
      const nodes = Array.isArray(doc.nodes)
        ? (doc.nodes as Array<Record<string, unknown>>)
        : [];
      return { ...doc, nodes: nodes.filter((n) => n.id !== nodeId) };
    }, '已移除该定性骨架节点');
    setQualDialogOpen(false);
    setEditingQualNode(null);
    if (selectedGraphNodeId === nodeId) setSelectedGraphNodeId(null);
  };

  const handleOpenPendingDiff = async (rev: PendingModelRevision) => {
    setActiveDiffTarget(rev);
    setDiffResult(null);
    setDiffError(null);
    setDiffLoading(true);
    try {
      const res = await studioApi.diffModel(projectSlug, modelId, {
        round_id: rev.roundId,
        item_id: rev.itemId,
        scenario_id: scenarioId,
      });
      setDiffResult(res);
    } catch (err) {
      setDiffError(friendlyErrorMessage(err));
    } finally {
      setDiffLoading(false);
    }
  };

  if (!models.length) {
    return (
      <div className="flex h-full items-center justify-center p-10">
        <div className="max-w-md rounded-3xl bg-background-secondary-default p-2">
          <div className="rounded-2xl bg-background-inner-default p-7 text-center shadow-card">
            <RiEqualizer2Line className="mx-auto size-7 text-foreground-icon-tertiary" />
            <h3 className="mt-3 text-headline-semibold text-text-primary">
              暂无推演模型
            </h3>
            <p className="mt-1.5 text-body-2-regular leading-relaxed text-text-secondary">
              定性研究可直接在「认知」与「文稿」页记录判断与表格；需要测算经营驱动、因果骨架或情景弹性时，再按需创建模型。
            </p>
          </div>
        </div>
      </div>
    );
  }

  const outputEntries = Object.entries(runData?.outputs ?? {});
  const visibleOutputs = outputEntries.filter(
    ([, o]) => o.chart_role !== 'hidden' && o.kind !== 'qualitative',
  );
  const qualitativeNodes = useMemo(
    () => Object.values(runData?.formulas ?? {}).filter((n) => n.kind === 'qualitative'),
    [runData?.formulas],
  );
  const periods = runData?.calendar?.period_ids ?? [];
  const actualThrough = runData?.calendar?.actual_through;
  const focusPeriod = periods.length ? periods[periods.length - 1] : null;
  const firstForecastPeriod = useMemo(() => {
    if (!periods.length) return null;
    if (!actualThrough) return periods[periods.length - 1];
    const idx = periods.indexOf(actualThrough);
    return idx >= 0 && idx + 1 < periods.length ? periods[idx + 1] : periods[periods.length - 1];
  }, [periods, actualThrough]);

  const heroEntry: [string, ModelOutput] | undefined =
    visibleOutputs.find(([, o]) => o.chart_role === 'hero') ||
    visibleOutputs.find(([, o]) => o.chart_role === 'primary') ||
    visibleOutputs[0];
  const roleWeight = (role?: string | null) =>
    role === 'primary' ? 0 : role === 'valuation' ? 1 : 2;
  const supportEntries = [...visibleOutputs]
    .filter(([k]) => k !== heroEntry?.[0])
    .sort((a, b) => roleWeight(a[1].chart_role) - roleWeight(b[1].chart_role))
    .slice(0, 4);

  const readMetricSummary = (
    out: ModelOutput,
  ): {
    val: number | null;
    periodLabel: string | null;
    deltaText: string | null;
    deltaPositive?: boolean;
    trend: number[];
  } => {
    if (typeof out.value === 'number' || out.value === null) {
      return { val: out.value, periodLabel: null, deltaText: null, trend: [] };
    }
    const p = firstForecastPeriod || focusPeriod;
    const val = p ? (out.value[p] ?? null) : null;
    const trend = periods
      .map((k) => (out.value && typeof out.value === 'object' ? out.value[k] : null))
      .filter((n): n is number => typeof n === 'number');

    let deltaText: string | null = null;
    let deltaPositive: boolean | undefined;
    if (p && val !== null) {
      const pIdx = periods.indexOf(p);
      const prevKey = pIdx > 0 ? periods[pIdx - 1] : null;
      const prevVal = prevKey && typeof out.value === 'object' ? out.value[prevKey] : null;
      if (typeof prevVal === 'number' && prevVal !== 0) {
        const pct = ((val - prevVal) / Math.abs(prevVal)) * 100;
        deltaPositive = pct >= 0;
        deltaText = `较 ${prevKey} ${pct >= 0 ? '+' : ''}${pct.toFixed(1)}%`;
      }
    }
    return { val, periodLabel: p, deltaText, deltaPositive, trend };
  };

  const seriesOutputs = visibleOutputs.filter(([, o]) => o.kind === 'series');
  const explicitPrimarySeries = seriesOutputs.filter(([, o]) => o.chart_role === 'primary');
  const primaryBarSeries = seriesOutputs.filter(([, o]) => o.unit !== '%' && o.unit !== 'percent');
  const primaryChartOutputs = (
    explicitPrimarySeries.length
      ? explicitPrimarySeries
      : primaryBarSeries.length
        ? primaryBarSeries
        : seriesOutputs
  ).slice(0, 3);

  const primaryChartRows = useMemo(() => {
    return periods.map((p) => {
      const row: Record<string, string | number | null> = { period: p };
      for (const [id, out] of primaryChartOutputs) {
        row[id] = typeof out.value === 'object' && out.value !== null ? (out.value[p] ?? null) : null;
      }
      return row;
    });
  }, [periods, primaryChartOutputs]);

  const primaryChartSeries: SeriesItem[] = primaryChartOutputs.map(([id, out]) => ({
    key: id,
    label: out.label,
    kind: out.chart_role === 'line' || out.unit === '%' || out.unit === 'percent' ? 'line' : 'bar',
    unit: out.unit,
    currency: out.currency,
    scale: out.scale,
  }));

  const assumptionList = Object.values(runData?.assumption_specs ?? {});
  const hasDirtyOverrides = Object.keys(overrides).length > 0;
  const activeScenarioLabel = scenarioTitles[scenarioId] || shortScenarioLabel(scenarioId);

  const alertsByAssumption = useMemo(() => {
    const map = new Map<string, BeliefAlert[]>();
    for (const alert of runData?.belief_alerts ?? []) {
      if (alert.target_kind === 'assumption') {
        const list = map.get(alert.target_id) ?? [];
        list.push(alert);
        map.set(alert.target_id, list);
      }
    }
    return map;
  }, [runData?.belief_alerts]);

  const highBeliefAlerts = useMemo(
    () => (runData?.belief_alerts ?? []).filter((a) => a.severity === 'high'),
    [runData?.belief_alerts],
  );

  const fragileAssumptionIds = useMemo(
    () =>
      new Set(
        (runData?.elasticity?.items ?? [])
          .filter((i) => i.fragile && ((i.impact_rank ?? 99) <= 3 || i.evidence_tier === 'contested'))
          .map((i) => i.assumption_id),
      ),
    [runData?.elasticity],
  );

  const termLabels = useMemo(() => {
    const map: Record<string, string> = {};
    for (const [id, out] of outputEntries) map[id] = out.label;
    for (const a of assumptionList) map[a.id] = a.label;
    return map;
  }, [outputEntries, assumptionList]);

  const availableAffects = useMemo(
    () => [
      ...assumptionList.map((a) => ({ id: a.id, label: `假设 · ${a.label}` })),
      ...Object.values(runData?.formulas ?? {})
        .filter((n) => n.chart_role !== 'hidden')
        .map((n) => ({ id: n.id, label: `节点 · ${n.label || n.id}` })),
    ],
    [assumptionList, runData?.formulas],
  );

  const availableUpstream = useMemo(
    () =>
      (runData?.graph?.nodes ?? [])
        .filter((n) => !n.hidden)
        .map((n) => ({ id: n.id, label: n.label })),
    [runData?.graph],
  );

  const handleVerifyFragileAssumption = (item: ElasticityItem) => {
    const uri = buildRsUri(projectSlug, 'model', modelId, {
      fragment: `assumption=${item.assumption_id}`,
    });
    const spec = runData?.assumption_specs[item.assumption_id];
    const quote = `单因素区间影响排名 #${item.impact_rank ?? '-'}（${item.swing_pct !== null ? `波动 ${(item.swing_pct * 100).toFixed(1)}%` : '显著影响'}），请核验依据与证伪边界：${spec?.falsifier || spec?.rationale || item.label}`;
    onPinToFocus?.(uri, item.label, quote);
    onAnnotateTarget?.(uri, item.label, quote);
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      {/* Top Scenario & Action Bar */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 px-7 pt-1 pb-3">
        <div className="flex flex-wrap items-center gap-2.5">
          {models.length > 1 && (
            <select
              value={modelId}
              onChange={(e) => {
                setModelId(e.target.value);
                setScenarioId('base');
                setOverrides({});
                setSelectedGraphNodeId(null);
                setElasticityTargetId('');
                setElasticityPeriodId('');
              }}
              aria-label="选择模型"
              className="h-8 rounded-xl border border-border-button-default bg-background-primary-default px-3 text-caption-1-medium text-text-primary shadow-2xs"
            >
              {models.map((m) => {
                const id = m.aid.split('/')[1];
                return (
                  <option key={id} value={id}>
                    {m.title || id}
                  </option>
                );
              })}
            </select>
          )}

          {scenariosForModel.length <= 4 ? (
            <SegmentedControl
              ariaLabel="情景切换"
              size="sm"
              value={scenarioId}
              onChange={(next) => {
                setCompareMode(false);
                setScenarioId(next);
                setOverrides({});
              }}
              options={scenariosForModel.map((sid) => ({
                id: sid,
                label: scenarioTitles[sid] || shortScenarioLabel(sid),
              }))}
            />
          ) : (
            <select
              value={scenarioId}
              onChange={(e) => {
                setCompareMode(false);
                setScenarioId(e.target.value);
                setOverrides({});
              }}
              aria-label="情景切换"
              className="h-8 rounded-xl border border-border-button-default bg-background-primary-default px-3 text-caption-1-medium text-text-primary shadow-2xs"
            >
              {scenariosForModel.map((sid) => (
                <option key={sid} value={sid}>
                  {scenarioTitles[sid] || shortScenarioLabel(sid)}
                </option>
              ))}
            </select>
          )}

          {scenariosForModel.length >= 2 && (
            <Button
              variant={compareMode ? 'tertiary' : 'secondary'}
              size="sm"
              icon={<RiGitBranchLine className="size-3.5" />}
              onPress={() => setCompareMode(!compareMode)}
            >
              情景对比
            </Button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="secondary"
            size="sm"
            icon={<RiSparkling2Line className="size-3.5" />}
            onPress={() => {
              setEditingQualNode(null);
              setQualDialogOpen(true);
            }}
          >
            新增定性骨架
          </Button>

          {hasDirtyOverrides && (
            <>
              <Button
                variant="ghost"
                size="sm"
                icon={<RiRestartLine className="size-3.5" />}
                onPress={() => setOverrides({})}
              >
                重置 ({Object.keys(overrides).length})
              </Button>
              <Button
                variant="secondary"
                size="sm"
                loading={savingScenario}
                onPress={handlePersistOverridesToScenario}
              >
                保存到「{activeScenarioLabel}」
              </Button>
            </>
          )}

          <Button
            variant="primary"
            size="sm"
            icon={<RiPushpinLine className="size-3.5" />}
            onPress={() => {
              setSnapshotId(`${scenarioId}_${new Date().toISOString().slice(0, 10).replace(/-/g, '')}`);
              setPinOpen(true);
            }}
          >
            保存快照
          </Button>
        </div>
      </div>

      {/* Non-blocking Pending Model Structural Revision Banner */}
      {pendingRevisions.length > 0 && (
        <div className="shrink-0 px-7 pb-3">
          {pendingRevisions.slice(0, 1).map((rev) => (
            <div
              key={`${rev.roundId}-${rev.itemId}`}
              className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-accent-200 bg-accent-50/70 px-4 py-2.5 dark:border-accent-800/60 dark:bg-accent-950/40"
            >
              <div className="flex min-w-0 items-center gap-2.5">
                <RiGitBranchLine className="size-4 shrink-0 text-accent-600 dark:text-accent-400" />
                <div className="min-w-0 text-body-2-regular text-text-primary">
                  <span className="font-semibold">待审结构重构建议：</span>
                  <span className="text-text-secondary">
                    探索回合「{rev.roundTitle}」提交了「{rev.itemTitle}」
                    {rev.changeSummary ? ` — ${rev.changeSummary}` : ''}
                  </span>
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <Button variant="primary" size="xs" onPress={() => handleOpenPendingDiff(rev)}>
                  查看沙盘结构与结果对比
                </Button>
                {onOpenThread && (
                  <Button
                    variant="secondary"
                    size="xs"
                    onPress={() => onOpenThread(rev.roundId, rev.itemId)}
                  >
                    前往审阅
                  </Button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Main Split Stage */}
      <div className="flex min-h-0 flex-1 gap-6 overflow-hidden px-7 pb-6">
        {/* Left: Live Assumptions + Belief Alerts + Qualitative Skeleton */}
        <div className="w-[372px] shrink-0 overflow-y-auto rounded-3xl bg-background-secondary-default p-2.5">
          <div className="flex items-center justify-between px-2.5 pt-1.5 pb-2.5">
            <span className="text-caption-1-semibold text-text-secondary">
              关键假设 ({assumptionList.length})
            </span>
            <div className="flex items-center gap-1.5">
              {highBeliefAlerts.length > 0 && (
                <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10.5px] font-semibold text-amber-800 dark:bg-amber-950/80 dark:text-amber-300">
                  {highBeliefAlerts.length} 项判断预警
                </span>
              )}
              {snapshotsForModel.length > 0 && (
                <span className="rounded-full bg-background-inner-default px-2 py-0.5 text-caption-2-medium text-text-tertiary shadow-2xs">
                  快照 {snapshotsForModel.length}
                </span>
              )}
            </div>
          </div>

          <div className="space-y-2.5">
            {runData?.narrative?.summary && (
              <div className="rounded-2xl bg-background-inner-default px-4 py-3 shadow-card">
                <div className="text-body-2-semibold text-text-primary">
                  {runData.narrative.title || activeScenarioLabel}
                </div>
                <p className="mt-1 text-caption-1-regular leading-relaxed text-text-secondary">
                  {String(runData.narrative.summary)}
                </p>
              </div>
            )}

            {assumptionList.map((spec) => {
              const currentVal =
                overrides[spec.id] ?? runData?.assumptions[spec.id] ?? spec.default_value ?? 0;
              const min = spec.range_hint?.min ?? Math.min(0, currentVal * 0.5);
              const max = spec.range_hint?.max ?? (currentVal === 0 ? 100 : Math.max(currentVal * 2, 10));
              const step = spec.range_hint?.step ?? (max - min <= 2 ? 0.05 : max - min <= 20 ? 0.5 : 1);
              const badge = stanceBadgeMeta(spec.stance_kind);
              const isOverridden = Object.prototype.hasOwnProperty.call(overrides, spec.id);
              const hasNote = Boolean(
                spec.rationale || spec.falsifier || spec.mechanism || (spec.source_refs?.length ?? 0) > 0,
              );
              const noteExpanded = Boolean(expandedNotes[spec.id]);
              const unitHint = scaleSuffix(spec.scale, spec.currency, spec.unit);
              const aAlerts = alertsByAssumption.get(spec.id) ?? [];
              const highAlerts = aAlerts.filter((a) => a.severity === 'high');
              const isFragile = fragileAssumptionIds.has(spec.id);

              const isHighlighted =
                highlightedAssumptionId === spec.id || selectedGraphNodeId === spec.id;
              const assumptionUri = buildRsUri(projectSlug, 'model', modelId, {
                fragment: `assumption=${spec.id}`,
              });

              return (
                <div
                  key={spec.id}
                  className={cx(
                    'rounded-2xl bg-background-inner-default p-3.5 shadow-card transition-all duration-150',
                    isHighlighted
                      ? 'ring-2 ring-accent-500/70'
                      : highAlerts.length > 0
                        ? 'ring-1 ring-amber-400/70 dark:ring-amber-600/60'
                        : isOverridden && 'ring-1 ring-accent-500/50',
                  )}
                >
                  <div className="flex items-start justify-between gap-2.5">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="truncate text-body-2-semibold text-text-primary">
                          {spec.label}
                        </span>
                        {hasNote && (
                          <TooltipTrigger delay={120}>
                            <AriaButton
                              aria-label={`查看 ${spec.label} 依据与风险说明`}
                              onPress={() =>
                                setExpandedNotes((prev) => ({
                                  ...prev,
                                  [spec.id]: !prev[spec.id],
                                }))
                              }
                              className="inline-flex size-5 shrink-0 cursor-pointer items-center justify-center rounded-full text-foreground-icon-tertiary transition-colors hover:bg-background-secondary-default hover:text-accent-600 focus-visible:ring-2 focus-visible:ring-border-focus-ring focus-visible:outline-none"
                            >
                              <RiInformationLine className="size-3.5" />
                            </AriaButton>
                            <Tooltip size="sm" className="max-w-[260px]">
                              <div className="space-y-1 leading-relaxed">
                                {spec.rationale && <div>{spec.rationale}</div>}
                                {spec.falsifier && (
                                  <div className="text-text-secondary">
                                    跟踪风险：{spec.falsifier}
                                  </div>
                                )}
                              </div>
                            </Tooltip>
                          </TooltipTrigger>
                        )}
                      </div>

                      <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-caption-2-regular text-text-tertiary">
                        <span
                          className="size-1.5 rounded-full"
                          style={{ backgroundColor: badge.dotColor }}
                        />
                        <span>{badge.label}</span>
                        {unitHint && <span>· {unitHint}</span>}
                        {isFragile && (
                          <span className="rounded-full bg-red-50 px-2 py-0.5 text-[11px] font-medium leading-none text-red-700 ring-1 ring-red-200/80 dark:bg-red-950/70 dark:text-red-200 dark:ring-red-800/70">
                            优先核验
                          </span>
                        )}
                        <button
                          type="button"
                          onClick={() => setEditingAssumption(spec)}
                          title="编辑假设逻辑、证伪条件与绑定判断"
                          className="ms-0.5 inline-flex cursor-pointer items-center text-text-tertiary transition-colors hover:text-text-primary"
                        >
                          <RiEditLine className="size-3.5" />
                        </button>
                        {onPinToFocus && (
                          <button
                            type="button"
                            onClick={() =>
                              onPinToFocus(assumptionUri, spec.label, spec.rationale || undefined)
                            }
                            title="将此假设加入协同焦点"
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
                            title="针对此假设写页边批注"
                            className="inline-flex cursor-pointer items-center text-text-tertiary transition-colors hover:text-text-primary"
                          >
                            <RiChatQuoteLine className="size-3.5" />
                          </button>
                        )}
                      </div>
                    </div>

                    <NumberInputField
                      ariaLabel={`${spec.label} 数值`}
                      value={currentVal}
                      min={min}
                      max={max}
                      step={step}
                      onChange={(next) => setOverrides((prev) => ({ ...prev, [spec.id]: next }))}
                    />
                  </div>

                  {/* Live Research → Model Belief Alert Pills */}
                  {highAlerts.length > 0 && (
                    <div className="mt-2 space-y-1">
                      {highAlerts.map((alert, idx) => {
                        const targetBeliefId = alert.latest_belief_id || alert.belief_id;
                        const beliefTitle =
                          alert.latest_belief_title ||
                          beliefsById.get(alert.belief_id)?.title ||
                          '关联认知判断';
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
                                ? `前提已修订 → 查看新版「${beliefTitle}」`
                                : `关联判断存疑：「${beliefTitle}」`}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  )}

                  {/* Linked Non-Alert Beliefs */}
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
                            <span className="truncate">{b?.title || '关联判断'}</span>
                          </button>
                        );
                      })}
                    </div>
                  )}

                  {/* Official BoardUI Precision Slider */}
                  <div className="mt-1.5">
                    <Slider
                      showTooltip={false}
                      thumbLabel={spec.label}
                      minValue={min}
                      maxValue={max}
                      step={step}
                      value={currentVal}
                      onChange={(val) => setOverrides((prev) => ({ ...prev, [spec.id]: val }))}
                    />
                    <div className="tabular-nums -mt-1 flex justify-between text-[10.5px] text-text-tertiary">
                      <span>{formatValue(min, { unit: spec.unit })}</span>
                      <span>{formatValue(max, { unit: spec.unit })}</span>
                    </div>
                  </div>

                  {hasNote && noteExpanded && (
                    <div className="mt-2.5 space-y-1.5 rounded-xl bg-background-secondary-default/75 px-3 py-2 text-caption-1-regular leading-relaxed text-text-secondary">
                      {spec.rationale && <p>{spec.rationale}</p>}
                      {spec.mechanism && (
                        <p className="text-caption-2-regular">
                          <span className="font-semibold text-text-primary">因果机制：</span>
                          {spec.mechanism}
                        </p>
                      )}
                      {spec.falsifier && (
                        <p className="text-caption-2-regular text-text-tertiary">
                          <span className="font-semibold text-indigo-600 dark:text-indigo-400">
                            风险与证伪：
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
                                <span>查看依据原文</span>
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}

            {/* Qualitative Skeleton Nodes Section */}
            <div className="pt-2">
              <div className="flex items-center justify-between px-2 pb-1.5">
                <span className="text-caption-1-semibold text-text-secondary">
                  定性因果骨架 ({qualitativeNodes.length})
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setEditingQualNode(null);
                    setQualDialogOpen(true);
                  }}
                  className="inline-flex cursor-pointer items-center gap-0.5 rounded-lg px-1.5 py-0.5 text-[11px] font-medium text-violet-700 transition-colors hover:bg-violet-100/70 dark:text-violet-300 dark:hover:bg-violet-950/60"
                >
                  <RiAddLine className="size-3.5" />
                  <span>新增</span>
                </button>
              </div>

              {qualitativeNodes.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-border-card-default px-3.5 py-3 text-caption-2-regular leading-relaxed text-text-tertiary">
                  尚未添加定性骨架。研究早期可先放入尚未量化的竞争约束或行业变量，不影响数值推演。
                </div>
              ) : (
                <div className="space-y-2">
                  {qualitativeNodes.map((qNode) => (
                    <div
                      key={qNode.id}
                      onClick={() => setSelectedGraphNodeId(qNode.id)}
                      className={cx(
                        'cursor-pointer rounded-2xl border border-dashed border-violet-300/80 bg-background-inner-default p-3 transition-all hover:border-violet-400 dark:border-violet-800/70',
                        selectedGraphNodeId === qNode.id && 'ring-2 ring-violet-500/70',
                      )}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="text-body-2-semibold text-text-primary">
                            {qNode.label || qNode.id}
                          </div>
                          {qNode.mechanism && (
                            <p className="mt-1 line-clamp-2 text-[11.5px] leading-relaxed text-text-secondary">
                              {qNode.mechanism}
                            </p>
                          )}
                          {qNode.open_question && (
                            <p className="mt-1 text-[11px] text-violet-700 dark:text-violet-300">
                              待量化：{qNode.open_question}
                            </p>
                          )}
                        </div>
                        <button
                          type="button"
                          aria-label={`编辑定性骨架 ${qNode.label || qNode.id}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            setEditingQualNode(qNode);
                            setQualDialogOpen(true);
                          }}
                          className="inline-flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-lg text-text-tertiary hover:bg-background-secondary-default hover:text-text-primary"
                        >
                          <RiEditLine className="size-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Right: KPI Sparklines + Causal Mechanism Graph + Single-Factor Range Impact + Charts + Summary Table */}
        <div className="@container min-w-0 flex-1 space-y-5 overflow-y-auto pe-1 pb-6">
          {heroEntry && (
            <div className="grid grid-cols-1 gap-3.5 @[820px]:grid-cols-12">
              {(() => {
                const [, heroOut] = heroEntry;
                const summary = readMetricSummary(heroOut);
                return (
                  <div className="@[820px]:col-span-5">
                    <SparklineCard
                      hero
                      label={heroOut.label}
                      periodTag={summary.periodLabel}
                      valueText={formatValue(summary.val, {
                        unit: heroOut.unit,
                        currency: heroOut.currency,
                        scale: heroOut.scale,
                        compact: heroOut.scale === 1,
                      })}
                      deltaText={summary.deltaText || activeScenarioLabel}
                      deltaPositive={summary.deltaPositive}
                      trendValues={summary.trend}
                    />
                  </div>
                );
              })()}

              <div className="grid grid-cols-1 gap-3.5 @[480px]:grid-cols-2 @[820px]:col-span-7">
                {supportEntries.map(([id, out]) => {
                  const summary = readMetricSummary(out);
                  return (
                    <SparklineCard
                      key={id}
                      label={out.label}
                      periodTag={summary.periodLabel}
                      valueText={formatValue(summary.val, {
                        unit: out.unit,
                        currency: out.currency,
                        scale: out.scale,
                        compact: out.scale === 1,
                      })}
                      deltaText={summary.deltaText}
                      deltaPositive={summary.deltaPositive}
                      trendValues={summary.trend}
                    />
                  );
                })}
              </div>
            </div>
          )}

          {/* Stage B: Interactive Operating Causal Mechanism Graph */}
          {runData?.graph && (
            <CausalMechanismGraph
              projectSlug={projectSlug}
              modelId={modelId}
              runData={runData}
              beliefsById={beliefsById}
              fragileAssumptionIds={fragileAssumptionIds}
              selectedNodeId={selectedGraphNodeId}
              onSelectNode={setSelectedGraphNodeId}
              onPinToFocus={onPinToFocus}
              onAnnotateTarget={onAnnotateTarget}
              onNavigateRsUri={onNavigateRsUri}
              onEditQualitativeNode={(nid) => {
                const node = runData.formulas[nid];
                if (node) {
                  setEditingQualNode(node);
                  setQualDialogOpen(true);
                }
              }}
              onEditAssumption={(aid) => {
                const spec = runData.assumption_specs[aid];
                if (spec) setEditingAssumption(spec);
              }}
            />
          )}

          {/* Stage B: Model → Research Single-Factor Range Impact (Elasticity Tornado) */}
          {runData && (
            <ElasticityTornadoCard
              elasticity={runData.elasticity ?? null}
              loading={elasticityLoading}
              outputs={runData.outputs}
              assumptionSpecs={runData.assumption_specs}
              periods={periods}
              selectedTargetId={elasticityTargetId}
              selectedPeriodId={elasticityPeriodId}
              onChangeTarget={(nid, pid) => {
                setElasticityTargetId(nid);
                setElasticityPeriodId(pid);
              }}
              onVerifyAssumption={handleVerifyFragileAssumption}
              onSelectAssumption={(aid) => setSelectedGraphNodeId(aid)}
            />
          )}

          {/* Side-by-Side Scenario Comparison Matrix */}
          {compareMode && compareData && (
            <ChartCard
              title="多情景对比"
              subtitle="对比不同情景假设下的关键假设与核心产出差异"
              exportSlug={`${projectSlug}-${modelId}-compare`}
            >
              <div className="studio-table-region">
                <table className="studio-table">
                  <thead>
                    <tr>
                      <th>指标 / 假设</th>
                      {compareData.scenarios.map((sc, i) => (
                        <th key={i} data-numeric="true">
                          {sc.label}
                        </th>
                      ))}
                      <th data-numeric="true">较基准差额</th>
                    </tr>
                  </thead>
                  <tbody>
                    {compareData.assumption_differences.map((ad) => (
                      <tr key={`a-${ad.id}`}>
                        <th scope="row">
                          <span className="text-text-secondary">{ad.label || ad.id}</span>
                        </th>
                        {ad.values.map((v, idx) => (
                          <td key={idx} data-numeric="true">
                            {formatValue(v, { unit: ad.unit, currency: ad.currency, scale: ad.scale })}
                          </td>
                        ))}
                        <td data-numeric="true" className="text-text-tertiary">
                          {formatValue(ad.delta_from_first[ad.delta_from_first.length - 1], {
                            unit: ad.unit,
                            currency: ad.currency,
                            scale: ad.scale,
                            signed: true,
                          })}
                        </td>
                      </tr>
                    ))}
                    {visibleOutputs.map(([oid, out]) => {
                      const diff = compareData.output_differences[oid];
                      if (!diff) return null;
                      const targetP = firstForecastPeriod || focusPeriod;
                      type DiffVector = { values: Array<number | null>; delta_from_first: Array<number | null> };
                      const rowDiff: DiffVector | undefined = Array.isArray((diff as DiffVector).values)
                        ? (diff as DiffVector)
                        : targetP
                          ? (diff as Record<string, DiffVector>)[targetP]
                          : undefined;
                      if (!rowDiff) return null;
                      return (
                        <tr key={`o-${oid}`}>
                          <th scope="row">
                            <span className="font-semibold text-text-primary">
                              {out.label} {targetP ? `(${targetP})` : ''}
                            </span>
                          </th>
                          {rowDiff.values.map((v, idx) => (
                            <td key={idx} data-numeric="true" className="font-semibold">
                              {formatValue(v, {
                                unit: out.unit,
                                currency: out.currency,
                                scale: out.scale,
                                compact: out.scale === 1,
                              })}
                            </td>
                          ))}
                          <td data-numeric="true" className="font-semibold text-accent-600 dark:text-accent-400">
                            {formatValue(rowDiff.delta_from_first[rowDiff.delta_from_first.length - 1], {
                              unit: out.unit,
                              currency: out.currency,
                              scale: out.scale,
                              compact: out.scale === 1,
                              signed: true,
                            })}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </ChartCard>
          )}

          {/* Primary Trajectory Chart */}
          {periods.length > 0 && primaryChartSeries.length > 0 && (
            <ChartCard
              title="核心财务预测"
              subtitle={`${activeScenarioLabel}${hasDirtyOverrides ? ' · 已调整参数' : ''}`}
              unitLabel={scaleSuffix(
                primaryChartOutputs[0]?.[1].scale,
                primaryChartOutputs[0]?.[1].currency,
                primaryChartOutputs[0]?.[1].unit,
              )}
              hasForecastSplit={Boolean(actualThrough)}
              badge={hasDirtyOverrides ? { label: '参数未保存', tone: 'pinned' } : undefined}
              exportSlug={`${projectSlug}-${modelId}-trajectory`}
            >
              <SeriesBarLineChart
                periods={periods}
                rows={primaryChartRows}
                xKey="period"
                series={primaryChartSeries}
                actualThrough={actualThrough}
                unit={primaryChartOutputs[0]?.[1].unit}
                currency={primaryChartOutputs[0]?.[1].currency}
                scale={primaryChartOutputs[0]?.[1].scale}
              />
            </ChartCard>
          )}

          {/* Waterfall Bridge (Supports Stage B Mixed-Period Kind) */}
          {Object.entries(runData?.waterfall ?? {}).map(([nodeId, bridge]) => {
            const viewSpec = runData?.views.find(
              (v) => (v.chart_type || v.type) === 'waterfall' && v.node_id === nodeId,
            );
            const targetP = (viewSpec?.period_id as string | undefined) || firstForecastPeriod || focusPeriod;
            const periodBridge =
              bridge.periods.find((p) => p.period_id === targetP && p.start !== null) ||
              [...bridge.periods].reverse().find((p) => p.start !== null && p.end !== null);
            const nodeOut = runData?.outputs[nodeId];
            if (!periodBridge || periodBridge.start === null || periodBridge.end === null) return null;
            return (
              <ChartCard
                key={nodeId}
                title={String(viewSpec?.title || `${nodeOut?.label || nodeId} 构成拆解`)}
                subtitle={String(
                  viewSpec?.subtitle || (periodBridge.period_id ? `期间：${periodBridge.period_id}` : ''),
                )}
                unitLabel={scaleSuffix(nodeOut?.scale, nodeOut?.currency, nodeOut?.unit)}
                exportSlug={`${projectSlug}-${nodeId}-bridge`}
              >
                <WaterfallBridgeChart
                  start={periodBridge.start}
                  end={periodBridge.end}
                  steps={periodBridge.steps}
                  termLabels={termLabels}
                  endLabel={nodeOut?.label || '合计'}
                  isAdditiveFromZero={(periodBridge.kind ?? bridge.kind) === 'sum'}
                  unit={nodeOut?.unit}
                  currency={nodeOut?.currency}
                  scale={nodeOut?.scale}
                />
              </ChartCard>
            );
          })}

          {/* 2D Sensitivity Matrix */}
          {runData?.sensitivity && (
            <ChartCard
              title={String(
                runData.views.find((v) => (v.chart_type || v.type) === 'sensitivity_heatmap')?.title ||
                  '敏感性分析',
              )}
              subtitle={`目标指标：${runData.outputs[runData.sensitivity.node_id]?.label || runData.sensitivity.node_id}${
                runData.sensitivity.period_id ? ` (${runData.sensitivity.period_id})` : ''
              }`}
              unitLabel={scaleSuffix(
                runData.outputs[runData.sensitivity.node_id]?.scale,
                runData.outputs[runData.sensitivity.node_id]?.currency,
                runData.outputs[runData.sensitivity.node_id]?.unit,
              )}
              exportSlug={`${projectSlug}-${modelId}-sensitivity`}
            >
              <SensitivityMatrixView
                sensitivity={runData.sensitivity}
                xLabel={
                  runData.assumption_specs[runData.sensitivity.x.assumption_id]?.label ||
                  runData.sensitivity.x.assumption_id
                }
                yLabel={
                  runData.assumption_specs[runData.sensitivity.y.assumption_id]?.label ||
                  runData.sensitivity.y.assumption_id
                }
                xUnit={runData.assumption_specs[runData.sensitivity.x.assumption_id]?.unit}
                yUnit={runData.assumption_specs[runData.sensitivity.y.assumption_id]?.unit}
                activeX={runData.assumptions[runData.sensitivity.x.assumption_id]}
                activeY={runData.assumptions[runData.sensitivity.y.assumption_id]}
                outputUnit={runData.outputs[runData.sensitivity.node_id]?.unit}
                outputCurrency={runData.outputs[runData.sensitivity.node_id]?.currency}
                outputScale={runData.outputs[runData.sensitivity.node_id]?.scale}
              />
            </ChartCard>
          )}

          {/* Clean Financial Summary Table */}
          <section className="rounded-3xl bg-background-secondary-default p-2">
            <div className="flex items-center justify-between px-3.5 pt-2.5 pb-3">
              <h3 className="text-headline-semibold text-text-primary">
                预测明细表
              </h3>
              <Button
                variant="secondary"
                size="xs"
                icon={<RiCodeSSlashLine className="size-3.5" />}
                onPress={() => setShowFormulas(!showFormulas)}
              >
                {showFormulas ? '隐藏公式' : '查看公式'}
              </Button>
            </div>

            <div className="rounded-2xl bg-background-inner-default p-3 shadow-card">
              <div className="studio-table-region">
                <table className="studio-table">
                  <thead>
                    <tr>
                      <th>指标</th>
                      {showFormulas && <th>计算公式</th>}
                      {periods.length > 0 ? (
                        periods.map((p) => (
                          <th key={p} data-numeric="true">
                            {p}
                          </th>
                        ))
                      ) : (
                        <th data-numeric="true">测算值</th>
                      )}
                    </tr>
                  </thead>
                  <tbody>
                    {visibleOutputs.map(([id, out]) => (
                      <tr key={id}>
                        <th scope="row">
                          <div>{out.label}</div>
                          {scaleSuffix(out.scale, out.currency, out.unit) && (
                            <div className="text-[11px] font-normal text-text-tertiary">
                              {scaleSuffix(out.scale, out.currency, out.unit)}
                            </div>
                          )}
                        </th>
                        {showFormulas && (
                          <td className="max-w-[340px] truncate font-mono text-[11.5px] text-text-secondary">
                            {summarizeFormulaSpec(runData?.formulas[id])}
                          </td>
                        )}
                        {periods.length > 0 ? (
                          periods.map((p) => {
                            const cellVal =
                              typeof out.value === 'object' && out.value !== null
                                ? out.value[p]
                                : out.value;
                            return (
                              <td key={p} data-numeric="true">
                                {formatValue(cellVal, {
                                  unit: out.unit,
                                  currency: out.currency,
                                  scale: out.scale,
                                  compact: out.scale === 1,
                                })}
                              </td>
                            );
                          })
                        ) : (
                          <td data-numeric="true" className="font-semibold">
                            {formatValue(typeof out.value === 'number' ? out.value : null, {
                              unit: out.unit,
                              currency: out.currency,
                              scale: out.scale,
                              compact: out.scale === 1,
                            })}
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </section>
        </div>
      </div>

      {/* Pin Snapshot Dialog */}
      <StudioDialog
        open={pinOpen}
        onClose={() => setPinOpen(false)}
        title="保存结果快照"
        subtitle="保存当前假设与计算结果，便于在研究文稿中稳定引用"
      >
        <div className="space-y-4">
          <div>
            <label className="block text-caption-1-medium text-text-secondary">
              快照名称
            </label>
            <input
              type="text"
              value={snapshotId}
              onChange={(e) => setSnapshotId(e.target.value)}
              className="mt-1 w-full rounded-xl border border-border-button-default bg-background-secondary-default/50 px-3 py-2 font-mono text-body-2-regular text-text-primary focus:border-accent-500 focus:bg-background-primary-default focus:outline-none"
            />
          </div>
          {snapshotId && (
            <div className="rounded-xl bg-background-secondary-default p-3 font-mono text-[11.5px] text-text-secondary">
              文稿内嵌引用代码：
              <div className="mt-1 select-all text-accent-600 dark:text-accent-400">
                {`::model-view{ref="snap:${modelId}/${snapshotId}#${heroEntry?.[0] || 'output'}"}`}
              </div>
            </div>
          )}
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="ghost" onPress={() => setPinOpen(false)}>
              取消
            </Button>
            <Button variant="primary" onPress={handlePinSnapshot}>
              确认保存
            </Button>
          </div>
        </div>
      </StudioDialog>

      {/* Inline Assumption Logic & Belief Binding Editor */}
      <AssumptionEditorDialog
        open={Boolean(editingAssumption)}
        spec={editingAssumption}
        beliefs={beliefs}
        saving={savingModelMeta}
        onClose={() => setEditingAssumption(null)}
        onSave={handleSaveAssumptionMeta}
      />

      {/* Qualitative Skeleton Node Editor */}
      <QualitativeNodeDialog
        open={qualDialogOpen}
        editingNode={editingQualNode}
        availableUpstream={availableUpstream}
        availableAffects={availableAffects}
        beliefs={beliefs}
        saving={savingModelMeta}
        onClose={() => {
          setQualDialogOpen(false);
          setEditingQualNode(null);
        }}
        onSave={handleSaveQualitativeNode}
        onDelete={handleDeleteQualitativeNode}
      />

      {/* Pending Model Revision Sandbox Diff Modal */}
      <StudioDialog
        open={Boolean(activeDiffTarget)}
        onClose={() => setActiveDiffTarget(null)}
        title={activeDiffTarget ? `模型结构重构沙盘对比 · ${activeDiffTarget.itemTitle}` : '模型结构重构对比'}
        subtitle={
          activeDiffTarget
            ? `来自探索回合「${activeDiffTarget.roundTitle}」`
            : undefined
        }
        widthClass="max-w-4xl"
      >
        <div className="max-h-[72vh] space-y-4 overflow-y-auto pe-1">
          {diffLoading ? (
            <div className="py-10 text-center text-body-2-regular text-text-tertiary">
              正在同一份底表数据上对比重构前后的因果结构与核心产出…
            </div>
          ) : diffError ? (
            <div className="rounded-xl border border-rose-200 bg-rose-50/70 px-4 py-3 text-body-2-regular text-rose-700 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-300">
              沙盘对比失败：{diffError}
            </div>
          ) : diffResult ? (
            <ModelDiffPanel
              diff={diffResult}
              changeSummary={activeDiffTarget?.changeSummary}
              labelMap={termLabels}
            />
          ) : null}

          <div className="flex justify-end gap-2 border-t border-separator-border/60 pt-3">
            <Button variant="ghost" onPress={() => setActiveDiffTarget(null)}>
              关闭预览
            </Button>
            {activeDiffTarget && onOpenThread && (
              <Button
                variant="primary"
                onPress={() => {
                  const target = activeDiffTarget;
                  setActiveDiffTarget(null);
                  onOpenThread(target.roundId, target.itemId);
                }}
              >
                前往探索回合接受或反驳
              </Button>
            )}
          </div>
        </div>
      </StudioDialog>
    </div>
  );
}
