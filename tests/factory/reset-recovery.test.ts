// Reset recovery (owner correction before the live run): for every owned-data deletion, lost responses, lost requests,
// 429 throttling, 5xx, unresolved deletes (incomplete), and partial reset followed by a new dry run and safe completion.
// Non-owned records with the same names exist in every case and must never be deleted.
import { test } from "node:test";
import assert from "node:assert/strict";
import { ReadOnlyDataverse } from "../../factory/src/dataverse/readonly.ts";
import { OwnedDataDeleteClient } from "../../factory/src/dataverse/write.ts";
import { Journal } from "../../factory/src/apply/journal.ts";
import { resetDryRun, runReset, RESET_WORKFLOW, MAX_THROTTLE_RETRIES } from "../../factory/src/reset/reset.ts";
import { markerV2 } from "../../factory/src/plan/marker.ts";
import { loadContract, loadJson } from "../../factory/src/schema/scenario.ts";
import { validateSchema } from "../../factory/src/schema/validator.ts";
import { SYNTHETIC_BINDINGS, PKG } from "../tools/plan-helpers.ts";
import { m0World, recordingTransport, IDS, type Faults } from "../tools/fake-dataverse.ts";
import { fakeGitHub, addRun, jsonExtract, MAIN_SHA } from "../tools/fake-github.ts";

const URL_ = "https://example.crm.dynamics.com";
const scenario = loadJson(`${PKG}/scenario.json`) as any;
const contract = loadContract();
const context = { githubEnvironment: "development", runId: "4800000002", commit: MAIN_SHA, startedAt: "2026-12-02T00:00:00Z", finishedAt: "2026-12-02T00:00:00Z" };
const inputs = { scenario, contract, bindingValues: SYNTHETIC_BINDINGS as any, context };
const OWNED = { account: "00000000-0000-0000-0003-000000000001", contact: "00000000-0000-0000-0003-000000000002", incident: "00000000-0000-0000-0003-000000000003" };
const UNOWNED = { account: "00000000-0000-0000-0004-000000000001", contact: "00000000-0000-0000-0004-000000000002" };

function worldWithData() {
  const w: any = m0World({ useModelKnowledge: false });
  const t = "2026-12-02T21:00:00Z";
  w.accounts.push({ accountid: OWNED.account, name: "Fischer Household", description: markerV2(scenario.id, "fischer-household"), modifiedon: t },
    { accountid: UNOWNED.account, name: "Fischer Household", description: "created by a person, not owned", modifiedon: t });
  w.contacts.push({ contactid: OWNED.contact, firstname: "Elena", lastname: "Fischer", emailaddress1: "elena.fischer@example.com", description: markerV2(scenario.id, "elena-fischer"), _parentcustomerid_value: OWNED.account, modifiedon: t },
    { contactid: UNOWNED.contact, firstname: "Elena", lastname: "Fischer", emailaddress1: null, description: null, _parentcustomerid_value: null, modifiedon: t });
  w.incidents.push({ incidentid: OWNED.incident, title: "Delayed order DELAY-1001", description: `Customer asked. ${markerV2(scenario.id, "case-delay-1001")}`, _customerid_value: OWNED.contact, modifiedon: t });
  w.queueitems.push({ queueitemid: "00000000-0000-0000-0003-000000000009", _queueid_value: IDS.caseQueue, _objectid_value: OWNED.incident, statecode: 0 });
  return w;
}
const ownedIds = new Set(Object.values(OWNED));
const ownedLeft = (w: any) => [...w.accounts, ...w.contacts, ...w.incidents].filter((r: any) => ownedIds.has(r.accountid ?? r.contactid ?? r.incidentid)).length;
const unownedLeft = (w: any) => w.accounts.filter((a: any) => a.accountid === UNOWNED.account).length + w.contacts.filter((c: any) => c.contactid === UNOWNED.contact).length;

