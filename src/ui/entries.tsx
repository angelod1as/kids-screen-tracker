import type { ReactNode } from "react";

import type {
  AdultValue,
  HistoryEntry,
  LedgerEntry,
  RejectedEntry,
  VoidMark,
  ZeroEntry,
} from "../app/actions/history";
import { saoPauloDay } from "../engine/day";
import { ChoiceLinks } from "./choice-links";
import {
  formatDay,
  formatInstant,
  formatShortDay,
  formatSignedHours,
  formatTime,
} from "./dates";
import { formatDuration, formatHours } from "./hours";
import { PanelText } from "./panel";
import {
  balanceToneClass,
  META_CLASS,
  READOUT_CLASS,
  ROW_CLASS,
  SURFACE_BG_CLASS,
} from "./style";

/** Not beside the query: a `"use server"` module may export only async functions. */
export const RECENT_ENTRIES_LIMIT = 5;

/** Years of use, not a page size: it bounds the `select`, and the screen says when it is hit. */
export const HISTORY_LIMIT = 200;

/** #64: the history opens on the two newest days with an entry. */
export const FIRST_HISTORY_DAYS = 2;

/** Bounds `?dias=`, so a typed URL cannot ask for everything. */
export const MAX_HISTORY_DAYS = 60;

/** `?dias=` is typed by anyone: garbage opens the first page, too much stops at the cap. */
export function historyDays(param: string | string[] | undefined): number {
  const days = Number(param);

  return Number.isInteger(days)
    ? Math.min(Math.max(days, FIRST_HISTORY_DAYS), MAX_HISTORY_DAYS)
    : FIRST_HISTORY_DAYS;
}

/**
 * The extract of #15 and #16, drawn by one component so the two screens cannot
 * disagree. The inside of a panel, not a panel (#74). `emptyText` has no default,
 * so no screen inherits another's empty sentence.
 */
export function EntryList({
  emptyText,
  entries,
  action,
  nameDecider = false,
}: {
  emptyText: string;
  entries: readonly HistoryEntry[];
  /** D52: the adult's control under an entry that still counts. */
  action?: (entry: LedgerEntry | ZeroEntry) => ReactNode;
  /** #71: the author line lives on the two history screens, not the home (#15). */
  nameDecider?: boolean;
}) {
  if (entries.length === 0) {
    return <PanelText>{emptyText}</PanelText>;
  }

  const today = saoPauloDay(new Date());

  return (
    <ul>
      {entries.map((entry) =>
        entry.kind === "rejected" ? (
          <RejectedRow
            entry={entry}
            key={`rejected-${entry.fromSpendRequest ? "spend-" : ""}${entry.id}`}
            nameDecider={nameDecider}
            today={today}
          />
        ) : entry.kind === "zero" ? (
          <ZeroRow
            action={entry.voided === null ? action?.(entry) : null}
            entry={entry}
            key={`zero-${entry.id}`}
            nameDecider={nameDecider}
            today={today}
          />
        ) : (
          <li className={ROW_CLASS} key={`ledger-${entry.id}`}>
            <span className="flex min-w-0 flex-1 flex-col gap-1">
              <span className="break-words text-base font-bold text-black">
                {entry.label}
              </span>
              <span className={`${META_CLASS} text-black`}>
                {mergedByline(entry, nameDecider) ??
                  (entry.requestedBy ? "Usado" : kindLabel(entry.kind))}{" "}
                · {formatShortDay(entry.occurredOn, today)}
                {instantsBelow(entry, nameDecider)
                  ? ""
                  : ` às ${formatTime(entry.at)}`}
                {nameDecider && entry.override !== null
                  ? ` · ${overriddenText(entry.decidedBy)}`
                  : ""}
              </span>
              <ObservationLine note={entry.observation} />
              {entry.override === null ? null : (
                <AdultValueText override={entry.override} />
              )}
              {nameDecider && entry.requestedBy ? (
                <span className={`${META_CLASS} text-black`}>
                  {`Pedido por ${entry.requestedBy}${entry.sentAt == null ? "" : ` em ${formatInstant(new Date(entry.sentAt))}`}, aprovado${entry.decidedBy === null ? "" : ` por ${entry.decidedBy}`} em ${formatInstant(new Date(entry.at))}`}
                </span>
              ) : instantsBelow(entry, nameDecider) ? (
                <DecisionLines
                  at={entry.at}
                  // D50: an overridden value already names the adult on the date line.
                  by={entry.override === null ? entry.decidedBy : null}
                  className="text-black"
                  sentAt={entry.sentAt ?? null}
                  verb="Aprovado"
                />
              ) : null}
              {entry.voided === null ? (
                action?.(entry)
              ) : (
                <VoidedText voided={entry.voided} />
              )}
            </span>
            <span
              className={`${READOUT_CLASS} shrink-0 ${entry.voided === null ? balanceToneClass(signedHours(entry)) : "text-black line-through"}`}
            >
              {formatSignedHours(signedHours(entry))}
            </span>
          </li>
        ),
      )}
    </ul>
  );
}

