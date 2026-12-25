import {
  filterPresetHolidaysByWindow,
  type HolidayCandidate,
  type HolidayCalendarEventType,
} from "./holidayPresets";

export const GOOGLE_INDIA_HOLIDAYS_ICS_URL =
  "https://calendar.google.com/calendar/ical/en.indian%23holiday%40group.v.calendar.google.com/public/basic.ics";

const MAX_ICS_BYTES = 2 * 1024 * 1024; // 2 MB strict streaming cap
const FETCH_TIMEOUT_MS = 8000;
const MAX_REDIRECT_HOPS = 2;

const OBSERVANCE_KEYWORDS = [
  "valentine",
  "mother's day",
  "mothers day",
  "father's day",
  "fathers day",
  "friendship day",
  "halloween",
  "april fool",
  "teachers' day",
  "teachers day",
  "children's day",
  "childrens day",
  "first day of",
  "equinox",
  "solstice",
];

/**
 * Strict SSRF guard: permits ONLY public Google Calendar iCal (.ics) HTTPS URLs.
 * Rejects http:, custom ports, embedded credentials, loopback/private IPs,
 * non-Google hostnames, and non-/calendar/ical/ paths.
 */
export function validateGoogleIcsUrl(rawUrl: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error("Invalid URL format. Please provide a valid Google Calendar .ics URL.");
  }

  if (parsed.protocol !== "https:") {
    throw new Error("Only HTTPS Google Calendar URLs are permitted.");
  }
  if (parsed.hostname.toLowerCase() !== "calendar.google.com") {
    throw new Error("Only calendar.google.com public iCal URLs are permitted.");
  }
  if (parsed.port !== "") {
    throw new Error("Custom ports are not permitted on Google Calendar URLs.");
  }
  if (parsed.username !== "" || parsed.password !== "") {
    throw new Error("Credentials are not permitted inside Google Calendar URLs.");
  }
  if (!parsed.pathname.startsWith("/calendar/ical/") || !parsed.pathname.toLowerCase().endsWith(".ics")) {
    throw new Error("URL must be a public Google Calendar .ics path (/calendar/ical/.../*.ics).");
  }

  return parsed;
}

/**
 * Unfolds RFC 5545 folded lines (\r\n or \n followed by single space or tab).
 */
export function unfoldIcsLines(raw: string): string[] {
  const unfolded = raw
    .replace(/\r\n[ \t]/g, "")
    .replace(/\n[ \t]/g, "")
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n");
  return unfolded.split("\n");
}

/**
 * Unescapes RFC 5545 TEXT tokens (\, \; \n \N \\).
 */
export function unescapeIcsText(val: string): string {
  return val
    .replace(/\\n/gi, "\n")
    .replace(/\\,/g, ",")
    .replace(/\\;/g, ";")
    .replace(/\\\\/g, "\\")
    .trim();
}

/**
 * Escapes RFC 5545 TEXT values and neutralizes raw CRLF injection.
 */
export function escapeIcsText(val: string | null | undefined): string {
  if (!val) return "";
  return String(val)
    .replace(/\\/g, "\\\\")
    .replace(/\r\n|\r|\n/g, "\\n")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,");
}

function addDaysIso(isoDate: string, days: number): string {
  const [y, m, d] = isoDate.split("-").map(Number);
  const dt = new Date(Date.UTC(y!, (m! - 1), d!));
  dt.setUTCDate(dt.getUTCDate() + days);
  const yy = dt.getUTCFullYear();
  const mm = String(dt.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(dt.getUTCDate()).padStart(2, "0");
  return `${yy}-${mm}-${dd}`;
}

function toIsoDateInIst(date: Date): string {
  // Format strictly in Asia/Kolkata (IST) so custom timed events don't shift a day backward
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  return formatter.format(date);
}

function parseIcsDateValue(rawValue: string): { isoDate: string; isAllDay: boolean } | null {
  const clean = rawValue.trim();
  const dateOnly = clean.match(/^(\d{4})(\d{2})(\d{2})$/);
  if (dateOnly) {
    return {
      isoDate: `${dateOnly[1]}-${dateOnly[2]}-${dateOnly[3]}`,
      isAllDay: true,
    };
  }

  const utcDateTime = clean.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/);
  if (utcDateTime) {
    const dt = new Date(
      Date.UTC(
        Number(utcDateTime[1]),
        Number(utcDateTime[2]) - 1,
        Number(utcDateTime[3]),
        Number(utcDateTime[4]),
        Number(utcDateTime[5]),
        Number(utcDateTime[6]),
      ),
    );
    return { isoDate: toIsoDateInIst(dt), isAllDay: false };
  }

  const localDateTime = clean.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})$/);
  if (localDateTime) {
    // Treat floating / TZID=Asia/Kolkata date-time directly as local calendar date
    return {
      isoDate: `${localDateTime[1]}-${localDateTime[2]}-${localDateTime[3]}`,
      isAllDay: false,
    };
  }

  return null;
}

