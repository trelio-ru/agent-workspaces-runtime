# Maintainer Git coordination

`npm run git:integrate` coordinates ordinary integration across linked
worktrees of one clone. Integration takes the main FIFO, fetches and rebases
the task source, runs the repository's ordinary gate and verifies the main push.
Keep a queued branch and worktree unchanged while its owner is active.

## Host runtime releases

A runtime release publishes one already integrated commit. Keep its worktree
available and run the two commands in this order:

```sh
npm run git:integrate -- --wait
npm run git:integrate -- --wait --tag vX.Y.Z
```

To release a previously integrated commit, run only the second command from a
clean task worktree at that commit. The release verifies that the commit is
reachable from a fresh `origin/main`. The first release preparation reserves
the version and source together, with the source's first parent as the default
base for a new full CI plan. Ordinary work can advance main throughout CI.
The release owns its version and worktree without occupying the main FIFO.
Its native worktree lock keeps automatic cleanup from removing the integrated
checkout during CI. Normal completion and exact dead-owner recovery release
that ticket's lock.

The verifier records a CI request before dispatching it and retains the exact
run ID as soon as GitHub reports it. A resumed release follows that run and
reuses its successful job results. For a known failed job, use
`gh run rerun RUN_ID --job JOB_ID` on the same workflow run, then resume the
same version from its pinned source. An unresolved dispatch response keeps
its request marker. Look up the run for the pinned SHA before making another
dispatch decision. `--status TICKET` exposes the recorded CI run ID.

Publication pushes only the annotated tag after verifying the complete hosted
gate and fresh ancestry. The annotation pins the CI run for the tag builder,
which verifies the authenticated jobs and builds the exact artifact.
Signing and production activation keep their independent CAS and read-back.
A version collision fails before CI. An interrupted push can be checked
against the exact annotated tag on origin.

A concurrent call for the same version and source may observe the existing
ticket. It returns exit 3 on shared success so only the original worker
continues publication. `--wait TICKET` reads that outcome. A different
source requires a different version.

## Shared coordinator

Other repository policies keep their existing main-and-tag transport unless
they opt into integrated tag publication. The short existing main mutex
serializes FIFO admission and promotion. Tag-only releases use separate
ticket files inside the same private repository state. The original owner
and process-group checks apply to both ticket types. Ordinary transport
still checks the current origin base before a main push.
Waiting workers read the first ticket and its process inventory under that same
mutex, so normal predecessor removal/exit is an atomic handoff rather than a
false dead-owner failure. An unchanged dead ticket still requires exact recovery. An occupied mutex may also
be removed normally between its owner-file read and the process inventory.
Only fresh no-follow absence or a different directory identity permits a new
acquisition attempt; an unchanged dead/unknown claim is never removed or stolen.
The 30-second allowance for an unpublished owner belongs only to that exact
directory's observed ownerless interval, not the whole preceding live-owner wait.
Fresh absence/replacement resets the observation, and a published owner ends it;
an unchanged empty claim still refuses without removal or CI.
Tests force disappearance/replacement and a late ownerless interval after a long
live-owner wait; unchanged dead and ownerless claims remain fenced.
The runtime shell transport also shares this mutex. It waits for natural release
of a confirmed live same-host `FIFO coordination` holder, or an unpublished-owner
interval, for at most 601 acquisition attempts with 50-ms waits. This budget is
not renewed by owner changes. It never removes a dead/unknown/foreign claim,
borrows ownership, repeats a push or renews CI/admission. The normal pre-transport
and pre-push owner/SHA/tag checks remain mandatory. Refused owner-file prose is
never dumped to the diagnostic stream. Real Git fixtures cover the live-FIFO
overlap and preserve unrelated/dead claims before ordinary guarded tag transport.
Canonical pre-push checks live process ancestry, exact worktree/branch/SHA/tag,
ref scope and verified ticket state. An integrated tag ticket authorizes its
one tag ref. A caller-authored boolean, direct main/tag push or
old transport wrapper cannot borrow the slot. Required CI remains repository
owned: ordinary runtime checks bind the live ticket to the published base and
source. For releases, the verifier recomputes the full plan and checks each required job
before permitting transport. It reads all pages of the authenticated GitHub
job history for the selected run and SHA, and keeps the last execution of
each job. A newer failure or cancellation supersedes its earlier success.
This supports GitHub's failed-job rerun without another full matrix run.

