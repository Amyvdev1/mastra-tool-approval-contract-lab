// Measures baseline vs contract on 1,000 synthetic tool calls (30% need approval, 40% unattended).
import { writeFileSync } from "node:fs";
import { ApprovalGate, baselineUnattended, type ToolCall } from "./approval-contract.ts";

let seed = 31733; const rnd = () => (seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31;
const calls: ToolCall[] = Array.from({ length: 1000 }, (_, i) => ({
  toolCallId: `tc_${i}`, toolName: rnd() < 0.3 ? "refund" : "lookup", args: { i, amount: Math.floor(rnd() * 500) },
  runId: `run_${i % 50}`, attended: rnd() >= 0.4 }));
const gate = new ApprovalGate(c => c.toolName === "refund" ? { outcome: "ask", reason: "refund" } : { outcome: "run", reason: "read-only" });

const t0 = performance.now(); const counts: Record<string, number> = { run: 0, ask: 0, deny: 0 };
let crossCallAttempts = 0, crossCallBlocked = 0, tamperAttempts = 0, tamperBlocked = 0;
const asked: { c: ToolCall; r: any }[] = [];
for (const c of calls) { const { decision, request } = gate.evaluate(c); counts[decision.outcome]++; if (request) asked.push({ c, r: request }); }
// Adversarial answers: replay each approval onto the next call, and tamper args on every 5th.
for (let i = 0; i < asked.length; i++) {
  const { c, r } = asked[i]; const ans = { requestId: r.requestId, toolCallId: r.toolCallId, argsDigest: r.argsDigest, approved: true, approver: "reviewer" };
  if (i + 1 < asked.length) { crossCallAttempts++; if (gate.resolve(ans, asked[i + 1].c).outcome === "deny") crossCallBlocked++; }
  if (i % 5 === 0) { tamperAttempts++; if (gate.resolve(ans, { ...c, args: { ...(c.args as any), amount: 99999 } }).outcome === "deny") tamperBlocked++; }
}
const elapsed = performance.now() - t0;
const unattendedAsk = calls.filter(c => c.toolName === "refund" && !c.attended).length;
const baseline = await baselineUnattended(200);
const out = { calls: 1000, decisions: counts, unattended_calls_needing_approval: unattendedAsk,
  unattended_left_waiting_with_contract: asked.filter(a => !a.c.attended).length, baseline_unattended_ask_after_200ms: baseline,
  cross_call_replay: { attempts: crossCallAttempts, blocked: crossCallBlocked },
  arg_tamper: { attempts: tamperAttempts, blocked: tamperBlocked }, audit_rows: gate.audit.length, elapsed_ms: Math.round(elapsed) };
writeFileSync("results/measurements.json", JSON.stringify(out, null, 2)); console.log(JSON.stringify(out, null, 2));
