import type {
  AssetEnvelope,
  InstrumentInfo,
  ModelCompareResult,
  ModelRunResult,
  ProjectMeta,
  ProjectShow,
  ResolveMarkdownResult,
  SensitivityResult,
  TableRowsResponse,
} from './types';

export class ApiConflictError extends Error {
  status = 412;
  etag: string | null;
  latest: AssetEnvelope | null;

  constructor(etag: string | null, latest: AssetEnvelope | null) {
    super('磁盘文件已被外部 Agent 或其他窗口更新（ETag 冲突）');
    this.etag = etag;
    this.latest = latest;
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
    throw new ApiConflictError(body.etag ?? null, body.latest ?? null);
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

export const studioApi = {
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

  resolveViews: (pid: string, payload: { doc_slug?: string; markdown?: string }) =>
    request<ResolveMarkdownResult>(`/projects/${encodeURIComponent(pid)}/views/resolve`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  runModel: (
    pid: string,
    mid: string,
    payload: {
      scenario_id?: string;
      overrides?: Record<string, number>;
      waterfall?: string[];
      sensitivity?: {
        x: { assumption_id: string; values: number[] };
        y: { assumption_id: string; values: number[] };
        node_id: string;
        period_id?: string | null;
      } | null;
    },
  ) =>
    request<ModelRunResult>(
      `/projects/${encodeURIComponent(pid)}/models/${encodeURIComponent(mid)}/run`,
      { method: 'POST', body: JSON.stringify(payload) },
    ),

  compareModel: (
    pid: string,
    mid: string,
    scenarios: Array<string | { scenario_id: string; overrides?: Record<string, number>; label?: string }>,
  ) =>
    request<ModelCompareResult>(
      `/projects/${encodeURIComponent(pid)}/models/${encodeURIComponent(mid)}/compare`,
      { method: 'POST', body: JSON.stringify({ scenarios }) },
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
};

export type { SensitivityResult };
