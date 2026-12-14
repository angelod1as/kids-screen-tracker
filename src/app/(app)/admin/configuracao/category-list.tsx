"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";

import type { ActivityRow } from "../../../../db/activities";
import type { CategoryRow } from "../../../../db/categories";
import type { Locks } from "../../../../db/pending";
import type { Refused } from "../../../../db/refusal";
import { BONUS_ENABLED } from "../../../../engine/flags";
import {
  asymptoteHours,
  isUsableDecayStep,
  MIN_DECAY_STEP_HOURS,
} from "../../../../engine/limits";
import { keptUnlessRetyped, minutesToHours } from "../../../../engine/timer";
import { Button } from "../../../../ui/button";
import { ChoiceGroup } from "../../../../ui/choice";
import { ErrorNote } from "../../../../ui/error-note";
import { failureText } from "../../../../ui/failure";
import { Field, TimeFields } from "../../../../ui/field";
import type { TypedTime } from "../../../../ui/hours";
import {
  EMPTY_TIME,
  formatDecimalHours,
  formatHours,
  isBlankTime,
  parseTypedCount,
  parseTypedHours,
  parseTypedTime,
  timeFromHours,
  typedMinutes,
} from "../../../../ui/hours";
import { CardLink, LinkButton } from "../../../../ui/link-button";
import { Panel } from "../../../../ui/panel";
import {
  BORDER_CLASS,
  META_CLASS,
  READOUT_CLASS,
  ROW_CLASS,
} from "../../../../ui/style";
import type { CategoryRequest } from "../../../actions/config";
import {
  createCategoryAction,
  fetchLocksAction,
  setCategoryActiveAction,
  updateCategoryAction,
} from "../../../actions/config";
import { ActivityList } from "./activity-list";

/**
 * The asymptote (`taxa × passo × 2`) is what an adult calibrates, so it is shown
 * live. Floors are explained here and enforced by the server (D33), from the one
 * predicate in `src/engine/limits.ts`. Deactivating never deletes (D14).
 */

/** Two short numbers to a row (#41); `items-end` lines the boxes up under labels that wrap. */
export const FIELD_PAIR_CLASS = "grid grid-cols-2 items-end gap-3";

/**
 * Said before the tap, naming queue or open session (D37): a refusal alone came
 * out as "confira os números" over numbers that were right.
 */
export function lockNote(
  category: CategoryRow,
  activityId: number | null,
  locks: Locks,
): string | null {
  const locked =
    activityId === null
      ? locks.categoryIds.includes(category.id)
      : locks.activityIds.includes(activityId);

  if (!locked) return null;

  const what =
    activityId === null
      ? "O desgaste e o bônus desta categoria"
      : "A taxa, o modo, a nota, o cooldown e a categoria desta atividade";

  const why =
    locks.queued > 0 && locks.running > 0
      ? "há entrada esperando na fila e cronômetro aberto"
      : locks.queued > 0
        ? "há entrada esperando na fila"
        : "há cronômetro aberto";

  return `${what} não mudam agora: ${why}, e o que já foi feito seria pago pelo valor novo. Decida a fila primeiro.`;
}

export type CategoryDraft = {
  name: string;
  baseRate: string;
  /** D2: empty is no decay. */
  decayStep: TypedTime;
  /** What the column holds, so an untouched field previews what the endpoint keeps (#55). */
  savedDecayStepHours?: number | null;
  /** Percentage points ("50"); the column is a fraction, converted once in `categoryInputOf`. */
  alternationBonusPct: string;
  sortOrder: string;
  /** D61. */
  neutral?: boolean;
};

/** D61: the question the owner asks, not the column's name. */
const COUNTS_IN_BALANCE = [
  { value: 0, label: "Sim" },
  { value: 1, label: "Não, neutra" },
] as const;

export const EMPTY_CATEGORY: CategoryDraft = {
  name: "",
  baseRate: "",
  decayStep: EMPTY_TIME,
  alternationBonusPct: "0",
  sortOrder: "0",
};

/**
 * One function, not a `canSave`/`inputOf` pair that could disagree. Ceilings,
 * lengths and roundings belong to the endpoint.
 */
