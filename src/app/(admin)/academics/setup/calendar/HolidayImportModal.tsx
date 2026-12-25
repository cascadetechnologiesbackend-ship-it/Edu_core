"use client";

import React, { useMemo, useState } from "react";
import {
  AlertTriangle,
  Calendar as CalendarIcon,
  Check,
  CloudDownload,
  Globe,
  Loader2,
  Sparkles,
} from "lucide-react";
import { toast } from "sonner";
import { AppModal } from "@/components/ui/AppModal";
import {
  bulkSaveCalendarEvents,
  previewHolidayImport,
  type HolidayImportPreviewItem,
} from "../../actions/calendar.actions";

type SourceMode = "PRESET" | "GOOGLE_INDIA" | "CUSTOM_ICS";

const STATE_OPTIONS = [
  { code: "", label: "All-India Only" },
  { code: "KA", label: "Karnataka" },
  { code: "MH", label: "Maharashtra" },
  { code: "TN", label: "Tamil Nadu" },
  { code: "KL", label: "Kerala" },
  { code: "DL", label: "Delhi" },
];

function guessStateCode(raw?: string | null): string {
  if (!raw) return "KA";
  const s = raw.trim().toLowerCase();
  if (s === "ka" || s.includes("karnataka")) return "KA";
  if (s === "mh" || s.includes("maharashtra")) return "MH";
  if (s === "tn" || s.includes("tamil")) return "TN";
  if (s === "kl" || s.includes("kerala")) return "KL";
  if (s === "dl" || s.includes("delhi")) return "DL";
  return "";
}

interface EditableRow extends HolidayImportPreviewItem {
  selected: boolean;
}

