/**
 * Guard for the stable API error codes (JH-046 fase 2).
 *
 * The unit test step of CI runs this file, so the API contract stays checked
 * without a database:
 *
 * - the unit part proves that every known error maps to the intended status
 *   and code, and that an unexpected error stays a 500 without detail;
 * - the static part walks the route file with the TypeScript parser and fails
 *   when an error response is written as a bare `{ error }` object (which
 *   would drop the code), or when a route uses a code that is not declared in
 *   the catalog;
 * - the HTTP part calls the app for the errors that stop before the database:
 *   the codes, statuses and messages are checked end to end.
 */
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import ts from "typescript";
import { z } from "zod";
import { PiiKeyError } from "@jh/pii";
import { TailorPreconditionError } from "@jh/pipeline";
import {
  CvParseError,
  CvVariantNotFoundError,
  MasterCvEditError,
} from "../application/use-cases";
import {
  API_ERROR_CODES,
  apiErrorBody,
  describeApiError,
  type ApiErrorCode,
} from "./errors";
import app from "./routes";

// presentation -> src -> api -> apps -> repository root
const ROOT = resolve(import.meta.dir, "../../../..");
const ROUTES_FILE = join(ROOT, "apps", "api", "src", "presentation", "routes.ts");
const ERRORS_FILE = join(ROOT, "apps", "api", "src", "presentation", "errors.ts");

/** Read the response as the shape the clients rely on. */
async function readError(response: Response) {
  const body = (await response.json()) as {
    code?: string;
    error?: string;
    [detail: string]: unknown;
  };
  return { status: response.status, body };
}

describe("describeApiError", () => {
  it("maps a validation error to 400 VALIDATION_FAILED", () => {
    const failure = describeApiError(
      new z.ZodError([
        { code: z.ZodIssueCode.custom, path: ["jobId"], message: "Required" },
      ]),
    );
    expect(failure.status).toBe(400);
    expect(failure.body.code).toBe("VALIDATION_FAILED");
    expect(failure.body.error).toBe("Validation failed");
    expect(failure.body.issues).toHaveLength(1);
    expect(failure.log).toBe(false);
  });

  it("maps a tailor precondition to 422 TAILOR_PRECONDITION_FAILED", () => {
    const failure = describeApiError(
      new TailorPreconditionError("No master CV yet"),
    );
    expect(failure.status).toBe(422);
    expect(failure.body.code).toBe("TAILOR_PRECONDITION_FAILED");
    expect(failure.body.error).toBe("No master CV yet");
    expect(failure.log).toBe(false);
  });

  it("keeps the parser warnings on CV_PARSE_FAILED", () => {
    const withWarnings = describeApiError(
      new CvParseError("CV could not be parsed", ["No text layer"]),
    );
    expect(withWarnings.status).toBe(422);
    expect(withWarnings.body.code).toBe("CV_PARSE_FAILED");
    expect(withWarnings.body.warnings).toEqual(["No text layer"]);

    const withoutWarnings = describeApiError(new CvParseError("Broken file"));
    expect(withoutWarnings.body.warnings).toBeUndefined();
  });

  it("maps a CV edit failure to 422 CV_EDIT_FAILED", () => {
    const failure = describeApiError(
      new MasterCvEditError("No master CV yet. Upload a CV first."),
    );
    expect(failure.status).toBe(422);
    expect(failure.body.code).toBe("CV_EDIT_FAILED");
    expect(failure.log).toBe(false);
  });

  it("maps a missing cv_variant to 404 CV_NOT_FOUND", () => {
    const failure = describeApiError(
      new CvVariantNotFoundError("00000000-0000-0000-0000-000000000000"),
    );
    expect(failure.status).toBe(404);
    expect(failure.body.code).toBe("CV_NOT_FOUND");
    expect(failure.body.error).toBe("CV version not found");
    expect(failure.log).toBe(false);
  });

  it("hides the key details on PII_KEY_INVALID", () => {
    const failure = describeApiError(new PiiKeyError("key fingerprint secret"));
    expect(failure.status).toBe(503);
    expect(failure.body.code).toBe("PII_KEY_INVALID");
    expect(failure.body.error).not.toContain("fingerprint");
    expect(failure.body.hint).toContain("PII_KEY_FILE");
    expect(failure.log).toBe(true);
  });

  it("turns an unknown error into a 500 without leaking it", () => {
    const failure = describeApiError(new Error("database password is hunter2"));
    expect(failure.status).toBe(500);
    expect(failure.body.code).toBe("INTERNAL_ERROR");
    expect(failure.body.error).toBe("Internal Server Error");
    expect(failure.body.error).not.toContain("hunter2");
    expect(failure.log).toBe(true);
  });
});

