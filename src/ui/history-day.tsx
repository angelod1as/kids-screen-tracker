import type { HistoryEntry } from "../app/actions/history";
import { requireCalendarDay } from "../db/input";
import { Button } from "./button";
import { Field } from "./field";
import { formatDuration, formatHours } from "./hours";
import { LinkButton } from "./link-button";
import { META_CLASS, READOUT_CLASS } from "./style";

/** `?dia=` is typed by anyone: anything but a real day up to today means no filter (D13). */
export function historyDay(
  param: string | string[] | undefined,
  today: string,
): string | null {
  if (typeof param !== "string") return null;

  try {
    requireCalendarDay(param, today);
  } catch {
    return null;
  }

  return param;
}

export type DaySummary = {
  /** Everything that came in and still counts: earns and refunds (owner, #145). */
  requested: number;
  /** Every spend that still counts, the boy's or the adult's. */
  used: number;
  fromBank: number;
  fromToday: number;
  /** What neither covered: the balance went below zero. */
  beyond: number;
  /** D61: time recorded in a neutral category, in minutes; never in the sums above. */
  neutralMinutes: number;
};

/** #145: the spend draws on the bank first, then on the day's income. D9: rounded once. */
export function daySummary(
  entries: readonly HistoryEntry[],
  bank: number,
): DaySummary {
  let requested = 0;
  let used = 0;
  let neutralMinutes = 0;

  for (const entry of entries) {
    if (entry.kind === "zero" && entry.neutral && entry.voided === null) {
      neutralMinutes += entry.durationMinutes ?? 0;
    }
    if (entry.kind === "zero" || entry.kind === "rejected") continue;
    if (entry.voided !== null) continue;
    if (entry.kind === "spend") used += entry.hours;
    else requested += entry.hours;
  }

  requested = round(requested);
  used = round(used);
  const fromBank = round(Math.min(used, Math.max(bank, 0)));
  const fromToday = round(Math.min(used - fromBank, requested));

  return {
    requested,
    used,
    fromBank,
    fromToday,
    beyond: round(used - fromBank - fromToday),
    neutralMinutes,
  };
}

function round(hours: number): number {
  return Math.round(hours * 100) / 100;
}

/** A GET form, so the filter lives in the URL and needs no client code. */
export function DayFilter({
  basePath,
  day,
  tab,
  today,
}: {
  basePath: string;
  day: string | null;
  tab: string;
  today: string;
}) {
  return (
    <form
      action={basePath}
      className="flex flex-col gap-3 border-b-2 border-black px-3 py-3"
      method="get"
    >
      <Field
        defaultValue={day ?? ""}
        id="historico-dia"
        label="Dia"
        max={today}
        name="dia"
        required
        type="date"
      />
      <Button type="submit" variant="secondary">
        Ver dia
      </Button>
      {day === null ? null : (
        <LinkButton href={`${basePath}?aba=${tab}`} variant="quiet">
          Ver todos os dias
        </LinkButton>
      )}
    </form>
  );
}

export function DaySummaryView({ summary }: { summary: DaySummary }) {
  const parts = [
    `${formatHours(summary.fromBank)} do banco`,
    `${formatHours(summary.fromToday)} do dia`,
    ...(summary.beyond > 0
      ? [`${formatHours(summary.beyond)} a mais (saldo negativo)`]
      : []),
  ];

  return (
    <div className="flex flex-col gap-2 border-b-2 border-black px-3 py-3">
      <div className="flex items-baseline justify-between gap-3">
        <span className={`${META_CLASS} text-black`}>Pedido (aprovado)</span>
        <span className={`${READOUT_CLASS} shrink-0 text-black`}>
          {formatHours(summary.requested)}
        </span>
      </div>
      <div className="flex items-baseline justify-between gap-3">
        <span className={`${META_CLASS} text-black`}>Usado</span>
        <span className={`${READOUT_CLASS} shrink-0 text-black`}>
          {formatHours(summary.used)}
        </span>
      </div>
      {summary.used === 0 ? null : (
        <span className="break-words text-base text-black">
          {parts.join(" · ")}
        </span>
      )}
      {summary.neutralMinutes === 0 ? null : (
        <div className="flex items-baseline justify-between gap-3">
          <span className={`${META_CLASS} text-black`}>
            Neutro (não conta no saldo)
          </span>
          <span className={`${READOUT_CLASS} shrink-0 text-black`}>
            {formatDuration(summary.neutralMinutes)}
          </span>
        </div>
      )}
    </div>
  );
}
