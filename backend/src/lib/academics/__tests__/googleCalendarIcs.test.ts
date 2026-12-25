import { describe, expect, it } from "vitest";
import {
  escapeIcsText,
  generateIcsFromCalendarEvents,
  GOOGLE_INDIA_HOLIDAYS_ICS_URL,
  parseIcsEvents,
  validateGoogleIcsUrl,
} from "../googleCalendarIcs";
import { filterPresetHolidaysByWindow } from "../holidayPresets";
import {
  bulkSaveCalendarEvents,
  previewHolidayImport,
} from "../calendarService";

describe("validateGoogleIcsUrl (SSRF allowlist guard)", () => {
  it("accepts official Google Calendar public .ics HTTPS URL", () => {
    const parsed = validateGoogleIcsUrl(GOOGLE_INDIA_HOLIDAYS_ICS_URL);
    expect(parsed.hostname).toBe("calendar.google.com");
    expect(parsed.protocol).toBe("https:");
  });

  it("rejects http:, localhost, 127.0.0.1, custom ports, credentials, non-ical paths, and foreign domains", () => {
    const badUrls = [
      "http://calendar.google.com/calendar/ical/en.indian%23holiday%40group.v.calendar.google.com/public/basic.ics",
      "https://localhost/calendar/ical/test/basic.ics",
      "https://127.0.0.1/calendar/ical/test/basic.ics",
      "https://calendar.google.com:8443/calendar/ical/test/basic.ics",
      "https://user:pass@calendar.google.com/calendar/ical/test/basic.ics",
      "https://calendar.google.com/other/path/basic.ics",
      "https://calendar.google.com/calendar/ical/test/basic.txt",
      "https://evil.example.com/calendar/ical/test/basic.ics",
      "not-a-url",
    ];
    for (const url of badUrls) {
      expect(() => validateGoogleIcsUrl(url)).toThrow();
    }
  });
});

describe("parseIcsEvents (RFC 5545 parsing)", () => {
  it("unfolds lines, unescapes tokens, skips STATUS:CANCELLED, converts exclusive DTEND, and matches overlapping windows", () => {
    const ics = [
      "BEGIN:VCALENDAR",
      "VERSION:2.0",
      // Multi-day vacation overlapping start of window (2026-03-31 to 2026-04-02 inclusive -> DTEND 20260403)
      "BEGIN:VEVENT",
      "UID:vac-1",
      "DTSTART;VALUE=DATE:20260331",
      "DTEND;VALUE=DATE:20260403",
      "SUMMARY:Spring Break\\, School",
      " Long Vacation",
      "DESCRIPTION:Line 1\\nLine 2\\; note",
      "END:VEVENT",
      // Cancelled event should be skipped
      "BEGIN:VEVENT",
      "UID:cancel-1",
      "STATUS:CANCELLED",
      "DTSTART;VALUE=DATE:20260815",
      "DTEND;VALUE=DATE:20260816",
      "SUMMARY:Cancelled Holiday",
      "END:VEVENT",
      // Standard single-day holiday
      "BEGIN:VEVENT",
      "UID:id-1",
      "DTSTART;VALUE=DATE:20260815",
      "DTEND;VALUE=DATE:20260816",
      "SUMMARY:Independence Day",
      "END:VEVENT",
      // Timed UTC event crossing into next day in IST (+05:30 -> 2026-10-02 01:00 IST)
      "BEGIN:VEVENT",
      "UID:ist-1",
      "DTSTART:20261001T193000Z",
      "SUMMARY:Gandhi Jayanti",
      "END:VEVENT",
      "END:VCALENDAR",
    ].join("\r\n");

    const parsed = parseIcsEvents(ics, "2026-04-01", "2027-03-31");
    expect(parsed).toHaveLength(3);

    const spring = parsed.find((e) => e.title.startsWith("Spring Break"));
    expect(spring).toBeDefined();
    expect(spring?.title).toBe("Spring Break, SchoolLong Vacation");
    expect(spring?.startDate).toBe("2026-03-31");
    expect(spring?.endDate).toBe("2026-04-02"); // inclusive (exclusive 20260403 - 1 day)
    expect(spring?.eventType).toBe("VACATION");
    expect(spring?.description).toBe("Line 1\nLine 2; note");

    expect(parsed.some((e) => e.title === "Cancelled Holiday")).toBe(false);

    const ind = parsed.find((e) => e.title === "Independence Day");
    expect(ind?.startDate).toBe("2026-08-15");
    expect(ind?.endDate).toBe("2026-08-15");

    const gandhi = parsed.find((e) => e.title === "Gandhi Jayanti");
    expect(gandhi?.startDate).toBe("2026-10-02"); // shifted to IST date properly
  });
});

