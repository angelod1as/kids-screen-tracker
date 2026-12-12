import { notFound } from "next/navigation";

import { saoPauloDay } from "../../../../../engine/day";

import {
  entriesForTab,
  HISTORY_LIMIT,
  HistoryStatement,
  historyDays,
  historyTab,
  MAX_HISTORY_DAYS,
  signedHours,
} from "../../../../../ui/entries";
import {
  DayFilter,
  DaySummaryView,
  daySummary,
  historyDay,
} from "../../../../../ui/history-day";
import { LinkButton } from "../../../../../ui/link-button";
import { Panel, PanelText } from "../../../../../ui/panel";
import { fetchRunningTimersAction } from "../../../../actions/admin-timers";
import { fetchBalanceAction } from "../../../../actions/balance";
import {
  fetchHistoryDayAction,
  fetchHistoryDaysAction,
} from "../../../../actions/history";
import { listKidsAction } from "../../../../actions/people";
import { TimerControl } from "./timer-control";
import { VoidControl } from "./void-control";

/**
 * The boy's own list component, so the two screens cannot drift. The URL id is
 * not a permission (`requireAccess` in the action is); the check below makes a
 * non-kid id a 404 rather than an empty history.
 */
export default async function AdminKidHistoryPage({
  params,
  searchParams,
}: {
  params: Promise<{ userId: string }>;
  searchParams: Promise<{
    dias?: string | string[];
    aba?: string | string[];
    dia?: string | string[];
  }>;
}) {
  const [{ userId }, { dias, aba, dia }, kids] = await Promise.all([
    params,
    searchParams,
    listKidsAction(),
  ]);
  const days = historyDays(dias);
  const tab = historyTab(aba);
  const today = saoPauloDay(new Date());
  const day = historyDay(dia, today);
  const kid = kids.find((candidate) => String(candidate.id) === userId);

  if (kid === undefined) {
    notFound();
  }

  // #64: the same cut as the boy's own screen.
  const [page, balance, running] = await Promise.all([
    day === null
      ? fetchHistoryDaysAction(kid.id, days)
      : fetchHistoryDayAction(kid.id, day),
    fetchBalanceAction(kid.id),
    fetchRunningTimersAction(),
  ]);
  const openTimer = running.find((timer) => timer.userId === kid.id) ?? null;
  const entries = page.entries;
  // #145: the window's paging does not apply to a single day.
  const more = "more" in page && page.more;
  const summary = "bank" in page ? daySummary(entries, page.bank) : null;
  const shown = entriesForTab(entries, tab);

  return (
    <div className="flex flex-col gap-4 lg:max-w-2xl lg:gap-6">
      {/* #84: only when a session is open, and in the boy's own space. */}
      {openTimer === null ? null : (
        <Panel title="Cronômetro">
          <TimerControl timer={openTimer} />
        </Panel>
      )}

      {/* Shortcuts for the adult who spots a wrong entry here; a reading screen, so neither is blue (D42). */}
      <div className="grid grid-cols-2 gap-3">
        <LinkButton href={`/admin/tirar?menino=${kid.id}`} variant="secondary">
          Tirar horas
        </LinkButton>
        <LinkButton href={`/admin/dar?menino=${kid.id}`} variant="secondary">
          Dar horas
        </LinkButton>
      </div>

      <Panel
        note={
          shown.length === 1 ? "1 lançamento" : `${shown.length} lançamentos`
        }
        title={`Histórico de ${kid.displayName}`}
        top
      >
        <DayFilter
          basePath={`/admin/historico/${kid.id}`}
          day={day}
          tab={tab}
          today={today}
        />
        {summary === null ? null : <DaySummaryView summary={summary} />}
        <HistoryStatement
          action={(entry) => (
            <VoidControl
              after={
                entry.kind === "zero"
                  ? balance
                  : // D9: two decimals, as the balance itself.
                    Math.round((balance - signedHours(entry)) * 100) / 100
              }
              before={balance}
              // A zero has no ledger row (D10); its id is the log's.
              target={{
                kind: entry.kind === "zero" ? "log" : "ledger",
                id: entry.id,
              }}
            />
          )}
          basePath={`/admin/historico/${kid.id}`}
          day={day}
          days={days}
          emptyText={
            day === null
              ? `${kid.displayName} ainda não tem lançamentos. O que ele ganhar, gastar ou tiver recusado aparece aqui, do mais recente para o mais antigo.`
              : `${kid.displayName} não tem lançamentos neste dia.`
          }
          entries={shown}
          nameDecider
          tab={tab}
        />
      </Panel>

      {more && days < MAX_HISTORY_DAYS ? (
        <LinkButton
          href={`/admin/historico/${kid.id}?dias=${days + 1}&aba=${tab}`}
          scroll={false}
          variant="secondary"
        >
          Ver mais
        </LinkButton>
      ) : null}

      {/* A list that stops must say so. */}
      {entries.length === HISTORY_LIMIT ? (
        <Panel title="Aviso">
          <PanelText>
            Mostrando os {HISTORY_LIMIT} lançamentos mais recentes.
          </PanelText>
        </Panel>
      ) : more && days === MAX_HISTORY_DAYS ? (
        <Panel title="Aviso">
          <PanelText>
            Mostrando os {MAX_HISTORY_DAYS} dias mais recentes com lançamentos.
          </PanelText>
        </Panel>
      ) : null}
    </div>
  );
}
