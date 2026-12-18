import { describe, expect, it } from "vitest";
import { earlierDate, schoolYearFromDate } from "../src/db/firstSchoolYear.js";

// The year list's lower end (Issue #252): a date's school
// year in the April-start reckoning, and the earlier of the
// two databases' oldest dates.
describe("schoolYearFromDate", () => {
  it("counts April to December in their own year", () => {
    expect(schoolYearFromDate("2026-04-01")).toBe(2026);
    expect(schoolYearFromDate("2026-12-31")).toBe(2026);
  });

  it("counts January to March in the year before", () => {
    expect(schoolYearFromDate("2027-01-01")).toBe(2026);
    expect(schoolYearFromDate("2027-03-31")).toBe(2026);
  });
});

describe("earlierDate", () => {
  it("takes the earlier of two dates", () => {
    expect(earlierDate("2024-05-01", "2023-11-01")).toBe("2023-11-01");
    expect(earlierDate("2023-11-01", "2024-05-01")).toBe("2023-11-01");
    expect(earlierDate("2024-05-01", "2024-05-01")).toBe("2024-05-01");
  });

  it("takes whichever date exists", () => {
    expect(earlierDate("2024-05-01", null)).toBe("2024-05-01");
    expect(earlierDate(null, "2024-05-01")).toBe("2024-05-01");
    expect(earlierDate(null, null)).toBeNull();
  });
});