export function categoryInputOf(draft: CategoryDraft): CategoryRequest | null {
  const name = draft.name.trim();

  // An empty decay field is D2's "no decay", and an empty rate is D11's "no rate".
  const decayStep = isBlankTime(draft.decayStep)
    ? null
    : parseTypedTime(draft.decayStep);
  const decayStepHours = typedStepHours(draft);
  const baseRate =
    draft.baseRate.trim() === "" ? null : parseTypedHours(draft.baseRate);
  const alternationBonusPct = typedBonusFraction(draft.alternationBonusPct);
  const sortOrder = parseTypedCount(draft.sortOrder);

  if (
    name === "" ||
    (!isBlankTime(draft.decayStep) && decayStep === null) ||
    (draft.baseRate.trim() !== "" && baseRate === null) ||
    alternationBonusPct === null ||
    sortOrder === null
  ) {
    return null;
  }

  if (!isUsableDecayStep(decayStepHours)) {
    return null;
  }

  return {
    name,
    baseRate,
    decayStep,
    alternationBonusPct,
    sortOrder,
    neutral: draft.neutral === true,
  };
}

/** No step means no asymptote (D2); no rate means nothing to compute one from (D11). */
export function asymptoteText(draft: CategoryDraft): string {
  const typedStep = !isBlankTime(draft.decayStep);
  const step = typedStepHours(draft);
  const rate =
    draft.baseRate.trim() === "" ? null : parseTypedHours(draft.baseRate);

  // Unreadable is neither an asymptote nor "sem desgaste", which would contradict the warning below.
  if (typedStep && step === null) {
    return "Isto ainda não é um tempo: use horas e minutos.";
  }

  if (draft.baseRate.trim() !== "" && rate === null) {
    return "Taxa sugerida ainda não é um número.";
  }

  if (step === null)
    return "Sem desgaste: cada hora vale o mesmo o dia inteiro.";

  const asymptote = asymptoteHours(rate, step);

  if (asymptote === null) {
    return "Preencha a taxa sugerida para ver quanto a categoria rende por dia.";
  }

  return `Rende no máximo ${formatHours(asymptote)} por dia (taxa × passo × 2).`;
}

/** A concrete halving in numbers, always beside the field (#79, owner 2026-10-07). */
export function decayExampleText(draft: CategoryDraft): string {
  const step = typedStepHours(draft);
  const rate =
    draft.baseRate.trim() === "" ? null : parseTypedHours(draft.baseRate);

  if (step === null || rate === null || !isUsableDecayStep(step)) return "";

  return (
    `Ex.: as primeiras ${formatHours(step)} valem ${formatDecimalHours(rate)} ` +
    `por hora; depois disso, ${formatDecimalHours(rate / 2)} por hora.`
  );
}

/** The endpoint refuses; this is the same predicate, said before the tap. */
export function decayStepWarning(draft: CategoryDraft): string | null {
  if (isBlankTime(draft.decayStep)) return null;

  const step = typedStepHours(draft);

  if (step === null) {
    return "Digite o passo em horas e minutos inteiros, até 59 minutos. Ex.: 1 h e 30 min";
  }
  if (isUsableDecayStep(step)) return null;

  // The floor is about the table's shape (D35), and this sentence holds at any rate.
  return (
    `O passo mínimo é ${formatHours(MIN_DECAY_STEP_HOURS)}: abaixo disso a categoria rende ` +
    "menos da metade da taxa dela por dia, que na prática é uma categoria " +
    "desligada — e para desligar existe o botão de desativar. Para uma " +
    "categoria sem desgaste, deixe o campo vazio."
  );
}

export function baseRateWarning(draft: CategoryDraft): string | null {
  if (draft.baseRate.trim() === "") return null;

  return parseTypedHours(draft.baseRate) === null
    ? "Digite a taxa com vírgula. Ex.: 2 ou 1,5"
    : null;
}

export function alternationBonusWarning(draft: CategoryDraft): string | null {
  const pct = typedBonusFraction(draft.alternationBonusPct);

  // A field the parser cannot read leaves Save dead; say why.
  if (pct === null) {
    return "Digite o bônus em porcentagem. Ex.: 50 para metade a mais.";
  }

  // Below a hundredth of a point there is nothing to store; say so instead of dropping it.
  const typedPoints = parseTypedHours(draft.alternationBonusPct);

  if (typedPoints !== null && typedPoints > 0 && pct === 0) {
    return "Menor que 0,01% é guardado como sem bônus. Digite 0,01 ou mais.";
  }

  return null;
}

/** Rounded the way the endpoint rounds before it judges, so screen and server agree on 0h20. */
function typedStepHours(draft: CategoryDraft): number | null {
  const minutes = typedMinutes(draft.decayStep);

  if (minutes === null) return null;

  const typed = minutesToHours(minutes);
  const saved = draft.savedDecayStepHours ?? null;

  return saved === null ? typed : keptUnlessRetyped(typed, saved);
}

