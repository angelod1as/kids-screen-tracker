import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

// D57: the configuration form is rendered with the bonus field ON; default off.
vi.mock("../../engine/flags", () => ({ BONUS_ENABLED: true }));

import type { ActivityRow } from "../../db/activities";
import type { CategoryRow } from "../../db/categories";

/**
 * Actions are replaced: their guards have their own suites. Pure helpers are
 * tested directly, since HTML assertions would pin the sentence, not the rule.
 */

const mocked = vi.hoisted(() => ({
  categories: [] as CategoryRow[],
  activities: [] as ActivityRow[],
  locks: {
    activityIds: [] as number[],
    categoryIds: [] as number[],
    queued: 0,
    running: 0,
  },
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: () => undefined }),
}));

vi.mock("../actions/config", () => ({
  fetchCategoriesAction: async () => mocked.categories,
  createCategoryAction: async () => mocked.categories,
  updateCategoryAction: async () => mocked.categories,
  setCategoryActiveAction: async () => mocked.categories,
  fetchActivitiesAction: async () => mocked.activities,
  fetchLocksAction: async () => mocked.locks,
  createActivityAction: async () => mocked.activities,
  updateActivityAction: async () => mocked.activities,
  setActivityActiveAction: async () => mocked.activities,
}));

const {
  asymptoteText,
  CategoryDetail,
  categoryInputOf,
  categorySummary,
  decayExampleText,
  decayStepWarning,
  EMPTY_CATEGORY,
  NewCategoryForm,
  alternationBonusWarning,
} = await import("./admin/configuracao/category-list");

const ConfigurationPage = (await import("./admin/configuracao/page")).default;

/** Mente, but `activityCount` is 7 so it cannot stand in for the asymptote of 4. */
const MENTE: CategoryRow = {
  id: 2,
  name: "Mente",
  baseRate: 2,
  decayStepHours: 1,
  alternationBonusPct: 0.5,
  sortOrder: 2,
  active: true,
  activityCount: 7,
};

/** No rate, no decay (D5, D11). */
const CASA: CategoryRow = {
  id: 6,
  name: "Casa",
  baseRate: null,
  decayStepHours: null,
  alternationBonusPct: 0,
  sortOrder: 6,
  active: true,
  activityCount: 6,
};

const DRAFT = {
  ...EMPTY_CATEGORY,
  name: "Mente",
  baseRate: "2",
  decayStep: { hours: "1", minutes: "" },
  alternationBonusPct: "50",
};

describe("the asymptote, while the category is being edited (#26)", () => {
  it("says what the category would pay in a day", () => {
    expect(asymptoteText(DRAFT)).toBe(
      "Rende no máximo 4h por dia (taxa × passo × 2).",
    );
  });

  it("follows the step as it is typed, without a round trip", () => {
    expect(
      asymptoteText({ ...DRAFT, decayStep: { hours: "2", minutes: "" } }),
    ).toBe("Rende no máximo 8h por dia (taxa × passo × 2).");
  });

  it("always shows a concrete numeric halving beside the field (#79)", () => {
    expect(decayExampleText(DRAFT)).toBe(
      "Ex.: as primeiras 1h valem 2,00 por hora; depois disso, 1,00 por hora.",
    );
    // No rate, nothing to multiply: no example instead of a wrong one.
    expect(decayExampleText({ ...DRAFT, baseRate: "" })).toBe("");
    // Step below the floor the endpoint refuses: no example for a step it won't keep.
    expect(
      decayExampleText({ ...DRAFT, decayStep: { hours: "0", minutes: "10" } }),
    ).toBe("");
  });

  it("previews the stored step while its field is untouched, as the endpoint keeps it (#55)", () => {
    const saved = {
      ...DRAFT,
      decayStep: { hours: "1", minutes: "1" },
      savedDecayStepHours: 1.01,
    };

    expect(asymptoteText(saved)).toBe(
      "Rende no máximo 4h02 por dia (taxa × passo × 2).",
    );
    expect(
      asymptoteText({ ...saved, decayStep: { hours: "1", minutes: "2" } }),
    ).toBe("Rende no máximo 4h07 por dia (taxa × passo × 2).");
  });

  it("says there is no asymptote when there is no decay (D2)", () => {
    expect(
      asymptoteText({ ...DRAFT, decayStep: { hours: "", minutes: "" } }),
    ).toBe("Sem desgaste: cada hora vale o mesmo o dia inteiro.");
  });

  it("asks for the rate rather than guessing one (D11)", () => {
    expect(asymptoteText({ ...DRAFT, baseRate: "" })).toBe(
      "Preencha a taxa sugerida para ver quanto a categoria rende por dia.",
    );
  });

  it("shows the absurdity of a step under the floor in the same breath", () => {
    // The configuration #26 names: the whole category would pay 36 minutes a day.
    expect(
      asymptoteText({
        ...DRAFT,
        baseRate: "3",
        decayStep: { hours: "0", minutes: "6" },
      }),
    ).toBe("Rende no máximo 36 min por dia (taxa × passo × 2).");
  });
});

