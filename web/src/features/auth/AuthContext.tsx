import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { authApi } from '@/api/endpoints/auth';
import { ApiError } from '@/api/errors';
import { tokenStore } from '@/api/tokenStore';
import type { CurrentUser, LoginRequest, RegisterRequest } from '@/api/types';
import { Alert, Button, FormField, Input, Modal } from '@/components';
import { mapAuthError } from '@/features/auth/errorMessages';
import { getDefaultRouteForRole } from '@/features/auth/roles';
import '@/pages/auth/AuthPages.css';

interface AuthContextValue {
  user: CurrentUser | null;
  isAuthenticated: boolean;
  isInitializing: boolean;
  getAccessToken: () => Promise<string | null>;
  login: (payload: LoginRequest) => Promise<string>;
  register: (payload: RegisterRequest) => Promise<string>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const [user, setUser] = useState<CurrentUser | null>(null);
  const [isInitializing, setIsInitializing] = useState<boolean>(() =>
    Boolean(tokenStore.getRefreshToken()),
  );
  const [sessionExpiredOpen, setSessionExpiredOpen] = useState(false);
  const [reloginPassword, setReloginPassword] = useState('');
  const [reloginError, setReloginError] = useState<string | undefined>();
  const [reloginLoading, setReloginLoading] = useState(false);

  const hadAuthenticatedUserRef = useRef(false);

  useEffect(() => {
    hadAuthenticatedUserRef.current = Boolean(user);
  }, [user]);

  // Bootstrap session from refresh token in sessionStorage (if present) without flashing protected UI
  useEffect(() => {
    const existingRefresh = tokenStore.getRefreshToken();
    if (!existingRefresh) {
      setIsInitializing(false);
      return;
    }

    let cancelled = false;
    (async () => {
      try {
        const refreshed = await authApi.refresh(existingRefresh);
        if (cancelled) return;
        tokenStore.setTokens({
          accessToken: refreshed.data.accessToken,
          refreshToken: refreshed.data.refreshToken,
        });
        const me = await authApi.getMe();
        if (!cancelled) {
          setUser(me.data);
        }
      } catch {
        tokenStore.clear();
        if (!cancelled) {
          setUser(null);
        }
      } finally {
        if (!cancelled) {
          setIsInitializing(false);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, []);

  // Open Session-Expired Modal when an active session loses refresh capability (preserves draft forms)
  useEffect(() => {
    return tokenStore.onSessionExpired(() => {
      queryClient.clear();
      if (hadAuthenticatedUserRef.current) {
        setSessionExpiredOpen(true);
      } else {
        setUser(null);
      }
    });
  }, [queryClient]);

  const login = useCallback(async (payload: LoginRequest): Promise<string> => {
    const res = await authApi.login(payload);
    tokenStore.setTokens({
      accessToken: res.data.accessToken,
      refreshToken: res.data.refreshToken,
    });
    const me = await authApi.getMe();
    setUser(me.data);
    setSessionExpiredOpen(false);
    return getDefaultRouteForRole(me.data.roles);
  }, []);

  const register = useCallback(async (payload: RegisterRequest): Promise<string> => {
    const res = await authApi.registerPatient(payload);
    tokenStore.setTokens({
      accessToken: res.data.accessToken,
      refreshToken: res.data.refreshToken,
    });
    // The account already exists at this point (201). A fresh PATIENT only gets
    // SELF grants after the Consumer profile-created event updates Identity's
    // user_patient_profiles mapping, so /auth/me can briefly 403 right after
    // registering. Retry briefly instead of reporting a generic failure.
    let lastError: unknown;
    for (let attempt = 0; attempt < 6; attempt++) {
      try {
        const me = await authApi.getMe();
        setUser(me.data);
        return getDefaultRouteForRole(me.data.roles);
      } catch (err) {
        lastError = err;
        if (!(err instanceof ApiError) || err.status !== 403) throw err;
        await new Promise((resolve) => setTimeout(resolve, 700));
      }
    }
    throw lastError;
  }, []);

  const logout = useCallback(async (): Promise<void> => {
    const refreshToken = tokenStore.getRefreshToken();
    try {
      if (tokenStore.getAccessToken()) {
        await authApi.logout(refreshToken);
      }
    } catch {
      // Clear local session regardless of network outcome on logout
    } finally {
      tokenStore.clear();
      queryClient.clear();
      setUser(null);
      setSessionExpiredOpen(false);
    }
  }, [queryClient]);

  const handleReloginSubmit = async () => {
    if (!user?.email || !reloginPassword) {
      setReloginError('Vui lòng nhập mật khẩu.');
      return;
    }
    setReloginLoading(true);
    setReloginError(undefined);
    try {
      await login({ email: user.email, password: reloginPassword });
      setReloginPassword('');
      setSessionExpiredOpen(false);
    } catch (error) {
      setReloginError(mapAuthError(error));
    } finally {
      setReloginLoading(false);
    }
  };

  const handleLeaveToLogin = () => {
    tokenStore.clear();
    queryClient.clear();
    setUser(null);
    setSessionExpiredOpen(false);
  };

  const getAccessToken = useCallback(async (): Promise<string | null> => {
    const existing = tokenStore.getAccessToken();
    if (existing) return existing;
    const refreshToken = tokenStore.getRefreshToken();
    if (!refreshToken) return null;
    try {
      const refreshed = await authApi.refresh(refreshToken);
      tokenStore.setTokens({
        accessToken: refreshed.data.accessToken,
        refreshToken: refreshed.data.refreshToken,
      });
      return refreshed.data.accessToken;
    } catch {
      return null;
    }
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      isAuthenticated: Boolean(user),
      isInitializing,
      getAccessToken,
      login,
      register,
      logout,
    }),
    [user, isInitializing, getAccessToken, login, register, logout],
  );

  return (
    <AuthContext.Provider value={value}>
      {children}
      <Modal
        open={sessionExpiredOpen}
        title="Phiên đăng nhập đã hết hạn"
        onClose={handleLeaveToLogin}
        footer={
          <>
            <Button variant="outline" onClick={handleLeaveToLogin}>
              Về trang đăng nhập
            </Button>
            <Button loading={reloginLoading} onClick={() => void handleReloginSubmit()}>
              Đăng nhập lại
            </Button>
          </>
        }
      >
        <div className="auth-form">
          <Alert tone="warning">
            Phiên làm việc đã hết hạn. Đăng nhập lại tại đây để không mất dữ liệu đang nhập.
          </Alert>
          {reloginError && <Alert tone="danger">{reloginError}</Alert>}
          <FormField id="relogin-password" label={`Mật khẩu cho ${user?.email ?? ''}`} required>
            <Input
              id="relogin-password"
              type="password"
              value={reloginPassword}
              onChange={(e) => setReloginPassword(e.target.value)}
              autoComplete="current-password"
            />
          </FormField>
        </div>
      </Modal>
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside AuthProvider');
  }
  return ctx;
}