/**
 * Parses RFC 5545 VEVENT blocks into normalized HolidayCandidates filtered by
 * overlapping academic year window (event.endDate >= windowStart && event.startDate <= windowEnd).
 */
export function parseIcsEvents(
  icsText: string,
  windowStart: string,
  windowEnd: string,
): HolidayCandidate[] {
  const lines = unfoldIcsLines(icsText);
  const events: HolidayCandidate[] = [];
  const seen = new Set<string>();

  let inEvent = false;
  let summary = "";
  let description = "";
  let status = "";
  let dtStartRaw = "";
  let dtEndRaw = "";
  let uid = "";

  const flush = () => {
    if (!inEvent) return;
    inEvent = false;
    if (status.toUpperCase() === "CANCELLED") return;
    if (!summary || !dtStartRaw) return;

    const startParsed = parseIcsDateValue(dtStartRaw);
    if (!startParsed) return;

    let endDate = startParsed.isoDate;
    if (dtEndRaw) {
      const endParsed = parseIcsDateValue(dtEndRaw);
      if (endParsed) {
        // RFC 5545: all-day DTEND;VALUE=DATE is EXCLUSIVE -> convert to inclusive endDate
        endDate = endParsed.isAllDay ? addDaysIso(endParsed.isoDate, -1) : endParsed.isoDate;
        if (endDate < startParsed.isoDate) {
          endDate = startParsed.isoDate;
        }
      }
    }

    // Multi-day overlap check against academic year window
    if (endDate < windowStart || startParsed.isoDate > windowEnd) return;

    const cleanTitle = unescapeIcsText(summary).slice(0, 140);
    const cleanDesc = unescapeIcsText(description).slice(0, 500);
    if (!cleanTitle) return;

    const dedupeKey = `${startParsed.isoDate}|${cleanTitle.toLowerCase()}`;
    if (seen.has(dedupeKey)) return;
    seen.add(dedupeKey);

    const lower = `${cleanTitle} ${cleanDesc}`.toLowerCase();
    const isObservance = OBSERVANCE_KEYWORDS.some((kw) => lower.includes(kw));
    const isMultiDay = endDate > startParsed.isoDate;

    const eventType: HolidayCalendarEventType = isObservance
      ? "EVENT"
      : isMultiDay
        ? "VACATION"
        : "HOLIDAY";
    const isWorkingDay = eventType === "EVENT";

    events.push({
      key: `gcal:${uid || dedupeKey}`,
      title: cleanTitle,
      eventType,
      startDate: startParsed.isoDate,
      endDate,
      description: cleanDesc || (isObservance ? "Observance imported from Google Calendar" : "Holiday imported from Google Calendar"),
      isWorkingDay,
      category: isObservance ? "OBSERVANCE" : "FESTIVAL",
      selectedByDefault: !isObservance,
    });
  };

  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed === "BEGIN:VEVENT") {
      inEvent = true;
      summary = "";
      description = "";
      status = "";
      dtStartRaw = "";
      dtEndRaw = "";
      uid = "";
      continue;
    }
    if (trimmed === "END:VEVENT") {
      flush();
      continue;
    }
    if (!inEvent) continue;

    const colonIdx = line.indexOf(":");
    if (colonIdx === -1) continue;
    const keyPart = line.slice(0, colonIdx).toUpperCase();
    const valPart = line.slice(colonIdx + 1);
    const propName = keyPart.split(";")[0];

    if (propName === "SUMMARY") summary = valPart;
    else if (propName === "DESCRIPTION") description = valPart;
    else if (propName === "STATUS") status = valPart.trim();
    else if (propName === "DTSTART") dtStartRaw = valPart;
    else if (propName === "DTEND") dtEndRaw = valPart;
    else if (propName === "UID") uid = valPart.trim();
  }

  return events.sort((a, b) => a.startDate.localeCompare(b.startDate) || a.title.localeCompare(b.title));
}

async function readStreamWithLimit(res: Response, maxBytes: number): Promise<string> {
  if (!res.body) {
    const txt = await res.text();
    if (Buffer.byteLength(txt, "utf8") > maxBytes) {
      throw new Error("Google Calendar feed exceeded maximum allowed size (2 MB).");
    }
    return txt;
  }

  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        totalBytes += value.byteLength;
        if (totalBytes > maxBytes) {
          await reader.cancel("Response exceeded 2 MB limit");
          throw new Error("Google Calendar feed exceeded maximum allowed size (2 MB).");
        }
        chunks.push(value);
      }
    }
  } finally {
    reader.releaseLock();
  }

  const combined = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder("utf-8").decode(combined);
}

