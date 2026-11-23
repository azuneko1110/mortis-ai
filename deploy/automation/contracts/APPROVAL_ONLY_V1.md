# Phase 2.4B.2 approval-only contract v1

This contract applies exclusively to operator approval acceptance testing on the isolated rehearsal instance identified by the approval policy. Production access is prohibited.

No Mortis AI application containers are running on the rehearsal host. No live application baseline has been observed. The frontend and backend baseline references are synthetic test inputs copied from the selected verified published release. Their equality with the candidate references provides no evidence of deployed application state.

Permitted operations are limited to the following.

- Independent release evidence verification.
- Operator review and Ed25519 signing.
- Host-local approval publication.
- Read-only approval matching.
- Approval expiry and revocation testing.
- Linux identity and filesystem permission checks.

The restricted SSH transport runs a fixed harmless command and cannot publish approvals. This contract grants no deployment execution authority. Docker, Docker Compose, database installation or migration, and application activation are prohibited.

A future execution phase requires a distinct reviewed execution contract and independent observation of the live starting frontend and backend image pair.
