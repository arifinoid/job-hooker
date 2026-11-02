/**
 * Picking an option out of a dropdown widget.
 *
 * A widget dropdown (react-select, the one Greenhouse uses for Country,
 * Location and its yes/no questions) is not a <select>: typing into it only
 * filters the list, and the value is committed when an option is clicked.
 * Writing text there and calling it filled was a lie (JH-087), so this module
 * does the one thing the field needs: open the list, click one option.
 *
 * That click is the only click allowed outside `submit-form.ts`, and the safety
 * test enforces that it stays an option click — never a button.
 */
import type { Page } from "@jh/browser";

/** An option of an open listbox, however the widget spells its classes. */
export const DROPDOWN_OPTION = '[role="option"], .select__option';

/** How long an opened list gets to render its options. */
export const DROPDOWN_TIMEOUT_MS = 5_000;

/** The part of an element handle this module needs. */
export interface DropdownHandle {
  click: () => Promise<void>;
  fill: (value: string) => Promise<void>;
  evaluate: (fn: (el: Element) => unknown) => Promise<unknown>;
}

export interface PickResult {
  picked: boolean;
  /** Why nothing was picked, for the report. */
  reason?: string;
}

const normalize = (text: string): string =>
  text
    .toLowerCase()
    .replace(/\s+/g, " ")
    .replace(/[*:]+$/, "")
    .trim();

const words = (text: string): string[] => normalize(text).split(/[^a-z0-9]+/).filter(Boolean);

/**
 * Chooses the option that answers `value`, or -1 when none does.
 *
 * The option texts are the form's words, not ours: "Yes" has to answer "Yes, I
 * am authorized to work in this country", and "Jakarta" has to answer
 * "Jakarta, Indonesia". So the match is: exact, then every word of the option
 * appears in the answer, then a prefix. The shortest winner is the most
 * specific one ("Jakarta" beats "Jakarta, Indonesia" for the same score).
 */
export function chooseOption(options: string[], value: string): number {
  const wanted = normalize(value);
  if (!wanted || options.length === 0) return -1;

  const normalized = options.map(normalize);
  const exact = normalized.indexOf(wanted);
  if (exact >= 0) return exact;

  const wantedWords = new Set(words(value));
  const scored = options
    .map((option, index) => {
      const optionWords = words(option);
      if (optionWords.length === 0) return { index, score: 0, length: 0 };
      const shared = optionWords.filter((word) => wantedWords.has(word)).length;
      const covered = shared === optionWords.length;
      const prefix = normalized[index]!.startsWith(wanted) || wanted.startsWith(normalized[index]!);
      const score = covered ? 2 + shared / optionWords.length : prefix ? 1 : 0;
      return { index, score, length: optionWords.length };
    })
    .filter((entry) => entry.score > 0);

  if (scored.length === 0) return -1;
  scored.sort((a, b) => b.score - a.score || a.length - b.length || a.index - b.index);
  return scored[0]!.index;
}

/** True when the element is the text box of a dropdown widget. */
export async function isDropdownInput(handle: DropdownHandle): Promise<boolean> {
  return (await handle.evaluate((el) => {
    const node = el as HTMLInputElement;
    return (
      node.getAttribute("role") === "combobox" ||
      node.hasAttribute("aria-expanded") ||
      el.closest(".select__control, .select__container") !== null
    );
  })) as boolean;
}

/** One rendered option, with the way to click it. */
interface RenderedOption {
  text: string;
  click: () => Promise<void>;
}

/**
 * Reads the options of an open list, or nothing when it stays empty.
 *
 * The `:visible` filter is load-bearing: Greenhouse keeps a phone-country
 * listbox of 244 hidden options earlier in the document, and waiting on the
 * first `[role="option"]` in DOM order waits forever on one of those.
 */
async function readOptions(page: Page, timeoutMs: number): Promise<RenderedOption[]> {
  // filter({ visible }) is per element; appending ":visible" to a comma list
  // would only filter the last selector, and the hidden phone-country list
  // would win the first().
  const visible = page.locator(DROPDOWN_OPTION).filter({ visible: true });
  try {
    await visible.first().waitFor({ state: "visible", timeout: timeoutMs });
  } catch {
    return [];
  }

  const out: RenderedOption[] = [];
  const count = await visible.count();
  for (let index = 0; index < count; index++) {
    const option = visible.nth(index);
    out.push({
      text: ((await option.textContent()) ?? "").trim(),
      click: () => option.click(),
    });
  }
  return out;
}

/**
 * Opens the list, picks the option that answers `value`, and verifies that the
 * widget kept it. A list that opens and closes without a value is reported as
 * a failure, never as a fill.
 *
 * The list is read before anything is typed: our answers are sentences ("Yes,
 * I am authorized to work in this country") and the options are words ("Yes"),
 * so filtering by the answer hides the very option that fits. Typing is only a
 * second attempt, for widgets that render a short list until they are searched.
 */
export async function pickDropdownOption(
  page: Page,
  handle: DropdownHandle,
  value: string,
  timeoutMs: number = DROPDOWN_TIMEOUT_MS,
): Promise<PickResult> {
  if (!value.trim()) return { picked: false, reason: "no answer to pick" };

  const openTimeout = Math.min(timeoutMs, 2_000);

  // Clicking the box opens the menu.
  await handle.click();

  let options = await readOptions(page, openTimeout);
  let index = chooseOption(
    options.map((option) => option.text),
    value,
  );

  if (index < 0) {
    await handle.fill(value);
    const filtered = await readOptions(page, openTimeout);
    const filteredIndex = chooseOption(
      filtered.map((option) => option.text),
      value,
    );
    if (filteredIndex >= 0) {
      options = filtered;
      index = filteredIndex;
    }
  }

  if (index < 0) {
    await handle.fill("");
    return {
      picked: false,
      reason: options.length > 0 ? `no option answers "${value}"` : "the dropdown showed no options",
    };
  }

  await options[index]!.click();

  const committed = (await handle.evaluate((el) => {
    const root = el.closest(".select__container") ?? el.closest(".select");
    const shown = root?.querySelector(".select__single-value, .select__multi-value");
    const text = (shown?.textContent ?? "").trim();
    if (text) return text;
    const node = el as HTMLInputElement;
    return node.value.trim();
  })) as string;

  return committed
    ? { picked: true }
    : { picked: false, reason: "the option did not stick" };
}
