import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { launchEntry } from "../../db/admin";
import { updateCategory } from "../../db/categories";
import type { Connection } from "../../db/client";
import { openDatabase } from "../../db/client";
import { migrateDatabase } from "../../db/migrate";
import { participatingCategoryIds } from "../../db/participating";
import { approveLog, listPendingLogs } from "../../db/queue";
import { RefusalError } from "../../db/refusal";
import { requestLog } from "../../db/requests";
import { activities, categories, ledger } from "../../db/schema";
import { seedWithTestUsers } from "../../db/test-users";
import { startTimer, stopTimer } from "../../db/timers";
import { daySummary } from "../../ui/history-day";
import { fetchBalanceAction } from "./balance";
import { fetchHistoryAction, fetchHistoryDayAction } from "./history";
import { approveLogAction, fetchQueueAction } from "./queue";

/** D61, through the same writes a forged POST reaches. */

const mocked = vi.hoisted(() => ({
  username: null as string | null,
  connection: null as unknown,
}));

vi.mock("../../auth/session", () => ({
  SESSION_COOKIE_NAME: "kst_session",
  readSessionUsername: async () => mocked.username,
  startSession: async () => undefined,
  endSession: async () => undefined,
}));

vi.mock("../../db", () => ({
  getConnection: () => mocked.connection,
  getDb: () => (mocked.connection as { db: unknown }).db,
}));

const ADMIN1 = 1;
const KID1 = 3;

/** `duration`, Mente, 1,5 with a 1 h step. */
const READING = 5;

const MINUTE = 60 * 1000;
const NOW = new Date("2026-09-01T17:00:00.000Z");
const TODAY = "2026-09-01";

let root: string;
let connection: Connection;
let chromeCategory: number;
let chrome: number;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "kids-screen-tracker-neutral-"));
  const databasePath = join(root, "data", "kids.db");

  migrateDatabase(databasePath);
  connection = openDatabase(databasePath);
  seedWithTestUsers(connection);

  chromeCategory = connection.db
    .insert(categories)
    .values({ name: "Uso livre", neutral: true })
    .returning({ id: categories.id })
    .get().id;
  chrome = connection.db
    .insert(activities)
    .values({
      categoryId: chromeCategory,
      name: "Chrome no celular",
      calcMode: "duration",
      value: 1,
    })
    .returning({ id: activities.id })
    .get().id;

  mocked.connection = connection;
  mocked.username = "admin1";

  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
});

afterEach(() => {
  vi.useRealTimers();
  connection.sqlite.close();
  rmSync(root, { recursive: true, force: true });
});

function request(activityId: number, minutes: number, note: string | null) {
  return requestLog(
    connection,
    KID1,
    { activityId, occurredOn: TODAY, durationMinutes: minutes, note },
    NOW,
  ).logId;
}