/** In the column's fraction, at the endpoint's precision (see `typedStepHours`). */
function typedBonusFraction(text: string): number | null {
  const points = parseTypedHours(text);

  return points === null ? null : Math.round(points * 100) / 10000;
}

/** Two decimals of a percent, as `requireBonusFraction` holds it, so card and form agree. */
function percentPointsOf(fraction: number): number {
  return Math.round(fraction * 10000) / 100;
}

function percentText(fraction: number): string {
  return String(percentPointsOf(fraction)).replace(".", ",");
}

export function draftOf(category: CategoryRow): CategoryDraft {
  const decimal = (value: number) => String(value).replace(".", ",");

  return {
    name: category.name,
    baseRate: category.baseRate === null ? "" : decimal(category.baseRate),
    decayStep: timeFromHours(category.decayStepHours),
    savedDecayStepHours: category.decayStepHours,
    alternationBonusPct: percentText(category.alternationBonusPct),
    sortOrder: String(category.sortOrder),
    neutral: category.neutral === true,
  };
}

/**
 * The amendment to D5 and D12: editable, but the reason is on screen. Matched by
 * name, so the sentence belongs to Curinga and not to whatever row has its id.
 */
const SHAPE_NOTES: Readonly<Record<string, string>> = {
  Curinga:
    "D12: é a válvula de escape para o caso que a tabela não previu. Se ela " +
    "desgastar, deixa de servir ao motivo de existir.",
  Convívio:
    "D5: as atividades aqui não têm duração, então não há hora para acumular. " +
    "O freio é o cooldown.",
  Casa:
    "D5: as atividades aqui não têm duração, então não há hora para acumular. " +
    "O freio é o cooldown.",
};

export function shapeNote(name: string): string | null {
  return SHAPE_NOTES[name.trim()] ?? null;
}

export function categorySummary(category: CategoryRow): string {
  if (category.neutral === true) return "neutra · não conta no saldo";

  const asymptote = asymptoteHours(category.baseRate, category.decayStepHours);
  const decay =
    category.decayStepHours === null
      ? "sem desgaste"
      : asymptote === null
        ? `passo de ${formatHours(category.decayStepHours)}`
        : `até ${formatHours(asymptote)} por dia`;
  // D57: while the bonus is off, the summary says nothing about it.
  if (!BONUS_ENABLED) return decay;

  const bonus =
    category.alternationBonusPct <= 0
      ? "sem bônus"
      : `+${percentText(category.alternationBonusPct)}% ao alternar`;

  return `${decay} · ${bonus}`;
}

/** Level one of three (#41): a card per category, each opening its own page. */
export function CategoryList({
  initial,
  initialLocks,
}: {
  initial: CategoryRow[];
  initialLocks: Locks;
}) {
  return (
    <div className="flex flex-col gap-4 lg:gap-6">
      {/* Before any tap: a D37 refusal alone never mentioned the queue. */}
      <LockBanner locks={initialLocks} />

      {initial.length === 0 ? (
        <p className={`${BORDER_CLASS} bg-white p-4 text-lg text-black`}>
          Nenhuma categoria ainda. Crie a primeira em Nova categoria, logo
          abaixo.
        </p>
      ) : null}

      <ul className="grid gap-4 lg:grid-cols-2 lg:gap-6">
        {initial.map((category) => (
          <li key={category.id}>
            <CardLink href={`/admin/configuracao/${category.id}`}>
              <span className="break-words text-lg font-bold text-black">
                {category.name}
                {category.active ? "" : " · desativada"}
              </span>
              <span className="text-base text-black">
                {categorySummary(category)}
              </span>
              <span className={META_CLASS}>
                {category.activityCount === 1
                  ? "1 atividade"
                  : `${category.activityCount} atividades`}
              </span>
            </CardLink>
          </li>
        ))}
      </ul>

      <LinkButton href="/admin/configuracao/nova">Nova categoria</LinkButton>
    </div>
  );
}

