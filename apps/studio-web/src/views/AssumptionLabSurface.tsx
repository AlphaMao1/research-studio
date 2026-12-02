import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
import { trLocale, useI18n, type Locale } from '../lib/i18n';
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
import {
  Button,
  NumberInputField,
  SegmentedControl,
  StudioDialog,
  useStudioToast,
} from '../components/ui';

const ModelDiffPanel = lazy(() =>
  import('../components/model/ModelDiffPanel').then((m) => ({ default: m.ModelDiffPanel })),
);
const AssumptionEditorDialog = lazy(() =>
  import('../components/model/ModelNodeEditors').then((m) => ({ default: m.AssumptionEditorDialog })),
);
const QualitativeNodeDialog = lazy(() =>
  import('../components/model/ModelNodeEditors').then((m) => ({ default: m.QualitativeNodeDialog })),
);

interface AssumptionLabSurfaceProps {
  projectSlug: string;
  projectData: ProjectShow;
  modelSpecsById?: Record<string, Record<string, unknown>>;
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

function shortScenarioLabel(sid: string, rawTitle?: string, locale?: Locale): string {
  if (rawTitle) {
    const head = rawTitle.split(/[：:]/)[0]?.trim();
    if (head && head.length <= 16) return head;
    return rawTitle.length > 16 ? `${rawTitle.slice(0, 15)}…` : rawTitle;
  }
  if (sid === 'base') return trLocale('基准情景', 'Base Case', locale);
  return sid;
}

function summarizeFormulaSpec(spec: ModelFormulaNode | undefined, locale?: Locale): string {
  if (!spec) return '—';
  const parts: string[] = [];
  if (spec.actuals) parts.push(`${trLocale('实绩', 'Actuals', locale)}: ${spec.actuals}`);
  if (spec.forecast) parts.push(`${trLocale('预测', 'Forecast', locale)}: ${spec.forecast}`);
  if (spec.period_expressions && typeof spec.period_expressions === 'object') {
    for (const [p, expr] of Object.entries(spec.period_expressions)) {
      if (expr) parts.push(`${p}: ${expr}`);
    }
  }
  if (spec.expression) parts.push(spec.expression);
  return parts.join(' | ') || '—';
}

function extractEnrichmentSpec(views: Array<Record<string, unknown>> | undefined) {
  if (!views) return { wfNodes: [] as string[], sensView: undefined };
  const wfNodes = views
    .filter((v) => (v.chart_type || v.type) === 'waterfall' && typeof v.node_id === 'string')
    .map((v) => String(v.node_id));
  const sensView = views.find(
    (v) => (v.chart_type || v.type) === 'sensitivity_heatmap' && v.x && v.y && v.node_id,
  ) as
    | {
        x: { assumption_id: string; values: number[] };
        y: { assumption_id: string; values: number[] };
        node_id: string;
        period_id?: string;
      }
    | undefined;
  return { wfNodes, sensView };
}

export function AssumptionLabSurface({
  projectSlug,
  projectData,
  modelSpecsById,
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
  const { locale, tr } = useI18n();
  const modelAssets = projectData.assets.models ?? [];
  const models = useMemo(() => modelAssets.filter((a) => a.kind === 'model'), [modelAssets]);

  const [modelId, setModelId] = useState('');
  const [scenarioId, setScenarioId] = useState('base');
  const [overrides, setOverrides] = useState<Record<string, number>>({});
  const [expandedNotes, setExpandedNotes] = useState<Record<string, boolean>>({});
  const [runData, setRunData] = useState<ModelRunResult | null>(null);
  const [compareMode, setCompareMode] = useState(false);
  const [compareData, setCompareData] = useState<ModelCompareResult | null>(null);
  const [spectrumCompare, setSpectrumCompare] = useState<ModelCompareResult | null>(null);
  const [railCollapsed, setRailCollapsed] = useState(false);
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
  const compareSeqRef = useRef(0);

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
    const map: Record<string, string> = { base: tr('基准情景', 'Base Case') };
    for (const a of modelAssets) {
      if (a.kind === 'scenario' && a.aid.startsWith(`models/${modelId}/scenarios/`)) {
        const sid = a.aid.split('/').pop()!.replace(/\.json$/, '');
        map[sid] = shortScenarioLabel(sid, a.title ?? undefined, locale);
      }
    }
    return map;
  }, [modelAssets, modelId, locale, tr]);

  const snapshotsForModel = useMemo(
    () =>
      modelAssets
        .filter((a) => a.kind === 'snapshot' && a.aid.startsWith(`models/${modelId}/snapshots/`))
        .map((a) => a.aid.split('/').pop()!.replace(/\.json$/, '')),
    [modelAssets, modelId],
  );

