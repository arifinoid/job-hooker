/**
 * Guard for the translation catalog (JH-046).
 *
 * The web app has no test runner, but `scripts/` can import a plain module
 * from the web app, so the catalog logic is checked in CI (CI runs
 * `bun test scripts/`).
 *
 * The test has three parts:
 *
 * - the unit part checks the pure logic of `apps/web/src/i18n/catalog.ts`: the
 *   lookup, the English fallback, the interpolation, the plural form, the
 *   storage handling, and the locale-aware formatters;
 * - the static part walks the web sources and proves that every key the UI
 *   asks for really exists in both catalogs, that both catalogs carry the
 *   same keys with the same placeholders, and that no catalog key is left
 *   behind unused;
 * - the English part walks the web sources with the TypeScript parser and
 *   reports the user-visible text that was left in English instead of being
 *   put in the catalog.
 */
import { describe, expect, it } from "bun:test";
import { readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import ts from "typescript";
import {
  CATALOGS,
  DEFAULT_LOCALE,
  EN,
  ID,
  LOCALES,
  LOCALE_STORAGE_KEY,
  detectLocale,
  formatDate,
  formatNumber,
  formatRelative,
  interpolate,
  isLocale,
  placeholders,
  pluralForm,
  readStoredLocale,
  resolveLocale,
  translate,
  writeStoredLocale,
  type LocaleStorage,
} from "../apps/web/src/i18n/catalog.ts";

const ROOT = resolve(import.meta.dir, "..");
const WEB_SRC = join(ROOT, "apps", "web", "src");

/** The namespaces the catalogs use. A literal that starts with one is a key. */
const NAMESPACES = [
  "common.",
  "nav.",
  "theme.",
  "dashboard.",
  "jobs.",
  "shortlist.",
  "applyRun.",
  "applications.",
  "insights.",
  "variant.",
  "cv.",
  "settings.",
  "privacy.",
  "applyReview.",
  "tour.",
];

/** The keys the code builds at runtime, and where the values come from. */
const DYNAMIC_FAMILIES: { prefix: string; file: string; constName: string }[] = [
  { prefix: "jobs.seniority.", file: "pages/jobs.tsx", constName: "SENIORITY_LEVELS" },
  { prefix: "applications.status.", file: "pages/applications.tsx", constName: "STATUS_VALUES" },
  { prefix: "insights.since.", file: "pages/insights.tsx", constName: "SINCE_OPTIONS" },
];

/** Every source file of the web app. */
function webFiles(dir: string): string[] {
  const found: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      found.push(...webFiles(path));
      continue;
    }
    if (!entry.name.endsWith(".ts") && !entry.name.endsWith(".tsx")) continue;
    found.push(path);
  }
  return found;
}

const WEB_FILES = webFiles(WEB_SRC);

/** A string literal of a source, with where it is. */
interface Literal {
  text: string;
  file: string;
  line: number;
}

/** Walk a source file and collect every string literal in it. */
function stringLiterals(file: string, source: string): Literal[] {
  const found: Literal[] = [];
  const parsed = ts.createSourceFile(
    file,
    source,
    ts.ScriptTarget.Latest,
    true,
    file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );
  const visit = (node: ts.Node) => {
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
      found.push({
        text: node.text,
        file,
        line: parsed.getLineAndCharacterOfPosition(node.getStart()).line + 1,
      });
    }
    ts.forEachChild(node, visit);
  };
  visit(parsed);
  return found;
}

/** Every string literal of the web app. */
const WEB_LITERALS: Literal[] = WEB_FILES.flatMap((file) =>
  stringLiterals(file, readFileSync(file, "utf8")),
);

/** The catalog keys the sources mention, by literal. */
const REFERENCED_KEYS = new Set(
  WEB_LITERALS.filter((literal) =>
    NAMESPACES.some((namespace) => literal.text.startsWith(namespace)),
  ).map((literal) => literal.text),
);

/** The values of a `const NAME = [...]` array in a web source. */
function arrayValues(file: string, constName: string): string[] {
  const source = readFileSync(join(WEB_SRC, file), "utf8");
  const match = new RegExp(`const ${constName} = \\[([^\\]]*)\\]`).exec(source);
  if (!match) return [];
  return [...(match[1] ?? "").matchAll(/'([^']+)'/g)].map((found) => found[1] ?? "");
}

