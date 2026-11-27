# Payload-bound tool-approval contract for Mastra (toolCallId, args digest, deny, fail-closed)

Independent engineering lab by Amy Villa. **Not affiliated with or endorsed by Mastra.** It cites public issues and status updates by link; the reporters and maintainers did that work, and this repository does not claim to have discovered any of it. The goal is the fix side: reconciliation, safe repair and regression tests.

> **This is a model, not Mastra's product.** The code here re-creates the failure path *as it is described in the public sources below*, plus a read-only reconciler and a guarded alternative. Nothing in this repository was run against Mastra's code, service, API or infrastructure. Numbers below are measurements of this model, not of Mastra.

## The problem (public sources, checked 27 Nov 2026)

| What the source describes | Source | Date (UTC) | Status on 27 Nov 2026 |
|---|---|---|---|
| #31733 Global requireToolApproval: no toolCallId, no reason, no deny; in unattended runs (schedule/webhook) 'ask' waits forever | [link](https://github.com/mastra-ai/mastra/issues/31733) | 2026-11-27 | OPEN (needs triage) |
| #31769 Parity scenarios fail some full runs of core's unit tests (durable and evented, load-dependent) | [link](https://github.com/mastra-ai/mastra/issues/31769) | 2026-11-27 | OPEN |

An approval policy can't be tied to the specific tool call it approved. It can't explain itself, and it can't deny. In a run nobody is watching, 'ask' hangs forever (#31733). Durable and evented execution don't reliably produce the same result under load (#31769).

## What this lab models
`approval-contract.ts`: an ApprovalGate that turns a policy decision into a request bound to toolCallId + SHA-256 args digest + expiry, resolves answers only against the call actually about to run, makes each approval single-use, carries a reason for run/ask/deny, and fails closed with a reason when the run is unattended. `run-lab.ts` drives 1,000 synthetic calls with adversarial answers.

Approach, in three parts (the same pattern as the [Inngest Run Integrity Auditor](https://github.com/Amyvdev1/inngest-run-integrity-audit)):
1. **Reproduce** the described failure deterministically (seeded, no network beyond 127.0.0.1).
2. **Reconcile** read-only: compare what was accepted or promised with what actually happened, and sort every item into named buckets.
3. **Repair safely** where it applies: a deduplicated plan pinned to a SHA-256 digest, approved by someone other than the proposer, with an expiry, and idempotent when applied again.

## Run it
Requirements: Node.js 23.6 or newer (runs TypeScript directly; no npm install). No credentials, accounts or containers.

```bash
node --test approval-contract.test.ts && node run-lab.ts
```
Outputs land in `results/` (`test-output.txt`, `run-output.txt`, `measurements.json`). The committed copies are from the run on 27 Nov 2026.

## Measured results (this model, 27 Nov 2026)
- 8/8 tests pass (5 negative: cross-call approval, arg tampering, expiry, replayed approval, unattended run).
- 1,000 synthetic calls (30% need approval, 40% unattended): 700 run, 176 asked, 124 denied with a reason. 124 unattended approvals failed closed immediately; 0 left waiting. Baseline shape (boolean policy) was still waiting when cut off at 200 ms.
- 175 of 175 cross-call approval replays blocked; 36 of 36 argument-tamper attempts blocked; 1,211 audit rows each carry toolCallId and args digest; whole run took under 10 ms.

## Tests, including negative tests
8 tests in total. Negative tests (things that must **not** be flagged, or must be refused):
- `approval-contract.test.ts`: NEGATIVE: approval for call A cannot authorize call B
- `approval-contract.test.ts`: NEGATIVE: args changed after approval request are refused
- `approval-contract.test.ts`: NEGATIVE: expired approval is refused
- `approval-contract.test.ts`: NEGATIVE: one approval cannot be replayed

## NOT TESTED
- Not wired into Mastra's agent loop, AG-UI interrupts or MCP tool sources.
- A #31769 durable-vs-evented parity reconciler is not built in this lab.
- Not run against Mastra's product, staging or production in any form.

## Related work
- [Inngest Run Integrity Auditor](https://github.com/Amyvdev1/inngest-run-integrity-audit): the same reconcile-and-safe-replay pattern, measured against a real self-hosted Inngest server ([case study](https://amy-villa-signal-gallery.vercel.app/projects/inngest-run-integrity-audit)).

## License
MIT. See `LICENSE`.