function LockBanner({ locks }: { locks: Locks }) {
  if (locks.queued + locks.running === 0) return null;

  return (
    <div className={`${BORDER_CLASS} flex flex-col gap-3 bg-white p-4`}>
      <p className="text-base font-bold text-black">
        {locks.queued > 0
          ? `${locks.queued === 1 ? "1 entrada" : `${locks.queued} entradas`} esperando na fila`
          : ""}
        {locks.queued > 0 && locks.running > 0 ? " e " : ""}
        {locks.running > 0
          ? `${locks.running === 1 ? "1 cronômetro" : `${locks.running} cronômetros`} aberto${locks.running === 1 ? "" : "s"}`
          : ""}
        . Taxa, modo, nota, cooldown e categoria das atividades envolvidas — e o
        desgaste e o bônus das categorias delas — só mudam depois que isso for
        decidido.
      </p>

      <LinkButton href="/admin/fila" variant="secondary">
        Ir para a fila
      </LinkButton>
    </div>
  );
}

function bonusText(category: CategoryRow): string {
  return category.alternationBonusPct <= 0
    ? "sem bônus"
    : `+${percentText(category.alternationBonusPct)}% ao alternar`;
}

/**
 * Level two (#41): the numbers read, not open, so the common path (an
 * activity's rate) passes through a short page. The refusal sits by the buttons.
 */
export function CategoryDetail({
  activities,
  initial,
  initialLocks,
}: {
  activities: ActivityRow[];
  initial: CategoryRow;
  initialLocks: Locks;
}) {
  const [category, setCategory] = useState(initial);
  const [locks, setLocks] = useState(initialLocks);
  const [editing, setEditing] = useState(false);
  const [edited, setEdited] = useState<CategoryDraft>(EMPTY_CATEGORY);
  const [failed, setFailed] = useState<string | null>(null);
  const [busy, startAction] = useTransition();

  function act(call: () => Promise<CategoryRow[] | Refused>) {
    startAction(async () => {
      try {
        const result = await call();

        // D37's sentence, as the server wrote it: it names the entry to decide first.
        if ("refused" in result) {
          setFailed(result.refused);
          try {
            setLocks(await fetchLocksAction());
          } catch {
            // The sentence already says what is waiting.
          }
          return;
        }

        const next = result.find((one) => one.id === category.id);
        if (next !== undefined) setCategory(next);
        setEditing(false);
        // What is under way changes with the boy, so it is re-read every time.
        setLocks(await fetchLocksAction());
        setFailed(null);
      } catch (error) {
        try {
          setLocks(await fetchLocksAction());
        } catch {
          // The page already says something went wrong.
        }
        setFailed(failureText(error));
      }
    });
  }

  const note = lockNote(category, null, locks);
  const shape = shapeNote(category.name);

  // Help sits under the activities on a phone and under the numbers on a desk (#41).
  return (
    <div className="flex flex-col gap-4 lg:grid lg:grid-cols-2 lg:grid-rows-[auto_1fr] lg:items-start lg:gap-6">
      <Panel
        title={`${category.name}${category.active ? "" : " · desativada"}`}
        top
      >
        <ul>
          <li className={ROW_CLASS}>
            <span className="text-base text-black">Taxa sugerida</span>
            <span className={READOUT_CLASS}>
              {category.baseRate === null
                ? "nenhuma"
                : formatDecimalHours(category.baseRate)}
            </span>
          </li>
          <li className={ROW_CLASS}>
            <span className="text-base text-black">
              A cada quantas horas cai pela metade
            </span>
            <span className={READOUT_CLASS}>
              {category.decayStepHours === null
                ? "sem desgaste"
                : formatHours(category.decayStepHours)}
            </span>
          </li>
          {BONUS_ENABLED ? (
            <li className={ROW_CLASS}>
              <span className="text-base text-black">Bônus de alternância</span>
              <span className={READOUT_CLASS}>{bonusText(category)}</span>
            </li>
          ) : null}
          <li className={ROW_CLASS}>
            <span className="text-base text-black">Ordem na lista</span>
            <span className={READOUT_CLASS}>{category.sortOrder}</span>
          </li>
          <li className={ROW_CLASS}>
            <span className="text-base text-black">Conta no saldo</span>
            <span className={READOUT_CLASS}>
              {category.neutral === true ? "Não, neutra" : "Sim"}
            </span>
          </li>
        </ul>

        <div className="flex flex-col gap-3 border-t-2 border-black p-3">
          {editing ? null : (
            <p className="text-base text-black">
              {asymptoteText(draftOf(category))}
            </p>
          )}

          {editing && note !== null ? (
            <p
              className={`${BORDER_CLASS} bg-white p-3 text-base font-bold text-black`}
            >
              {note}
            </p>
          ) : null}
          {editing && shape !== null ? (
            <p className={`${BORDER_CLASS} bg-white p-3 text-base text-black`}>
              {shape}
            </p>
          ) : null}
          {editing ? (
            <CategoryFields
              draft={edited}
              onChange={setEdited}
              prefix={`categoria-${category.id}`}
            />
          ) : null}

          {failed === null ? null : <ErrorNote>{failed}</ErrorNote>}

          <div className="grid gap-3 lg:grid-cols-2">
            {editing ? (
              <Button
                disabled={busy || categoryInputOf(edited) === null}
                onClick={() => {
                  const input = categoryInputOf(edited);

                  if (input === null) return;

                  act(() => updateCategoryAction(category.id, input));
                }}
                type="button"
              >
                Salvar
              </Button>
            ) : (
              <Button
                disabled={busy}
                onClick={() =>
                  act(() =>
                    setCategoryActiveAction(category.id, !category.active),
                  )
                }
                type="button"
                variant={category.active ? "secondary" : "primary"}
              >
                {category.active ? "Desativar" : "Ativar de novo"}
              </Button>
            )}

            {/* Never disabled: it cannot fail. */}
            <Button
              onClick={() => {
                setEdited(draftOf(category));
                setEditing(!editing);
              }}
              type="button"
              variant={!editing && category.active ? "primary" : "secondary"}
            >
              {editing ? "Cancelar" : "Editar números"}
            </Button>
          </div>
        </div>
      </Panel>

      <div className="flex flex-col gap-4 lg:col-start-2 lg:row-span-2 lg:row-start-1 lg:gap-6">
        <ActivityList category={category} rows={activities} />

        {category.active ? (
          <LinkButton href={`/admin/configuracao/${category.id}/nova`}>
            Nova atividade
          </LinkButton>
        ) : null}
      </div>

      <div className="lg:col-start-1">
        <NumbersHelp />
      </div>
    </div>
  );
}

