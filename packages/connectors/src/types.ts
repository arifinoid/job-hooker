/**
 * Kontrak Connector. Sumber: docs/02-tech-spec.md §6.
 * Tujuan: menambah sumber = tulis 1 file + daftarkan 1 baris. Tidak menyentuh kode inti.
 */
import type { JobQuery, NormalizedJob, RawJob, SourceKind } from "@jh/core";
import { normalizeJob } from "@jh/core";
import type { FetchRequest, FetchResponse } from "@jh/fetcher";

export interface ConnectorContext {
  fetch(req: FetchRequest): Promise<FetchResponse>;
  log(message: string, meta?: Record<string, unknown>): void;
  /** Token/kredensial per sumber (board token, org id, dsb). */
  config: Record<string, unknown>;
}

export interface ConnectorMeta {
  kind: SourceKind;
  requiresImpersonate: boolean;
  /**
   * Jumlah record minimum yang dianggap wajar untuk 1 query.
   * Dipakai mendeteksi "200 tapi kosong" (§6.3 tech spec). 0 = sumber boleh kosong.
   */
  expectedMinRecords: number;
  /** Kapasitas per detik; runner wajib menghormati. */
  rateLimit: { rps: number };
}

export interface Connector {
  readonly id: string;
  readonly meta: ConnectorMeta;
  /** Streaming supaya sumber besar tidak perlu ditahan semua di memori. */
  fetchJobs(ctx: ConnectorContext, query: JobQuery): AsyncIterable<RawJob>;
}

/**
 * Normalisasi dipusatkan di core (`normalizeJob`), bukan method per-connector:
 * tidak ada sumber yang butuh aturan khusus, dan 7 implementasi salinan pasti drift.
 * Ini penyimpangan sadar dari tech spec §6 (yang mencantumkan `normalize()` per connector).
 */
export function normalizeAll(raw: RawJob[]): NormalizedJob[] {
  return raw.map(normalizeJob);
}

export function splitList(value: unknown): string[] {
  if (typeof value !== "string") return [];
  return value.split(",").map((s) => s.trim()).filter(Boolean);
}

export function clampLimit(limit: number | undefined, fallback: number, max = 200): number {
  if (!limit || limit <= 0) return fallback;
  return Math.min(limit, max);
}
