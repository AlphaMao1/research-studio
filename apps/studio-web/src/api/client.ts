import type {
  AcpSessionSnapshot,
  AcpStatusResult,
  AnnotationIntent,
  AnnotationItem,
  AnnotationStatus,
  AssetEnvelope,
  BeliefItem,
  BeliefKind,
  ConvictionLevel,
  ElasticityRequest,
  EvidenceStatus,
  FocusState,
  InstrumentInfo,
  ModelCompareResult,
  ModelDiffResult,
  ModelRunResult,
  PinnedRef,
  ProjectMeta,
  ProjectShow,
  ResolveMarkdownResult,
  ReviewDecisionInput,
  ReviewResult,
  SensitivityResult,
  TableRowsResponse,
  ThreadDetail,
  ThreadRelationKind,
  ThreadSummary,
  UndoResult,
} from './types';

export class ApiConflictError extends Error {
  status = 412;
  code: string;
  etag: string | null;
  latest: AssetEnvelope | null;
  aid: string | null;
  drifted_paths: string[] | null;

  constructor(payload: {
    code?: string;
    etag?: string | null;
    latest?: AssetEnvelope | null;
    aid?: string | null;
    drifted_paths?: string[] | null;
  }) {
    super(payload.code || 'conflict');
    this.code = payload.code || 'conflict';
    this.etag = payload.etag ?? null;
    this.latest = payload.latest ?? null;
    this.aid = payload.aid ?? null;
    this.drifted_paths = payload.drifted_paths ?? null;
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const headers = new Headers(init?.headers);
  if (init?.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  const res = await fetch(`/api/v1${path}`, { ...init, headers });
  if (res.status === 412) {
    const body = await res.json().catch(() => ({}));
    throw new ApiConflictError({
      code: body?.error?.code,
      etag: body.etag ?? null,
      latest: body.latest ?? null,
      aid: body.aid ?? null,
      drifted_paths: body.drifted_paths ?? null,
    });
  }
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    const code = body?.error?.code || `HTTP_${res.status}`;
    throw new Error(code);
  }
  if (res.status === 204) {
    return undefined as T;
  }
  return res.json() as Promise<T>;
}

async function requestText(path: string, init?: RequestInit): Promise<string> {
  const res = await fetch(`/api/v1${path}`, init);
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body?.error?.code || `HTTP_${res.status}`);
  }
  return res.text();
}

