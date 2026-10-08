/**
 * Test perilaku normalisasi & dedupe (FR-JOB-3, tech spec §3).
 * Fokus pada risiko nyata: presisi dedupe lintas board, dan idempotensi hash.
 */
import { describe, expect, test } from "bun:test";
import {
  dedupeKey,
  descriptionHash,
  inferSeniority,
  mapCareerLevel,
  normalizeCompany,
  normalizeJob,
  normalizeLocation,
  normalizeTitle,
} from "./normalize.ts";

describe("normalizeCompany", () => {
  test("membuang sufiks 'logo' dari alt-text Bayt", () => {
    expect(normalizeCompany("Michael Page logo")).toBe("michael page");
  });

  test("menganggap nama yang beda kapitalisasi/punktuasi sebagai sama", () => {
    expect(normalizeCompany("Compass Technologies")).toBe(normalizeCompany("compass-technologies"));
  });
});

describe("normalizeTitle", () => {
  test("membuang anotasi gender dan kualifikasi kurung", () => {
    expect(normalizeTitle("Sensor Integration Engineer (m/f/d)")).toBe("sensor integration engineer");
  });

  test("kompresi separator", () => {
    expect(normalizeTitle("Software  Engineer — Backend")).toBe("software engineer backend");
  });
});

describe("normalizeLocation", () => {
  test("mengambil segmen pertama agar 'Dubai, UAE' == 'Dubai'", () => {
    expect(normalizeLocation("Dubai, UAE")).toBe(normalizeLocation("Dubai"));
  });

  test("membuang frasa 'Metropolitan Area' LinkedIn", () => {
    expect(normalizeLocation("Jakarta Metropolitan Area")).toBe("jakarta");
  });
});

describe("inferSeniority / mapCareerLevel", () => {
  test("mendeteksi jenjang dari judul", () => {
    expect(inferSeniority("Senior Backend Engineer")).toBe("senior");
    expect(inferSeniority("Software Engineer Intern")).toBe("junior");
    expect(inferSeniority("Staff Software Engineer")).toBe("principal");
    expect(inferSeniority("Engineering Manager")).toBe("lead");
    expect(inferSeniority("Backend Engineer")).toBeUndefined();
  });

  test("'lead' menang atas 'senior' bila keduanya muncul", () => {
    expect(inferSeniority("Senior Lead Engineer")).toBe("lead");
  });

  test("memetakan label level Bayt", () => {
    expect(mapCareerLevel("Management")).toBe("lead");
    expect(mapCareerLevel("Senior level")).toBe("senior");
    expect(mapCareerLevel("Entry level")).toBe("junior");
    expect(mapCareerLevel("")).toBeUndefined();
  });
});

describe("descriptionHash", () => {
  test("stabil terhadap perbedaan markup & whitespace", () => {
    const a = descriptionHash("<p>Build   things</p>\n\n<div>with  Redis</div>");
    const b = descriptionHash("Build things with Redis");
    expect(a).toBe(b);
  });

  test("berubah bila konten berubah", () => {
    expect(descriptionHash("uses Redis")).not.toBe(descriptionHash("uses Postgres"));
  });

  test("idempoten (NFR-6)", () => {
    const d = "some long description text";
    expect(descriptionHash(d)).toBe(descriptionHash(d));
  });
});

describe("dedupeKey (FR-JOB-3)", () => {
  test("lowongan sama dari dua board menghasilkan kunci sama", () => {
    const gh = normalizeJob({
      source: "greenhouse", sourceJobId: "1", url: "https://a",
      title: "Senior Software Engineer (m/f/d)", company: "Acme Inc", location: "Dubai, UAE",
    });
    const bayt = normalizeJob({
      source: "bayt", sourceJobId: "2", url: "https://b",
      title: "senior software engineer", company: "ACME INC.", location: "Dubai",
    });
    expect(gh.dedupeKey).toBe(bayt.dedupeKey);
  });

  test("judul mirip di perusahaan berbeda TIDAK di-dedupe (presisi)", () => {
    const a = dedupeKey(normalizeCompany("Acme"), normalizeTitle("Backend Engineer"), "dubai");
    const b = dedupeKey(normalizeCompany("Globex"), normalizeTitle("Backend Engineer"), "dubai");
    expect(a).not.toBe(b);
  });

  test("lowongan sama di kota berbeda TIDAK di-dedupe", () => {
    const dubai = normalizeJob({
      source: "x", sourceJobId: "1", url: "u", title: "Backend Engineer",
      company: "Acme", location: "Dubai, UAE",
    });
    const abuDhabi = normalizeJob({
      source: "x", sourceJobId: "2", url: "u", title: "Backend Engineer",
      company: "Acme", location: "Abu Dhabi, UAE",
    });
    expect(dubai.dedupeKey).not.toBe(abuDhabi.dedupeKey);
  });
});

describe("normalizeJob", () => {
  test("mengisi seniority dari judul bila sumber tidak memberi", () => {
    expect(normalizeJob({
      source: "s", sourceJobId: "1", url: "u", title: "Junior Data Analyst",
    }).seniority).toBe("junior");
  });

  test("seniority dari sumber tidak ditimpa oleh inferensi judul", () => {
    expect(normalizeJob({
      source: "bayt", sourceJobId: "1", url: "u",
      title: "Software Engineer", seniority: "lead",
    }).seniority).toBe("lead");
  });
});
