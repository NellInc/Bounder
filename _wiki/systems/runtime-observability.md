# Runtime Reliability and Fleet Observability

<!-- wiki:type = system -->
<!-- wiki:scope = bounder -->
<!-- wiki:created = 2026-08-31 -->
<!-- wiki:updated = 2026-12-26 -->
<!-- wiki:status = active -->

## Summary

Bounder's observability reference gives Guardian heartbeats, Fleet snapshots, Fleet transition events, and a public continuity projection one coherent state model. The deployed staging continuity feed that the homepage verifies is produced independently of this model and does not fit its budgets; see the freshness bounds below. It is a simulation and integration contract. Deployed Guardian behavior, Fleet capacity, hardware performance, and physical safety remain unverified until the confirmed external owners implement and measure it. (`runtime/observability/guardian-fleet-state.js:17-31 "simulation-reference-observability-only"`; `system/bounder-system.v1.json:1740 "Do not present reference observability budgets as deployed Guardian or Fleet performance."`)

## Authority Separation

Heartbeats are signed observations. Fleet can classify a Guardian as healthy, degraded, held, recovering, or unreachable. That classification never grants, broadens, or revokes a physical permission. The local Guardian continues to derive authority from verified policy, fresh evidence, checkpoint floors, and continuity leases. (`tests/guardian-fleet-observability.test.js:74-125 "heartbeat validation derives"`; `guides/INTEGRATION.md:133 "They never grant, broaden, or revoke permission."`)

Network loss therefore has two separate consequences:

1. Fleet observation becomes `unreachable` after the heartbeat expires.
2. Guardian authority changes only when its local policy, evidence, checkpoint, or continuity rule requires a hold.

**Working if:** heartbeat loss changes Fleet observation while producing no new allowed decision.

## Advisory review

Review is optional. The caller selects a summary or an approved brief. A provider disagreement retains the stronger action, with confidence attributed to its source. Review never grants command authority. (`guides/INTEGRATION.md:163-198 "fleet-summary-v1"`; `runtime/observability/decision-triage.js:348-370 "strongerAction"`)

## Contract Family

| Contract | Visibility | Purpose | Privacy boundary |
|---|---|---|---|
| `creedspace-bounder-telemetry-envelope/v1` | Private transport | Ed25519 over exact payload bytes with kind and key-id binding; the verifier also binds the key to one subject | Contains an encoded private payload |
| `creedspace-bounder-guardian-heartbeat/v1` | Fleet private | One Guardian boot, sequence, authority inputs, decision summary, audit backlog, resources, state, and reason | Contains Guardian identity |
| `creedspace-bounder-fleet-snapshot/v1` | Fleet private aggregate | Counts, cohorts, sequence ranges, latency maxima, audit state, completeness, and health | Contains no Guardian identity |
| `creedspace-bounder-fleet-event/v1` | Fleet private | Content-addressed meaningful state, boot, policy, checkpoint, or reachability transition | Contains Guardian identity |
| `bounder-continuity-evidence/v1` | Public aggregate | Complete healthy 100-Guardian continuity proof | Contains no private diagnostic detail |

The schemas close every object to unknown fields and bound identities, counters, timestamps, and encoded payload size. (`schemas/creedspace-bounder-telemetry-envelope-v1.schema.json:1-41`; `schemas/creedspace-bounder-guardian-heartbeat-v1.schema.json:1-122`; `schemas/creedspace-bounder-fleet-snapshot-v1.schema.json:1-126`; `schemas/creedspace-bounder-fleet-event-v1.schema.json:1-51`)

All four observability schemas enter the public build through the recursive `schemas` allowlist. Release v1.0.4 predated them and did not pin their bytes. Manifest v2 pins all four from v1.1.0 onward, both as decision-producer contract inputs and as publisher files, and names the private decision producer explicitly, so the earlier hold on producer identity is closed. Historical manifests remain byte-immutable. (`scripts/build-site.mjs:10-19 "canonicalPublicPaths"`; `release/bounder-reference-v1.0.4.manifest.json:1-172`; `release/bounder-reference-v1.1.1.manifest.json:11-16 "decision_producer"`; `release/bounder-reference-v1.1.1.manifest.json:232-265`; `release/bounder-reference-v1.1.1.manifest.json:582-615`)

`npm run inspect` compares the public schema inventory against the manifest for the *current* `VERSION`, not against the newest sealed manifest. During a release cycle whose manifest is not yet sealed it therefore reports every public schema as unpinned; that is the mechanism working, not a regression. (`scripts/system-inspect.mjs:122-139 "unpinnedPublicSchemas"`)

**Working if:** any public schema added after the last sealed release appears in the built artifact and is reported as unpinned until the next authorized release seals it.