describe("the two floors, explained before they are hit (#26)", () => {
  it("says nothing while the step is fine", () => {
    expect(decayStepWarning(DRAFT)).toBeNull();
    expect(
      decayStepWarning({ ...DRAFT, decayStep: { hours: "0", minutes: "15" } }),
    ).toBeNull();
  });

  it("says nothing about a category that has no decay at all", () => {
    expect(
      decayStepWarning({ ...DRAFT, decayStep: { hours: "", minutes: "" } }),
    ).toBeNull();
  });

  it("does not call an unreadable step a category without decay", () => {
    expect(
      asymptoteText({ ...DRAFT, decayStep: { hours: "abc", minutes: "" } }),
    ).toBe("Isto ainda não é um tempo: use horas e minutos.");
    expect(
      asymptoteText({ ...DRAFT, decayStep: { hours: "1", minutes: "60" } }),
    ).toBe("Isto ainda não é um tempo: use horas e minutos.");
  });

  it("says something when the bonus fields are unreadable, as the step does", () => {
    expect(
      alternationBonusWarning({ ...DRAFT, alternationBonusPct: "abc" }),
    ).toBe("Digite o bônus em porcentagem. Ex.: 50 para metade a mais.");
  });

  it("names the floor and what to do instead", () => {
    const warning = decayStepWarning({
      ...DRAFT,
      decayStep: { hours: "0", minutes: "14" },
    });

    expect(warning).toContain("15 min");
    // Not "a conta perde precisão": false since D39. The floor is D35's.
    expect(warning).toContain("menos da metade da taxa dela por dia");
    expect(warning).not.toContain("precisão");
    expect(warning).toContain("deixe o campo vazio");
  });

  it("says nothing while the bonus is a readable fraction", () => {
    expect(alternationBonusWarning(DRAFT)).toBeNull();
    expect(
      alternationBonusWarning({
        ...DRAFT,
        alternationBonusPct: "0",
      }),
    ).toBeNull();
  });

  it("says when a bonus is too small to be stored at all", () => {
    // 0,004 points rounds to zero on both sides; the screen must say so.
    expect(
      alternationBonusWarning({ ...DRAFT, alternationBonusPct: "0,004" }),
    ).toBe("Menor que 0,01% é guardado como sem bônus. Digite 0,01 ou mais.");

    expect(
      alternationBonusWarning({ ...DRAFT, alternationBonusPct: "0,01" }),
    ).toBeNull();
    expect(
      categoryInputOf({ ...DRAFT, alternationBonusPct: "0,01" })
        ?.alternationBonusPct,
    ).toBe(0.0001);
  });
});

