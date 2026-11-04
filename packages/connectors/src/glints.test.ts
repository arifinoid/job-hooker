import { describe, expect, test } from "bun:test";
import { parseGlintsDetail, parseGlintsJobs } from "./glints.ts";

const JOB_ID = "11c486f5-9b19-4466-98ee-5dec8cfe59a3";

const payload = {
  props: {
    pageProps: {
      initialJobs: {
        jobsInPage: [
          {
            id: JOB_ID,
            title: "Fullstack Developer",
            workArrangementOption: "REMOTE",
            createdAt: "2026-09-23T12:16:41.773873Z",
            company: { name: "PT Contoh", brandName: "Contoh" },
            location: {
              formattedName: "Jakarta Selatan",
              parents: [{ formattedName: "DKI Jakarta" }, { formattedName: "Indonesia" }],
            },
            salaries: [{ minAmount: 10_000_000, maxAmount: 15_000_000, CurrencyCode: "IDR" }],
          },
        ],
      },
    },
  },
};

describe("parseGlintsJobs", () => {
  test("extracts jobs and joins the card URL by id", () => {
    const html = `
      <a href="/id/opportunities/jobs/fullstack-developer/${JOB_ID}?utm_referrer=explore&amp;traceInfo=x">Card</a>
      <script id="__NEXT_DATA__" type="application/json">${JSON.stringify(payload)}</script>
    `;
    const jobs = parseGlintsJobs(html);
    expect(jobs).toHaveLength(1);
    expect(jobs[0]).toMatchObject({
      source: "glints",
      sourceJobId: JOB_ID,
      title: "Fullstack Developer",
      company: "Contoh",
      location: "Jakarta Selatan, DKI Jakarta, Indonesia",
      remote: true,
      postedAt: "2026-09-23T12:16:41.773873Z",
      salary: { min: 10_000_000, max: 15_000_000, currency: "IDR" },
    });
    expect(jobs[0]!.url).toBe(
      `https://glints.com/id/opportunities/jobs/fullstack-developer/${JOB_ID}`,
    );
  });

  test("returns an empty list when NEXT_DATA is missing", () => {
    expect(parseGlintsJobs("<html></html>")).toEqual([]);
  });
});

function detailHtml(descriptionJsonString: unknown): string {
  const payload = {
    props: {
      pageProps: { initialData: { data: { descriptionJsonString } } },
    },
  };
  return `<script id="__NEXT_DATA__" type="application/json">${JSON.stringify(payload)}</script>`;
}

describe("parseGlintsDetail", () => {
  test("reads the Draft.js blocks and puts the list bullets back", () => {
    const draft = JSON.stringify({
      blocks: [
        { text: "We build things.", type: "unstyled" },
        { text: "", type: "unstyled" },
        { text: "Kubernetes", type: "unordered-list-item" },
        { text: "A degree", type: "ordered-list-item" },
      ],
    });

    expect(parseGlintsDetail(detailHtml(draft))).toBe(
      "We build things.\n\n- Kubernetes\n1. A degree",
    );
  });

  test("returns undefined when the posting has no text", () => {
    expect(parseGlintsDetail(detailHtml(JSON.stringify({ blocks: [] })))).toBeUndefined();
    expect(parseGlintsDetail(detailHtml(""))).toBeUndefined();
    expect(parseGlintsDetail("<html></html>")).toBeUndefined();
  });

  test("returns undefined on a payload it cannot parse", () => {
    expect(parseGlintsDetail(detailHtml("not json"))).toBeUndefined();
    expect(parseGlintsDetail(detailHtml(JSON.stringify({ blocks: null })))).toBeUndefined();
  });
});