/**
 * Fetches a validated Google Calendar .ics feed with:
 * - redirect: "manual" (re-validates every Location hop against allowlist, max 2 hops)
 * - 8-second AbortSignal timeout
 * - Streaming 2 MB size cap
 * Falls back cleanly to the built-in India/State preset pack when offline or blocked.
 */
export async function fetchGoogleHolidayFeed(params: {
  url?: string | undefined;
  windowStart: string;
  windowEnd: string;
  stateCode?: string | null | undefined;
  allowFallback?: boolean | undefined;
}): Promise<{
  source: "google_calendar" | "preset_fallback";
  warning?: string | undefined;
  events: HolidayCandidate[];
}> {
  const initialUrl = validateGoogleIcsUrl(params.url || GOOGLE_INDIA_HOLIDAYS_ICS_URL);
  const allowFallback = params.allowFallback ?? true;

  try {
    let currentUrl = initialUrl;
    let res: Response | null = null;

    for (let hop = 0; hop <= MAX_REDIRECT_HOPS; hop++) {
      res = await fetch(currentUrl.toString(), {
        method: "GET",
        redirect: "manual",
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
        headers: {
          Accept: "text/calendar, text/plain;q=0.9",
          "User-Agent": "SchoolMitra-ERP-Calendar/1.0",
        },
      });

      if (res.status >= 300 && res.status < 400) {
        const loc = res.headers.get("location");
        if (!loc || hop === MAX_REDIRECT_HOPS) {
          throw new Error("Google Calendar redirect rejected or exceeded hop limit.");
        }
        const resolved = new URL(loc, currentUrl);
        currentUrl = validateGoogleIcsUrl(resolved.toString());
        continue;
      }
      break;
    }

    if (!res || !res.ok) {
      throw new Error(`Google Calendar returned HTTP ${res?.status ?? "unknown"}`);
    }

    const icsText = await readStreamWithLimit(res, MAX_ICS_BYTES);
    if (!icsText.includes("BEGIN:VCALENDAR")) {
      throw new Error("Response is not a valid iCalendar (.ics) document.");
    }

    const events = parseIcsEvents(icsText, params.windowStart, params.windowEnd);
    return { source: "google_calendar", events };
  } catch (err: unknown) {
    if (!allowFallback) {
      throw err;
    }
    const reason = err instanceof Error ? err.message : "Network unavailable";
    return {
      source: "preset_fallback",
      warning: `Live Google Calendar fetch failed (${reason}). Loaded built-in official India & state holiday pack instead.`,
      events: filterPresetHolidaysByWindow(
        params.windowStart,
        params.windowEnd,
        params.stateCode,
      ),
    };
  }
}

export interface ExportableCalendarEvent {
  id: string;
  title: string;
  eventType: string;
  startDate: string; // inclusive YYYY-MM-DD
  endDate: string; // inclusive YYYY-MM-DD
  description?: string | null;
}

/**
 * Generates RFC 5545 .ics export text with CRLF line endings,
 * exclusive DTEND (+1 day for all-day events), and escaped TEXT properties.
 */
export function generateIcsFromCalendarEvents(
  events: ExportableCalendarEvent[],
  schoolName: string,
): string {
  const safeCalName = escapeIcsText(`${schoolName} Academic Calendar`);
  const dtStamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");

  const lines: string[] = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//SchoolMitra ERP//Academic Calendar//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    `X-WR-CALNAME:${safeCalName}`,
    "X-WR-TIMEZONE:Asia/Kolkata",
  ];

  for (const ev of events) {
    const startCompact = ev.startDate.replace(/-/g, "");
    // RFC 5545 all-day DTEND;VALUE=DATE is EXCLUSIVE (+1 day so multi-day vacations keep final day)
    const inclusiveEnd = ev.endDate >= ev.startDate ? ev.endDate : ev.startDate;
    const exclusiveEnd = addDaysIso(inclusiveEnd, 1).replace(/-/g, "");
    const safeUid = escapeIcsText(`${ev.id}@schoolmitra.erp`).replace(/\\,/g, "");
    const safeSummary = escapeIcsText(ev.title);
    const safeDesc = escapeIcsText(ev.description || ev.eventType);

    lines.push(
      "BEGIN:VEVENT",
      `UID:${safeUid}`,
      `DTSTAMP:${dtStamp}`,
      `DTSTART;VALUE=DATE:${startCompact}`,
      `DTEND;VALUE=DATE:${exclusiveEnd}`,
      `SUMMARY:${safeSummary}`,
      `DESCRIPTION:${safeDesc}`,
      `CATEGORIES:${escapeIcsText(ev.eventType)}`,
      "END:VEVENT",
    );
  }

  lines.push("END:VCALENDAR", "");
  return lines.join("\r\n");
}
