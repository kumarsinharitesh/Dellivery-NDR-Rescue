import { createContext, useCallback, useContext, useState, type ReactNode } from "react";
import { apiClient } from "../services/api";
import type { OpsRole, OpsUser } from "../types/api";

interface OpsAuthState {
  token: string | null;
  user: OpsUser | null;
  login: (email: string, role: OpsRole, name?: string, passcode?: string) => Promise<void>;
  logout: () => void;
}

const STORAGE_KEY = "dellivery_ops_session";

function loadInitialSession(): { token: string | null; user: OpsUser | null } {
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return { token: null, user: null };
    const parsed = JSON.parse(raw) as { token?: string; user?: OpsUser };
    return { token: parsed.token ?? null, user: parsed.user ?? null };
  } catch {
    return { token: null, user: null };
  }
}

const OpsAuthContext = createContext<OpsAuthState | null>(null);

export function OpsAuthProvider({ children }: { children: ReactNode }) {
  const initial = loadInitialSession();
  const [token, setToken] = useState<string | null>(initial.token);
  const [user, setUser] = useState<OpsUser | null>(initial.user);

  const login = useCallback(async (email: string, role: OpsRole, name?: string, passcode?: string) => {
    const res = await apiClient.opsLogin({ email, role, name, passcode });
    setToken(res.token);
    setUser(res.user);
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify({ token: res.token, user: res.user }));
  }, []);

  const logout = useCallback(() => {
    setToken(null);
    setUser(null);
    sessionStorage.removeItem(STORAGE_KEY);
  }, []);

  return (
    <OpsAuthContext.Provider value={{ token, user, login, logout }}>
      {children}
    </OpsAuthContext.Provider>
  );
}

export function useOpsAuth() {
  const ctx = useContext(OpsAuthContext);
  if (!ctx) throw new Error("useOpsAuth must be used inside OpsAuthProvider");
  return ctx;
}
