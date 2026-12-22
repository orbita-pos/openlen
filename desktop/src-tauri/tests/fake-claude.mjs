// A Claude Code for the tests, as far as it answers what it offers. No account, no network.
import { createInterface } from "node:readline";

const models = [
  { value: "default", resolvedModel: "claude-opus-9", displayName: "Default (recommended)", supportedEffortLevels: ["low", "high"] },
  { value: "opus", resolvedModel: "claude-opus-9", displayName: "Opus 9", supportsAutoMode: true, supportedEffortLevels: ["low", "high"] },
  { value: "fable", resolvedModel: "claude-fable-9", displayName: "Fable 9", supportedEffortLevels: ["low"] },
  { value: "claude-haiku-8", resolvedModel: "claude-haiku-8", displayName: "Haiku 8", overflow: true },
];
createInterface({ input: process.stdin }).on("line", (line) => {
  if (process.env.FAKE_DIES) process.exit(1);
  const { request_id, request } = JSON.parse(line);
  const say = (response) => process.stdout.write(JSON.stringify({ type: "control_response", response: { request_id, ...response } }) + "\n");
  process.stdout.write("not json\n" + JSON.stringify({ type: "system" }) + "\n");
  if (request.subtype === "initialize") return say({ subtype: "success", response: { models } });
  if (request.subtype === "get_settings") return say({ subtype: "success", response: { applied: { model: "claude-opus-9", effort: "high" } } });
  // Only what isn't in use and isn't kept apart is asked about.
  if (request.model === "claude-fable-9") return say({ subtype: "error", error: "429", error_code: "credits_required" });
  process.exit(1);
});
