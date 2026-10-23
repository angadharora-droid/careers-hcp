const API = import.meta.env.VITE_API_URL || '/api';

/* One client per signed-in area. The HR panel and its /admin site keep separate
   sessions under separate storage keys, so signing in or out of one never
   touches the other — an HR admin who is also the site admin holds both. */
function createClient({ tokenKey, userKey }) {
  let unauthorizedHandler = null;
  const getToken = () => localStorage.getItem(tokenKey);
  const clearSession = () => {
    localStorage.removeItem(tokenKey);
    localStorage.removeItem(userKey);
  };

  async function request(path, { method = 'GET', body, form } = {}) {
    const token = getToken();
    const res = await fetch(`${API}${path}`, {
      method,
      headers: {
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: form || (body !== undefined ? JSON.stringify(body) : undefined),
    });

    // Any 401 outside the login calls themselves drops the session back to the login screen.
    if (res.status === 401 && !path.startsWith('/auth/login') && !path.startsWith('/auth/sso')) {
      clearSession();
      if (unauthorizedHandler) unauthorizedHandler();
      throw new Error('Session expired — please sign in again');
    }

    let data = null;
    try { data = await res.json(); } catch { /* non-JSON body */ }
    if (!res.ok) throw new Error((data && data.error) || res.statusText || 'Request failed');
    return data;
  }

  return {
    getToken,
    clearSession,
    setUnauthorizedHandler: (fn) => { unauthorizedHandler = fn; },
    storeSession: (token, user) => {
      localStorage.setItem(tokenKey, token);
      localStorage.setItem(userKey, JSON.stringify(user));
    },
    storedUser: () => {
      try { return JSON.parse(localStorage.getItem(userKey)); } catch { return null; }
    },
    api: {
      get: (path) => request(path),
      post: (path, body) => request(path, { method: 'POST', body }),
      patch: (path, body) => request(path, { method: 'PATCH', body }),
      del: (path) => request(path, { method: 'DELETE' }),
    },
    // The HRMS employee export (.xlsx). The server parses and stages it; nothing
    // is merged into the register. Resolves to { report, summary }.
    uploadEmployeeReport: (file) => {
      const fd = new FormData();
      fd.append('file', file);
      return request('/employee-reports', { method: 'POST', form: fd });
    },
  };
}

export const hrClient = createClient({ tokenKey: 'hr_token', userKey: 'hr_user' });
export const adminClient = createClient({ tokenKey: 'admin_token', userKey: 'admin_user' });

// The HR panel's own pages import these directly.
export const {
  api, getToken, storeSession, clearSession, storedUser, setUnauthorizedHandler,
} = hrClient;

// Attach documents HR received directly (e.g. a re-sent CV) to an application.
// multipart/form-data, so it bypasses the JSON `request` helper.
export async function uploadDocuments(applicationId, files) {
  const fd = new FormData();
  files.forEach((f) => fd.append('documents', f));
  const res = await fetch(`${API}/applications/${applicationId}/documents`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${getToken()}` },
    body: fd,
  });
  let data = null;
  try { data = await res.json(); } catch { /* empty */ }
  if (!res.ok) throw new Error((data && data.error) || 'Upload failed');
  return data;
}

// Uploaded documents need the Authorization header, so fetch as a blob and
// hand the browser an object URL instead of a plain <a href>.
export async function downloadDocument(filename, originalName) {
  const res = await fetch(`${API}/files/${encodeURIComponent(filename)}`, {
    headers: { Authorization: `Bearer ${getToken()}` },
  });
  if (!res.ok) {
    let msg = res.statusText || 'Download failed';
    try { msg = (await res.json()).error || msg; } catch { /* binary/empty */ }
    throw new Error(msg);
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = originalName || filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

// In-browser preview for uploaded documents (PDF and images render natively in
// a tab). Fetch as a blob so the Authorization header goes along, then open the
// object URL. Falls back to a download if the pop-up is blocked.
export async function previewDocument(filename, originalName) {
  const res = await fetch(`${API}/files/${encodeURIComponent(filename)}`, {
    headers: { Authorization: `Bearer ${getToken()}` },
  });
  if (!res.ok) {
    let msg = res.statusText || 'Preview failed';
    try { msg = (await res.json()).error || msg; } catch { /* binary/empty */ }
    throw new Error(msg);
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const win = window.open(url, '_blank');
  if (!win) {
    const a = document.createElement('a');
    a.href = url;
    a.download = originalName || filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
  }
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

// Offer letter is auth-protected HTML — fetch as a blob and open it in a new tab
// (where HR can review and Print / Save-as-PDF). Falls back to a download if the
// pop-up is blocked.
export async function openOfferLetter(applicationId) {
  const res = await fetch(`${API}/applications/${applicationId}/offer-letter`, {
    headers: { Authorization: `Bearer ${getToken()}` },
  });
  if (!res.ok) {
    let msg = res.statusText || 'Could not open offer letter';
    try { msg = (await res.json()).error || msg; } catch { /* html/empty */ }
    throw new Error(msg);
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const win = window.open(url, '_blank');
  if (!win) {
    const a = document.createElement('a');
    a.href = url;
    a.download = 'offer-letter.html';
    document.body.appendChild(a);
    a.click();
    a.remove();
  }
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}