Two contract details are now tighter than the original publication. The telemetry envelope's `public_key_id` is not yet a third: its schema pattern is still the unanchored `\S`, while the runtime applies the anchored identity check, so the schema accepts ids the verifier refuses until the producer publishes the anchored pattern. (`schemas/creedspace-bounder-telemetry-envelope-v1.schema.json:38 "pattern"`) The `identity` pattern in the heartbeat, snapshot, and event schemas is anchored end to end, so an identifier can no longer smuggle a leading, trailing, or embedded line terminator past a bare `\S` match. `expected_guardians` takes a `positive` definition with a minimum of 1, because a snapshot that expects no Guardian describes no fleet. (`schemas/creedspace-bounder-guardian-heartbeat-v1.schema.json:91 "identity"`; `schemas/creedspace-bounder-fleet-event-v1.schema.json:41 "identity"`; `schemas/creedspace-bounder-fleet-snapshot-v1.schema.json:107-109 "positive"`; `schemas/creedspace-bounder-fleet-snapshot-v1.schema.json:18 "expected_guardians"`)

These four schemas are shared contracts that the private decision producer must carry byte for byte. Any change here must land in the producer in lockstep, or `npm run verify:producer` fails the contract-parity comparison. (`scripts/verify-producer-derivation.mjs:13-27 "SHARED_CONTRACTS"`)

Signed telemetry is parsed by the same strict parser as signed policy, reached through the narrow `runtime/json/policy-json.js` seam, so a duplicate object key or a non-UTF-8 byte fails identically on both paths and the payload byte limit is applied once. (`tests/guardian-fleet-observability.test.js:680-729 "signed-policy parser"`; `runtime/json/policy-json.js:1-12 "parseStrictJSON"`)

## Guardian State Derivation

The reference derives state in this order:

1. Checkpoint rollback, unverified policy, expired policy, or expired continuity lease produces `held`.
2. A declared restart or checkpoint restoration produces `recovering`.
3. Evidence lag, audit backlog, resource pressure, or partial connectivity produces `degraded`.
4. A structurally valid observation without those conditions produces `healthy`.
5. Fleet classifies a missing or expired observation as `unreachable`.

The heartbeat's declared state and reason must equal the result derived at generation time. Fleet re-checks the absolute deadlines at observation time: signed policy expiry, continuity-lease expiry, and heartbeat liveness. A still-valid heartbeat therefore cannot preserve a healthy classification past a lapsed policy or lease. Evidence age is different. It is a rolling Guardian-local reading, and Fleet cannot see evidence refreshed after the heartbeat, so Fleet judges evidence lag as the Guardian declared it at `generated_at`. Re-ageing it at observation time would mark every healthy Guardian degraded between heartbeats whenever its evidence bound is shorter than its reporting interval. A Guardian whose evidence goes stale reports at once, because a state change schedules an immediate heartbeat, and heartbeat expiry caps any remaining staleness. A Guardian cannot claim healthy while its own fields prove a hold or degradation. (`tests/guardian-fleet-observability.test.js:74-125 "heartbeat validation derives"`; `tests/guardian-fleet-observability.test.js:273-309 "a healthy Fleet"`)

Liveness is measured from Fleet's own receive time as well as the Guardian's clock: a heartbeat stops counting at the earlier of its declared `expires_at` and its receive time plus the validity window. A Guardian clock running ahead, within the accepted five-minute skew, therefore cannot stretch its own reachability beyond one validity window. The receive time can only shorten liveness. Every Fleet-side entry point that classifies a heartbeat (`classifyGuardianHeartbeat`, both aggregation modes, `projectPublicContinuityFromHeartbeats` and `deriveFleetEvents`) requires that receive time and refuses to classify without it, so liveness never silently falls back to the Guardian-declared expiry. The replay guard records it at acceptance and returns every tracked Guardian's receive time from `receiveTimes()`. (`tests/guardian-fleet-observability.test.js:743-779 "bounded by Fleet receive time"`; `tests/guardian-fleet-observability.test.js:757-775 "guard.receiveTimes()"`)

## Ordering and Restart Safety

The replay guard tracks each Guardian's Fleet identity, active boot epoch, retired boot epochs, heartbeat sequence, generation and receive times, policy sequence, and checkpoint sequence. It rejects duplicate or reordered heartbeats, policy rollback, checkpoint rollback, and reuse of a retired boot epoch. Failed validation never advances a floor. Within one boot the signed heartbeat sequence is the replay defence; a `generated_at` that steps back under a higher sequence is a corrected Guardian clock, counted as a `clock_regressions` diagnostic rather than locking the Guardian out. Across a boot change, time ordering stays strict. (`tests/guardian-fleet-observability.test.js:157-184 "createGuardianHeartbeatGuard"`)

