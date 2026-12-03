"use client";

import React, { useEffect, useState } from "react";
import { TemplatesTab } from "./TemplatesTab";
import {
  getEmployeeCodeConfigAction,
  updateEmployeeCodeConfigAction,
} from "../actions";
import type { EmployeeCodeConfig } from "@schoolmitra/database";
import { Sparkles, Check, RotateCcw } from "lucide-react";

interface SettingsTabProps {
  salaryTemplates: any[];
  staffList: any[];
  isAuthorizedHR: boolean;
  onRefresh?: (() => void) | undefined;
}

const ROLE_LABELS: Array<{ role: string; label: string }> = [
  { role: "PRINCIPAL", label: "Principal" },
  { role: "HR_MANAGER", label: "HR Manager" },
  { role: "SCHOOL_ADMIN", label: "School Admin" },
  { role: "TEACHER", label: "Teacher" },
  { role: "EXAM_COORDINATOR", label: "Exam Coordinator" },
  { role: "ACCOUNTANT", label: "Accountant" },
  { role: "LIBRARIAN", label: "Librarian" },
  { role: "TRANSPORT_MANAGER", label: "Transport Manager" },
  { role: "DRIVER", label: "Driver" },
  { role: "STAFF", label: "General Staff" },
];

function previewSample(config: EmployeeCodeConfig, role: string): string {
  const prefix = config.rolePrefixes[role] || "STF";
  const seq = "1".padStart(config.sequencePadding || 4, "0");
  const year = new Date().getFullYear();
  if (config.formatTemplate === "PREFIX_SEQ") return `${prefix}-${seq}`;
  if (config.formatTemplate === "SCHOOL_PREFIX_SEQ") {
    return `${config.schoolCodePrefix || "SM"}-${prefix}-${seq}`;
  }
  return `${prefix}-${year}-${seq}`;
}

