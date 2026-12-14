"use server";

import { and, desc, eq, gte, isNull, lt, lte, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/sqlite-core";

import { requireAccess } from "../../auth/guard";
import { getDb } from "../../db";
import { requireCalendarDay } from "../../db/input";
import { rejectionReason } from "../../db/queue";
import {
  activities,
  activityLogs,
  categories,
  ledger,
  spendRequests,
  users,
} from "../../db/schema";
import { saoPauloDay } from "../../engine/day";
import { HISTORY_LIMIT, MAX_HISTORY_DAYS } from "../../ui/entries";

/** `label` is resolved here so no two screens join the three tables differently. */
export type LedgerEntry = {
  id: number;
  kind: "earn" | "spend" | "refund";
  hours: number;
  /** D13: `YYYY-MM-DD`. Never a timestamp. */
  occurredOn: string;
  /** #77: the action's real instant — reviewed_at on an earn, created_at on a spend or refund (D13). */
  at: number;
  /** #140: when the boy sent it; null on an adult's own entry, which nobody sent. Optional like `requestedBy`. */
  sentAt?: number | null;
  label: string;
  /** #101: the boy's own note from the approved log; null on a spend or refund (no log). */
  observation: string | null;
  /** D50: null when the rule priced it. */
  override: AdultValue | null;
  /** D52: null while it counts. */
  voided: VoidMark | null;
  /** The adult responsible (emenda à D50, #71): reviewer on a decided entry, creator on a spend or refund. */
  decidedBy: string | null;
  /** D58: the boy who asked, when this spend came from his request; absent otherwise. */
  requestedBy?: string | null;
};

/** D52: shown, not hidden, so the boy can see why the balance moved. */
export type VoidMark = {
  /** D13: the São Paulo day it was voided. */
  on: string;
  /** #77: the real instant it was voided (D13). */
  at: number;
  by: string;
};

/** D50: what the boy is told about a value an adult decided. */
export type AdultValue = {
  /** What the rule would have paid; null where it could not price the entry. */
  ruleHours: number | null;
  reason: string | null;
};

/**
 * A separate member, not a fourth `kind`: a refusal moves no hours (D19), so
 * `signedHours` must have no answer for it. A null `reason` is drawn as nothing.
 */
export type RejectedEntry = {
  id: number;
  kind: "rejected";
  /** D13: `YYYY-MM-DD`. Never a timestamp. */
  occurredOn: string;
  /** #77: reviewed_at, the instant the adult refused it (D13). */
  at: number;
  /** #140: when the boy sent it; null on an adult's own entry. */
  sentAt?: number | null;
  /** The activity, which D14 keeps readable even after it is switched off. */
  label: string;
  durationMinutes: number | null;
  reason: string | null;
  /** Who refused it (emenda à D50). */
  decidedBy: string | null;
  /** D58: a refused spend request, so its id is not an `activity_logs` id. */
  fromSpendRequest?: boolean;
};

/** D10: an approved zero has no ledger row, so it is read off the log, like a refusal. */
export type ZeroEntry = {
  id: number;
  kind: "zero";
  /** D13: `YYYY-MM-DD`. Never a timestamp. */
  occurredOn: string;
  /** #77: reviewed_at, the instant the adult approved it (D13). */
  at: number;
  /** #140: when the boy sent it; null on an adult's own entry. */
  sentAt?: number | null;
  label: string;
  /** #101: the boy's own note from the approved log. */
  observation: string | null;
  override: AdultValue | null;
  voided: VoidMark | null;
  /** Who approved it (emenda à D50). */
  decidedBy: string | null;
  /** D61: time recorded in a neutral category, read off the frozen bucket (D37). */
  neutral?: boolean;
  durationMinutes?: number | null;
};

export type HistoryEntry = LedgerEntry | RejectedEntry | ZeroEntry;

/** Refusals are sorted into the ledger by D8's key; `id` across two tables is only a stable tiebreak. */
type Placed<Entry> = {
  occurredOn: string;
  createdAt: number;
  id: number;
  entry: Entry;
};

/** Last resort after activity, destination and a refund's note: an empty cell reads as a rendering bug. */
const NO_LABEL = "Sem descrição";

/** H5: the Tirar form leaves the destination optional, and every spend is screen time. */
const SPEND_LABEL = "Tempo de tela";

/**
 * D8 read backwards, so same-day rows never swap between visits. `requireAccess`
 * refuses the brother's id before the query runs.
 */
export async function fetchLedgerEntriesAction(
  targetUserId: number,
  limit: number,
): Promise<LedgerEntry[]> {
  await requireAccess({ kind: "view", targetUserId });
  requireLimit(limit);

  return ledgerEntries(targetUserId, limit).map((placed) => placed.entry);
}

/**
 * Its own endpoint, not a flag, so the home screen (#15) is never one argument
 * away from showing refusals. `limit` bounds each side and the merge.
 */
export async function fetchHistoryAction(
  targetUserId: number,
  limit: number,
): Promise<HistoryEntry[]> {
  await requireAccess({ kind: "view", targetUserId });
  requireLimit(limit);

  const rows: Placed<HistoryEntry>[] = [
    ...ledgerEntries(targetUserId, limit),
    ...rejectedEntries(targetUserId, limit),
    ...rejectedSpendEntries(targetUserId, limit),
    ...zeroEntries(targetUserId, limit),
  ];

  return rows
    .sort(newestFirst)
    .slice(0, limit)
    .map((placed) => placed.entry);
}

/** One page of the history screen (#64): `days` counts days with an entry, not calendar days. */
export type HistoryDays = {
  entries: HistoryEntry[];
  /** An older day with an entry exists beyond the window. */
  more: boolean;
};

/**
 * #64: the newest `days` days that have an entry, so an empty day costs the
 * boy no tap. Paged in SQL; nothing older than the window leaves the database.
 */
export async function fetchHistoryDaysAction(
  targetUserId: number,
  days: number,
): Promise<HistoryDays> {
  await requireAccess({ kind: "view", targetUserId });
  requireDays(days);

  const found = entryDays(targetUserId, days + 1);
  const since = found.slice(0, days).at(-1);

  if (since === undefined) {
    return { entries: [], more: false };
  }

  const rows: Placed<HistoryEntry>[] = [
    ...ledgerEntries(targetUserId, HISTORY_LIMIT, since),
    ...rejectedEntries(targetUserId, HISTORY_LIMIT, since),
    ...rejectedSpendEntries(targetUserId, HISTORY_LIMIT, since),
    ...zeroEntries(targetUserId, HISTORY_LIMIT, since),
  ];

  return {
    entries: rows
      .sort(newestFirst)
      .slice(0, HISTORY_LIMIT)
      .map((placed) => placed.entry),
    more: found.length > days,
  };
}

/** #145: one day of the history, and the balance it started from. */
export type HistoryDay = {
  entries: HistoryEntry[];
  /** The balance at the end of the day before, by the balance's own rule (D52). */
  bank: number;
};

/** #145: only `day`'s entries (D13), bounded on both sides in SQL. */
export async function fetchHistoryDayAction(
  targetUserId: number,
  day: string,
): Promise<HistoryDay> {
  await requireAccess({ kind: "view", targetUserId });
  requireCalendarDay(day, saoPauloDay(new Date()));

  const rows: Placed<HistoryEntry>[] = [
    ...ledgerEntries(targetUserId, HISTORY_LIMIT, day, day),
    ...rejectedEntries(targetUserId, HISTORY_LIMIT, day, day),
    ...rejectedSpendEntries(targetUserId, HISTORY_LIMIT, day, day),
    ...zeroEntries(targetUserId, HISTORY_LIMIT, day, day),
  ];

  return {
    entries: rows
      .sort(newestFirst)
      .slice(0, HISTORY_LIMIT)
      .map((placed) => placed.entry),
    bank: balanceBefore(targetUserId, day),
  };
}

/** `fetchBalanceAction`'s sum, cut before `day`. */
function balanceBefore(targetUserId: number, day: string): number {
  const rows = getDb()
    .select({ kind: ledger.kind, hours: ledger.hours })
    .from(ledger)
    .leftJoin(activityLogs, eq(ledger.activityLogId, activityLogs.id))
    .where(
      and(
        eq(ledger.userId, targetUserId),
        lt(ledger.occurredOn, day),
        isNull(ledger.voidedAt),
        isNull(activityLogs.voidedAt),
      ),
    )
    .all();

  const total = rows.reduce(
    (sum, row) => sum + (row.kind === "spend" ? -row.hours : row.hours),
    0,
  );

  return Math.round(total * 100) / 100;
}

/** The same three sources as the history, reduced to their days, newest first. D13: text compares as dates. */
function entryDays(targetUserId: number, limit: number): string[] {
  const db = getDb();
  const ledgerDays = db
    .select({ day: ledger.occurredOn })
    .from(ledger)
    .where(eq(ledger.userId, targetUserId));
  const logDays = db
    .select({ day: activityLogs.occurredOn })
    .from(activityLogs)
    .where(
      and(
        eq(activityLogs.userId, targetUserId),
        or(
          eq(activityLogs.status, "rejected"),
          and(
            eq(activityLogs.status, "approved"),
            eq(activityLogs.computedHours, 0),
          ),
        ),
      ),
    );

  const sqlDays = ledgerDays
    .union(logDays)
    .orderBy(sql`1 desc`)
    .limit(limit)
    .all()
    .map((row) => row.day);

  // D58: a refused spend request has no `occurred_on` column; its day is the SP
  // day of the decision, computed here rather than in SQL (D13). Few rows.
  const spendDays = db
    .select({ at: spendRequests.reviewedAt })
    .from(spendRequests)
    .where(
      and(
        eq(spendRequests.userId, targetUserId),
        eq(spendRequests.status, "rejected"),
      ),
    )
    .all()
    .flatMap((row) => (row.at === null ? [] : [saoPauloDay(row.at)]));

  return [...new Set([...sqlDays, ...spendDays])]
    .sort((left, right) => (left < right ? 1 : left > right ? -1 : 0))
    .slice(0, limit);
}

/** D8 read backwards: most recent first, and the same order on every visit. */
function newestFirst(
  left: Placed<HistoryEntry>,
  right: Placed<HistoryEntry>,
): number {
  if (left.occurredOn !== right.occurredOn) {
    return left.occurredOn < right.occurredOn ? 1 : -1;
  }

  if (left.createdAt !== right.createdAt) {
    return right.createdAt - left.createdAt;
  }

  return right.id - left.id;
}

/** Not exported: every export of a `"use server"` file is an endpoint, and this one checks nothing. */
function ledgerEntries(
  targetUserId: number,
  limit: number,
  since?: string,
  until?: string,
): Placed<LedgerEntry>[] {
  const rows = getDb()
    .select({
      id: ledger.id,
      kind: ledger.kind,
      hours: ledger.hours,
      occurredOn: ledger.occurredOn,
      destination: ledger.destination,
      note: ledger.note,
      // #101: the boy's own note, surfaced on an earn; the refund's note is already the label (#24).
      logNote: activityLogs.note,
      createdAt: ledger.createdAt,
      logCreatedAt: activityLogs.createdAt,
      logSource: activityLogs.source,
      activityName: activities.name,
      ...ADULT_VALUE_COLUMNS,
      // D52: an activity is voided on its log, a movement on its own row.
      voidedAt: sql<
        number | null
      >`coalesce(${ledger.voidedAt}, ${activityLogs.voidedAt})`,
      voidedBy: voider.displayName,
      reviewedBy: reviewer.displayName,
      reviewedAt: activityLogs.reviewedAt,
      createdByName: creator.displayName,
      // D58: a spend linked from a request carries the boy's ask and comment.
      requestedBy: requester.displayName,
      requestNote: spendRequests.note,
      requestCreatedAt: spendRequests.createdAt,
    })
    .from(ledger)
    // Left joins: `activity_log_id` is null on every `spend` and `refund` (D10).
    .leftJoin(activityLogs, eq(ledger.activityLogId, activityLogs.id))
    .leftJoin(activities, eq(activityLogs.activityId, activities.id))
    .leftJoin(reviewer, eq(reviewer.id, activityLogs.reviewedBy))
    .leftJoin(creator, eq(creator.id, ledger.createdBy))
    // D58: null on every spend that is not a boy's request.
    .leftJoin(spendRequests, eq(spendRequests.ledgerId, ledger.id))
    .leftJoin(requester, eq(requester.id, spendRequests.userId))
    .leftJoin(
      voider,
      eq(
        voider.id,
        sql`coalesce(${ledger.voidedBy}, ${activityLogs.voidedBy})`,
      ),
    )
    .where(
      and(
        eq(ledger.userId, targetUserId),
        since === undefined ? undefined : gte(ledger.occurredOn, since),
        until === undefined ? undefined : lte(ledger.occurredOn, until),
      ),
    )
    .orderBy(desc(ledger.occurredOn), desc(ledger.createdAt), desc(ledger.id))
    .limit(limit)
    .all();

  return rows.map((row) => ({
    occurredOn: row.occurredOn,
    createdAt: row.createdAt.getTime(),
    id: row.id,
    entry: {
      id: row.id,
      kind: row.kind,
      hours: row.hours,
      occurredOn: row.occurredOn,
      // #77: an earn carries its review stamp; a spend or refund has no log, so its own.
      at: (row.kind === "earn"
        ? (row.reviewedAt ?? row.createdAt)
        : row.createdAt
      ).getTime(),
      sentAt:
        (row.kind === "earn"
          ? sentBy(row.logSource, row.logCreatedAt)
          : row.requestCreatedAt
        )?.getTime() ?? null,
      // Activity first (D14 keeps a deactivated one readable), then the
      // destination, then the note that names a refund (#24).
      label:
        row.activityName ??
        row.destination ??
        row.note ??
        (row.kind === "spend" ? SPEND_LABEL : NO_LABEL),
      // #101, D58: an earn carries its log note; a requested spend the boy's comment.
      observation:
        row.kind === "earn"
          ? row.logNote
          : row.requestedBy === null
            ? null
            : row.requestNote,
      override: adultValue(row),
      voided: voidMark(row.voidedAt, row.voidedBy),
      // #71: a spend or refund has no reviewer; name the adult who made it.
      decidedBy: row.reviewedBy ?? row.createdByName,
      // D58: present only on a spend that came from the boy's request.
      requestedBy: row.requestedBy,
    },
  }));
}

/** Only `rejected`: a pending entry is not history yet, an approved one is in the ledger (D19). */
function rejectedEntries(
  targetUserId: number,
  limit: number,
  since?: string,
  until?: string,
): Placed<RejectedEntry>[] {
  const rows = getDb()
    .select({
      id: activityLogs.id,
      occurredOn: activityLogs.occurredOn,
      durationMinutes: activityLogs.durationMinutes,
      note: activityLogs.note,
      createdAt: activityLogs.createdAt,
      reviewedAt: activityLogs.reviewedAt,
      source: activityLogs.source,
      activityName: activities.name,
      reviewedBy: reviewer.displayName,
    })
    .from(activityLogs)
    .innerJoin(activities, eq(activityLogs.activityId, activities.id))
    .leftJoin(reviewer, eq(reviewer.id, activityLogs.reviewedBy))
    .where(
      and(
        eq(activityLogs.userId, targetUserId),
        eq(activityLogs.status, "rejected"),
        since === undefined ? undefined : gte(activityLogs.occurredOn, since),
        until === undefined ? undefined : lte(activityLogs.occurredOn, until),
      ),
    )
    .orderBy(
      desc(activityLogs.occurredOn),
      desc(activityLogs.createdAt),
      desc(activityLogs.id),
    )
    .limit(limit)
    .all();

  return rows.map((row) => ({
    occurredOn: row.occurredOn,
    createdAt: row.createdAt.getTime(),
    id: row.id,
    entry: {
      id: row.id,
      kind: "rejected" as const,
      occurredOn: row.occurredOn,
      at: (row.reviewedAt ?? row.createdAt).getTime(),
      sentAt: sentBy(row.source, row.createdAt)?.getTime() ?? null,
      label: row.activityName,
      durationMinutes: row.durationMinutes,
      // The boy's own note stays out: #72 asks for the adult's sentence.
      reason: rejectionReason(row.note),
      decidedBy: row.reviewedBy,
    },
  }));
}

/**
 * D58: a refused spend request, shown like a refused log so a rejection never
 * disappears (D52: shown, not hidden). No `occurred_on` column, so the day is
 * the São Paulo day of the decision, computed in the one place days are (D13).
 */
function rejectedSpendEntries(
  targetUserId: number,
  limit: number,
  since?: string,
  until?: string,
): Placed<RejectedEntry>[] {
  const rows = getDb()
    .select({
      id: spendRequests.id,
      hours: spendRequests.hours,
      destination: spendRequests.destination,
      note: spendRequests.note,
      createdAt: spendRequests.createdAt,
      reviewedAt: spendRequests.reviewedAt,
      reviewedBy: reviewer.displayName,
    })
    .from(spendRequests)
    .leftJoin(reviewer, eq(reviewer.id, spendRequests.reviewedBy))
    .where(
      and(
        eq(spendRequests.userId, targetUserId),
        eq(spendRequests.status, "rejected"),
      ),
    )
    .orderBy(desc(spendRequests.reviewedAt), desc(spendRequests.id))
    .limit(limit)
    .all();

  return rows.flatMap((row) => {
    if (row.reviewedAt === null) return [];

    const occurredOn = saoPauloDay(row.reviewedAt);
    if (since !== undefined && occurredOn < since) return [];
    if (until !== undefined && occurredOn > until) return [];

    return [
      {
        occurredOn,
        createdAt: row.createdAt.getTime(),
        id: row.id,
        entry: {
          id: row.id,
          kind: "rejected" as const,
          occurredOn,
          at: row.reviewedAt.getTime(),
          sentAt: row.createdAt.getTime(),
          label: row.destination,
          // H3: the amount asked, so the refusal says what was not spent.
          durationMinutes: Math.round(row.hours * 60),
          // #20: the adult's reason, pulled back out of the note (#72).
          reason: rejectionReason(row.note),
          decidedBy: row.reviewedBy,
          fromSpendRequest: true,
        },
      },
    ];
  });
}

/** #140: an adult's own entry (D18) was never sent; its created_at is the approval itself. */
function sentBy(source: string | null, createdAt: Date | null): Date | null {
  return source === null || source === "admin" ? null : createdAt;
}

const voider = alias(users, "voider");
const reviewer = alias(users, "reviewer");
const creator = alias(users, "creator");
const requester = alias(users, "requester");

/** D52. `at` is epoch ms: the `coalesce` above comes back unmapped. */
function voidMark(at: number | null, by: string | null): VoidMark | null {
  return at === null
    ? null
    : { on: saoPauloDay(new Date(at)), at, by: by ?? "" };
}

const ADULT_VALUE_COLUMNS = {
  overridden: activityLogs.overridden,
  ruleHours: activityLogs.ruleHours,
  overrideReason: activityLogs.overrideReason,
} as const;

/** `overridden` is null on a spend or refund, which has no log (left join). */
function adultValue(row: {
  overridden: boolean | null;
  ruleHours: number | null;
  overrideReason: string | null;
}): AdultValue | null {
  return row.overridden === true
    ? { ruleHours: row.ruleHours, reason: row.overrideReason }
    : null;
}

function zeroEntries(
  targetUserId: number,
  limit: number,
  since?: string,
  until?: string,
): Placed<ZeroEntry>[] {
  const rows = getDb()
    .select({
      id: activityLogs.id,
      occurredOn: activityLogs.occurredOn,
      createdAt: activityLogs.createdAt,
      reviewedAt: activityLogs.reviewedAt,
      source: activityLogs.source,
      activityName: activities.name,
      // #101: the boy's own note on an approved zero.
      note: activityLogs.note,
      ...ADULT_VALUE_COLUMNS,
      voidedAt: activityLogs.voidedAt,
      voidedBy: voider.displayName,
      reviewedBy: reviewer.displayName,
      neutral: categories.neutral,
      durationMinutes: activityLogs.durationMinutes,
    })
    .from(activityLogs)
    .innerJoin(activities, eq(activityLogs.activityId, activities.id))
    .leftJoin(categories, eq(categories.id, activityLogs.categoryId))
    .leftJoin(voider, eq(voider.id, activityLogs.voidedBy))
    .leftJoin(reviewer, eq(reviewer.id, activityLogs.reviewedBy))
    .where(
      and(
        eq(activityLogs.userId, targetUserId),
        eq(activityLogs.status, "approved"),
        eq(activityLogs.computedHours, 0),
        since === undefined ? undefined : gte(activityLogs.occurredOn, since),
        until === undefined ? undefined : lte(activityLogs.occurredOn, until),
      ),
    )
    .orderBy(
      desc(activityLogs.occurredOn),
      desc(activityLogs.createdAt),
      desc(activityLogs.id),
    )
    .limit(limit)
    .all();

  return rows.map((row) => ({
    occurredOn: row.occurredOn,
    createdAt: row.createdAt.getTime(),
    id: row.id,
    entry: {
      id: row.id,
      kind: "zero" as const,
      occurredOn: row.occurredOn,
      at: (row.reviewedAt ?? row.createdAt).getTime(),
      sentAt: sentBy(row.source, row.createdAt)?.getTime() ?? null,
      label: row.activityName,
      observation: row.note,
      override: adultValue(row),
      voided: voidMark(row.voidedAt?.getTime() ?? null, row.voidedBy),
      decidedBy: row.reviewedBy,
      neutral: row.neutral === true,
      durationMinutes: row.durationMinutes,
    },
  }));
}

/**
 * SQLite reads a negative `LIMIT` as "no limit". Throws rather than clamps: any
 * value outside the range is a call-site bug.
 */
function requireLimit(limit: number): void {
  if (!Number.isInteger(limit) || limit < 1 || limit > HISTORY_LIMIT) {
    throw new Error(
      `a ledger page is between 1 and ${HISTORY_LIMIT} entries, received ${limit}`,
    );
  }
}

function requireDays(days: number): void {
  if (!Number.isInteger(days) || days < 1 || days > MAX_HISTORY_DAYS) {
    throw new Error(
      `a history page is between 1 and ${MAX_HISTORY_DAYS} days, received ${days}`,
    );
  }
}
