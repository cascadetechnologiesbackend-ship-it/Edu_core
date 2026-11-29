"use client";

import React from "react";
import { Bell, X } from "lucide-react";

export interface AnnouncementItem {
  id: string;
  title: string;
  body: string;
  createdAt: string;
}

export function AnnouncementInboxDrawer({
  open,
  onClose,
  items,
}: {
  open: boolean;
  onClose: () => void;
  items: AnnouncementItem[];
}) {
  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/40 backdrop-blur-sm">
      <div className="w-full max-w-md bg-card border-l border-border h-full flex flex-col shadow-xl">
        <div className="flex items-center justify-between px-4 py-3 border-b border-border">
          <div className="flex items-center gap-2 font-semibold text-sm">
            <Bell className="w-4 h-4 text-primary" />
            <span>Announcements &amp; Alerts</span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg hover:bg-muted text-muted-foreground"
            aria-label="Close announcements"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="flex-1 overflow-y-auto p-4 space-y-3">
          {items.length === 0 ? (
            <p className="text-sm text-muted-foreground text-center py-8">
              No announcements right now.
            </p>
          ) : (
            items.map((item) => (
              <div
                key={item.id}
                className="rounded-xl border border-border bg-background p-3 space-y-1"
              >
                <div className="flex items-center justify-between gap-2">
                  <h4 className="text-sm font-medium text-foreground">{item.title}</h4>
                  <span className="text-[11px] text-muted-foreground">{item.createdAt}</span>
                </div>
                <p className="text-xs text-muted-foreground leading-relaxed">{item.body}</p>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
