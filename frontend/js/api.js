/**
 * ExamFlow Centralized API Client (Fetch API + XHR Upload Progress + Authenticated Blob Loader)
 */
const API_BASE = window.EXAMFLOW_API_BASE || '/api';

const AuthStore = {
  getToken() { return localStorage.getItem('examflow_token'); },
  setToken(token) { localStorage.setItem('examflow_token', token); },
  getUser() {
    try { return JSON.parse(localStorage.getItem('examflow_user') || 'null'); }
    catch { return null; }
  },
  setUser(user) { localStorage.setItem('examflow_user', JSON.stringify(user)); },
  clear() {
    localStorage.removeItem('examflow_token');
    localStorage.removeItem('examflow_user');
  },
};

async function apiRequest(path, options = {}) {
  const headers = new Headers(options.headers || {});
  const token = AuthStore.getToken();
  if (token) headers.set('Authorization', `Bearer ${token}`);
  if (options.body && !(options.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const res = await fetch(`${API_BASE}${path}`, {
    ...options,
    headers,
  });

  if (res.status === 401 && !path.startsWith('/auth/login')) {
    AuthStore.clear();
    if (!window.location.pathname.endsWith('login.html')) {
      window.location.href = '/pages/login.html';
    }
    throw new Error('Session expired. Please sign in again.');
  }

  let data = null;
  const ct = res.headers.get('content-type') || '';
  if (ct.includes('application/json')) {
    data = await res.json();
  } else {
    data = await res.text();
  }

  if (!res.ok) {
    const detail = (data && data.detail)
      ? (typeof data.detail === 'string' ? data.detail : JSON.stringify(data.detail))
      : `Request failed (${res.status})`;
    throw new Error(detail);
  }
  return data;
}

const api = {
  get: (path) => apiRequest(path, { method: 'GET' }),
  post: (path, body) => apiRequest(path, { method: 'POST', body: body !== undefined ? JSON.stringify(body) : undefined }),
  patch: (path, body) => apiRequest(path, { method: 'PATCH', body: JSON.stringify(body) }),
  put: (path, body) => apiRequest(path, { method: 'PUT', body: JSON.stringify(body) }),
  del: (path) => apiRequest(path, { method: 'DELETE' }),

  uploadWithProgress(path, formData, onProgress) {
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open('POST', `${API_BASE}${path}`);
      const token = AuthStore.getToken();
      if (token) xhr.setRequestHeader('Authorization', `Bearer ${token}`);

      xhr.upload.onprogress = (evt) => {
        if (evt.lengthComputable && typeof onProgress === 'function') {
          onProgress(Math.round((evt.loaded / evt.total) * 100));
        }
      };
      xhr.onload = () => {
        try {
          const parsed = JSON.parse(xhr.responseText || '{}');
          if (xhr.status >= 200 && xhr.status < 300) resolve(parsed);
          else reject(new Error(parsed.detail || `Upload failed (${xhr.status})`));
        } catch {
          reject(new Error(`Upload failed (${xhr.status})`));
        }
      };
      xhr.onerror = () => reject(new Error('Network error during file upload.'));
      xhr.send(formData);
    });
  },

  async fetchProtectedBlob(path) {
    const token = AuthStore.getToken();
    const res = await fetch(`${API_BASE}${path}`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!res.ok) {
      let msg = `Unable to load protected file (${res.status}).`;
      try {
        const errData = await res.json();
        if (errData && errData.detail) msg = errData.detail;
      } catch {}
      throw new Error(msg);
    }
    return await res.blob();
  },

  async fetchProtectedObjectUrl(path) {
    const blob = await this.fetchProtectedBlob(path);
    return URL.createObjectURL(blob);
  },
};
