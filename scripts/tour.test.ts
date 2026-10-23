/**
 * Guard for the onboarding tour (JH-045).
 *
 * The tour is a list of steps, and every step points at an element in the UI
 * by its `data-tour` attribute. A step that points at an element nobody
 * renders is a dead step: the user gets a card in the middle of the screen
 * that says "click this button" and there is no button.
 *
 * The unit part checks the pure logic (the step list, the storage handling,
 * the tooltip placement) without a browser. The static part walks the web
 * sources and proves that every target of every step really exists, that
 * every route is a real route, and that the tour never blocks the page.
 */
import { describe, expect, it } from "bun:test";
import { readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import {
  TOUR_STEPS,
  TOUR_STORAGE_KEY,
  clearTourStatus,
  isLastStep,
  nextStepIndex,
  previousStepIndex,
  readTourStatus,
  shouldAutoStart,
  tourPlacement,
  tourTooltipStyle,
  writeTourStatus,
  type TourStorage,
} from "../apps/web/src/components/tour/tour-steps.ts";
import { EN, translate } from "../apps/web/src/i18n/catalog.ts";

const ROOT = resolve(import.meta.dir, "..");
const WEB_SRC = join(ROOT, "apps", "web", "src");

/** A storage that behaves like localStorage, without a browser. */
function fakeStorage(): TourStorage & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => {
      data.set(key, value);
    },
    removeItem: (key) => {
      data.delete(key);
    },
  };
}

/** A storage that throws, like a browser in private mode. */
const brokenStorage: TourStorage = {
  getItem: () => {
    throw new Error("storage is blocked");
  },
  setItem: () => {
    throw new Error("storage is blocked");
  },
  removeItem: () => {
    throw new Error("storage is blocked");
  },
};

/** Every source file of the web app. */
function webSources(dir: string): string[] {
  const found: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      found.push(...webSources(path));
      continue;
    }
    if (!entry.name.endsWith(".ts") && !entry.name.endsWith(".tsx")) continue;
    found.push(path);
  }
  return found;
}

const WEB_FILES = webSources(WEB_SRC);
const WEB_SOURCE = WEB_FILES.map((file) => readFileSync(file, "utf8")).join("\n");
const APP_ROUTES = readFileSync(join(WEB_SRC, "App.tsx"), "utf8");
const MAIN = readFileSync(join(WEB_SRC, "main.tsx"), "utf8");
const OVERLAY = readFileSync(join(WEB_SRC, "components", "tour", "tour-overlay.tsx"), "utf8");

