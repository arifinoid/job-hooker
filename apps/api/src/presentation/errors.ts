/**
 * Stable API error codes (JH-046 fase 2).
 *
 * Every error response carries a machine-readable `code` next to the English
 * `error` message. The code is the contract: a client can translate it without
 * waiting for the server catalog, and it does not change when the wording of a
 * message improves. Adding a code is fine; renaming one is a breaking change.
 *
 * The response shape stays backward compatible:
 *
 *   { "code": "CV_NOT_FOUND", "error": "CV version not found" }
 */
import type { ContentfulStatusCode } from "hono/utils/http-status";
import { z } from "zod";
import { PiiKeyError } from "@jh/pii";
import { TailorPreconditionError } from "@jh/pipeline";
import {
  CvParseError,
  CvVariantNotFoundError,
  MasterCvEditError,
} from "../application/use-cases";

/** The codes the API can return. The value equals the key on purpose. */
export const API_ERROR_CODES = {
  RATE_LIMITED: "RATE_LIMITED",
  API_NOT_CONFIGURED: "API_NOT_CONFIGURED",
  INVALID_API_TOKEN: "INVALID_API_TOKEN",
  AUTH_REQUIRED: "AUTH_REQUIRED",
  VALIDATION_FAILED: "VALIDATION_FAILED",
  INVALID_CURSOR: "INVALID_CURSOR",
  INVALID_JSON: "INVALID_JSON",
  INVALID_MULTIPART: "INVALID_MULTIPART",
  CV_FILE_REQUIRED: "CV_FILE_REQUIRED",
  CV_TOO_LARGE: "CV_TOO_LARGE",
  CV_NOT_FOUND: "CV_NOT_FOUND",
  CV_PARSE_FAILED: "CV_PARSE_FAILED",
  CV_EDIT_FAILED: "CV_EDIT_FAILED",
  NO_MASTER_CV: "NO_MASTER_CV",
  JOB_NOT_FOUND: "JOB_NOT_FOUND",
  APPLICATION_NOT_FOUND: "APPLICATION_NOT_FOUND",
  APPLY_REVIEW_NOT_FOUND: "APPLY_REVIEW_NOT_FOUND",
  SCREENSHOT_NOT_FOUND: "SCREENSHOT_NOT_FOUND",
  POSTING_HAS_NO_URL: "POSTING_HAS_NO_URL",
  JOB_IDS_OR_TOP_REQUIRED: "JOB_IDS_OR_TOP_REQUIRED",
  JOB_ID_OR_APPLICATION_ID_REQUIRED: "JOB_ID_OR_APPLICATION_ID_REQUIRED",
  SUBMIT_CONSENT_REQUIRED: "SUBMIT_CONSENT_REQUIRED",
  APPLY_SUBMISSION_NOT_FOUND: "APPLY_SUBMISSION_NOT_FOUND",
  APPLICATION_ID_MISMATCH: "APPLICATION_ID_MISMATCH",
  TAILOR_PRECONDITION_FAILED: "TAILOR_PRECONDITION_FAILED",
  PII_KEY_INVALID: "PII_KEY_INVALID",
  NOT_FOUND: "NOT_FOUND",
  INTERNAL_ERROR: "INTERNAL_ERROR",
} as const;

/** A code that a client can rely on. */
export type ApiErrorCode = keyof typeof API_ERROR_CODES;

/** The body of an error response: the code, the English message, and details. */
export interface ApiErrorBody {
  code: ApiErrorCode;
  error: string;
  [detail: string]: unknown;
}

/**
 * Build an error body.
 *
 * `extra` carries the details a caller needs (validation issues, parser
 * warnings, a hint). It is spread first so it can never replace the code or
 * the message.
 */
export function apiErrorBody(
  code: ApiErrorCode,
  error: string,
  extra?: Record<string, unknown>,
): ApiErrorBody {
  return { ...extra, code, error };
}

/** How the presentation layer should answer a thrown error. */
export interface ApiFailure {
  status: ContentfulStatusCode;
  body: ApiErrorBody;
  /** Whether the server should log it (only unexpected failures). */
  log: boolean;
}

const INTERNAL_FAILURE: ApiFailure = {
  status: 500,
  body: apiErrorBody("INTERNAL_ERROR", "Internal Server Error"),
  log: true,
};

/**
 * Map a thrown error to a status and a stable code.
 *
 * Only the errors the API understands get a specific code; anything else is an
 * internal error. The mapping lives here (not in the route file) so the unit
 * test can prove each branch without a database.
 */
export function describeApiError(err: unknown): ApiFailure {
  if (err instanceof z.ZodError) {
    return {
      status: 400,
      body: apiErrorBody("VALIDATION_FAILED", "Validation failed", {
        issues: err.issues,
      }),
      log: false,
    };
  }

  if (err instanceof TailorPreconditionError) {
    return {
      status: 422,
      body: apiErrorBody("TAILOR_PRECONDITION_FAILED", err.message),
      log: false,
    };
  }

  if (err instanceof CvParseError) {
    return {
      status: 422,
      body: apiErrorBody("CV_PARSE_FAILED", err.message, {
        ...(err.warnings.length ? { warnings: err.warnings } : {}),
      }),
      log: false,
    };
  }

  if (err instanceof MasterCvEditError) {
    return {
      status: 422,
      body: apiErrorBody("CV_EDIT_FAILED", err.message),
      log: false,
    };
  }

  if (err instanceof CvVariantNotFoundError) {
    return {
      status: 404,
      body: apiErrorBody("CV_NOT_FOUND", "CV version not found"),
      log: false,
    };
  }

  if (err instanceof PiiKeyError) {
    // The details would only leak information about the key. The user has to
    // restore the key file the rows were written with.
    return {
      status: 503,
      body: apiErrorBody(
        "PII_KEY_INVALID",
        "The CV data is encrypted and cannot be read with the current key.",
        {
          hint: "Restore the key file the rows were written with (PII_KEY_FILE).",
        },
      ),
      log: true,
    };
  }

  return INTERNAL_FAILURE;
}
