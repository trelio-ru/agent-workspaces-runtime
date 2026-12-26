/**
 * The new shell advertises its time limits before invoking the signed hook.
 * Existing clients run a pinned loader and may kill the process at 10/30/3s.
 * Reserve time to return an explicit denial on those clients. This switch
 * changes timing only, never the event matcher, proof, grants or lock owner.
 * Codex clamps SessionEnd to three seconds, so key removal must still be first.
 */
export const PRE_TOOL_USE_TIMEOUT_SECONDS = 120;
export const RUNTIME_HOOK_TIMEOUT_SECONDS = Object.freeze({
  PreToolUse: PRE_TOOL_USE_TIMEOUT_SECONDS, SessionStart: 60, SessionEnd: 3,
});
export const LEGACY_HOOK_TIMEOUT_SECONDS = Object.freeze({
  PreToolUse: 30, SessionStart: 10, SessionEnd: 3,
});
export const RUNTIME_HOOK_EXECUTION_TIMEOUT_MILLISECONDS = Object.freeze({
  PreToolUse: 110_000, SessionStart: 55_000, SessionEnd: 2_000,
});
const legacyExecutionMs = Object.freeze({
  PreToolUse: 22_000, SessionStart: 8_000, SessionEnd: 2_000,
});
export const RUNTIME_HOOK_START_TIME_ENV = "TRELIO_RUNTIME_HOOK_STARTED_AT";

/**
 * Process uptime includes Node bootstrap, static imports and stdin delivery.
 * A parent signed entrypoint/recovery may supply an earlier start, but never a
 * later one. This is only a local execution bound, not model/session authority.
 * Ordinary entrypoint launches discard inherited stamps from unrelated work;
 * only an exact hook recovery keeps the original invocation's earlier clock.
 */
export const resolveRuntimeHookStartedAt = ({
  environment = process.env, nowMilliseconds = Date.now(),
  uptimeMilliseconds = process.uptime() * 1_000,
} = {}) => {
  const ownStartedAt = Math.floor(nowMilliseconds - Math.max(0, uptimeMilliseconds));
  const inherited = environment[RUNTIME_HOOK_START_TIME_ENV];
  const stamp = typeof inherited === "string" && /^\d{1,16}$/u.test(inherited)
    ? Number(inherited) : NaN;
  return Number.isSafeInteger(stamp) && stamp > 0
    ? Math.min(ownStartedAt, stamp) : ownStartedAt;
};

export const runtimeHookRemainingMilliseconds = (event, {
  startedAt, nowMilliseconds = Date.now(), environment = process.env,
}) => {
  // No marker on the legacy immutable shell. Ignore unrelated inherited
  // startup timestamps and never restart an existing event during recovery.
  const limits = environment.TRELIO_HOOK_TIMING_PROFILE === "60/120/3"
    ? RUNTIME_HOOK_EXECUTION_TIMEOUT_MILLISECONDS : legacyExecutionMs;
  const allowance = limits[event];
  return Math.max(0, Math.floor(Math.min(allowance, startedAt + allowance - nowMilliseconds)));
};

export const RUNTIME_REGISTRATION_TIMEOUT_MILLISECONDS = 30_000;
export const RUNTIME_STATE_LOCK_WAIT_MILLISECONDS = 45_000;

// A pending record exists before the first protected call creates a server
// session. Preserve it for the same 24-hour lifecycle as a registered runtime
// session, then let a later SessionStart observe the current client afresh.
export const RUNTIME_PENDING_STATE_MAX_AGE_MILLISECONDS = 24 * 60 * 60 * 1_000;

// A lock can remain live while the hook writes and verifies private state
// after registration. Reclaim it only beyond the complete host allowance,
// with extra room for process teardown; otherwise a second call could
// replace a still-running registration and orphan its signing key.
export const RUNTIME_STATE_LOCK_STALE_MILLISECONDS = 150_000;