async function dryRun(world: any, gh: any, runId: string) {
  const rec = recordingTransport(world);
  const { artifact } = await resetDryRun(inputs, new ReadOnlyDataverse(URL_, rec.transport, async () => "t"), "development");
  addRun(gh, runId, RESET_WORKFLOW, `reset-impact-${runId}`, artifact);
  return artifact;
}
async function execute(world: any, gh: any, runId: string, impactHash: string, faults: Faults = {}) {
  const rec = recordingTransport(world, faults);
  const sleeps: number[] = [];
  const journal = new Journal(null, SYNTHETIC_BINDINGS);
  const r = await runReset(inputs, { environment: "development", dryRunRunId: runId, impactHash, confirm: "RESET", ref: "refs/heads/main", sha: MAIN_SHA, initiator: "owner" },
    { dv: new ReadOnlyDataverse(URL_, rec.transport, async () => "t"), gh, extract: jsonExtract, journal, sleep: async ms => { sleeps.push(ms); },
      deleter: allowed => new OwnedDataDeleteClient(URL_, rec.transport, async () => "t", allowed) });
  const deleteTargets = rec.requests.filter(q => q.method === "DELETE").map(q => /\(([^)]+)\)$/.exec(q.url)![1]);
  return { ...r, rec, sleeps, journal: journal.entries, deleteTargets };
}
const onlyOwnedTargets = (targets: string[]) => assert.ok(targets.every(t => ownedIds.has(t)), `non-owned delete target in ${targets.join(",")}`);

test("baseline: reset deletes exactly the three owned records; non-owned same-name records survive", async () => {
  const world = worldWithData(), gh = fakeGitHub();
  const a = await dryRun(world, gh, "2000");
  const r = await execute(world, gh, "2000", a.impactHash);
  assert.equal((r.report as any).conclusion, "reset-complete");
  assert.equal(ownedLeft(world), 0); assert.equal(unownedLeft(world), 2);
  onlyOwnedTargets(r.deleteTargets);
  assert.deepEqual(validateSchema("evidence", r.report).issues, []);
});

