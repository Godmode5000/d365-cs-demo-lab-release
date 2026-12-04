// Write-ahead journal (Milestone 2). An "intended" entry is persisted BEFORE each write and its outcome after it.
// Entries carry scenario keys, kinds and HTTP status codes only: no record ids, no binding values (guarded on append).
import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { assertNoBindingValues } from "../safety/output-guard.ts";

export type JournalStatus = "intended" | "done" | "already-present" | "failed" | "unknown" | "skipped";
export interface JournalEntry { seq: number; at: string; actionId: string; operation: string; status: JournalStatus; detail?: string }

export class Journal {
  readonly entries: JournalEntry[] = [];
  readonly #path: string | null; readonly #values: Readonly<Record<string, string | undefined>>; readonly #now: () => Date;
  constructor(path: string | null, bindingValues: Readonly<Record<string, string | undefined>>, now: () => Date = () => new Date()) {
    this.#path = path; this.#values = bindingValues; this.#now = now;
    if (path) { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, ""); }
  }
  append(actionId: string, operation: string, status: JournalStatus, detail?: string): JournalEntry {
    const e: JournalEntry = { seq: this.entries.length + 1, at: this.#now().toISOString().replace(/\.\d{3}Z$/, "Z"), actionId, operation, status, ...(detail ? { detail } : {}) };
    assertNoBindingValues(e, this.#values);
    this.entries.push(e);
    if (this.#path) appendFileSync(this.#path, JSON.stringify(e) + "\n");
    return e;
  }
  /** Runs `write` with write-ahead journalling. */
  async step<T>(actionId: string, operation: string, write: () => Promise<T>): Promise<T> {
    this.append(actionId, operation, "intended");
    try { const r = await write(); return r; }
    catch (e) { this.append(actionId, operation, "unknown", (e as Error)?.name ?? "Error"); throw e; }
  }
}