describe("tour steps", () => {
  it("has steps that walk the whole flow", () => {
    expect(TOUR_STEPS.length).toBeGreaterThanOrEqual(5);
    const ids = TOUR_STEPS.map((step) => step.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const step of TOUR_STEPS) {
      // The text of a step lives in the catalog: the step list stays a plain
      // module, and the overlay resolves the key with the active locale.
      expect(EN[step.titleKey], `no text for ${step.titleKey}`).toBeDefined();
      expect(EN[step.bodyKey], `no text for ${step.bodyKey}`).toBeDefined();
      expect(translate("en", step.titleKey).length).toBeGreaterThan(0);
      expect(translate("en", step.bodyKey).length).toBeGreaterThan(20);
      expect(step.route.startsWith("/")).toBe(true);
      expect(step.target.length).toBeGreaterThan(0);
    }
  });

  it("covers upload, search, tailor, download, apply, and tracking", () => {
    const targets = TOUR_STEPS.map((step) => step.target);
    expect(targets).toContain("cv-master");
    expect(targets).toContain("jobs-search");
    expect(targets).toContain("jobs-tailor");
    expect(targets).toContain("jobs-download");
    expect(targets).toContain("jobs-apply");
    expect(targets).toContain("applications");
  });

  it("points at elements the UI really renders", () => {
    for (const step of TOUR_STEPS) {
      expect(WEB_SOURCE).toContain(`data-tour="${step.target}"`);
    }
  });

  it("points at routes the router really has", () => {
    for (const step of TOUR_STEPS) {
      const path = step.route.replace(/^\//, "");
      expect(APP_ROUTES).toContain(`path="${path}"`);
    }
  });
});

describe("tour navigation", () => {
  it("walks forward and backward without leaving the list", () => {
    expect(nextStepIndex(0, 6)).toBe(1);
    expect(nextStepIndex(5, 6)).toBe(5);
    expect(previousStepIndex(0)).toBe(0);
    expect(previousStepIndex(3)).toBe(2);
  });

  it("knows the last step", () => {
    expect(isLastStep(4, 6)).toBe(false);
    expect(isLastStep(5, 6)).toBe(true);
    expect(isLastStep(0, 0)).toBe(false);
  });
});

describe("tour storage", () => {
  it("starts on its own until the tour ran", () => {
    const storage = fakeStorage();
    expect(shouldAutoStart(storage)).toBe(true);
    writeTourStatus(storage, "completed");
    expect(readTourStatus(storage)).toBe("completed");
    expect(shouldAutoStart(storage)).toBe(false);
  });

  it("does not start again after a skip", () => {
    const storage = fakeStorage();
    writeTourStatus(storage, "skipped");
    expect(readTourStatus(storage)).toBe("skipped");
    expect(shouldAutoStart(storage)).toBe(false);
  });

  it("can be replayed", () => {
    const storage = fakeStorage();
    writeTourStatus(storage, "completed");
    clearTourStatus(storage);
    expect(storage.data.has(TOUR_STORAGE_KEY)).toBe(false);
    expect(shouldAutoStart(storage)).toBe(true);
  });

  it("survives a storage that throws", () => {
    expect(() => writeTourStatus(brokenStorage, "completed")).not.toThrow();
    expect(() => clearTourStatus(brokenStorage)).not.toThrow();
    expect(readTourStatus(brokenStorage)).toBe(null);
    expect(shouldAutoStart(brokenStorage)).toBe(true);
  });

  it("survives a missing storage", () => {
    expect(readTourStatus(null)).toBe(null);
    expect(shouldAutoStart(undefined)).toBe(true);
  });
});

describe("tour placement", () => {
  const target = { top: 300, left: 100, width: 200, height: 40 };

  it("centers the card when the target is gone", () => {
    expect(tourPlacement(null, 1280, 800)).toBe("center");
  });

  it("puts the card under the target when there is room", () => {
    expect(tourPlacement(target, 1280, 800)).toBe("bottom");
  });

  it("puts the card over the target when there is no room below", () => {
    expect(tourPlacement({ top: 700, left: 10, width: 100, height: 40 }, 1280, 800)).toBe("top");
  });

  it("uses a sheet on a narrow screen", () => {
    expect(tourPlacement(target, 390, 844)).toBe("sheet");
  });

  it("keeps the card on the screen", () => {
    const style = tourTooltipStyle("bottom", { top: 10, left: 0, width: 300, height: 20 }, 360, 800);
    expect(style.left).toBeGreaterThanOrEqual(0);
    expect(style.left! + style.width).toBeLessThanOrEqual(360);
  });

  it("centers the card when there is no target", () => {
    const style = tourTooltipStyle("center", null, 1280, 800);
    expect(style.transform).toBe("translate(-50%, -50%)");
    expect(style.top).toBe(400);
  });
});

describe("tour wiring", () => {
  it("is mounted above the pages", () => {
    expect(MAIN).toContain("<TourProvider>");
    expect(MAIN.indexOf("<TourProvider>")).toBeLessThan(MAIN.indexOf("<App />"));
  });

  it("can be replayed from the settings page", () => {
    const settings = readFileSync(join(WEB_SRC, "pages", "settings.tsx"), "utf8");
    expect(settings).toContain("useTour");
    expect(settings).toContain("settings.quick.startTour");
  });

  it("never blocks the page while it is open", () => {
    // The spotlight is drawn with `pointer-events: none`, so the user can keep
    // using the app. A skip removes the overlay altogether.
    expect(OVERLAY).toContain("pointer-events-none");
  });
});
