"use client";

import { useEffect, useRef } from "react";

export type TallyHotVoucherType =
  | "CONTRA"
  | "PAYMENT"
  | "RECEIPT"
  | "JOURNAL"
  | "SALES"
  | "PURCHASE";

export interface TallyHotkeyOptions {
  enabled?: boolean | undefined;
  onVoucherType?: ((type: TallyHotVoucherType) => void) | undefined;
  onDateFilterFocus?: (() => void) | undefined;
  onTogglePdc?: (() => void) | undefined;
  onEscape?: (() => void) | undefined;
}

const KEY_TO_VOUCHER: Record<string, TallyHotVoucherType> = {
  F4: "CONTRA",
  F5: "PAYMENT",
  F6: "RECEIPT",
  F7: "JOURNAL",
  F8: "SALES",
  F9: "PURCHASE",
};

/**
 * Tally.ERP 9 keyboard workflow shortcuts (F4–F9 voucher entry, Alt+F2 period filter,
 * Alt+T Post-Dated toggle, Esc dismissal) for Accounts Hub & Vouchers screens.
 */
export function useTallyHotkeys(options: TallyHotkeyOptions) {
  const ref = useRef<TallyHotkeyOptions>(options);
  ref.current = options;

  const enabled = options.enabled ?? true;

  useEffect(() => {
    if (!enabled) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      const current = ref.current;

      if (event.key === "Escape" && current.onEscape) {
        current.onEscape();
        return;
      }

      if (event.altKey && event.key === "F2" && current.onDateFilterFocus) {
        event.preventDefault();
        current.onDateFilterFocus();
        return;
      }

      if (
        event.altKey &&
        (event.key === "t" || event.key === "T") &&
        current.onTogglePdc
      ) {
        event.preventDefault();
        current.onTogglePdc();
        return;
      }

      if (!event.altKey && !event.ctrlKey && !event.metaKey && current.onVoucherType) {
        const mapped = KEY_TO_VOUCHER[event.key];
        if (mapped) {
          event.preventDefault();
          current.onVoucherType(mapped);
        }
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [enabled]);
}