describe("the form the endpoint is handed (#26)", () => {
  it("turns the percentage on screen into the fraction the column holds", () => {
    // A "%" field taking 0,5 would be read as half a percent.
    expect(categoryInputOf(DRAFT)?.alternationBonusPct).toBe(0.5);
  });

  it("keeps a bonus to a hundredth of a percentage point, both ways", () => {
    // Both sides round on the same lattice, or a typed 12,5 comes back as 13.
    for (const [typed, fraction] of [
      ["50", 0.5],
      ["12,5", 0.125],
      ["0,1", 0.001],
      ["7,25", 0.0725],
      ["0", 0],
      // Off the lattice: every value above divides by 100 exactly.
      ["12,555", 0.1256],
    ] as const) {
      expect(
        categoryInputOf({
          ...DRAFT,
          alternationBonusPct: typed,
        })?.alternationBonusPct,
        typed,
      ).toBe(fraction);
    }
  });

  it("hands over every field the form has", () => {
    expect(categoryInputOf(DRAFT)).toEqual({
      name: "Mente",
      baseRate: 2,
      decayStep: { hours: 1, minutes: 0 },
      alternationBonusPct: 0.5,
      sortOrder: 0,
      neutral: false,
    });
  });

  it("reads an empty decay field as no decay, and not as zero (D2)", () => {
    expect(
      categoryInputOf({ ...DRAFT, decayStep: { hours: "", minutes: "" } })
        ?.decayStep,
    ).toBeNull();
  });

  it("reads an empty rate as a category that declares none (D11)", () => {
    expect(categoryInputOf({ ...DRAFT, baseRate: "" })?.baseRate).toBeNull();
  });

  it("takes the step as hours and minutes, never a fraction (#48)", () => {
    expect(
      categoryInputOf({ ...DRAFT, decayStep: { hours: "1", minutes: "30" } })
        ?.decayStep,
    ).toEqual({ hours: 1, minutes: 30 });
    expect(
      categoryInputOf({ ...DRAFT, decayStep: { hours: "1,5", minutes: "" } }),
    ).toBeNull();
    expect(
      categoryInputOf({ ...DRAFT, decayStep: { hours: "1", minutes: "60" } }),
    ).toBeNull();
  });

  it("answers nothing for a form that is not a category yet", () => {
    expect(categoryInputOf({ ...DRAFT, name: "   " })).toBeNull();
    expect(
      categoryInputOf({ ...DRAFT, decayStep: { hours: "abc", minutes: "" } }),
    ).toBeNull();
    expect(categoryInputOf({ ...DRAFT, alternationBonusPct: "" })).toBeNull();
    expect(categoryInputOf({ ...DRAFT, sortOrder: "" })).toBeNull();
  });

  it("answers nothing for a draft the endpoint would refuse", () => {
    expect(
      categoryInputOf({ ...DRAFT, decayStep: { hours: "0", minutes: "14" } }),
    ).toBeNull();
  });
});

describe("what a category says about itself in the list (#26)", () => {
  it("names the ceiling it converges on and the bonus", () => {
    expect(categorySummary(MENTE)).toBe("até 4h por dia · +50% ao alternar");
  });

  it("says a category with no decay and no bonus has neither", () => {
    expect(categorySummary(CASA)).toBe("sem desgaste · sem bônus");
  });

  it("says the step alone when there is no rate to build an asymptote from", () => {
    expect(categorySummary({ ...CASA, decayStepHours: 2 })).toBe(
      "passo de 2h · sem bônus",
    );
  });

  it("writes a fractional percentage the way the form does, with a comma", () => {
    // The card sits right above the field: "+13%" over "12,5" is two numbers for one bonus.
    expect(categorySummary({ ...MENTE, alternationBonusPct: 0.125 })).toBe(
      "até 4h por dia · +12,5% ao alternar",
    );
  });
});

describe("a neutral category in Configuração (D61)", () => {
  it("says in the list that it does not count, with no ceiling or bonus", () => {
    expect(categorySummary({ ...MENTE, neutral: true })).toBe(
      "neutra · não conta no saldo",
    );
  });

  it("says on its own page whether it counts in the balance", () => {
    const neutral = renderToStaticMarkup(
      <CategoryDetail
        activities={[]}
        initial={{ ...MENTE, neutral: true }}
        initialLocks={mocked.locks}
      />,
    );
    const counting = renderToStaticMarkup(
      <CategoryDetail
        activities={[]}
        initial={MENTE}
        initialLocks={mocked.locks}
      />,
    );

    expect(neutral).toContain("Não, neutra");
    expect(counting).not.toContain("Não, neutra");
  });

  it("hands the endpoint the switch the adult chose", () => {
    expect(categoryInputOf({ ...DRAFT, neutral: true })?.neutral).toBe(true);
    expect(categoryInputOf(DRAFT)?.neutral).toBe(false);
  });
});