Artifact-producing jobs publish immutable names bound to the actual producer
execution. GitHub may copy a completed job under new IDs and attempt numbers
while preserving its original execution interval and runner. The verifier
uses the original record to resolve the artifact in that case.
Consumers select those names through the declared workflow dependencies.
The runtime tag verifier reads the effective producer names and rejects an
older consumer of a superseded planner or worker. It rechecks the run
after loading the evidence so a concurrent retry cannot admit old results.

Hosted verification starts with 25 jobs per page. If GitHub returns HTTP 502
for a job page, retry at the same offset with pages of five, then one if
necessary. Keep the same run and complete attempt history. Truncated and
duplicate inventories fail verification.

A CI adapter waits inside its existing ticket only for an explicit pending
observation. The shared `waitForCi` helper in `./hosted-ci` has one time budget.
Repository-specific local gates can use it after observing a live owner of the
same resource. Lock ownership, cleanup and recovery remain with the resource
adapter. A missing or unknown owner does not authorize takeover.

Within an ordinary or release ticket, the shared origin read policy covers
`git fetch --prune origin` and `git ls-remote --refs origin <exact-ref>`.
It retries known SSH interruption or timeout diagnostics and Git HTTP 502, 503
or 504 responses, with at most three attempts and pauses of 500 and 1500 ms.
Authentication and host-key failures, unknown errors and cancellation stop the
read. The worker keeps its admission. Ordinary integration uses the successful fetch
for rebase. Runtime release uses it to check containment of the pinned source. A clean successful ref query with empty stdout proves
absence. A warning, wrong ref or duplicate record fails exact admission.
The same policy covers reads before or after a SHA-guarded task branch deletion
and the fetch before removing a confirmed integrated worktree. Retry diagnostics
contain the classified failure without raw Git stderr or remote URLs. Only
reads enter this retry loop. The guarded main and tag transport verifies remote
state before retrying an ambiguous push.

An active hosted preparation treats unresolved HTTP 502, 503 and 504 on a
GitHub metadata GET as pending. It also treats a GitHub CLI TCP dial timeout
as pending when the diagnostic identifies the exact API URL and no HTTP
bytes were received.
The next read checks the exact workflow and attempt again, including all job
pages. Other failures, partial or invalid data, and a failed check stop the current
invocation. The source and CI identity remain available for release resume.
Reads never replay a dispatch, PR creation or transport.
Exhausting the original time budget leaves the candidate available for
inspection.

`npm run git:integrate -- --status` reads retained tickets.
`npm run git:integrate -- --status TICKET` returns one JSON observation, including
a retained terminal result. `waiting`, `running` and `verified` are active states;
`succeeded` confirms completed integration, `failed`/`interrupted` require outcome
review, `recovery_required` preserves a dead/unknown owner's fence, and `recovered`
only records removal of that fence. `unknown` is never success.
`npm run git:integrate -- --recover TICKET` removes exactly one ticket only when
its same-host owner AND isolated process group are dead. SIGKILL does not make
live grandchildren safe to ignore. There is no timeout-based takeover or broad
process/lock cleanup. Failed CI/rebase retains the source; ordinary settled
failure frees the slot, while unknown/live children keep it fenced.

`scripts/git-coordinator.mjs`, `scripts/git-hosted-ci.mjs`,
`scripts/git-background.mjs` and `scripts/git-follow-up.mjs` form a maintainer-only
development package, consumed by related repositories at an exact immutable Git
commit. Its exports are `./coordinator`, `./hosted-ci`, `./background` and
`./follow-up`. Only these four
files enter the npm package. They never enter signed host-runtime, stable plugin,
provider packages or runtime/model instructions. Repository-specific policy,
CI adapters, hooks and transport stay with each owner; implementations are not
copied across repositories. Updating this infrastructure does not release a
runtime/plugin or change any minimum version. Trelio's existing product queue
keeps its hosted-pause and local-evidence policy for releases and uses the same release-before-CI
invariant without replacing its mature runner/evidence implementation.

