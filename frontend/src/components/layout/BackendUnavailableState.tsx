"use client";

import React from "react";
import { RefreshCw, ServerCrash } from "lucide-react";

export function BackendUnavailableState({ reason }: { reason?: string | undefined }) {
  return (
    <div className="min-h-screen w-full flex items-center justify-center bg-background text-foreground p-6">
      <div className="max-w-md w-full rounded-3xl border border-border/60 bg-card p-6 sm:p-8 shadow-xl text-center space-y-4">
        <div className="w-12 h-12 rounded-2xl bg-amber-500/12 border border-amber-500/30 text-amber-600 dark:text-amber-400 flex items-center justify-center mx-auto">
          <ServerCrash className="w-6 h-6" />
        </div>
        <div className="space-y-1.5">
          <h1 className="text-lg font-bold tracking-tight text-foreground">
            Service Temporarily Unavailable
          </h1>
          <p className="text-xs text-muted-foreground leading-relaxed">
            Your session is still safe. The application server is momentarily reloading or unreachable.
            Please retry in a few seconds.
          </p>
          {reason && (
            <p className="text-[11px] font-mono text-muted-foreground/80 pt-1">
              {reason}
            </p>
          )}
        </div>
        <button
          type="button"
          onClick={() => window.location.reload()}
          className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-semantic-interactive text-white text-xs font-semibold hover:bg-semantic-interactive/90 transition min-h-[40px]"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          <span>Retry Connection</span>
        </button>
      </div>
    </div>
  );
}
