"use client";

import React, { useEffect, useRef, useState, useSyncExternalStore } from "react";
import dynamic from "next/dynamic";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { SessionProvider, useSession } from "next-auth/react";
import { useRouter } from "next/navigation";
import { ThemeProvider } from "next-themes";
import { Toaster } from "sonner";
import { AppUpdateToaster } from "@/components/pwa/AppUpdateToaster";
import {
  clearClientRuntimeCaches,
  getEffectiveSessionScopeOverride,
  hasVolatileClientStorage,
  registerQueryClient,
  subscribeEffectiveSessionScopeOverride,
  syncServiceWorkerSessionScope,
} from "@/lib/clientCacheLifecycle";
import { getScopeIdentityKey } from "@/lib/queryKeys";

import { WebVitalsReporter } from "@/components/telemetry/WebVitalsReporter";

function SessionCacheIsolationGuard() {
  const { data: session, status } = useSession();
  const router = useRouter();
  const prevAuthenticatedKeyRef = useRef<string | null>(null);
  const didInitialUnauthWipeRef = useRef(false);
  const scopeOverride = useSyncExternalStore(
    subscribeEffectiveSessionScopeOverride,
    getEffectiveSessionScopeOverride,
    () => null,
  );

  useEffect(() => {
    if (status === "loading") return;

    const user = session?.user as
      | { id?: string; schoolId?: string | null; role?: string | null }
      | undefined;
    const isAuthed = Boolean(status === "authenticated" && user?.id);
    const effectiveScope = isAuthed
      ? scopeOverride?.isImpersonating
        ? {
            schoolId: scopeOverride.schoolId ?? user?.schoolId ?? null,
            userId: scopeOverride.userId ?? user?.id ?? null,
            role: scopeOverride.role ?? "SCHOOL_ADMIN",
            isImpersonating: true,
          }
        : {
            schoolId: user?.schoolId ?? null,
            userId: user?.id ?? null,
            role: user?.role ?? null,
          }
      : null;

    const nextKey = effectiveScope ? getScopeIdentityKey(effectiveScope) : null;

    const didIdentityTransition =
      prevAuthenticatedKeyRef.current !== null && prevAuthenticatedKeyRef.current !== nextKey;

    const shouldWipeExpiredMount =
      !isAuthed && (!didInitialUnauthWipeRef.current || hasVolatileClientStorage());

    if (!isAuthed) {
      didInitialUnauthWipeRef.current = true;
    } else {
      didInitialUnauthWipeRef.current = false;
    }

    prevAuthenticatedKeyRef.current = nextKey;

    void (async () => {
      if (didIdentityTransition || shouldWipeExpiredMount) {
        await clearClientRuntimeCaches({
          purgeServiceWorker: true,
          clearOfflineQueues: true,
          router: didIdentityTransition ? router : null,
        });
      }
      await syncServiceWorkerSessionScope(nextKey);
    })();
  }, [
    session,
    status,
    router,
    scopeOverride?.schoolId,
    scopeOverride?.userId,
    scopeOverride?.role,
    scopeOverride?.isImpersonating,
  ]);

  return null;
}


export function Providers({ children }: { children: React.ReactNode }) {
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            staleTime: 60 * 1000,
            refetchOnWindowFocus: false,
          },
        },
      })
  );

  registerQueryClient(queryClient);

  const authBasePath = process.env.NEXT_PUBLIC_BASE_PATH
    ? `${process.env.NEXT_PUBLIC_BASE_PATH}/api/auth`
    : "/api/auth";

  return (
    <SessionProvider
      basePath={authBasePath}
      refetchOnWindowFocus={false}
      refetchWhenOffline={false}
    >
      <QueryClientProvider client={queryClient}>
        <SessionCacheIsolationGuard />
        <ThemeProvider attribute="class" defaultTheme="system" enableSystem>
          <WebVitalsReporter />
          <AppUpdateToaster />
          <Toaster richColors position="top-right" closeButton />
          {children}
        </ThemeProvider>
      </QueryClientProvider>
    </SessionProvider>
  );
}
