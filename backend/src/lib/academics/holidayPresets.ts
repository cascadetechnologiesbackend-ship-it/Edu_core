export type HolidayCalendarEventType =
  | "HOLIDAY"
  | "VACATION"
  | "EVENT"
  | "WORKING_SATURDAY";

export interface HolidayCandidate {
  key: string;
  title: string;
  eventType: HolidayCalendarEventType;
  startDate: string; // inclusive YYYY-MM-DD
  endDate: string; // inclusive YYYY-MM-DD
  description: string;
  isWorkingDay: boolean;
  category: "NATIONAL" | "FESTIVAL" | "STATE" | "OBSERVANCE";
  stateCode?: string;
  isLunarTentative?: boolean;
  selectedByDefault: boolean;
}

export const SUPPORTED_HOLIDAY_STATES = [
  { code: "KA", name: "Karnataka" },
  { code: "MH", name: "Maharashtra" },
  { code: "TN", name: "Tamil Nadu" },
  { code: "KL", name: "Kerala" },
  { code: "DL", name: "Delhi" },
] as const;

export type SupportedStateCode = (typeof SUPPORTED_HOLIDAY_STATES)[number]["code"];

export function normalizeStateCode(raw?: string | null): SupportedStateCode | null {
  if (!raw) return null;
  const s = raw.trim().toLowerCase();
  if (s === "ka" || s.includes("karnataka")) return "KA";
  if (s === "mh" || s.includes("maharashtra")) return "MH";
  if (s === "tn" || s.includes("tamil")) return "TN";
  if (s === "kl" || s.includes("kerala")) return "KL";
  if (s === "dl" || s.includes("delhi")) return "DL";
  return null;
}

interface RawPreset {
  title: string;
  startDate: string;
  endDate?: string;
  eventType: HolidayCalendarEventType;
  description: string;
  category: HolidayCandidate["category"];
  states?: SupportedStateCode[];
  isLunarTentative?: boolean;
  selectedByDefault?: boolean;
}

