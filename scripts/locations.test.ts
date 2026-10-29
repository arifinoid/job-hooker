/**
 * Guard for the shared location list.
 *
 * Settings (default location) and /jobs (location filter) both render a closed
 * dropdown from `apps/web/src/lib/locations.ts`. That module has no React in it,
 * so CI can cover it here. The case worth guarding is the stored value that is
 * not in the list: dropping it would leave the control blank while the setting
 * still holds it.
 */
import { describe, expect, it } from "bun:test";
import { POPULAR_LOCATIONS, locationOptions } from "../apps/web/src/lib/locations.ts";

describe("locationOptions", () => {
  it("offers the catalog when nothing is selected", () => {
    expect(locationOptions("")).toEqual(POPULAR_LOCATIONS);
    expect(locationOptions("   ")).toEqual(POPULAR_LOCATIONS);
  });

  it("keeps the catalog unchanged for a value it already contains", () => {
    expect(locationOptions("Jakarta")).toEqual(POPULAR_LOCATIONS);
    expect(locationOptions("Jakarta")).toHaveLength(POPULAR_LOCATIONS.length);
  });

  it("adds a stored value that is not in the catalog", () => {
    const options = locationOptions("Yogyakarta");
    expect(options).toHaveLength(POPULAR_LOCATIONS.length + 1);
    expect(options.at(-1)).toEqual({ value: "Yogyakarta", label: "Yogyakarta" });
  });

  it("trims the stored value before comparing it", () => {
    expect(locationOptions("  Jakarta ")).toEqual(POPULAR_LOCATIONS);
    expect(locationOptions(" Yogyakarta ").at(-1)?.value).toBe("Yogyakarta");
  });

  it("leaves the shared catalog alone", () => {
    const before = [...POPULAR_LOCATIONS];
    locationOptions("Yogyakarta");
    expect(POPULAR_LOCATIONS).toEqual(before);
  });
});