describe("apiErrorBody", () => {
  it("never lets the details replace the code or the message", () => {
    const body = apiErrorBody("NOT_FOUND", "Not found", {
      code: "HACKED",
      error: "HACKED",
      detail: "kept",
    });
    expect(body.code).toBe("NOT_FOUND");
    expect(body.error).toBe("Not found");
    expect(body.detail).toBe("kept");
  });
});

describe("the error catalog covers the source", () => {
  /** The codes declared in the catalog. */
  const declared = new Set<string>(Object.keys(API_ERROR_CODES));

  function walk(file: string, onNode: (node: ts.Node, source: ts.SourceFile) => void) {
    const source = ts.createSourceFile(
      file,
      readFileSync(file, "utf8"),
      ts.ScriptTarget.Latest,
      true,
    );
    const visit = (node: ts.Node) => {
      onNode(node, source);
      ts.forEachChild(node, visit);
    };
    visit(source);
  }

  it("declares the expected value for every key", () => {
    for (const [key, value] of Object.entries(API_ERROR_CODES)) {
      expect(value === key).toBe(true);
    }
  });

  it("uses only declared codes", () => {
    const used = new Set<string>();
    for (const file of [ROUTES_FILE, ERRORS_FILE]) {
      walk(file, (node) => {
        if (!ts.isCallExpression(node)) return;
        const callee = node.expression.getText();
        if (callee !== "apiErrorBody") return;
        const [first] = node.arguments;
        if (first && ts.isStringLiteral(first)) used.add(first.text);
      });
    }
    expect(used.size).toBeGreaterThan(0);
    for (const code of used) {
      expect(declared.has(code)).toBe(true);
    }
  });

  it("has no bare { error } response left in the routes", () => {
    const bare: string[] = [];
    walk(ROUTES_FILE, (node, source) => {
      if (!ts.isObjectLiteralExpression(node)) return;
      for (const property of node.properties) {
        if (!ts.isPropertyAssignment(property)) continue;
        const name = property.name.getText(source);
        if (name === "error" || name === '"error"') {
          bare.push(
            String(source.getLineAndCharacterOfPosition(property.getStart(source)).line + 1),
          );
        }
      }
    });
    expect(bare).toEqual([]);
  });
});