export function HolidayImportModal({
  open,
  onClose,
  schoolState,
  activeYearName,
  onImported,
}: {
  open: boolean;
  onClose: () => void;
  schoolState?: string | null | undefined;
  activeYearName: string;
  onImported: (events: any[]) => void;
}) {
  const [source, setSource] = useState<SourceMode>("PRESET");
  const [stateCode, setStateCode] = useState<string>(() => guessStateCode(schoolState));
  const [customUrl, setCustomUrl] = useState("");
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [saving, setSaving] = useState(false);
  const [warning, setWarning] = useState<string | null>(null);
  const [resolvedSource, setResolvedSource] = useState<string | null>(null);
  const [rows, setRows] = useState<EditableRow[]>([]);

  const selectedCount = useMemo(
    () => rows.filter((r) => r.selected).length,
    [rows],
  );

  const handleLoadPreview = async () => {
    setLoadingPreview(true);
    setWarning(null);
    try {
      const res = await previewHolidayImport({
        source,
        stateCode: stateCode || null,
        ...(source === "CUSTOM_ICS" ? { customUrl: customUrl.trim() } : {}),
      });
      setResolvedSource(res.source);
      setWarning(res.warning || null);
      setRows(
        res.items.map((item) => ({
          ...item,
          selected: !item.alreadyExists && item.selectedByDefault,
        })),
      );
      if (res.items.length === 0) {
        toast.info("No holidays found for the active academic year window.");
      }
    } catch (err: any) {
      toast.error(err?.message || "Could not load holidays preview.");
    } finally {
      setLoadingPreview(false);
    }
  };

  const updateRow = (idx: number, patch: Partial<EditableRow>) => {
    setRows((prev) =>
      prev.map((row, i) => (i === idx ? { ...row, ...patch } : row)),
    );
  };

  const handleSaveSelected = async () => {
    const selected = rows.filter((r) => r.selected);
    if (selected.length === 0) {
      toast.error("Select at least one holiday to save.");
      return;
    }

    setSaving(true);
    try {
      const res = await bulkSaveCalendarEvents({
        sourceLabel: resolvedSource || source.toLowerCase(),
        events: selected.map((r) => ({
          title: r.title.trim(),
          eventType: r.eventType,
          startDate: r.startDate,
          endDate: r.endDate >= r.startDate ? r.endDate : r.startDate,
          description: r.description || null,
          isWorkingDay: r.isWorkingDay,
        })),
      });
      toast.success(
        `Saved ${res.insertedCount} holiday(s) to calendar${res.skippedCount > 0 ? ` (${res.skippedCount} duplicate(s) skipped)` : ""}.`,
      );
      window.dispatchEvent(new CustomEvent("schoolmitra:setup-updated"));
      onImported(res.events);
      onClose();
    } catch (err: any) {
      toast.error(err?.message || "Failed to save selected holidays.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <AppModal
      open={open}
      onClose={onClose}
      size="xl"
      title={`Import Common & Festival Holidays (${activeYearName})`}
      footer={
        <div className="flex flex-wrap items-center justify-between gap-2 w-full">
          <span className="text-xs text-muted-foreground">
            {rows.length > 0
              ? `${selectedCount} of ${rows.length} selected for database import`
              : "Choose a source and load preview to review & edit"}
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-2 rounded-xl border border-border/60 text-xs font-semibold text-foreground hover:bg-muted transition min-h-[38px]"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={saving || selectedCount === 0}
              onClick={handleSaveSelected}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-semantic-interactive text-white text-xs font-semibold hover:bg-semantic-interactive/90 disabled:opacity-50 transition min-h-[38px]"
            >
              {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              <span>Save {selectedCount > 0 ? selectedCount : ""} to Database</span>
            </button>
          </div>
        </div>
      }
    >
      <div className="space-y-4">
        {/* Source Tabs */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 p-1 rounded-2xl border border-border/60 bg-muted/40">
          {(
            [
              { id: "PRESET" as const, label: "India & State Pack", icon: Sparkles },
              { id: "GOOGLE_INDIA" as const, label: "Google Calendar (India)", icon: Globe },
              { id: "CUSTOM_ICS" as const, label: "Custom Google .ics URL", icon: CloudDownload },
            ] as const
          ).map((tab) => {
            const Icon = tab.icon;
            const active = source === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  setSource(tab.id);
                  setWarning(null);
                }}
                className={`inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold transition ${
                  active
                    ? "bg-card text-foreground shadow-sm border border-border/60"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                <Icon className="w-3.5 h-3.5 shrink-0" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>

        {/* Source Controls */}
        <div className="flex flex-col sm:flex-row gap-2.5">
          {source !== "CUSTOM_ICS" ? (
            <select
              value={stateCode}
              onChange={(e) => setStateCode(e.target.value)}
              className="rounded-xl border border-border/60 bg-background text-foreground px-3 py-2 text-xs min-h-[38px] sm:w-52"
              aria-label="Select state festival pack"
            >
              {STATE_OPTIONS.map((opt) => (
                <option key={opt.code || "all"} value={opt.code}>
                  {opt.label}
                </option>
              ))}
            </select>
          ) : (
            <input
              type="url"
              value={customUrl}
              onChange={(e) => setCustomUrl(e.target.value)}
              placeholder="https://calendar.google.com/calendar/ical/.../public/basic.ics"
              className="flex-1 rounded-xl border border-border/60 bg-background text-foreground px-3 py-2 text-xs min-h-[38px]"
            />
          )}

          <button
            type="button"
            disabled={loadingPreview}
            onClick={handleLoadPreview}
            className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-foreground text-background text-xs font-semibold hover:opacity-90 disabled:opacity-50 transition min-h-[38px] shrink-0"
          >
            {loadingPreview ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <CalendarIcon className="w-3.5 h-3.5" />
            )}
            <span>{source === "PRESET" ? "Load Pack Preview" : "Fetch & Preview"}</span>
          </button>
        </div>

        {/* Helper Note: Lunar Dates */}
        <p className="text-[11px] text-muted-foreground leading-relaxed">
          Note: Lunar festival dates (Eid, Ugadi, Diwali, Ganesh Chaturthi) are tentative and fully editable inline below before saving.
          {resolvedSource === "google_calendar" && (
            <span className="ml-1.5 inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-emerald-500/12 text-emerald-600 dark:text-emerald-400 font-semibold">
              <Check className="w-3 h-3" /> Google Calendar Live
            </span>
          )}
          {(resolvedSource === "preset" || resolvedSource === "preset_fallback") && (
            <span className="ml-1.5 inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-semantic-interactive/12 text-semantic-interactive font-semibold">
              Built-in Official Pack
            </span>
          )}
        </p>

        {/* Offline / Fallback Warning */}
        {warning && (
          <div className="flex items-start gap-2 rounded-xl border border-amber-500/30 bg-amber-500/[0.08] p-3 text-xs text-amber-800 dark:text-amber-200">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-500" />
            <span>{warning}</span>
          </div>
        )}

        {/* Quick Select Controls */}
        {rows.length > 0 && (
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() =>
                setRows((prev) =>
                  prev.map((r) => ({ ...r, selected: !r.alreadyExists })),
                )
              }
              className="px-2.5 py-1 rounded-lg border border-border/60 bg-muted/40 hover:bg-muted text-[11px] font-semibold text-foreground transition"
            >
              Select All New
            </button>
            <button
              type="button"
              onClick={() =>
                setRows((prev) =>
                  prev.map((r) => ({
                    ...r,
                    selected:
                      !r.alreadyExists &&
                      (r.eventType === "HOLIDAY" || r.eventType === "VACATION"),
                  })),
                )
              }
              className="px-2.5 py-1 rounded-lg border border-border/60 bg-muted/40 hover:bg-muted text-[11px] font-semibold text-foreground transition"
            >
              Holidays Only
            </button>
            <button
              type="button"
              onClick={() => setRows((prev) => prev.map((r) => ({ ...r, selected: false })))}
              className="px-2.5 py-1 rounded-lg border border-border/60 bg-muted/40 hover:bg-muted text-[11px] font-semibold text-muted-foreground hover:text-foreground transition"
            >
              Clear Selection
            </button>
          </div>
        )}

        {/* Editable Preview Table (overflow-safe for 390px mobile) */}
        {rows.length > 0 && (
          <div className="max-h-[42vh] overflow-y-auto overflow-x-auto rounded-2xl border border-border/60">
            <table className="w-full min-w-[640px] text-xs">
              <thead className="sticky top-0 bg-muted/90 backdrop-blur-sm border-b border-border/60 z-10">
                <tr>
                  <th className="w-9 px-2.5 py-2 text-left"></th>
                  <th className="px-2.5 py-2 text-left font-semibold text-muted-foreground">Title</th>
                  <th className="px-2.5 py-2 text-left font-semibold text-muted-foreground w-32">Start</th>
                  <th className="px-2.5 py-2 text-left font-semibold text-muted-foreground w-32">End</th>
                  <th className="px-2.5 py-2 text-left font-semibold text-muted-foreground w-32">Type</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/50">
                {rows.map((row, idx) => (
                  <tr
                    key={row.key}
                    className={
                      row.alreadyExists
                        ? "bg-muted/30 opacity-65"
                        : row.selected
                          ? "bg-semantic-interactive/[0.04]"
                          : "bg-card"
                    }
                  >
                    <td className="px-2.5 py-2">
                      <input
                        type="checkbox"
                        checked={row.selected}
                        onChange={(e) => updateRow(idx, { selected: e.target.checked })}
                        aria-label={`Select ${row.title}`}
                        className="rounded border-border accent-semantic-interactive w-4 h-4 cursor-pointer"
                      />
                    </td>
                    <td className="px-2.5 py-2">
                      <div className="flex flex-col gap-1">
                        <input
                          type="text"
                          value={row.title}
                          onChange={(e) => updateRow(idx, { title: e.target.value })}
                          className="w-full rounded-lg border border-border/50 bg-background px-2 py-1 text-xs font-medium text-foreground"
                        />
                        <div className="flex items-center gap-1.5 flex-wrap">
                          {row.alreadyExists && (
                            <span className="px-1.5 py-0.5 rounded text-[9px] font-bold bg-emerald-500/15 text-emerald-600 dark:text-emerald-400">
                              Already saved
                            </span>
                          )}
                          {row.stateCode && (
                            <span className="px-1.5 py-0.5 rounded text-[9px] font-semibold bg-amber-500/15 text-amber-600 dark:text-amber-400">
                              {row.stateCode}
                            </span>
                          )}
                          {row.isLunarTentative && (
                            <span className="px-1.5 py-0.5 rounded text-[9px] font-medium bg-muted text-muted-foreground">
                              Tentative
                            </span>
                          )}
                        </div>
                      </div>
                    </td>
                    <td className="px-2.5 py-2">
                      <input
                        type="date"
                        value={row.startDate}
                        onChange={(e) =>
                          updateRow(idx, {
                            startDate: e.target.value,
                            endDate: row.endDate < e.target.value ? e.target.value : row.endDate,
                          })
                        }
                        className="w-full rounded-lg border border-border/50 bg-background px-2 py-1 text-[11px] font-mono text-foreground"
                      />
                    </td>
                    <td className="px-2.5 py-2">
                      <input
                        type="date"
                        value={row.endDate}
                        min={row.startDate}
                        onChange={(e) => updateRow(idx, { endDate: e.target.value })}
                        className="w-full rounded-lg border border-border/50 bg-background px-2 py-1 text-[11px] font-mono text-foreground"
                      />
                    </td>
                    <td className="px-2.5 py-2">
                      <select
                        value={row.eventType}
                        onChange={(e) => {
                          const nextType = e.target.value as EditableRow["eventType"];
                          updateRow(idx, {
                            eventType: nextType,
                            isWorkingDay: nextType === "EVENT" || nextType === "WORKING_SATURDAY",
                          });
                        }}
                        className="w-full rounded-lg border border-border/50 bg-background px-2 py-1 text-[11px] text-foreground"
                      >
                        <option value="HOLIDAY">Holiday</option>
                        <option value="VACATION">Vacation</option>
                        <option value="EVENT">Event</option>
                        <option value="WORKING_SATURDAY">Working Sat</option>
                      </select>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </AppModal>
  );
}