describe("a neutral category (D61)", () => {
  it("approves an entry with zero hours, no ledger row, and the balance unchanged", async () => {
    const before = await fetchBalanceAction(KID1);
    const logId = request(chrome, 80, "Pesquisa da escola");

    const result = approveLog(connection, logId, ADMIN1, {}, NOW);

    expect(result).toEqual({ hours: 0, creditedLedger: false });
    expect(
      connection.db
        .select()
        .from(ledger)
        .where(eq(ledger.activityLogId, logId))
        .all(),
    ).toEqual([]);
    expect(await fetchBalanceAction(KID1)).toBe(before);
  });

  it("refuses a request or a stopwatch entry without a note, on the server", () => {
    expect(() => request(chrome, 30, "")).toThrow(/needs a note/);
    expect(() => request(chrome, 30, "   ")).toThrow(/needs a note/);

    startTimer(connection, KID1, chrome, NOW);
    const later = new Date(NOW.getTime() + 20 * MINUTE);
    expect(() => stopTimer(connection, KID1, null, later)).toThrow(
      /needs a note/,
    );
    expect(() => stopTimer(connection, KID1, "YouTube", later)).not.toThrow();
  });

  it("refuses a value decided by the adult, and a move to a category that counts", () => {
    const logId = request(chrome, 30, "YouTube");

    expect(() =>
      approveLog(connection, logId, ADMIN1, { overrideHours: 2 }, NOW),
    ).toThrow(RefusalError);
    expect(() =>
      approveLog(connection, logId, ADMIN1, { activityId: READING }, NOW),
    ).toThrow(RefusalError);

    const reading = request(READING, 60, null);
    expect(() =>
      approveLog(connection, reading, ADMIN1, { activityId: chrome }, NOW),
    ).toThrow(RefusalError);
  });

  it("returns the refusal's sentence to the browser, not a digest (#7)", async () => {
    const reading = request(READING, 60, null);

    expect(
      await approveLogAction(reading, { activityId: chrome }),
    ).toMatchObject({ refused: expect.stringMatching(/neutra/) });
  });

  it("marks neutral activities for the queue's correction picker to leave out", async () => {
    request(READING, 60, null);

    const { activities: picker } = await fetchQueueAction();
    expect(picker.find((activity) => activity.id === chrome)).toMatchObject({
      neutral: true,
    });
  });

  it("neither blocks nor waits for an earning entry in the queue (D32)", () => {
    const first = request(chrome, 30, "YouTube");
    const reading = request(READING, 60, null);

    const queue = listPendingLogs(connection);
    expect(queue.find((entry) => entry.id === first)).toMatchObject({
      neutral: true,
      preview: null,
      blockedBy: null,
    });
    expect(queue.find((entry) => entry.id === reading)?.blockedBy).toBeNull();
    expect(queue.find((entry) => entry.id === reading)?.preview?.hours).toBe(
      1.5,
    );
  });

  it("leaves an earning entry's value untouched by the neutral time beside it", () => {
    approveLog(connection, request(chrome, 120, "YouTube"), ADMIN1, {}, NOW);

    expect(
      approveLog(connection, request(READING, 60, null), ADMIN1, {}, NOW),
    ).toEqual({ hours: 1.5, creditedLedger: true });
  });

  it("lets the adult launch one, also as a zero with no ledger row (D18)", async () => {
    const before = await fetchBalanceAction(KID1);

    const launched = launchEntry(
      connection,
      {
        userId: KID1,
        activityId: chrome,
        occurredOn: TODAY,
        durationMinutes: 45,
      },
      ADMIN1,
      NOW,
    );

    expect(launched).toMatchObject({ hours: 0, creditedLedger: false });
    expect(await fetchBalanceAction(KID1)).toBe(before);
  });

  it("shows in the history and the day's summary, marked neutral and out of the sums", async () => {
    approveLog(connection, request(chrome, 80, "YouTube"), ADMIN1, {}, NOW);
    approveLog(connection, request(READING, 60, null), ADMIN1, {}, NOW);

    const history = await fetchHistoryAction(KID1, 50);
    expect(
      history.find((entry) => entry.label === "Chrome no celular"),
    ).toMatchObject({
      kind: "zero",
      neutral: true,
      durationMinutes: 80,
      observation: "YouTube",
    });

    const day = await fetchHistoryDayAction(KID1, TODAY);
    expect(daySummary(day.entries, day.bank)).toMatchObject({
      requested: 1.5,
      neutralMinutes: 80,
    });
  });

  it("refuses switching the category while one of its entries waits (D37)", () => {
    request(chrome, 30, "YouTube");

    expect(() =>
      updateCategory(connection, chromeCategory, {
        name: "Uso livre",
        baseRate: null,
        decayStepHours: null,
        alternationBonusPct: 0,
        sortOrder: 0,
        neutral: false,
      }),
    ).toThrow(/Chrome no celular|Uso livre/);
  });

  it("refuses switching the category while its stopwatch is open (D37)", () => {
    startTimer(connection, KID1, chrome, NOW);

    expect(() =>
      updateCategory(connection, chromeCategory, {
        name: "Uso livre",
        baseRate: null,
        decayStepHours: null,
        alternationBonusPct: 0,
        sortOrder: 0,
        neutral: false,
      }),
    ).toThrow(/Chrome no celular|Uso livre/);
  });

  // BONUS_ENABLED is off (D57), so the engine cannot show it; this is the input it reads.
  it("never unlocks the alternation bonus for another category, even with a bonus set (D56)", () => {
    connection.db
      .update(categories)
      .set({ alternationBonusPct: 0.5 })
      .where(eq(categories.id, chromeCategory))
      .run();

    expect(participatingCategoryIds(connection.db)).not.toContain(
      chromeCategory,
    );
  });
});