/**
 * A refused entry (#72): inverted, not coloured (D42). `0 min` rather than blank
 * is D19 on screen. No invented reason when the adult wrote none.
 */
function RejectedRow({
  entry,
  nameDecider,
  today,
}: {
  entry: RejectedEntry;
  nameDecider: boolean;
  today: string;
}) {
  return (
    // `border-t-white`: two refusals in a row would otherwise merge into one black block.
    <li className={`${ROW_CLASS} border-t-white bg-black text-white`}>
      <span className="flex min-w-0 flex-1 flex-col gap-1">
        <span className="break-words text-base font-bold text-white">
          {entry.label}
        </span>
        <span className={`${META_CLASS} text-white`}>
          {nameDecider && entry.decidedBy !== null
            ? `Recusado por ${entry.decidedBy}`
            : "Recusado"}{" "}
          · {formatShortDay(entry.occurredOn, today)}
          {nameDecider ? "" : ` às ${formatTime(entry.at)}`}
          {entry.durationMinutes === null
            ? ""
            : ` · ${formatDuration(entry.durationMinutes)}`}
        </span>
        {nameDecider ? (
          <DecisionLines
            at={entry.at}
            // H6: the date line already says who refused it.
            by={null}
            className="text-white"
            sentAt={entry.sentAt ?? null}
            verb="Decidido"
          />
        ) : null}
        {entry.reason === null ? null : (
          <span className="break-words text-base text-white">
            Motivo: {entry.reason}
          </span>
        )}
      </span>
      <span className={`${READOUT_CLASS} shrink-0 text-white`}>
        {formatHours(0)}
      </span>
    </li>
  );
}

/** D50: said on the row, so a number that differs from the rule is not read as a bug. Names the adult (emenda à D50). */
function overriddenText(decidedBy: string | null): string {
  return `valor decidido por ${decidedBy ?? "um adulto"}`;
}

/** The author verb for a ledger movement (#71): earn was approved, spend taken, refund given. */
function ledgerVerb(kind: LedgerEntry["kind"]): string {
  switch (kind) {
    case "earn":
      return "Aprovado";
    case "spend":
      return "Tirado";
    case "refund":
      return "Dado";
  }
}

/** H6: where the kind and the author's verb are one word, the author joins the date line. */
function mergedByline(entry: LedgerEntry, nameDecider: boolean): string | null {
  if (!nameDecider || entry.requestedBy || entry.kind === "earn") return null;
  if (entry.override !== null || entry.decidedBy === null) return null;

  return `${ledgerVerb(entry.kind)} por ${entry.decidedBy}`;
}

/**
 * #140: the date line is the entry's day (D13); the send and the decision may
 * fall on other days, so their times move to lines of their own, dated in full.
 */
function instantsBelow(entry: LedgerEntry, nameDecider: boolean): boolean {
  return nameDecider && (entry.kind === "earn" || Boolean(entry.requestedBy));
}