export function SettingsTab({
  salaryTemplates,
  staffList,
  isAuthorizedHR,
  onRefresh,
}: SettingsTabProps) {
  const [config, setConfig] = useState<EmployeeCodeConfig | null>(null);
  const [saving, setSaving] = useState(false);
  const [savedMsg, setSavedMsg] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    getEmployeeCodeConfigAction().then((res) => {
      if (active && res.success && res.config) {
        setConfig(res.config);
      }
    });
    return () => {
      active = false;
    };
  }, []);

  const handleSave = async () => {
    if (!config || !isAuthorizedHR) return;
    setSaving(true);
    setSavedMsg(null);
    const res = await updateEmployeeCodeConfigAction(config);
    setSaving(false);
    if (res.success && res.config) {
      setConfig(res.config);
      setSavedMsg("ID format saved");
      setTimeout(() => setSavedMsg(null), 2500);
      onRefresh?.();
    } else {
      setSavedMsg(res.message || "Failed to save");
    }
  };

  return (
    <div className="space-y-6">
      {/* Employee ID Format Studio */}
      <div className="rounded-2xl border border-border/70 bg-card dark:bg-white/[0.03] p-5 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-primary" />
              <h2 className="text-sm font-semibold text-foreground dark:text-white">
                Employee ID Format Studio
              </h2>
            </div>
            <p className="text-xs text-muted-foreground mt-0.5">
              Configure automatic, collision-proof employee code generation for all staff roles (excludes Parent & Student).
            </p>
          </div>
          {isAuthorizedHR && config && (
            <div className="flex items-center gap-2">
              {savedMsg && (
                <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-600 dark:text-emerald-400">
                  <Check className="w-3.5 h-3.5" />
                  {savedMsg}
                </span>
              )}
              <button
                type="button"
                onClick={handleSave}
                disabled={saving}
                className="px-3.5 py-1.5 rounded-lg text-xs font-semibold bg-primary text-primary-foreground hover:opacity-90 disabled:opacity-50 transition-opacity"
              >
                {saving ? "Saving..." : "Save ID Policy"}
              </button>
            </div>
          )}
        </div>

        {config ? (
          <div className="space-y-4">
            {/* Format Segmented Control + Padding + Toggles */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-muted-foreground">
                  Code Pattern
                </label>
                <div className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-muted/60 dark:bg-white/[0.04] border border-border/60">
                  {(
                    [
                      { id: "PREFIX_YEAR_SEQ", label: "PRE-YR-SEQ" },
                      { id: "PREFIX_SEQ", label: "PRE-SEQ" },
                      { id: "SCHOOL_PREFIX_SEQ", label: "SCH-PRE-SEQ" },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      disabled={!isAuthorizedHR}
                      onClick={() =>
                        setConfig({ ...config, formatTemplate: opt.id })
                      }
                      className={`px-2 py-1.5 rounded-lg text-[11px] font-semibold transition-all ${
                        config.formatTemplate === opt.id
                          ? "bg-background dark:bg-white text-foreground dark:text-black shadow-sm"
                          : "text-muted-foreground hover:text-foreground"
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-muted-foreground">
                  Sequence Digits & School Prefix
                </label>
                <div className="flex items-center gap-2">
                  <select
                    disabled={!isAuthorizedHR}
                    value={config.sequencePadding}
                    onChange={(e) =>
                      setConfig({
                        ...config,
                        sequencePadding: Number(e.target.value),
                      })
                    }
                    className="px-2.5 py-1.5 rounded-lg text-xs border border-input bg-background text-foreground"
                  >
                    {[3, 4, 5, 6].map((d) => (
                      <option key={d} value={d}>
                        {d} digits
                      </option>
                    ))}
                  </select>
                  <input
                    type="text"
                    disabled={!isAuthorizedHR}
                    value={config.schoolCodePrefix}
                    maxLength={6}
                    onChange={(e) =>
                      setConfig({
                        ...config,
                        schoolCodePrefix: e.target.value.toUpperCase(),
                      })
                    }
                    placeholder="SCH"
                    className="w-24 px-2.5 py-1.5 rounded-lg text-xs font-mono uppercase border border-input bg-background text-foreground"
                  />
                </div>
              </div>

              <div className="space-y-2 pt-1">
                <label className="flex items-center gap-2 text-xs text-foreground cursor-pointer">
                  <input
                    type="checkbox"
                    disabled={!isAuthorizedHR}
                    checked={config.yearlyReset}
                    onChange={(e) =>
                      setConfig({ ...config, yearlyReset: e.target.checked })
                    }
                    className="rounded border-input"
                  />
                  Reset sequence annually
                </label>
                <label className="flex items-center gap-2 text-xs text-foreground cursor-pointer">
                  <input
                    type="checkbox"
                    disabled={!isAuthorizedHR}
                    checked={config.allowManualOverride}
                    onChange={(e) =>
                      setConfig({
                        ...config,
                        allowManualOverride: e.target.checked,
                      })
                    }
                    className="rounded border-input"
                  />
                  Allow manual Customize override
                </label>
              </div>
            </div>

            {/* Role Prefix Matrix */}
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5 pt-2 border-t border-border/60">
              {ROLE_LABELS.map(({ role, label }) => (
                <div
                  key={role}
                  className="rounded-xl border border-border/60 bg-muted/30 dark:bg-white/[0.02] p-2.5 space-y-1"
                >
                  <div className="flex items-center justify-between gap-1">
                    <span className="text-[11px] font-medium text-muted-foreground truncate">
                      {label}
                    </span>
                    <input
                      type="text"
                      disabled={!isAuthorizedHR}
                      maxLength={6}
                      value={config.rolePrefixes[role] || ""}
                      onChange={(e) =>
                        setConfig({
                          ...config,
                          rolePrefixes: {
                            ...config.rolePrefixes,
                            [role]: e.target.value.toUpperCase(),
                          },
                        })
                      }
                      className="w-14 px-1.5 py-0.5 text-[11px] font-mono font-semibold uppercase text-right rounded border border-input bg-background text-foreground"
                    />
                  </div>
                  <div className="font-mono text-xs font-semibold tabular-nums text-foreground">
                    {previewSample(config, role)}
                  </div>
                </div>
              ))}
            </div>
          </div>
        ) : (
          <div className="text-xs text-muted-foreground py-3 flex items-center gap-2">
            <RotateCcw className="w-3.5 h-3.5 animate-spin" />
            Loading Employee ID format configuration...
          </div>
        )}
      </div>

      <div>
        <h2 className="text-sm font-semibold text-foreground dark:text-white">
          HR Configuration & Salary Templates
        </h2>
        <p className="text-xs text-muted-foreground dark:text-muted-foreground mt-0.5">
          Manage salary structure templates, statutory deduction percentages, and default allowances.
        </p>
      </div>

      <TemplatesTab
        salaryTemplates={salaryTemplates}
        staffList={staffList}
        isAuthorizedHR={isAuthorizedHR}
        onRefresh={onRefresh}
      />
    </div>
  );
}