describe("generateIcsFromCalendarEvents (RFC 5545 export)", () => {
  it("emits CRLF endings, exclusive DTEND (+1 day), and neutralizes CRLF injection", () => {
    const ics = generateIcsFromCalendarEvents(
      [
        {
          id: "evt-1",
          title: "Diwali, Vacation\r\nSUMMARY:INJECTED",
          eventType: "VACATION",
          startDate: "2026-11-08",
          endDate: "2026-11-10",
          description: "Lights; festival\nbreak",
        },
      ],
      "Sri Vidya Public School",
    );

    expect(ics).toContain("BEGIN:VCALENDAR\r\n");
    expect(ics).toContain("DTSTART;VALUE=DATE:20261108\r\n");
    expect(ics).toContain("DTEND;VALUE=DATE:20261111\r\n"); // +1 day exclusive
    expect(ics).toContain("SUMMARY:Diwali\\, Vacation\\nSUMMARY:INJECTED\r\n");
    expect(ics).not.toContain("\r\nSUMMARY:INJECTED");
    expect(ics).toContain("DESCRIPTION:Lights\\; festival\\nbreak\r\n");
    expect(escapeIcsText("a,b;c\nd")).toBe("a\\,b\\;c\\nd");
  });
});

describe("filterPresetHolidaysByWindow", () => {
  it("returns National + Karnataka holidays for 2026-04-01..2027-03-31 with zero duplicates", () => {
    const items = filterPresetHolidaysByWindow("2026-04-01", "2027-03-31", "Karnataka");
    expect(items.length).toBeGreaterThanOrEqual(20);
    expect(items.some((i) => i.title === "Independence Day")).toBe(true);
    expect(items.some((i) => i.title === "Kannada Rajyotsava")).toBe(true);
    expect(items.some((i) => i.title === "Republic Day")).toBe(true);
    expect(items.some((i) => i.title === "Maharashtra Day")).toBe(false);

    const keys = new Set(items.map((i) => `${i.startDate}|${i.title.toLowerCase()}`));
    expect(keys.size).toBe(items.length);
  });
});

describe("RBAC enforcement on holiday import mutations", () => {
  const nonAdminRoles = ["TEACHER", "PARENT", "STUDENT", "ACCOUNTANT", "HR_MANAGER"] as const;

  for (const role of nonAdminRoles) {
    it(`rejects ${role} with FORBIDDEN on previewHolidayImport and bulkSaveCalendarEvents`, async () => {
      const actor = {
        userId: "00000000-0000-4000-8000-000000000001",
        schoolId: "00000000-0000-4000-8000-000000000002",
        role: role as any,
        email: `${role.toLowerCase()}@school.test`,
      };

      await expect(
        previewHolidayImport(actor, { source: "PRESET" }),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });

      await expect(
        bulkSaveCalendarEvents(actor, {
          events: [
            {
              title: "Test Holiday",
              eventType: "HOLIDAY",
              startDate: "2026-08-15",
              endDate: "2026-08-15",
            },
          ],
        }),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });
    });
  }
});
