"use client";

import React, { useEffect, useState } from "react";
import { Download, Share, Smartphone, X } from "lucide-react";
import { getRolePwaAppTitle } from "@schoolmitra/validators/hrDepartmentPresets";

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

interface RolePwaInstallPromptProps {
  role: string;
  forceShow?: boolean;
}

/**
 * Calm Apple HIG install prompt shown when a newly onboarded user lands via
 * their direct SMS/WhatsApp role link (`?install=1`).
 *
 * Automatically hides when already running in `display-mode: standalone`.
 * - Android / Chrome / Edge: triggers captured `beforeinstallprompt`.
 * - iOS Safari: shows concise 2-step Share -> Add to Home Screen instructions.
 */
export function RolePwaInstallPrompt({
  role,
  forceShow = false,
}: RolePwaInstallPromptProps) {
  const [visible, setVisible] = useState(false);
  const [deferredPrompt, setDeferredPrompt] =
    useState<BeforeInstallPromptEvent | null>(null);
  const [isIos, setIsIos] = useState(false);
  const [installing, setInstalling] = useState(false);

  useEffect(() => {
    if (typeof window === "undefined") return;

    const isStandalone =
      window.matchMedia?.("(display-mode: standalone)").matches ||
      (window.navigator as any).standalone === true;
    if (isStandalone) return;

    const params = new URLSearchParams(window.location.search);
    const shouldShow = forceShow || params.get("install") === "1";
    if (!shouldShow) return;

    const ua = window.navigator.userAgent.toLowerCase();
    const iosDevice =
      /iphone|ipad|ipod/.test(ua) && !(window as any).MSStream;
    setIsIos(iosDevice);
    setVisible(true);

    const handleBeforeInstall = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };

    window.addEventListener("beforeinstallprompt", handleBeforeInstall);
    return () => {
      window.removeEventListener("beforeinstallprompt", handleBeforeInstall);
    };
  }, [forceShow]);

  if (!visible) return null;

  const appTitle = getRolePwaAppTitle(role);

  const handleInstallClick = async () => {
    if (!deferredPrompt) return;
    setInstalling(true);
    try {
      await deferredPrompt.prompt();
      const choice = await deferredPrompt.userChoice;
      if (choice.outcome === "accepted") {
        setVisible(false);
      }
      setDeferredPrompt(null);
    } finally {
      setInstalling(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-label={`Install ${appTitle}`}
      className="fixed bottom-4 left-4 right-4 sm:left-auto sm:right-6 sm:max-w-sm z-50 rounded-2xl bg-card/95 backdrop-blur-xl border border-border/60 shadow-2xl p-4 space-y-3"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-[#007AFF]/12 text-[#007AFF] dark:text-[#0A84FF] flex items-center justify-center shrink-0">
            <Smartphone className="w-5 h-5" />
          </div>
          <div>
            <h3 className="text-sm font-semibold text-foreground leading-tight">
              Install {appTitle}
            </h3>
            <p className="text-[11px] text-muted-foreground mt-0.5">
              One-tap access from your home screen with offline support.
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => setVisible(false)}
          aria-label="Dismiss install prompt"
          className="p-1 rounded-lg text-muted-foreground hover:text-foreground hover:bg-muted transition"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {isIos ? (
        <div className="p-3 rounded-xl bg-muted/40 border border-border/40 text-xs text-foreground space-y-1">
          <div className="flex items-center gap-1.5 font-medium">
            <span>1. Tap</span>
            <Share className="w-3.5 h-3.5 text-[#007AFF]" />
            <span>Share in Safari</span>
          </div>
          <div className="text-muted-foreground">
            2. Select <strong className="text-foreground">Add to Home Screen</strong>
          </div>
        </div>
      ) : deferredPrompt ? (
        <button
          type="button"
          disabled={installing}
          onClick={handleInstallClick}
          className="w-full py-2.5 px-4 rounded-xl bg-[#007AFF] dark:bg-[#0A84FF] text-white text-xs font-semibold inline-flex items-center justify-center gap-2 hover:opacity-95 disabled:opacity-50 transition"
        >
          <Download className="w-4 h-4" />
          {installing ? "Opening Installer..." : `Install ${appTitle}`}
        </button>
      ) : (
        <p className="text-[11px] text-muted-foreground bg-muted/35 rounded-xl p-2.5 border border-border/30">
          Open your browser menu (⋮) and choose{" "}
          <strong className="text-foreground">Install app</strong> or{" "}
          <strong className="text-foreground">Add to Home Screen</strong>.
        </p>
      )}
    </div>
  );
}
