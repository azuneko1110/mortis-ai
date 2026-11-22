# Disposable deployment rehearsal

The implemented operations are offline request admission, an in-memory manifest check, and a local execution simulation with a test-only fake engine. The tests use synthetic evidence and a private temporary ledger. A successful admission response is `recorded_offline`. It is a historical receipt with no executable work attached to it. The modules have no CLI, SSH listener, network client, subprocess invocation, privilege grant or worker.

The [Phase 2.2 rehearsal design](PHASE_2_2.md) specifies the independent operator approval flow, fixed disposable target, execution state transitions, crash recovery and provisioning gates.

The [Phase 2.3 simulation](PHASE_2_3.md) implements the execution ledger and demonstrates interrupted activation, lost responses and evidence-based recovery using independent local fixtures.

## Choosing the host boundary

| Decision | A. Forced SSH command and one fixed privileged entry point | B. Forced SSH relay and socket-activated local dispatcher |
|---|---|---|
| Privileges and injection | The transport account can invoke one administrator-installed entry point with fixed arguments. That entry point reads bounded JSON on stdin and checks local policy. It must keep all executable paths, imports, environment and argument construction under administrator control. | The transport account can submit to one permission-controlled Unix socket. The service sets its own identity and environment. The service must enforce the same parser and authorization rules. |
| Reuse of the engine | After authorization, one local adapter maps approved scope and mode to the existing engine. Its account and Docker access still need review. | The same adapter runs in a service context with process-scoped credentials. A service unit alone does not satisfy the engine's account, sudo or host checks. |
| Provenance and replay | Independent local approval and a persistent request ledger. | The same approval and ledger. Opening a socket authenticates neither a release nor an approval. |
| SSH interruption | A synchronous call may finish, stop, or lose its reply. Persist intent before execution, query by ID and reconcile uncertainty. | A separately supervised worker can outlive the client. Its claim, result persistence and disconnection handling still need to be designed and tested. |
| Operations and testing | One intake protocol and one local entry point. Test privilege denial and disconnects on a disposable VM. | Adds socket and service units, socket ownership, process lifecycle, and IPC tests. Useful if unattended completion after disconnect becomes a requirement. |

**Choose A for the first rehearsal.** One developer can inspect the approval, the receipt and the release journal. This choice accepts manual reconciliation after an interrupted execution. Revisit B if a worker must reliably finish without a connected caller. Both options must keep Docker-level privileges away from the SSH identity. OpenSSH's forced command still needs forwarding, PTY and user-controlled startup configuration restricted separately. [OpenSSH server manual](https://man.openbsd.org/sshd_config#ForceCommand) · [systemd socket manual](https://www.freedesktop.org/software/systemd/man/latest/systemd.socket.html)

## Who can authorize what

1. **Release evidence.** Phase 1 verifies the canonical publisher and CI for the commit, the artifact ZIP and both images. Its current output is a human-readable summary. The verifier run's own SHA identifies the verification code. The publisher SHA identifies the candidate. They may differ. A green summary or a digest supplied over SSH cannot create an approval.
2. **Independent approval.** For the first VM rehearsal, use a local operator approval file. A trusted operator-side tool must independently replay the reviewed Phase 1 checks using read-only GitHub/GHCR access, authenticate the successful canonical verifier run and exact attempt on main, and correlate its selected publisher inputs. Compute the manifest digest from the exact root `release.json` bytes in the verified ZIP. Bind those bytes, the archive digest, artifact ID and both qualified image references to the verified publisher and verifier identities. The operator then chooses the target, scope, mode, request ID and validity interval and places the complete record in a host-admin-controlled directory through a channel independent of the transport identity. This evidence collector and approval provisioning are **future work**. Current tests supply independent synthetic fixtures.
3. **SSH submission.** A future runner may present the same structured request over a dedicated, restricted identity with an independently pinned host key. All request fields are public selectors. The host loads its own approval by validated ID and compares every parsed field. An isolated rehearsal instance has its own random target ID and its own ledger. Possession of a transport credential alone cannot mint approvals. For a single developer the same human can make the approval using separate administrator access. A two-person approval policy would require a second reviewer.
4. **Local privileges.** In a real installation the administrator would own the approval files and their ancestor directories, including the separately installed code and policy. The SSH identity must have no write access to these, the ledger, the engine, the approved manifest or Compose configuration. The ledger writer needs access to a private local-filesystem directory. The foundation accepts paths only from trusted embedding code. Its tests use the current UID as the fixture owner. They do not establish operating-system isolation between real accounts.
5. **Execution boundary.** Any future privileged entry point must make the authorization and journal checks itself and use the independently acquired, rehashed manifest. Do not pass user paths or handler-generated shell text across this boundary. A dedicated SSH account gets neither Docker group membership nor arbitrary sudo. If sudo is chosen, scope it to one administrator-owned executable with no caller-supplied arguments or environment. Running the existing engine as root would violate its `deploy` ownership contract. A separately reviewed executor identity and Docker invocation are prerequisites for unattended execution. Until then the operator can exercise the real engine separately on the isolated VM.

