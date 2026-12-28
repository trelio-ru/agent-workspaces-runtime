/** The foreground host selects a target from native call evidence. The
 * provider only sees the minimal wire identity, never the project directory,
 * process, endpoint or executable. Old Codex grants retain their exact shape.
 */
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/iu;
const session = /^ses_[A-Za-z0-9]{1,87}$/u;
const families = new Map([
  ["codex", uuid], ["claude-code", uuid], ["deepseek-harness", /^session-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/u],
  ["opencode-desktop", session], ["multitool", session], ["antigravity", uuid],
]);

// These clients are admitted by their bound OAuth registration. Never
// manufacture a runtime session on their behalf or accept a model's UUID.
export const oauthWatch = kind => ["opencode-desktop", "multitool", "antigravity"].includes(kind);
export const subscriptionProfile = kind => oauthWatch(kind) ? kind : null;
export const validWatchTarget = target => typeof target?.threadId === "string"
  && families.get(target.kind)?.test(target.threadId) === true;

export function subscriptionWire(target, runtimeSessionId) {
  if (!validWatchTarget(target) || (oauthWatch(target.kind)
    ? runtimeSessionId != null : !uuid.test(runtimeSessionId ?? ""))) {
    throw Object.assign(new Error("SUBSCRIPTION_ADMISSION_REQUIRED"), { code: "SUBSCRIPTION_ADMISSION_REQUIRED" });
  }
  return { ...(target.kind !== "codex" && { clientFamily: target.kind }), threadId: target.threadId };
}

// Also embedded by value in the native project extension. Only observe a
// conversation for the watch/guide routes. Do not start a new SDK lookup
// for ordinary messages or a provider whose free-text argument is "watch".
export function watchSkillCall(input) {
  const args = input?.parameters?.arguments;
  if (input?.operation !== "skill_run" || !Array.isArray(args)
    || !["email-imap-smtp", "telegram-mtproto", "whatsapp-web"].includes(input.parameters.skillId)) return false;
  const command = args[args[0] === "--local-account" ? 2 : args[0] === "--local-guest" ? 1 : 0];
  return command === "watch" || command === "guides";
}
