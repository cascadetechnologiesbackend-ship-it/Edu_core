"use client";

import dynamic from "next/dynamic";
import { useEffect, useState } from "react";
import type { UserRole } from "@/lib/roleConfig";

const LazyCommandPalette = dynamic(
  () => import("@/components/ui/CommandPalette").then((m) => m.CommandPalette),
  { ssr: false }
);

const LazyFinancePaletteMount = dynamic(
  () => import("@/components/finance/FinanceCommandPalette").then((m) => m.FinancePaletteMount),
  { ssr: false }
);

interface DeferredAdminPalettesProps {
  userRole: UserRole;
  includeGlobalPalette?: boolean;
}

/**
 * Defers downloading and hydrating heavy cmdk command palette chunks until
 * after initial paint/idle or first keyboard shortcut (Cmd/Ctrl+K or Alt+K).
 */
export function DeferredAdminPalettes({
  userRole,
  includeGlobalPalette = true,
}: DeferredAdminPalettesProps) {
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    if (mounted) return;

    const activate = () => setMounted(true);

    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        activate();
      } else if (e.altKey && e.key.toLowerCase() === "k") {
        activate();
      }
    };

    window.addEventListener("keydown", onKeyDown, { capture: true, once: true });

    let idleId: number | undefined;
    let timerId: ReturnType<typeof setTimeout> | undefined;
    if (typeof window !== "undefined" && "requestIdleCallback" in window) {
      idleId = (window as unknown as { requestIdleCallback: (cb: () => void, opts?: { timeout: number }) => number }).requestIdleCallback(
        activate,
        { timeout: 2500 }
      );
    } else {
      timerId = setTimeout(activate, 1800);
    }

    return () => {
      window.removeEventListener("keydown", onKeyDown, { capture: true });
      if (idleId !== undefined && "cancelIdleCallback" in window) {
        (window as unknown as { cancelIdleCallback: (id: number) => void }).cancelIdleCallback(idleId);
      }
      if (timerId !== undefined) clearTimeout(timerId);
    };
  }, [mounted]);

  if (!mounted) return null;

  return (
    <>
      {includeGlobalPalette && <LazyCommandPalette />}
      <LazyFinancePaletteMount userRole={userRole} />
    </>
  );
}