  const candidateRoundIdsKey = useMemo(
    () =>
      threads
        .filter((t) => (t.status === 'ready_for_review' || t.status === 'open') && t.counts.pending > 0)
        .slice(0, 6)
        .map((t) => `${t.round_id}:${t.proposal_etag ?? ''}:${t.counts.pending}`)
        .join('|'),
    [threads],
  );

  // Detect open/ready threads with pending `propose_model_revision` items for active modelId
  useEffect(() => {
    if (!modelId || !candidateRoundIdsKey) {
      setPendingRevisions([]);
      return;
    }
    const roundIds = candidateRoundIdsKey.split('|').map((entry) => entry.split(':')[0]);
    let cancelled = false;
    Promise.all(
      roundIds.map((rid) => studioApi.getThread(projectSlug, rid).catch(() => null)),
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
              itemTitle: item.title || tr('模型结构重构建议', 'Proposed Model Revision'),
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
  }, [projectSlug, modelId, candidateRoundIdsKey, tr]);

  const preloadedViews = useMemo(() => {
    const rawViews = modelSpecsById?.[modelId]?.views;
    if (Array.isArray(rawViews)) {
      return rawViews as Array<Record<string, unknown>>;
    }
    return undefined;
  }, [modelSpecsById, modelId]);

  const runDataViewsRef = useRef<{ modelId: string; views: Array<Record<string, unknown>> } | null>(null);

  // Single-pass interactive model run (uses preloaded view metadata to avoid a 2-step HTTP waterfall + aborts stale slider runs)
  useEffect(() => {
    if (!modelId) return;
    const seq = ++reqSeqRef.current;
    const controller = new AbortController();

    const timer = window.setTimeout(async () => {
      try {
        const knownViews =
          preloadedViews ??
          (runDataViewsRef.current?.modelId === modelId ? runDataViewsRef.current.views : undefined);
        const knownSpec = extractEnrichmentSpec(knownViews);

        const initial = await studioApi.runModel(
          projectSlug,
          modelId,
          {
            scenario_id: scenarioId,
            overrides,
            ...(knownViews
              ? {
                  waterfall: knownSpec.wfNodes,
                  sensitivity: knownSpec.sensView ?? null,
                }
              : {}),
          },
          controller.signal,
        );
        if (seq !== reqSeqRef.current) return;
        runDataViewsRef.current = { modelId, views: initial.views };

        if (!knownViews) {
          const discovered = extractEnrichmentSpec(initial.views);
          if (discovered.wfNodes.length > 0 || discovered.sensView) {
            const enriched = await studioApi.runModel(
              projectSlug,
              modelId,
              {
                scenario_id: scenarioId,
                overrides,
                waterfall: discovered.wfNodes,
                sensitivity: discovered.sensView ?? null,
              },
              controller.signal,
            );
            if (seq === reqSeqRef.current) {
              setRunData((prev) => ({
                ...enriched,
                elasticity: prev?.model_id === enriched.model_id ? prev.elasticity : null,
              }));
            }
            return;
          }
        }

        setRunData((prev) => ({
          ...initial,
          elasticity: prev?.model_id === initial.model_id ? prev.elasticity : null,
        }));
      } catch {}
    }, 35);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [projectSlug, modelId, scenarioId, overrides, syncTick, preloadedViews]);

  // Decoupled One-at-a-Time Range Impact (Elasticity) Scan — avoids slider lag & aborts superseded runs
  useEffect(() => {
    if (!modelId) return;
    const seq = ++elastSeqRef.current;
    const controller = new AbortController();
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
        const res = await studioApi.runModel(
          projectSlug,
          modelId,
          {
            scenario_id: scenarioId,
            overrides,
            elasticity: elasticityParam,
          },
          controller.signal,
        );
        if (seq !== elastSeqRef.current) return;
        setRunData((prev) =>
          prev && prev.model_id === modelId
            ? { ...prev, elasticity: res.elasticity ?? null, belief_alerts: res.belief_alerts ?? prev.belief_alerts }
            : res,
        );
      } catch {
        // Keep base run intact if elasticity fails or is aborted
      } finally {
        if (seq === elastSeqRef.current) setElasticityLoading(false);
      }
    }, 220);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [projectSlug, modelId, scenarioId, overrides, elasticityTargetId, elasticityPeriodId, syncTick]);

