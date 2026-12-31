import { createContext, useContext, useState, useEffect } from 'react';
import { useAuth as useClerkAuth, useUser } from '@clerk/clerk-react';
import axios from 'axios';
import { API_BASE_URL } from '../lib/utils';
import { friendlyTrialExpiredBody } from '../lib/trialErrors';

const AppContext = createContext();

// auth/me gates every signed-in page, so a stalled network must end in an error, not a wait.
const AUTH_TIMEOUT_MS = 30000;

export const AuthProvider = ({ children }) => {
  const { getToken, isSignedIn, isLoaded } = useClerkAuth();
  const { user: clerkUser } = useUser();
  const [groupMember, setGroupMember] = useState(null);
  const [needsOnboarding, setNeedsOnboarding] = useState(false);
  const [authLoading, setAuthLoading] = useState(false);
  const [authError, setAuthError] = useState(false);
  const [trialActive, setTrialActive] = useState(true);
  const [isSuperAdmin, setIsSuperAdmin] = useState(false);
  const [adminMode, setAdminMode] = useState(() => sessionStorage.getItem('adminMode') === 'true');

  // Interceptor: inject a fresh Clerk token before every axios request.
  // getToken() auto-refreshes when the 2-min JWT is about to expire — so this
  // always attaches a valid token regardless of how long ago the user signed in.
  //
  // Deliberately does NOT gate on `isSignedIn`: that value is captured in this
  // effect's closure at registration time, and a page that fires a request the
  // instant isSignedIn flips true (e.g. InviteAccept, right after a redirect_url
  // sign-up) can call in before this effect re-runs with the fresh value — the
  // stale closure still reads `false` and silently skips the auth header,
  // producing a 401 the caller never expected. getToken() itself always reads
  // Clerk's live session state, so it's safe to call unconditionally: it
  // resolves to null when signed out and a valid token the instant signed in,
  // with no dependency on effect ordering.
  useEffect(() => {
    const id = axios.interceptors.request.use(async config => {
      const token = await getToken();
      if (token) config.headers['Authorization'] = `Bearer ${token}`;
      return config;
    });
    return () => axios.interceptors.request.eject(id);
  }, [getToken]);

  // Global 403 trial_expired handler
  useEffect(() => {
    const id = axios.interceptors.response.use(
      response => response,
      error => {
        if (error?.response?.status === 403 && error?.response?.data?.error === 'trial_expired') {
          setTrialActive(false);
          error.response.data = friendlyTrialExpiredBody(error.response.data);
        }
        return Promise.reject(error);
      }
    );
    return () => axios.interceptors.response.eject(id);
  }, []);

  // Passes the token explicitly to avoid a race with the interceptor on first load.
  const loadMembership = async () => {
    setAuthLoading(true);
    setAuthError(false);
    try {
      const token = await getToken();
      if (!token) { setAuthError(true); return; }
      const res = await axios.get(`${API_BASE_URL}/auth/me`, {
        headers: { Authorization: `Bearer ${token}` },
        timeout: AUTH_TIMEOUT_MS,
      });
      if (res.data.isSuperAdmin) {
        setIsSuperAdmin(true);
        setGroupMember(res.data);
        setTrialActive(false); // super admins never see the trial banner
      } else {
        setGroupMember(res.data);
        setTrialActive(res.data.trialActive);
      }
      setNeedsOnboarding(false);
    } catch (err) {
      if (err?.response?.data?.code === 'NO_GROUP') setNeedsOnboarding(true);
      else setAuthError(true);
    } finally {
      setAuthLoading(false);
    }
  };

  // Fetch group membership once the interceptor is installed.
  useEffect(() => {
    if (!isLoaded) return;

    if (!isSignedIn) {
      setGroupMember(null);
      setNeedsOnboarding(false);
      setAuthLoading(false);
      setAuthError(false);
      setIsSuperAdmin(false);
      setAdminMode(false);
      sessionStorage.removeItem('adminMode');
      return;
    }

    loadMembership();
  }, [isSignedIn, isLoaded]);

  const applyAdminMode = next => {
    setAdminMode(next);
    sessionStorage.setItem('adminMode', String(next));
  };

  const toggleAdminMode = () => applyAdminMode(!adminMode);

  const refreshMembership = () => {
    return getToken().then(token => {
      return axios.get(`${API_BASE_URL}/auth/me`, {
        headers: { Authorization: `Bearer ${token}` }
      }).then(res => {
        if (res.data.isSuperAdmin) {
          setIsSuperAdmin(true);
          setGroupMember(res.data);
          setTrialActive(false);
        } else {
          setGroupMember(res.data);
          setTrialActive(res.data.trialActive);
        }
        setNeedsOnboarding(false);
      });
    });
  };

  const value = {
    isLoaded,
    isSignedIn,
    clerkUser,
    user: groupMember,       // { _id, name, role, groupId } — backward compat
    needsOnboarding,
    authLoading,
    authError,
    retryAuth: loadMembership,
    refreshMembership,
    trialActive,
    isSuperAdmin,
    adminMode,
    toggleAdminMode,
    applyAdminMode,
    logout: () => {},
  };

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
};

export const useAuth = () => useContext(AppContext);
