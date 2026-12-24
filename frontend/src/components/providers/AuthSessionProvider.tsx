"use client";

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
import { authApi, type BackendSessionUser } from "@/lib/apiClient";
import { RolePwaInstallPrompt } from "@/components/pwa/RolePwaInstallPrompt";

export interface ClientSessionShape {
  user: BackendSessionUser;
}

export type AuthSessionStatus = "loading" | "authenticated" | "unauthenticated";

export interface AuthSessionContextValue {
  data: ClientSessionShape | null;
  status: AuthSessionStatus;
  update: () => Promise<ClientSessionShape | null>;
}

const DEFAULT_CONTEXT: AuthSessionContextValue = {
  data: null,
  status: "unauthenticated",
  update: async () => null,
};

export const AuthSessionContext = createContext<AuthSessionContextValue>(DEFAULT_CONTEXT);

export function AuthSessionProvider({
  children,
  session: initialSession,
}: {
  children: React.ReactNode;
  session?: ClientSessionShape | null;
}) {
  const hasExplicitInitial = initialSession !== undefined;
  const [session, setSession] = useState<ClientSessionShape | null>(
    initialSession ?? null,
  );
  const [status, setStatus] = useState<AuthSessionStatus>(
    hasExplicitInitial
      ? initialSession?.user?.id
        ? "authenticated"
        : "unauthenticated"
      : "loading",
  );

  useEffect(() => {
    if (initialSession !== undefined) {
      setSession(initialSession ?? null);
      setStatus(initialSession?.user?.id ? "authenticated" : "unauthenticated");
    }
  }, [initialSession]);

  const refreshSession = useCallback(async (): Promise<ClientSessionShape | null> => {
    try {
      const res = await authApi.me();
      if (res.ok && res.data?.user?.id) {
        const next: ClientSessionShape = { user: res.data.user };
        setSession(next);
        setStatus("authenticated");
        return next;
      }
      setSession(null);
      setStatus("unauthenticated");
      return null;
    } catch {
      setSession(null);
      setStatus("unauthenticated");
      return null;
    }
  }, []);

  useEffect(() => {
    if (hasExplicitInitial) return;
    let active = true;
    void (async () => {
      try {
        const res = await authApi.me();
        if (!active) return;
        if (res.ok && res.data?.user?.id) {
          setSession({ user: res.data.user });
          setStatus("authenticated");
        } else {
          setSession(null);
          setStatus("unauthenticated");
        }
      } catch {
        if (!active) return;
        setSession(null);
        setStatus("unauthenticated");
      }
    })();
    return () => {
      active = false;
    };
  }, [hasExplicitInitial]);

  const value = useMemo<AuthSessionContextValue>(
    () => ({
      data: session,
      status,
      update: refreshSession,
    }),
    [session, status, refreshSession],
  );

  return (
    <AuthSessionContext.Provider value={value}>
      {children}
      {session?.user?.role && (
        <RolePwaInstallPrompt role={session.user.role} />
      )}
    </AuthSessionContext.Provider>
  );
}

export function useAuthSession(): AuthSessionContextValue {
  return useContext(AuthSessionContext);
}

export { useAuthSession as useSession };