/** What each number does, in the adult guide's words, under the numbers themselves (#41). */
function NumbersHelp() {
  // D57: while the bonus is off, its own entry goes, and the asymptote line
  // stops mentioning it.
  const entries = NUMBERS_HELP.filter(
    ([term]) => BONUS_ENABLED || term !== "Bônus de alternância",
  ).map(([term, text]): readonly [string, string] =>
    BONUS_ENABLED
      ? [term, text]
      : [term, text.replace(", sem contar o bônus de alternância", "")],
  );

  return (
    <Panel title="O que cada número faz">
      <dl>
        {entries.map(([term, text]) => (
          <div
            className="flex flex-col gap-1 border-t border-black px-3 py-3 first:border-t-0"
            key={term}
          >
            <dt className="text-base font-bold text-black">{term}</dt>
            <dd className="text-base text-black">{text}</dd>
          </div>
        ))}
      </dl>
    </Panel>
  );
}

const NUMBERS_HELP: readonly (readonly [string, string])[] = [
  [
    "Taxa sugerida",
    "Quantas horas de tela uma hora de atividade vale, como ponto de partida. " +
      "Só preenche a taxa de uma atividade nova por duração; não entra na conta. " +
      "Mudar aqui não muda nenhuma atividade que já existe.",
  ],
  [
    "A cada quantas horas cai pela metade",
    "A cada tanto de horas de atividade acumuladas na categoria no dia, a hora " +
      "seguinte vale metade da anterior. O acumulado é da categoria inteira, zera " +
      "à meia-noite, e só atividade com duração enche. Vazio: sem desgaste. " +
      `O mínimo é ${formatHours(MIN_DECAY_STEP_HOURS)}.`,
  ],
  [
    "Rende no máximo",
    "Taxa × passo × 2. É o que um dia inteiro na categoria se aproxima de " +
      "render, sem nunca chegar lá, sem contar o bônus de alternância. A conta " +
      "usa a taxa sugerida; uma atividade com taxa própria tem o próprio teto.",
  ],
  [
    "Bônus de alternância",
    "Quando outra categoria que também dá bônus veio antes no mesmo dia, a " +
      "primeira entrada desta categoria depois dela ganha essa porcentagem a " +
      "mais, sobre o que sobrou depois do desgaste. Uma vez por categoria no " +
      "dia; a primeira entrada do dia nunca ganha. 0%: sem bônus.",
  ],
  [
    "Ordem na lista",
    "Onde a categoria aparece nas listas: o número menor vem primeiro. " +
      "Desativada vai para o fim.",
  ],
];