  // Background multi-scenario baseline spectrum for Valuation Hero Card
  useEffect(() => {
    if (!modelId || scenariosForModel.length < 2) {
      setSpectrumCompare(null);
      return;
    }
    const controller = new AbortController();
    const cases = scenariosForModel.slice(0, 4).map((sid) => ({
      scenario_id: sid,
      label: scenarioTitles[sid] || shortScenarioLabel(sid, undefined, locale),
    }));
    studioApi
      .compareModel(projectSlug, modelId, cases, controller.signal)
      .then((res) => {
        if (!controller.signal.aborted) setSpectrumCompare(res);
      })
      .catch(() => {
        if (!controller.signal.aborted) setSpectrumCompare(null);
      });
    return () => {
      controller.abort();
    };
  }, [projectSlug, modelId, scenariosForModel, scenarioTitles, syncTick, locale]);

  useEffect(() => {
    if (!compareMode || !modelId || scenariosForModel.length < 2) {
      setCompareData(null);
      return;
    }
    const cases: Array<string | { scenario_id: string; overrides?: Record<string, number>; label?: string }> =
      scenariosForModel.slice(0, 4).map((sid) => ({
        scenario_id: sid,
        label: scenarioTitles[sid] || shortScenarioLabel(sid, undefined, locale),
      }));
    if (Object.keys(overrides).length > 0) {
      cases.push({
        scenario_id: scenarioId,
        overrides,
        label: `${scenarioTitles[scenarioId] || scenarioId}${tr('（当前调整）', ' (Adjusted)')}`,
      });
    }
    const seq = ++compareSeqRef.current;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      studioApi
        .compareModel(projectSlug, modelId, cases, controller.signal)
        .then((res) => {
          if (seq === compareSeqRef.current && !controller.signal.aborted) setCompareData(res);
        })
        .catch(() => {});
    }, 200);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [compareMode, projectSlug, modelId, scenariosForModel, scenarioId, overrides, scenarioTitles, syncTick, locale, tr]);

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
      notify(
        tr(
          `已保存至「${scenarioTitles[scenarioId] || scenarioId}」`,
          `Saved overrides to "${scenarioTitles[scenarioId] || scenarioId}"`,
        ),
      );
      onProjectMutated();
    } catch (err) {
      if (err instanceof ApiConflictError) {
        notify(
          tr(
            '情景文件刚在外部发生变动，已自动刷新，请重新保存',
            'Scenario changed on disk and was refreshed — please save again',
          ),
          'error',
        );
        onProjectMutated();
      } else {
        notify(friendlyErrorMessage(err), 'error');
      }
    } finally {
      setSavingScenario(false);
    }
  };

  const handlePinSnapshot = async () => {
    const clean = snapshotId.trim().replace(/[^a-zA-Z0-9_-]/g, '_');
    if (!clean || !modelId) return;
    try {
      await studioApi.pinSnapshot(projectSlug, modelId, {
        snapshot_id: clean,
        scenario_id: scenarioId,
        overrides,
      });
      setPinOpen(false);
      notify(tr(`快照 ${clean} 已保存`, `Snapshot ${clean} pinned`));
      onProjectMutated();
    } catch (err) {
      if (err instanceof ApiConflictError) {
        notify(
          tr(
            '快照已存在或刚在外部发生变动，请更换名称后重试',
            'Snapshot already exists or changed on disk — try a different name',
          ),
          'error',
        );
        onProjectMutated();
      } else {
        notify(friendlyErrorMessage(err), 'error');
      }
    }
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
          notify(
            tr(
              '模型文件刚在外部发生变动，已自动刷新，请重新保存',
              'Model changed on disk and was refreshed — please save again',
            ),
            'error',
          );
          onProjectMutated();
        } else {
          notify(friendlyErrorMessage(err), 'error');
        }
        throw err;
      } finally {
        setSavingModelMeta(false);
      }
    },
    [modelId, projectSlug, notify, onProjectMutated, tr],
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
    }, tr(`已更新「${editingAssumption.label}」的逻辑与绑定判断`, `Updated logic and linked beliefs for "${editingAssumption.label}"`));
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
    await mutateModelDefinition(
      (doc) => {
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
      },
      editingQualNode
        ? tr(`已更新定性骨架「${payload.label}」`, `Updated qualitative node "${payload.label}"`)
        : tr(`已将定性骨架「${payload.label}」加入因果图谱`, `Added qualitative node "${payload.label}" to causal graph`),
    );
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
    }, tr('已移除该定性骨架节点', 'Removed qualitative node'));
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
    visibleOutputs.find(([, o]) => o.chart_role === 'valuation') ||
    visibleOutputs.find(([, o]) => /share|intrinsic|valuation|估值|每股/i.test(o.label)) ||
    visibleOutputs.find(([, o]) => o.chart_role === 'primary') ||
    visibleOutputs[0];
  const roleWeight = (role?: string | null) =>
    role === 'primary' ? 0 : role === 'valuation' ? 1 : 2;
  const supportEntries = [...visibleOutputs]
    .filter(([k]) => k !== heroEntry?.[0])
    .sort((a, b) => roleWeight(a[1].chart_role) - roleWeight(b[1].chart_role))
    .slice(0, 4);

  const heroSpectrum = useMemo(() => {
    if (!heroEntry || !spectrumCompare) return undefined;
    const [hid, hout] = heroEntry;
    const diff = spectrumCompare.output_differences[hid];
    if (!diff) return undefined;
    const targetP = firstForecastPeriod || focusPeriod;
    type DiffVector = { values: Array<number | null> };
    const vec: DiffVector | undefined = Array.isArray((diff as DiffVector).values)
      ? (diff as DiffVector)
      : targetP
        ? (diff as Record<string, DiffVector>)[targetP]
        : undefined;
    if (!vec) return undefined;
    const stops = spectrumCompare.scenarios
      .map((sc, idx) => {
        const val = vec.values[idx];
        if (typeof val !== 'number' || !Number.isFinite(val)) return null;
        return {
          id: `${sc.scenario_id ?? idx}`,
          label: sc.label,
          value: val,
          formatted: formatValue(val, {
            unit: hout.unit,
            currency: hout.currency,
            scale: hout.scale,
            compact: hout.scale === 1,
          }),
        };
      })
      .filter((s): s is NonNullable<typeof s> => s !== null);
    return stops.length >= 2 ? stops : undefined;
  }, [heroEntry, spectrumCompare, firstForecastPeriod, focusPeriod]);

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
        deltaText = `${tr('较 ', 'vs ')}${prevKey} ${pct >= 0 ? '+' : ''}${pct.toFixed(1)}%`;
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
      ...assumptionList.map((a) => ({ id: a.id, label: `${tr('假设', 'Assumption')} · ${a.label}` })),
      ...Object.values(runData?.formulas ?? {})
        .filter((n) => n.chart_role !== 'hidden')
        .map((n) => ({ id: n.id, label: `${tr('节点', 'Node')} · ${n.label || n.id}` })),
    ],
    [assumptionList, runData?.formulas, tr],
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
    const quote = tr(
      `单因素区间影响排名 #${item.impact_rank ?? '-'}（${item.swing_pct !== null ? `波动 ${(item.swing_pct * 100).toFixed(1)}%` : '显著影响'}），请核验依据与证伪边界：${spec?.falsifier || spec?.rationale || item.label}`,
      `Elasticity rank #${item.impact_rank ?? '-'} (${item.swing_pct !== null ? `swing ${(item.swing_pct * 100).toFixed(1)}%` : 'high impact'}). Verify premise & falsifier: ${spec?.falsifier || spec?.rationale || item.label}`,
    );
    onPinToFocus?.(uri, item.label, quote);
    onAnnotateTarget?.(uri, item.label, quote);
  };

  if (!models.length) {
    return (
      <div className="flex h-full items-center justify-center p-10">
        <div className="max-w-md rounded-3xl bg-background-secondary-default p-2">
          <div className="rounded-2xl bg-background-inner-default p-7 text-center shadow-card">
            <RiEqualizer2Line className="mx-auto size-7 text-foreground-icon-tertiary" />
            <h3 className="mt-3 text-headline-semibold text-text-primary">
              {tr('暂无推演模型', 'No Operating Models Yet')}
            </h3>
            <p className="mt-1.5 text-body-2-regular leading-relaxed text-text-secondary">
              {tr(
                '定性研究可直接在「认知」与「文稿」页记录判断与表格；需要测算经营驱动、因果骨架或情景弹性时，再按需创建模型。',
                'Record qualitative calls and notes in Beliefs & Memos first; add an operating model whenever you are ready to quantify drivers and sensitivities.',
              )}
            </p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      {/* Top Scenario & Action Bar */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-[var(--border-hairline)] bg-[var(--bg-surface)]/55 px-6 py-2.5">
        <div className="flex flex-wrap items-center gap-2.5">
          <Button
            variant={railCollapsed ? 'secondary' : 'tertiary'}
            size="sm"
            icon={<RiEqualizer2Line className="size-3.5" />}
            onPress={() => setRailCollapsed((v) => !v)}
          >
            {railCollapsed
              ? tr(`展开假设 (${assumptionList.length})`, `Drivers (${assumptionList.length})`)
              : tr('收起假设栏', 'Hide Drivers')}
          </Button>
          {models.length > 1 && (
            <>
              <label htmlFor="studio-model-select" className="sr-only">
                {tr('选择模型', 'Select model')}
              </label>
              <select
                id="studio-model-select"
                name="model_id"
                value={modelId}
                onChange={(e) => {
                  setModelId(e.target.value);
                  setScenarioId('base');
                  setOverrides({});
                  setSelectedGraphNodeId(null);
                  setElasticityTargetId('');
                  setElasticityPeriodId('');
                }}
                className="studio-select"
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
            </>
          )}

          {scenariosForModel.length <= 4 ? (
            <SegmentedControl
              ariaLabel={tr('情景切换', 'Switch scenario')}
              size="sm"
              value={scenarioId}
              onChange={(next) => {
                setCompareMode(false);
                setScenarioId(next);
                setOverrides({});
              }}
              options={scenariosForModel.map((sid) => ({
                id: sid,
                label: scenarioTitles[sid] || shortScenarioLabel(sid, undefined, locale),
              }))}
            />
          ) : (
            <>
              <label htmlFor="studio-scenario-select" className="sr-only">
                {tr('情景切换', 'Switch scenario')}
              </label>
              <select
                id="studio-scenario-select"
                name="scenario_id"
                value={scenarioId}
                onChange={(e) => {
                  setCompareMode(false);
                  setScenarioId(e.target.value);
                  setOverrides({});
                }}
                className="studio-select"
              >
                {scenariosForModel.map((sid) => (
                  <option key={sid} value={sid}>
                    {scenarioTitles[sid] || shortScenarioLabel(sid, undefined, locale)}
                  </option>
                ))}
              </select>
            </>
          )}

          {scenariosForModel.length >= 2 && (
            <Button
              variant={compareMode ? 'tertiary' : 'secondary'}
              size="sm"
              icon={<RiGitBranchLine className="size-3.5" />}
              onPress={() => setCompareMode(!compareMode)}
            >
              {tr('情景对比', 'Compare')}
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
            {tr('新增定性骨架', 'Add Qualitative Node')}
          </Button>

          {hasDirtyOverrides && (
            <>
              <Button
                variant="ghost"
                size="sm"
                icon={<RiRestartLine className="size-3.5" />}
                onPress={() => setOverrides({})}
              >
                {tr(`重置 (${Object.keys(overrides).length})`, `Reset (${Object.keys(overrides).length})`)}
              </Button>
              <Button
                variant="secondary"
                size="sm"
                loading={savingScenario}
                onPress={handlePersistOverridesToScenario}
              >
                {tr(`保存到「${activeScenarioLabel}」`, `Save to "${activeScenarioLabel}"`)}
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
            {tr('保存快照', 'Pin Snapshot')}
          </Button>
        </div>
      </div>

      {/* Non-blocking Pending Model Structural Revision Banner */}
      {pendingRevisions.length > 0 && (
        <div className="shrink-0 px-6 pt-3 pb-1">
          {pendingRevisions.slice(0, 1).map((rev) => (
            <div
              key={`${rev.roundId}-${rev.itemId}`}
              className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-accent-200/80 bg-accent-50/80 px-4 py-2.5 shadow-2xs dark:border-accent-800/60 dark:bg-accent-950/45"
            >
              <div className="flex min-w-0 items-center gap-2.5">
                <RiGitBranchLine className="size-4 shrink-0 text-accent-600 dark:text-accent-400" />
                <div className="min-w-0 text-body-2-regular text-text-primary">
                  <span className="font-semibold">
                    {tr('待审结构重构建议：', 'Pending Model Refactor: ')}
                  </span>
                  <span className="text-text-secondary">
                    {tr(
                      `探索回合「${rev.roundTitle}」提交了「${rev.itemTitle}」`,
                      `Round "${rev.roundTitle}" proposed "${rev.itemTitle}"`,
                    )}
                    {rev.changeSummary ? ` — ${rev.changeSummary}` : ''}
                  </span>
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <Button variant="primary" size="xs" onPress={() => handleOpenPendingDiff(rev)}>
                  {tr('查看沙盘结构与结果对比', 'Preview Sandbox Diff')}
                </Button>
                {onOpenThread && (
                  <Button
                    variant="secondary"
                    size="xs"
                    onPress={() => onOpenThread(rev.roundId, rev.itemId)}
                  >
                    {tr('前往审阅', 'Review')}
                  </Button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Main Split Stage */}
      <div className="flex min-h-0 flex-1 gap-5 overflow-hidden px-6 pt-3 pb-4">
        {/* Left: Live Assumptions + Belief Alerts + Qualitative Skeleton */}
        {!railCollapsed && (
        <div className="studio-scroll w-[338px] shrink-0 overflow-y-auto rounded-2xl border border-[var(--border-card)] bg-[var(--bg-well)]/75 p-2.5">
          <div className="flex items-center justify-between px-2 pt-1 pb-2.5">
            <span className="text-[11px] font-semibold tracking-wider uppercase text-text-tertiary">
              {tr(`关键假设 (${assumptionList.length})`, `Key Assumptions (${assumptionList.length})`)}
            </span>
            <div className="flex items-center gap-1.5">
              {highBeliefAlerts.length > 0 && (
                <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10.5px] font-semibold text-amber-800 dark:bg-amber-950/80 dark:text-amber-300">
                  {tr(`${highBeliefAlerts.length} 项判断预警`, `${highBeliefAlerts.length} alerts`)}
                </span>
              )}
              {snapshotsForModel.length > 0 && (
                <span className="rounded-full border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 py-0.5 text-caption-2-medium text-text-tertiary">
                  {tr(`快照 ${snapshotsForModel.length}`, `Snaps ${snapshotsForModel.length}`)}
                </span>
              )}
            </div>
          </div>

          <div className="space-y-2.5">
            {runData?.narrative?.summary && (
              <div className="studio-card-hero px-3.5 py-3">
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
                              aria-label={tr(`查看 ${spec.label} 依据与风险说明`, `Inspect rationale & falsifier for ${spec.label}`)}
                              onPress={() =>
                                setExpandedNotes((prev) => ({
                                  ...prev,
                                  [spec.id]: !prev[spec.id],
                                }))
                              }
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
                            onClick={() => setEditingAssumption(spec)}
                            title={tr('编辑假设逻辑、证伪条件与绑定判断', 'Edit assumption logic, falsifier & linked beliefs')}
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
                                ? tr(`前提已修订 → 查看新版「${beliefTitle}」`, `Premise revised → "${beliefTitle}"`)
                                : tr(`关联判断存疑：「${beliefTitle}」`, `Linked belief contested: "${beliefTitle}"`)}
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
                            <span className="truncate">{b?.title || tr('关联判断', 'Linked Belief')}</span>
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
            })}

            {/* Qualitative Skeleton Nodes Section */}
            <div className="pt-2">
              <div className="flex items-center justify-between px-2 pb-1.5">
                <span className="text-caption-1-semibold text-text-secondary">
                  {tr(`定性因果骨架 (${qualitativeNodes.length})`, `Qualitative Skeleton (${qualitativeNodes.length})`)}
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
                  <span>{tr('新增', 'Add')}</span>
                </button>
              </div>

              {qualitativeNodes.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-[var(--border-card)] px-3.5 py-3 text-caption-2-regular leading-relaxed text-text-tertiary">
                  {tr(
                    '尚未添加定性骨架。研究早期可先放入尚未量化的竞争约束或行业变量，不影响数值推演。',
                    'No qualitative nodes yet. Map unquantified competitive constraints or structural risks without blocking numeric solve.',
                  )}
                </div>
              ) : (
                <div className="space-y-2">
                  {qualitativeNodes.map((qNode) => (
                    <div
                      key={qNode.id}
                      role="button"
                      tabIndex={0}
                      aria-pressed={selectedGraphNodeId === qNode.id}
                      onClick={() => setSelectedGraphNodeId(qNode.id)}
                      onKeyDown={(e) => {
                        if (e.target !== e.currentTarget) return;
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          setSelectedGraphNodeId(qNode.id);
                        }
                      }}
                      className={cx(
                        'cursor-pointer rounded-2xl border border-dashed border-violet-300/80 bg-[var(--bg-surface)] p-3 transition-colors hover:border-violet-400 dark:border-violet-800/70',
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
                              {tr('待量化：', 'Open: ')}
                              {qNode.open_question}
                            </p>
                          )}
                        </div>
                        <button
                          type="button"
                          aria-label={tr(`编辑定性骨架 ${qNode.label || qNode.id}`, `Edit qualitative node ${qNode.label || qNode.id}`)}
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
        )}

        {/* Right: KPI Sparklines + Causal Mechanism Graph + Single-Factor Range Impact + Charts + Summary Table */}
        <div className="studio-scroll @container min-w-0 flex-1 space-y-5 overflow-y-auto pe-1 pb-6">
          {heroEntry && (
            <div className="grid grid-cols-1 gap-3.5 @[820px]:grid-cols-12">
              {(() => {
                const [, heroOut] = heroEntry;
                const summary = readMetricSummary(heroOut);
                const baseStop = heroSpectrum?.[0];
                const baseCaseStop =
                  heroSpectrum?.find((s) => s.id === 'base' || /base|基准/i.test(s.label)) ?? baseStop;
                let heroDeltaText = summary.deltaText || activeScenarioLabel;
                let heroDeltaPos = summary.deltaPositive;
                if (
                  !summary.deltaText &&
                  typeof summary.val === 'number' &&
                  baseCaseStop &&
                  Math.abs(summary.val - baseCaseStop.value) > 1e-6 &&
                  baseCaseStop.value !== 0
                ) {
                  const pct = ((summary.val - baseCaseStop.value) / Math.abs(baseCaseStop.value)) * 100;
                  heroDeltaPos = pct >= 0;
                  heroDeltaText = `${tr('较基准 ', 'vs Base ')}${pct >= 0 ? '+' : ''}${pct.toFixed(1)}%`;
                }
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
                      currentValue={summary.val}
                      scenarioSpectrum={heroSpectrum}
                      deltaText={heroDeltaText}
                      deltaPositive={heroDeltaPos}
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
              title={tr('多情景对比', 'Scenario Comparison')}
              subtitle={tr('对比不同情景假设下的关键假设与核心产出差异', 'Side-by-side assumption and output deltas across scenarios')}
              exportSlug={`${projectSlug}-${modelId}-compare`}
            >
              <div className="studio-table-region">
                <table className="studio-table">
                  <thead>
                    <tr>
                      <th>{tr('指标 / 假设', 'Metric / Driver')}</th>
                      {compareData.scenarios.map((sc, i) => (
                        <th key={i} data-numeric="true">
                          {sc.label}
                        </th>
                      ))}
                      <th data-numeric="true">{tr('较基准差额', 'Δ vs Base')}</th>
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
              title={tr('核心财务预测', 'Core Financial Trajectory')}
              subtitle={`${activeScenarioLabel}${hasDirtyOverrides ? tr(' · 已调整参数', ' · Modified') : ''}`}
              unitLabel={scaleSuffix(
                primaryChartOutputs[0]?.[1].scale,
                primaryChartOutputs[0]?.[1].currency,
                primaryChartOutputs[0]?.[1].unit,
              )}
              hasForecastSplit={Boolean(actualThrough)}
              badge={hasDirtyOverrides ? { label: tr('参数未保存', 'Unsaved Overrides'), tone: 'pinned' } : undefined}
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
                title={String(viewSpec?.title || `${nodeOut?.label || nodeId} ${tr('构成拆解', 'Bridge')}`)}
                subtitle={String(
                  viewSpec?.subtitle || (periodBridge.period_id ? `${tr('期间：', 'Period: ')}${periodBridge.period_id}` : ''),
                )}
                unitLabel={scaleSuffix(nodeOut?.scale, nodeOut?.currency, nodeOut?.unit)}
                exportSlug={`${projectSlug}-${nodeId}-bridge`}
              >
                <WaterfallBridgeChart
                  start={periodBridge.start}
                  end={periodBridge.end}
                  steps={periodBridge.steps}
                  termLabels={termLabels}
                  endLabel={nodeOut?.label || tr('合计', 'Total')}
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
                  tr('敏感性分析', '2D Sensitivity Matrix'),
              )}
              subtitle={`${tr('目标指标：', 'Target: ')}${runData.outputs[runData.sensitivity.node_id]?.label || runData.sensitivity.node_id}${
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
          <section className="studio-card overflow-hidden">
            <div className="flex items-center justify-between border-b border-[var(--border-hairline)] px-5 py-3.5">
              <h3 className="text-headline-semibold text-text-primary">
                {tr('预测明细表', 'Projection Schedule')}
              </h3>
              <Button
                variant="secondary"
                size="xs"
                icon={<RiCodeSSlashLine className="size-3.5" />}
                onPress={() => setShowFormulas(!showFormulas)}
              >
                {showFormulas ? tr('隐藏公式', 'Hide Formulas') : tr('查看公式', 'Show Formulas')}
              </Button>
            </div>

            <div className="p-4">
              <div className="studio-table-region">
                <table className="studio-table">
                  <thead>
                    <tr>
                      <th>{tr('指标', 'Line Item')}</th>
                      {showFormulas && <th>{tr('计算公式', 'Formula')}</th>}
                      {periods.length > 0 ? (
                        periods.map((p) => (
                          <th key={p} data-numeric="true">
                            {p}
                          </th>
                        ))
                      ) : (
                        <th data-numeric="true">{tr('测算值', 'Value')}</th>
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
                            {summarizeFormulaSpec(runData?.formulas[id], locale)}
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
        title={tr('保存结果快照', 'Pin Model Snapshot')}
        subtitle={tr(
          '保存当前假设与计算结果，便于在研究文稿中稳定引用',
          'Freeze current assumptions and outputs for stable citation inside memos',
        )}
      >
        <div className="space-y-4">
          <div>
            <label className="block text-caption-1-medium text-text-secondary">
              {tr('快照名称', 'Snapshot ID')}
            </label>
            <input
              type="text"
              value={snapshotId}
              onChange={(e) => setSnapshotId(e.target.value)}
              className="mt-1 w-full rounded-xl border border-border-button-default bg-background-secondary-default/50 px-3 py-2 font-mono text-body-2-regular text-text-primary focus:border-accent-500 focus:bg-background-primary-default focus:outline-none focus-visible:ring-2 focus-visible:ring-border-focus-ring/25"
            />
          </div>
          {snapshotId && (
            <div className="rounded-xl bg-background-secondary-default p-3 font-mono text-[11.5px] text-text-secondary">
              {tr('文稿内嵌引用代码：', 'Memo embed directive:')}
              <div className="mt-1 select-all text-accent-600 dark:text-accent-400">
                {`::model-view{ref="snap:${modelId}/${snapshotId}#${heroEntry?.[0] || 'output'}"}`}
              </div>
            </div>
          )}
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="ghost" onPress={() => setPinOpen(false)}>
              {tr('取消', 'Cancel')}
            </Button>
            <Button variant="primary" onPress={handlePinSnapshot}>
              {tr('确认保存', 'Pin Snapshot')}
            </Button>
          </div>
        </div>
      </StudioDialog>

      {/* Inline Assumption Logic & Belief Binding Editor */}
      {editingAssumption && (
        <Suspense fallback={null}>
          <AssumptionEditorDialog
            open={Boolean(editingAssumption)}
            spec={editingAssumption}
            beliefs={beliefs}
            saving={savingModelMeta}
            onClose={() => setEditingAssumption(null)}
            onSave={handleSaveAssumptionMeta}
          />
        </Suspense>
      )}

      {/* Qualitative Skeleton Node Editor */}
      {qualDialogOpen && (
        <Suspense fallback={null}>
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
        </Suspense>
      )}

      {/* Pending Model Revision Sandbox Diff Modal */}
      <StudioDialog
        open={Boolean(activeDiffTarget)}
        onClose={() => setActiveDiffTarget(null)}
        title={
          activeDiffTarget
            ? `${tr('模型结构重构沙盘对比', 'Sandbox Model Diff')} · ${activeDiffTarget.itemTitle}`
            : tr('模型结构重构对比', 'Sandbox Model Diff')
        }
        subtitle={
          activeDiffTarget
            ? tr(`来自探索回合「${activeDiffTarget.roundTitle}」`, `From exploration round "${activeDiffTarget.roundTitle}"`)
            : undefined
        }
        widthClass="max-w-4xl"
      >
        <div className="max-h-[72vh] space-y-4 overflow-y-auto pe-1">
          {diffLoading ? (
            <div className="py-10 text-center text-body-2-regular text-text-tertiary">
              {tr(
                '正在同一份底表数据上对比重构前后的因果结构与核心产出…',
                'Solving baseline and candidate structures on the same data snapshot…',
              )}
            </div>
          ) : diffError ? (
            <div className="rounded-xl border border-rose-200 bg-rose-50/70 px-4 py-3 text-body-2-regular text-rose-700 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-300">
              {tr('沙盘对比失败：', 'Sandbox diff failed: ')}
              {diffError}
            </div>
          ) : diffResult ? (
            <Suspense fallback={null}>
              <ModelDiffPanel
                diff={diffResult}
                changeSummary={activeDiffTarget?.changeSummary}
                labelMap={termLabels}
              />
            </Suspense>
          ) : null}

          <div className="flex justify-end gap-2 border-t border-separator-border/60 pt-3">
            <Button variant="ghost" onPress={() => setActiveDiffTarget(null)}>
              {tr('关闭预览', 'Close')}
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
                {tr('前往探索回合接受或反驳', 'Open Round to Adopt or Rebut')}
              </Button>
            )}
          </div>
        </div>
      </StudioDialog>
    </div>
  );
}