The guard accepts either a heartbeat or the frozen result of telemetry verification, and in the second case re-checks the key's subject binding before any floor moves. Signed telemetry binds each key to one subject: a Guardian key signs only its own heartbeats and events, and only a Fleet aggregator key signs snapshots. Without that binding, a key enrolled for one Guardian could sign heartbeats for another and raise its sequence floors until its genuine heartbeats were refused. (`tests/guardian-fleet-observability.test.js:816-851 "telemetry signing keys"`; `tests/guardian-fleet-observability.test.js:832-865 "keyBindings"`)

A Guardian that leaves the expected inventory can be retired from the guard, which releases its capacity. The guard keeps no tombstone: a retired id re-entering aggregation is refused by the inventory check, and its key's subject binding is revoked with the device. (`tests/guardian-fleet-observability.test.js:796-814 "guard.retire"`)

Boot history is bounded. Exhaustion fails closed and requires an explicit persistence or rotation design from the deployed owner.

**Working if:** replaying any accepted heartbeat or retired boot epoch fails while a later valid heartbeat still advances from the last accepted state.

## Fleet Aggregation and Public Projection

Aggregation starts with an expected Guardian inventory. It validates every observation, rejects unknown or duplicate Guardians and platform disagreement, accounts for missing and expired observations, and emits only counts and maxima. A snapshot expires at the first deadline that would change any summarised Guardian's classification: its liveness, its signed policy expiry, or its continuity lease. (`tests/guardian-fleet-observability.test.js:186-222 "aggregateFleetSnapshot"`)

Aggregation has two modes. Quarantine admits at most twice the configured Fleet maximum while strict mode caps the batch at inventory size. (`tests/guardian-fleet-observability.test.js:341-370 "bounded surplus reports"`) The strict mode, `aggregateFleetSnapshot`, fails the whole cycle closed on any contract violation, so its callers pass only guard-accepted, inventory-matched heartbeats. The quarantining mode, `aggregateFleetObservations`, sets aside a heartbeat that fails validation, names an unknown Guardian or the wrong Fleet or platform, has no Fleet receive time, or duplicates another heartbeat. Every copy of a duplicate is rejected. An expected Guardian without a surviving valid heartbeat counts as missing, making the snapshot incomplete and unhealthy. An extra report from a foreign Guardian leaves an otherwise complete snapshot unchanged. The Fleet-private `rejected` list records every quarantined report in input order. A missing receive-time collection, like an invalid inventory, is a caller error and fails the cycle in both modes. (`tests/guardian-fleet-observability.test.js:341-370 "snapshot.observed_guardians"`; `tests/guardian-fleet-observability.test.js:311-339 "aggregateFleetObservations"`)

The public projection is deliberately narrower. It requires exactly 100 expected and observed Guardians, exactly one completed evaluation per Guardian for the cycle, complete health, zero decision failures, zero queued audits, and a nonempty count for every published platform cohort. The snapshot carries only fleet-wide sums, so the per-Guardian count is derived from the same heartbeats by `projectPublicContinuityFromHeartbeats` and must be supplied explicitly to `projectPublicContinuity`; without it the projection is refused. `signed_audits` counts one signed audit per published platform cohort (six), not one per Guardian. The projection exposes only the fields already accepted by the public continuity verifier. (`tests/guardian-fleet-observability.test.js:233-271 "projectPublicContinuity"`; `continuity-evidence.js:84-126 "validateContinuityEvidence"`)

Three freshness bounds apply, and they are not the same bound. The reference projection inherits the snapshot's lease, at most the 90-second heartbeat validity window. The deployed public continuity feed is produced independently of this reference and signs its own, longer lease; this repository does not derive it. The browser accepts any signed lease of up to 30 minutes. (`runtime/observability/guardian-fleet-state.js:17-31 "heartbeat_validity_ms"`; `continuity-evidence.js:14 "MAX_VALIDITY_MS"`; `guides/INTEGRATION.md:163-169 "issued a proof about every five minutes"`)

The staging feed could not be emitted by `projectPublicContinuity`. Envelopes fetched from the live feed and verified with the pinned key on 24 December 2026 carried issue times on a five-minute grid, each with a 900-second lease and a `cycle_duration_ms` of roughly 47,000. The reference snapshot validator refuses a lease longer than the 90-second heartbeat validity, so the reference model would reject them. It also refuses a cycle longer than that window, which the cycles of roughly 108,000 to 114,000 milliseconds seen on 26 September 2026 would have failed. Each observation is a snapshot of the feed on its date; the homepage monitor's refresh schedule assumes the same cadence. (`continuity-evidence.js:487-491 "roughly every five minutes with a 15-minute lease"`) Aligning the two would need either a separate public-projection budget in the reference model or a staging producer that runs inside the reference budgets; neither is claimed here. (`tests/guardian-fleet-observability.test.js:186-211 "validity window"`; `runtime/observability/guardian-fleet-state.js:708-868 "Fleet cycle duration exceeds the observability window"`)