/** Saved, the adult goes back to the list, where the new card is the confirmation. */
export function NewCategoryForm() {
  const router = useRouter();
  const [draft, setDraft] = useState<CategoryDraft>(EMPTY_CATEGORY);
  const [failed, setFailed] = useState<string | null>(null);
  const [busy, startAction] = useTransition();

  return (
    <Panel title="Nova categoria" top>
      <div className="flex flex-col gap-3 p-3">
        <CategoryFields draft={draft} onChange={setDraft} prefix="nova" />

        {failed === null ? null : <ErrorNote>{failed}</ErrorNote>}

        <Button
          disabled={busy || categoryInputOf(draft) === null}
          onClick={() => {
            const input = categoryInputOf(draft);

            if (input === null) return;

            startAction(async () => {
              try {
                await createCategoryAction(input);
                router.push("/admin/configuracao");
              } catch (error) {
                setFailed(failureText(error));
              }
            });
          }}
          type="button"
        >
          Criar categoria
        </Button>
      </div>
    </Panel>
  );
}

/**
 * `prefix` keeps `<label for>` ids unique. Short numbers go two to a row (#41);
 * the asymptote sits under the two fields it comes from.
 */
function CategoryFields({
  draft,
  onChange,
  prefix,
}: {
  draft: CategoryDraft;
  onChange: (draft: CategoryDraft) => void;
  prefix: string;
}) {
  const rateWarning = baseRateWarning(draft);
  const stepWarning = decayStepWarning(draft);
  const stepExample = decayExampleText(draft);
  const bonusWarning = alternationBonusWarning(draft);

  return (
    <div className="flex flex-col gap-3">
      <Field
        id={`${prefix}-nome`}
        label="Nome"
        maxLength={500}
        onChange={(event) => onChange({ ...draft, name: event.target.value })}
        type="text"
        value={draft.name}
      />

      <Field
        id={`${prefix}-taxa`}
        inputMode="decimal"
        label="Taxa sugerida (vazio: nenhuma)"
        onChange={(event) =>
          onChange({ ...draft, baseRate: event.target.value })
        }
        type="text"
        value={draft.baseRate}
      />

      <TimeFields
        id={`${prefix}-passo`}
        legend="A cada quantas horas cai pela metade (vazio: sem desgaste)"
        onChange={(decayStep) => onChange({ ...draft, decayStep })}
        value={draft.decayStep}
      />

      {rateWarning === null ? null : (
        <p
          className={`${BORDER_CLASS} bg-white p-3 text-base font-bold text-black`}
        >
          {rateWarning}
        </p>
      )}

      <p className={`${BORDER_CLASS} bg-white p-3 text-base text-black`}>
        {asymptoteText(draft)}
        {stepExample === "" ? null : ` ${stepExample}`}
        {stepWarning === null ? null : (
          <>
            {" "}
            <span className="font-bold">{stepWarning}</span>
          </>
        )}
      </p>

      {/* D57: the owner neither sees nor edits the bonus while it is off. */}
      {BONUS_ENABLED ? (
        <>
          <div className={FIELD_PAIR_CLASS}>
            <Field
              id={`${prefix}-bonus`}
              inputMode="decimal"
              label="Bônus de alternância (%)"
              onChange={(event) =>
                onChange({ ...draft, alternationBonusPct: event.target.value })
              }
              type="text"
              value={draft.alternationBonusPct}
            />
          </div>

          {bonusWarning === null ? null : (
            <p
              className={`${BORDER_CLASS} bg-white p-3 text-base font-bold text-black`}
            >
              {bonusWarning}
            </p>
          )}
        </>
      ) : null}

      <div className={FIELD_PAIR_CLASS}>
        <Field
          id={`${prefix}-ordem`}
          inputMode="numeric"
          label="Ordem na lista"
          onChange={(event) =>
            onChange({ ...draft, sortOrder: event.target.value })
          }
          type="text"
          value={draft.sortOrder}
        />
      </div>

      <ChoiceGroup
        legend="Conta no saldo"
        onSelect={(value) => onChange({ ...draft, neutral: value === 1 })}
        options={COUNTS_IN_BALANCE}
        value={draft.neutral === true ? 1 : 0}
      />
      {draft.neutral === true ? (
        <p className="text-base text-black">
          Neutra: o menino registra o tempo com uma observação obrigatória, o
          adulto aprova na fila, e nada entra nem sai do saldo.
        </p>
      ) : null}
    </div>
  );
}