// Curated Official India National, Common Festival & State Holidays (2026–2028)
// Note: Lunar festival dates are tentative and editable inline before saving.
const INDIA_HOLIDAY_PRESETS: RawPreset[] = [
  // ── 2026 (Jan–Dec) ──────────────────────────────────────────────────────────
  { title: "New Year's Day", startDate: "2026-01-01", eventType: "HOLIDAY", category: "FESTIVAL", description: "New Year holiday", selectedByDefault: true },
  { title: "Makar Sankranti / Pongal", startDate: "2026-01-14", eventType: "HOLIDAY", category: "FESTIVAL", description: "Harvest festival" },
  { title: "Republic Day", startDate: "2026-01-26", eventType: "HOLIDAY", category: "NATIONAL", description: "National gazetted holiday" },
  { title: "Maha Shivaratri", startDate: "2026-02-15", eventType: "HOLIDAY", category: "FESTIVAL", description: "Festival holiday (tentative lunar date)", isLunarTentative: true },
  { title: "Holi", startDate: "2026-03-04", eventType: "HOLIDAY", category: "FESTIVAL", description: "Festival of colours (tentative lunar date)", isLunarTentative: true },
  { title: "Ugadi", startDate: "2026-03-19", eventType: "HOLIDAY", category: "STATE", states: ["KA"], description: "Karnataka New Year (tentative lunar date)", isLunarTentative: true },
  { title: "Gudi Padwa", startDate: "2026-03-19", eventType: "HOLIDAY", category: "STATE", states: ["MH"], description: "Maharashtra New Year (tentative lunar date)", isLunarTentative: true },
  { title: "Eid-ul-Fitr (Ramzan)", startDate: "2026-03-21", eventType: "HOLIDAY", category: "FESTIVAL", description: "Festival holiday (subject to moon sighting)", isLunarTentative: true },
  { title: "Ram Navami", startDate: "2026-03-26", eventType: "HOLIDAY", category: "FESTIVAL", description: "Festival holiday (tentative lunar date)", isLunarTentative: true },
  { title: "Mahavir Jayanti", startDate: "2026-03-31", eventType: "HOLIDAY", category: "FESTIVAL", description: "Gazetted festival holiday", isLunarTentative: true },

  // ── 2026–27 Academic Session (Apr 2026 – Mar 2027) ─────────────────────────
  { title: "Good Friday", startDate: "2026-04-03", eventType: "HOLIDAY", category: "FESTIVAL", description: "Gazetted Christian holiday" },
  { title: "Dr. B. R. Ambedkar Jayanti", startDate: "2026-04-14", eventType: "HOLIDAY", category: "NATIONAL", description: "National observance / holiday" },
  { title: "Tamil New Year (Puthandu)", startDate: "2026-04-14", eventType: "HOLIDAY", category: "STATE", states: ["TN"], description: "Tamil New Year holiday" },
  { title: "Vishu", startDate: "2026-04-15", eventType: "HOLIDAY", category: "STATE", states: ["KL"], description: "Kerala New Year holiday" },
  { title: "Basava Jayanti", startDate: "2026-04-20", eventType: "HOLIDAY", category: "STATE", states: ["KA"], description: "Karnataka state holiday (tentative lunar date)", isLunarTentative: true },
  { title: "Labour Day / May Day", startDate: "2026-05-01", eventType: "HOLIDAY", category: "NATIONAL", description: "International Workers' Day" },
  { title: "Maharashtra Day", startDate: "2026-05-01", eventType: "HOLIDAY", category: "STATE", states: ["MH"], description: "Maharashtra Statehood Day" },
  { title: "Buddha Purnima", startDate: "2026-05-01", eventType: "HOLIDAY", category: "FESTIVAL", description: "Gazetted festival holiday (tentative lunar date)", isLunarTentative: true },
  { title: "Bakrid (Eid-ul-Adha)", startDate: "2026-05-27", eventType: "HOLIDAY", category: "FESTIVAL", description: "Festival holiday (subject to moon sighting)", isLunarTentative: true },
  { title: "Muharram", startDate: "2026-06-26", eventType: "HOLIDAY", category: "FESTIVAL", description: "Observance holiday (subject to moon sighting)", isLunarTentative: true },
  { title: "Independence Day", startDate: "2026-08-15", eventType: "HOLIDAY", category: "NATIONAL", description: "National gazetted holiday" },
  { title: "Varalakshmi Vrata", startDate: "2026-08-21", eventType: "HOLIDAY", category: "STATE", states: ["KA", "TN"], description: "Regional festival holiday (tentative lunar date)", isLunarTentative: true },
  { title: "Milad-un-Nabi (Eid-e-Milad)", startDate: "2026-08-26", eventType: "HOLIDAY", category: "FESTIVAL", description: "Festival holiday (subject to moon sighting)", isLunarTentative: true },
  { title: "Onam (Thiruvonam)", startDate: "2026-08-26", eventType: "HOLIDAY", category: "STATE", states: ["KL"], description: "Kerala harvest festival" },
  { title: "Raksha Bandhan", startDate: "2026-08-28", eventType: "HOLIDAY", category: "FESTIVAL", description: "Festival holiday (tentative lunar date)", isLunarTentative: true },
  { title: "Krishna Janmashtami", startDate: "2026-09-04", eventType: "HOLIDAY", category: "FESTIVAL", description: "Festival holiday (tentative lunar date)", isLunarTentative: true },
  { title: "Teachers' Day", startDate: "2026-09-05", eventType: "EVENT", category: "OBSERVANCE", description: "Celebrated on campus (working day)", selectedByDefault: false },
  { title: "Ganesh Chaturthi", startDate: "2026-09-14", eventType: "HOLIDAY", category: "FESTIVAL", description: "Major festival holiday (tentative lunar date)", isLunarTentative: true },
  { title: "Mahatma Gandhi Jayanti", startDate: "2026-10-02", eventType: "HOLIDAY", category: "NATIONAL", description: "National gazetted holiday" },
  { title: "Ayudha Puja / Mahanavami", startDate: "2026-10-19", eventType: "HOLIDAY", category: "FESTIVAL", description: "Navaratri / Dasara festival (tentative)", isLunarTentative: true },
  { title: "Dussehra / Vijayadashami", startDate: "2026-10-20", eventType: "HOLIDAY", category: "FESTIVAL", description: "Major festival holiday (tentative lunar date)", isLunarTentative: true },
  { title: "Kannada Rajyotsava", startDate: "2026-11-01", eventType: "HOLIDAY", category: "STATE", states: ["KA"], description: "Karnataka Formation Day" },
  { title: "Deepavali / Diwali", startDate: "2026-11-08", endDate: "2026-11-10", eventType: "VACATION", category: "FESTIVAL", description: "Festival of lights break (tentative lunar dates)", isLunarTentative: true },
  { title: "Children's Day", startDate: "2026-11-14", eventType: "EVENT", category: "OBSERVANCE", description: "Campus celebration (working day)", selectedByDefault: false },
  { title: "Guru Nanak Jayanti", startDate: "2026-11-24", eventType: "HOLIDAY", category: "FESTIVAL", description: "Gazetted festival holiday (tentative lunar date)", isLunarTentative: true },
  { title: "Kanakadasa Jayanti", startDate: "2026-11-27", eventType: "HOLIDAY", category: "STATE", states: ["KA"], description: "Karnataka state holiday (tentative lunar date)", isLunarTentative: true },
  { title: "Christmas Day", startDate: "2026-12-25", eventType: "HOLIDAY", category: "FESTIVAL", description: "Gazetted Christian holiday" },

  // ── Early 2027 (Jan–Mar 2027) & 2027–28 ────────────────────────────────────
  { title: "New Year's Day", startDate: "2027-01-01", eventType: "HOLIDAY", category: "FESTIVAL", description: "New Year holiday" },
  { title: "Makar Sankranti / Pongal", startDate: "2027-01-14", eventType: "HOLIDAY", category: "FESTIVAL", description: "Harvest festival" },
  { title: "Republic Day", startDate: "2027-01-26", eventType: "HOLIDAY", category: "NATIONAL", description: "National gazetted holiday" },
  { title: "Maha Shivaratri", startDate: "2027-03-06", eventType: "HOLIDAY", category: "FESTIVAL", description: "Festival holiday (tentative lunar date)", isLunarTentative: true },
  { title: "Eid-ul-Fitr (Ramzan)", startDate: "2027-03-10", eventType: "HOLIDAY", category: "FESTIVAL", description: "Festival holiday (subject to moon sighting)", isLunarTentative: true },
  { title: "Holi", startDate: "2027-03-22", eventType: "HOLIDAY", category: "FESTIVAL", description: "Festival of colours (tentative lunar date)", isLunarTentative: true },
  { title: "Good Friday", startDate: "2027-03-26", eventType: "HOLIDAY", category: "FESTIVAL", description: "Gazetted Christian holiday" },
  { title: "Ugadi", startDate: "2027-04-07", eventType: "HOLIDAY", category: "STATE", states: ["KA"], description: "Karnataka New Year (tentative lunar date)", isLunarTentative: true },
  { title: "Gudi Padwa", startDate: "2027-04-07", eventType: "HOLIDAY", category: "STATE", states: ["MH"], description: "Maharashtra New Year (tentative lunar date)", isLunarTentative: true },
  { title: "Dr. B. R. Ambedkar Jayanti", startDate: "2027-04-14", eventType: "HOLIDAY", category: "NATIONAL", description: "National observance / holiday" },
  { title: "Tamil New Year (Puthandu)", startDate: "2027-04-14", eventType: "HOLIDAY", category: "STATE", states: ["TN"], description: "Tamil New Year holiday" },
  { title: "Vishu", startDate: "2027-04-15", eventType: "HOLIDAY", category: "STATE", states: ["KL"], description: "Kerala New Year holiday" },
  { title: "Labour Day / May Day", startDate: "2027-05-01", eventType: "HOLIDAY", category: "NATIONAL", description: "International Workers' Day" },
  { title: "Maharashtra Day", startDate: "2027-05-01", eventType: "HOLIDAY", category: "STATE", states: ["MH"], description: "Maharashtra Statehood Day" },
  { title: "Bakrid (Eid-ul-Adha)", startDate: "2027-05-17", eventType: "HOLIDAY", category: "FESTIVAL", description: "Festival holiday (subject to moon sighting)", isLunarTentative: true },
  { title: "Independence Day", startDate: "2027-08-15", eventType: "HOLIDAY", category: "NATIONAL", description: "National gazetted holiday" },
  { title: "Ganesh Chaturthi", startDate: "2027-09-04", eventType: "HOLIDAY", category: "FESTIVAL", description: "Major festival holiday (tentative lunar date)", isLunarTentative: true },
  { title: "Mahatma Gandhi Jayanti", startDate: "2027-10-02", eventType: "HOLIDAY", category: "NATIONAL", description: "National gazetted holiday" },
  { title: "Dussehra / Vijayadashami", startDate: "2027-10-09", eventType: "HOLIDAY", category: "FESTIVAL", description: "Major festival holiday (tentative lunar date)", isLunarTentative: true },
  { title: "Deepavali / Diwali", startDate: "2027-10-29", eventType: "VACATION", category: "FESTIVAL", description: "Festival of lights break (tentative lunar date)", isLunarTentative: true },
  { title: "Kannada Rajyotsava", startDate: "2027-11-01", eventType: "HOLIDAY", category: "STATE", states: ["KA"], description: "Karnataka Formation Day" },
  { title: "Christmas Day", startDate: "2027-12-25", eventType: "HOLIDAY", category: "FESTIVAL", description: "Gazetted Christian holiday" },
];

