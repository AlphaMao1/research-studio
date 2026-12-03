import {
  lazy,
  Suspense,
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  RiAddLine,
  RiEditLine,
  RiEqualizer2Line,
  RiGitBranchLine,
  RiPushpinLine,
  RiRestartLine,
  RiSparkling2Line,
} from '@remixicon/react';
import { cx } from '@/utils/cx';
import { ApiConflictError, studioApi } from '../api/client';
import type {
  AssumptionSpec,
  BeliefItem,
  ElasticityItem,
  ModelCompareResult,
  ModelDiffResult,
  ModelFormulaNode,
  ModelRunResult,
  ProjectShow,
  ThreadSummary,
} from '../api/types';
import { useI18n } from '../lib/i18n';
import {
  deriveHeroSpectrum,
  deriveModelView,
  extractEnrichmentSpec,
  shortScenarioLabel,
  type PendingModelRevision,
} from '../lib/modelView';
import { buildRsUri, friendlyErrorMessage } from '../lib/rsLinks';
import { AssumptionCard } from '../components/model/lab/AssumptionCard';
import { PinSnapshotDialog, SandboxDiffDialog } from '../components/model/lab/ModelLabDialogs';
import { ModelLabRightStage } from '../components/model/lab/ModelLabRightStage';
import { Button, SegmentedControl, useStudioToast } from '../components/ui';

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
  const models = useMemo(() => {
    const list = modelAssets.filter((a) => a.kind === 'model');
    return [...list].sort((a, b) => {
      const aOpt = a.aid.includes('option_pricing') ? 1 : 0;
      const bOpt = b.aid.includes('option_pricing') ? 1 : 0;
      return aOpt - bOpt;
    });
  }, [modelAssets]);

  const optionModelId = useMemo(
    () =>
      models
        .map((m) => m.aid.split('/')[1])
        .find((id) => id === 'human_option_pricing' || /option/i.test(id)) ?? null,
    [models],
  );

  const coreModelId = useMemo(
    () =>
      models
        .map((m) => m.aid.split('/')[1])
        .find((id) => id !== optionModelId) ?? null,
    [models, optionModelId],
  );

  const shortModelLayerLabel = useCallback(
    (id: string, title?: string | null) => {
      if (id === 'human_option_pricing' || /option_pricing/i.test(id)) {
        return tr('② 期权定价决策', '② Option Pricing');
      }
      if (id === 'operating_cash_valuation' && optionModelId) {
        return tr('① 三表基本盘', '① 3-Statement Core');
      }
      if (title) {
        const head = title.split(/[：:·]/)[0]?.trim();
        if (head && head.length <= 16) return head;
        return title.length > 16 ? `${title.slice(0, 15)}…` : title;
      }
      return id;
    },
    [optionModelId, tr],
  );

  const [modelId, setModelId] = useState('');
  const [scenarioId, setScenarioId] = useState('base');
  const [overrides, setOverrides] = useState<Record<string, number>>({});
  const deferredOverrides = useDeferredValue(overrides);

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
  const runDataViewsRef = useRef<{ modelId: string; views: Array<Record<string, unknown>> } | null>(
    null,
  );

  const selectModel = useCallback((nextId: string) => {
    setModelId(nextId);
    setScenarioId('base');
    setOverrides({});
    setSelectedGraphNodeId(null);
    setElasticityTargetId('');
    setElasticityPeriodId('');
  }, []);

  useEffect(() => {
    const ids = models.map((m) => m.aid.split('/')[1]);
    if (externalModelId && ids.includes(externalModelId)) {
      setModelId(externalModelId);
      return;
    }
    if (!modelId || !ids.includes(modelId)) {
      selectModel(ids[0] || '');
    }
  }, [models, modelId, externalModelId, selectModel]);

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

  useEffect(() => {
    if (!modelId || !candidateRoundIdsKey) {
      setPendingRevisions([]);
      return;
    }
    const roundIds = candidateRoundIdsKey.split('|').map((entry) => entry.split(':')[0]);
    let cancelled = false;
    Promise.all(roundIds.map((rid) => studioApi.getThread(projectSlug, rid).catch(() => null))).then(
      (details) => {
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
      },
    );
    return () => {
      cancelled = true;
    };
  }, [projectSlug, modelId, candidateRoundIdsKey, tr]);

  const preloadedViews = useMemo(() => {
    const rawViews = modelSpecsById?.[modelId]?.views;
    return Array.isArray(rawViews) ? (rawViews as Array<Record<string, unknown>>) : undefined;
  }, [modelSpecsById, modelId]);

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
            overrides: deferredOverrides,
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
                overrides: deferredOverrides,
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
  }, [projectSlug, modelId, scenarioId, deferredOverrides, syncTick, preloadedViews]);

  useEffect(() => {
    if (!modelId) return;
    const seq = ++elastSeqRef.current;
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      setElasticityLoading(true);
      try {
        const elasticityParam = elasticityTargetId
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
            overrides: deferredOverrides,
            elasticity: elasticityParam,
          },
          controller.signal,
        );
        if (seq !== elastSeqRef.current) return;
        setRunData((prev) =>
          prev && prev.model_id === modelId
            ? {
                ...prev,
                elasticity: res.elasticity ?? null,
                belief_alerts: res.belief_alerts ?? prev.belief_alerts,
              }
            : res,
        );
      } catch {
      } finally {
        if (seq === elastSeqRef.current) setElasticityLoading(false);
      }
    }, 220);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [
    projectSlug,
    modelId,
    scenarioId,
    deferredOverrides,
    elasticityTargetId,
    elasticityPeriodId,
    syncTick,
  ]);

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
    return () => controller.abort();
  }, [projectSlug, modelId, scenariosForModel, scenarioTitles, syncTick, locale]);

  useEffect(() => {
    if (!compareMode || !modelId || scenariosForModel.length < 2) {
      setCompareData(null);
      return;
    }
    const cases: Array<
      string | { scenario_id: string; overrides?: Record<string, number>; label?: string }
    > = scenariosForModel.slice(0, 4).map((sid) => ({
      scenario_id: sid,
      label: scenarioTitles[sid] || shortScenarioLabel(sid, undefined, locale),
    }));
    if (Object.keys(deferredOverrides).length > 0) {
      cases.push({
        scenario_id: scenarioId,
        overrides: deferredOverrides,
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
  }, [
    compareMode,
    projectSlug,
    modelId,
    scenariosForModel,
    scenarioId,
    deferredOverrides,
    scenarioTitles,
    syncTick,
    locale,
    tr,
  ]);

  const handleOverrideChange = useCallback((assumptionId: string, next: number) => {
    setOverrides((prev) => ({ ...prev, [assumptionId]: next }));
  }, []);

  const handleToggleNote = useCallback((assumptionId: string) => {
    setExpandedNotes((prev) => ({ ...prev, [assumptionId]: !prev[assumptionId] }));
  }, []);

  const handleToggleFormulas = useCallback(() => {
    setShowFormulas((v) => !v);
  }, []);

  const handleChangeElasticityTarget = useCallback((nid: string, pid: string) => {
    setElasticityTargetId(nid);
    setElasticityPeriodId(pid);
  }, []);

  const handleEditQualitativeById = useCallback(
    (nid: string) => {
      const node = runData?.formulas[nid];
      if (node) {
        setEditingQualNode(node);
        setQualDialogOpen(true);
      }
    },
    [runData?.formulas],
  );

  const handleEditAssumptionById = useCallback(
    (aid: string) => {
      const spec = runData?.assumption_specs[aid];
      if (spec) setEditingAssumption(spec);
    },
    [runData?.assumption_specs],
  );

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
        const updated: Record<string, unknown> = { ...item, stance_kind: patch.stance_kind };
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
        return {
          ...doc,
          nodes: exists ? nodes.map((n) => (n.id === payload.id ? nextNode : n)) : [...nodes, nextNode],
        };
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

  const derived = useMemo(() => deriveModelView(runData), [runData]);

  const heroSpectrum = useMemo(
    () =>
      deriveHeroSpectrum(
        derived.heroEntry,
        spectrumCompare,
        derived.firstForecastPeriod || derived.focusPeriod,
      ),
    [derived.heroEntry, spectrumCompare, derived.firstForecastPeriod, derived.focusPeriod],
  );

  const hasDirtyOverrides = Object.keys(overrides).length > 0;
  const activeScenarioLabel = scenarioTitles[scenarioId] || shortScenarioLabel(scenarioId, undefined, locale);

  const availableAffects = useMemo(
    () => [
      ...derived.assumptionList.map((a) => ({ id: a.id, label: `${tr('假设', 'Assumption')} · ${a.label}` })),
      ...Object.values(runData?.formulas ?? {})
        .filter((n) => n.chart_role !== 'hidden')
        .map((n) => ({ id: n.id, label: `${tr('节点', 'Node')} · ${n.label || n.id}` })),
    ],
    [derived.assumptionList, runData?.formulas, tr],
  );

  const availableUpstream = useMemo(
    () =>
      (runData?.graph?.nodes ?? [])
        .filter((n) => !n.hidden)
        .map((n) => ({ id: n.id, label: n.label })),
    [runData?.graph],
  );

  const handleVerifyFragileAssumption = useCallback(
    (item: ElasticityItem) => {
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
    },
    [projectSlug, modelId, runData?.assumption_specs, tr, onPinToFocus, onAnnotateTarget],
  );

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
              ? tr(`展开假设 (${derived.assumptionList.length})`, `Drivers (${derived.assumptionList.length})`)
              : tr('收起假设栏', 'Hide Drivers')}
          </Button>
          {models.length >= 2 && models.length <= 4 ? (
            <SegmentedControl
              ariaLabel={tr('切换模型层', 'Switch model layer')}
              size="sm"
              value={modelId}
              onChange={(next) => selectModel(next)}
              options={models.map((m) => {
                const id = m.aid.split('/')[1];
                return {
                  id,
                  label: shortModelLayerLabel(id, m.title),
                };
              })}
            />
          ) : models.length > 4 ? (
            <>
              <label htmlFor="studio-model-select" className="sr-only">
                {tr('选择模型', 'Select model')}
              </label>
              <select
                id="studio-model-select"
                name="model_id"
                value={modelId}
                onChange={(e) => selectModel(e.target.value)}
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
          ) : null}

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
        {!railCollapsed && (
          <div className="studio-scroll w-[338px] shrink-0 overflow-y-auto rounded-2xl border border-[var(--border-card)] bg-[var(--bg-well)]/75 p-2.5">
            <div className="flex items-center justify-between px-2 pt-1 pb-2.5">
              <span className="text-[11px] font-semibold tracking-wider uppercase text-text-tertiary">
                {tr(
                  `关键假设 (${derived.assumptionList.length})`,
                  `Key Assumptions (${derived.assumptionList.length})`,
                )}
              </span>
              <div className="flex items-center gap-1.5">
                {derived.highBeliefAlerts.length > 0 && (
                  <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10.5px] font-semibold text-amber-800 dark:bg-amber-950/80 dark:text-amber-300">
                    {tr(
                      `${derived.highBeliefAlerts.length} 项判断预警`,
                      `${derived.highBeliefAlerts.length} alerts`,
                    )}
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

              {derived.assumptionList.map((spec) => {
                const baseVal = runData?.assumptions[spec.id] ?? spec.default_value ?? 0;
                const currentVal = overrides[spec.id] ?? baseVal;
                return (
                  <AssumptionCard
                    key={spec.id}
                    projectSlug={projectSlug}
                    modelId={modelId}
                    spec={spec}
                    baseVal={baseVal}
                    currentVal={currentVal}
                    isOverridden={Object.prototype.hasOwnProperty.call(overrides, spec.id)}
                    isHighlighted={
                      highlightedAssumptionId === spec.id || selectedGraphNodeId === spec.id
                    }
                    isFragile={derived.fragileAssumptionIds.has(spec.id)}
                    noteExpanded={Boolean(expandedNotes[spec.id])}
                    alerts={derived.alertsByAssumption.get(spec.id) ?? []}
                    beliefsById={beliefsById}
                    onOverrideChange={handleOverrideChange}
                    onToggleNote={handleToggleNote}
                    onEdit={setEditingAssumption}
                    onPinToFocus={onPinToFocus}
                    onAnnotateTarget={onAnnotateTarget}
                    onNavigateRsUri={onNavigateRsUri}
                    onOpenSourceRef={onOpenSourceRef}
                  />
                );
              })}

              {/* Qualitative Skeleton Nodes Section */}
              <div className="pt-2">
                <div className="flex items-center justify-between px-2 pb-1.5">
                  <span className="text-caption-1-semibold text-text-secondary">
                    {tr(
                      `定性因果骨架 (${derived.qualitativeNodes.length})`,
                      `Qualitative Skeleton (${derived.qualitativeNodes.length})`,
                    )}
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

                {derived.qualitativeNodes.length === 0 ? (
                  <div className="rounded-2xl border border-dashed border-[var(--border-card)] px-3.5 py-3 text-caption-2-regular leading-relaxed text-text-tertiary">
                    {tr(
                      '尚未添加定性骨架。研究早期可先放入尚未量化的竞争约束或行业变量，不影响数值推演。',
                      'No qualitative nodes yet. Map unquantified competitive constraints or structural risks without blocking numeric solve.',
                    )}
                  </div>
                ) : (
                  <div className="space-y-2">
                    {derived.qualitativeNodes.map((qNode) => (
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
                            aria-label={tr(
                              `编辑定性骨架 ${qNode.label || qNode.id}`,
                              `Edit qualitative node ${qNode.label || qNode.id}`,
                            )}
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

        <ModelLabRightStage
          projectSlug={projectSlug}
          modelId={modelId}
          coreModelId={coreModelId}
          optionModelId={optionModelId}
          runData={runData}
          overrides={overrides}
          derived={derived}
          heroSpectrum={heroSpectrum}
          activeScenarioLabel={activeScenarioLabel}
          hasDirtyOverrides={hasDirtyOverrides}
          beliefsById={beliefsById}
          selectedGraphNodeId={selectedGraphNodeId}
          elasticityLoading={elasticityLoading}
          elasticityTargetId={elasticityTargetId}
          elasticityPeriodId={elasticityPeriodId}
          compareMode={compareMode}
          compareData={compareData}
          showFormulas={showFormulas}
          onSelectModel={selectModel}
          onOverrideChange={handleOverrideChange}
          onSelectGraphNode={setSelectedGraphNodeId}
          onToggleFormulas={handleToggleFormulas}
          onChangeElasticityTarget={handleChangeElasticityTarget}
          onVerifyFragileAssumption={handleVerifyFragileAssumption}
          onEditQualitativeNode={handleEditQualitativeById}
          onEditAssumption={handleEditAssumptionById}
          onPinToFocus={onPinToFocus}
          onAnnotateTarget={onAnnotateTarget}
          onNavigateRsUri={onNavigateRsUri}
        />
      </div>

      <PinSnapshotDialog
        open={pinOpen}
        modelId={modelId}
        heroOutputId={derived.heroEntry?.[0]}
        snapshotId={snapshotId}
        onChangeSnapshotId={setSnapshotId}
        onClose={() => setPinOpen(false)}
        onConfirm={handlePinSnapshot}
      />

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

      <SandboxDiffDialog
        target={activeDiffTarget}
        loading={diffLoading}
        error={diffError}
        diff={diffResult}
        termLabels={derived.termLabels}
        onClose={() => setActiveDiffTarget(null)}
        onOpenThread={onOpenThread}
      />
    </div>
  );
}