/** The texts of a catalog entry, for the plural forms. */
function forms(value: unknown): string[] {
  if (typeof value === "string") return [value];
  if (value && typeof value === "object") return Object.values(value as Record<string, string>);
  return [];
}

/** The text of a catalog entry, as a plain string. */
function catalogText(catalog: Record<string, unknown>, key: string): string {
  const value = catalog[key];
  if (typeof value === "string") return value;
  if (value && typeof value === "object") {
    const other = (value as Record<string, string>).other;
    return other ?? "";
  }
  return "";
}

/** A storage that behaves like localStorage, without a browser. */
function fakeStorage(): LocaleStorage & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => {
      data.set(key, value);
    },
  };
}

/** A storage that throws, like a browser in private mode. */
const brokenStorage: LocaleStorage = {
  getItem: () => {
    throw new Error("storage is blocked");
  },
  setItem: () => {
    throw new Error("storage is blocked");
  },
};

describe("the locale", () => {
  it("knows the locales it ships with", () => {
    expect(LOCALES).toEqual(["en", "id"]);
    expect(DEFAULT_LOCALE).toBe("en");
    expect(isLocale("id")).toBe(true);
    expect(isLocale("fr")).toBe(false);
  });

  it("falls back to English for a locale it does not know", () => {
    expect(resolveLocale("id")).toBe("id");
    expect(resolveLocale("fr")).toBe("en");
    expect(resolveLocale(null)).toBe("en");
    expect(resolveLocale(undefined)).toBe("en");
  });

  it("detects the locale from the browser language", () => {
    expect(detectLocale("id-ID")).toBe("id");
    expect(detectLocale("id")).toBe("id");
    // `in` is the old code for Indonesian; some browsers still send it.
    expect(detectLocale("in-ID")).toBe("id");
    expect(detectLocale("en-GB")).toBe("en");
    expect(detectLocale("fr-FR")).toBe("en");
    expect(detectLocale(null)).toBe("en");
  });
});

describe("the catalog", () => {
  it("has the same keys in every locale", () => {
    expect(Object.keys(ID).sort()).toEqual(Object.keys(EN).sort());
  });

  it("has no blank text", () => {
    for (const [locale, catalog] of Object.entries(CATALOGS)) {
      for (const [key, value] of Object.entries(catalog)) {
        for (const text of forms(value)) {
          expect(text.trim().length, `${locale}:${key} is blank`).toBeGreaterThan(0);
        }
      }
    }
  });

  it("uses the same placeholders in every locale", () => {
    for (const key of Object.keys(EN)) {
      const english = forms(EN[key]);
      const indonesian = forms(ID[key]);
      expect(indonesian.length, `${key} has a different number of forms`).toBe(english.length);
      for (let index = 0; index < english.length; index += 1) {
        expect(
          placeholders(indonesian[index] ?? "").sort(),
          `${key} uses other placeholders in Indonesian`,
        ).toEqual(placeholders(english[index] ?? "").sort());
      }
    }
  });

  it("is actually translated", () => {
    const same = Object.keys(EN).filter((key) => EN[key] === ID[key]);
    // A handful of entries read the same in both languages ("PostgreSQL +
    // pgvector", "IDR"). Most of them do not.
    expect(same.length).toBeLessThan(Object.keys(EN).length / 2);
  });
});

describe("the lookup", () => {
  it("finds the text of a key", () => {
    expect(translate("en", "nav.dashboard")).toBe("Dashboard");
    expect(translate("id", "nav.dashboard")).toBe(catalogText(ID, "nav.dashboard"));
    expect(translate("id", "nav.dashboard")).not.toBe("");
  });

  it("falls back to English when a key is missing in the locale", () => {
    const key = "nav.privacy";
    const saved = ID[key];
    delete (ID as Record<string, unknown>)[key];
    try {
      expect(translate("id", key)).toBe(catalogText(EN, key));
    } finally {
      (ID as Record<string, unknown>)[key] = saved;
    }
  });

  it("never shows a blank label", () => {
    expect(translate("en", "does.not.exist")).toBe("does.not.exist");
    expect(translate("en", "does.not.exist", "Fallback text")).toBe("Fallback text");
    expect(translate("en", "does.not.exist", undefined, "Fallback text")).toBe("Fallback text");
  });

  it("uses the fallback the caller gave as a string", () => {
    expect(translate("en", "does.not.exist", "Applied")).toBe("Applied");
  });

  it("picks the plural form of the count", () => {
    expect(translate("en", "jobs.resultCount", { count: 1 })).toContain("1 job,");
    expect(translate("en", "jobs.resultCount", { count: 3 })).toContain("3 jobs,");
  });

  it("puts the values into the placeholders", () => {
    expect(interpolate("{count} jobs", { count: 3 })).toBe("3 jobs");
    // A placeholder without a value is left alone: it is a bug in the caller.
    expect(interpolate("{count} jobs", {})).toBe("{count} jobs");
    expect(placeholders("{a} and {b} and {a}")).toEqual(["a", "b"]);
  });

  it("knows the two plural forms", () => {
    expect(pluralForm(1)).toBe("one");
    expect(pluralForm(0)).toBe("other");
    expect(pluralForm(2)).toBe("other");
  });
});