export function filterPresetHolidaysByWindow(
  windowStart: string,
  windowEnd: string,
  stateCode?: string | null,
): HolidayCandidate[] {
  const normalizedState = normalizeStateCode(stateCode);
  const seen = new Set<string>();
  const result: HolidayCandidate[] = [];

  for (const p of INDIA_HOLIDAY_PRESETS) {
    const endDate = p.endDate || p.startDate;
    // Match multi-day overlap against academic year window
    if (endDate < windowStart || p.startDate > windowEnd) continue;

    // Filter state-specific holidays if a state pack applies
    if (p.states && p.states.length > 0) {
      if (!normalizedState || !p.states.includes(normalizedState)) continue;
    }

    const dedupeKey = `${p.startDate}|${p.title.trim().toLowerCase()}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);

    const isWorkingDay =
      p.eventType === "EVENT" || p.eventType === "WORKING_SATURDAY";

    result.push({
      key: `preset:${p.startDate}:${p.title.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`,
      title: p.title,
      eventType: p.eventType,
      startDate: p.startDate,
      endDate,
      description: p.description,
      isWorkingDay,
      category: p.category,
      ...(normalizedState && p.states?.includes(normalizedState)
        ? { stateCode: normalizedState }
        : {}),
      ...(p.isLunarTentative ? { isLunarTentative: true } : {}),
      selectedByDefault: p.selectedByDefault ?? true,
    });
  }

  return result.sort((a, b) => a.startDate.localeCompare(b.startDate) || a.title.localeCompare(b.title));
}