const KINDS = ["case", "contact", "account"]; // dataOrder: cases, contacts, accounts -> deletes 1, 2, 3
for (let k = 1; k <= 3; k++) {
  test(`delete ${k} (${KINDS[k - 1]}): request succeeds remotely but the response is lost -> reconciled as absent, no retry`, async () => {
    const world = worldWithData(), gh = fakeGitHub();
    const a = await dryRun(world, gh, `21${k}`);
    const r = await execute(world, gh, `21${k}`, a.impactHash, { failAfterWrite: k });
    assert.equal((r.report as any).conclusion, "reset-complete");
    assert.ok(r.journal.some(e => e.status === "done" && e.detail === "reconciled: record already absent"));
    assert.equal(r.deleteTargets.length, 3, "no retry when the record is already gone");
    assert.equal(ownedLeft(world), 0); assert.equal(unownedLeft(world), 2); onlyOwnedTargets(r.deleteTargets);
  });
  test(`delete ${k} (${KINDS[k - 1]}): request lost before deletion -> record still present, same delete retried once`, async () => {
    const world = worldWithData(), gh = fakeGitHub();
    const a = await dryRun(world, gh, `22${k}`);
    const r = await execute(world, gh, `22${k}`, a.impactHash, { failBeforeWrite: k });
    assert.equal((r.report as any).conclusion, "reset-complete");
    assert.equal(r.deleteTargets.length, 4, "exactly one retry");
    assert.equal(r.deleteTargets[k - 1], r.deleteTargets[k], "the retry targets the same record");
    assert.equal(ownedLeft(world), 0); assert.equal(unownedLeft(world), 2); onlyOwnedTargets(r.deleteTargets);
  });
  test(`delete ${k} (${KINDS[k - 1]}): HTTP 429 -> bounded backoff, then success`, async () => {
    const world = worldWithData(), gh = fakeGitHub();
    const a = await dryRun(world, gh, `23${k}`);
    const r = await execute(world, gh, `23${k}`, a.impactHash, { status429OnWrite: k });
    assert.equal((r.report as any).conclusion, "reset-complete");
    assert.deepEqual(r.sleeps, [1000]);
    assert.equal(ownedLeft(world), 0); assert.equal(unownedLeft(world), 2); onlyOwnedTargets(r.deleteTargets);
  });
  test(`delete ${k} (${KINDS[k - 1]}): HTTP 5xx -> re-read shows present, retried once, success`, async () => {
    const world = worldWithData(), gh = fakeGitHub();
    const a = await dryRun(world, gh, `24${k}`);
    const r = await execute(world, gh, `24${k}`, a.impactHash, { status5xxOnWrite: k });
    assert.equal((r.report as any).conclusion, "reset-complete");
    assert.equal(ownedLeft(world), 0); assert.equal(unownedLeft(world), 2); onlyOwnedTargets(r.deleteTargets);
  });
  test(`delete ${k} (${KINDS[k - 1]}): unresolved after one retry -> incomplete; a new dry run then completes safely`, async () => {
    const world = worldWithData(), gh = fakeGitHub();
    const a = await dryRun(world, gh, `25${k}`);
    const r = await execute(world, gh, `25${k}`, a.impactHash, { failBeforeWrite: [k, k + 1] });
    assert.equal((r.report as any).conclusion, "incomplete");
    assert.equal(ownedLeft(world), 3 - (k - 1), "records before k were deleted; k and later remain");
    assert.equal(unownedLeft(world), 2); onlyOwnedTargets(r.deleteTargets);
    assert.deepEqual(validateSchema("evidence", r.report).issues, []);
    if (k > 1) {
      // Something was deleted, so the approved impact no longer matches: the same request is refused with zero deletes...
      const again = await execute(world, gh, `25${k}`, a.impactHash);
      assert.equal(again.deleteTargets.length, 0);
      assert.equal((again.report as any).assertions.find((x: any) => x.id === "RS-IMPACT-FRESH").status, "fail");
    } else {
      // Nothing was deleted: the live records still equal the approved impact exactly, so the same approval stays valid
      // (it is bound to these exact record ids). It is not re-used here; the new dry run below covers completion.
      const fresh = await dryRun(world, gh, "2599");
      assert.equal(fresh.impactHash, a.impactHash);
    }
    // ...and a new dry run + execute completes.
    const b = await dryRun(world, gh, `26${k}`);
    if (k > 1) assert.notEqual(b.impactHash, a.impactHash);
    const done = await execute(world, gh, `26${k}`, b.impactHash);
    assert.equal((done.report as any).conclusion, "reset-complete");
    assert.equal(ownedLeft(world), 0); assert.equal(unownedLeft(world), 2); onlyOwnedTargets(done.deleteTargets);
  });
}
test(`429 beyond the retry budget (${MAX_THROTTLE_RETRIES}) stops as incomplete without deleting anything else`, async () => {
  const world = worldWithData(), gh = fakeGitHub();
  const a = await dryRun(world, gh, "2700");
  const r = await execute(world, gh, "2700", a.impactHash, { status429OnWrite: [1, 2, 3, 4] });
  assert.equal((r.report as any).conclusion, "incomplete");
  assert.equal(ownedLeft(world), 3); assert.equal(unownedLeft(world), 2);
  assert.equal(r.sleeps.length, MAX_THROTTLE_RETRIES);
});
test("journal and report carry no record ids or binding values in any recovery path", async () => {
  const world = worldWithData(), gh = fakeGitHub();
  const a = await dryRun(world, gh, "2800");
  const r = await execute(world, gh, "2800", a.impactHash, { failAfterWrite: 1, status429OnWrite: 3, status5xxOnWrite: 5 });
  const blob = JSON.stringify(r.report) + JSON.stringify(r.journal);
  assert.doesNotMatch(blob, /00000000-0000-0000-000[34]-/);
  for (const v of Object.values(SYNTHETIC_BINDINGS)) assert.ok(!blob.toLowerCase().includes(v.toLowerCase()));
});
