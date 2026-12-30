import { test, expect } from "@playwright/test";
import {
  formatAxisDate,
  formatDate,
  formatDateRange,
  formatDateText,
  formatDateTime,
  formatWeekdayDate,
} from "../../shared/dateFormat.js";

test.describe("shared date format", () => {
  test("1. dates read DD/MMM/YYYY with a two-digit day", () => {
    expect(formatDate("2026-12-30")).toBe("30/Dec/2026");
    expect(formatDate("2026-01-05")).toBe("05/Jan/2026");
    expect(formatDate("2026-09-15")).toBe("15/Sep/2026");
  });

  test("2. timestamps are read in India time, also around midnight", () => {
    expect(formatDate("2026-12-30T18:29:00Z")).toBe("30/Dec/2026");
    expect(formatDate("2026-12-30T18:30:00Z")).toBe("31/Dec/2026");
    expect(formatDate(new Date("2026-12-31T19:00:00Z"))).toBe("01/Jan/2027");
  });

  test("3. empty and impossible dates show nothing", () => {
    for (const value of [null, undefined, "", "soon", "2026-02-31", "2026-13-01"])
      expect(formatDate(value), String(value)).toBe("");
    expect(formatDateTime(null)).toBe("");
    expect(formatWeekdayDate("")).toBe("");
  });

  test("4. date and time keep each screen's clock style", () => {
    expect(formatDateTime("2026-12-30T10:35:00Z")).toBe("30/Dec/2026, 4:05 pm");
    expect(formatDateTime("2026-12-30T10:35:00Z", { padHour: true })).toBe("30/Dec/2026, 04:05 pm");
    expect(formatDateTime("2026-12-30T10:35:00Z", { hour24: true })).toBe("30/Dec/2026, 16:05");
    expect(formatDateTime("2026-12-30T18:45:00Z")).toBe("31/Dec/2026, 12:15 am");
    expect(formatDateTime("2026-12-30 16:05")).toBe("30/Dec/2026, 4:05 pm");
    expect(formatDateTime("2026-12-30")).toBe("30/Dec/2026");
  });

  test("5. weekdays, ranges and chart axes", () => {
    expect(formatWeekdayDate("2026-12-30")).toBe("Wed, 30/Dec/2026");
    expect(formatWeekdayDate("2026-12-30", { long: true })).toBe("Wednesday, 30/Dec/2026");
    expect(formatDateRange("2026-12-01", "2026-12-30")).toBe("01/Dec/2026 – 30/Dec/2026");
    expect(formatDateRange("2026-12-30", "2026-12-30")).toBe("30/Dec/2026");
    expect(formatDateRange("2026-12-30", null)).toBe("30/Dec/2026");
    expect(formatAxisDate("2026-12-05")).toBe("05/Dec");
  });

  test("6. free text is left alone unless it is a date", () => {
    expect(formatDateText("2026-12-30")).toBe("30/Dec/2026");
    expect(formatDateText("2026-12-30T10:35:00Z")).toBe("30/Dec/2026");
    expect(formatDateText("last week")).toBe("last week");
    expect(formatDateText(null)).toBe("");
  });
});
