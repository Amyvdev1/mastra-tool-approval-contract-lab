// Payload-bound tool-approval contract, proposed for the gap described in mastra-ai/mastra#31733.
// Not Mastra code. Zero dependencies; runs on Node >= 23.6 (type stripping).
import { createHash, randomUUID } from "node:crypto";

export type Decision =
  | { outcome: "run"; reason: string }
  | { outcome: "ask"; reason: string }
  | { outcome: "deny"; reason: string };

export interface ToolCall { toolCallId: string; toolName: string; args: unknown; runId: string; attended: boolean }

export interface ApprovalRequest {
  requestId: string; toolCallId: string; toolName: string; argsDigest: string;
  reason: string; expiresAt: number; runId: string;
}
export interface ApprovalAnswer { requestId: string; toolCallId: string; argsDigest: string; approved: boolean; approver: string; note?: string }

const canon = (v: unknown): string => {
  if (v === null || typeof v !== "object") return JSON.stringify(v);
  if (Array.isArray(v)) return "[" + v.map(canon).join(",") + "]";
  return "{" + Object.keys(v as object).sort().map(k => JSON.stringify(k) + ":" + canon((v as any)[k])).join(",") + "}";
};
export const argsDigest = (args: unknown) => createHash("sha256").update(canon(args)).digest("hex");

export type Policy = (call: ToolCall) => Decision;

export class ApprovalGate {
  private pending = new Map<string, ApprovalRequest>();
  private consumed = new Set<string>();
  readonly audit: object[] = [];
  private policy: Policy; private ttlMs: number; private now: () => number;
  constructor(policy: Policy, ttlMs = 5 * 60_000, now: () => number = () => Date.now()) {
    this.policy = policy; this.ttlMs = ttlMs; this.now = now;
  }

  /** Returns either a final decision or an approval request bound to this exact call. */
  evaluate(call: ToolCall): { decision: Decision; request?: ApprovalRequest } {
    const d = this.policy(call);
    if (d.outcome !== "ask") { this.log("decided", call, d); return { decision: d }; }
    if (!call.attended) {
      // No human can answer: fail closed with an explanation instead of waiting forever.
      const deny: Decision = { outcome: "deny", reason: `approval required (${d.reason}) but run is unattended; denied` };
      this.log("decided", call, deny); return { decision: deny };
    }
    const req: ApprovalRequest = {
      requestId: randomUUID(), toolCallId: call.toolCallId, toolName: call.toolName,
      argsDigest: argsDigest(call.args), reason: d.reason, expiresAt: this.now() + this.ttlMs, runId: call.runId,
    };
    this.pending.set(req.requestId, req); this.log("asked", call, d);
    return { decision: d, request: req };
  }

  /** Checks an answer against the pending request AND the call actually about to execute. */
  resolve(answer: ApprovalAnswer, callAboutToRun: ToolCall): Decision {
    const req = this.pending.get(answer.requestId);
    const fail = (reason: string): Decision => { this.log("rejected_answer", callAboutToRun, { outcome: "deny", reason }); return { outcome: "deny", reason }; };
    if (!req) return fail(this.consumed.has(answer.requestId) ? "approval already used" : "unknown approval request");
    if (this.now() > req.expiresAt) { this.pending.delete(req.requestId); return fail("approval expired"); }
    if (answer.toolCallId !== req.toolCallId || callAboutToRun.toolCallId !== req.toolCallId) return fail("approval is for a different toolCallId");
    const live = argsDigest(callAboutToRun.args);
    if (answer.argsDigest !== req.argsDigest || live !== req.argsDigest) return fail("arguments changed after approval was requested");
    this.pending.delete(req.requestId); this.consumed.add(req.requestId);
    const d: Decision = answer.approved ? { outcome: "run", reason: `approved by ${answer.approver}` }
                                        : { outcome: "deny", reason: `denied by ${answer.approver}${answer.note ? ": " + answer.note : ""}` };
    this.log("resolved", callAboutToRun, d); return d;
  }

  private log(event: string, call: ToolCall, d: Decision) {
    this.audit.push({ t: this.now(), event, runId: call.runId, toolCallId: call.toolCallId, toolName: call.toolName, argsDigest: argsDigest(call.args), outcome: d.outcome, reason: d.reason });
  }
}

/** Baseline shape from the issue: boolean policy, no call id; 'ask' in an unattended run waits for an answer that never comes. */
export async function baselineUnattended(waitMs: number): Promise<"timed_out_waiting"> {
  await new Promise(r => setTimeout(r, waitMs));
  return "timed_out_waiting";
}