/** #140: when the boy sent it and when, and by whom (emenda à D50), it was decided. */
function DecisionLines({
  sentAt,
  verb,
  by,
  at,
  className,
}: {
  sentAt: number | null;
  verb: string;
  by: string | null;
  at: number;
  className: string;
}) {
  return (
    <>
      {sentAt === null ? null : (
        <span className={`${META_CLASS} ${className}`}>
          Enviado em {formatInstant(new Date(sentAt))}
        </span>
      )}
      <span className={`${META_CLASS} ${className}`}>
        {verb}
        {by === null ? "" : ` por ${by}`} em {formatInstant(new Date(at))}
      </span>
    </>
  );
}

/** #101: the boy's own note, surfaced after approval; empty renders nothing, not an empty line. */
function ObservationLine({ note }: { note: string | null }) {
  if (note === null || note === "") return null;

  return <span className={`${META_CLASS} text-black`}>{note}</span>;
}

/** No invented line: the rule's number only where it could price, the reason only if written. */
function AdultValueText({ override }: { override: AdultValue }) {
  return (
    <>
      {override.ruleHours === null ? null : (
        <span className="break-words text-base text-black">
          Pela regra: {formatHours(override.ruleHours)}
        </span>
      )}
      {override.reason === null ? null : (
        <span className="break-words text-base text-black">
          Motivo: {override.reason}
        </span>
      )}
    </>
  );
}

/** D52: struck through in place, and said in words, since a line alone is easy to miss. */
function VoidedText({ voided }: { voided: VoidMark }) {
  return (
    <span className="break-words text-base font-bold text-black">
      Anulado por {voided.by} em {formatDay(voided.on)} às{" "}
      {formatTime(voided.at)}. Não conta no saldo.
    </span>
  );
}

/** D10: an approved zero stays visible; it counted for the cooldown and the bucket. */
function ZeroRow({
  entry,
  action,
  nameDecider,
  today,
}: {
  entry: ZeroEntry;
  action: ReactNode;
  nameDecider: boolean;
  today: string;
}) {
  // D61: on the page floor, the grey the palette has, and said in words.
  return (
    <li className={`${ROW_CLASS} ${entry.neutral ? SURFACE_BG_CLASS : ""}`}>
      <span className="flex min-w-0 flex-1 flex-col gap-1">
        <span className="break-words text-base font-bold text-black">
          {entry.label}
        </span>
        <span className={`${META_CLASS} text-black`}>
          {entry.neutral ? "Neutro" : kindLabel("earn")} ·{" "}
          {formatShortDay(entry.occurredOn, today)}
          {nameDecider ? "" : ` às ${formatTime(entry.at)}`}
          {nameDecider && entry.override !== null
            ? ` · ${overriddenText(entry.decidedBy)}`
            : ""}
        </span>
        {entry.neutral ? (
          <span className="break-words text-base text-black">
            {entry.durationMinutes == null
              ? ""
              : `Tempo: ${formatDuration(entry.durationMinutes)}. `}
            Não conta no saldo.
          </span>
        ) : null}
        <ObservationLine note={entry.observation} />
        {entry.override === null ? null : (
          <AdultValueText override={entry.override} />
        )}
        {nameDecider ? (
          <DecisionLines
            at={entry.at}
            by={entry.override === null ? entry.decidedBy : null}
            className="text-black"
            sentAt={entry.sentAt ?? null}
            verb="Aprovado"
          />
        ) : null}
        {entry.voided === null ? action : <VoidedText voided={entry.voided} />}
      </span>
      <span
        className={`${READOUT_CLASS} shrink-0 text-black ${entry.voided === null ? "" : "line-through"}`}
      >
        {entry.neutral ? `+${formatHours(0)}` : formatHours(0)}
      </span>
    </li>
  );
}

