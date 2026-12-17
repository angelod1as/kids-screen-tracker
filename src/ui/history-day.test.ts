import { describe, expect, it } from "vitest";

import type { HistoryEntry } from "../app/actions/history";
import { daySummary, historyDay } from "./history-day";

const BASE = {
  occurredOn: "2026-12-10",
  at: 0,
  label: "x",
  observation: null,
  override: null,
  voided: null,
  decidedBy: null,
} as const;

function ledger(
  id: number,
  kind: "earn" | "spend" | "refund",
  hours: number,
  voided = false,
): HistoryEntry {
  return {
    ...BASE,
    id,
    kind,
    hours,
    voided: voided ? { on: "2026-12-10", at: 0, by: "Admin1" } : null,
  };
}

const REFUSED: HistoryEntry = {
  id: 90,
  kind: "rejected",
  occurredOn: "2026-12-10",
  at: 0,
  label: "Ler livro",
  durationMinutes: 120,
  reason: null,
  decidedBy: null,
};

const REFUSED_SPEND: HistoryEntry = {
  ...REFUSED,
  id: 91,
  fromSpendRequest: true,
};

describe("the day's summary (#145)", () => {
  it("draws the spend from the bank first, then from the day: the owner's example", () => {
    // 10 h in the bank; asked 10, 2 refused, so 8 approved; used 15.
    const entries = [
      ledger(1, "earn", 5),
      ledger(2, "earn", 3),
      REFUSED,
      ledger(3, "spend", 15),
    ];

    expect(daySummary(entries, 10)).toEqual({
      requested: 8,
      used: 15,
      fromBank: 10,
      fromToday: 5,
      beyond: 0,
      neutralMinutes: 0,
    });
  });

  it("counts an adult's refund in, and leaves refusals and voided entries out", () => {
    const entries = [
      ledger(1, "earn", 2),
      ledger(2, "refund", 1),
      ledger(3, "earn", 4, true),
      ledger(4, "spend", 1.5),
      ledger(5, "spend", 6, true),
      REFUSED,
      REFUSED_SPEND,
    ];

    expect(daySummary(entries, 0)).toMatchObject({ requested: 3, used: 1.5 });
  });

  it("says what neither the bank nor the day covered", () => {
    expect(
      daySummary([ledger(1, "earn", 8), ledger(2, "spend", 20)], 10),
    ).toEqual({
      requested: 8,
      used: 20,
      fromBank: 10,
      fromToday: 8,
      beyond: 2,
      neutralMinutes: 0,
    });
  });

  it("takes nothing from a negative bank", () => {
    expect(
      daySummary([ledger(1, "earn", 2), ledger(2, "spend", 3)], -4),
    ).toEqual({
      requested: 2,
      used: 3,
      fromBank: 0,
      fromToday: 2,
      beyond: 1,
      neutralMinutes: 0,
    });
  });

  it("rounds once, to D9's two decimals", () => {
    expect(
      daySummary([ledger(1, "spend", 0.1), ledger(2, "spend", 0.2)], 1).used,
    ).toBe(0.3);
  });
});

describe("the day filter's parameter (#145)", () => {
  it.each([
    ["2026-12-10", "2026-12-10"],
    ["2026-12-12", "2026-12-12"],
    ["2026-12-13", null],
    ["2026-02-30", null],
    ["2026-13-01", null],
    ["10/12/2026", null],
    ["", null],
    [undefined, null],
    [["2026-12-10", "2026-12-11"], null],
  ])("reads %j as %j", (param, expected) => {
    expect(historyDay(param, "2026-12-12")).toBe(expected);
  });
});
