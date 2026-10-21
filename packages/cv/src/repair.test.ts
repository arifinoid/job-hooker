import { describe, expect, it } from "bun:test";
import { mergeSplitBullets, repairMasterCv } from "./repair.ts";

describe("mergeSplitBullets", () => {
  it("merges a bullet that was cut off mid-sentence", () => {
    const { bullets, merged } = mergeSplitBullets([
      "Led the development of legacy B2B dashboards built with React.js,",
      "and PostgreSQL, maintaining a 99.99% SLA for clients.",
    ]);
    expect(merged).toBe(1);
    expect(bullets).toEqual([
      "Led the development of legacy B2B dashboards built with React.js, and PostgreSQL, maintaining a 99.99% SLA for clients.",
    ]);
  });

  it("keeps complete sentences apart", () => {
    const { bullets, merged } = mergeSplitBullets([
      "First bullet ends here.",
      "Second bullet ends here.",
    ]);
    expect(merged).toBe(0);
    expect(bullets).toHaveLength(2);
  });

  it("merges a chain of three fragments", () => {
    const { bullets, merged } = mergeSplitBullets([
      "Designed proactive monitoring strategies to detect,",
      "diagnose, and",
      "resolve issues before they impacted end-users.",
    ]);
    expect(merged).toBe(2);
    expect(bullets).toEqual([
      "Designed proactive monitoring strategies to detect, diagnose, and resolve issues before they impacted end-users.",
    ]);
  });
});

describe("repairMasterCv", () => {
  it("repairs every role and reports how many bullets were merged", () => {
    const { cv, merged } = repairMasterCv({
      contact: { name: "Jane", links: [] },
      experience: [
        {
          company: "Acme",
          title: "Engineer",
          bullets: ["Built event pipeline on Kafka handling", "2M events per day."],
        },
        {
          company: "Globex",
          title: "Engineer",
          bullets: ["Wrote internal wiki pages."],
        },
      ],
      education: [],
      skills: [],
      projects: [],
      certifications: [],
      meta: { parsedAt: new Date(0).toISOString(), parserVersion: "0.2.0", sourceKind: "pdf" },
    });

    expect(merged).toBe(1);
    expect(cv.experience[0]!.bullets).toEqual([
      "Built event pipeline on Kafka handling 2M events per day.",
    ]);
    expect(cv.experience[1]!.bullets).toEqual(["Wrote internal wiki pages."]);
  });
});