describe("HTTP error responses", () => {
  const previousAuthDisabled = process.env.AUTH_DISABLED;
  const previousApiToken = process.env.API_TOKEN;

  beforeAll(() => {
    // Most cases must reach the route before the auth middleware stops them.
    process.env.AUTH_DISABLED = "1";
    delete process.env.API_TOKEN;
  });

  afterAll(() => {
    if (previousAuthDisabled === undefined) delete process.env.AUTH_DISABLED;
    else process.env.AUTH_DISABLED = previousAuthDisabled;
    if (previousApiToken === undefined) delete process.env.API_TOKEN;
    else process.env.API_TOKEN = previousApiToken;
  });

  it("gives an unknown route a code", async () => {
    const response = await app.request("/api/does-not-exist");
    const { status, body } = await readError(response);
    expect(status).toBe(404);
    expect(body.code).toBe("NOT_FOUND");
    expect(body.error).toBe("Not found");
  });

  it("rejects an invalid JSON body with INVALID_JSON", async () => {
    const response = await app.request("/api/cv/current", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: "{",
    });
    const { status, body } = await readError(response);
    expect(status).toBe(400);
    expect(body.code).toBe("INVALID_JSON");
  });

  it("rejects a bad body with VALIDATION_FAILED", async () => {
    const response = await app.request("/api/tailor", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{}",
    });
    const { status, body } = await readError(response);
    expect(status).toBe(400);
    expect(body.code).toBe("VALIDATION_FAILED");
    expect(Array.isArray(body.issues)).toBe(true);
  });

  it("requires jobIds or top for bulk tailor", async () => {
    const response = await app.request("/api/tailor/bulk", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{}",
    });
    const { status, body } = await readError(response);
    expect(status).toBe(400);
    expect(body.code).toBe("JOB_IDS_OR_TOP_REQUIRED");
  });

  it("requires jobIds or top for bulk apply", async () => {
    const response = await app.request("/api/apply/bulk", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{}",
    });
    const { status, body } = await readError(response);
    expect(status).toBe(400);
    expect(body.code).toBe("JOB_IDS_OR_TOP_REQUIRED");
  });

  it("requires jobId or applicationId to prepare", async () => {
    const response = await app.request("/api/apply/prepare", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{}",
    });
    const { status, body } = await readError(response);
    expect(status).toBe(400);
    expect(body.code).toBe("JOB_ID_OR_APPLICATION_ID_REQUIRED");
  });

  it("rejects an applicationId that does not match the path", async () => {
    const response = await app.request(
      "/api/applications/00000000-0000-4000-8000-000000000001/outcome",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          applicationId: "00000000-0000-4000-8000-000000000002",
          kind: "applied",
        }),
      },
    );
    const { status, body } = await readError(response);
    expect(status).toBe(400);
    expect(body.code).toBe("APPLICATION_ID_MISMATCH");
  });

  it("requires a file when uploading a CV", async () => {
    const response = await app.request("/api/cv", {
      method: "POST",
      body: new FormData(),
    });
    const { status, body } = await readError(response);
    expect(status).toBe(400);
    expect(body.code).toBe("CV_FILE_REQUIRED");
  });

  it("reports a missing API_TOKEN as API_NOT_CONFIGURED", async () => {
    process.env.AUTH_DISABLED = "0";
    delete process.env.API_TOKEN;
    const response = await app.request("/api/settings", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: "{}",
    });
    const { status, body } = await readError(response);
    expect(status).toBe(503);
    expect(body.code).toBe("API_NOT_CONFIGURED");
  });

  it("requires a session or token as AUTH_REQUIRED", async () => {
    process.env.AUTH_DISABLED = "0";
    process.env.API_TOKEN = "test-token";
    const response = await app.request("/api/settings", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: "{}",
    });
    const { status, body } = await readError(response);
    expect(status).toBe(401);
    expect(body.code).toBe("AUTH_REQUIRED");
  });

  it("reports a wrong token as INVALID_API_TOKEN", async () => {
    process.env.AUTH_DISABLED = "0";
    process.env.API_TOKEN = "test-token";
    const response = await app.request("/api/settings", {
      method: "PUT",
      headers: {
        "content-type": "application/json",
        authorization: "Bearer wrong-token",
      },
      body: "{}",
    });
    const { status, body } = await readError(response);
    expect(status).toBe(403);
    expect(body.code).toBe("INVALID_API_TOKEN");
  });

  it("keeps the codes of the catalog typed", () => {
    // A compile-time check: a typo would not be assignable to ApiErrorCode.
    const code: ApiErrorCode = "CV_NOT_FOUND";
    expect(code).toBe(API_ERROR_CODES.CV_NOT_FOUND);
  });
});