describe("the locale storage", () => {
  it("remembers the chosen locale", () => {
    const storage = fakeStorage();
    writeStoredLocale(storage, "id");
    expect(storage.data.get(LOCALE_STORAGE_KEY)).toBe("id");
    expect(readStoredLocale(storage)).toBe("id");
  });

  it("ignores a stored value it does not know", () => {
    const storage = fakeStorage();
    writeStoredLocale(storage, "fr" as never);
    expect(readStoredLocale(storage)).toBe(null);
  });

  it("survives a storage that throws", () => {
    expect(() => writeStoredLocale(brokenStorage, "id")).not.toThrow();
    expect(readStoredLocale(brokenStorage)).toBe(null);
  });

  it("survives a missing storage", () => {
    expect(readStoredLocale(null)).toBe(null);
    expect(() => writeStoredLocale(null, "id")).not.toThrow();
  });
});

describe("the locale-aware formatters", () => {
  it("writes the numbers the way the locale does", () => {
    expect(formatNumber("en", 1234567.89)).toBe("1,234,567.89");
    expect(formatNumber("id", 1234567.89)).toBe("1.234.567,89");
  });

  it("writes the dates the way the locale does", () => {
    const date = new Date("2026-10-22T10:00:00Z");
    expect(formatDate("en", date)).not.toBe("");
    expect(formatDate("id", date)).not.toBe("");
    expect(formatDate("en", "not a date")).toBe("");
  });

  it("writes the relative times in the words of the locale", () => {
    const twoDaysAgo = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000);
    expect(formatRelative("en", twoDaysAgo)).toContain("day");
    expect(formatRelative("id", twoDaysAgo)).toContain("hari");
  });
});

describe("the keys the UI asks for", () => {
  it("exist in the catalog", () => {
    const missing = [...REFERENCED_KEYS].filter((key) => !(key in EN));
    expect(missing, `keys that are not in the catalog: ${missing.join(", ")}`).toEqual([]);
  });

  it("cover the keys the code builds at runtime", () => {
    const missing: string[] = [];
    for (const family of DYNAMIC_FAMILIES) {
      const values = arrayValues(family.file, family.constName);
      expect(values.length, `${family.constName} was not found in ${family.file}`).toBeGreaterThan(0);
      for (const value of values) {
        const key = `${family.prefix}${value}`;
        if (!(key in EN)) missing.push(key);
      }
    }
    expect(missing, `dynamic keys that are not in the catalog: ${missing.join(", ")}`).toEqual([]);
  });

  it("leave no catalog key unused", () => {
    const used = new Set(REFERENCED_KEYS);
    for (const family of DYNAMIC_FAMILIES) {
      for (const value of arrayValues(family.file, family.constName)) {
        used.add(`${family.prefix}${value}`);
      }
    }
    const orphans = Object.keys(EN).filter((key) => !used.has(key));
    expect(orphans, `catalog keys nobody uses: ${orphans.join(", ")}`).toEqual([]);
  });
});

