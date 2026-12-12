import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { openDatabase } from "../src/db/client";
import { migrateDatabase } from "../src/db/migrate";
import { seedWithTestUsers } from "../src/db/test-users";
import { ACCENT_HEX, SURFACE_HEX } from "../src/ui/style";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const template = readFileSync(
  join(root, "scripts", "usage-card.template.html"),
  "utf8",
);

function templateColor(token: string): string | undefined {
  return template.match(new RegExp(`--${token}: (#[0-9a-f]{6});`))?.[1];
}

describe("usage card template", () => {
  // The card cannot import style.ts; this keeps its literals from drifting (D42, #131).
  it("uses the D42 accent and floor", () => {
    expect(templateColor("accent")).toBe(ACCENT_HEX);
    expect(templateColor("floor")).toBe(SURFACE_HEX);
  });

  it("uses the red measured in docs/design.md", () => {
    const design = readFileSync(join(root, "docs", "design.md"), "utf8");
    const red = design.match(/`red-700` \(`(#[0-9a-f]{6})`\)/)?.[1];

    expect(red).toBeDefined();
    expect(templateColor("alert")).toBe(red);
  });
});

describe("pnpm usage:audit", () => {
  let dir: string;
  let databasePath: string;

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), "kst-usage-audit-"));
    databasePath = join(dir, "kids.db");
    migrateDatabase(databasePath);
    const connection = openDatabase(databasePath);
    try {
      seedWithTestUsers(connection);
      connection.sqlite.exec(`
        insert into ledger (user_id, kind, hours, occurred_on, destination, created_by)
        select k.id, r.kind, r.hours, r.day, r.destination, a.id
        from users k, users a, (
          select 'earn' as kind, 5.0 as hours, '2026-01-10' as day, null as destination
          union all select 'spend', 1.0, '2026-01-10', 'ZAP'
          union all select 'spend', 0.5, '2026-01-11', 'Zap'
          union all select 'refund', 0.5, '2026-01-11', null
        ) r
        where k.username = 'kid1' and a.username = 'admin1';
        insert into ledger (user_id, kind, hours, occurred_on, destination, created_by, voided_at)
        select k.id, 'spend', 2.0, '2026-01-10', 'Insta', k.id, 1
        from users k where k.username = 'kid1';
        insert into ledger (user_id, kind, hours, occurred_on, destination, created_by, voided_at)
        select k.id, 'spend', r.hours, r.day, r.destination, a.id, r.voided
        from users k, users a, (
          select 1.0 as hours, '2026-02-01' as day, 'Instagram' as destination, null as voided
          union all select 0.5, '2026-02-02', 'Whats', null
          union all select 1.0, '2026-02-11', ' insta story', null
          union all select 5.0, '2026-02-10', 'Tv', null
          union all select 5.0, '2026-02-10', 'Xbox', null
          union all select 2.0, '2026-02-10', 'Zap', 1
          union all select 1.0, '2026-02-20', 'Zap de ontem', null
          union all select 0.5, '2026-02-21', 'Zap de ontem', null
          union all select 0.25, '2026-02-22', 'zap DE ONTEM', null
          union all select 0.7, '2026-02-26', 'Insta', null
          union all select 0.1, '2026-02-26', 'Insta', null
        ) r
        where k.username = 'kid2' and a.username = 'admin1';
      `);
    } finally {
      connection.sqlite.close();
    }
  });

  afterAll(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  function run(args: string[]) {
    return spawnSync("node", ["scripts/usage-audit.mjs", ...args], {
      cwd: root,
      env: { ...process.env, DATABASE_PATH: databasePath },
      encoding: "utf8",
    });
  }

  const fileHash = () =>
    createHash("sha256").update(readFileSync(databasePath)).digest("hex");

  it("prints declared spend per destination and the balance, skipping voided rows", () => {
    const result = run(["--kid", "KID1", "--since", "2026-01-10"]);

    expect(result.status).toBe(0);
    expect(result.stdout).toContain("2026-01-10  5h        zap 1h");
    expect(result.stdout).toMatch(/ {2}zap +1h30\n/);
    expect(result.stdout).not.toContain("insta");
    expect(result.stdout).toContain("saldo atual:     4h\n");
  });

  function card(name: string, days: Record<string, object>) {
    const familyLink = join(dir, `${name}.json`);
    const out = join(dir, `${name}.html`);
    writeFileSync(familyLink, JSON.stringify({ days }));
    const result = run([
      "--kid",
      "kid2",
      "--familylink",
      familyLink,
      "--out",
      out,
    ]);
    return { result, card: readFileSync(out, "utf8") };
  }

  const appSection = (html: string, label: string) =>
    html.match(new RegExp(`<h2>${label}</h2>[\\s\\S]*?</section>`))?.[0] ?? "";

  it("carries unused minutes forward without flagging the later day", () => {
    const { result, card: html } = card("carry", {
      "2026-02-01": { whatsapp: 30, instagram: 20, chrome: 300 },
      "2026-02-02": { whatsapp: 90, instagram: 40 },
    });

    expect(result.status).toBe(0);
    // WhatsApp: 2 × 1h free + `Whats` 30 min; day 2 has 30 + 1h + 30 min.
    expect(result.stdout).toContain(
      "WhatsApp: permitido 2h30, usou 2h — em dia no total",
    );
    expect(result.stdout).toContain("  2026-02-02  2h        1h30\n");
    expect(html).not.toContain("usou antes de pedir");
    expect(html).toContain('<span class="num ok">0</span>');
    expect(html).toContain("Ficou dentro do combinado.");
  });

  it("flags a day used before asking when the window total is within allowance", () => {
    const { result, card: html } = card("early", {
      "2026-02-10": { whatsapp: 100, instagram: 60 },
      "2026-02-11": { whatsapp: 20, instagram: 0 },
    });

    expect(result.status).toBe(0);
    // A later surplus never pays an earlier day.
    expect(result.stdout).toContain(
      "  2026-02-10  1h        1h40      usou antes de pedir: 40 min\n",
    );
    expect(appSection(html, "WhatsApp")).toContain(
      '<span class="badge ok">em dia</span>',
    );
    expect(appSection(html, "WhatsApp")).toContain(
      "<li>2026-02-10 · 40 min</li>",
    );
    // ` insta story` counts as Instagram; `Tv`, `Xbox` and the voided `Zap` count nowhere.
    expect(appSection(html, "Instagram")).toContain("<li>2026-02-10 · 1h</li>");
    expect(html).toContain('<span class="num ok">0</span>');
    expect(html).toContain("Usou antes de pedir em WhatsApp, Instagram.");
  });

  it("lets a `de ontem` spend pay the previous day, in or past the window, never before it", () => {
    const { result, card: html } = card("yesterday", {
      "2026-02-20": { whatsapp: 90 },
      "2026-02-21": { whatsapp: 60 },
    });

    expect(result.status).toBe(0);
    // The 1h dated on the first day pays 2026-02-19, outside the window.
    expect(result.stdout).toContain(
      "WhatsApp: permitido 2h45, usou 2h30 — em dia no total",
    );
    expect(result.stdout).toContain("  2026-02-20  1h30      1h30\n");
    expect(html).not.toContain("usou antes de pedir");
  });

  it("still walks the days when float hours close the total to the minute", () => {
    // 0.7 h + 0.1 h is 47.999… min in binary floating point.
    const { card: html } = card("float", {
      "2026-02-25": { instagram: 48 },
      "2026-02-26": { instagram: 0 },
    });

    expect(appSection(html, "Instagram")).toContain(
      '<span class="badge ok">em dia</span>',
    );
    expect(appSection(html, "Instagram")).toContain(
      "<li>2026-02-25 · 48 min</li>",
    );
  });

  it("applies the free WhatsApp hour and leaves Chrome out of the count", () => {
    const familyLink = join(dir, "family-link.json");
    const out = join(dir, "card.html");
    writeFileSync(
      familyLink,
      JSON.stringify({
        device: "SM-TEST",
        days: {
          "2026-01-10": { whatsapp: 172, instagram: 20, chrome: 28, tv: 90 },
          "2026-01-11": { whatsapp: 50 },
        },
      }),
    );

    const result = run([
      "--kid",
      "kid1",
      "--familylink",
      familyLink,
      "--out",
      out,
    ]);
    const card = readFileSync(out, "utf8");

    expect(result.status).toBe(0);
    // WhatsApp: 2 × 1h free + 1h30 declared = 3h30 allowed, 3h42 used.
    expect(card).toMatch(
      /WhatsApp<\/h2><span class="badge over">\+12 min<\/span>[\s\S]*?<b>3h30<\/b>[\s\S]*?<b>3h42<\/b>/,
    );
    // Over in total, so no day-by-day walk.
    expect(card).not.toContain("usou antes de pedir");
    expect(result.stdout).toContain(
      "WhatsApp: permitido 3h30, usou 3h42 — passou +12 min\n\nInstagram",
    );
    expect(card).toMatch(
      /Chrome<\/h2><span>só informativo<\/span>[\s\S]*?<b>28 min<\/b>/,
    );
    expect(result.stdout).toContain("Chrome (informativo): usou 28 min");
    // WhatsApp 12 min + Instagram 20 min; Chrome's 28 min stay out.
    expect(card).toContain('<span class="num over">+32 min</span>');
    expect(card).toContain("SM-TEST");
    expect(card).not.toMatch(/__[A-Z_]+__/);
  });

  it("refuses a Family Link day that is not YYYY-MM-DD", () => {
    const familyLink = join(dir, "bad-day.json");
    writeFileSync(
      familyLink,
      JSON.stringify({ days: { "2026-1-10": { whatsapp: 60 } } }),
    );

    const result = run([
      "--kid",
      "kid1",
      "--familylink",
      familyLink,
      "--out",
      join(dir, "never.html"),
    ]);

    expect(result.status).toBe(1);
    expect(result.stderr).toContain('"2026-1-10" must be YYYY-MM-DD');
    expect(existsSync(join(dir, "never.html"))).toBe(false);
  });

  // The production path in docs/usage-audit.md: the script arrives on stdin.
  it("runs from stdin as an ES module", () => {
    const result = spawnSync(
      "node",
      ["--input-type=module", "-", "--kid", "kid1", "--since", "2026-01-10"],
      {
        cwd: root,
        env: { ...process.env, DATABASE_PATH: databasePath },
        input: readFileSync(join(root, "scripts", "usage-audit.mjs")),
        encoding: "utf8",
      },
    );

    expect(result.status).toBe(0);
    expect(result.stdout).toContain("saldo atual:     4h\n");
  });

  it("never writes to the database", () => {
    const before = fileHash();

    run(["--kid", "kid1", "--since", "2026-01-10"]);

    expect(fileHash()).toBe(before);
  });
});