## Offline wire contract

Version 1 accepts a UTF-8 JSON object of at most 4096 bytes. Unknown, missing or duplicate fields are refused. Field names and types are fixed.

| Fields | Meaning |
|---|---|
| `version`, `target`, `request_id` | Integer 1, `rehearsal-` plus 32 lowercase hex characters, and a separate 32-hex one-use ID. The operator generates the IDs using a secure random generator. |
| `scope`, `mode` | `frontend`, `backend` or `full` for scope. Choose `preflight` or `apply` for mode. Both image identities are mandatory for every scope. |
| `issued_at`, `expires_at` | Positive integer Unix seconds. The admission clock must fall within the half-open interval for a first receipt. Maximum lifetime is one hour. |
| `publisher_run_id`, `publisher_attempt`, `commit` | Positive integer run and attempt IDs and a full lowercase 40-hex source SHA for the canonical Mortis publisher. |
| `verifier_run_id`, `verifier_attempt`, `verifier_sha` | The exact verification run, attempt and trusted code revision. |
| `artifact_id`, `archive_digest`, `manifest_digest` | Positive artifact ID and two `sha256:<64 lowercase hex>` values. Archive bytes and manifest bytes are hashed separately. |
| `frontend_image`, `backend_image` | Exact canonical Mortis GHCR references qualified by SHA-256 digest. |

A SQLite write transaction serializes concurrent admissions. For a fresh approved ID it stores the SHA-256 of the canonical request and the receipt time. The approval file retains the corresponding fields. The handler returns after commit. A repeated matching request, with the approval still present, reads the original receipt even after expiry. Revocation removes approval for further submissions. Substituted input is refused. If an administrator reuses a recorded ID for different approved content, the ledger enters a persistent review hold. Invalid or unavailable storage fails closed. A missing ledger requires investigation. Restoring an old ledger or silently creating an empty replacement could erase replay history.

Replies contain only a fixed status plus the validated ID and original receipt time on success, or a fixed reason code on refusal. The production release journal has a different purpose: it records the effects of an actual release. Never consume an offline receipt as a job after connecting an executor.

## Before a real disposable VPS test

1. Review the request and approval formats, identity separation, evidence acquisition, expiry and revocation. Validate the canonical workflow paths and reviewed verifier revision independently. Test changing the ZIP, manifest or image after approval. Ensure that the exact manifest checked is also the one handed to the engine.
2. Prepare a disposable target with its own SSH host key, DB, volumes, credentials, local network and test TLS trust. Isolate production routes and credentials. The existing engine fixes the hostname `mortis-ai-prod-01`, UID name `deploy`, base `/opt/mortis-ai/deploy`, project and volume/network names, database `mortis_ai_production`, expected Compose/Caddy hashes, and TLS origin and loopback probe for `mortisai.app`. The database name also appears in SQL. PG17, COMPLETE installation, V1–V19 history, the cached-image checks, and the exact legacy verifier exception are release gates.
3. To exercise the same logic with distinct rehearsal identities, review a thin rehearsal-only entry point with a fixed, installed target contract. Share the engine's planning, schema validation, locking, activation and journal code. Keep the production entry point bound to its original constants. Supply independently reviewed rehearsal file hashes, TLS hostname, expected database and project identities. Keep all schema and HTTPS checks active. No dispatch input, environment switch or skip flag may select or relax the production contract. Add regression coverage before adapting the engine.
4. Review the restricted account and exact privilege transition on paper first. Then on the isolated VM test the pinned host key, fixed command, a deadline and a 4097-byte maximum read from stdin, denied forwarding, denied arbitrary commands, denied policy/ledger writes, and absence of Docker access for that account. Check that the restricted executor can access just the approved inputs and the reviewed engine has the Docker capabilities its checks require.
5. Before enabling execution, persist a distinct execution intent under lock and correlate its request ID with the engine's release record. Preserve the deployment-directory lock for manual and automated callers. Recheck approval expiry, current evidence and expected starting pair immediately before the first live operation. Detect residual verifiers, incomplete journals and unknown outcomes. Block new operations pending operator reconciliation. A disconnect or lost acknowledgement leads to status lookup and operator reconciliation.
6. Rehearse no-op and cold-cache preflight, each approved scope, backend-first full activation, health failure and disconnect before and after activation. Plain engine preflight expects cached verified digests. Provision them separately for the rehearsal. The installer runs verification only. Migration-bearing releases still use the separate maintenance procedure.

Run the local fixtures from the repository root:

```sh
python3 -B -m unittest discover -s deploy/tests -p 'test_rehearsal_request.py' -v
```
