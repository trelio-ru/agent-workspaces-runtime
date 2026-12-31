import http from 'node:http';
import { performance } from 'node:perf_hooks';

// The host supplies this module through the signed browser session entrypoint.
// The provider still owns its private endpoint descriptor, native lease check,
// command schema and error projection. No endpoint or credential is cached.
class SessionControlError extends Error {
  constructor(code) { super(code); this.code = code; }
}
const sleepFor = ms => new Promise(resolve => setTimeout(resolve, ms));
const monotonic = () => performance.now();
const refused = new WeakSet();

/**
 * Send exactly one packet. A lost reply can mean a click, input or write
 * already happened. Repetition is exclusively a property of observing status,
 * never of this transport. The caller checks its own token format before use.
 */
export function requestSessionControl(control, packet, {
  ErrorType = SessionControlError, timeoutMs = 30_000,
  maxBytes = 65_536, maxCharacters,
  success = value => value,
  failure = value => new ErrorType(/^[a-z_]+$/.test(value?.error) ? value.error : 'operation_failed', value),
} = {}) {
  return new Promise((resolve, reject) => {
    const body = JSON.stringify(packet);
    // The previous socket may already belong to a retiring worker. Never pool
    // it across a lease check, even if the next request is also a status read.
    const request = http.request({
      hostname: '127.0.0.1', port: control.port, path: '/', method: 'POST', agent: false,
      timeout: timeoutMs, headers: {
        Host: '127.0.0.1:' + control.port, Authorization: 'Bearer ' + control.token,
        'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body),
      },
    });
    let received = false;
    const lost = () => reject(new ErrorType(received ? 'control_result_incomplete' : 'session_unreachable'));
    request.once('error', lost);
    request.once('timeout', () => { lost(); request.destroy(); });
    request.once('response', response => {
      received = true;
      let text = '', size = 0;
      response.setEncoding('utf8');
      response.once('aborted', lost);
      response.once('error', lost);
      response.on('data', chunk => {
        // A few existing CLI contracts measure UTF-16 code units. Preserve
        // their exact limits, including for non-ASCII responses.
        size += maxCharacters === undefined ? Buffer.byteLength(chunk) : chunk.length;
        if (size > (maxCharacters ?? maxBytes)) {
          reject(new ErrorType('control_result_too_large'));
          response.destroy();
          return;
        }
        text += chunk;
      });
      response.once('end', () => {
        try {
          const value = JSON.parse(text);
          if (response.statusCode === 200) return resolve(success(value));
          // A worker can itself report session_unreachable. It responded,
          // so its refusal must never be mistaken for a lost connection.
          const error = failure(value);
          refused.add(error);
          reject(error);
        } catch (error) {
          reject(error instanceof ErrorType ? error : new ErrorType('control_result_invalid'));
        }
      });
    });
    request.end(body);
  });
}

/**
 * Observe an existing exact session. readStatus must re-enter the provider's
 * authenticated status path, without starting, resuming or renewing a lease.
 * One monotonic budget covers every read and backoff. Partial replies, wrong
 * sessions and explicit refusals cannot trigger an automatic second request.
 */
export async function readSessionStatus(readStatus, sessionId, deadline, {
  ErrorType = SessionControlError, now = monotonic, sleep = sleepFor, requestTimeoutMs = 30_000,
} = {}) {
  let failures = 0;
  for (;;) {
    const remaining = deadline - now();
    if (remaining <= 0) throw new ErrorType('session_unreachable');
    let state;
    try {
      state = await readStatus(Math.ceil(Math.min(requestTimeoutMs, remaining)));
    } catch (error) {
      if (error?.code !== 'session_unreachable' || refused.has(error) || ++failures > 3 || now() >= deadline) throw error;
      await sleep(Math.min(250 * failures, Math.max(0, deadline - now())));
      if (now() >= deadline) throw error;
      continue;
    }
    if (state?.sessionId !== sessionId) throw new ErrorType('exact_session_required');
    if (!/^[a-z][a-z_]{0,63}$/.test(state.phase || '')) throw new ErrorType('local_state_invalid');
    return state;
  }
}

/**
 * Stop on the first observed transition or provider-defined interruption.
 * The provider chooses the exact continuation (if any) after this returns.
 * Expiry during sleep returns the last verified observation, with no extra
 * request after the deadline. It never manufactures a successful state.
 */
export async function waitForSessionChange(readStatus, {
  sessionId, afterPhase, timeoutMs, complete, interrupt = () => false,
  ErrorType = SessionControlError, now = monotonic, sleep = sleepFor,
}) {
  const deadline = now() + timeoutMs;
  const budget = { ErrorType, now, sleep, requestTimeoutMs: 1000 };
  for (;;) {
    const state = await readSessionStatus(readStatus, sessionId, deadline, budget);
    const changed = state.phase !== afterPhase;
    const done = complete.has(state.phase);
    const timedOut = !changed && !done && now() >= deadline;
    if (changed || done || timedOut || interrupt(state)) return { ...state, wait: { changed, timedOut } };
    await sleep(Math.min(500, Math.max(0, deadline - now())));
    if (now() >= deadline) return { ...state, wait: { changed: false, timedOut: true } };
  }
}
