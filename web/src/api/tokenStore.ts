export interface TokenPairState {
  accessToken: string;
  refreshToken: string;
}

type SessionExpiredListener = () => void;

const REFRESH_TOKEN_STORAGE_KEY = 'medibook.rt';

/**
 * Token store (see docs/adr/ADR-001-web-token-storage.md):
 * - Access token is kept strictly in memory.
 * - Refresh token is kept in memory + sessionStorage (never localStorage)
 *   until Gateway/Identity enables httpOnly cookie refresh.
 */
let currentAccessToken: string | null = null;
let currentRefreshToken: string | null = null;
const sessionExpiredListeners = new Set<SessionExpiredListener>();

function readSessionRefreshToken(): string | null {
  try {
    return typeof window !== 'undefined' ? window.sessionStorage.getItem(REFRESH_TOKEN_STORAGE_KEY) : null;
  } catch {
    return null;
  }
}

function writeSessionRefreshToken(token: string | null): void {
  try {
    if (typeof window === 'undefined') return;
    if (token) {
      window.sessionStorage.setItem(REFRESH_TOKEN_STORAGE_KEY, token);
    } else {
      window.sessionStorage.removeItem(REFRESH_TOKEN_STORAGE_KEY);
    }
  } catch {
    // Ignore storage errors in restricted environments
  }
}

export const tokenStore = {
  getAccessToken(): string | null {
    return currentAccessToken;
  },

  getRefreshToken(): string | null {
    return currentRefreshToken ?? readSessionRefreshToken();
  },

  setTokens(tokens: TokenPairState): void {
    currentAccessToken = tokens.accessToken;
    currentRefreshToken = tokens.refreshToken;
    writeSessionRefreshToken(tokens.refreshToken);
  },

  clear(): void {
    currentAccessToken = null;
    currentRefreshToken = null;
    writeSessionRefreshToken(null);
  },

  onSessionExpired(listener: SessionExpiredListener): () => void {
    sessionExpiredListeners.add(listener);
    return () => {
      sessionExpiredListeners.delete(listener);
    };
  },

  notifySessionExpired(): void {
    this.clear();
    for (const listener of sessionExpiredListeners) {
      listener();
    }
  },
};
