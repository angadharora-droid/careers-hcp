import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { hrClient, adminClient } from '../lib/api';
import { SSO_APP_KEY, resolveSsoToken, ssoEnabled, ssoLogout } from '../lib/sso';

const AuthContext = createContext(null);

const rolesOf = (u) => (u ? u.roles || [u.role] : []);

/* Who may sign in where. The HR panel (/) is for HR admins; the /admin site is
   for site administrators. Each area runs its own provider over its own client,
   so the two sessions are independent. */
export const AREAS = {
  hr: {
    client: hrClient,
    sso: true,
    allow: (u) => rolesOf(u).includes('hr_admin'),
    // An administrator at the wrong door is pointed at the right one.
    denied: (u) => (rolesOf(u).includes('admin')
      ? 'This is the HR sign-in — administrators sign in at /admin'
      : 'This panel is for HR administrators only'),
  },
  admin: {
    client: adminClient,
    sso: false,
    allow: (u) => rolesOf(u).includes('admin'),
    denied: () => 'This sign-in is for site administrators only',
  },
};

export function AuthProvider({ children, area = AREAS.hr }) {
  const { client, allow, denied, sso } = area;
  const [token, setToken] = useState(() => client.getToken());
  const [user, setUser] = useState(() => client.storedUser());
  // True while we ask the portal whether this visitor is already signed in —
  // only when there is no stored token and central sign-on is configured.
  const [ssoChecking, setSsoChecking] = useState(() => sso && !client.getToken() && ssoEnabled());

  const logout = useCallback(() => {
    if (sso) ssoLogout(); // end the portal session too, or the next load signs back in
    client.clearSession();
    setToken(null);
    setUser(null);
  }, [client, sso]);

  // Central sign-on: with no stored token, the portal cookie may still identify
  // this visitor. The hand-off token is exchanged for the same { token, user } a
  // password login returns and stored the same way; the same gate applies as in
  // login(). Anything else falls through to the login page.
  useEffect(() => {
    if (!ssoChecking) return undefined;
    let cancelled = false;
    (async () => {
      try {
        const ssoToken = await resolveSsoToken();
        if (!ssoToken || cancelled) return;
        const data = await client.api.post('/auth/sso', { token: ssoToken, app: SSO_APP_KEY });
        if (cancelled || !allow(data?.user)) return;
        client.storeSession(data.token, data.user);
        setToken(data.token);
        setUser(data.user);
      } catch {
        /* portal unreachable or no account linked: show the login page as usual */
      } finally {
        if (!cancelled) setSsoChecking(false);
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    client.setUnauthorizedHandler(() => {
      setToken(null);
      setUser(null);
    });
    return () => client.setUnauthorizedHandler(null);
  }, [client]);

  // Re-validate a stored token on load; a stale/revoked token drops to login via the 401 handler.
  // Roles are re-read too, so an account that lost this area's role is signed out of it.
  useEffect(() => {
    if (!token) return;
    client.api.get('/auth/me')
      .then((d) => {
        if (!allow(d.user)) { logout(); return; }
        setUser(d.user);
        client.storeSession(client.getToken(), d.user);
      })
      .catch(() => { /* 401 already handled globally */ });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const login = useCallback(async (email, password) => {
    const data = await client.api.post('/auth/login', { email, password });
    // Checks membership, not the primary role — staff who also sit on interview
    // panels (Parag, Rajkumar, the recruiter) use this one login for both panels.
    if (!allow(data.user)) throw new Error(denied(data.user));
    client.storeSession(data.token, data.user);
    setToken(data.token);
    setUser(data.user);
    return data.user;
  }, [client, allow, denied]);

  return (
    <AuthContext.Provider value={{ token, user, login, logout, ssoChecking, client }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  return useContext(AuthContext);
}
