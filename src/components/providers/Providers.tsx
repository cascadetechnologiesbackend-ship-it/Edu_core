"use client";

import React, { useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { SessionProvider, useSession } from "next-auth/react";
import { useRouter } from "next/navigation";
import { ThemeProvider } from "next-themes";
import { Toaster } from "sonner";
import {
  clearClientRuntimeCaches,
  registerQueryClient,
  syncServiceWorkerSessionScope,
} from "@/lib/clientCacheLifecycle";
import { getScopeIdentityKey } from "@/lib/queryKeys";

const WebVitalsReporter = dynamic(
  () => import("@/components/telemetry/WebVitalsReporter").then((m) => m.WebVitalsReporter),
  { ssr: false }
);

function SessionCacheIsolationGuard() {
  const { data: session, status } = useSession();
  const router = useRouter();
  const prevAuthenticatedKeyRef = useRef<string | null>(null);

  useEffect(() => {
    if (status === "loading") return;

    const user = session?.user as
      | { id?: string; schoolId?: string | null; role?: string | null }
      | undefined;
    const isAuthed = Boolean(status === "authenticated" && user?.id);
    const nextKey = isAuthed
      ? getScopeIdentityKey({
          schoolId: user?.schoolId ?? null,
          userId: user?.id ?? null,
          role: user?.role ?? null,
        })
      : null;

    const didIdentityTransition =
      prevAuthenticatedKeyRef.current !== null && prevAuthenticatedKeyRef.current !== nextKey;

    prevAuthenticatedKeyRef.current = nextKey;

    void (async () => {
      if (didIdentityTransition) {
        await clearClientRuntimeCaches({
          purgeServiceWorker: true,
          clearOfflineQueues: true,
          router,
        });
      }
      await syncServiceWorkerSessionScope(nextKey);
    })();
  }, [session, status, router]);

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
          <Toaster richColors position="top-right" closeButton />
          {children}
        </ThemeProvider>
      </QueryClientProvider>
    </SessionProvider>
  );
}