/** `kind` carries the sign, read the same way the balance sums it, so the extract adds up. */
export function signedHours(
  entry: Pick<LedgerEntry, "hours" | "kind">,
): number {
  return entry.kind === "spend" ? -entry.hours : entry.hours;
}

/** #78: the three tabs of the extract, in the order they are shown. */
const HISTORY_TABS = ["geral", "ganhos", "perdas"] as const;

export type HistoryTab = (typeof HISTORY_TABS)[number];

const TAB_LABELS: Readonly<Record<HistoryTab, string>> = {
  geral: "Geral",
  ganhos: "Ganhos",
  perdas: "Perdas",
};

/** `?aba=` is typed by anyone: an unknown tab opens the whole extract. */
export function historyTab(param: string | string[] | undefined): HistoryTab {
  return HISTORY_TABS.includes(param as HistoryTab)
    ? (param as HistoryTab)
    : "geral";
}

/**
 * #78: Ganhos holds earns, refunds and refused earns; Perdas holds spends and
 * refused spend requests (owner, 02/11/2026); zeros live in Geral alone.
 */
export function entriesForTab(
  entries: readonly HistoryEntry[],
  tab: HistoryTab,
): HistoryEntry[] {
  switch (tab) {
    case "geral":
      return [...entries];
    case "ganhos":
      return entries.filter(
        (entry) =>
          entry.kind === "earn" ||
          entry.kind === "refund" ||
          (entry.kind === "rejected" && !entry.fromSpendRequest),
      );
    case "perdas":
      return entries.filter(
        (entry) =>
          entry.kind === "spend" ||
          (entry.kind === "rejected" && entry.fromSpendRequest === true),
      );
  }
}

/** D9: summed and rounded once, like the balance. A zero has no ledger line (D10), a refusal moves nothing (D19), the voided no longer counts (D52). */
export function tabTotal(entries: readonly HistoryEntry[]): number {
  let sum = 0;

  for (const entry of entries) {
    if (entry.kind === "zero" || entry.kind === "rejected") continue;
    if (entry.voided !== null) continue;
    sum += signedHours(entry);
  }

  return Math.round(sum * 100) / 100;
}

/**
 * #78: the tabs and the window's total sit over the one `EntryList`, so the two
 * screens share the extract. The total's red is the negative balance's, no new
 * colour (D42); it closes against the rows on screen (D9).
 */
export function HistoryStatement({
  entries,
  tab,
  basePath,
  days,
  emptyText,
  action,
  nameDecider = false,
  day = null,
}: {
  entries: readonly HistoryEntry[];
  tab: HistoryTab;
  basePath: string;
  days: number;
  emptyText: string;
  action?: (entry: LedgerEntry | ZeroEntry) => ReactNode;
  nameDecider?: boolean;
  /** #145: a tab keeps the chosen day. */
  day?: string | null;
}) {
  const total = tabTotal(entries);

  return (
    <div>
      <div className="flex flex-col gap-3 border-b-2 border-black px-3 py-3">
        <ChoiceLinks
          label="Extrato"
          options={HISTORY_TABS.map((value) => ({
            href: `${basePath}?dias=${days}&aba=${value}${day === null ? "" : `&dia=${day}`}`,
            label: TAB_LABELS[value],
            chosen: value === tab,
          }))}
        />
        <div className="flex items-baseline justify-between gap-3">
          <span className={`${META_CLASS} text-black`}>Total desta lista</span>
          <span
            className={`${READOUT_CLASS} shrink-0 ${balanceToneClass(total)}`}
          >
            {total === 0 ? formatHours(0) : formatSignedHours(total)}
          </span>
        </div>
      </div>
      <EntryList
        action={action}
        emptyText={emptyText}
        entries={entries}
        nameDecider={nameDecider}
      />
    </div>
  );
}

function kindLabel(kind: LedgerEntry["kind"]): string {
  switch (kind) {
    case "earn":
      return "Ganho";
    case "spend":
      return "Tirado";
    case "refund":
      return "Dado";
  }
}
