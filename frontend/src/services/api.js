import axios from 'axios';

const API_BASE = (import.meta.env.VITE_API_URL || '').trim().replace(/\/+$/, '');
export const apiUrl = (path = '') => `${API_BASE}${path.startsWith('/') ? path : `/${path}`}`;

const api = axios.create({
  baseURL: apiUrl('/api/v1'),
  withCredentials: true,
  headers: { 'X-Requested-With': 'brightlook' }, // CSRF guard header required by the API
});

const GET_CACHE_TTL_MS = 20_000;
const getCache = new Map();
const inflightGets = new Map();
export const clearApiCache = () => { getCache.clear(); inflightGets.clear(); };

const rawGet = api.get.bind(api);
api.get = (url, config) => {
  if (config?.skipCache || config?.responseType) return rawGet(url, config);
  const key = config?.params ? `${url}?${JSON.stringify(config.params)}` : url;
  const cached = getCache.get(key);
  if (cached && cached.expiresAt > Date.now()) {
    return Promise.resolve(cached.response);
  }
  if (inflightGets.has(key)) return inflightGets.get(key);
  const req = rawGet(url, config)
    .then((res) => {
      getCache.set(key, { response: res, expiresAt: Date.now() + GET_CACHE_TTL_MS });
      return res;
    })
    .finally(() => inflightGets.delete(key));
  inflightGets.set(key, req);
  return req;
};

for (const method of ['post', 'put', 'patch', 'delete']) {
  const orig = api[method].bind(api);
  api[method] = (...args) => {
    clearApiCache();
    return orig(...args);
  };
}

let refreshing = null;
api.interceptors.response.use(
  (res) => res,
  async (error) => {
    const original = error.config;
    const isAuthCall = original?.url?.startsWith('/auth/');
    if (error.response?.status === 401 && original && !original._retry && !isAuthCall) {
      original._retry = true;
      refreshing ||= api.post('/auth/refresh').finally(() => { refreshing = null; });
      try {
        await refreshing;
        return api(original);
      } catch {
        window.dispatchEvent(new Event('auth:expired'));
      }
    }
    return Promise.reject(error);
  },
);

export const errorMessage = (error) => {
  const data = error?.response?.data;
  if (data?.errors?.length) return data.errors.map((e) => (e.field ? `${e.field}: ${e.message}` : e.message)).join('; ');
  return data?.message || error?.message || 'Something went wrong';
};

/** Build multipart FormData: arrays/objects become JSON strings, File lists are appended per field. */
export function toFormData(fields = {}, files = {}) {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) {
    if (v === undefined || v === null || v === '') continue;
    fd.append(k, typeof v === 'object' ? JSON.stringify(v) : String(v));
  }
  for (const [k, list] of Object.entries(files)) {
    for (const f of [].concat(list ?? [])) if (f) fd.append(k, f);
  }
  return fd;
}

export const fileUrl = (id, download = false, directUrl = null) => {
  if (directUrl && !download) return directUrl;
  return id ? apiUrl(`/api/v1/files/${id}${download ? '?download=1' : ''}`) : null;
};
export const unwrap = (promise) => promise.then((r) => ({ data: r.data.data, meta: r.data.meta }));
export default api;
