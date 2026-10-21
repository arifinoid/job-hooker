/**
 * Role playbook repository (FR-ATS-4).
 *
 * Playbooks live in the `role_playbook` table: one row per role family with a
 * JSONB keyword list and a `corpus_size`. `corpus_size = 0` means the list is
 * taxonomy-based (curated) rather than mined from a posting corpus.
 */
import type { PlaybookKeyword, RolePlaybook } from "@jh/core";
import type { Sql } from "postgres";

type JsonInput = Parameters<Sql["json"]>[0];

function parseStoredJson<T>(value: unknown): T {
  return (typeof value === "string" ? JSON.parse(value) : value) as T;
}

interface Row {
  role_family: string;
  taxonomy_ref: string | null;
  keywords: unknown;
  corpus_size: number;
  updated_at: Date;
}

function toPlaybook(row: Row): RolePlaybook {
  return {
    roleFamily: row.role_family,
    taxonomyRef: row.taxonomy_ref,
    keywords: parseStoredJson<PlaybookKeyword[]>(row.keywords) ?? [],
    corpusSize: Number(row.corpus_size),
    updatedAt: row.updated_at.toISOString(),
  };
}

export async function listRolePlaybooks(sql: Sql): Promise<RolePlaybook[]> {
  const rows = await sql`
    SELECT role_family, taxonomy_ref, keywords, corpus_size, updated_at
    FROM role_playbook ORDER BY role_family`;
  return rows.map((row) => toPlaybook(row as Row));
}

export async function getRolePlaybook(
  sql: Sql,
  roleFamily: string,
): Promise<RolePlaybook | null> {
  const rows = await sql`
    SELECT role_family, taxonomy_ref, keywords, corpus_size, updated_at
    FROM role_playbook WHERE role_family = ${roleFamily} LIMIT 1`;
  if (rows.length === 0) return null;
  return toPlaybook(rows[0] as Row);
}

/** Inserts or updates one playbook; the role family is the unique key. */
export async function saveRolePlaybook(sql: Sql, playbook: RolePlaybook): Promise<void> {
  await sql`
    INSERT INTO role_playbook (role_family, taxonomy_ref, keywords, corpus_size)
    VALUES (${playbook.roleFamily}, ${playbook.taxonomyRef ?? null},
            ${sql.json(playbook.keywords as unknown as JsonInput)}, ${playbook.corpusSize})
    ON CONFLICT (role_family) DO UPDATE SET
      taxonomy_ref = EXCLUDED.taxonomy_ref,
      keywords = EXCLUDED.keywords,
      corpus_size = EXCLUDED.corpus_size,
      updated_at = now()`;
}