describe("the screen itself (#26)", () => {
  it("says that editing changes nothing already credited, and deletes nothing", async () => {
    mocked.categories = [MENTE, CASA];

    const markup = renderToStaticMarkup(await ConfigurationPage());

    // D14, D15.
    expect(markup).toContain("Nada que já foi creditado muda");
    expect(markup).toContain("desativar não apaga");
  });

  it("draws every category with what it pays and how many activities go with it", async () => {
    mocked.categories = [MENTE, CASA];

    const markup = renderToStaticMarkup(await ConfigurationPage());

    expect(markup).toContain("Mente");
    expect(markup).toContain("até 4h por dia · +50% ao alternar");
    expect(markup).toContain("7 atividades");
    expect(markup).toContain("Casa");
    expect(markup).toContain("sem desgaste · sem bônus");
  });

  it("says which categories are switched off rather than hiding them (D14)", async () => {
    mocked.categories = [MENTE, { ...CASA, active: false }];

    const markup = renderToStaticMarkup(await ConfigurationPage());

    expect(markup).toContain("Casa · desativada");
    expect(markup).not.toContain("Mente · desativada");
  });

  it("offers to switch a category back on from its own page (D14)", () => {
    const off = renderToStaticMarkup(
      <CategoryDetail
        activities={[]}
        initial={{ ...CASA, active: false }}
        initialLocks={mocked.locks}
      />,
    );
    const on = renderToStaticMarkup(
      <CategoryDetail
        activities={[]}
        initial={MENTE}
        initialLocks={mocked.locks}
      />,
    );

    expect(off).toContain("Ativar de novo");
    expect(on).toContain("Desativar");
  });

  it("says one activity in the singular", async () => {
    mocked.categories = [{ ...CASA, activityCount: 1 }];

    const markup = renderToStaticMarkup(await ConfigurationPage());

    expect(markup).toContain("1 atividade");
    expect(markup).not.toContain("1 atividades");
  });

  it("offers a page for a category that does not exist yet", async () => {
    mocked.categories = [MENTE];

    const markup = renderToStaticMarkup(await ConfigurationPage());

    expect(markup).toContain('href="/admin/configuracao/nova"');
    expect(markup).toContain("Nova categoria");
  });

  it("asks for every number on that page", () => {
    const markup = renderToStaticMarkup(<NewCategoryForm />);

    expect(markup).toContain("A cada quantas horas cai pela metade");
    expect(markup).toContain("Bônus de alternância");
  });

  it("puts the asymptote on the page, under the fields it comes from", () => {
    const markup = renderToStaticMarkup(<NewCategoryForm />);

    // Empty step, so the readout is in its no-decay state; its states are asserted above.
    expect(markup).toContain(
      "Sem desgaste: cada hora vale o mesmo o dia inteiro.",
    );
    expect(markup.indexOf("nova-passo")).toBeLessThan(
      markup.indexOf("Sem desgaste: cada hora"),
    );
    expect(markup.indexOf("Sem desgaste: cada hora")).toBeLessThan(
      markup.indexOf("nova-bonus"),
    );
  });
});

const {
  ActivityList,
  activityInputOf,
  activitySummary,
  emptyActivity,
  minSessionWarning,
  suggestedValue,
  withCalcMode,
} = await import("./admin/configuracao/activity-list");

const { DISABLED_SURFACE_CLASS } = await import("../../ui/style");

const BOOK: ActivityRow = {
  id: 5,
  categoryId: 2,
  name: "Ler livro",
  calcMode: "duration",
  value: 2,
  maxSessionMinutes: 120,
  minSessionMinutes: 5,
  qualityGraded: false,
  repeatCooldownDays: 0,
  sortOrder: 1,
  active: true,
};