export const studioApi = {
  getDemoStatus: () =>
    request<{ demo_mode: boolean; default_locale: 'en' | 'zh' | null; can_reset: boolean }>('/demo/status'),

  resetDemoSandbox: () =>
    request<{ reset: boolean; projects: ProjectMeta[] }>('/demo/reset', { method: 'POST' }),

  listProjects: () => request<{ projects: ProjectMeta[] }>('/projects'),

  initProject: (payload: {
    slug: string;
    title: string;
    summary?: string;
    primary_entities?: string[];
    tags?: string[];
    stance?: Record<string, unknown>;
  }) => request<AssetEnvelope<ProjectMeta>>('/projects', { method: 'POST', body: JSON.stringify(payload) }),

  getProject: (pid: string, check = false) =>
    request<ProjectShow>(`/projects/${encodeURIComponent(pid)}${check ? '/check' : ''}`),

  getAsset: <T = unknown>(pid: string, aid: string) =>
    request<AssetEnvelope<T>>(`/projects/${encodeURIComponent(pid)}/assets/${aid}`),

  putAsset: <T = unknown>(pid: string, aid: string, content: T, expectedEtag?: string | null) =>
    request<AssetEnvelope<T>>(`/projects/${encodeURIComponent(pid)}/assets/${aid}`, {
      method: 'PUT',
      headers: expectedEtag ? { 'If-Match': expectedEtag } : undefined,
      body: JSON.stringify({ content, expected_etag: expectedEtag ?? undefined }),
    }),

  queryTable: (
    pid: string,
    tid: string,
    body: { filters?: Record<string, unknown>; columns?: string[]; offset?: number; limit?: number } = {},
    layer?: 'base' | 'research',
  ) =>
    request<TableRowsResponse>(
      `/projects/${encodeURIComponent(pid)}/tables/${encodeURIComponent(tid)}/query${layer ? `?layer=${layer}` : ''}`,
      { method: 'POST', body: JSON.stringify(body) },
    ),

  importBaseTable: (
    pid: string,
    payload: {
      table_id: string;
      title?: string;
      query: Record<string, unknown>;
      source_refs?: string[];
    },
  ) =>
    request<AssetEnvelope>(`/projects/${encodeURIComponent(pid)}/tables/import`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  resolveViews: (
    pid: string,
    payload: { doc_slug?: string; markdown?: string },
    signal?: AbortSignal,
  ) =>
    request<ResolveMarkdownResult>(`/projects/${encodeURIComponent(pid)}/views/resolve`, {
      method: 'POST',
      body: JSON.stringify(payload),
      signal,
    }),

  runModel: (
    pid: string,
    mid: string,
    payload: {
      scenario_id?: string;
      overrides?: Record<string, number>;
      waterfall?: string[];
      elasticity?: ElasticityRequest | boolean | null;
      sensitivity?: {
        x: { assumption_id: string; values: number[] };
        y: { assumption_id: string; values: number[] };
        node_id: string;
        period_id?: string | null;
      } | null;
    },
    signal?: AbortSignal,
  ) =>
    request<ModelRunResult>(
      `/projects/${encodeURIComponent(pid)}/models/${encodeURIComponent(mid)}/run`,
      { method: 'POST', body: JSON.stringify(payload), signal },
    ),

  diffModel: (
    pid: string,
    mid: string,
    payload:
      | {
          candidate: Record<string, unknown>;
          scenario_id?: string;
          overrides?: Record<string, number>;
        }
      | {
          round_id: string;
          item_id: string;
          scenario_id?: string;
          overrides?: Record<string, number>;
        },
  ) =>
    request<ModelDiffResult>(
      `/projects/${encodeURIComponent(pid)}/models/${encodeURIComponent(mid)}/diff`,
      { method: 'POST', body: JSON.stringify(payload) },
    ),

  compareModel: (
    pid: string,
    mid: string,
    scenarios: Array<string | { scenario_id: string; overrides?: Record<string, number>; label?: string }>,
    signal?: AbortSignal,
  ) =>
    request<ModelCompareResult>(
      `/projects/${encodeURIComponent(pid)}/models/${encodeURIComponent(mid)}/compare`,
      { method: 'POST', body: JSON.stringify({ scenarios }), signal },
    ),

  pinSnapshot: (
    pid: string,
    mid: string,
    payload: {
      snapshot_id: string;
      scenario_id?: string;
      overrides?: Record<string, number>;
      outputs?: string[];
    },
  ) =>
    request<AssetEnvelope>(
      `/projects/${encodeURIComponent(pid)}/models/${encodeURIComponent(mid)}/snapshots`,
      { method: 'POST', body: JSON.stringify(payload) },
    ),

  sourceFileUrl: (pid: string, sid: string, page?: number) =>
    `/api/v1/projects/${encodeURIComponent(pid)}/sources/${encodeURIComponent(sid)}/file${page ? `#page=${page}` : ''}`,

  // Stage A: Beliefs, Annotations, Live Focus, Handoff Pack & Exploration Threads
  listBeliefs: (pid: string) =>
    request<{ beliefs: BeliefItem[] }>(`/projects/${encodeURIComponent(pid)}/beliefs`),

  createBelief: (
    pid: string,
    payload: {
      belief_id?: string;
      title: string;
      kind: BeliefKind;
      statement: string;
      reasoning?: string;
      falsifier?: string;
      conviction?: ConvictionLevel | null;
      evidence_status?: EvidenceStatus;
      source_refs?: string[];
      linked_targets?: string[];
    },
  ) =>
    request<BeliefItem>(`/projects/${encodeURIComponent(pid)}/beliefs`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateBelief: (
    pid: string,
    bid: string,
    payload: Partial<{
      title: string;
      kind: BeliefKind;
      statement: string;
      reasoning: string;
      falsifier: string;
      conviction: ConvictionLevel | null;
      evidence_status: EvidenceStatus;
      source_refs: Array<string | Record<string, unknown>>;
      linked_targets: string[];
    }>,
    expectedEtag?: string | null,
  ) =>
    request<BeliefItem>(`/projects/${encodeURIComponent(pid)}/beliefs/${encodeURIComponent(bid)}`, {
      method: 'PUT',
      headers: expectedEtag ? { 'If-Match': expectedEtag } : undefined,
      body: JSON.stringify({ ...payload, expected_etag: expectedEtag ?? undefined }),
    }),

  deleteBelief: (pid: string, bid: string, expectedEtag?: string | null) =>
    request<void>(`/projects/${encodeURIComponent(pid)}/beliefs/${encodeURIComponent(bid)}`, {
      method: 'DELETE',
      headers: expectedEtag ? { 'If-Match': expectedEtag } : undefined,
    }),

  reviseBelief: (
    pid: string,
    bid: string,
    payload: {
      new_belief_id: string;
      title?: string;
      kind?: BeliefKind;
      statement: string;
      reasoning?: string;
      falsifier?: string;
      conviction?: ConvictionLevel | null;
      evidence_status?: EvidenceStatus;
      revision_note?: string;
    },
    expectedEtag?: string | null,
  ) =>
    request<BeliefItem>(
      `/projects/${encodeURIComponent(pid)}/beliefs/${encodeURIComponent(bid)}/revise`,
      {
        method: 'POST',
        headers: expectedEtag ? { 'If-Match': expectedEtag } : undefined,
        body: JSON.stringify({ ...payload, expected_etag: expectedEtag ?? undefined }),
      },
    ),

  listAnnotations: (pid: string, params?: { status?: AnnotationStatus; target_uri?: string }) => {
    const qs = new URLSearchParams();
    if (params?.status) qs.set('status', params.status);
    if (params?.target_uri) qs.set('target_uri', params.target_uri);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return request<{ annotations: AnnotationItem[] }>(
      `/projects/${encodeURIComponent(pid)}/annotations${suffix}`,
    );
  },

  createAnnotation: (
    pid: string,
    payload: {
      target_uri?: string;
      target_label?: string;
      quote?: string;
      body: string;
      intent?: AnnotationIntent;
    },
  ) =>
    request<AnnotationItem>(`/projects/${encodeURIComponent(pid)}/annotations`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateAnnotation: (
    pid: string,
    aid: string,
    payload: Partial<{
      body: string;
      intent: AnnotationIntent;
      status: AnnotationStatus;
      quote: string;
    }>,
    expectedEtag?: string | null,
  ) =>
    request<AnnotationItem>(
      `/projects/${encodeURIComponent(pid)}/annotations/${encodeURIComponent(aid)}`,
      {
        method: 'PUT',
        headers: expectedEtag ? { 'If-Match': expectedEtag } : undefined,
        body: JSON.stringify({ ...payload, expected_etag: expectedEtag ?? undefined }),
      },
    ),

  deleteAnnotation: (pid: string, aid: string, expectedEtag?: string | null) =>
    request<void>(`/projects/${encodeURIComponent(pid)}/annotations/${encodeURIComponent(aid)}`, {
      method: 'DELETE',
      headers: expectedEtag ? { 'If-Match': expectedEtag } : undefined,
    }),

  getFocus: (pid: string) => request<FocusState>(`/projects/${encodeURIComponent(pid)}/focus`),

  setFocus: (
    pid: string,
    payload: Partial<{
      active_surface: string | null;
      active_target: string | null;
      pinned_refs: Array<string | PinnedRef>;
      user_note: string;
    }>,
  ) =>
    request<FocusState>(`/projects/${encodeURIComponent(pid)}/focus`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),

  clearFocus: (pid: string) =>
    request<FocusState>(`/projects/${encodeURIComponent(pid)}/focus/clear`, { method: 'POST' }),

  getHandoffPack: (pid: string) =>
    requestText(`/projects/${encodeURIComponent(pid)}/handoff-pack`),

  listThreads: (pid: string) =>
    request<{ threads: ThreadSummary[] }>(`/projects/${encodeURIComponent(pid)}/threads`),

  openThread: (
    pid: string,
    payload: {
      round_id?: string;
      title: string;
      question: string;
      relation_kind?: ThreadRelationKind;
      parent_uris?: string[];
    },
  ) =>
    request<ThreadDetail>(`/projects/${encodeURIComponent(pid)}/threads`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  getThread: (pid: string, rid: string) =>
    request<ThreadDetail>(`/projects/${encodeURIComponent(pid)}/threads/${encodeURIComponent(rid)}`),

  reviewThread: (
    pid: string,
    rid: string,
    payload: {
      promote_id: string;
      proposal_etag: string;
      decisions: ReviewDecisionInput[];
      force?: boolean;
    },
  ) =>
    request<ReviewResult>(
      `/projects/${encodeURIComponent(pid)}/threads/${encodeURIComponent(rid)}/review`,
      { method: 'POST', body: JSON.stringify(payload) },
    ),

  archiveThread: (pid: string, rid: string) =>
    request<ThreadDetail>(
      `/projects/${encodeURIComponent(pid)}/threads/${encodeURIComponent(rid)}/archive`,
      { method: 'POST' },
    ),

  undoThread: (pid: string, rid: string, promoteId: string) =>
    request<UndoResult>(
      `/projects/${encodeURIComponent(pid)}/threads/${encodeURIComponent(rid)}/undo`,
      { method: 'POST', body: JSON.stringify({ promote_id: promoteId }) },
    ),

  // Stage 1 Market Data Endpoints
  catalog: () => request<Record<string, unknown>>('/data/catalog'),

  searchInstruments: (q: string) =>
    request<{ instruments: InstrumentInfo[] }>(`/data/instruments?q=${encodeURIComponent(q)}`),

  queryMarketData: (body: Record<string, unknown>) =>
    request<Record<string, unknown>>('/data/query', { method: 'POST', body: JSON.stringify(body) }),

  fetchMarketData: (body: Record<string, unknown>) =>
    request<Record<string, unknown>>('/data/fetch', { method: 'POST', body: JSON.stringify(body) }),

  listFilings: (body: Record<string, unknown>) =>
    request<Record<string, unknown>>('/data/filings/list', { method: 'POST', body: JSON.stringify(body) }),

  cacheFiling: (instrument_id: string, release_id: string) =>
    request<{ release_id: string; library_sha256: string; library_path: string }>('/data/filings/cache', {
      method: 'POST',
      body: JSON.stringify({ instrument_id, release_id }),
    }),

  // Native ACP Agent Bridge (loopback-only)
  getAcpStatus: (pid?: string) =>
    request<AcpStatusResult>(`/acp/status${pid ? `?pid=${encodeURIComponent(pid)}` : ''}`),

  createAcpSession: (payload: { pid: string; agent_id?: string | null; force_new?: boolean }) =>
    request<AcpSessionSnapshot>('/acp/sessions', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  getAcpSession: (sessionId: string) =>
    request<AcpSessionSnapshot>(`/acp/sessions/${encodeURIComponent(sessionId)}`),

  sendAcpPrompt: (
    sessionId: string,
    payload: { prompt: string; include_focus?: boolean; locale?: 'zh' | 'en' },
  ) =>
    request<{ accepted: boolean; assistant_id: string }>(
      `/acp/sessions/${encodeURIComponent(sessionId)}/prompt`,
      { method: 'POST', body: JSON.stringify(payload) },
    ),

  cancelAcpSession: (sessionId: string) =>
    request<{ cancelled: boolean }>(`/acp/sessions/${encodeURIComponent(sessionId)}/cancel`, {
      method: 'POST',
    }),

  respondAcpPermission: (sessionId: string, requestId: string, optionId: string) =>
    request<{ resolved: boolean }>(
      `/acp/sessions/${encodeURIComponent(sessionId)}/permission`,
      { method: 'POST', body: JSON.stringify({ request_id: requestId, option_id: optionId }) },
    ),

  closeAcpSession: (sessionId: string) =>
    request<{ closed: boolean }>(`/acp/sessions/${encodeURIComponent(sessionId)}`, {
      method: 'DELETE',
    }),
};

export type { SensitivityResult };
