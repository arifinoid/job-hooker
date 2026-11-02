/**
 * Field mapping for ATS application forms (FR-APPLY).
 *
 * Every form field is matched against a list of label patterns. A field that
 * matches nothing is reported to the user and left empty — autofill never
 * guesses (see packages/autofill/src/plan.ts).
 */

export type FieldKey =
  | "firstName"
  | "lastName"
  | "fullName"
  | "email"
  | "phone"
  | "city"
  | "location"
  | "linkedin"
  | "portfolio"
  | "github"
  | "currentCompany"
  | "currentTitle"
  | "school"
  | "degree"
  | "fieldOfStudy"
  | "skills"
  | "workAuthorization"
  | "sponsorship"
  | "noticePeriod"
  | "availableFrom"
  | "salaryExpectation"
  | "remotePreference"
  | "willingToRelocate"
  | "additionalNotes"
  | "resumeFile";

export interface FieldPattern {
  key: FieldKey;
  /** Matches the label, the name and the placeholder of a form field. */
  patterns: RegExp[];
}

/**
 * The order matters: the first match wins, so the more specific patterns come
 * first (e.g. "current company" before "company").
 */
export const FIELD_PATTERNS: FieldPattern[] = [
  { key: "firstName", patterns: [/first[\s_-]*name/i, /^given[\s_-]*name/i] },
  { key: "lastName", patterns: [/last[\s_-]*name/i, /^family[\s_-]*name/i, /^surname/i] },
  { key: "fullName", patterns: [/full[\s_-]*name/i, /^your[\s_-]*name$/i, /^name$/i] },
  { key: "email", patterns: [/e[\s_-]*mail/i] },
  { key: "phone", patterns: [/phone/i, /mobile/i, /telephone/i, /^tel$/i] },
  { key: "linkedin", patterns: [/linked[\s_-]*in/i] },
  { key: "github", patterns: [/github/i] },
  { key: "portfolio", patterns: [/portfolio/i, /personal[\s_-]*(site|website|url)/i, /website/i] },
  { key: "currentCompany", patterns: [/current[\s_-]*(company|employer)/i, /present[\s_-]*(company|employer)/i] },
  { key: "currentTitle", patterns: [/current[\s_-]*(title|role|position)/i, /present[\s_-]*(title|role|position)/i] },
  { key: "school", patterns: [/(university|college|school|institution)/i] },
  { key: "degree", patterns: [/degree/i, /education[\s_-]*level/i] },
  { key: "fieldOfStudy", patterns: [/field[\s_-]*of[\s_-]*study/i, /major/i, /course/i] },
  { key: "skills", patterns: [/skill/i, /technolog/i] },
  // The file input that takes the CV. It is matched like any other field; the
  // runner only uploads when the caller handed it a file (see plan.ts).
  { key: "resumeFile", patterns: [/resume/i, /curriculum[\s_-]*vitae/i, /\bcv\b/i] },
  { key: "workAuthorization", patterns: [/authorized to work/i, /work[\s_-]*authorization/i, /legally[\s_-]*(authorised|authorized)/i, /right to work/i] },
  { key: "sponsorship", patterns: [/sponsor/i, /visa/i] },
  { key: "noticePeriod", patterns: [/notice[\s_-]*period/i] },
  { key: "availableFrom", patterns: [/available[\s_-]*(from|to)/i, /start[\s_-]*date/i, /earliest/i] },
  { key: "salaryExpectation", patterns: [/salary/i, /compensation/i, /pay[\s_-]*expectation/i, /expected[\s_-]*pay/i] },
  { key: "remotePreference", patterns: [/remote/i, /work[\s_-]*setup/i, /hybrid/i, /on[\s_-]*site/i] },
  { key: "willingToRelocate", patterns: [/relocat/i, /willing to move/i] },
  { key: "additionalNotes", patterns: [/additional/i, /cover[\s_-]*letter/i, /anything else/i, /comment/i, /message/i] },
  // \b keeps "ethnicity" from being read as "city".
  { key: "city", patterns: [/\bcity\b/i, /location/i, /where[\s_-]*(are you|based)/i] },
];

/** Fields that are never filled, whatever the CV says. */
export const SENSITIVE_FIELD_PATTERNS: RegExp[] = [
  /password/i,
  /passcode/i,
  /social[\s_-]*security/i,
  /ssn/i,
  /social[\s_-]*insurance/i,
  /credit[\s_-]*card/i,
  /card[\s_-]*number/i,
  /cvv/i,
  /bank[\s_-]*(account|iban)/i,
  /routing[\s_-]*number/i,
  /pin\b/i,
  /otp/i,
  /one[\s_-]*time/i,
  /2fa/i,
];

/** Buttons that submit a form. Autofill never clicks them. */
export const SUBMIT_BUTTON_PATTERNS: RegExp[] = [
  /submit/i,
  /\bapply\b/i,
  /\bsend\b/i,
  /\bnext\b/i,
  /\bcontinue\b/i,
  /\bconfirm\b/i,
  /\bfinish\b/i,
  /\bcomplete\b/i,
  /\breview\b/i,
  /\bproceed\b/i,
  /\bstart[\s_-]*application/i,
  /\bsign[\s_-]*up/i,
  /\bcreate[\s_-]*account/i,
];

/** Finds the field key for a form field, or null when the field is unknown. */
export function matchFieldKey(text: string): FieldKey | null {
  for (const { key, patterns } of FIELD_PATTERNS) {
    if (patterns.some((pattern) => pattern.test(text))) return key;
  }
  return null;
}

/** True when the field must never be filled (password, card number, ...). */
export function isSensitiveField(text: string): boolean {
  return SENSITIVE_FIELD_PATTERNS.some((pattern) => pattern.test(text));
}

/** True when the control would submit the form. */
export function isSubmitControl(text: string): boolean {
  return SUBMIT_BUTTON_PATTERNS.some((pattern) => pattern.test(text));
}
