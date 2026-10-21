/**
 * Builds the values that may be written into an ATS form.
 *
 * Two sources: the master CV (name, email, contact details, current role) and
 * the application answers (JH-032). A value that does not exist is simply
 * absent, so the field stays empty.
 */
import type { MasterCv } from "@jh/core";
import type { ApplicationAnswers } from "@jh/tracking";
import type { FieldKey } from "./fields.ts";

export type FieldValues = Partial<Record<FieldKey, string>>;

function linkMatching(links: string[] | undefined, pattern: RegExp): string | undefined {
  return links?.find((link) => pattern.test(link));
}

function splitName(name: string | undefined): { first?: string; last?: string } {
  const trimmed = name?.trim();
  if (!trimmed) return {};
  const parts = trimmed.split(/\s+/);
  if (parts.length === 1) return { first: parts[0] };
  return { first: parts[0], last: parts.slice(1).join(" ") };
}

const WORK_AUTHORIZATION_TEXT: Record<string, string> = {
  authorized: "Yes, I am authorized to work in this country",
  sponsorship: "No, I would require visa sponsorship",
  unknown: "",
};

const REMOTE_PREFERENCE_TEXT: Record<string, string> = {
  remote: "Remote",
  hybrid: "Hybrid",
  onsite: "On-site",
  any: "",
};

/** All values that can be derived from the CV and the answers. */
export function buildFieldValues(
  cv: MasterCv | null | undefined,
  answers: ApplicationAnswers | null | undefined,
): FieldValues {
  const values: FieldValues = {};
  if (!cv) return values;

  const { first, last } = splitName(cv.contact?.name);
  if (first) values.firstName = first;
  if (last) values.lastName = last;
  if (cv.contact?.name) values.fullName = cv.contact.name;
  if (cv.contact?.email) values.email = cv.contact.email;
  if (cv.contact?.phone) values.phone = cv.contact.phone;
  if (cv.contact?.location) {
    values.city = cv.contact.location;
    values.location = cv.contact.location;
  }

  const linkedin = linkMatching(cv.contact?.links, /linkedin\.com/i);
  if (linkedin) values.linkedin = linkedin;
  const github = linkMatching(cv.contact?.links, /github\.com/i);
  if (github) values.github = github;
  const portfolio = linkMatching(
    cv.contact?.links,
    /^(?!.*(?:linkedin|github)\.com).*$/i,
  );
  if (portfolio) values.portfolio = portfolio;

  const current = cv.experience?.[0];
  if (current?.company) values.currentCompany = current.company;
  if (current?.title) values.currentTitle = current.title;

  const education = cv.education?.[0];
  if (education?.institution) values.school = education.institution;
  if (education?.degree) values.degree = education.degree;
  if (education?.field) values.fieldOfStudy = education.field;

  if (cv.skills?.length) values.skills = cv.skills.join(", ");

  if (answers) {
    const authorization = WORK_AUTHORIZATION_TEXT[answers.workAuthorization] ?? "";
    if (authorization) values.workAuthorization = authorization;
    if (answers.willingToSponsor === true) values.sponsorship = "Yes, sponsorship would be required";
    if (answers.noticePeriodDays !== null) values.noticePeriod = String(answers.noticePeriodDays);
    if (answers.availableFrom) values.availableFrom = answers.availableFrom;
    if (answers.salaryExpectation) {
      values.salaryExpectation = answers.salaryCurrency
        ? `${answers.salaryExpectation} ${answers.salaryCurrency}`
        : answers.salaryExpectation;
    }
    const remote = REMOTE_PREFERENCE_TEXT[answers.remotePreference] ?? "";
    if (remote) values.remotePreference = remote;
    if (answers.willingToRelocate === true) values.willingToRelocate = "Yes, I am willing to relocate";
    if (answers.additionalNotes) values.additionalNotes = answers.additionalNotes;
  }

  return values;
}