## Runner capacity

Use GitHub first. A completed run can retain successful jobs and replace only
a named test lane that GitHub cancelled before assigning a runner or executing
steps. Verify the scheduler failure on the exact check. A queue delay, manual
cancellation, red test, missing report or transport error grants no exception.
Adapters supply reviewed commands and matching native platforms. Keep release
artifact producers, signing and any lane without an equivalent on GitHub.

The integration queue exports tracked files of the exact commit into a fresh
temporary directory. Only the user who started the same-repository run may
record a successful local test. The separate GitHub commit status under
`fippo/local-v1/RUN/ATTEMPT/JOB` contains the platform and a link to the
original job. No logs or account material are uploaded. The verifier rechecks
the newest status, issuer, source, cancellation and attempt. A tag reader has
no execution or write authority. A new attempt needs new local proof.
Without a matching machine or a confirmed status, retain the commit and use
the original hosted job retry procedure. Windows VM startup still needs an
explicit user decision.

For runtime releases the standalone Ubuntu Git guard and the
[`Runtime tests (macos-15-intel)` host suite](runtime-ci.md#intel-host-capacity)
have local equivalents. The latter requires native Intel macOS 15, Node 22.23.2
and the verified worker from this run. Both real macOS desktop jobs, Windows
jobs, plan and artifact producers retain their original hosted matrix.
Ordinary integration already uses the local plan. Consumer repositories own
their equivalent commands.

## Published task branch cleanup

Runtime enables `remoteBranchCleanup` in its repository policy. Before the main
transport, the worker retains the exact expected origin SHA of its task branch.
An ordinary ticket uses the observed pre-rebase remote SHA, after confirming it
belongs to the original source. A release ticket records the SHA it published
for hosted CI. Local-only tasks have no remote branch to clean.

After guarded main read-back, the worker checks the integrated commit on origin,
deletes only that task ref under an explicit SHA lease, and reads it back even
after an ambiguous transport response. A changed ref is preserved and recorded
as `remoteCleanupState=changed`. A transient refusal leaves successful
integration with `remoteCleanupState=pending`. Run
`npm run git:integrate -- --retry-cleanup TICKET` from the same clone to retry
only cleanup. The retry checks live ancestry and the recorded lease, without CI,
rebase, or push to main. Completed cleanup stays a no-op on repeat. The separate
`git:finish-worktree` removes the local worktree and branch.

Resolve pending remote cleanup before closing an authorized release. The
tagged artifact build, signing and activation keep their own existing gates.
Other repositories must opt in through their own policy. Older receipts and
unrecorded remote refs are not automatically pruned.

## Background integration and chat follow-up

Ordinary development in Codex uses `npm run git:integrate -- --finish-worktree`.
On macOS, the launcher captures the exact `CODEX_THREAD_ID` and installed
`CODEX_APP_RUNTIME_CLI_PATH`, registers durable follow-up BEFORE worker spawn,
then returns the admitted ticket with `chatFollowUp`. End the turn after that
confirmation. No model heartbeat or polling is required. Manual callers and
other platforms retain background integration without claiming a chat wake-up.
Explicit `--wait` and release tickets retain their synchronous completion flow.

One shared user LaunchAgent runs every thirty seconds and at login. Its immutable
maintainer code and owner-only event journal live outside task worktrees, under
`~/.local/state/trelio-git-follow-up/`; it never enters a signed runtime, plugin,
provider package or production service. Registration verifies the installed
service before starting a worker. Failed setup does not silently enqueue work
without its promised follow-up. A newer compatible service is not downgraded by
an older repository dependency. During upgrade, wait for the specific label
to unload with `launchctl bootout --wait` before registering the replacement.
The final bootstrap must succeed before admitting work.

Each registration binds the real clone queue directory, persisted unique log
nonce, original source SHA, branch, task/canonical paths and original chat UUID.
The nonce joins both retained tickets and terminal receipts, including fast
completion and a lost admission ACK. Equal numeric tickets in different clones
cannot collide. Reattachment keeps the original chat; it never selects `--last`
or redirects another chat's integration. One chat can own many simultaneous
integrations across repositories. Their records, attempts and acknowledgements
remain independent, and native Codex queues their input in that same chat.

The shared coordinator's exact reader and four-file import closure are pinned
outside the task source under the private service state. Canonical wrappers may
retain an older installed dependency; they are not used as the shared reader.
Trelio's separate product queue retains its canonical repository entry point.
Both use `--status TICKET`, so an active or dead-owner ticket outranks a receipt.
It never removes fences, kills integration children, rebases, retries CI or pushes.
Waiting/running/verified states do not invoke a model. Terminal outcomes and
observation failures produce bounded structural callbacks, without raw logs,
credentials, inherited app pipes, tool proofs or model/account environment.

The service opens the installed Codex App Server over private stdio and uses
the local queue through `thread/queue/add`. It sends the exact original thread ID
and one text input. The sender exits after queueing without starting a turn.
A matching client message ID, native submission UUID and exact input confirm
queue acceptance. Consumption and the final agent acknowledgement are separate.

On the next pass the service checks fresh, unacknowledged receipts with
`thread/queue/list`. A dormant thread can keep accepted input indefinitely.
If the complete queue contains only these submissions, identified by native
UUID and exact text, one private App Server calls `thread/resume` for the
original thread. Codex drains the queue itself. Never use `turn/start`,
force a takeover or add the input again. A refusal by an existing writer,
a partial page or other pending input defers the wake until a new read.
`--inspect EVENT` shows `wakePending` and any `wakeIssue`. Once an item
leaves the queue, stop trying to wake it. Older receipts and ambiguous
attempts never opt into background execution during an upgrade.

The private connection stays open through the matching `turn/completed`
notifications, even if `turn/started` arrives before the resume response.
It cannot approve tool requests. During a long turn the service keeps the
30-second cycle for other chats, deferring new submissions to this writer
until it closes. It requires no persistent Codex daemon.

An exact ticket read has a 60-second budget. Initialization, resume and
the wait for the first turn each allow 30 seconds. The admission launcher
allows 90 seconds for acknowledgement including host discovery and mutex
acquisition. A missing acknowledgement still requires inspection before retry.
A startup failure before the
write leaves the event pending for the next launchd pass. See `--inspect EVENT`
for its last startup diagnostic. After initialization, the sender acquires
the same exclusive attempt as cancellation and persists the exact callback
before issuing the single add. Allow the thread store up to two minutes
for its response. Persist an exact receipt before waiting for process shutdown.
On a missing or mismatched reply retain the attempt, mark delivery uncertain
and record a closed reason in `deliveryIssue`. Never journal native output.

Fresh submissions go first. Each pass checks at most one earlier ambiguous
attempt, rotating across events with a private cursor. Only the exact input
in the public App Server queue or a matching user message in history confirms
acceptance. Keep the original callback text for earlier versions. A bounded
absence, failed probe or interrupted GUI turn cannot authorize a second add
or a takeover. A damaged registration produces a local diagnostic without
blocking other repositories.

A callback is clearly labelled automatic data about previously authorized work,
not a new human request or release authority. Read canonical AGENTS.md, inspect
its exact event with the returned service script's `--inspect EVENT`, then review
the repository's status and live origin/main before reporting success or retrying.
Continue only the original authorized task. A successful integration with pending
cleanup requires cleanup only, not another CI/main push. A failed/recovery outcome
requires real diagnosis, preserving unrelated work and the existing guards.
Record receipt with `--ack EVENT`; this does not attest integration success.
An immutable acknowledgement wins a late sender update and is never a new wake.

The worker may clean its exact clean worktree after guarded read-back. Service
state and pinned/shared or product status readers survive source cleanup and use
the explicit canonical cwd, so source cleanup does not
lose the result. A continuation uses explicit existing task/canonical paths and
never edits canonical main. Each later enqueue receives its own subscription.
The FIFO slot is released independently of chat delivery. Release publication,
activation, human approvals and production verification retain their own gates.