describe("a disabled activity reads as disabled in Configuração (#81, D14)", () => {
  const OFF: ActivityRow = { ...BOOK, id: 6, name: "Guardado", active: false };

  it("recedes the disabled row to the #86 floor, an active one unchanged", () => {
    // Separate renders, as the category reactivation test does, so the look is
    // tied to the disabled row and cannot have leaked onto the active one.
    const on = renderToStaticMarkup(
      <ActivityList category={MENTE} rows={[BOOK]} />,
    );
    const off = renderToStaticMarkup(
      <ActivityList category={MENTE} rows={[OFF]} />,
    );

    // It stays listed and managed here (D14), not hidden, and still a link to reactivate.
    expect(off).toContain("Guardado · desativada");
    expect(off).toContain('href="/admin/configuracao/2/6"');
    // The #86 recede, not a fade: slate-100 floor, dashed edge, no opacity.
    expect(off).toContain(DISABLED_SURFACE_CLASS);
    expect(off).not.toContain("opacity");
    // The recede is the disabled row's alone: an active-only list never shows it.
    expect(on).not.toContain("border-dashed");
    expect(on).not.toContain("bg-slate-100");
  });

  it("carries the #86 look, not a pale tone of its own", () => {
    expect(DISABLED_SURFACE_CLASS).toContain("bg-slate-100");
    expect(DISABLED_SURFACE_CLASS).toContain("border-dashed");
    expect(DISABLED_SURFACE_CLASS).not.toContain("bg-white");
    expect(DISABLED_SURFACE_CLASS).not.toContain("opacity");
  });
});

describe("the category's rate as a suggestion (#27, D11)", () => {
  it("arrives in the value field of a new duration activity, filled in", () => {
    // Mente's `base_rate` is 2,0.
    expect(emptyActivity(2).value).toBe("2");
    expect(emptyActivity(2).calcMode).toBe("duration");
  });

  it("is empty for a category that declares no rate at all", () => {
    expect(emptyActivity(null).value).toBe("");
    expect(suggestedValue(null)).toBe("");
  });

  it("is written with the comma the rest of the screen uses", () => {
    expect(suggestedValue(1.5)).toBe("1,5");
  });

  it("fills an empty field when the mode is switched to duration", () => {
    const draft = { ...emptyActivity(2), value: "" };

    expect(withCalcMode(draft, "duration", 2).value).toBe("2");
  });

  it("never overwrites a value an adult has already typed", () => {
    // D11: the suggestion is an offer, never a rule.
    const draft = { ...emptyActivity(2), value: "1,5" };

    expect(withCalcMode(draft, "duration", 2).value).toBe("1,5");
  });

  it("clears the value for a free activity, which has none of its own (D12)", () => {
    const draft = { ...emptyActivity(2), value: "2" };

    expect(withCalcMode(draft, "free", 2).value).toBe("");
  });

  it("leaves the value alone for fixed and delivery", () => {
    const draft = { ...emptyActivity(2), value: "3" };

    expect(withCalcMode(draft, "fixed", 2).value).toBe("3");
    expect(withCalcMode(draft, "delivery", 2).value).toBe("3");
  });
});

describe("the activity form the endpoint is handed (#27)", () => {
  /** Every number distinct, or `categoryId` could be swapped for the rate unnoticed. */
  const DRAFT = {
    ...emptyActivity(1.5),
    name: "Podcast",
    maxSession: { hours: "1", minutes: "30" },
    repeatCooldownDays: "4",
    sortOrder: "6",
  };

  it("hands over every field #27 lists", () => {
    expect(activityInputOf(DRAFT, 3)).toEqual({
      categoryId: 3,
      name: "Podcast",
      description: null,
      noteRequired: false,
      observationPrompt: null,
      calcMode: "duration",
      rate: 1.5,
      amount: null,
      maxSession: { hours: 1, minutes: 30 },
      minSession: { hours: 0, minutes: 5 },
      presumed: null,
      qualityGraded: false,
      repeatCooldownDays: 4,
      sortOrder: 6,
    });
  });

  it("sends no value at all for a free activity", () => {
    expect(
      activityInputOf({ ...DRAFT, calcMode: "free", value: "" }, 2),
    ).toMatchObject({ rate: null, amount: null });
  });

  it("reads an empty session limit as no limit", () => {
    expect(
      activityInputOf({ ...DRAFT, maxSession: { hours: "", minutes: "" } }, 2)
        ?.maxSession,
    ).toBeNull();
  });

  it("answers nothing for a form that is not an activity yet", () => {
    expect(activityInputOf({ ...DRAFT, name: "  " }, 2)).toBeNull();
    expect(activityInputOf({ ...DRAFT, value: "" }, 2)).toBeNull();
    expect(activityInputOf({ ...DRAFT, value: "abc" }, 2)).toBeNull();
    expect(activityInputOf({ ...DRAFT, repeatCooldownDays: "" }, 2)).toBeNull();
    expect(activityInputOf({ ...DRAFT, sortOrder: "" }, 2)).toBeNull();
  });

  it("refuses a session limit written as a decimal rather than rounding it", () => {
    expect(
      activityInputOf(
        { ...DRAFT, maxSession: { hours: "1", minutes: "30,5" } },
        2,
      ),
    ).toBeNull();
  });

  it("keeps a value priced away from the category's rate", () => {
    expect(activityInputOf({ ...DRAFT, value: "1,5" }, 2)?.rate).toBe(1.5);
  });
});

