# preflight report: fail (scope: preflight)

- **Scenario:** retail-delayed-order-chat 0.1.0
- **GitHub Environment:** development
- **Run:** 4700000001
- **Commit:** 0a1b2c3
- **Started:** 2026-12-02T12:00:00Z
- **Finished:** 2026-12-02T12:00:09Z
- **Package hash:** sha256:638970c68ebebb2fece154d950e5c7a4f56ebde39b0425ef55372fb78a29b8c5
- **Plan hash:** sha256:9ca0f9aee5f6d7e79cbcb9ba8fabaea5208920913f190ac10cf37b50ea6910c7
- **Bindings fingerprint:** hmac-sha256:865e45ae51e287deda83955bc2134224d033391daf7283e3d431775f1dc5bb52

## Failing

- V-AG-01 (fail): Live agent settings match source
- PF-PLAN-01 (fail): Plan is executable (no conflict, required drift, missing prerequisite or unsupported item)

## Remaining before this can be called complete

- none

## Needs manual evidence

- V-CN-03 (manual-evidence-required): Connector Test tab GetOrder(DELAY-1001)

## Plan summary

- Executable: no (blockers: 1, warnings: 0)
- create: 3
- manual-drift: 1
- manual-present: 2
- reuse-owned: 5

## Assertions

| ID | Status | Description | Expected | Actual |
|---|---|---|---|---|
| PF-ID-01 | pass | OIDC identity is bound to the factory application user | `"bound"` | `"bound"` |
| PF-ID-02 | pass | Factory roles are on the allow-list (never System Administrator) |  |  |
| PF-PROFILE-01 | pass | Profile d365-cs-unified-routing-v1 tables and solutions present |  |  |
| PF-BIND-01 | pass | Required bindings resolved | `"resolved"` | `{"DATAVERSE_URL":"<DATAVERSE_URL>","resolved":12}` |
| V-WS-01 | pass | Workstream exists exactly once by name |  |  |
| V-AG-01 | fail | Live agent settings match source | `{"useModelKnowledge":false}` | `{"useModelKnowledge":true}` |
| V-CN-03 | manual-evidence-required | Connector Test tab GetOrder(DELAY-1001) |  |  |
| PF-PLAN-01 | fail | Plan is executable (no conflict, required drift, missing prerequisite or unsupported item) | `{"executable":true}` | `{"executable":false,"blockers":1}` |

## Notes

- Provisional bindings (pending M0-B): CONNECTOR_API_NAME, CONNECTOR_MI_SUBJECT, CONNECTION_ID.