describe("the locale switcher", () => {
  const settings = readFileSync(join(WEB_SRC, "pages", "settings.tsx"), "utf8");
  const provider = readFileSync(join(WEB_SRC, "i18n", "provider.tsx"), "utf8");
  const main = readFileSync(join(WEB_SRC, "main.tsx"), "utf8");

  it("is on the settings page", () => {
    expect(settings).toContain("setLocale");
    expect(settings).toContain("settings.locale.en");
    expect(settings).toContain("settings.locale.id");
  });

  it("remembers the choice in localStorage", () => {
    const catalog = readFileSync(join(WEB_SRC, "i18n", "catalog.ts"), "utf8");
    expect(provider).toContain("readStoredLocale");
    expect(provider).toContain("writeStoredLocale");
    expect(catalog).toContain(`'${LOCALE_STORAGE_KEY}'`);
  });

  it("sits above the router, so every page is translated", () => {
    expect(main).toContain("<LocaleProvider>");
    expect(main.indexOf("<LocaleProvider>")).toBeLessThan(main.indexOf("<BrowserRouter>"));
  });
});

describe("the text that is still in English", () => {
  /** The text that stays English on purpose: names, formats, and product terms. */
  const ALLOWED = new Set([
    "PDF",
    "DOCX",
    "JSON",
    "TXT",
    "URL",
    "API",
    "ID",
    "LLM",
    "CV",
    "ATS",
    "HTTP",
    "IDR",
    "PostgreSQL",
    "pgvector",
    "Redis",
    "Docker",
    "Job Hooker",
    "pgdata (persistent)",
    "pgvector/pgvector:pg17",
    "redis:7-alpine",
    "postgres://postgres:***@db:5432/jobhooker",
    "redis://redis:6379",
    "DATABASE_URL",
    "REDIS_URL",
  ]);

  /** The attributes whose value the user reads. */
  const TRANSLATED_ATTRIBUTES = new Set(["title", "placeholder", "aria-label", "alt", "label"]);

  /** Whether a piece of text is an English sentence the user reads. */
  function isEnglishText(text: string): boolean {
    if (!text) return false;
    if (ALLOWED.has(text)) return false;
    // A command line is not prose: the user copies it as it is.
    if (text.includes("--")) return false;
    const words = text.match(/[A-Za-z][A-Za-z'-]*/g) ?? [];
    if (words.length === 0) return false;
    return words.some((word) => word.length >= 2);
  }

  /** The user-visible text that was left in English, with where it is. */
  function hardcodedEnglish(): string[] {
    const findings: string[] = [];
    for (const file of WEB_FILES) {
      const relative = file.slice(WEB_SRC.length + 1);
      // The catalog itself holds the English text on purpose, and the design
      // system primitives are not part of the product copy.
      if (relative.startsWith("i18n/")) continue;
      if (relative.startsWith("components/ui/")) continue;
      if (!relative.startsWith("pages/") && !relative.startsWith("components/")) continue;

      const source = readFileSync(file, "utf8");
      const parsed = ts.createSourceFile(
        file,
        source,
        ts.ScriptTarget.Latest,
        true,
        file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
      );
      const at = (node: ts.Node) =>
        parsed.getLineAndCharacterOfPosition(node.getStart()).line + 1;

      const visit = (node: ts.Node) => {
        if (ts.isJsxText(node)) {
          const text = node.text.trim();
          if (isEnglishText(text)) findings.push(`${relative}:${at(node)} ${text}`);
        }
        if (
          ts.isJsxAttribute(node) &&
          node.initializer &&
          ts.isStringLiteral(node.initializer) &&
          TRANSLATED_ATTRIBUTES.has(node.name.getText(parsed))
        ) {
          const text = node.initializer.text.trim();
          if (isEnglishText(text)) findings.push(`${relative}:${at(node)} ${text}`);
        }
        if (
          ts.isCallExpression(node) &&
          ts.isIdentifier(node.expression) &&
          node.expression.text === "toast"
        ) {
          const argument = node.arguments[0];
          if (argument && ts.isObjectLiteralExpression(argument)) {
            for (const property of argument.properties) {
              if (
                ts.isPropertyAssignment(property) &&
                ts.isIdentifier(property.name) &&
                (property.name.text === "title" || property.name.text === "description") &&
                ts.isStringLiteral(property.initializer)
              ) {
                const text = property.initializer.text.trim();
                if (isEnglishText(text)) findings.push(`${relative}:${at(node)} ${text}`);
              }
            }
          }
        }
        ts.forEachChild(node, visit);
      };
      visit(parsed);
    }
    return findings;
  }

  it("is all in the catalog", () => {
    const findings = hardcodedEnglish();
    expect(findings, `text left in English:\n${findings.join("\n")}`).toEqual([]);
  });
});
