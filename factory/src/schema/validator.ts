// JSON Schema (2020-12) validation for factory documents. Schemas live in /schemas and are the single source of truth.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join, dirname } from "node:path";
import { Ajv2020 } from "ajv/dist/2020.js";
import type { ErrorObject, ValidateFunction } from "ajv";

export type SchemaKind = "scenario" | "package" | "profile" | "bindings" | "plan" | "evidence" | "legacy-spike-evidence" | "agent-allowlist" | "attestation";
export interface SchemaIssue { path: string; keyword: string; message: string }
export interface Result { valid: boolean; issues: SchemaIssue[] }

export const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
export const SCHEMA_DIR = join(REPO_ROOT, "schemas");

const ajv = new Ajv2020({ allErrors: true, strict: true, strictRequired: false, allowUnionTypes: true });
const compiled = new Map<SchemaKind, ValidateFunction>();

function validatorFor(kind: SchemaKind): ValidateFunction {
  let v = compiled.get(kind);
  if (!v) {
    v = ajv.compile(JSON.parse(readFileSync(join(SCHEMA_DIR, `${kind}.schema.json`), "utf8")));
    compiled.set(kind, v);
  }
  return v;
}

const toIssue = (e: ErrorObject): SchemaIssue => ({ path: e.instancePath || "/", keyword: e.keyword, message: e.message ?? "invalid" });

/** Validates a document against one of the factory schemas. Pure: no network, no environment access. */
export function validateSchema(kind: SchemaKind, doc: unknown): Result {
  const v = validatorFor(kind);
  const valid = v(doc) as boolean;
  return { valid, issues: valid ? [] : (v.errors ?? []).map(toIssue) };
}