Sequence ranges carry separate floors. A policy sequence starts at 1, but checkpoint sequence 0 is a legal observation: a Guardian that has never taken a checkpoint is not a malformed one. Only a snapshot with no observed Guardian at all must report a zeroed range. (`tests/guardian-fleet-observability.test.js:567-602 "checkpoint sequence 0"`)

**Working if:** any degraded, held, recovering, unreachable, incomplete, failed, or audit-backlogged snapshot refuses public projection.

## Transition Events and Heartbeat Cost

Events are emitted for connection, degradation, hold, recovery, unreachability, restart, policy advance, and checkpoint advance. Repeated identical state emits no event. A first-contact heartbeat that is already held, degraded, or expired emits its state event alongside `guardian_connected`, so the Fleet never records a connection without recording the state it connected in. Each event identifier is the SHA-256 digest of its canonical event body, and the signed envelope protects the exact transmitted bytes. (`tests/guardian-fleet-observability.test.js:372-404 "Fleet events are deterministic"`; `tests/guardian-fleet-observability.test.js:462-508 "verifyTelemetryEnvelope"`)

Healthy Guardians report every 30 seconds, extending to 40 seconds after ten stable observations. Degraded, held, and recovering Guardians report every 5 seconds. A transition is immediate. Deterministic jitter is bounded to ten percent. Supply the heartbeat for shorter leases. The scheduler caps two worst-case delays plus the delivery margin below the declared lifetime. One-loss tolerance assumes a common bound and delivery within that margin. Without a heartbeat the legacy schedule assumes the full 90-second lifetime. (`tests/guardian-fleet-observability.test.js:433-460 "two jittered delays"`) (`runtime/observability/guardian-fleet-state.js:17-31 "DEFAULT_OBSERVABILITY_BUDGETS"`; `tests/guardian-fleet-observability.test.js:420-431 "one lost report"`; `tests/guardian-fleet-observability.test.js:406-415 "planHeartbeatDelay"`)

## Testing and Performance Proof

`npm run test:observability` covers exact schemas, state derivation, loss, delay, duplication, reordering, skew and receive-time liveness, restart, rollback, partial rollout, lease expiry, snapshot deadlines, quarantine, public projection, events, scheduling, signatures, key-to-subject binding, and strict JSON.

The benchmark checks four synthetic workloads of 10,000 Guardians. Synchronized and staggered arrivals provide complete healthy snapshots. A tenth of reports expire in the third workload and a tenth are absent in the fourth. Each workload warms once and checks all three measured results against expected counts. Median process CPU and payload sizes gate the result. Wall time is diagnostic. The measurements establish neither deployed capacity nor hardware or decision latency. (`scripts/benchmark-observability.mjs:62-100 "staggerMs"`, `scripts/benchmark-observability.mjs:110-175 "aggregationCpuMs"`, `scripts/benchmark-observability.mjs:203-222 "workloads"`)

`npm run check:changed -- --paths runtime/observability/guardian-fleet-state.js` derives the runtime proof route without spending build or browser resources. A telemetry-schema path adds publication build and browser proof because those contracts are public. (`system/bounder-system.v1.json:1283 "observability_runtime"`; `scripts/lib/system-model.mjs:214-236 "planForPaths"`)

## Deployment Handoff

The website repository owns these published contracts, the pure reference model, and their tests. The final Guardian producer and Creed Space Fleet backend own integration. The decision producer is now identified — private `NellInc/Bounder-from-org` on `master` — but the Fleet backend owner and the deployed heartbeat integration are still unverified, and no deployment path is established, so this implementation does not modify the observed external checkout or claim live benefit. (`release/bounder-reference-v1.1.1.manifest.json:11-16 "decision_producer"`; `system/bounder-system.v1.json:1739 "The Fleet backend owner and deployed Guardian heartbeat integration remain unverified."`)

The deployment gate requires:

1. Confirmed producer and Fleet owners at immutable revisions.
2. Equivalent Go and backend validators generated from or tested against these contracts.
3. Persisted replay and boot-epoch floors.
4. Device-key enrollment, rotation, revocation, and custody review.
5. Load, soak, partition, restart, and rollback measurements in the target environment.
6. A separate physical safety and human approval process.

## Provenance

- Sources consulted: runtime observability modules, public schemas, existing continuity verifier, integration guide, system descriptor, benchmark, and deterministic tests
- Last verified against sources: 2026-09-26

## See Also

- [[bounder:systems/system-architecture]]
- [[bounder:flows/agent-operating-loop]]
- [[bounder:seams/evidence-provenance]]
- [[bounder:domain/physical-interlock]]
