# preflight report: preflight-complete-with-manual-evidence (scope: preflight)

- **Scenario:** retail-delayed-order-chat 0.1.0
- **GitHub Environment:** development
- **Run:** 4700000001
- **Commit:** 0a1b2c3
- **Started:** 2026-12-02T12:00:00Z
- **Finished:** 2026-12-02T12:00:09Z
- **Package hash:** sha256:638970c68ebebb2fece154d950e5c7a4f56ebde39b0425ef55372fb78a29b8c5
- **Plan hash:** sha256:709a68ebfa14228da2c242fb4244e32af6053ee9d2c4d2333cb46c8baea9bcfd
- **Bindings fingerprint:** hmac-sha256:865e45ae51e287deda83955bc2134224d033391daf7283e3d431775f1dc5bb52

## Failing

- none

## Remaining before this can be called complete

- none

## Needs manual evidence

- V-CN-03 (manual-evidence-required): Connector Test tab GetOrder(DELAY-1001)

## Plan summary

- Executable: yes (blockers: 0, warnings: 0)
- create: 3
- manual-present: 3
- reuse-owned: 5

## Assertions

| ID | Status | Description | Expected | Actual |
|---|---|---|---|---|
| PF-ID-01 | pass | OIDC identity is bound to the factory application user | `"bound"` | `"bound"` |
| PF-ID-02 | pass | Factory roles are on the allow-list (never System Administrator) |  |  |
| PF-PROFILE-01 | pass | Profile d365-cs-unified-routing-v1 tables and solutions present |  |  |
| PF-BIND-01 | pass | Required bindings resolved | `"resolved"` | `{"DATAVERSE_URL":"<DATAVERSE_URL>","resolved":12}` |
| V-WS-01 | pass | Workstream exists exactly once by name |  |  |
| V-AG-01 | pass | Live agent settings match source | `{"useModelKnowledge":false}` | `{"useModelKnowledge":false}` |
| V-CN-03 | manual-evidence-required | Connector Test tab GetOrder(DELAY-1001) |  |  |
| PF-PLAN-01 | pass | Plan is executable (no conflict, required drift, missing prerequisite or unsupported item) | `{"executable":true}` | `{"executable":true,"blockers":0}` |

## Notes

- Provisional bindings (pending M0-B): CONNECTOR_API_NAME, CONNECTOR_MI_SUBJECT, CONNECTION_ID.