describe("what an activity says about itself in the list (#27)", () => {
  it("says the rate, the session limit and the cooldown", () => {
    expect(activitySummary(BOOK)).toBe(
      "2,00 por hora · mínimo de 5 min · até 2h por sessão",
    );
  });

  it("says a fixed value is fixed", () => {
    expect(
      activitySummary({
        ...BOOK,
        calcMode: "fixed",
        value: 3,
        maxSessionMinutes: null,
      }),
    ).toBe("3h fixas");
  });

  it("says a delivery is multiplied by the grade", () => {
    expect(
      activitySummary({
        ...BOOK,
        calcMode: "delivery",
        value: 3,
        maxSessionMinutes: null,
        qualityGraded: true,
        repeatCooldownDays: 7,
      }),
    ).toBe("3h × nota · repete a cada 7 dias");
  });

  it("says a free activity has its value typed at launch (D11, D12)", () => {
    expect(
      activitySummary({
        ...BOOK,
        calcMode: "free",
        value: null,
        maxSessionMinutes: null,
      }),
    ).toBe("valor digitado no lançamento");
  });

  it("says one day of cooldown in the singular", () => {
    expect(
      activitySummary({
        ...BOOK,
        maxSessionMinutes: null,
        repeatCooldownDays: 1,
      }),
    ).toBe("2,00 por hora · mínimo de 5 min · repete a cada 1 dia");
  });
});

describe("the activities are reachable from the category (#27, #41)", () => {
  it("opens each category's page from its card", async () => {
    mocked.categories = [MENTE, CASA];

    const markup = renderToStaticMarkup(await ConfigurationPage());

    expect(markup).toContain('href="/admin/configuracao/2"');
    expect(markup).toContain('href="/admin/configuracao/6"');
  });

  it("opens each activity's page from the category's", () => {
    const markup = renderToStaticMarkup(
      <CategoryDetail
        activities={[BOOK]}
        initial={MENTE}
        initialLocks={mocked.locks}
      />,
    );

    expect(markup).toContain('href="/admin/configuracao/2/5"');
    expect(markup).toContain("Ler livro");
  });
});

describe("the floor an adult types (D44)", () => {
  const TIMED = {
    ...emptyActivity(2),
    name: "Ler livro",
    maxSession: { hours: "2", minutes: "" },
  };

  it("keeps Save dead, and says why, when the floor passes the limit", () => {
    const draft = { ...TIMED, minSession: { hours: "2", minutes: "30" } };

    expect(activityInputOf(draft, 3)).toBeNull();
    expect(minSessionWarning(draft)).toContain("não pode passar do limite");
  });

  it("keeps Save dead on a floor of zero", () => {
    const draft = { ...TIMED, minSession: { hours: "0", minutes: "" } };

    expect(activityInputOf(draft, 3)).toBeNull();
    expect(minSessionWarning(draft)).toContain("de 1 minuto para cima");
  });

  it("starts a new activity at five minutes, with nothing to warn about", () => {
    expect(activityInputOf(TIMED, 3)?.minSession).toEqual({
      hours: 0,
      minutes: 5,
    });
    expect(minSessionWarning(TIMED)).toBeNull();
  });
});
