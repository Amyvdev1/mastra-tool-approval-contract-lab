import { test } from "node:test";
import assert from "node:assert/strict";
import { ApprovalGate, argsDigest, type ToolCall, type Policy } from "./approval-contract.ts";

const policy: Policy = c => c.toolName === "refund" ? { outcome: "ask", reason: "refund over $100" }
  : c.toolName === "drop_table" ? { outcome: "deny", reason: "destructive tool blocked" } : { outcome: "run", reason: "low risk" };
const call = (over: Partial<ToolCall> = {}): ToolCall => ({ toolCallId: "tc_1", toolName: "refund", args: { amount: 120, order: "o_9" }, runId: "run_1", attended: true, ...over });

test("ask -> approval bound to toolCallId and args digest, then runs", () => {
  const g = new ApprovalGate(policy); const c = call();
  const { request } = g.evaluate(c);
  assert.ok(request); assert.equal(request.toolCallId, "tc_1"); assert.equal(request.reason, "refund over $100");
  const d = g.resolve({ requestId: request.requestId, toolCallId: "tc_1", argsDigest: request.argsDigest, approved: true, approver: "dana" }, c);
  assert.equal(d.outcome, "run");
});

test("NEGATIVE: approval for call A cannot authorize call B", () => {
  const g = new ApprovalGate(policy); const a = call(); const { request } = g.evaluate(a);
  const b = call({ toolCallId: "tc_2" });
  const d = g.resolve({ requestId: request!.requestId, toolCallId: "tc_1", argsDigest: request!.argsDigest, approved: true, approver: "dana" }, b);
  assert.equal(d.outcome, "deny"); assert.match(d.reason, /different toolCallId/);
});

test("NEGATIVE: args changed after approval request are refused", () => {
  const g = new ApprovalGate(policy); const a = call(); const { request } = g.evaluate(a);
  const tampered = call({ args: { amount: 12000, order: "o_9" } });
  const d = g.resolve({ requestId: request!.requestId, toolCallId: "tc_1", argsDigest: request!.argsDigest, approved: true, approver: "dana" }, tampered);
  assert.equal(d.outcome, "deny"); assert.match(d.reason, /arguments changed/);
});

test("NEGATIVE: expired approval is refused", () => {
  let t = 0; const g = new ApprovalGate(policy, 1000, () => t); const a = call(); const { request } = g.evaluate(a);
  t = 1001;
  const d = g.resolve({ requestId: request!.requestId, toolCallId: "tc_1", argsDigest: request!.argsDigest, approved: true, approver: "dana" }, a);
  assert.equal(d.outcome, "deny"); assert.match(d.reason, /expired/);
});

test("NEGATIVE: one approval cannot be replayed", () => {
  const g = new ApprovalGate(policy); const a = call(); const { request } = g.evaluate(a);
  const ans = { requestId: request!.requestId, toolCallId: "tc_1", argsDigest: request!.argsDigest, approved: true, approver: "dana" };
  assert.equal(g.resolve(ans, a).outcome, "run");
  const again = g.resolve(ans, a); assert.equal(again.outcome, "deny"); assert.match(again.reason, /already used/);
});

test("explicit deny carries a reason the model can read", () => {
  const g = new ApprovalGate(policy); const a = call(); const { request } = g.evaluate(a);
  const d = g.resolve({ requestId: request!.requestId, toolCallId: "tc_1", argsDigest: request!.argsDigest, approved: false, approver: "dana", note: "customer already refunded" }, a);
  assert.deepEqual(d, { outcome: "deny", reason: "denied by dana: customer already refunded" });
});

test("unattended run (schedule/webhook): 'ask' fails closed immediately instead of hanging", () => {
  const g = new ApprovalGate(policy); const t0 = performance.now();
  const { decision, request } = g.evaluate(call({ attended: false }));
  assert.equal(decision.outcome, "deny"); assert.equal(request, undefined); assert.ok(performance.now() - t0 < 50);
});

test("policy deny and run outcomes are audited with toolCallId and digest", () => {
  const g = new ApprovalGate(policy);
  g.evaluate(call({ toolName: "drop_table", toolCallId: "tc_x", args: {} }));
  const row: any = g.audit[0];
  assert.equal(row.toolCallId, "tc_x"); assert.equal(row.outcome, "deny"); assert.equal(row.argsDigest, argsDigest({}));
});
