"use client";

import React, { useState } from "react";
import { Check, Loader2, Sparkles } from "lucide-react";
import { toast } from "sonner";
import {
  HR_DEPARTMENT_PRESETS,
  type DepartmentPackPreset,
} from "@schoolmitra/validators/hrDepartmentPresets";
import { seedDepartmentRolePresets } from "../actions";

interface DepartmentPackPickerProps {
  existingDepartmentNames?: string[];
  onSeeded: () => void;
  onClose?: () => void;
  title?: string;
  description?: string;
}

export function DepartmentPackPicker({
  existingDepartmentNames = [],
  onSeeded,
  onClose,
  title = "Quick-Start Department & Role Packs",
  description = "Select the departments your school runs. Standard teaching and non-teaching roles are created automatically — zero privileged admin roles included.",
}: DepartmentPackPickerProps) {
  const existingLower = new Set(
    existingDepartmentNames.map((n) => n.trim().toLowerCase()),
  );

  const [selectedKeys, setSelectedKeys] = useState<string[]>(() =>
    HR_DEPARTMENT_PRESETS.filter(
      (p) => !existingLower.has(p.name.trim().toLowerCase()),
    ).map((p) => p.key),
  );
  const [submitting, setSubmitting] = useState(false);

  const toggleKey = (key: string) => {
    setSelectedKeys((prev) =>
      prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key],
    );
  };

  const handleApply = async () => {
    if (selectedKeys.length === 0) {
      toast.error("Select at least one department pack.");
      return;
    }
    setSubmitting(true);
    try {
      const res = await seedDepartmentRolePresets(selectedKeys);
      if (res.success) {
        toast.success(
          res.message ||
            `Added ${res.createdDepartments} department(s) and ${res.createdDesignations} role(s).`,
        );
        onSeeded();
        onClose?.();
      } else {
        toast.error(res.message || "Failed to add department packs.");
      }
    } catch (err: any) {
      toast.error(err?.message || "Failed to add department packs.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="rounded-2xl border border-border/60 bg-card p-5 space-y-4 shadow-xs">
      <div className="flex items-start gap-3">
        <div className="w-9 h-9 rounded-xl bg-[#007AFF]/12 text-[#007AFF] dark:text-[#0A84FF] flex items-center justify-center shrink-0">
          <Sparkles className="w-4 h-4" />
        </div>
        <div>
          <h3 className="text-sm font-semibold text-foreground">{title}</h3>
          <p className="text-xs text-muted-foreground mt-0.5 leading-relaxed">
            {description}
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
        {HR_DEPARTMENT_PRESETS.map((pack: DepartmentPackPreset) => {
          const alreadyExists = existingLower.has(pack.name.trim().toLowerCase());
          const selected = selectedKeys.includes(pack.key);

          return (
            <button
              key={pack.key}
              type="button"
              onClick={() => toggleKey(pack.key)}
              className={`p-3.5 rounded-xl border text-left transition-all flex flex-col justify-between gap-2 ${
                selected
                  ? "bg-[#007AFF]/8 border-[#007AFF] ring-1 ring-[#007AFF]/30"
                  : "bg-muted/25 border-border/50 hover:border-border"
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="flex items-center gap-1.5">
                    <span className="text-xs font-semibold text-foreground">
                      {pack.name}
                    </span>
                    {alreadyExists && (
                      <span className="text-[10px] px-1.5 py-0.5 rounded bg-muted text-muted-foreground">
                        Added
                      </span>
                    )}
                  </div>
                  <p className="text-[11px] text-muted-foreground mt-0.5 leading-snug">
                    {pack.description}
                  </p>
                </div>
                <span
                  className={`w-5 h-5 rounded-full flex items-center justify-center border shrink-0 transition ${
                    selected
                      ? "bg-[#007AFF] border-[#007AFF] text-white"
                      : "border-border/70 bg-background"
                  }`}
                >
                  {selected && <Check className="w-3 h-3" />}
                </span>
              </div>

              <div className="flex flex-wrap gap-1 pt-1">
                {pack.designations.map((d) => (
                  <span
                    key={d.name}
                    className="text-[10px] px-1.5 py-0.5 rounded bg-muted/60 text-muted-foreground"
                  >
                    {d.name}
                  </span>
                ))}
              </div>
            </button>
          );
        })}
      </div>

      <div className="flex items-center justify-end gap-2 pt-2 border-t border-border/40">
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            className="px-3.5 py-2 rounded-xl text-xs font-medium text-muted-foreground hover:text-foreground transition"
          >
            Cancel
          </button>
        )}
        <button
          type="button"
          disabled={submitting || selectedKeys.length === 0}
          onClick={handleApply}
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#007AFF] dark:bg-[#0A84FF] text-white text-xs font-semibold hover:opacity-95 disabled:opacity-50 transition"
        >
          {submitting ? (
            <>
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
              Adding Packs...
            </>
          ) : (
            <>
              <Sparkles className="w-3.5 h-3.5" />
              Add Selected Packs ({selectedKeys.length})
            </>
          )}
        </button>
      </div>
    </div>
  );
}
