# Runtime-owned assistant cycles and native Codex

The product decision is to keep one permanent Codex chat for each accepted task,
but own cyclic wake-ups in the assistant runtime. No built-in Codex automation,
RRULE file or private desktop API is claimed. Backend/provider authority still
owns company/task ACL, owner approval and the classification of incoming events.

`trelio-assistant-scheduler.mjs` stores bounded structural task/thread references,
cadence, timezone, next-run timestamps and positive native receipts in the same
private SQLite handle as the inbox. It is a runtime service component, not an
installed/activated daemon or a substitute for a signed assistant plugin. Private
DB lifecycle, source polling and backend projection are wired by the host-only
`trelio-assistant-coordinator.mjs` component. Dedicated plugin installation,
business MCP admission and supported Windows readiness still gate unattended
activation. No existing pilot or human-plugin session is silently migrated.

### Moving recovery to operation receipts

An ordinary Trelio agent starts from a user-selected task, reads its effective
authority, and uses `prepare_agent_workspace_run` to open or reclaim its own
Run. The task assistant starts from a due assignment or routed event and
uses `prepare_assistant_workspace_run` under its own device/pass grant.
Both routes use the common Workspace engine to checkpoint, fence the next
writer and accept the exact candidate against the accepted base. Both read
back the canonical revision. A scheduled assignment also has a separate
outcome receipt to settle its delivery and update its cadence.

The dispatcher owns timing and exclusive launch. Backend admission owns the
assistant identity, binding, task permissions, encryption recipient and
durable owner decisions. These differ from an ordinary interactive launch.
Reconstructing Run and tool outcomes from conversational order duplicates
evidence already held by the corresponding operation.

The target recovery contract has three owners. The dispatcher holds the device
and pass fences, selects due work and establishes that the previous writer can
no longer use its authority. Run recovery and the next task step belong to the
agent, using current task rules, its retained draft and the accepted result.
Workspace, domain mutations and provider adapters reconcile their own receipts.
An outbound operation with unknown status keeps its original attempt fenced
while unrelated work can proceed once the writer has been safely released.

Move the confirmed boundaries first, using existing journals. The dispatcher
checks the exact backend outcome before opening old native history. A confirmed
outcome can settle after a tool-free claim and release of the exact thread,
even when the original turn UUID is unavailable. The dispatcher rechecks the
same receipt after the probe and records the original thread and delivery in
SQLite. Signed maintenance uses the same proof to verify a safe update boundary.
Once SQLite records completion, the dispatcher uses that row and a fresh backend
read to release the protected pass. Prior turn-based receipts remain readable.
Pending passes still need a native writer handover and task-scoped
operation read-back before new passes can stop using whole-turn classifiers for
saved drafts, provider reads and recovered outcomes.
The optional device `task-pass/read` recovery context selects the prior accepted
material, the retained Run's checkpoint and explicitly pass-bound native
operation receipts at one expired lease revision. The signed client validates
its pass, binding, delivery and thread, and rejects inconsistent or mixed draft
anchors. Coverage remains partial. External effects and historical operations
without pass provenance still have their own reconciliation rules.
For a retired pass, the same read sends the original retirement receipt ID.
The client verifies the receipt against the device and original scope before
HTTP and requires a closed response with the same lease revision. A rejected
or unsupported selector leaves recovery unavailable.
An event-free scheduled pass can already have accepted its canonical Run when
the original process stops. The device verifies the actual native save and
accepted read-back, together with independent signed read proofs and committed
native receipts. The order and number of ordinary reads do not matter.
Any unknown external effect keeps its fence. The backend checks the exact
retirement, accepted head, still-pending owner question when present, and
previous schedule. It issues a new accepted-only session on the same chat.
Only the ordinary pass confirmation and encrypted reads of the exact accepted
Workspace and head are available in that session. The common material reader
verifies its native route, recipient and Git evidence. The old lease, save and
stop time remain immutable.

The dispatcher records the first marker before native start. An ambiguous
attempt permits only read-back of the business receipt. A completed native
turn whose sole exact confirmation was refused by the old local material
profile has a known pre-dispatch outcome. After matching that refusal and the
current accepted Run and schedule again under the exclusive writer, the
dispatcher may record one distinct correction marker in SQLite v35 and
confirm with the same request ID. An uncertain correction keeps both markers
and permits read-back only. A confirmed receipt consumes the original slot
and records the next schedule in the same transaction. Other tasks can run
while this one waits for reconciliation.
Admit the new path only when both backend and runtime support the fenced
handover and the retained pass can prove its own operation state. Keep the
legacy classifiers for existing unsettled passes without that evidence.
Missing records never prove an operation was not attempted. A native reader
reporting an interrupted status is insufficient evidence of writer release.

### New work with a retained external effect

Current servers advertise `independentTaskPasses` in the existing authenticated
heartbeat. Once the device verifies the former writer's retirement and releases
its local signer, the normal queue can select the same task's next delivery.
After reading the original business receipt, the dispatcher can retire an
expired ordinary writer under the existing exclusive native claim without
classifying its past tool history. A reserved continuation keeps its own path.
When the server advertises `canReleaseStoppedWriter` on a leased task, the
dispatcher may instead return that lease once the native turn has completed
or failed and there is no remaining recovery step. The exclusive writer
verifies the same delivery marker, turn ID, terminal state and empty queue
before `action=release`. A missing reply or an interrupted observation alone
still requires expiry. An older server uses the existing expiry path.
Scheduled work and a new wake use the original chat, current task binding and
ordinary tools. The stopped delivery keeps its original events, receipts and
unconfirmed effects. A scheduled outcome advances its clock through the normal
completion, and an event-driven outcome leaves the clock in place. The operation
that attempted an external write owns its read-back and replay policy.

The following restricted successors describe compatibility with older servers
and work already admitted under those profiles.

After native retirement and release of the previous writer, an overdue task or an
authenticated owner-answer notification may start a new pass in its original
chat. The device and server check the same task, device, binding generation,
retirement receipt and lease revision. Both check for competing work, outstanding
owner decisions and recoverable material. A retained local checkout must match
its accepted base and pass the existing clean-checkout observation. For an owner
answer both sides match the exact question and existing unread notification.
The task worker reads and interprets that answer through the normal task tool.
An independently verified source read may support the existing ordinary
owner-answer handoff. A missing historical provider receipt leaves its effect
fenced and the same real answer remains available for restricted work.

If this owner-answer pass also stops, the server's closed-pass read binds the
new retirement to the earlier receipt and the same owner notification. The
device retains both interrupted deliveries, their material and the unprocessed
notification. An exact read of the existing retirement after restart releases
the local signer so other scheduled tasks can run. A different parent, wake or
binding keeps that signer on hold.

The host journals the new delivery and its immutable original pass reference
before contacting the server. Repeating the same begin observes its one start.
The device and native signer retain the restriction across process restarts.
The worker may read its task, its directly related parent under ordinary task
ACL, its own accepted material and existing accounts. Provider calls require
live platform verification and read-only arguments declared by that exact signed
package. The host also rechecks the selected local account after a read and
discards output if its binding was revoked. Immutable guide pages use the ordinary signed guide reader. Ordinary
task or browser mutations, credential setup and source acknowledgements
have no admission in this profile. A separately scheduled Telegram report
uses the receipt-bound path below.

The worker uses the observations already in its chat and records newly verified
facts, partial results and remaining limitations in a new canonical task Run.
The first reconciliation completes against its own accepted Run. A new
owner-answer event is consumed only with its confirmed business receipt. Later scheduled
checks at the same accepted head can report `noChange` when the goal, cadence
and material are unchanged. The server verifies the preceding reconciliation
receipt and checks for pending drafts, new effects and retracted material.
Once a confirmed scheduled successor advances the calendar, a later delivery
uses the ordinary task profile. Both retired attempts retain their original
receipts, events and effect fences. An early owner mention does not advance the
calendar. If the scheduled successor stops before confirmation, recovery stays
bound to that slot and its own receipt. Only authoritative settlement of the
original operation can remove its effect fence.

The native reader can project provider attempts from one stopped task turn
selected by its recorded delivery and turn ID. It uses the full App Server
record. Signed read receipts identify reads. An unconfirmed skill call retains
its skill ID, and managed browser calls retain their HTTPS origins. The
projection contains neither browser paths nor provider arguments. An
unrecognized executor leaves the projection unavailable. This observation
changes no pass profile and supplies no settlement or send authority.

An admitted calendar carry can send one explicitly authorized report about its
verified new interval through the existing signed Telegram sender. Each
provider call in the original turn must have a signed read witness. A native
browser origin records where an action took place. Its meaning remains
unclassified, so the original hold stays in place. This path does not admit
browser input.
The host reserves the existing binding's due slot in the same private inbox
immediately before the child starts. Schema v41 retains the report operation UUID
and a digest of its selected account, recipient, content and options. A new
delivery of the same slot can use only the same request. The provider owns
its exact message ID, durable submit fence and read-back. The native task
outcome still requires the accepted Workspace and existing cadence.

If an owner-answer turn checkpointed its own WORK in a fresh or resumed
canonical Run before stopping, a due calendar check can use that material.
A lost checkpoint reply is recoverable from the exact committed server
checkpoint, unchanged local Run metadata and the two verified WORK blobs.
Closed metadata reads and reads of an explicitly resumed named Workspace
provide no evidence about the task file. The host
binds both released writers, the original answered notification, the exact
turn, Run, checkpoint, file digests and clock to the new restricted pass.
The notification stays attached to its original delivery. The native turn input
describes only the admitted calendar work and retains the ordinary marker and
task-scope header. Prepare the new own Run without a Run ID, follow its returned
open and read both pinned authority files. A continuation first looks for a Run from this same calendar pass and
uses a new one only when none exists. Use `use_assistant_workspace_files`
with `{"action":"carry_forward"}` in that destination Run. The host
compares the accepted and checkpoint Git blobs and the destination bytes under
the new Run's lock. The first pass records its actual result in its own Run.
Later due periods use their own last accepted WORK. The same signed read-only
skill rules used by other reconciliation passes apply to new source intervals.
For a site without a matching skill, this scheduled pass can also observe
its existing managed profile. The native receipt and the signed local worker
allow same-origin navigation, screenshots, scroll, status and close. Restoring
the protected profile keeps its session cookies, including the identity host's
cookies, while the browser stays within the requested origin. A click at a
visible link's coordinates on a fresh frame follows its actual same-origin
anchor in the same tab, including links inside accessible embedded documents.
The browser resolves the destination without dispatching a mouse event or
handing the URL to the model. Distinct refusals identify an unavailable
embedded frame, a missing anchor, a download link or a foreign destination.
These reasons carry no frame or destination details. Ordinary browser input
and Secret fill require ordinary task authority.
A signed browser skill owns its provider origins, same-account entry points,
UI checks and fallback. Its signed read commands can use the existing account
for that skill and return a read witness. The general browser stays on its
original origin in this pass. It reports a blocked redirect as
`navigation_origin_mismatch` and keeps the session open.
The old external action stays fenced. If the restricted calendar writer
stops, its own verified retirement releases the device. Native admission may
select that exact receipt for the same outstanding slot. The new restricted
writer uses its own Run and the same frozen checkpoint verified before the
preceding writer started, or the prior accepted material. Only the first
carry needs the original answer in the latest native history. The interrupted
drafts and all prior effects remain attached to their own passes. An already
completed slot cannot admit another writer.

The private native history reader can distinguish an interrupted reconciliation
that only read the task and opened its exact, independently selected Run. It
matches the scheduled reconciliation prompt, task authority pages and same Run
open handle. A failed authority-page read requires a complete result for the
same request. The signed local account catalogue can complete while the Run is
opening. Provider commands, any Workspace save and an unverified native item
refuse this observation. The reader returns only the native turn and Run
locators and base head. Separate local Git and backend checks must establish
whether there is any material or external effect to recover.

When both the original due pass and its first restricted successor are
interrupted, inspect the entire latest native history through the original
turn. Both retired passes must be device-released and carry no inbox events.
The originally accepted task checkout of the successor must still be clean.
The worker repeats the same history and Git checks under the exclusive native
writer and reads the device-only settlement before requesting it. The backend
checks both retirement receipts, the unadvanced due slot, the exact expired
empty Run and the absence of material or effect receipts. Its single immutable
receipt clears just those two task holds in one local journal transaction.
After a lost response the worker reads that same receipt. The next ordinary
scheduled pass can start on the existing due slot. Only its business outcome
can advance the schedule. Neither interrupted turn, Run, owner question nor
external message is retried or completed by the settlement.

### Pre-native reservation recovery

An expired reservation remains review-only unless the SAME trusted coordinator
holds its current private lease and the SAME delivery has durable
`native_started=0`, an exact protected active pass and full negative native
summary coverage. `uncertain` alone is never absence: missing pagination,
duplicate/invalid markers, running/failed/completed history or read errors refuse.
The SAME native account/model preflight runs once, then host-only
`beforeInvocation` performs existing `renew` with explicit `preNativeRecovery`.
A UUID/previous lease revision is committed first in the SAME v12 delivery row;
lost response/restart repeats that exact intent, without another delivery/chat.
If the exact idempotent reply and current pass agree that a committed renewal
has already expired, replace the settled intent with one for that next lease
revision. The same owned writer has already observed the missing native
marker. Keep the zero-start bit and freeze the new key before the same guarded
pre-native renewal. An unresolved reply cannot rotate the key.
Setup/identity and inbox leases, current native binding/model and the zero-start
bit are rechecked around HTTP and before the irreversible start CAS. Watchdog
renewal starts only after this receipt settles. Native registration history,
outcomes or operations deny recovery independently; no closed pass, source ACK,
event processing or health clear is manufactured. Real committed work remains
required to clear a dispatch incident. Old parent processes can use this through
the current signed tick worker without restarting the supervisor.

### Automatic terminal continuation

A positive native completed turn without a business receipt is retained, not a
bit-zero reservation. The SAME trusted coordinator uses `task-pass/renew` with
`continuation=review|read|resume, automatic:true` under the original task authority.
Native ledger v2 freezes the original terminal turn, protected pass, binding,
model pair and SQLite lease; it returns a NEW independent invocation marker,
without a human question or notification for this technical recovery. A task
continuing under a reconciliation pass receives its server-bound retirement
receipt, optional due slot or owner notification in every v2 review, read and
resume response. The local protected pass supplies the expected values.

A completed reconciliation turn with a pending business outcome uses this same v2 protocol under its original restricted authority. Compare the full protected pass by value after a fresh read. The live pass and every native review, read or resume must retain the exact source-retirement link, scheduled link and notification before a new invocation starts.

The continued check inspects its own original Run, preserves its local draft
and uses the accepted revision if finish already succeeded. A calendar carry
checks the existing WORK before copying a source checkpoint into that Run.

The original pass/delivery/chat and all operation history survive. Both ordinary
and restricted continuations renew that pass once by CAS only inside the
before-start callback of the exclusive native App Server writer. Review reserves
the marker; a competing writer leaves the lease and both invocation bits
untouched. Persist the renewal attempt before the request. If its response is
lost, read that same review receipt on restart. A new native invocation still
requires a fresh writer claim and live admission. The native preflight and turn
share one outer bound, and the actual turn also observes the once-sampled live
lease. Child exit or timeout cancels pending host checks before renewal or start.
SQLite schema13 retains structural continuation history in the same
delivery, preserving schema12 recovery JSON and the original native-start bit.
Each marker has its own monotonic start flag committed before the model turn.
No transcript, prompt, reply or claimed
business result is journaled. Before launch the host repeats positive terminal
read-back, protected identity/pass, fresh ACL/model/lease and full negative new
marker coverage. Unknown/running/generically failed/ambiguous history and unknown new starts
never authorize replay. Schema14 preserves the whole legacy JSON unchanged and
appends new structural intents to an indexed table in the SAME SQLite journal.
Latest-intent and per-prerequisite count reads are bounded, without deleting
old starts or adding another pass/chat. Twenty remains the attempt limit for
one actual prerequisite fingerprint: the native trusted hook definition hashes
and the exact immutable signed worker version selected by the existing loader.
After a started continuation stops without a business receipt, the host can
return its writer as described above and admit another task. It binds the latest persisted
resume and start to their exact turn ID, marker and status under exclusive native
ownership, with an empty queue and the current server retirement receipt. The same
check applies when a completed continuation has spent this prerequisite's budget.
An ordinary continuation with a recorded prerequisite fingerprint that
completes without a business receipt uses the same retirement. It does not
renew solely to repeat the outcome check.
Historical unkeyed hook attempts and specialized recovery with a positive
draft, accepted-file or native receipt witness keep their existing paths.
The pending task outcome and every old start remain in the journal.
Switching back to a spent fingerprint does not reset its count. A newly repaired
definition/runtime may therefore continue the retained pass automatically; a
new model-supplied epoch, history reset or cap increase is not accepted.

Before creating/renewing a terminal-continuation intent the production host reads
the original native authority. A task that became `done` permits only settlement
of this retained pass's existing own canonical task Workspace Run, created during
that pass. Native task reads, observed registration/renewal and ordinary Run
save/finish keep current device/model/ACL/recipient/lease/CAS checks. There is no
new pass, Run, named/foreign/older Run, related scope, domain action, skill or
Secret execution. The host retains the ORIGINAL protected binding generation,
never adopts the scheduling generation advanced by `done`. Start/watchdog SQLite
renewal accepts terminal state only for the already native-started task delivery;
source snapshot checks, monotonic marker and current native pass remain required.
Original source routes use the existing fixed lookup with exact `routeIds` and
`settlementPassId` from that protected pass. Native lookup rechecks the current
source/device and retained canonical Run, returning original structural receipts
only, including before renewal of an expired retained lease. This grants no new
body/read slot, processing or ACK. Invalid/reconfigured/revoked sources still stop.

Before creating/renewing a terminal-continuation intent the production host reads
native `hooks/list` for the exact task folder. It requires the three enabled,
trusted dedicated-plugin hooks, no inventory errors/warnings and valid native
definition hashes. Each real task/intake execution checks again before its
irreversible start bit. Missing/untrusted hooks report the existing closed
hook-review incident without launching another model turn; tool-free READY
provision is not this check. Inventory/fingerprint never replaces actual hook
dispatch, live native pass/ACL/lease or observed one-use proof. No config/trust
mutation, automatic Codex restart or human-plugin fallback is performed.

A retained v1 pending technical owner question is migrated through the same ledger,
keeping its UUID/history and closing only its answer surface. An explicit refusal
or Other remains stopped. No human answer is fabricated. Legacy readers cannot
inherit v2 without the explicit automatic flag. Already-resumed or unknown starts
are read only; the original command is never replayed.

The SAME executor continues the permanent chat, instructing the agent to inspect
existing receipts and accepted state, decide what remains and continue without
repeating uncertain external actions. Sensitive-action approval stays independent.
Only ordinary exact business outcome/native receipt completes original events,
advances schedule or clears health. No new model tool, shell ABI, executor, vault,
queue or pass-close shortcut exists. Old supervisors select the current signed
worker between ticks without a Codex restart.
A retained pass does not block its own repair update indefinitely. Health holds
the same private coordinator lease while preparing the signed update. It can
verify a finished task by its outcome and native writer release, or use the
legacy terminal-marker evidence. For an expired task pass with an unresolved
outcome, a tool-free native process must acquire the exact task chat writer,
verify its empty queue, and exit. The live backend pass and local schedule,
delivery, continuation and protected identity must still match before and after
the update. No turn history is required for this path. A busy writer, unmatched
pass or unknown continuation start keeps the fence. For taskless intake, the
exact original completed or failed marker and real turn UUID still determine
the maintenance boundary.
Downloading preserves every pass/start/history
bit and never clears business health; the next worker independently selects the
verified package. No model invocation, Codex restart or owner question occurs.
An expired ordinary task continuation also permits this maintenance boundary
when its full latest history proves a clean, changed canonical accepted Run.
It does not require a prior read-only continuation. A pending save, unconfirmed
effect, mismatched native turn/head or unknown new-start remains fenced. The
same coordinator lease and unchanged pass/journal/schedule snapshots apply.


### Native model-capacity recovery

Only an exact stored FAILED turn with native `codexErrorInfo=serverOverloaded`
(or the exact legacy Desktop capacity message with absent/`other` error info)
permits this recovery. Quota/auth/transport failures, generic HTTP 503, quoted
messages, interrupted/running/unknown history and missing/duplicate markers do
not. Native diagnostics stay in memory and project to `failure:model_capacity`.

The SAME delivery retains a schema19 content-free episode: first observation,
latest failed turn/marker, saturated delay step and due time. Pauses are 1, 5,
15 and then 30 minutes after each failure, indefinitely; polling/restart cannot
reset the clock. Each attempt is a NEW monotonic marker in the SAME permanent
chat. Task work renews its SAME native pass through the ordinary continuation
receipt, with fresh hook/model/ACL/lease and full negative child-marker coverage.
The agent inspects saved state and operation receipts first. It can repeat a
failed read under current admission or choose an authorized alternative. A
confirmed effect stays recorded. An unresolved send, mutation or provider ACK
stays on read-back while independent authorized work can continue. Capacity entries
append to the existing indexed ledger under a separate budget key, without
spending or resetting the generic twenty-attempt hook-repair budget.

A failed initial tool-free PREPARE/READY also preserves its one provision and
persisted chat UUID. A new empty GUI-queued READY may follow exact failed native
read-back and a new durable local start fence; no second thread/create/bootstrap,
foreign writer resume, settings turn or business tools are permitted. A later
unknown attempt immediately restores the ordinary dispatch uncertainty fence.

Health protocol v3 adds only `codex_capacity_wait` and an independent server
first-observation latch. The normal account notification engine warns once after
15 minutes; attempts continue. Successful committed business/native recovery
clears only the appropriate obligations and emits one recovery if a warning was
sent. Short episodes remain silent. Metadata/READY, quotas or an unrelated
login/hook success cannot clear the latch. V2/legacy health readers hide the new
reason while retaining exact CAS; backend/migration must precede runtime rollout.
The signed tick returns an optional closed `nextPollMs` (1s–5min) so current
supervisors honour the first one-minute retry. An already-running old supervisor
keeps its existing five-minute granularity until its normal lifecycle ends; its
unknown-work reporter cannot turn the new paced wait into dispatch review.

An owner-private source question uses that same pacing clock (schema21 on the
original owner-intake table), not the thirty-minute lease as an error timer.
Only the exact native FAILED/model_capacity turn, still-unread native body,
no task or outcome receipt and absent local send/positive/abandon fences admit
early retirement through the existing device cancellation. The coordinator
first freezes the local row to UNCERTAIN, then durably consumes its one cancel
attempt before HTTP. Unknown cancellation permits exact GET only, including
after expiry; a still-LEASED result never permits another POST or model launch.

Positive CANCELLED read-back plus the original terminal marker permits one new
native intake for the SAME signed event, source, account and owner. It reuses
the SAME permanent chat, fresh owner/source/model/hook admission and a fresh
native lease/marker; the old receipt, deadline, start bit and history remain
immutable. No root resend, new task/Run, ACK, provider replay or model fallback
is involved. The inherited first observation/step/due time survives SQLite
restart and subsequent failures (1/5/15/30 minutes). The existing total owner
retry-chain bound of twenty remains; reaching it retains review rather than
starting another invocation. Generic changed-hook recovery remains independent.
Body-read, attempted/unknown send, created task, running/unknown turn or a
capacity-looking error does not admit this path. Native empty READY recovery
retains its separate provision contract above. Tests compose the worker tick,
production host factory, real device HTTP codec and SQLite reopen, including
lost committed/noncommitted cancellations and exactly one reply.

## Cycles

The ordinary dispatcher uses a single inbox claim for each selected job.
It first provisions missing task chats, then selects routed wakes, then walks
the due tasks in clock order. It reads the ordered timers once per selection.
A paused source leaves its timer untouched and the next eligible task can run.
New company policy exclusions apply to the rest of that selection. After the
claim, the same native executor runs the task in its permanent chat. The
scheduler has no provider commands, model prompt or independent completion flag.
Old-server reconciliation remains separate from ordinary dispatch.

The common Workspace opener keeps the failing materialization step on the
original error. For new checkouts an assistant receives the local category or
the failed step if only a generic failure was available. Only the closed code
crosses the worker pipe. A failed open cannot advance the task clock.

Cadences: 30 minutes; 1, 3, 6, 12 hours; daily, weekly, fortnightly, monthly.
Short cycles use elapsed time. Day/week/month retain the original local wall time;
month-end clamps per occurrence without drifting Jan31 -> Feb28 -> Mar28. DST
chooses the earlier overlap occurrence and moves a missing local time forward.
Missed periods coalesce to one pass and the next future slot, never a catch-up
burst. A task may adjust its cadence after substantive assessment; the host
validates the enum, current task scope/authority and CAS before recording it.
No content/reason/instructions are stored in SQLite.

Registration is idempotent for the same canonical origin/assistant/company/task,
source binding and native thread. A thread cannot be reused for a different task;
a repeated request cannot replace the permanent chat. `done`, pause and revocation
stop the schedule. Local active state never permits execution without fresh
backend authorization. Cross-company tasks retain separate keys and references.

The trusted `completeInsideInboxTransaction` callback records completion in the
inbox transaction. Only a scheduled pass or a confirmed schedule change advances
the next run. A delayed mention, owner reply or routed message can therefore
finish while a regular check remains due. The dispatcher can claim that check
next under its existing authority and duplicate-prevention rules. Callback
failure leaves both the event and timer eligible for their original completion.
Only a genuinely due scheduled pass records `lastCycleAt`. Clock-controlled
tests cover both delivery types independently of the Windows timer.

## Native adapter

Native history is bounded by the App Server frame and total response sizes.
Within that budget the evidence readers examine the entire turn. Passive
reasoning, progress messages and waits do not consume an action budget.
Each recovery still requires its own confirmed actions and receipts.

An ordinary task with a live writer lease streams App Server notifications
under that lease, including an ordinary continuation after a terminal
marker. Recovery preparation stays bounded until the owned writer verifies
the renewed lease through the existing admission. That lease then supplies
the turn deadline, and every subsequent positive renewal of the same writer
advances it. Restricted recovery retains its original deadlines.
The transport caps each JSON frame at 4 MiB and releases
processed frames. Completed browser observations do not spend a lifetime
byte budget. Bounded metadata and history operations retain their total
response limits. Terminal status still requires the persisted marker read-back.

### Durable human goal

Every business pass receives a strict structural task context over stdin:
assistant/company/task UUIDs and `assistants/<assistantUserId>/WORK.md`. The host
computes the path from the immutable assistant ID, never a name or message/path
supplied by a source. Missing or extra fields fail before native I/O. Separate
tasks/companies use their canonical Workspace roots; several assistants in one
Workspace keep different files. READY probes have no task-state instruction.

The installed task-worker skill owns the Markdown format and continuation flow:
read shared context and own state, preserve the human goal and completion criteria,
record confirmed progress, pending replies/owner decisions, uncertain sends and
the next justified action/wake. Keep one compact current business state and the
minimum exact recovery references; shared facts stay only in canonical material.
Do not duplicate tool output, old error/UI inventories or diagnostic history in
WORK.md, shared context and handoff. An unchanged blocker or review timestamp
alone uses accepted state/noChange without another Run/worklog. Supply the
current accepted head and omit acceptedRunId for noChange. The host returns a
correctable input refusal before protected reads or native completion when a
Run ID accompanies noChange=true. New answers, decisions, changed blockers and
deliverables remain substantive saves. A scheduled review of a linked
conversation that fully verifies a new interval saves the new coverage boundary
even if the interval is empty. Retain the last message ID when it did not
change. Record the actual covered interval in the existing task state through
the ordinary Workspace Run. Partial reads and failed saves keep the previously
accepted boundary. An empty routine review needs no notification. Save ordinary
company task data with the common Workspace Run and its existing revision check. The
coordinator does not read/cache the Markdown or store goal text in SQLite.

An ordinary full-task pass rechecks a retained technical blocker through the
current relevant read-only route before carrying it forward as waiting/noChange.
A previous question or WORK.md claim is historical evidence, not current tool
availability. A successful guide/file read resumes the first unfinished authorized
step; an actual access, login, setup or owner-decision blocker remains intact.
Unknown external effects still require read-back, never replay. The host selects
this instruction from the native task profile, not from source prose. It cannot
deterministically interpret a natural-language blocker or choose its provider
operation, so that semantic assessment stays with the model. Restricted save,
intake, discussion and readiness modes do not receive this ordinary-work step.

Waiting finishes a pass, not the goal. The task worker keeps a recurring check,
returns to the same chat on permitted events, and verifies real send/read/schedule
outcomes before progressing. Fulfilment or authorized cancellation stops only
this assistant's cycle after server confirmation; it does not complete another
assistant's part or the entire task. Shared task files retain normal ACL and E2EE;
no private credential belongs in them. The backend-confirmed outcome below owns
goal-stop; native prompt/path tests alone do not prove activation readiness.

### Mention-derived discussion

Native assignment discovery also accepts current canonical mentions without
adding the assistant to the participant list. The assistant owner's mention
allows the existing start flow; another author's first connection still needs
the SAME owner decision. Mention access never grants project/admin/Workspace
rights. The native binding and immutable pass select `workMode:discussion` for
comment-only access; ordinary editable task access keeps `workMode:task` and
all existing material evidence. The host never infers mode from message text.

A discussion uses the SAME queue, observed proof, dedicated tools and permanent
task chat. Its stdin locators omit `workStatePath` and reject external source
references. The prompt asks for the permitted task/rules/discussion read and an
ordinary native task reply. Completion supplies exact `replyCommentId`,
`goalState:completed`, `noChange:false`, without Workspace/material or source
processing fields. The native handler independently requires this pass's own
published comment effect and exact unchanged revision/current access. A model
ID, successful turn or unrelated comment cannot replace that receipt. Encrypted
comments use the SAME content adapter; completion does not read company keys,
Workspace containers or create a WORK.md. Restricted skills/Secrets/task edits
and external ACK remain denied by the server, not merely the prompt.

Initial discussion chat registration immediately pauses its timer, before any
native schedule report. Its accepted inbox and original queued mention remain
runnable without a second mention. Confirmed reply completion stops the timer;
restart/elapsed time/ordinary comments cannot create work. A fresh real mention
or permitted owner answer can resume the SAME chat. A later native full task
assignment uses ordinary material/goal/cycle semantics. The mode is closed
structural presentation metadata, not another journal or an authorization flag.

### Native invocation

The isolated executor uses public [App Server](https://learn.chatgpt.com/docs/app-server)
methods in an owned process. The permanent task chat retains its UUID and history.
The assistant uses `turn/start` on that process so its tool policy is in effect
for every turn. `thread/queue/add` inherits the existing Desktop writer's tools
and does not expose a per-turn tool policy.

The process disables shell, app connectors, delegation, Code Mode and built-in
web search. Code Mode routing and its execution host have independent switches.
Both the owned process and the thread disable the local routing flags and
designate `mcp__trelio_assistant` as direct-only. Codex can still advertise a
wrapper when model metadata selects Code Mode. The wrapper's execution host
stays disabled, and the assistant's tools remain directly callable.
Thread-local overrides retain only the installed assistant plugin on a legacy
device or the registered signed assistant launcher on a standalone device.
The owned process verifies its feature inventory and the one connected
`trelio-assistant` server. An incomplete inventory or tools on a disabled server
blocks execution. This does not update persisted Codex configuration, trust or
human chat settings. The owned turn has a read-only sandbox with network disabled
for commands, no execution environments and no native interactive approval.
The native regression selects Code Mode in a disposable model catalogue and
checks the model-facing tool list and a direct MCP call across process restart.

New chats persist their UUID before the empty `TRELIO_ASSISTANT_DESKTOP_PREPARE`
turn with the exact company model and effort. The same writer then runs the second
empty READY under the ordinary provision marker. Exact terminal read-back earns
provisioning. The original one-use provision bit covers both turns. An uncertain
create/start never creates a replacement chat or repeats a marker.

An expired third-party triage reservation can recover before any business
chat has attached. The backend must positively certify the exact frozen batch
still has no chat, runtime session, body read, question or outcome. Two exact
native not-loaded responses distinguish an unavailable staging chat from
ordinary uncertain history. Under the same coordinator lease, retain the old
chat and marker and allow one distinct empty READY provision. Only its exact
native completion can lead to the first attachment. That attachment and its
fresh clock commit atomically under the original source and model snapshot.
Lost provision or attachment responses permit only exact read-back. The
original business marker and events never change. Dispatch health can recover
only after the resulting native turn, committed classification and pass release.

Every newly owned process reconnects the admitted MCP server, including ordinary
tasks, discussions, owner chats and restricted continuations of existing history.
It can expose the correct cached catalogue before reporting a live connection.
Re-read that same complete catalogue with the existing bounded backoff and
original signal/deadline while native status is null, notStarted or starting.
This wait precedes task renewal and model input; an empty pending catalogue
grants no authority. A foreign tool, invalid inventory or explicit failure still
refuses, and only connected status with the exact required tools permits a turn.
Protocol regressions cover resumed kinds, late refusal, cancellation and expiry.
The real native restart fixture delays its synthetic MCP catalogue and checks
that no model request precedes delivery, preserving the same writer and clocks.
Some native versions wait inside the status RPC instead of returning pending;
neither behavior supplies evidence of a live business result.

An older staging format
can earn one distinct technical marker only after every abandoned thread
returns the exact not-loaded response and native first-attachment eligibility
still holds. Keep all older starts and markers. Lost corrected starts remain
read-back-only.

A legacy task provision is eligible only when its durable first failure is
the scoped execution-policy refusal after the native UUID was stored. The
exact current task binding and same-device same-ID host claim must still
have no registered thread, no active protected pass, no associated event and
no prior continuation. A task pass cannot start before that registration.
The old native chat must independently return both exact not-loaded responses;
an unreadable history, matching marker or generic RPC failure cannot qualify.
Schema31 adds a separate one-use technical marker and new UUID without changing
the original claim, thread ID, start bit, failure, or inbox events. The same
exclusive coordinator rechecks eligibility and the native claim before starting.
Only the complete history of one exact tool-free READY can register the chat.
After a lost start it only reads back that marker; no replacement or repeated
input is allowed. READY alone never clears the incident or proves task work.


An IGNORE decision covers the whole frozen batch. If a recovered triage's
original complete turn already read the batch but the exact schema explicitly
rejected IGNORE with the full event list, ordinary expiry/cancellation stays
immutable. The same signed coordinator verifies the whole native terminal turn,
then records one separate closed confirmation with the current backend. The
backend checks the exact cancelled receipt, device, source/model, spent read
proofs and absence of a spent resolve, route, question or competing original.
Schema30 stores only the terminal and confirmation UUIDs. An uncertain write
can read back that same receipt. There is no new lease, turn, source read,
unsubscribe or provider action. Normal health recovery still requires no other
retained device uncertainty.

On subsequent turns, the exact UUID, cwd, model and effort must still match.
Native `thread/resume` acquires the writer. A `notLoaded` report from the current
process cannot rule out a writer in another process. The native writer conflict
or pending queue blocks the assistant before its start bit. No model turn or
alternative chat is used to reconfigure private history. Hook admission remains
independent of the tool inventory. Terminal observation and bounded marker reads
share one absolute deadline. Stopping the owned process does not prove the result
of a started pass. Its original uncertain outcome retains the no-replay fence.

The owning process must see both `use_assistant_browser` and
`use_assistant_workspace_files` in the native assistant catalogue. The full
assistant role and work-state reference are loaded from the exact running plugin
and passed as private turn instructions, each labelled with its exact relative
platform-document name. The current execution adapter precedes both unchanged
complete documents and explains that their platform-file read is already
satisfied by this delivery. Fresh company and pinned Run authority remain
independent. The execution adapter and assistant MCP follow the shared
[reply language order](agent-workspace-runtime.md#reply-language).
Automated wake text does not select the owner's language. The host keeps
native wake markers and verification inputs unchanged, including on resume.
Disabled Code Mode is the intentional isolation policy, not evidence
that direct MCP or signed guides are unavailable. Ordinary task prompts apply
these delivered documents instead of asking to open them again. They do not
change the installed skill or other chats. The ordinary user message carries the fixed
delivery marker, native scope and instructions for that wake. A scheduled review,
discussion, owner message and batch triage receive their own operations. Exact
historical task-root checks accept either the complete original wording or the
complete current wording for the same permitted scope and delivery. Restricted
recovery and READY prompts keep their original forms. The native regression resumes the
same persisted chat containing a synthetic stale blocker in a new owned process,
checks the actual model request for complete documents/current guidance and
executes a direct MCP read without changing configuration. That fixture proves
delivery and isolation, not autonomous business success with a live model.

The native fixture tracks every actual App Server child, including metadata
readers whose RPC result precedes their process close. Its ordinary inspection
clients receive EOF so native MCP disposal finishes normally. Restart phases
join the exact preceding App Server close events before opening native history
from a new process. The deliberately competing writer stays live for its busy
assertion. This wait neither signals a child again nor retries an RPC or turn.
Cleanup joins all retained close events under the original test deadline. Once
an inspection client has finished its RPCs and actually exited, the fixture can
close its own pipe ends even if another native process still holds an endpoint.
The fixture distinguishes a missing process exit from a pending pipe close.
On hosted Windows the
carrier stages the workspace inside its own fresh pinned CLI directory and
removes that directory only after the entire test process exits successfully.
Node child close alone can precede release of the native cwd handle. Keep the
same bounded removal and fail the gate if it still refuses. The carrier keeps
the tree after any fixture failure; diagnostics use closed counts/codes.
Production termination and model/tool/configuration
assertions remain unchanged.

Read its fixed command schema with
`get_trelio_tool_contract(name=use_assistant_workspace_files)` through the
native company discovery session. This lookup forwards only the exact tool
name and does not open a local profile or admit a file operation.
Opened Run files use `use_assistant_workspace_files({runIdentity,command})`.
The server receives only Run locators, the active pass and its one-use observed
proof. The host repeats native own-Run/lease and managed-recipient checks before
reading or committing a local edit. `list` pages one relative directory,
`read` pages UTF-8 text with a stable SHA-256 and `replace` requires that digest
or null for a new path. `source:"authority"` allows only the fixed pinned
rules, profile and checkpoint reads. Successful open and reopen return the two
ordered `authorityReads` calls with exact Run coordinates and the local
`source:"authority"` selector. The model follows `nextOffset` to finish each
file. These are read arguments only, with a fresh native admission per call.

A status request reads the current native Run even before the first successful
open. If the private checkout is missing or still belongs to a previous Run
of the same Workspace, return the native status with `localWorkspaceState`
set to `unverified` and empty output. This creates no directory and supplies
no local Git evidence. Only a matching checkout admits heartbeat or changes.

Link targets, protected controls, absolute
paths and nontext bodies are refused. A local edit changes the draft only.
Ordinary checkpoint/finish still performs durable submission and CAS.

An admitted signed `skill_run` command `guides` returns text part zero even
without `guidePart`; an isolated assistant never receives only local filenames.
The ordinary `--local-account` selector is parsed by the SAME account parser
and preserved byte-for-byte in the invocation and every `nextCall`. Explicit
`guidePart` selects 0–63 only for that exact provider command; extra provider
arguments and malformed/duplicate selectors fail before private I/O. Backend
schemas bound presentation metadata without copying the host's account grammar
or inspecting encrypted argv. Before encryption and after native admission, the
SAME assistant action projection validates the page selector and removes it only
from the generic CLI parser's copy. The original `guidePart` remains in both
signed preparation/publication bindings and the native echo; it never enters
provider argv. Encrypted regression follows every actual returned `nextCall`
through real HPKE/protection/hydration and the signed provider child. The host
verifies the complete manifest against the current signed package, then returns
its exact text part. The final child
boundary verifies the closed page/digest and derives the next read from the
admitted action, never provider-authored continuation metadata. Follow `nextCall`
until null and read all parts before work. An absolute provider path cannot
select a local read; every part retains fresh native/pass/account admission.
The same pure path predicate serves the producer and final wire guard.
Packages built from `scripts/` contain `instruction-guides/part-NN.md` at their
root; packages built from a parent retain `scripts/instruction-guides/part-NN.md`.
Both and the existing flat `references/*.md` contract are accepted only when
every manifest row matches the verified package bytes, length and digest.
Repository layout is never inferred from a provider's installed directory.
Regression coverage builds/signs/materializes the package, runs its actual
provider child, then checks parent delivery, all pages and unchanged account
selection. A later native pass refusal still blocks cached guide reads.
Accepted material continues to use exact accepted-file reads.

Owner-private first-chat handoff has a separate bounded readiness-verification
boundary. A completed PREPARE does not establish readiness or diagnose a failure.
Only complete single-turn native history with the EXACT empty
bootstrap request, one exact `READY` answer and no tool/other items can expose a
host-only `prepared` witness. Missing, partial, duplicate, running/interrupted,
impure or ordinary business history remains uncertain.

Under the original coordinator lease, schema22 can journal ONE independent
tool-free verification UUID for that same owner intake/chat. It never reuses the
old queue marker, resets its native-start bit, creates a chat, reads an owner
body or grants task/provider authority. Fresh native source revision, company
model/effort, cwd, absent protected pass and an empty native queue must precede
the synchronous new start CAS. The original PREPARE witness and current native
source/model are rechecked immediately before that CAS. A newly arrived original
receipt is adopted on a later tick instead of starting this verification.

Only the new marker's exact completed tool-free `READY` earns readiness;
then ordinary native owner admission delivers the SAME original event once.
Restart/lost/unknown verification outcomes use that SAME marker's read-back,
never another submission, timeout extension, queue removal or local state reset.
This is a new technical verification, not a replay of an uncertain business or
provider operation. A completed verification alone clears no business/ACK health.

<a id="native-browser-observation-recovery"></a>

### Managed browser routing and cleanup

The SAME handoff producer selects this guidance only for ordinary task and
owner-intake passes, never READY, source triage or discussion. Digital assistants
use the managed browser for sites: matching signed skills retain their routing,
and `use_assistant_browser(siteOrigin, command:{operation,args})` covers other
sites with the SAME visual engine. Signed skill commands require their own
assistant execution admission. A skill can declare a separate browser or require
capabilities unavailable in the managed browser. There is no generic fallback
for that flow. Expose the exact capability or access blocker and keep the
original login, approval and unknown-result boundaries.
The first-party digital route fixes `presentation: hidden` in trusted host code:
native JS confirmations stay observable without raising a window over the
person's desktop. Models cannot select presentation; signed provider defaults
and independently authorized visible human setup retain their existing policy.

When an assistant navigation starts a detached worker, the host uses the
existing wait to observe that opening in the same MCP call and browser lease.
The observation can return the original navigation failure before the
assistant requests a screenshot. The host does not issue another navigation.
An observed redirect beyond the browser's allowed origins is a navigation
refusal even if Chromium never commits its target. The worker keeps that
fact for the owned tab until its next permitted document or closure. It
uses that refusal before read-back even when Chromium still reports the
previous allowed URL. The blocked destination stays inside the browser.

The common outgoing message self-check uses the same native `source_intake`
metadata view from ordinary task or owner-intake work, including when a skill
or browser is selected. The host advertises `review_outgoing_message` only when
the live backend supplies its definition. It sends an empty object and never
forwards draft text, recipients, pass or proof for this static prompt. The
agent applies the returned questions to its current draft. The platform rule
carries the same fallback for earlier clients. Send authority remains with
the normal browser or provider action.

The browser definition is obtained from the small native source_intake view for
either genuine origin, keeping near-bound task/company catalogues unchanged.
Each command has a fresh native proof and structural five-second receipt bound
to device/company/member/pass/runtime. Its local five-second budget starts on
the monotonic clock before native HTTP and is checked again after private I/O;
server/device wall-clock skew cannot renew or reject a fresh admission.
The complete command is checked against
that SAME fresh native schema before HTTP; URL/text/page data stay local in
plain and encrypted companies. Provider commands, Secret checkout and sensitive
actions require separate admission.
The host checks its private active pass and observed session again before input.
For verified private-owner intake, the host sends `ownerInputVersion: 1` only
when the exact native contract advertises it. A fresh `ownerInputAllowed: true`
receipt enables the existing click, type-text and key commands. The legacy
`readOnly` bit still identifies the intake origin for compatibility and keeps
the protected Secret channel task-only. Reply-only recovery and older backends
or hosts retain navigation, screenshots, scroll, status and close.
The compact initial browser definition defers its full command variants/policy
to `get_trelio_tool_contract(name=use_assistant_browser)`. The host also fetches
that exact current schema itself before every admission and validates the
original local arguments. No native schema/policy is truncated or inferred;
the combined task/intake/discovery catalogue retains its 64-KiB ceiling.
The fresh-worker reply pipe retains 768 KiB for ordinary content/metadata. Only
`use_assistant_browser` permits a 3-MiB envelope for the existing 2-MiB PNG plus
base64/framing. A larger-than-ordinary reply must reconstruct exactly through
the SAME visual PNG/MCP validator. A working task's optional `browserObservation`
must match the PNG session/frame and requested site origin. Its observed HTTPS
origin may differ after a redirect. Another MIME, arbitrary large JSON/prose,
extra fields or malformed UTF-8 refuse. There is no disk/base64-to-text fallback.
The local Codex MCP facade places that validated observation in the image
caption with the same frame data. Codex gives structured content precedence
over rich content, so an image result uses only MCP content blocks. The
protected fill still verifies the exact live browser form and origin.

An encrypted accepted Workspace inspection obtains the existing exact native
read plan within the ordinary admission budget. Its signed child runs once
under the same independent 240-second budget as an admitted skill, and
rechecks its live pass and encryption recipient before reading. This gives
cold archives time to materialize without extending admission or opening a Run.
Owner intake exposes navigate/screenshot/scroll/status/close only. Working tasks
also expose click/type-text/key; sensitive external actions keep independent
owner decisions. No JavaScript/DOM/CDP, arbitrary paths or credential arguments.

Existing OS-keyring encrypted visual storage is separated by assistant/device/
company/site; live workers use the observed runtime owner. It is a first-party
storage realm, not a fabricated enabled skill or imported human Chrome session.
Login/Secret setup remains separately authorized. Unsupported auth/OS prompts
return a concrete blocker through the existing owner dialogue, never indefinite
waiting or a transport switch. Modal observations/answers, notification blocking,
frame/credential/no-replay guards remain the shared visual engine's responsibility.
The model still decides the meaning of the dialog and verifies the site result:
mechanics alone cannot determine whether a payment/publication was authorized.

A positive native task/intake settlement receipt requests only this runtime's
graceful browser close. A cleanup error never masks that committed business
outcome or authorizes replay. Independently, detached workers close after ten
idle minutes; passive status/wait/heartbeats do not renew idle, bounded work
finishes first and manual/owner waiting cannot disable it. Auth snapshots are
preserved. The original absolute lease never slides. See
[visual lifecycle](visual-browser.md#worker-и-lease).

### Exact independent READY prompt reconciliation

A completed independent owner readiness review is compared with the SAME
`assistantNativePrompt` output used by the queue producer, including its final
newline. No trimming or prefix acceptance is permitted. The regression captures
the real submitted queue input and feeds it through native terminal polling,
strict receipt verification and later read-only reconciliation. A successful
existing review therefore resumes the original row without another READY or
owner-message submission. No native deadline, source/pass guard or business
completion/ACK authority changes.

The independent reader observes **stored** history, not the GUI writer's live
event stream ([native read semantics](https://learn.chatgpt.com/docs/app-server#read-a-stored-thread-without-resuming)).
With the actual Windows 0.164 client, that history projected the exact ongoing
GUI business turn as `interrupted` while the owning Desktop was still executing
its tools. Such a snapshot is uncertain: it earns no failure/completion receipt,
cannot release the protected pass or authorize another invocation, and does not
end the polling reader. The reader retains its original absolute deadline and
waits for actual `completed`/`failed` history. Cancellation/timeout still close
only that owned reader; real unresolved interruptions remain uncertain. The
initial empty bootstrap separately watches its OWN `turn/completed` event, where
an actual interrupted notification is terminal and never earns READY.

Windows live probes with the official 0.164 client confirmed both High and Ultra
bootstrap → exact URI → GUI queue → actual turn_context/read-back, independent
of the preceding GUI default. The SAME common signed URI opener also handed off
in the existing InteractiveToken Windows user session. These are tool-free
Desktop transport checks, not a business outcome, provider login or actual
cyclic-wake acceptance.

The SAME common Codex environment projector keeps only its public OS/profile
allowlist. On Windows that includes `ComSpec` and `PATHEXT`, with one canonical
case per name; conflicting aliases do not select an interpreter. Codex's own
MCP resolver needs them to select/launch the existing `.cmd` companion instead
of trying the extensionless POSIX file (Windows error 193). This changes neither
the plugin manifest nor native command, `shell:false`, authentication, trust,
configuration or process-start/uncertain-delivery fences. Arbitrary environment,
credentials and inherited chat IDs remain excluded; POSIX projection is unchanged.
The Windows gate uses hash-pinned public Codex 0.164.0 with an isolated fixture
profile and synthetic stdio MCP: legacy projection reproduces error 193, fixed
projection reaches `initialize`/`tools/list` through the native resolver. It
makes no model turn or tool call and is not a real assistant business outcome.

New ordinary task invocations keep a fixed thirty-minute observation ceiling,
including preflight. A separate timer stops the invocation at the earlier
native lease expiry. Before that timer expires, an authenticated read or
successful watchdog renewal can move it within the fixed ceiling. The new
expiry must advance the same owned pass and binding revision. The device
projects the server's state, work mode, pass, binding, delivery and thread
from the renewal response so the watchdog can verify the active writer.
A lost, stale, foreign or late renewal cannot keep the original writer alive. This preserves
time to confirm a saved result when a valid renewal outlasts the first lease.
Discussion and restricted continuation keep their existing time bounds. An
expired zero-start reservation follows its separate admission path. Expiry
preserves the original pass, marker and unknown-action fence.

The host passes a one-use synchronous `startInvocation` callback that performs the
inbox's leased -> started CAS. Missing history cannot authorize a second attempt.
After queue dispatch, the adapter must find exactly one matching native user-message
marker with a completed/failed turn. Quoted/tool/assistant text is not acceptance.
Missing/oversized/unavailable history is uncertainty, not proof of rejection.
Provisioning consumes no business events and needs only the exact READY receipt.
Business delivery additionally requires the trusted host's `readBusinessOutcome`
adapter: a durable confirmed receipt with exact assistant/device/company/task,
assignment binding/revision, delivery and thread IDs. Missing, pending or
mismatched outcomes cannot mark events processed or advance the schedule. Both
receipts are stored as one content-free reference. Live authority is checked
again after outcome I/O; a stopped task cannot be acknowledged accidentally.
A timeout keeps the inbox blocked until read-back/review, without replay.
The fixed device client reads the exact committed backend outcome. Production
Workspace execution, owner decisions and OS service still gate activation; native
success alone never proves business work.

A fixed internal readiness probe uses the same native path but asks only for
READY, with no tools/accounts/integrations. It is not a task execution or timer
proof. It is selected by trusted setup code, not exposed as an incoming-message
permission. Native Windows acceptance must be checked on a supported installed
host before activation; mocked child tests only verify the adapter boundary.

Tests: `trelio-assistant-scheduler.test.mjs` (real SQLite and timezone boundaries),
`trelio-assistant-codex.test.mjs` (exact transport/fencing/read-back), plus the inbox
suite. Native workflow runs them on Linux/macOS and Windows.

## Durable pass completion and recovery

Before business resume, the coordinator persists a prepared delivery with
`native_started=0`, reserves the backend pass with that exact delivery/thread,
and activates its structural identity in the protected host journal. The hook
uses only that identity. The native launch receives the immutable model/effort
snapshot returned by admission. Lost pass-claim responses may repeat only the
same idempotent claim while the durable native bit proves no launch crossed its
boundary. A started native invocation is reconciled, never repeated.

For an ordinary assignment, discussion or source message, the scheduled host
claims the existing chat, registers its terminal-event listener and sends one
`turn/start`. The same App Server checks the saved delivery marker, turn ID
and terminal status before releasing the writer. The source intake or task
receipt still determines what was processed. Restricted recovery keeps the
authority of the original pass.

The task host requests start protocol 1 on `/runtime/task-pass/begin`.
Only the transaction that inserts the reservation returns
`startState: created`. An idempotent begin returns `observe`. If the first
reply was lost, a still-live reservation can restore its exact identity into
an empty protected slot for observation. An existing terminal turn can then
be reconciled. A missing marker requires the existing pre-native recovery
after lease expiry. A closed grant requires its previously retained identity,
a committed business receipt and a released native writer.
An older backend and source intake retain their existing journal and marker
checks under the exclusive writer. Incomplete history retains the fence.

`complete_assistant_pass` stays a backend-validated model action with a fresh
observed proof and accepted evidence. The host's fixed
`/runtime/task-pass/outcome` read validates a strict committed receipt and
`continuation={goalState,cadence,timeZone,dailyLocalTime?}`. The fixed device
and MCP calls advertise schedule protocol 2; earlier backends keep the original
shape. A valid `HH:mm` applies only to the daily task cadence. Use it for an
explicit owner time in the applicable timezone, not an estimate or provider
text. `null` clears a pin, omission preserves it. Pending or any wrong/extra
field is uncertainty. Receipt lookup does not retry the model/action and exposes no
arbitrary HTTP. A closed pass accepts SessionEnd cleanup only, no new signature.

Owner cancellation has an executable native flow: exact sealed
cancel_assistant_goal decision, accepted material and complete_assistant_pass with
goalState=cancelled/ownerDecisionId. Only that assistant's goal/cadence stops;
archive/status are independent. Archived tasks, like done tasks, permit only
existing own canonical Run settlement and original outcome reconciliation.

Positive evidence of an ended invocation and the exact backend receipt must
both exist. Ordinary completion has native read-back. For an interrupted
original marker with a committed receipt, the production coordinator checks
the same task folder, an empty native queue, successful exclusive
`thread/resume` with all plugins and MCP servers disabled, an empty queue under
that writer, and close of its own tool-free observer. It then confirms the same
receipt again and settles the delivery. Only the marker and turn ID are used
from the native summary. Activity, pending input, an ambiguous RPC, or an
unclosed observer retain the fence. Neither a stored interrupted status nor
the receipt alone establishes exclusive writer release.

Fenced signed maintenance uses the same proof without settling the delivery
or releasing the protected pass. An adapter without a writer check retains
legacy receipt selection. It requires the full latest native turn, the final
successful typed call, the exact original marker and pass, no unfinished item
or executable successor, and independent confirmation by the closed backend
pass. An attempted renewal with an unknown new-start result still blocks both
routes.
Continuation, inbox processing, completion timestamps and next-run are committed
inside the same SQLite transaction. Ordinary changed cadence resets its anchor
to this completion; unchanged cadence preserves its calendar anchor. A fixed
daily clock computes the next future local slot even after a late pass, follows
the existing DST policy, and skips missed slots. The additive SQLite column
preserves existing schedules. The same commit that first saves a pin marks the
schedule schema v2 so a rollback to an incompatible worker cannot drift the
timer. An older backend receipt cannot implicitly change a pinned cadence or
timezone. The SELECT-only dispatch summary understands both known schedule
versions, preserving its unchanged task/source projection and device-wide
uncertainty checks. Committing a fixed clock must not make status unavailable
or suppress the existing post-completion health recovery. Diagnostics never
migrate schedules, calculate a new timer or clear health on their own. A completed goal
stops only this assistant's cycle, and ordinary accepted-task rediscovery cannot
restart it. A new permitted mention may resume the same chat and commit a new
active goal. Native task `done` permits reconciliation of the original pass,
never a new launch, even if its binding revision advanced during completion.

The protected host journal and local signing key are released only after SQLite
commit. If the host crashes between commit and release, the completed local
delivery retains the verified native receipt. The coordinator rechecks the exact
backend receipt against that delivery and releases the journal without reading
the native turn again or applying the schedule twice. If SQLite rolls back, the
same receipt is applied again atomically with no model replay. Missing, revoked
or unverifiable evidence retains the existing fence and requires review.
Timeout does not free a server pass.

Long work renews the same live backend lease by CAS near expiry, independently
from the local delivery heartbeat. A fresh ordinary task follows its verified
writer lease from native preflight through read-back. The native adapter and
supervisor do not impose a separate elapsed cutoff. Recovery and restricted
passes retain their existing budgets. Expiry, changed identity or a lost
renewal stops observation of that writer. Closed receipts do not renew or acquire new
signing authority. These tests use real SQLite plus synthetic trusted adapters;
they do not substitute for a supported Windows end-to-end activation test.

### Interrupted read-only task continuation

An existing ordinary task continuation that interrupted during settled task
reads is not a completed pass. The candidate must be the newest native turn
and match its original completed parent, exact journal markers and protected
task pass. Exact task, instruction-page, device status and static operation
contract reads qualify. Native task sections must repeat the task locator and
revision UUID. An implicit read-only preparation may select the canonical
task Workspace and its accepted head. A subsequent native text-file read must
match that Workspace/head and a validated relative path. File contents supply
no receipt or authority. Other Workspace operations, source or owner-answer
events, browser actions, commands, mutations, pending tools and unknown
history remain outside this recovery.

Wait for the original lease to expire and verify that the same task remains
accepted under the live execution policy and that its outcome is pending.
Persist one new continuation intent in the existing SQLite journal; the same
isolated App Server rechecks both full turns under its exclusive native
writer before the existing renewal CAS. Read back a lost renewal, never
repeat it. The new turn keeps the original task authority, work-state and
existing action reconciliation; it does not replay the interrupted or parent
turn. No new marker is permitted after this bounded recovery. Only the ordinary
native completion and backend business receipt can advance the schedule or
clear dispatch review.

An original event-free scheduled invocation has no completed parent. Its
latest full native turn must contain the exact signed scheduler prompt for
that delivery and only the supported same-task reads above. When authority
was paginated, the history must reach the final authority page. An unclassified
connector command, missing or pending result, changed prompt, unrecognised
Workspace operation, routed original or owner answer keeps the original
uncertainty.

The journal stores this distinct witness in the existing indexed continuation
row. Keep the expired pass, original delivery and native-start bit. The same
App Server must acquire the writer and repeat the full native read before the
ordinary renewal CAS. A lost renewal is read back under its original key. An
interrupted recovery cannot start another turn or borrow archive settlement.
Only ordinary task evidence and completion advance the next scheduled slot.
Older workers reject the new witness and retain the original uncertainty.

### Interrupted technical prelude

The same scheduled original may have prepared an empty canonical Run and then
failed to open it. Classify the whole latest native turn with the same signed
prompt, exact task proof, all selected authority and completed signed guide
pages. Only host account inventory, literal pre-dispatch refusals, the exact
unopened Run and the separately reviewed historical diagnostic command qualify.
The historical release proof is scoped to the same public signed artifact.
No provider invocation, account/credential material or raw history is used to
obtain this proof.

Freeze the Run, Workspace and historical release/project/skill identifiers in
the existing one-use continuation intent. The host requires native v3 for this
witness and repeats the proof under the exclusive writer before renewal. The
server independently verifies the Run is still empty and unchanged and rejects
any outcome or unrelated mutation. An older server's receipt, changed lead
turn, failed proof, uncertain transport and private/revoked/different provider
release supply no continuation authority. Continue from the same Run after fresh
pinned reads. Ordinary task material and native completion still settle the pass.

### Answer delivered after scheduled writer retirement

An owner mention starts a restricted reread after the old writer releases
its slot. The inbox offers the existing wake and native recovery verifies the
canonical comment, current owner and recipient before reserving it. Use a
checkpoint when the native reader admits its calendar continuation. That
profile keeps the guarded report command for an already authorized destination.
If the checkpoint cannot be carried, the same mention can authorize reading
from the accepted bookmark using signed source reads and the managed browser.
Previously attempted external mutations retain their receipts. Completion of an
early mention preserves the normal calendar slot, including when the reread
runs past it.

After ordinary ready events and scheduled work, the coordinator can admit an
existing owner-answer notification for the same task. It verifies the complete
old turn, its observed owner question, accepted material and the exact current
notification before native begin. The ordinary new writer rechecks the original
chat and any previously opened Run under its exclusive lock. It reads the
answer and acts on current authority. Each task keeps its own outcome and
cadence until native business completion. See the [durable event and restart
contract](assistant-inbox.md#owner-answer-after-a-retired-scheduled-pass-schema-v36).

### Interrupted Workspace draft settlement

A stored `interrupted` is still uncertainty. The one narrow exception is a
candidate for settling a known task continuation after its exact pass lease
expires. It requires the latest complete native history and its unique existing
delivery marker, an exact existing canonical Workspace Run, and at least one
successful local draft replacement whose returned digest matches its bytes.
Only settled reads, the existing prepare/open, local file operations and the
literal pre-dispatch input refusals qualify. Unknown or unfinished actions,
external source inputs, browser use, published comments and submitted material
retain the original review fence for draft preservation.

An ordinary task draft checkpoint returns `taskDraftCheckpoint` after its
portable Git upload, native checkpoint and local metadata save. The signed
worker takes the Run, checkpoint UUID and complete draft head from the native
result. Its parent binds that receipt to the original draft action and Run
before forwarding it. Earlier hosts still return their existing acknowledgement.
The receipt is structural evidence of that intermediate save. A later recovery
must independently verify the latest native revision, the effects of the
interrupted turn and ownership of the writer.
The device client uses the same bounded pass-read codec for intermediate
draft and final handoff evidence. Each stage names its own selector. An older
server that rejects the new selector supplies no evidence, and authorization
refusals remain errors.

Intermediate continuation applies when the original interrupted task turn
only performed known task reads, signed skill reads, and local edits already
covered by that exact checkpoint. Signed reads must bind the executed
release, arguments, pass and output. The full native history must show the
same canonical Run and completed open. An unrelated write, an unfinished
tool call, or edits after the last checkpoint keep the original fence.
Owner-answer locators and regular scheduled work retain the same original
task input. A routed source delivery stays on its separate processing path.
The coordinator verifies the native and server observations independently
and freezes the v6 reservation in the original SQLite delivery. The owning
App Server rereads the full latest turn before renewal. A busy writer or
changed turn blocks renewal. Recovery uses the original chat, workspace and
Run and starts once. Normal task authorities and native outcome checks still
govern work after the checkpoint.
For pre-receipt saves the same intermediate stage also matches the protected
local Run metadata and clean Git tree to the independently selected native
checkpoint. It checks that evidence twice, including under the native writer;
success prose or a different local tree cannot stand in for a receipt.
A historical platform skill qualifies only through an audited command policy
bound to the original release and immutable signed artifact digest. The signed
host reclassifies the exact retained arguments, then the device continuation
rechecks platform ownership, verification, revocation and pre-pass publication
at reservation and renewal. Scope and command arguments stay in the native
history. Only the closed release locator is added to the durable reservation.
The normal signed task read descriptor covers future skills through the same
classifier without policy entries by website or task. No historical profile
authorizes a live call or a repeat of external work.
A completed file export is an independently checked local effect. When the
whole turn contains an admitted artifact receipt, require the same opened
Run and a subsequent portable checkpoint. Match its opaque path digest to
a changed regular file in the exact base-to-draft Git diff. Stream and hash
that immutable blob, and recheck the clean Git head and protected metadata.
Both discovery and the native writer perform the check. The renewal request
does not include the retained artifact digests. The server still verifies the exact
checkpoint locator and any audited historical release on its existing path.
The local-delta save uses the same artifact shape for an export after the last
portable checkpoint. Enumerate changes from the verified local Git anchor and
match each actual absolute path digest, size and bytes under its own Run.
An export can account for the entire delta, even before the first text
replacement. The export receipt must be verified through the same journal and
Git checks. An empty delta still cannot be saved through this path.
The native reservation carries only the delta digest and any audited legacy
release locator. Evidence for a file export settles that file only. Any
unknown external action remains independent of this save.
The same local-delta save can follow a started read continuation. It uses
that turn's current canonical Run and exact draft anchor. For an interrupted
finish, the full history must end in one positive validating response or
poll for that same operation, followed by no further executable work.
Validation progress does not prove where the child stopped. Verify the
expired native Run and its missing final-draft marker, then compare the
original draft anchor and matching file receipts under the existing finish
lock. A later finish stage requires its independently committed portable
witness. Save only the verified local files, with the restricted continuation
and its unchanged business and source fences.
The guide producer and recovery share the same page frame and continuation
projection. A completed legacy page may include bounded display instructions
and the original next selector or terminal null. Recovery verifies the page
digest and exact selector with the same code used for delivery. Presentation
text and the prior selector grant no execution authority.
The real protected host factory forwards both stage-specific device reads.
A completed native context-compaction item is inert and does not skip any
surrounding tool evidence in that full turn.

If the latest interrupted turn finished the Run, verify its exact finish
operation and the same Run's clean accepted status with a new candidate head.
One accepted-material continuation may use the ordinary outcome tool on that
exact head and Run. The native catalogue and signed argument check disallow
opening, editing or submitting a Workspace in this mode. The outcome gate
still verifies live acceptance and the assistant's own material. A confirmed
pass may preserve an active or blocked task goal.

An accepted save of a local delta can also settle the existing `active`
cadence through the separate outcome-only v8 continuation. The original
scheduled turn or its one read continuation must account for every operation
with settled native controls, signed reads and exact accepted local exports.
Re-read the accepted Git bytes, the complete original and save turns and
their original start markers under the same native writer. The service
independently verifies the exact save, any preceding read renewal, current
accepted revision, all native operation receipts and the stored schedule.
No provider content or local export witness leaves the host. An uncertain
effect leaves the pass unresolved.

Task-material completion has one fixed 60-second outer MCP budget so a cold
read of accepted ciphertext, Git materialization and recipient checks can finish
before the native write. Dispatch stays within the ordinary MCP deadline and
the original caller, proof and lease fences. The adapter reports a closed
pre-dispatch deadline or cancellation only from its actual abort signal. It
never infers cancellation from an upstream error code, retries dispatch, or
extends a proof. Discussion-reply completion retains its ordinary budget.

The outcome confirmation may be interrupted before dispatch. After the exact
lease expires, an owned native reader can certify the closed preparation
refusal from the full latest turn, its exact attempted arguments, and the
original two prerequisite turns. Recheck this under the same writer before
renewal. Native CAS independently requires an unchanged accepted save, original
settled receipts and schedule, and no outcome. One successor may confirm this
same limited result with fresh proof. The previous marker, save and external
effects remain untouched. A missing response after dispatch is still uncertain.

That accepted-only certificate also permits an already closed, value-free
managed browser visit (status, HTTPS navigation, screenshot, close), successful
company Secret metadata and the exact historical pre-I/O argument refusals.
Every browser call must have a completed native response; preparation must
reach ready and positive close before finish. Input, authentication/fill,
provider commands, unknown effects and late browser calls remain fenced.
Related context must match the exact native pinned Workspace IDs and heads;
it never becomes another writable target. Asynchronous open polls retain their
original Run/handle, and a closed hook refusal of that read needs the later
positive local/native open status. Known read JSON text is accepted, never
JSON-text substitutes for a save receipt. Final acceptance requires BOTH clean
local changed candidate and matching native accepted base/head. The same
restricted outcome-only catalogue and signed argument checks are unchanged;
this cannot reopen a Run, repeat the visit or perform the refused login.
The complete accepted history may also contain a bounded native negative
operation-receipt read (`not_recorded`, exact request UUID, optional task/context
view), an earlier clean accepted status in the SAME Workspace, and one settled
control update before finish. The old Run is context only: its head never
substitutes for the newly edited and accepted candidate. The control must retain
its typed native receipt, exact task/pass/control and original request UUID;
JSON text cannot substitute for that mutation receipt. Neither action is exposed
to the outcome-only continuation. Composed regressions cover this sequence,
writer acquisition, restricted tools, signed maintenance, durable settlement,
SQLite close/reopen, health recovery and exactly one next fixed daily cycle.

If the final tool returned an in-progress finish and its exact native poll
handle, treat that handle as evidence of the attempted save only. The same
bounded history can include a settled owner question and a control
update with a positive native receipt for this task and pass. These calls are
not exposed to the recovery turn. A native read can have one bounded JSON
text block in retained history; write receipts must be structured. Browser and provider operations, an
unconfirmed effect, a different Run, or a tool call after the pending finish
still refuse this path.

A historical interrupted task handoff may contain a portable draft plus newer
local bytes from before the portable-finish fix. The scheduled technical
prelude can enter one separate v4 continuation. Match its own original native
turn, reviewed signed read-only provider release, closed value-free visit,
exact browser grant, question and control receipts. The backend must confirm
the expired grant was never consumed or reported and the handoff still binds
the same expired Run and draft. The proof uses the grant's original exact
document binding independently of the website. A generic provider failure
cannot supply this proof. Recheck native history under the exclusive App Server writer before
renewal and keep only bounded original locators and digests in the same inbox.

The signed encrypted Workspace opener checks the decrypted native handoff,
the pinned draft and every changed byte before claiming that Run. Match the
original file replacement receipts and the same worklog renderer. Finish uses
the already recorded handoff, stages only verified files, then compares the
immutable Git delta and blobs before encrypted upload. An unrelated file,
changed head, stale receipt or existing lease leaves the fence intact. The
retained pass exposes no browser, provider, edit, new Run or completed-goal
action. Its ordinary native material receipt can close the original pass and
retain the unfinished goal for the regular next cycle.

An event-free scheduled pass interrupted while reading signed skill guides
can continue its already opened, unchanged canonical Run. The whole native
turn must prove an ordinary task read, the completed exact open (including a
settled poll when used), and only allowed metadata/file reads. A failed guide
page must be the exact next call from the preceding verified signed read.
The guide selector changes only the output page, so it cannot substitute new
provider arguments, account or release. Account inventory requires its own
signed read receipt. No provider action, file edit, draft or unresolved native
operation can be certified by this witness.

The existing v3 continuation carries the Run/base and immutable release
references. The backend checks the expired opened Run, unchanged accepted
base, current assignment and absent checkpoints/actions at review and renewal.
The signed host independently checks clean local Git before review and again
under the owned native writer. No intermediate draft or effect is fabricated.
The original daily pass gets one new marker and can use its ordinary current
authority from the first unfinished step.

The recovery first reads the exact server Run lifecycle alongside local Git
status. An accepted candidate is read back without reopening it. For an
expired Run, the existing cross-process finish lock, private finish marker,
local candidate/base and a clean tree must all match before the original
Run's native lease can be claimed. The shared opener keeps that candidate
instead of syncing backwards to an unchanged base. It neither adopts a
foreign path nor publishes the candidate. Ordinary handoff/finish and its
server CAS still validate and accept the original material; the recovery may
read but cannot change the files. A waiting goal remains waiting.

For new assistant saves, finish first uploads the final portable draft under
the same process lock, including file changes since the previous checkpoint
and the generated worklog. The native handoff must acknowledge that exact
Run and draft head before submission. If the reply is lost, exact read-back
can reuse the same handoff and draft. A changed local tree or another native
head refuses submission. Encrypted acceptance can promote the existing
draft ciphertext. Human finish, historical handoffs and external-effect
recovery keep their existing rules.

An event-free scheduled task can recover a new portable finish without
classifying the earlier providers or browser origins. The final-draft marker
and its handoff commit together on the backend with an exact draft-head CAS.
The device reads the same task/pass and opaque Workspace, Run, checkpoint and
draft locators. The latest interrupted native marker must have invoked finish
on that exact Run. The exclusive native writer rechecks before the one v5
renewal and start. An older backend's unsupported read grants no authority.

The signed save-only tools reuse the already committed handoff and the clean,
unchanged Git tree, using the common encrypted/plain submit path and the
original base CAS. No file staging, replacement handoff, merge Run, provider
operation or business completion is admitted. Acceptance requires the exact
current Run and matching clean local/native status. Saving material does not
resolve any unknown external operation or consume its receipt, queue item or
scheduled cycle. The historical v4 recovery remains for older drafts without
the final-draft marker. A retained marker's recovery mode is fixed. Without a
reservation, observing no legacy handoff proof leaves the same original turn
eligible for its independently verified local draft. An unavailable legacy
reader permits the same check under the original deadline and coordinator
lease. If there is no positive local-delta proof, retain the read failure.
A conflicting state, observed different turn, cancellation or existing
reservation stops alternate selection. The alternate mode still checks the same native
turn, current Run and original receipts before any reservation.

A still-local delta uses the same save-only flow. The backend certifies the
original base or the latest portable draft of the same expired Run. The
native full turn provides only the acknowledged file replacement digests,
independently of earlier tools or sites. The host verifies the entire local
Git delta against those receipts, then repeats it under the native writer
and finish lock. The final upload contains exactly the proved files and the
normal deterministic worklog. Its native handoff becomes a portable draft
for the ordinary acceptance CAS. Prior effects and the business outcome
remain independent and unresolved. If the worker stops after upload and
handoff, the new native final-draft receipt permits only that Run's one
immutable finalization. It cannot reserve or stage the local delta again.

The save-only prompt and acceptance reader share the same mode and Run
identifier binding. The reader validates the selected evidence for the mode,
then checks a separate two-field Run locator, current native head and matching
clean local candidate. A checkpoint or base field cannot change the tool
locator. Keep this compatible with the original saved prompts.
The invocation and the following coordinator cycle use the same read-back.
An interrupted receipt read never restarts a save or creates a business outcome.

An accepted task save without a pass outcome is a separate reconciliation.
For an original event-free scheduled pass followed by its one direct local or
portable save, read both full native turns and verify their exact shared Run.
Prove the original effects from native receipts: a committed owner question,
an optional committed control, the same bounded read evidence and the saved
file receipts. The same passive browser lifecycle validator applies to any
admitted HTTPS origin. A pending visit, browser input or an unproved provider
effect cannot qualify. Older unsigned effect projections qualify only through
the specifically audited immutable package and command, while modern signed
skill receipts use the common request/output digest.

The backend verifies the original save journal, projected acceptance, current
pending question and unchanged previously committed waiting schedule. The one
v8 continuation reserves already observed facts, rechecks both turns under
the owned native writer and only admits the fixed `complete_assistant_pass`
arguments. The model transports that call to obtain the ordinary observed
runtime proof. The signed host reuses the existing encrypted accepted-material
adapter and native outcome endpoint. The result stays `waiting_owner` at
the original cadence. Only the ordinary immutable outcome receipt closes the
pass and releases the queue. A lost response is read back under that same
marker and neither the save nor the business action is executed again.

An interrupted intermediate-draft turn may have already delivered an
outbound action. A signed, release-specific reader must prove one original
attempt, the exact reviewed operation, and a unique positive provider
read-back. The currently audited email receipt matches the sent copy to the
original reply and its immutable exported RFC822 bytes. A timeout, an empty
search, a filename or an accepted revision alone cannot prove delivery.
After the local save, verify the same accepted export and reply headers
before reservation and under the owned writer. The journal and server bind
the intermediate predecessor, save, original attempt and accepted Run to
the same pass. That v8 continuation confirms the recurring task as
`active` with its existing schedule. It grants only completion, with no
provider call, new Run, task status change or replay.

For the first event-free scheduled turn, this same outcome-only continuation
can carry a directly accepted outbound receipt from the original delivery.
The host verifies the canonical scheduled marker, exact terminal turn,
same-Run local save, the audited provider acceptance and its independent
read-back. An exported file alone can be the verified local delta. Every
native control write needs its exact committed receipt. The backend matches
the complete operation ledger up to the save reservation and checks that no
owner question was created. It binds the structural list and original native
locators to the already accepted Run, release and previously committed
schedule. The provider proof and export hashes remain inside the host and are
recomputed against the accepted bytes under the exclusive native writer.
Unknown effects, a different marker, changed bytes or an incomplete ledger
keep the delivery fenced.

Manifest-backed guide pages carry the existing completed task-read witness
for a verified public package. The protected worker binds the page bytes to
the exact release, pass and requested part without starting the provider.
Recovery also verifies the page and continuation using the normal producer's
contract. A historical page, connection diagnosis or folder listing without
a typed witness can count only through the audited immutable release and
exact read-only command. Root settlement requires the same historical release
in the checked saved-draft provenance. A read witness cannot replace the
independent outbound receipt or verify an account session.

Reserve one new marker in the existing indexed continuation journal. Persist
only the exact Run and Workspace UUIDs and either the pending-finish bit or the
accepted head alongside the existing intent. The
isolated App Server acquires the native exclusive writer and reads the same
latest full turn again before the existing pass renewal and start CAS. A busy
writer, changed history or lost renewal result cannot spend that start. The
configured native plugin allowlist is verified on the owning thread, and the
signed request worker checks the exact Run and operations even for a stale
catalogue. This invocation can read context, preserve the existing draft and
verify its acceptance. It cannot start a fresh Run, publish a comment, run a
skill, use a browser or process a source. No subsequent model retry is granted
by an interrupted or incomplete settlement.

Only the actual accepted Run, committed business outcome and exact native
terminal read-back permit the existing atomic completion/release boundary.
Tests cover the journal and owning App Server ordering, a real native plugin
allowlist, and the signed request argument fence.

### Interrupted named archive finish

An interrupted read-only continuation may already have reached a separately
authorized named Workspace save. The latest complete native history must show
the exact existing Run, completed open or exact status of that open, verified
local replacement and portable checkpoint, and one started finish with matching
polls. Only a positively confirmed shared control creation can accompany the
save. Foreign Runs, provider actions, unknown writes and routed events refuse.
One subsequent restricted turn settles the save without editing the files,
recreating the committed handoff or completing the enclosing task.

The same protected finish lock verifies the native expired Run, local clean
candidate and base before claim. A portable draft may differ by the exact
new automatic worklog entry of that Run. Both commits must descend from the
same accepted base and the diff must contain only that added regular blob.
The fresh native handoff still has to bind the same portable draft, lease and
Run. After that check, the common candidate validator and acceptance CAS publish
the saved material without a second handoff.

The coordinator allows one new ordinary continuation only after the restricted
turn finishes and exact native accepted status matches the clean local candidate.
An earlier closed hook refusal of a status read may remain in that completed
history only for the same native-returned open handle, Run and task pass, before
any finish attempt. This is read-only history, not a retry or an acceptance
receipt. Failed open/finish, foreign handles, pending tools and unknown failures
still refuse; the later exact clean accepted-head proof remains mandatory.
The same exclusive native writer rechecks that evidence and pending task outcome
before renewal. Reuse the accepted archive and reconcile previous effects. Only
a genuine task outcome and canonical WORK.md advance the schedule or release the
pass. Each recovered invocation has one finite preflight ceiling and samples its
verified renewed lease once. A watchdog cannot extend that observation deadline.

That subsequent turn is ordinary task work, not another restricted archive save.
If native history confirms it completed but the task outcome is still pending,
generic completion recovery becomes eligible only after the actual trusted
hook/signed-runtime fingerprint changes. The same live accepted task, protected
pass and pending native outcome are rechecked. Append one new ordinary intent
under the existing twenty-per-fingerprint bound; keep the full previous archive,
renewal and start history. Unstarted/interrupted/unknown turns, unchanged code,
foreign passes and attempts to re-enter a restricted mode remain fenced. The
ordinary native writer rechecks the completed parent before its one-use start;
prior provider actions and archive saves are reconciled, never replayed.


## Company model selection

There is one owner-selected model/effort pair per assistant/company and no
per-task override. Fresh `/runtime/task` state is checked before each native
invocation; missing configuration and `policy_blocked` refuse launch. The host
projects only canonical model ID, closed effort and positive config revision,
then freezes that structural request before async I/O. It does not persist
model preferences in SQLite or mistake the selection for actual attestation.
Backend task-pass admission pins an immutable launch snapshot and the shared
hook still proves the observed model/effort against the company's live policy.

New empty bootstrap receives explicit native `model`, `effort` and the same
collaboration settings. The existing visible task chat must retain that exact
pair in fresh native metadata before each queue write. No sandbox, approval, trust,
account or rule override is added. Before crossing the durable native-start
fence, a bounded read-only App Server `model/list` checks the signed-in account's
actual model/effort availability. Pagination shares one deadline; missing,
malformed or looping results never select a fallback or launch model work.
The returned account catalogue/labels are not logged, cached or stored in SQLite.
See [official model/list](https://learn.chatgpt.com/docs/app-server#list-models-modellist).

The same bounded native preflight first calls documented `account/read` with
`refreshToken:false`. Only `account:null` together with
`requiresOpenaiAuth:true` establishes `ASSISTANT_CODEX_AUTH_REQUIRED`, before the
one-use native-start fence or a model request. Configured account metadata does
not validate a token or prove recovery. An explicitly authentication-free
provider remains supported; malformed/unsupported account data, RPC refusal and
transport loss stay unknown. No email, plan, credential or raw error leaves this
in-memory boundary. See [official auth state](https://learn.chatgpt.com/docs/app-server#1-check-auth-state).

A blocked company is skipped in provisioning, event and due-cycle selection;
other companies retain fresh independent authorization. Skipping does not pause
or rewrite source/task state, consume queued mentions, advance dates, erase goals
or replace permanent chats. Positive already-completed receipts may be reconciled
without launching new work even while model selection is blocked. An uncertain
native outcome still retains the existing global desktop fence until read-back;
a policy change is not permission to replay that operation elsewhere.

The backend publishes the authoritative owner notice through ordinary account
notifications and messenger copies. Model save clears only this company-policy
block; lifecycle/revocation/owner task approval and uncertain delivery remain
independent. These source tests and a read-only macOS native model/list probe do
not establish an activated service or Windows end-to-end business readiness.

### Background dispatch diagnostics

The existing `get_assistant_background_status` keeps its exact OS registration
`state` and adds a separate content-free `dispatch` observation. The schema is
version1 with `state:idle|queued|blocked|active|unknown`, closed `reasons`,
`checkedAt` and aggregate `pendingEvents`, `acceptedTasks`, `waitingOwnerTasks`,
`unprovisionedTasks`, `uncertainDeliveries` counts. No company/task/event IDs,
labels, text, cursors, credentials, pass handles or arbitrary selectors are
returned. This observation is diagnostic, never model/pass/owner authority.

For schema 32 and later, dispatch and diagnostics use the same committed
retired-writer release to identify the work that still holds the device.
A recorded retirement without release still counts. After release, the
original attempt, failure and unknown provider effects remain in history
and retain their own protections. Read-only diagnostics cannot clear the
server incident. The existing health path can clear it after a separate,
durably confirmed business completion with no other device uncertainty.

The SAME private journal schema11 adds nullable `failure_code` and
`failure_stage` on the existing delivery row. Marking it uncertain commits the
first observed closed failure and phase atomically; later claim/review failures
cannot replace that cause. The generic outward uncertain
error and native-start/replay fence are unchanged. Phases are
`native_claim|native_preflight|native_started|readback`; only the actual
one-use `startInvocation` boundary selects `native_started`. The last unfinished
delivery's `failure:{code,stage}` is projected without any identifier or raw
message. Codes use an explicit implementation allowlist, never prefix/message
parsing. Old v10 rows remain readable with `failure:null`; only ordinary writable
coordinator startup performs the forward migration, with every event, lease,
receipt, cursor and native-start bit retained. Unknown historical causes are
never reconstructed from a later observation.

After protected pairing, the SAME native company inventory supplies fresh
execution state. Missing model/effort yields `model_selection_required` even
before the first queue event; incompatible policy yields `model_policy_blocked`.
A successfully empty company inventory yields `configuration_required`.
Denied, malformed or incomplete inventory returns `unknown/not_checked` with
null counts, never an empty/idle inference. A positively absent local inbox
also keeps counts null; a known native configuration block remains visible.

Queue counts use a fixed SELECT-only reader in the SAME inbox module and the
SAME private opener in SQLite read-only mode. No directory/database creation,
migration, lease recovery, poll, task sync/claim, cursor/schedule write or ACK is
performed. Only exact current native Trelio source scopes contribute task counts.
`queued` means accepted task-bound pending events or an unprovisioned accepted
task, never an unrouted external reference or future cycle. A retained native
started/uncertain marker, including an old company/intake, is a device-global
`delivery_uncertain` block and is never called an active process. `waiting_owner`
stays independent. Only an actually active coordinator invocation may report
`active`. Network diagnostics share the original OS-status deadline and cannot
erase the independently observed OS state or an authentication/hook incident.

For fresh native `ready` company choices, status also returns
`nativeExecution:{state,checkedConfigurations,unsupportedConfigurations,failureCode}`.
All selected pairs share ONE existing App Server `account/read` + bounded
`model/list` RPC process and the original status deadline. No default model,
model turn, login, provider input, credential/account label, trust, health write
or catalogue cache is added. `model_supported` means only catalogue support of
the exact model/effort; it does not prove usable login. Explicit native missing
authentication gives `auth_required`; a definite unsupported pair gives
`model_unavailable`; malformed/unavailable RPC stays `unknown` with an exact
closed implementation code. These current observations do not supply the
missing historical cause of a legacy delivery and cannot clear any health latch.

The shared Codex executable resolver keeps explicit PATH priority. On Windows,
the SAME signed native worker has a separate fixed public `--codex-package-path`
mode. AppModel selects one current-user main package from the exact
`OpenAI.Codex_2p2nqsd0c76g0` family; absence/ambiguity/development package/error
returns unavailable. No input, package/path/PID selector, private readiness/ACL/
DPAPI call, shell, process scan or OS mutation belongs to that mode.

The vendor desktop relocation contract selects one existing copy from the four
ordered packaged resources: `codex.exe`, `codex-code-mode-host.exe`,
`codex-windows-sandbox-setup.exe`, `codex-command-runner.exe`. Its destination is
`%LOCALAPPDATA%\OpenAI\Codex\bin\<hash16>`, where hash16 is the first sixteen
hex digits of SHA256 over each filename, NUL, lowercase file SHA256 hex, NUL in
that exact order. The resolver hashes the current packaged sources and exact
selected copies, checking regular/non-reparse paths, sizes, stable file stats
and fresh native package read-back under the original caller deadline. It never
lists cache versions, chooses newest, copies a file or launches the protected
Store executable. This selector was inspected in the installed vendor public
app resource and independently matched the real Windows copy; that does not
establish a successful assistant task or resolve an older uncertain delivery.

The other fixed fallback is the documented per-user standalone command directory
`%LOCALAPPDATA%\Programs\OpenAI\Codex\bin`. It resolves the official
`CODEX_HOME`/`.codex` standalone `current` and visible `bin` junctions to one
direct release child, verifies regular runtime companion files, and rechecks the
selection before returning. Missing, incomplete, escaped or concurrently
retargeted layouts fail closed without scans, installation, PATH edits, shell
execution or ACL changes. Store application internals are not a fallback: an
installed Store package and readable binary do not prove permission to execute
that internal CLI. Discovery shares the original caller deadline. A resolved
path still requires the ordinary native RPC/turn checks; synthetic filesystem
fixtures establish no real account or Windows business readiness.

The ordinary `background_tick` returns the same diagnostic and reports
`blocked`/`unknown` instead of collapsing all absent launches to `idle`.
Polling and durable page/cursor commit remain model-free. If native model
admission refuses a launch, that original committed event remains unprocessed
through SQLite close/reopen. Saving a valid pair lets ordinary scheduling
process that same event in the permanent chat without a replacement mention.
Trelio notification read acknowledgement may already have occurred after its
durable task-inbox commit; it does not remove the queued event or prove business
processing. External provider body/material/selected-slot ACK guards are unchanged.
These file-backed SQLite/native-composition tests do not prove the presence or
processing of a specific production comment; live acceptance needs its actual
native read-back.

## Host coordinator and enrollment

`trelio-assistant-coordinator.mjs` connects the private database, scheduler,
fixed device HTTP client and native adapter. One short transactional host lease
serializes service instances; the separate durable desktop delivery lease also
blocks another worker after a crash or ambiguous native result. Discovery,
notification polling and read acknowledgement are model-free, every five
minutes. A notification's read flag is not its delivery position. Ordinary
comments enter accepted context/read acknowledgement without waking the chat.

Before business work, `native.ready` must confirm the dedicated assistant MCP
admission for this identity. Having Codex installed or an ordinary human OAuth
session is insufficient. This required host adapter is intentionally not given
a permissive default. The coordinator is not automatically registered as an OS
service by importing it. A trusted plugin installer supplies lifecycle, this
admission check, workspace resolver and notification transport.

The native provision uses the same global delivery fence but no task events.
Its only initial instruction is READY without tools. The exact thread ID is
journaled before the empty bootstrap turn, then verified by the GUI-queued READY read-back.
Only subsequent task passes may consume the event queue. A lost native ID blocks
another chat; an ambiguous *server host claim* is different: the durable
`native_started=0` bit permits retrying that same provision ID before the one-use
native boundary. The backend keeps one device/provision claim per task; another
valid device or new local DB cannot silently provision a replacement.

Long passes recheck live exact task/device authority and renew the same delivery
every 30s. Denial, transport loss or an expired/replaced lease aborts the child and
keeps uncertainty for native reconciliation; it does not promise cancellation of
an external action already accepted elsewhere. Every future business MCP call
must still apply its own fresh domain ACL, policy and owner-decision checks.

Actual timing projections use a monotonically increasing sequence in the same
SQLite state. They report cadence, timezone, next-run, last completion/cycle and
the permanent thread UUID through `/runtime/schedule`. Identical reports are
idempotent; restored stale state or another thread/device conflicts. Transport
failure does not undo a positive native completion or rerun its task. Reporting
does not claim that a native desktop automation exists or is running.

`trelio-assistant-private.mjs` reuses the common Windows native ACL/CurrentUser
DPAPI and macOS stdin-only Keychain helpers under a separate service namespace
and inner identity envelope. It does not pretend to be a company/skill, read
human OAuth or use a plaintext Linux fallback. The SQLite opener validates its
private parent, DB and existing sidecars, enables full synchronous writes and
keeps unknown schemas intact. It stores references only, not message bodies or
personal/enterprise secrets.

`trelio-assistant-transport.mjs` is a host-only fixed HTTPS client. It disables
cookies/redirects, bounds JSON/time, projects content away and hides raw errors.
The S256 verifier is protected before enrollment I/O; exchange crosses a durable
one-use fence before HTTP. Pending rejection may be polled, but a lost exchange
response requires owner recovery/new enrollment. Credential save is verified
before READY, and verifier removal follows the protected device save. Neither
the credential nor verifier is returned by model-facing setup operations.

Additional tests: `trelio-assistant-coordinator.test.mjs` exercises real SQLite
poll -> owner decision -> provision -> mention/timer -> native receipt,
concurrent hosts, crash recovery and unknown ID/host claims. Private/transport
tests cover binding isolation, no plaintext fallback, symlink/ACL refusal,
no cookie/redirect, response redaction and lost pairing exchange.

### Owner identity metadata for source routing

The private device client reads `/runtime/owner-identities` afresh through the
same fixed, bounded HTTPS transport. It projects only the current assistant,
human owner, binding revision and at most one native Telegram/MAX binding each.
Opaque provider IDs remain strings without trimming, numeric conversion or case
folding. A malformed/ambiguous response or access/network failure is an error;
only a successful empty list means that the owner has no verified binding.
Returned snapshots are immutable and do not enter the model MCP catalogue,
SQLite, the skill admission cache or a credential namespace.

This is preparatory routing metadata, not authority to create a task, reply or
disclose a company message. A future signed source adapter must prove the actual
sender and matching provider ID namespace; username/forwarded-author inference
is forbidden. Intake must re-read the native owner binding and independent
company/task ACL at its own boundary. The client does not enable provider
monitoring, synthesize a task pass or reuse a human OAuth session.

### Model-free source reader

`createAssistantDeviceClient.sourceAccounts(companyId)` reads desired source
references through fixed GET
`/api/digital-assistants/runtime/source-skills/accounts?companyId=UUID`. It uses
the existing protected device slot, not a task pass or human OAuth. A fresh
schema-v1 envelope must match assistant/device/company even when empty; at most
128 structural rows are projected into immutable refs. Unknown fields are
dropped, duplicate IDs/malformed scope/false readiness claims are refused, and
errors remain errors rather than an empty authoritative inventory. `active` is
owner intent; `executionVerified` must be false. This discovery does not create
local accounts, import sessions, register queue sources, poll providers, dispatch
chats or ACK messages. Owner device onboarding and production orchestration
remain separate gates; no model tool or timer is added by this client.

### Ordinary owner chat skills

The visible paired-computer chat discovers all enabled company/project skills
with `list_assistant_skills`, including exact instructions, personal rules and
effective scope authority. Three background-source setup tools are not a skill
catalogue. Discovery and execution create no Task/Workspace/Run/source/polling.
The sole-company selection uses the SAME fresh native inventory.
The ordinary-chat adapter stays in the existing signed assistant entry module;
it does not add a payload file or raise the package's fixed 100-file ceiling.

`use_assistant_skill` executes ordinary published argv through the SAME signed
resolver/cache/account/interpreter/process/visual engine, or delegates
connect/doctor/call to the SAME Remote MCP implementation and exact write UI.
Existing packages such as Avito require no assistant-specific setup descriptor.
The host account parser remains canonical; a managed identity never imports a
human session. Create/update/default/unbind and signed account removal use the
SAME catalogue/CAS; ordinary managed mutations require the current company
binding inside that transaction. Rebinding from another company retains its
independent native review, and deleting other companies' sessions is not granted
by a model-authored `--all-companies`. All account outputs retain only bound
entries. Published browser-controller commands use the SAME signed opt-in,
original runtime/account/session binding, local input files and receipt/lease;
they are never passed to the provider as ordinary argv.
Protected forms/factors and company-private code consent retain
their existing engines. A saved window is not verified login. Signed Secret
setup retains shared recipe/holder/audit and plain-only support; all value-bearing
provider output is discarded before model delivery.

Ordinary account errors retain the SAME host parser's static usage/help through
the fresh request worker and long-lived MCP facade. A missing revision/name is
a syntax refusal, never an unavailable setup service. Missing/ambiguous account,
invalid selector, missing binding and catalogue CAS conflict retain their closed
host code with that same static help. Only genuine common account error classes
qualify; provider/HTTP lookalikes and arbitrary details remain private. No error
retries a write/provider call or changes the native one-attempt receipt.

An unrelated task or source-intake pass does not block catalogue reads or
owner-chat setup. The owner chat uses the existing account CAS and provider
session locks without holding the scheduler's setup mutex. The native intent
checks the observed conversation against task/intake bindings before prepare
and dispatch, including retained and provisioned chats. Changing background
polling still requires an idle device. Unattended task prefixes, source
ACK/intake and owner-action admission stay separate.
Device native endpoints read/prepare/begin/compatibility
repeat BOTH memberships/project ACL, company MCP policy, enabled exact release,
stored config/declaration and current managed recipient. No human OAuth fallback.
Provider/Remote arguments stay in local memory, never native request/ledger/logs.
The ordinary PreToolUse observes the actual model/effort and registers the SAME
native runtime session without a task. Its key/pending/refresh/expiry lifecycle
shares `ensureObservedAssistantSession` with task/intake hooks and the existing
OS store, in a separate origin/chat/device-bound `local_runtime` slot. The hook
adds a one-use `use_assistant_skill` proof after model authorship; prepare verifies
it and pins that real session. Every native fence rereads it and evaluates live
company model policy. No fabricated observation or human admission cache. A
policy refusal never hides the catalogue. SessionEnd tombstones the local key
before remote end. Stable hook definitions and approval remain unchanged.
Native prepare uses the existing structural operation ledger with taskId:null;
before one account/provider dispatch, begin durably spends its request UUID.
An attempted request cannot be replayed, and its private attempt token is never
returned to the model. Materialization/pre-spawn/delivery repeat the SAME fence.
`use_assistant_skill(operation=set_background)` is the narrow explicit-user
command for an EXISTING bound `telegram-mtproto`, `email-imap-smtp` or `max-web`
account. Parameters are its exact `localAccountId`, `enabled`, `maxChatUrl:null`
for the whole account (or one canonical numeric MAX chat URL), and literal
`userExplicitlyRequestedChange:true`. That declaration is not owner identity:
the SAME genuine device, observed ordinary session/proof, BOTH memberships,
project/release/config/recipient and native no-task/intake fences remain required.
No active local pass and no current/historical native task/intake session may
acquire this delegation. The human-only owner-management API is unchanged. Each call targets this exact
company/project and MAX selector; other references to the account stay unchanged.

Native prepare pins the existing source UUID/revision or its absence in the
SAME structural ledger. The host materializes the current signed package and
selects ONLY the exact already-bound account through the common catalogue;
it launches no provider command, login, Secret setup or account mutation.
POST `/skills/background` atomically commits desired active/paused state plus
the original request receipt. It reuses an available registration or creates one
reference to that existing account, with no new setup/intake flags. A stale
snapshot conflicts without automatic refresh/apply. Its intent cannot call begin.
After a lost response, prepare with the SAME key reads the committed result and
current source state (`configurationChangedSinceApply`), never another write.
Sessions, account binding/catalogue revision, private inbox/cursors/ACK fences and
other companies remain unchanged. `executionVerified:false` is mandatory: actual
incoming/login readiness and polling still belong to the existing supervisor,
its SAME journal and normal forward-only baseline. No second timer or history
backfill. Backend must support the optional plan/route before runtime publication;
old invocations and all compatibility minima remain unchanged.

One original 10-minute interactive or 45-second metadata deadline bounds all
work. Common visual/text projection and complete bounded pipes remain required.

Local-first source setup starts in the visible Desktop chat on the paired computer.
`get_assistant_status` includes fresh company UUID/slug references from the SAME
authenticated runtime inventory; it exports no names, content or execution policy.
The local connection tool accepts `companyId:null`: one native company is chosen
algorithmically; multiple/empty inventories return choices/unavailability without
reserving an account. A failed inventory is an error, never an empty list. The
model matches a supplied slug or asks only a real multi-company choice; it never
asks the human for an internal UUID or opens an owner browser to discover one.
The original request UUID remains bound by the native writer to its first scope,
including after an uncertain preparation and a changed company inventory.
`prepare_assistant_local_connection(companyId, skillId, clientRequestId)` reserves
one NEW account UUID through the SAME fixed device writer and prepares its empty
entry through the SAME signed loader/catalogue. It returns the exact existing
configure/login tool, never opens or replays a form itself. Reuse the request UUID
after lost preparation; an uncertain provider login still permits no replay.
An active task pass refuses this taskless settings action. No human OAuth,
account UUID override, import, credentials, second vault or executor is involved.

The native row starts `available`, with polling/intake disabled. It appears in
owner settings, not the private SQLite inbox. The direct owner's first CAS
activation selects polling and optionally verified-owner task intake; the narrow
ordinary-chat command above selects polling only, preserving intake permission. Existing
active/paused/revoked rows and their immutable flags are unchanged. Supported
connections may be explicitly reused in another independently readable company;
that decision binds the SAME account/session and never enables the origin.
The first baseline read performs the exact native bind through the existing
atomic catalogue intent under its original deadline. No second copied prompt,
login, provider retry, credential transfer or new binding store is needed.
Runtime >=3.20.0 projects this enum; old workers receive only their understood
rows. Native local preparation requires the compatible version. Availability is
structural setup metadata, not proof of provider login, incoming access or ACK.

The current signed request worker exposes `prepare_assistant_source_account`
through the existing dynamic catalogue, not a new stable-plugin setup method.
`companyId` plus `sourceId:null` discovers only scoped owner-configured structural
refs. An exact `sourceId` can prepare a new EMPTY local account only when the
server's persisted owner intent or inert local reservation has `provisionLocalAccount=true`. Existing-account
references do not authorize binding, adoption, import or login. Device identity,
current owner membership, project access, device write grant and exact source
revision are checked by native resolution/package endpoints. The model supplies
locators, never account UUID selection or a consent boolean.

Preparation uses the SAME signed package materializer and common account
catalogue as task skills. After materialization it exits the first HTTP profile
and obtains fresh native setup admission under the ORIGINAL deadline; nested
profile replacement stays prohibited. The reviewed artifact/release/hash must
remain unchanged. A private one-use closure admits precisely one fixed empty
create with the server-generated UUID; no provider process is launched. Metadata,
company/member binding and the native-intent receipt commit in the catalogue's
existing atomic transaction. A lost response can read back only that same intent,
without another account, rename, rebind or session reset. Receipt is provenance,
not authority: every preparation still obtains fresh native admission.

The tool is discovered and fingerprinted by the current signed worker, so the
existing facade can announce it without a plugin/Codex restart. Successful setup
or discovery cannot clear hook-review/login latches. `state:prepared` and
`loginVerified:false` prove only local empty-account creation; owner sign-in,
provider setup, actual polling/body processing/ACK and Windows business E2E
remain required. No second vault, journal, provider or executor is introduced.

The separate `configure_assistant_email_source` tool accepts only company/source
UUIDs. It requires a newly registered source with native
`interactiveSetupAllowed=true`, not an empty-create request, an existing local
UUID or a model consent flag. Both native resolution and download repeat the
same live owner/device/company/project/revision/write-scope checks, then return
`accountSetup.operation=configure`, `email-configure/v1` and a fixed ten-minute
budget. A fresh native resolve after materialization must keep the same artifact,
release and hash. Plain verified email only; Linux storage and non-email login
remain closed under this email admission. The passive reader's original limits do not change.

This is the SAME signed loader, managed account catalogue and Node/Python process
engine, with a closed `assistant_source_setup` capture profile. A private one-use
callback verifies the exact account/member/release/command and bounds the process
by the original monotonic deadline. The only provider arguments are
`configure --account <native UUID> --password-input browser`; no terminal values,
secret checkout, stdin, environment grants, SMTP-only flag or arbitrary overrides.
The human enters/submits credentials in the existing protected local provider
form. The operator may explicitly choose SMTP-only in that form: saving it is
reported with `incomingEnabled:false`, never as an enabled monitor.

The request worker, forwarding facade and private invocation allow a fixed
eleven-minute outer envelope ONLY for this exact setup tool. The native ten-minute
budget includes resolution, download, interpreter/bootstrap and input; it does
not slide at form launch. Other requests/polls keep their existing deadlines.
An already running old facade cannot magically gain a longer wait budget; source
onboarding compatibility must be checked on the installed assistant before
claiming hot-update readiness. No new stable-plugin method or automatic restart
is added. A lost/cancelled/failed invocation never replays the provider.

Only `configuration_saved`, `incomingEnabled`, exact structural IDs and
`connectionVerified:false` cross the successful private result boundary. Failed
source setup consumes the completed stderr pipe through the SAME executor and
projects only a reviewed provider error-code category. Unknown or non-JSON
failures retain the original process-exit category; malformed successful output
remains an invalid response. Both worker and facade preserve the closed process
codes, including numeric exit buckets. Raw provider errors, mailbox addresses,
paths, field values, details and next-action prose stay out of MCP/logs/SQLite.
No failure projection launches or repeats a form.

<a id="telegram-login-diagnostics"></a>

Protected Telegram login handles human-correctable phone/code/password refusals
inside its original local page and lease. The host does not resubmit factors,
open a replacement page or treat a finished handoff as authorization proof.
The SAME complete setup pipe admits fixed provider codes for password/code,
expired/invalid/used QR, phone/account restrictions, application/SRP errors,
rate limits, session, network, service, cancellation and expiry. Provider text,
factor values and arbitrary details remain private. Foreign codes, non-JSON,
partial/invalid UTF-8, signals, timeout and output-limit retain the original
process failure. Source setup returns its closed `ASSISTANT_SOURCE_SETUP_` code;
task human-input setup preserves the actual exit bucket plus fixed
`details.providerCode` and optional bounded numeric `retryAfterSeconds` through
the ordinary bridge frame. Telemetry keeps its existing content-free exit bucket.
`loginVerified:false` on account preparation/handoff means verification has not
been performed by that step, never a checked password rejection. None of these
fields proves polling/owner identity, clears latches or grants retry.

A closed window is not successful configuration, and saved credentials are not
network readiness, sending authority, processed messages or a passed Windows
business pilot. Setup metadata does not clear hook/login health latches.

For an already active IMAP source the saved result supplies a separate exact
`verify_assistant_email_source` continuation (company/source UUIDs only).
It uses the SAME source inventory, signed passive monitor, managed account and
native provider engine under the ordinary read budget; it never opens another
form, supplies fields, tests SMTP or modifies the saved configuration. Its fresh
INBOX metadata baseline is discarded, not committed to SQLite: verification
cannot reset/advance a running worker's checkpoint or claim historical messages
processed. Body/refs/cursor are absent from the result and no read-state changes.

Owner registration is read before and after the provider using the same equality
guard as coordinator polling. A late pause/revoke/revision/account change rejects
the result. A failed second inventory is not empty or successful verification.
Only the successful current read returns `incomingVerified:true`, with explicit
`outgoingVerified:false`. Saved SMTP-only configuration has no incoming follow-up.
Provider failure is a closed typed reason, never raw output; it cannot reopen
configure or clear hook/ChatGPT login latches. This dynamic signed-worker tool
uses the normal wait envelope and does not change the stable six-method setup
ABI. Actual background next-run/processing/ACK and Windows E2E remain independent.

`configure_assistant_telegram_source` uses this SAME interactive account/process
path for a separately native owner-enabled Telegram source. It accepts only
company/source UUIDs; native `accountSetup.operation=login`,
`telegram-login/v1`, fixed `login` command and exact current registration are
required at resolve and package boundaries. Empty-create, email configure,
an old account UUID or a model boolean cannot authorize the provider launch.
An older backend lacking this exact operation fails closed; host support alone
does not enable owner onboarding or business readiness.

The sole provider syntax is `login --qr`. The SAME host catalogue consumes
`--local-account <native UUID>` before launch and passes the bound account in
the host-owned environment; Telegram has no provider `--account` option. The
one-use admission independently rechecks that exact account. It opens the
existing protected local Telegram QR/2FA page; the human scans/enters factors
there. No terminal prompts, phone/code/password/QR values, application identity,
human-session import or configurable timeout cross the host API. It shares the
original ten-minute native budget and eleven-minute outer wait envelope with
email setup, without changing the six-method stable setup ABI or passive reads.
Failed/cancelled/uncertain login is never automatically repeated.

After the native provider reports `authorized:true`, the exact source registration
is reread before publishing the closed `session_authorized` result. Provider user
ID/username, paths and login factors are discarded. This is the assistant's local
Telegram account, not proof of its OWNER's identity or authority to create tasks.
It does not verify background polling, process/ACK messages or clear login/hooks
health latches. Native owner control-plane/UI opt-in and a real Windows business
pilot remain independent gates.

The paired setup result and source-list attach content-free `sourceLabel` and
`settingsUrl`, built from the current assistant identity and exact native
company/source IDs. The owner link selects that exact profile row; the model
does not reconstruct IDs or require a task to enable model-free auto-checks.
The URL grants no ACL and neither login nor an `active` setting proves a poll.

`configure_assistant_max_source` uses that SAME account/process engine and the
existing MAX protected browser, with explicit native owner opt-in and fixed
`accountSetup.operation=login`, `max-login/v1`. Its only provider command is
`login --headed --hold-ms 540000`; the common account catalogue selects the exact
native UUID without injecting a nonexistent MAX `--account` flag. No browser
path, selector, timeout, session import or credential reaches the model. It shares
the original ten-minute input lease, eleven-minute outer envelope, fresh resolve
and no-automatic-retry rule. Only Windows/macOS interactive storage is admitted.

Closing the window or reaching the hold limit yields `login_handoff_finished`,
`sessionVerified:false` and one `verify_assistant_max_source` continuation. The
provider's private profile/path/fingerprint is discarded. Handoff is never auth.
The independent native `verify_login` / `max-login-verify/v1` admission selects
only `probe`, keeps the original 120-second lease/60-second child bound and
repeats source/write/owner/device/registration checks at both resolve and package.
The existing MAX implementation verifies authenticated home and structural search
readiness; both true plus a final unchanged native registration are required for
`session_verified`. Failed verification cannot reopen or repeat login. Neither
result reads bodies, changes queues/read-state, registers a conversation, proves
owner identity, clears health latches or enables business readiness. MAX stream
selection and a real Windows pilot remain separate gates.

Production source polling also reads the native per-source diagnostic CAS before
its signed provider read, then reports exactly one closed result to the existing
account incident mechanism. Source revision and health CAS are independent of
SQLite cursor state and device-wide login/hooks. A late registration change
cannot report recovery. Monitor gap/scope/setup failures use closed codes only;
network/prose never guesses invalid credentials. A failed diagnostic read skips
the report; a lost/failed report never retries the provider, discards a committed
page, resets a position or marks messages read. Each call re-enters the same
protected device invocation, fixed HTTPS transport and original poll deadline.
Owner bell/messenger delivery is server-owned; local callback emission alone is
not notification evidence. Ready describes the checked source metadata read,
not routed/processed/acknowledged messages or whole product readiness.


An ordinary signed skill uses its published CLI for task work. The same
runner checks its native task pass, release, consent and bound account before
execution. No assistant-specific command file is required. Without one,
provider subprocess effects remain unknown and cannot prove a safe recovery.
Host-owned account inventory and signed guide bytes keep their own receipts.

If a verified release includes `trelio-assistant-execution.json`, retain its
published restrictions and effect evidence. Its v1 object has exactly
`schemaVersion:1` and `taskCommands`: 1–64 unique literal positional prefixes,
each 1–3 command tokens `[a-z][a-z0-9-]{0,63}`, at most 8192 UTF-8 bytes.
Provider authors classify their own real parser leaves; the generic host has no
provider command map, regex/glob, option-skipping or second executor. A malformed
or unsupported signed policy fails closed. Resolve metadata and model flags
cannot supply restrictions or effect declarations.

Version 2 retains the same prefix list and requires one additional
`deniedOptions` field: 1–32 unique literal long options matching
`--[a-z][a-z0-9-]{0,63}`. The SAME shared guard rejects a token equal to one of
them or beginning with its `=` form, before account/bootstrap/interpreter I/O.
It does not skip option values or reinterpret the provider parser. Provider
review must account for aliases/abbreviations; an undeclared synonym is not
magically blocked. A forbidden-looking data value fails closed as well.
Version 1 stays exact and never silently ignores a v2 restriction field;
unknown versions fail. Human CLI and fixed native source profiles are unchanged.
This closes real provider-owned overrides such as MAX `read --chrome PATH`
without a generic host provider map or second command executor.

Version 3 adds `readOnlyCommands` to the same signed policy and allows empty
`deniedOptions`. Every read-only entry repeats an admitted literal prefix. All
matching prefixes must carry that classification, and the provider must review
the effect of every permitted argument combination under those prefixes.
The existing interpreter, account and authorization checks still run.

A completed task skill call from a platform-verified release can return a
separate `taskSkillRead` witness with the exact release and package digests
and digests of the admitted task-pass invocation and complete output. The
common runner checks those bindings again after projection and on the parent pipe. An outgoing action,
company-local package, partial pipe or output field with the same name cannot
supply the witness. Older policy versions still execute under their existing
rules and supply no positive read classification. This witness does not
advance source cursors, establish task completion or authorize a new invocation.

The host-owned task account inventory uses the same receipt after an existing-only
catalogue snapshot and a fresh native release check. It never creates a
catalogue, imports accounts, changes a binding or starts the provider.
The output contains only accounts bound to the selected company/member. Its
receipt attests inventory and does not establish authentication. Setup and
interactive account changes remain separate.

Version 4 adds `localArtifactCommands`, with the same literal prefixes and
the same overlap rule as read-only commands. Read-only and artifact prefixes
are disjoint. A provider may opt in only after reviewing **all** permitted
arguments: the command performs settled reads and emits one new local file
with exclusive creation under its literal `--output` directory. It must
return complete JSON with `saved`, `size`, and `sha256`; the supported
proof covers one regular file of 1–524288 bytes. No overwrite, external
mutation, or arbitrary resource write belongs in this class.
The host exposes a separate `taskSkillArtifact` field only from the trusted
signed child policy and complete output, bound to the exact pass, release,
invocation and pipe bytes. A result can be reported successfully while
remaining unproved for recovery. A file outside the verified Run or absent
from the exact Git draft never qualifies. This classification grants
neither a new executable command nor permission to repeat a previous one.

The shared `skillCommand` checks after package verification and before managed
account selection. Only the host's strict local-account selector is removed. The
materialized executor repeats the check before interpreter or provider I/O.
Host-internal verbs, protected visual account actions, signed setup commands
and the native source monitor/ACK/reply/media entry points keep their own
admission. Send and reply keep the provider and task/owner checks. Exact ACK
still requires committed processing and an independent native receipt.
Composition tests run real signed packages with and without declarations
through fresh task admission and the child process, and cover bound account
inventory, lost/failed outputs and denied native actions.

`readAssistantSourceMonitor` composes the same package resolution validator,
Ed25519/digest/file-inventory verifier, executable cache, explicit bound local
account selector and materialized Node/Python executor as ordinary skills. It
accepts only the reviewed Telegram, IMAP email and MAX monitor protocols. The
provider retains its APIs, credential/session storage, selectors and passive
read guards. No provider implementation or credential is copied into the host.

Production Telegram read acknowledgement is a separate internal profile on that
SAME materialization/account/process path, not a monitor or task permission.
It derives native admission from explicitly committed source receipt slots,
persists the original private ACK attempt at final spawn and reconciles unknown
outcomes without another write. Provider-native contiguous-range proof remains
independent. See [the inbox contract](assistant-inbox.md#production-telegram-acknowledgement).
The same native source-health/account notice path reports independent closed
READ/ACK observations. Unknown writes remain visible across healthy polling;
diagnostic/report failure never retries the provider or drops its durable fence.
Recovery uses positive current-generation journal evidence, never an empty queue.

Source polling and task execution resolve the same assistant/device account
catalogue through the common account engine. Company/member bindings are still
checked by that catalogue. A source never imports/selects the interactive human's
legacy accounts, returns labels of unbound company accounts or changes account
setup during ordinary reads/task execution. Only the separately admitted empty
creation above can change the catalogue. The profile rechecks its protected identity and original read deadline
before resolving the namespace; a closed/expired profile cannot reuse it. Owner
onboarding must populate this namespace explicitly, not copy human sessions.

A separate internal async HTTP profile uses the existing protected device slot
and common version headers. Each poll resolves the current package through the
fixed `/api/digital-assistants/runtime/source-skills/resolve` endpoint, even on a
verified cache hit. The server repeats live device/MCP/scope/assignment/release
checks. Only its exact company/project/skill/release/artifact package query can
be downloaded, once, through the same profile. No human OAuth, browser cookie,
redirect, task pass/model observation, cached twelve-hour admission, secret
checkout, setup, login or implicit retry is used. Plain platform-verified
packages only; encrypted and company-unverified execution remain closed.

The original monotonic 120-second budget begins before resolve/private I/O.
Server issue/expiry dates bound that duration; local wall-clock skew cannot
renew it. Package download, account preparation and capture share that budget,
and the actual provider child receives at most 60 seconds. Cancellation and
identity changes prevent delivery of a page. A fresh source profile is required
for another poll. Cached envelopes are fd-read with exact size, no final symlink
and a bounded allocation, then signature and every materialized file are checked.
Neither a marker nor a prior successful invocation authorizes tampered bytes.

Complete private provider JSON is projected immediately to bounded structural
message/revision references, native sender metadata and opaque non-authorizing
cursors. Content/config/account labels/provider errors never become SQLite,
model output or diagnostic payloads. Telegram channel hints and unresolved
account deletion IDs stay separate: neither invents a chat or sender. MAX cannot
prove owner identity. An unknown response, gap, cursor/scope refusal, output
limit or process failure is not an empty page and provides no replacement
position. Baseline-only pages are explicitly marked, not historical backfill.

This is a one-page reader, not source registration or delivery authority. Source
onboarding/backfill, atomic SQLite positions/events, independent polling leases,
task mapping, fresh owner-command intake, ACK after actual content processing and
Windows end-to-end acceptance remain separate product gates. The helper does
not enable `businessReady`, register a timer or touch a live provider account.
Tests use real synthetic signed packages/native children plus strict wire DTO
fixtures. The same native-child fixture proves human/other-company selectors
cannot start a provider and verifies the shared task/source namespace. It does
not assert that production provider monitoring or owner onboarding is enabled.

### Background source reference intake

Production composition connects the existing protected source inventory and
signed passive reader to the coordinator's SAME private SQLite inbox. Source
registration, five-minute positions, bounded fair polling, before/after native
row checks, pause/revocation and restart deduplication are described in
[`assistant-inbox.md`](assistant-inbox.md). No provider implementation, executor,
credential store or model polling turn is added. Calls re-enter device identity
and propagate the common private invocation's narrower cancellation boundary.

New references enter unrouted/non-waking/unacknowledged. A known Telegram
conversation follows its exact fresh native route into the canonical task chat;
body-read evidence and explicit committed selection remain independent of wake.
Unknown conversations are never assigned to a convenient task/company, and
sender metadata is not a direct-owner command. Telegram child streams/deletions,
exact reads/processing/native ACK and source-health reports compose the SAME
queue and signed engines. They do not close unknown-conversation/verified-owner
intake, MAX selector onboarding, other-provider processing/ACK, old-generation
recovery or the live Windows business E2E gates. A failed/gapped source retains
its position and cannot manufacture a successful empty page.

## Protected background host composition

The dedicated MCP and background supervisor reuse the SAME immutable Codex
plugin-preservation engine. A closed assistant profile validates the exact
loaded cache path/native manifest and uses its own code-copy namespace; it
cannot restore/adopt the human shell or choose a newer installed version. MCP
snapshots after writing initialize; the supervisor verifies its exact native
registration, then awaits its snapshot before any worker. Watchers stop at
their original lifecycle boundary. Cache cleanup may restore only previously
verified bytes; it never changes trust/config, device identity, a pass or an
operation receipt. A registration already pointing to files lost before this
snapshot still needs ordinary idle registration recovery; no missing old code
is fabricated or copied from a different release.

`createAssistantRuntimeHost` composes the real private SQLite opener, fixed device
client, protected pass journal and existing native Codex adapter. Its database directory
is separated by assistant/device; task working folders use a domain-separated
SHA-256 of canonical origin/assistant/device/company/task IDs to bound Windows cwd length. They are chat roots, not accepted material or instruction
files. Every device/journal call re-enters the bounded private invocation and
compares the original identity. Re-pairing cannot reuse the old queue silently;
credentials/private worker handles are not retained by the coordinator.

`assistantCoordinatorReadiness` reads the actual dedicated backend status and
requires matching assistant/device, human authorizer, `businessReady=true` and
all declared business capabilities. Pairing/contact, an executable, partial
capabilities or a caller boolean cannot enable model work. This product gate
is not proof of a trusted loaded hook or usable Windows desktop: the actual
protected call still needs the normal observed pass proof and the Windows
end-to-end acceptance remains mandatory after the ordinary production release.
The released backend advertises all six implemented capabilities with
`stage:released`, `businessReady:true` and no missing capabilities. Its existing
feature switch and live device verifier remain authoritative; no QA flag, local
readiness override, owner allowlist or separate pilot rollout is required.

`bridge assistant background` is an explicit host-only entry. Its stable
supervisor invokes current signed workers through the existing loader, never
scans plugin caches. Between cycles it runs normal
model-free maintenance, then starts one `background_tick` worker. That worker
keeps 30-second coordinator checks alive during its single native pass; actual
source polls/discovery retain the five-minute cursor/clock policy. It settles
the native/receipt/SQLite boundary before returning. The next cycle selects the
current immutable runtime; an active pass never changes implementation midway.
Ordinary RPC requests keep their existing transport deadlines. For the internal
tick, the supervisor waits on the worker or cancels it on shutdown. The worker
continues to enforce native lease expiry for its own business pass.

Shutdown and ambiguous worker outcomes preserve existing durable fences. A later
cycle reconciles native/backend receipts before any new launch, never retries a
business tool or replaces a chat. Temporary source polling failure does not
independently cancel/repeat native work, and an unresolved failure is preserved
when the pass settles. Raw errors/content are not supervisor output.

The same already-running registered parent also owns its startup READ clock,
independently of any MCP/chat. Closed temporary identity/private reads or native
status-pipe unavailability retain the parent and wait five minutes before fresh
reads under their unchanged original deadlines. Pin the first observed identity;
replacement/rebinding stops the old parent. No health/business/GUI request runs
until complete native registration, exact code preservation and the supervisor
record have succeeded. Definitive absence, foreign/disabled definitions, denied
access, corruption and unknown errors retain their original hard refusal.
Code publication/preservation and structural writes are outside this retry:
unknown effects are never replayed. A genuine already-dead old parent still
requires an existing normal native delivery/start boundary; downloading a new
release cannot execute code on an inert machine. This read loop neither invents
that boundary nor overrides Windows stop/IgnoreNew or the OS crash-restart limit.

This entry is not installed by import or pairing. Explicit Windows registration
is described below; actual next-run read-back, desktop availability and owner
onboarding require independent live evidence after deployment. Pairing alone
never installs or starts the service, and no user configuration changes on import.
Automatic plugin maintenance/idle Desktop restart is a separate explicit setup
opt-in described below; it never updates the Desktop application itself.

<a id="owned-windows-console-icon"></a>

### Owned Windows console and taskbar identity

An explicitly running Windows supervisor may have a visible **classic console**.
After protected identity and the exact OS registration are checked, the SAME
packaged native worker uses the presentation-only `--assistant-console-icon`
mode. Its control pipe receives exactly the canonical assistant UUID from that
verified host. It accepts no executable, command, resource, PID or HWND. The
helper attaches only to its direct Node parent and verifies the current user and
parent lifetime. Console ownership includes that supervisor and at most two
direct Node ancestors: the stable plugin loader and runtime entry inherit the
same console in the registered launch. Every occupant other than the helper
must belong to this contiguous ancestor chain, use the exact same Node image
and user, and have a creation time preceding its child. Live process handles
pin all owners against PID reuse. A sibling, shell, other image, extra ancestor
or unknown occupant still returns `shared_console`; no PID/window is supplied
by the caller. Fresh console membership and all owner lifetimes are rechecked
before applying window icons and Shell properties.

The worker sets `ICON_SMALL` and `ICON_BIG` with
[WM_SETICON](https://learn.microsoft.com/en-us/windows/win32/winmsg/wm-seticon)
and verifies both with WM_GETICON. It then uses the window's
[Shell property store](https://learn.microsoft.com/en-us/windows/win32/api/shellapi/nf-shellapi-shgetpropertystoreforwindow)
to set the assistant's taskbar identity, separately from Node:

- `System.AppUserModel.ID` is `Trelio.DigitalAssistant.<assistant UUID>`, stable
  across runtime versions and restarts, separate for each assistant
- `RelaunchIconResource` points to icon resource 102 of this signed native worker
- `RelaunchDisplayNameResource` uses the documented literal-name form,
  `Цифровой ассистент`: the product has no MUI name catalogue, and resolving
  text from a differently architected EXE is unnecessary
- `RelaunchCommand` uses the absolute inbox `schtasks.exe /Run /TN` with the
  SAME pre-verified `Trelio-DigitalAssistant-<assistant UUID>` task. Setting it
  does not execute anything; a later explicit Shell launch still uses the
  scheduler's existing registration/principal/IgnoreNew guards

The three relaunch properties are written **before** AppID so Explorer refreshes
only after the complete taskbar presentation exists. Every value is read back;
a window-only receipt without verified taskbar properties is not success.
GUI/COM DLLs load only in this mode; ordinary private-worker startup is unchanged.
No Node executable, registry, default terminal, existing pinned shortcut, task
definition or business authority is modified. Existing user-created Node pins
are separate shortcuts and are not silently rewritten.

The icon uses the exact three bars/cursor geometry from the dedicated plugin's
`assets/trelio-assistant-logo.svg` (SVG SHA-256
`fbf526b22fb2324623e64aaa89fa5474d8d4cd6b4bb64c3255d22cdd1263131e`).
The hosted builder wraps the SAME reviewed 64px PNG array in a disposable ICO
and compiles it into the SAME x64/ia32/arm64 PE.
Icon resource 102 avoids the legacy extractor's special `-1` icon-count index;
native verification requires actual large and small HICONs, not just that count.
There is no extra runtime package asset, local compilation or Node.exe edit;
two complete hosted builds must still be byte-identical.

No console is allocated, shown, activated or brought forward. Shared/hidden
consoles and Windows Terminal/ConPTY hosts stay unchanged; their host application
icons and Node's Task Manager executable icon are outside this window identity.
Only this helper detaches before parent attach, even if its previous headless
association has no HWND. No unavailable console becomes a successful receipt.
Closed diagnostics expose no PID, HWND, path or raw OS error.

HICONs and the window properties live until the supervisor closes its pipe.
Partial startup and normal EOF restore only values still owned by this attempt,
leaving later independent changes intact. Branding failure stays cosmetic and
never blocks or grants business readiness or changes work deadlines.
Native Windows/ARM fixtures cover both a single parent and the three-Node
registered-launch topology, reject sibling/over-limit chains, and independently
inspect the exact owned window's
Shell properties and fixed display name, extract its PE icon, verify restoration at
EOF and unchanged foreground, and retain shared/hidden/ConPTY no-op checks.
The classic-console fixture first proves its own HWND/class/visibility, then
detaches before release; Shell inspection never adds a third console process.
It requires the keeper to survive the successful receipt and exit cleanly on
EOF. Fixture inspection and child exit share the original bounded wait budget.

### Optional source-tree QA launcher

This is isolated development tooling, not a prerequisite for the normal
production release or its Windows acceptance. The operational release uses the
existing production origin, enrolled device and signed loader; do not disconnect
the user's VPN or migrate that identity to QA.

`scripts/assistant-qa-pilot.mjs` is a maintainer-only launcher outside the signed
package. It supplies one immutable trusted JavaScript composition to the SAME
setup, native MCP, hook, managed content/Workspace, source/ACK, private account,
coordinator, bounded child and Task Scheduler implementations. Production factory
calls retain their fixed `https://trelio.ru` origin and ordinary private journal.
No model tool, request schema, provider argument or runtime environment variable
can select this QA context. There is no second executor, provider implementation,
crypto engine, state journal, scheduler or consent mechanism.

The private JSON configuration has exactly `schemaVersion:1`, `origin`,
`configurationDirectory`, `pluginRoot`, `runtimeVersion`, `packageSha256`.
It contains no credential, human OAuth/session, provider value or company text.
Origin must be a non-production HTTPS origin; production apex/www/encrypted
origins and non-loopback IP literals refuse. Its private directory must not be
the production directory, its ancestor or descendant. New enrollment is mandatory:
copying an existing production/human identity or credential is not supported.
All company/device/pass/recipient/Hook/owner/action authority remains native.

The launcher reads an exact private regular file with an explicit SHA-256.
Every fresh request/Workspace child repeats that hash and uses the installed
shell's **existing `selectHostRuntime` signature/tree verifier**. The selected
immutable signed package must match the exact configured runtime version/hash;
source-tree code or an unsigned package never substitutes for it. The normal
loader-supplied public component versions come from that shell/selection. The
launcher does not download, install, publish, sign, activate or edit a runtime
pointer. Candidate delivery through the normal signed publication/updater must
already have been separately reviewed and completed; no per-device candidate
channel is implied by this helper.

Example command shape, with operator-selected public paths and hash:

```text
node <source-checkout>/scripts/assistant-qa-pilot.mjs --configuration <absolute-private-instance.json> --sha256 <exact-file-sha256> mcp
```

The same prefix plus `hook`, `background`, `background-install|status|start|remove`
selects the existing entry. The Windows task receives that same fixed prefix;
there are still no saved passwords, SYSTEM/autologin, force overwrite or Codex
restart. Codex MCP/hook commands for the isolated QA profile must point to this
reviewed prefix; a human separately enables Hook trust and performs ChatGPT/
provider input in the normal UI. The launcher does not rewrite Codex configuration
or automate those decisions. Requests to fresh worker children carry only the
original native DTO on stdin; the configuration path/hash are trusted launcher
coordinates, never MCP fields or credentials.

QA admission is read from the genuine dedicated native `get_assistant_status`
for that assistant/device and must have `stage:non-production-pilot` with all
ordinary business capabilities. The shared `assistantCoordinatorReadiness`
predicate is unchanged. Missing/disabled QA status or changed identity refuses;
there is no local `readStatus` result override. Task-pass/runtime-registration/
source-intake structural receipts still correctly say `businessReady:false`:
neither a lease nor observed registration proves a business outcome. Protected
API calls still require the same one-use proof, native ACL and current recipient.

For QA E2EE, leave the alternate data-plane setting empty or equal to that
canonical QA origin. The common data-plane resolver deliberately does not allow
an arbitrary second QA origin; production's exact `trelio.ru` → `e2ee.trelio.ru`
exception stays unchanged. All private account/inspection/browser/key locks and
SQLite paths use the same isolated configuration root through the trusted host
context, including nested owner review and source bodies.

Constructor/closed-worker tests establish this composition boundary; the signed
provider/HPKE fixtures exercise plain and encrypted profiles at a QA HTTPS origin.
They do **not** establish real Windows, genuine external account login, actual
notification/owner decision, provider ACK, recovery or next-run acceptance.
When this optional launcher is used, its own live tests require an isolated QA
backend, fresh signed artifacts and a genuine QA enrollment/device. Normal
production acceptance instead runs after the ordinary release using the existing
production device and published signed artifacts. Neither constructor tests nor
the QA flag proves a successful Windows business pass or task outcome.

### Per-user Windows autostart

`install_assistant_background`, `get_assistant_background_status` and
`start_assistant_background` are local setup tools with empty strict input
objects. They derive identity from completed protected pairing, the exact
currently loaded plugin loader and Node executable. No model argument selects
a user, command, task name, assistant or credential. Install/start verify live
device contact and repeat local identity after it; status remains usable during
a network outage. Other platforms return an explicit unsupported code.

Registration uses the local Task Scheduler COM API through constant,
profile-free noninteractive Windows PowerShell. Bounded UTF-8 JSON stdin carries
only public registration metadata; code is constant and no shell interpolation,
credential, private-worker pipe or raw OS error is exposed. It does not perform
ACL/DPAPI work, change policy or run the supervisor as SYSTEM. Existing common
private runtime and every business authority check remain unchanged.
The helper disables automatic module discovery in its own process and explicitly
imports only the OS utility module from the fixed PSHOME manifest. UTF-8
encodings use .NET constructors before that import. In hosted ARM64 evidence,
script entry took under 0.3 seconds but the first unqualified New-Object spent
22–35 seconds in module initialization/discovery; bypassing that catalogue search
does not raise any time budget or change installed modules or Windows policy.

Task Scheduler may return an account name for a SID submitted at registration;
read-back resolves it with the Windows account API and compares the immutable
current SID, never a display name. Missing/foreign/unresolvable principals deny.
One non-sliding 45-second setup budget includes private/contact I/O and native
registration; its remaining native process budget is at most 40 seconds. A
slow ARM64 PowerShell start cannot renew that deadline or cause an OS retry.
The constant helper emits only closed script/encoding/module/input/identity/
scheduler/folder/lookup/result stage names on stderr. Production discards that pipe; the hosted fixture may
print only the explicit enum to locate startup/EOF/COM timeouts. No OS value,
task definition, account, path or exception is added to diagnostic output.
Large host-owned constants use a bounded in-memory gzip carrier before UTF-16
base64 encoding, keeping the actual command below the Windows CreateProcess
limit. The original JSON stdin, one native invocation and deadlines are unchanged;
no temporary script, model code or credential-bearing argument is introduced.

The deterministic task belongs to the current Windows SID with least privilege
and `InteractiveToken`. A single logon trigger waits 15 seconds.
Creation grants only that SID,
SYSTEM and Administrators control of this one task, so an elevated installer
cannot leave the non-elevated supervisor with read-only registration access.
Legacy administrator-owned registrations with only a read ACE require an
authorised machine-operator ACL repair; runtime never elevates or changes their
custom ACL on a retry. Unlimited task duration, IgnoreNew, battery continuation
and three one-minute crash restarts
are read back from the actual native definition. No saved password, automatic
sign-in, privilege escalation or Codex restart is configured. After reboot the
user must sign into Windows; a disconnected RDP session and a user logoff are
different lifecycle events. GUI availability still requires its own test.
See [Microsoft logon type](https://learn.microsoft.com/en-us/windows/win32/taskschd/taskschedulerschema-logontype-principaltype-element)
and [logon triggers](https://learn.microsoft.com/en-us/windows/win32/taskschd/logontrigger).

Install registers without starting now; start is a separate exact operation.
Reinstall reads back the existing identity/principal/action/trigger/settings;
a different definition conflicts rather than being overwritten. Concurrent
creation uses TASK_CREATE, never TASK_CREATE_OR_UPDATE. Start reuses a running
or queued instance with native IgnoreNew as the race guard. The explicit
`bridge assistant background-install|background-status|background-start` CLI
uses the same implementation. Owner cleanup via `background-remove` requires
that exact matching task to be idle; a busy/queued pass is never killed or
unregistered, and an ambiguous OS operation is not retried automatically.

Explicit plugin maintenance adds one closed exception: the SAME native helper
may retarget only the current assistant/device/SID definition to its newly
verified loader, with exact previous arguments from the protected journal.
`TASK_UPDATE` preserves its running instance and logon trigger. One optional
`TrelioPluginUpdate` time trigger starts in one minute, expires five minutes
later and retains IgnoreNew. A positive new definition is not rewritten while
that trigger is still future; an old parent after a lost reply may rearm only
an observed expired activation. No process is killed, detached or elevated.
Normal setup tools/CLI expose no retarget operation. Status and owner cleanup
validate that exact optional trigger too, never an arbitrary extra schedule.
The new confirmed parent removes the temporary time trigger through the same
exact helper; steady state retains the original single-logon definition.

Explicit maintenance opt-in checks that principal's own task write ACE before
writing the policy; an administrator token alone is insufficient. After an
authorised operator repairs a legacy read-only registration, repeating the
same installer opt-in may resume only a failed initial host handoff: identical
previous/target version and tree, no GUI generation or restart, and no distinct
failed candidate. The SAME setup lock/active-pass fence and journal CAS apply.
Polling never clears that latch; plugin/rollback failures and hook review stay
independent. Recovery resumes `retargeting`, never installation or task replay.

Owner-approved host replacement uses an internal composition of this SAME native
helper. It first inspects the old assistant/device marker, current Windows SID,
least-privilege definition and a closed Node/signed-loader supervisor command.
The old loader path is neither opened nor executed, so an updated plugin cache
does not require adopting another installed plugin. Only the full definition's
SHA-256, SID and old identity are retained in the protected pairing record; no
Task Scheduler XML, command or path appears in setup output. A later removal
reopens and compares that exact snapshot immediately before deleting an idle
task. Changed, foreign, running or queued definitions refuse; no stop, force
overwrite, task execution, password or automatic Codex restart is introduced.
Ordinary install/start/remove retain their existing exact loaded-shell checks.

The existing five-minute idle MCP `health` maintenance also recovers a previously
started registered supervisor after a positively observed Node exit `1`. The
identity-bound supervisor record is required: pairing or install alone never
grants an automatic first start. Use the SAME coordinator idle lease, setup
mutex, exact native registration/SID/settings validator and Windows IgnoreNew.
A changed/disabled/missing task, normal exit, explicit Windows stop, unknown
scheduler result, active pass or unresolved installer/GUI journal refuses or
defers. A direct MCP worker inspects the exact loader from its own standalone
shell, using the installer directory digest for recovery accounting. It never
consults an obsolete plugin journal or requires the disabled plugin. Desktop
servicing and the native registered command still apply. In the plugin profile
the fresh verified native target must match its protected installation
receipt even when an older facade still owns another loaded shell. No cache
scan, task retarget/install, Desktop restart, hook approval or new scheduler is
introduced by this recovery path.

If an already approved handoff stopped in `retargeting` before its native
definition changed, a definitive read-only target mismatch permits one exact
previous-version inspection. Derive only that protected version in the freshly
verified native installation family and independently verify its complete tree
against the saved previous receipt before resolving its loader. No missing,
changed or merely literal handoff-comparator path may execute. Unknown inspection
or any attempted start never falls back. The original forty-five-second bound,
snapshot CAS and single native Run remain unchanged; no task retarget is added.

Before one native `Run()` persist a CAS-bound `background-recovery.json` intent
in the SAME protected assistant/device maintenance directory. It binds the full
native definition digest and failed last-run observation; the native helper
reopens and compares both immediately before Run. Positive instance acceptance
is technical evidence only. An unknown/partial result remains read-back-only,
including after process restart, clock advance or a newer signed implementation.
Distinct positively witnessed failures have one/five/fifteen-minute backoff and
escalate after three attempts. Only a genuinely changed verified code fingerprint
may reopen that exhausted known-failure allowance; it never clears an uncertain
start intent, a pass or business/send/ACK evidence. Without the app/MCP or an
interactive Windows user this path cannot run; ordinary OS logon/restart policy
remains independent. Later work resumes through the original supervisor and its
unchanged native reconciliation, never by replaying a business tool or message.

Native recovery acceptance records each executed fixture start as immutable JSON
published atomically under a fresh name. Parent polling never races replacement
of its already-open first proof: Windows can refuse rename-over-existing while
that destination is being read, causing the fixture itself to exit before its
second counter is visible. The cross-platform child regression and real Task
Scheduler fixture both hold the first proof open through second execution.
Temporary/partial records do not count; duplicate ordinals fail. Native exit 1,
the original fifteen-second execution wait, the held second process, exact two
starts and stale-snapshot/IgnoreNew checks remain mandatory. Closed failure
diagnostics distinguish the observed scheduler state/result from published
execution evidence without another Run(), paths or native output.

The pairing coordinator owns the independent owner decision, active-pass fence,
quiescing journal and identity CAS. A snapshot alone grants no replacement. An
older already-running supervisor may not understand graceful shutdown; it must
remain a concrete waiting condition rather than being terminated underneath
unknown work. Native deletion can be reconciled as absent after a lost response;
neither another definition nor a new running instance can be deleted as a retry.

Status distinguishes not_installed/registered/queued/running from business
readiness and always reports `businessReady:false`. OS running state is not
proof of backend admission, source delivery, a native task outcome, working
desktop or actual next cyclic run. The coordinator retains its independent
full-readiness gate. Hosted Windows tests register a disposable UUID-scoped
task, reread and deduplicate it, refuse a replacement device, execute a tiny
native Node fixture and remove it after completion. They never touch an
assistant machine or claim the full Windows business pilot has passed.

## Dedicated plugin entry and setup

The separate assistant plugin selects the existing signed-loader ABI as
`bridge assistant mcp` or `bridge assistant hook`. The generic entry selects
`trelio-assistant-entry.mjs` explicitly; unknown subcommands fail before any
human bridge, config migration, credential access or cache maintenance. Hook
startup retains the common non-sliding clock and never consumes a human Run cwd.

Before enrollment, the stdio surface exposes begin/finish/status with a non-authorizing
enrollment UUID and the local Windows setup tools above. Discovery does not
register or start an OS task. Pairing composes the existing protected S256 journal, OS private store
and fixed HTTPS client, under one invocation-local Windows native worker. No
human OAuth/client configuration, owner browser login or credential-valued MCP
arguments exist. Unpaired discovery does not load private credentials. After pairing,
the read proxy below obtains live backend schemas. A confirmed local missing or
mismatched device slot, native device authorization rejection, or the fixed
assistant MCP discovery's authentication/scope rejection keeps these SAME six
setup tools available with a closed recovery `_meta` diagnostic. It never returns
a false paired/ready result or grants a business schema; business calls retain
the original denial. Malformed/private-store I/O, unsafe paths, unrelated
provider/human MCP failures and network errors remain hard failures. Input frames are bounded
at 128 KiB; unknown tools/fields and raw failures cannot expose the private journal.

An already completed pairing is read back privately and checked by live heartbeat;
retrying the setup tool never repeats the one-use exchange. An uncertain exchange
survives restart as recovery_required. Setup output distinguishes paired/contact
from business readiness. Task-pass admission and the installed background service
remain required; the local setup profile never claims business readiness from
registration/contact. The assistant hook composes the ordinary observer, proof serializer, state lock
and invocation-private deadline. Without a live exact pass it denies task calls
with a closed reason and JSON-deny/exit-0, including malformed input on Windows shells.

Replacement uses a NEW explicit owner decision bound to the old assistant/device
and candidate. Ordinary add-device approval is insufficient. Before native pairing,
the SAME protected host mutex records a pending-owner denial and rejects any
retained pass, including a locally unresolved journal after native completion.
New work/maintenance cannot start while pending or quiescing; existing receipt
reconciliation remains independent. Definitive native denied/expired pairing may
release only the pending denial with the unchanged old identity and no pass,
even if the old credential is broken. Time alone, unknown exchange or an active
candidate never releases a fence.

The candidate is staged in the SAME OS-protected enrollment record, not the active
device slot. A legacy half-commit is located only at the native-selected exact
assistant slot, without a private cache scan or automatic account/session transfer.
Persist the candidate before attaching it natively. A NEW explicit persisted owner
replacement receipt can be read by candidate heartbeat beyond the short pairing
code TTL; the old one-use exchange is never replayed. Unknown exchange remains a
concrete recovery blocker. Known pass/intake/state conflicts retain their native
reason instead of becoming a misleading waiting-owner loop.

Activation requires the old background registration to be absent or exactly idle
under the native snapshot/CAS checks above. New supervisors exit gracefully and
fresh signed workers refuse new work before any action. An already running older
supervisor may not understand this journal; only a positive busy read returns the
exact `Trelio-DigitalAssistant-<old-assistant UUID>` task and asks its human owner
to stop that task, then finish the SAME enrollment. No kill/force, journal deletion
or active-pass cancellation is performed. Unknown OS removal is read-back only;
only an exact native pre-delete BUSY refusal permits a later explicit attempt.
The active credential and identity are published only after this protected
preflight. Persisted stage/read-back completes a crash after credential or identity
publication without repeating exchange, credential write or OS deletion.

A facade already loaded from an older runtime cannot gain its new discovery catch
from a child-worker hot update alone. After publication, a fresh native MCP spawn
(for example one new chat when the client needs it) may be required; no automatic
Codex restart or hook trust is performed. Healthy SAME-device reuse with a NEW
enrollment is a separate known follow-up; it is not claimed by this replacement
contract. Reusing the SAME completed enrollment remains idempotent.

`trelio-assistant-setup.test.mjs` checks projection, restart fences, real stdio
frames and denial; the actual generic-entry child test confirms that discovery
creates no human/private state. These tests do not establish real Windows pairing.


## Authorization renewal

The device credential's private envelope retains the pairing-time expiry only
as historical metadata. It is not a second offline authorization cache. The
owner may renew the same device from Trelio, setting now + one year without
accumulating years or touching the assistant computer. Every fixed runtime
endpoint remains authoritative for current absolute/idle expiry, lifecycle and
revocation. A server denial preserves the private credential and queue; it does
not trigger re-pairing or automatically repeat a mutation. A later model-free
pass can establish live recovery after the owner renews. Other local identity,
S256 one-use exchange and secret-storage guards remain unchanged.


## Task-pass hook and protected host journal

`trelio-assistant-hook.mjs` binds the actual hook `session_id` to the permanent
chat of the one active task pass. It never falls back to an inherited human
conversation or accepts a model/effort/pass declaration from tool arguments.
The ordinary observer reads native turn context; the ordinary v1 proof serializer
issues a fresh nonce/signature for each tool. The hook overwrites pass/proof input.
Backend registration/read/renew/end have fixed assistant-device HTTP routes and
reuse the common server session/model-policy/nonce engine through genuine device
provenance. This source addition does not expose business tools by itself.

A completed pairing stores a private structural `identity.json`; another device
or assistant cannot silently replace an existing host identity. Credentials,
active-pass journal and Ed25519 private keys use separate OS-backed slots with
origin/purpose/UUID binding. Keys are not in SQLite, Workspace, prompt or argv.
The active journal may only be released by an exact positive backend outcome;
SessionEnd, timeout and CLI exit are insufficient. The background coordinator's
actual pass lifecycle and outcome adapter must wire this explicitly before
activation. Missing configuration does not reuse human OAuth.

The initial signing key and one pending refresh key are saved before registration
I/O. A lost reply reuses the same key after restart; a model/effort change creates
an immutable successor without extending the predecessor's TTL. SessionEnd saves
a local end fence before HTTP; a lost end reply cannot authorize signing with a
remotely ended key. Compaction reuses the common full pinned-authority reminder.
All private I/O and network work use the original non-sliding hook deadline.

Tests cover real Ed25519 verification, current native transcript observation,
wrong chat/device/pass, concurrent registration, lost response/restart, model
refresh, expired deadline before first read, exact journal release and stdio
redaction. They are not a Windows end-to-end task or installed daemon proof.


## Assistant read MCP proxy

After protected pairing, the stdio profile obtains `get_assistant_status`,
`get_task`, `get_task_sections` and `get_task_instruction_page` definitions from
`/mcp/assistant`. The backend owns the schemas, company policy and native reads.
The same read proxy may expose search_agent_guidance, get_agent_skill and
get_agent_procedure when the dedicated backend advertises them. They retain
native membership/project ACL, published-only authority and the assistant's own
personal skill rules. Unsupported dedicated execution does not permit a human
bridge, OAuth or provider fallback.

### Genuine company-context read origins

The v2 genuine device profile can select the existing session-fixed
`company_context` presentation from an ordinary live task-work pass OR a full
native-confirmed verified private-owner intake. The latter remains taskless:
its original source/device/company/thread and one-use observed proof authorize
only the SAME native reads, never a task writer, Secret or Workspace Run. Group,
route_existing, unread/closed intake and discussion-only passes refuse. The
standard v1→v2 contact upgrade retains its native grant/receipt rules; fresh
presentation grants no scope, key or human identity.
The view contains the SAME native search/fetch/inventory/exact-read handlers and
deferred contracts, original task/KB attachment downloads and one exact published
registry-file selector; task writers/owner setup/source intake are not appended.
Raw and model catalogues each retain 65 536 bytes, transport retains 4 MiB.

Initial task discovery includes `get_trelio_tool_contract` and the native exact
`get_agent_workspace_file` definition from that SAME company session. Use the
known relative path and accepted head from the original read preparation after
applying the Workspace's current authority. The isolated task can read the
accepted bytes before opening a writable Run or refreshing its catalogue.
Execution rereads the exact native schema and rechecks the task pass, source
ACL and pinned revision in the same company read route. Private owner intake
still gets the complete read view before its first model turn. Ordinary task
`get_task` retains its task schema and adapter. Routing-only intake refuses
search before I/O. Read the origin of search matches and the needed current
discussion before relying on them.

Encrypted search completion reuses the SAME complete company mirror and common
short-wait operation registry. Each `search` consumes a fresh native schema/proof/
read admission. Its host-only descriptor pins the original pass and managed
scope/epoch/device/envelope; it contains no query, source body or key. Completion
ABI v2 passes the validated query over private stdin to ONE signed read child.
Its original ten-minute first-sync budget covers synchronization AND the actual
query, rather than synchronizing again under setup's unrelated 45-second clock.
Short MCP polls retain that ordinary deadline and return `state:preparing` plus
fresh `search` nextCall; this is neither an empty result nor a terminal reply.
The model continues the same question without a task, Run or owner decision.

The bounded host registry retains one undelivered result in RAM (at most 512 KiB,
64 operations), bound to the exact query, descriptor, recipient and native
snapshot generation. Before one-time delivery a NEW short worker validates the
same native manifest generation and fresh pass/recipient before and after that
read. Revocation or a failed native read never returns retained plaintext. A
generation change discards the value and permits another freshly admitted
read-only snapshot assembly under the SAME original timer. Snapshot refresh
and the one owned-timeout resume share a maximum of TWO read children; a changed
formulation cannot launch a parallel reader or buy a third first sync. It never renews a lease, poll clock or owned read deadline.
Successful delivery consumes the value: another same-query call must read anew.

After BOTH owned full-search clocks expire, the retained executor exposes an
ordinary read-only recovery plan: select `get_assistant_status` with
`view:company_context`, then `search_tasks` with the same company and queries.
Error identity and the retained parent-clock accounting are mandatory; a foreign
timeout, ACL/recipient/transport refusal or cancelled waiter supplies no plan.
This is a different existing corpus, not a third full preparation or replay.
Each call needs fresh hook/native admission. Empty task results call for bounded
subject-anchored reformulations and exact current source reads, never an empty
company claim or a request that the owner repeat the original question.

The current signed worker appends a bounded host-mechanics hint to the native
`search` description only when that SAME fresh company catalogue actually offers
`search_tasks`. Preserve its original native description/schema, 4096-character
description and 65 536-byte catalogue ceilings; omit the optional hint if it
cannot fit. Existing facades use their ordinary catalogue revision notification
and supported company-context selection, without a Desktop/MCP restart.

Task-only refinement assembles native task projections and current discussion
through the SAME common hydrator/matcher and fresh starting/final manifests.
It never opens unrelated Workspace files, acquires the full mirror writer or
publishes its partial domain snapshot as a complete company generation. The
common three-attempt optimistic conflict bound, current recipient/pass checks,
task/archive/project corpus and fixed original invocation clock remain strict.
Its snapshot is invocation-local RAM, with no new persistent cache or endpoint.

Domain inventory headers remain bound to the admitted native list/read tool;
fetch permits only the closed structured-source domain vocabulary. Task list
version 2 requires its existing task-inventory projection. The managed transport
admits `context=exact-v1` and a SHA-256 `expectedContextRevision` only on matching
exact document reads, without mixing the legacy document revision token. Source
ACL, pass/recipient checks and encrypted snapshot binding remain unchanged.
Current capable servers give canonical UUID fetches the same mirror-independent
exact source/authority reader as human clients; legacy servers retain their
previous source revision path. The two inventory scope refusals remain typed
through the common error projector rather than becoming a generic failure.

Canonical task references in `fetch` reuse the SAME exact native task MVCC
reader directly. On servers without exact-document capability, canonical
`context:type:UUID` reads open the existing encrypted mirror only for its
revision locator, then read current native ciphertext under
that object ACL/revision. Fresh source rules/profile use the existing canonical
`get_agent_instructions` callback; the final native document read fences source
move/revocation/revision changes. The cached document body is never returned or
used as evidence/permission. There is no new cache, key source, endpoint or task.
These current-worker paths work with an already running v3.27.5 facade, which
forwards fetch without a preparation hint and cannot consume ABI3. Runtime-only
rollout retains its no-Desktop-restart contract.

ABI3 applies the existing owned operation to remaining mirror-backed discovery
fetches. Each native MCP callback still has its unchanged 30-second clock;
short `state:preparing` responses retain `nextCall.tool:fetch` and its original
selection in RAM. Another ID cannot launch a parallel reader or reset its clock.
Sync plus exact hydration shares the same ten-minute child/two-child ceiling,
fresh per-poll proof, late generation/pass/recipient checks and consumed result.
The final manifest can reject a concurrent change with native HTTP 409
`LOCAL_CONTEXT_GENERATION_CHANGED` before computing its version. This exact
optimistic conflict follows the same bounded refresh as a version mismatch,
after checking the current pass and recipient again. Other refusals end the read.
Only one admitted poll validates a completed worker result at a time. Overlapping
polls stay in preparation and cannot consume a second attempt or receive the result
twice. A cancelled validation leaves the result to a subsequent admitted poll.
Exact `workspace:`/`workspace-file:` sources keep their independent native path.
The composed native fixture offers a genuinely slow 32-second whole-company
refresh after READY and tests both task/context fetches through the old wire.
Canonical sources must not touch that refresh at all. ACL denial, changed final
revision and incomplete source authority return no cached plaintext.
No result/proof/key is written to a second cache or journal. EOF cancels only
owned read children and awaits cleanup. Existing ABI v1 facades keep their
readiness-only preparation and separate fresh query path; both remain strict.
An unchanged warm sync rereads the protected pointer under the retention lock
but reuses its already authenticated immutable object within that SAME
invocation. A changed pointer reads/decrypts the replacement. Scratch inventory
is opened only when the fresh native manifest actually needs a rebuild, without
changing its quota, binding or ordinary generation pruning.
The common mirror writer recovers an exact fresh dead-owner claim through its
existing metadata mutex, native ESRCH and protected identity rechecks. Live or
unknown owners are never declared dead from elapsed clocks. A cold mirror keeps
its original first-sync join bound; the short stale-generation refresh wait
does not turn a healthy first sync into `LOCAL_CONTEXT_SYNC_BUSY` after 30s.
If the exact owned preparation signal expires, preserve a dedicated closed timeout
code instead of reporting an assistant-setup failure. Native Git/ChildProcess
aborts wrap that exact signal reason in `AbortError.cause`; accept only the
reviewed `AbortError`/`ABORT_ERR` shape with identical cause, or the direct reason.
The common private session also retains exact deadline Error -> original Signal
identity in an internal WeakMap, never in a frame or model-selected field. Its
own closed budget error may follow this same recovery only for that exact
expired preparation signal with a TimeoutError reason. Foreign/forged budget
errors, ordinary cancellation and unrelated refusals after expiry stay hard.
An error name, elapsed clock, unrelated cause or ordinary cancellation is not
deadline evidence. An explicit closed set of common mirror/accepted-file read
errors crosses the same worker frame as `ASSISTANT_COMPANY_CONTEXT_*`, without
exception text, details, private paths or any retry grant. The SAME short-wait registry
may resume encrypted scratch in one new bounded readonly child, only after another
fresh native search admission. Concurrent waiters count one stopped child; a second
expired attempt is terminal and cannot launch a third child. Neither child's
original deadline is extended, no query/proof/writer is replayed, and transport,
provider timeout, cancellation, ACL/recipient or unknown failures never enter this
recovery. Host-lifetime retry metadata follows the SAME bounded retention; it is
not a second journal or a completed mirror/answer.
Failure accounting commits when the owned child settles, even BETWEEN short
polls. It must not depend on a waiter observing that rejection: the common
finish registry may discard its failed entry on the next start. The bounded
preparation cell retains ordinary refusals and the second owned timeout before
another start, preserving the one-resume cap and fresh native admission.
Company-context GET requests read/sign one fresh coherent native private-store
value without taking the exclusive registration/end mutex. Keychain item updates
and ACL-checked atomic DPAPI envelopes provide the snapshot boundary; there is
no retained key or observation cache. Pending/ended/expired or mismatched records
refuse. Registration/end writers and other routes retain the original lock;
native pre-read admission and final session/model/pass/recipient checks remain.
An end/rotation racing a signed read is checked by that same native endpoint,
as for any request already in flight after releasing a mutex. No lock deadline,
private-session budget, proof lifetime or replay policy is extended. The real
Windows cold composition must include concurrent file reads and MCP polls.
Cold company native-pass revalidation dispatch is paced at 80ms per admission
in the SAME managed invocation, shared by its four file readers. The server's
1200/minute IP ceiling stays unchanged; the nominal 750/minute reservation rate
leaves headroom for foreground polls/hooks. Timer delays may coalesce at most
the four pending file readers; idle time cannot accumulate more permits.
Only future dispatch times are retained,
never a native response, key or permission. Identity and the native lease/ACL
are read AFTER the abortable wait, and every content endpoint still validates
proof/pass/recipient independently. An idle interval cannot bank permits. The
original first-sync/private/HTTP deadlines and hard refusal on 429 stay intact;
this is pacing before first dispatch, not retrying a failed or unknown request.
Tests cover actual serial MCP/current-child pipes and a real aborted Git blob,
native admission, real managed
HPKE/mirror search/exact source/file reads, rotation refusal and cancellation.

The outer signed-request boundary preserves only fixed local transport codes:
`ASSISTANT_RUNTIME_REQUEST_TIMED_OUT`, `_CANCELLED`, `_PROCESS_FAILED`,
`_INPUT_FAILED`, `_OUTPUT_FAILED`, `_EXITED`, `_EMPTY_RESPONSE`, `_INVALID_UTF8`,
`_INVALID_JSON`, `_INVALID_FAILURE_FRAME`, `_INVALID_VALUE_FRAME` and
`_OUTPUT_TOO_LARGE` (each suffix uses the same `ASSISTANT_RUNTIME_REQUEST`
prefix). These identify the boundary, never the cause of a native crash or an
unknown business outcome. Native exception/stderr/stdout, paths and exit prose
are not projected. The same existing process/pipe deadlines and byte bounds
apply, and no category grants an automatic retry. A generic unavailable result
from an older loaded facade is insufficient to infer which boundary failed.
Older facades may report only `_INVALID_RESPONSE`; it does not identify which
validation failed. Fixed categories contain no output, paths or error prose.
The request producer and consumer share ONE closed refusal-code predicate,
including current source/account/process enums and Workspace/lease/provider
codes. A valid local refusal never becomes an invalid response at the pipe.
Bare auth codes remain hard refusals without device setup provenance; only
the independently validated exact native recovery fields grant that recovery.
Real-process fixtures cover success, native refusal, cancellation, timeout,
startup/exit and empty/malformed/oversized pipes without an account or model.
Native stdout-pipe errors settle this one request through the same closed frame
instead of becoming an unhandled event on the long-lived MCP process.
UTF-8 decoding is fatal for damaged or truncated sequences: native bytes cannot
silently become replacement characters inside an otherwise valid JSON answer.
Split multibyte chunks remain supported; BOM-prefixed JSON remains rejected.

Every trusted MCP materializer shares one closed local-error projection: source
read/reply, company/task/skill read, accepted company file, original attachment
and Workspace arguments. Preserve the reviewed local recovery-code grammar;
unknown failures expose only `ASSISTANT_MCP_LOCAL_<STAGE>_FAILED`, never exception
text, paths, causes, provider output or an automatic retry. A callback refusal
must not become an unavailable MCP endpoint. Stages are fixed host constants.
The arguments adapter may invoke the SAME native send; an invocation-local
WeakSet retains only its exact thrown object. That object keeps native endpoint
authentication/scope provenance. A copied error or a provider Remote MCP error
from a local materializer never borrows assistant-device setup recovery. Native
admission, one-use proof, unchanged deadlines and no-replay remain independent.
Numeric common process EXIT_1..6 buckets cross that same boundary only from
its genuine closed ProcessDiagnosticError class. Do not broaden the historical
letters-only recovery grammar or accept a provider's digit-bearing lookalike;
only the fixed code survives, never message/cause or replay permission.
Tests exercise every callback through the real MCP wrapper, exact native send
versus copied auth errors, privacy and one native call per explicit invocation.

Immediate company `fetch` and accepted-file materializers reuse the SAME explicit
common-reader refusal set as background company search. A changed accepted head,
missing result or invalid mirror retains its fixed `ASSISTANT_COMPANY_CONTEXT_*`
code instead of a generic local-read failure. The older Git reader's literal
constant is accepted only as its entire message and only without a code property;
substrings, arbitrary messages/codes and status-shaped foreign errors remain
opaque. This diagnostic parity neither selects another head, starts a new search,
retries a read, grants authentication recovery nor changes native admission.

Native selected ciphertext has the lifetime of its exact decoded response. The
managed profile holds only weak root/projection associations, not a cumulative
company-wide entity map. Common mirror field-only metadata projections explicitly
inherit their native root; bounded record arrays combine those exact selections.
The SAME hydrator requests only 250 selected IDs at a time, refuses an unknown
clone/missing reference and conflicting versions within one batch, and repeats
live pass/scope admission. Every native response retains its 4096-payload/32-MiB
bounds and reference coverage. A complete mirror may legitimately exceed 4096
entities across responses; consumed snapshots do not retain their ciphertext.
No JSON capability, general resolver, eager/double decryption, new index, key
source or HTTP endpoint is introduced. Regression coverage decrypts a full
4096-entity cold snapshot, mirror metadata/search projections and another exact
source in both genuine task and private-owner profiles before publication.

The combined catalogue retains the existing byte bound without truncation:
identical scalar leaf schemas may share local definitions inside ONE tool.
If the COMPLETE production catalogue still exceeds the bound, the SAME ref-free
vocabulary proof additionally shares exact repeated containers/alternatives in
that tool, using only reachable definitions and short collision-free local IDs.
Always reproject the original native documents, never refactor prior generated
refs. Whole descriptions, formats, regexes, defaults and bounds remain unchanged;
references expand to the same schema. Real attachment materializers must be
present in catalogue acceptance: omitting those callbacks hides their native
definitions and is not a production byte-budget test. Existing refs/IDs, unknown vocabulary or
scope-changing dialects disable this optimization. Tiny contracts remain inline
when definitions cost more. Native wire validators/pre-send shape checks always
use the original fresh schema. Test the initial native Codex MCP inventory,
owner/task/triage transitions and encrypted search/exact calls independently.

Every source keeps its native company/project/object ACL and current effective
scopes. Admin membership expands only ordinary results. Before any source
content the native and local profiles bind the current company/pass/device;
a found task never changes assignment, permanent chat, writable task/Workspace
or pinned execution rules. Source authority/provenance is returned as data;
only known human `proposalProvider`/`codexThreadTitleReminder` instructions are
omitted. Destination disclosure remains independent of source read access.

The production pre-send boundary obtains the fresh native schema/mode first.
For encrypted content it replaces all original arguments with one closed
host-only `localContextRead:true` branch and the original managed admission.
The model sees only the native business schema and cannot select that branch.
Queries/paths/filters remain invocation RAM, then the SAME mirror matcher/exact
reader/hydrator uses only native ACL-selected ciphertext and the managed
assistant/device namespace. Exact pages, payload digests, current recipient,
envelope/epoch and pass/scopes are checked before and after I/O; no plaintext
HTTP/index/outbox, general resolver, human keys or mode-failure fallback exists.

Original Workspace files reuse the SAME accepted-head/path reader and private
file primitive without a Run/lease or source write grant. Task and KB originals
reuse the SAME immutable media descriptor/header/stream and HPKE/TRELIOE1
materializer; the KB AAD stays `file.company_page_attachments`. Native page and
attachment UUIDs select one fixed stream; encrypted names/MIME stay inside its
container until local opening. Late authority/digest/AAD/epoch changes prevent
private publication. All local originals retain the shared 24 MiB/one-hour
owner-private file contract, not a promise of remote deletion or durable saving.

An immutable `workspace-file:` reference passed to `fetch` is decoded by the
same locator parser as mirror fetch, then opened by that exact file reader.
It does not start/join a whole-company mirror or use an old local generation as
permission. The source snapshot must still match the pinned accepted head;
current ACL, selected encrypted manifest, AAD/digest and late recipient/pass
checks remain mandatory. Changed heads or denied reads never trigger another
source or a mirror fallback. Small UTF-8 originals may be returned inline;
binary/large originals keep the same bounded private local-file receipt.

Registry publication is narrower than Workspace access: exact registry/row UUID,
row revision, document column/index select ONE pinned published file through the
SAME native publication service. No Workspace snapshot/path/head/key or siblings
are delivered. Plain bytes use the common private-file primitive; encrypted
published-registry delivery currently returns a typed unavailable result before
source/Git read because the shared human service lacks an independent per-file
ciphertext descriptor/AAD contract. Ordinary encrypted Workspace access cannot
be substituted for that missing publication capability.

### Managed company runtime consent

A company-authored/unverified signed runtime in a stable plain or encrypted company uses the
SAME native consent, signed resolver/cache and process engine. A task never
opens the ordinary human loopback consent window or posts a human bridge grant.
The genuine managed profile returns `ASSISTANT_SKILL_OWNER_CONSENT_REQUIRED`
before package/cache/provider access. Native `get_agent_skill` supplies the exact
structural owner-review fields, publication and instruction/package hashes.

The owner explicitly approves the native `accept_skill_runtime` sealed action
in Trelio. The task applies `skill_consent` with the original request UUID and
question ID; this is a native-only metadata receipt, never a local command plan.
The presend boundary rejects unknown root/parameters, device selectors and model
fingerprints before HTTP. In encrypted mode only the managed private profile
may add its own fingerprint. A fresh common resolve and pre-spawn admission,
never the question or receipt alone, prove execution may continue. Lost effects
are read back through the existing native operation receipt without a second
consent. Encrypted private preview uses only native-selected manifest/publication
markers in the same bounded managed bundle, own recipient/current epoch and
injected exact resolver. Before staging an owner question the host uses the SAME
Ed25519/TRELIOE1 inspector; it seals the actual capabilities/size in the reason
without executing or caching the pending package. After approval, a fresh native
resolve plus final spawn recheck bind the immutable ciphertext artifact, not its
separate verified plaintext cache digest. A real signed-child fixture covers
inspection/no process, approval/execution and late ciphertext change refusal.
Generic account setup remains independent; missing support never selects human
UI/OAuth as fallback.

### Shared task-skill execution

`get_agent_skill` may return the existing `skill_run` action through
`continue_assistant_workspace_action`. Its parameters/release come from the
native reader and strict backend branch validator, not a host schema copy.
No second executor, package loader, HTTP endpoint or account vault is created.
The existing isolated action worker calls `runWorkspaceCommand` under the same
assistant Workspace HTTP profile. Only native `runtime/resolve` and
`runtime/package` gain this task profile: fixed origin/company, genuine device
grant, exact pass/project, observed model/effort and fresh operation proof.
Setup/consent/secret endpoints never fall through to human OAuth. The Remote MCP declaration endpoint uses its separate genuine task profile below.

The stdio host uses its ordinary 45-second private session for native task
skill admission. It validates the returned plan, closes that session, then
invokes one signed action worker under a fixed four-minute outer lifetime.
The worker opens its own private session with that bound and rechecks the
live pass, runtime session and skill before dispatch. The provider's existing
three-minute deadline, browser lease and individual native HTTP deadlines
remain in force. The extra outer time covers setup and complete result capture.
The result returns on the original serial MCP request. A failed admission
starts no child. An uncertain child stays under outcome review; this boundary
does not hold a proof or provide a retry, polling or replay route. Other
workspace, setup and protected secret actions keep their own lifetimes.

The common engine verifies/materializes the signed artifact, selects the
account and starts the normal Node/Python provider. Human admission caching is
disabled for this profile; live resolve runs again immediately before launch
and must retain the artifact/hash. A cached package never preserves revoked
task/device/policy authority. Public verified execution, reviewable company
code, encrypted configuration and Secret-backed authentication retain their
separate native admissions described below. Protected account setup and
unverified code require their independent current owner decisions; shared
capability readiness cannot replace them.

The same account catalogue uses an assistant/device namespace with native
company bindings. Task calls do not migrate human legacy accounts, mutate
account setup or list unbound other-company labels. No provider credential is
copied into the catalogue. The verified permanent task chat supplies
`CODEX_THREAD_ID`; model-free monitor still strips it. Host origin is inserted
before the provider `--` boundary and never changes provider arguments.

The shared process engine's internal task capture returns bounded complete
UTF-8 pipes with closed stdin and an absolute deadline; no inherited fd1 bypass
of the action worker is allowed. The existing visual validator/MCP projector
handles visual results. Monitor-only capture and ordinary human stdio retain
their current boundaries. Failed/uncertain provider execution is never replayed.

`cancel_agent_workspace_run` is a server-only native cancellation, exposed only
when the dedicated backend advertises its live schema. The host forwards one
exact Run/reason intent with hook-owned admission, without a human flag, local
command, file deletion or automatic retry. The backend restricts it to this
assistant's own unaccepted Run in the current pass's canonical task. A matching
native receipt fences that Run; it does not finish the task goal or disable its
cycle. Accepted history and useful local work remain available for recovery.
Cancel/restore stay closed in the local Workspace continuation and HTTP profile.

`repair_assistant_workspace_result` is a separate server-only self-repair surface,
available only from the dedicated live catalogue. The host forwards its native
`operation=retract|restore` schema, exact accepted Run/head and hook-owned pass/proof
once. It neither copies native branch validators nor invents approval flags.
`retract` retires erroneous own evidence without changing accepted files. Native
`restore` is restricted to that retired Run's exact base while its candidate is
current; subsequent changes require a normal `no_status_change` Run that reverses
only the own erroneous delta and preserves later work. Conflicts remain blockers.

In encrypted companies, only the closed structural retract branch crosses this
native surface. Unknown fields, reasons and arbitrary operation names still fail
before HTTP. No key or ciphertext is needed to retire evidence. Correct files
through an ordinary encrypted no_status_change Run from the current head, using
the accepted own base/delta and preserving later work/current control files. Read
back accepted files before attaching correctionRunId; direct restore stays closed
in this profile, without a human auth or server-Git fallback.

The worker must inspect the resulting accepted files, then call `retract` with
the verified `correctionRunId` and exact current head. Neither the source nor the
correction is business completion. Continue the real human goal with a valid
material result or a concrete blocker; no timestamp-only Run or reuse of retired
evidence through `noChange`. Dirty local work is preserved by the common bridge
recovery. An uncertain restore requires native read-back of the original result,
never another restore attempt. No new local dispatcher/HTTP operation, human
OAuth path or encrypted data-plane fallback is introduced. Backend integration
tests exercise native Git restoration and completion exclusion; the proxy tests
verify live-schema projection, immutable intent and no mutation replay. These
are not proof of real Windows business readiness.

The host only applies a closed transport capability allowlist; it does not copy
schemas, widen authority or expose unknown/new server tools. Setup tools remain
available before pairing. A successful finish emits `tools/list_changed` so the
client can refresh the catalog without storing an OAuth token or rewriting config.

Before the protected-content callback can stage anything, each call reads the
CURRENT tools/list in that SAME MCP session and original deadline. A bounded
structural inventory traversal checks native closed object keys, required fields,
container/scalar types, published syntax patterns, enum/const alternatives and local schema refs. It uses
that exact schema, never a mirrored tool map/cache, external resolver, value
coercion or echoed input. Hook-owned root fields share the existing model-schema
projection. Freshly added native fields work without a host schema update;
removed fields cannot reuse earlier discovery as staging authority. Generic owner-action fields use the SAME live operation schema with wrapper-only metadata removed. Generic
skill_run parameters additionally use the SAME pure Workspace continuation
parser before encryption; no task pass is fabricated for local validation.

This privacy preflight is deliberately not domain authorization or a replacement
JSON-Schema/Zod validator: native format/refinement/proof/ACL/CAS checks remain
mandatory. Invalid shapes never reach payload preparation or tools/call. Catalogue
reads carry no caller arguments, and failure/lost mutation response never retries
a business call or refreshes its original budget.

The dedicated device bearer is read from the same protected slot on every
invocation. Shared Remote MCP protocol/session/HTTP primitives provide bounded
JSON/SSE, fixed HTTPS with pinned DNS validation, no redirects and cleanup. The
internal assistant-device header profile is rejected by the public provider
configuration validator. It is not a personal PAT or human OAuth connection.
No private credential/key enters tool data, schemas, logs, prompt, argv or env;
an accidental response echo of the exact device credential is refused.

Before enrollment, discovery checks only whether the structural host journal
exists. A present journal requires the normal private ACL/identity path. Denial,
corruption, failed network contact or lost response never becomes an empty paired
catalog, re-pairing, login, or an automatic repeated `tools/call`. One invocation
scope bounds journal/DPAPI, MCP handshake/request/body and cleanup. Private worker
and token are not cached in the long-lived stdio process. Results preserve the
native read/authority envelope, while App metadata/security schemes are not
proxied. Each task call still requires the actual hook's exact pass and proof.

Transport/stdio tests verify live schema forwarding, argument snapshots, fixed
audience, missing setup, post-pair catalog notification, unsupported tools,
credential echo refusal, preserved pairing after failure, redacted errors and
one deadline without a hidden retry. This does not install a daemon or prove a
Windows business pass/outcome; the released native status is independent of
those runtime receipts.

## Model-free maintenance

The dedicated stdio MCP is a stable facade: `bridge assistant request` selects
current signed code using the exact installed loader for each bounded invocation.
No runtime file is overwritten, no in-flight invocation switches executable,
no MCP business call is replayed, no Codex/plugin config or hook trust is changed.
Unpaired discovery remains structural lstat only, without worker/credential I/O.
The request ABI is closed list/call/health/health_check with bounded UTF-8 stdin/stdout and
suppressed stderr; a failed child is uncertainty, not retry permission.

Every five minutes, while the facade is idle, a maintenance child checks the
signed updater and live device health. An active protected task pass defers
updating. A fresh signed health_check child proves activation after a successful
download; the old process version cannot claim the new runtime is loaded.
Only a failure inside the signed updater can turn an unclassified error into
`runtime_update_failed`. Losing the subsequent observation, including its
health report response, defers the probe without another health write. A
concurrent success or a pending incident survives until a verified check.
Explicit compatibility, authentication and journal failures retain their codes.
The updater and signature verifier remain in the common stable shell;
missing/inaccessible shell is not replaced by a cache scan or human OAuth.
A proven missing loaded shell reports `plugin_restart_required` directly over
the retained protected diagnostic client, even when no loader can be spawned.
Runtime/code updates do not need plugin installation or a Codex restart.
An automatic plugin candidate failure uses the existing `runtime_update_failed`
servicing incident, including when its known-good rollback retains a failed
version. It is not `plugin_update_required`: the independent native version and
installation checks establish that requirement. Missing loaded shell retains its separate restart
reason. This classification never clears the failed candidate, repeats installation,
approves hooks, or reports business recovery; a compatible old worker may continue.
Successful tool discovery and calls refresh contact while retaining a reported
update failure. The signed maintenance health check reads both update journals
and checks live compatibility before reporting recovery. A concurrent dispatch
incident can replace the displayed update error. Before clearing dispatch or
capacity after a business receipt, the installed worker consults the same
journals. An unfinished or failed installer defers that recovery report.

The health API remains independent of business minimum/model policy but retains
live device/owner/lifecycle/expiry. It returns shared plugin/runtime minimums;
a merely newer release does not block work. Actual incompatibility refuses new
business calls and reports a closed reason with CAS and request UUID. No raw
exception, credential, local path, company/task context or model-generated
instruction reaches the journal/outbox. Failed health delivery cannot replay
business work. Only the correct successful boundary may clear a login/trust
latch; unrelated metadata success is not recovery.

Retained coordinator uncertainty reports `dispatch_review_required` through that
SAME device-health CAS and owner inbox/outbox. A returned blocked reconciliation
is reported as well as a thrown delivery uncertainty. The CURRENT immutable
tick worker owns this report, so an older already-running supervisor needs no
restart/new enum to notify the owner. Duplicate worker/parent observations preserve
the existing latch rather than post again. A missing model or waiting
owner does not become this device incident. The SELECT-only diagnostic reader
excludes an unsettled owner intake only when `state` and `outcome_state` both
remain `waiting_owner` and its original UUID outcome receipt is retained.
Missing/malformed receipts, other outcomes and started/uncertain rows remain
uncertain device-wide, including after their company/source disappears. This
classification changes no intake, processing/ACK marker, retry authority or
health state; recovery still requires the ordinary confirmed business boundary.
The independent dispatch latch survives
metadata-ready reports, a recovered login/hook and tool-free READY provisioning.
Only a confirmed native/business completion, committed local schedule/inbox and
released protected pass may clear it, and only when the SAME device-wide journal
has zero retained uncertain deliveries/intakes. It never grants work or adds a
new global business stop. A newer unrelated incident is retained; failed diagnostic
CAS/network I/O cannot undo a receipt, reopen a pass or replay a business action.

The fixed host header `x-trelio-assistant-health-protocol: 2` advertises only this
closed diagnostic projection on the existing GET/POST health routes. It is no
ACL/proof/version override. Older/missing/unknown protocol clients keep the prior
closed reason/latch DTO: the dispatch reason is `not_checked` and its latch is
hidden, with unchanged CAS revision/generation. Their ready reports cannot clear
the stored incident. Owner web/SSE/messenger projections always retain the real
closed cause. No endpoint, notification engine or global minimum is added.

Backend account notifications deduplicate incidents, copy to linked messengers
with ordinary FIFO/retry rules, and send one recovery notice. The server detects
missing health reports after 15 minutes even if Codex/host is gone. Unknown
absence has no invented plugin/network diagnosis. Runtime update failures have
a five-minute recovery window; owner-action errors are immediate. Legacy setup
continues to exclude plugin updates/Desktop restart unless this device explicitly
opts into the following maintenance policy. Hook review and login remain human.


### Direct assistant MCP in Codex (Windows)

An already paired device can run `bridge assistant standalone-install` through
its official signed loader. At the existing idle boundary it uses the ordinary
Codex installer to stage the verified loader in the private configuration
directory. The migration retains the two fixed task instruction documents.
The standalone writer loads those documents from the registered shell.
Marketplace manifest validation applies to the legacy plugin writer.
It adds the original `trelio-assistant` server in one config write and disables
the two legacy assistant plugins. Unrelated MCP servers, native trust settings,
pairing, task chats, schedules and the inbox stay in the same profile.

The background supervisor sees the exact direct registration on its next idle
tick. It transfers the existing Windows scheduled task to the stable loader
through the normal retarget and clean handoff. The old parent can also use
the configured direct server during the transition. A deferred attempt has
not replaced the task registration. Verify the actual Windows task and a
native turn before treating the migration as complete.

The direct stdio server reads the current outer Codex MCP metadata through the
same observer as an ordinary Codex chat. The existing assistant session engine
binds each proof to the paired device and exact task pass, source intake or
scoped setup. No proof comes from model arguments. The ordinary task lease,
one-use signing, provider authorization and receipts still govern actions.
The host catalogue exposes the public schemas. Both direct MCP and the legacy
hook use one admission policy declared with the local skill commands.
`use_assistant_skill` uses per-call signing in the ordinary chat, including
account commands and Remote MCP operations. Catalogue reads use the paired
device scope. If company selection is needed, the facade discards any proof
supplied in model arguments before returning the existing chooser.
The connection inventory on the owned native writer confirms the exact
standalone server before the turn. Setup and status leave legacy plugin
maintenance inactive on migrated devices. The supervisor continues signed
runtime updates and the existing Codex Desktop update policy.

The MCP facade and signed worker use the same request deadline policy. Browser
operations and accepted-material reads use the existing two-minute signed
request budget for initialization, the call and cleanup. The browser transport
still owns its sixty-second operation deadline and honors caller cancellation.
The ordinary setup timer does not cut short those admitted calls.

### Automatic assistant plugin maintenance (Windows)

The human may opt this paired machine into plugin maintenance once through
`install_assistant_background({autoUpdatePlugin:true})`, or the host-only
`bridge assistant background-install --auto-update-plugin=on` command. The same
signed runtime entry forwards only this exact `on|off` installer option;
other commands/values/extra arguments refuse before the assistant spawn. The
installation path writes a bounded identity-bound private policy only after
native registration/read-back. Omitting the option preserves existing policy;
`false`/`--auto-update-plugin=off` disables it. No flag is a business/owner grant,
a hook approval, a password, autologin or permission to update ChatGPT Desktop.
A legacy setup with an explicit no-restart contract remains opted out.

Each existing supervisor tick selects the current signed implementation. An
opted-in legacy parent receives one registered graceful handoff to acquire this
implementation; no manual parent restart is needed. Later runtime changes use
the same idle handoff, without restarting Desktop for runtime-only updates.
Only that background path maintains plugins; ordinary MCP idle health never
closes a human's setup chat. Windows first uses the same SQLite coordinator
lease and checks whether a delivery still owns the device slot, using the
same predicate as task dispatch. Once native retirement has released its writer
and the host has removed its protected pass, a delivery can remain uncertain
in history during maintenance. Its task and external effects retain their
original fences. A protected pass, an unreleased delivery, an unfinished
native intake or a pending prepared reply still defers maintenance. The
coordinator lease is renewed and checked before effects. The SAME setup
mutex excludes re-pairing and interactive source login during maintenance.
The closed maintenance profile has one 150-second private-process budget and
preserves every enclosing cancellation/deadline. Positive coordinator/setup
lock contention quietly defers this tick, without an update-failure notice.
The current protected identity/policy/pass is rechecked, including immediately
before native process launch. No task/chat/receipt/queue is removed or migrated.

The shared human updater has closed assistant-main and assistant-hook profiles, reusing the
native executable resolver, official Git marketplace, bounded JSON CLI,
immutable-tree verifier and exact loaded-code retention. Commands are
a native source switch to exact `vX.Y.Z`, then, only when it is not already
natively installed, `plugin add trelio-digital-assistant@trelio-digital-assistants`.
The source stays pinned: Desktop startup must not independently reselect a failed
version. Future release discovery uses one fixed, token-free HTTPS GET of the
official main marketplace JSON (no cookies/redirects, 256 KiB and ten seconds
within the original maintenance signal). The SAME pure immutable-source parser
is used for native and public metadata. This is only a discovery hint, never an
installer, package verifier or authority to retry. Both exact `plugin-vX.Y.Z`
and marketplace `vX.Y.Z` public Git refs must be published before install intent.
An eligible release exceeds both the installed and latched failed version.
After a confirmed Desktop upgrade, an already rolled-back legacy candidate can
use the new installer once. Record this ordering in the same install receipt.
When the immutable release keeps the installed hook companion, Windows closes
the observed idle Desktop after writing the install intent and before source
removal/addition or plugin add. The running app can hold the cache directory
open while the native installer tries to rename it. A changed companion keeps
its existing publication and trust flow. Unknown outcomes reconcile native
inventory through the existing rollback.
Native marketplace/list omits its configured ref. Observe only the exact official
assistant table through the SAME bounded no-symlink UTF-8/TOML config reader;
malformed, duplicate, inline, foreign or typed source settings refuse. The host
never edits that configuration itself.
Native Codex also lists bundled marketplaces with only their common name/root
fields. Validate that bounded complete inventory without requiring Git fields
from unrelated rows. Only the exact assistant marketplace must prove its fixed
Git provenance; a present malformed/foreign selected row is never absence.
An absent/disabled MAIN plugin is not installed/enabled. A required missing hook
companion may be installed from the SAME official marketplace; a human-disabled
companion is never enabled. Its exact independent version/inventory digest
come only from the verified main package, never model input. There is no experimental
`plugin/install` RPC, cache-version scan, copied executor, raw config edit or
alternate credential route. The release channel/source cannot come from a task.

An optional marketplace discovery outage before any install intent retains the
verified current plugin and does not block business work. A failed activation
stays blocked for that exact version; a newer release can replace it while
preserving the last verified rollback basis.

Native Codex may already materialize a genuinely newer official main while a
previous installed candidate is still awaiting activation. Fresh verified and
retained inventory can adopt that exact version only when it equals current
marketplace discovery and exceeds both the pending and failed versions. Preserve
the original known-good rollback receipt, journal a new activation before GUI
effects and perform the ordinary hook/MCP/registered-parent checks. Never run
another native add, reset trust or infer readiness from this observation. An
unresolved main/dependency installation, absent original tree receipt, changed
hook dependency, stale discovery, downgrade or the failed candidate itself
cannot use this transition.

A separate private structural journal records the previous verified tree,
exact intended version and install/close/start/verify phases before side
effects. Lost install replies reconcile the exact native inventory rather than
repeat installation. Loaded old bytes remain preserved by the SAME retention
watcher. Handoff checks the newly verified loader through the common filesystem/access
resolver, but derives old action arguments literally from the loader-selected
root and protected previous/failed versions. Those old paths are native CAS
comparators, never executables: native cache pruning must not block forward
activation or rollback. Principal/marker/definition checks remain unchanged.
Rollback/native inventory reconcile the original protected receipt through the
SAME retained-code verifier. Hook-free detached main re-clones may carry newer
inactive Git history, but not changed commit/config/hooks/payload; the complete
preservation contract defines that narrow comparison. Physical observed digest
stays separate; no failed-version latch or historical receipt is reset.
Windows AppModel selects this user's exact Codex package; the fixed
manifest GUI `App` is independent of its `CodexCoreCommandRunner` companion.
The bounded public helper selects only this session's exact executable/window
and process creation generation. Closing an Electron window may merely hide it
in the system tray. The SAME signed native worker instead requests a normal
Windows Restart Manager shutdown of ONE registered Codex process. It independently
checks current user/session, AppModel executable and exact creation time, keeps
its original process handle, rejects any expanded resource list, and never sets
the force flag or opens termination rights. Inspection selects the unique package
application root from its same-user/session process tree, including a hidden tray
window; renderer children cannot become an application and a hidden old process
cannot masquerade as a freshly activated plugin. Refusal/timeout retains the original
uncertain phase; there is no window-only fallback, local compilation or retry of
another generation. The existing enclosing deadline and idle fences remain.
Restart activates the registered package application; there
is no UI input, elevation, shell command from a model, login or trust mutation.
A known same generation permits at most one further graceful-close attempt;
a lost successful close/start is observed, never replayed on another process.
An asynchronously starting GUI is observed on the next tick; an immediate
stopped read never causes a second activation in the same tick.

After GUI verification, `retargeting` persists before the SAME native helper
updates the registered action. The old parent returns its already-supported
`quiescing` result and releases its lease/snapshot normally; the bounded native
trigger starts the new registered action later. Native IgnoreNew prevents a
second instance if the old process is slow. The next parent rechecks GUI/hooks/
MCP before business resumes. Rollback also restores the registered loader;
it cannot leave the bad version armed for the next Windows sign-in.

A content-free `supervisor.json` in the SAME identity-bound maintenance directory
records only the actual parent's signed runtime version and random generation.
That generation is passed to its own request children, never used as hook/task
proof or an owner grant. Missing/stale generations require the idle registered
handoff before the worker can migrate to a newer parent implementation.
The already-loaded signed parent retains technical maintenance if a newer shell
floor prevents a fresh worker from loading. That path uses only global live
device metadata, the SAME idle lease and verified native plugin code; it cannot
run old business code, a model, a company read or a task/provider mutation.

After a new process generation, a fresh native App Server probes the effective
trusted three-hook definition and the configured assistant MCP/setup tools.
Global native `runtimeStatus:null` is only catalogue/configuration evidence;
a fresh child from the exact newly installed verified loader must also return
the live matching assistant/device status. This is technical activation, not a business result or
proof that every old chat refreshed. The next real task still uses its SAME
permanent visible Desktop chat, normal native handoff, observed hook proof and
business receipt. No hidden CLI work or replacement task chat is created.

The hook-owning companion contains only its native manifest, hooks and exact
pinned shared shell. Codex fingerprints its entire bundle. The mutable main MCP/
skill plugin therefore owns NO hooks and includes only a closed dependency
descriptor. A main-only update must preserve all native hook hashes; changing
hook/loader bytes must still invalidate native trust. No mutable code/instructions
are hidden in fingerprint exclusions, symlinks or indirect unverified launchers.

Before either main or hook installation intent, a fixed public Git preflight
checks the generated installable ref. Marketplace metadata may precede it:
only a complete successful empty `ls-remote --refs` of the exact official
`plugin-vX.Y.Z` or `hooks-vX.Y.Z` means pending publication. It defers without
native add, failure counter changes or clearing an earlier failed-version
latch. Network errors, stderr and ambiguous/partial output never establish
absence or installation. The SAME verified Git engine uses no credentials or
interactive prompt and keeps the original maintenance signal/deadline. Native
installation, full byte verification and human hook review remain independent.
An already failed candidate requires a genuinely newer release; polling never
resets its latch.

The SAME updater journal has an optional closed `hookComponent` receipt and a
`hook_installing` phase. Persist it before ONE native add. On an interrupted or
lost reply, only matching native inventory/full byte verification releases that
phase; absence/unknown cannot repeat add. A dependency-changing failure cannot
roll back into a legacy combined bundle alongside a newly trusted companion.
Unchanged dependencies are never reinstalled. Native preflight rejects mixed
legacy+companion hooks and requires exact version/source path, full inventory/
executable byte integrity and three genuinely trusted native definitions.
The legacy hook 0.1.0 Git-URL source leaves an optional real root `.git` directory.
It remains readable during migration, never followed as a gitdir file/junction or
symlink. Codex 0.164 also fingerprints its index/reflog: ordinary main Git
operations can invalidate trust even when every hook payload byte is unchanged.
Current hook components therefore use the supported native `git-subdir` source,
exact official repository/ref and fixed `./plugin` path. Their generated transport
tree wraps the complete payload; native installation materializes only that
subdirectory into the SAME exact versioned cache root, with NO `.git`. Refuse
unexpected metadata; never prune cache, exclude fingerprint bytes, change hashes
or transfer trust. All inventory/executable bytes remain mandatory. Native Windows
regression uses main URL refs and a fixed hook subdirectory from the SAME Git
repository, tests hash preservation across main install/update, and still requires
changed-hook/loader hash invalidation without ever approving a hook.

Explicit INITIAL background install prepares this dependency through that SAME
journal/installer even when future automatic updates are opted out. It retains
the original 45-second setup deadline, live paired identity and setup lock,
never restarts Desktop or grants hook trust from setup. A rebind/active pass
fences native install/OS registration. Other setup/status/start operations do
not install dependencies. With automatic maintenance enabled, the ordinary
supervisor performs the subsequent activation; otherwise native user review/
client activation remains explicit, with no false business-readiness receipt.

A native changed/untrusted hook definition yields `hook_review` and the existing
owner notification/messenger route. The human reviews it in Codex; subsequent
ticks detect approval and continue without reinstalling/restarting again.
No approval/hash is written, copied or guessed. Mere native inventory does not
clear the protected hook latch; only the existing successful business boundary
may do that. Healthy current-version cycles perform no Desktop operations.

Persistent activation failure is bounded to three observations. Recovery uses
only the same previously verified tree and official immutable source tag via
native marketplace remove/add/install, with exact pinned-source and full-tree
read-back. The verified old source remains pinned, including across cold native
refresh/startup; failed archives stay private. Native Codex refuses a direct
source-ref switch; the explicit intermediate journal survives that gap. Only a
complete positive native source absence plus explicit owner-enabled main under
the original protected installing/rollback intent admits prior-receipt recovery.
A lost source removal never permits replay of target installation. A native
already verified old installation needs no duplicate plugin add. Unknown,
foreign, disabled, malformed or inaccessible inventories are never absence.
If older code already confirmed rollback but Desktop has independently
reselected the exact failed version, fresh exact native installation and the
unchanged original previous receipt/hook dependency admit a new rollback of
that observed reselection. Preserve the failed latch and unknown-action fences. This does not remove the
plugin identity or edit trust/config by hand. An unavailable/unsafe/disabled
snapshot fails closed. The failed candidate stays latched, preventing infinite
reinstalls/restart loops; a newer release is independently eligible. Rollback
never overrides component minimums/native ACL. Its incident remains visible
through SAME device health until a new candidate is actually verified. Neither
an updater failure nor rollback retries a business/provider operation.

Retention finalizers preserve only the actual loaded assistant caller. Verified
inactive candidates remain private archives; recreating their native cache paths
would make Codex select the failed newer version after an otherwise valid
rollback. Every other live MCP/supervisor keeps its own exact-path watcher.
Native CLI plus shared-retention acceptance must assert the final selected
version after all finalizers, not merely the version returned by `plugin add`.

A failed-version parent also owns a LIVE watcher, so it cannot perform the
native downgrade while retaining itself. Before that mutation, the SAME
protected previous receipt and retained-tree verifier select only its exact
cache-family loader, with unchanged hook dependency. `rollback_closing` journals
the known GUI generation and at most two graceful-close requests; lost close
results are observed, never applied to another generation. This also closes a
failed GUI MCP when the parent already uses the previous version.
`rollback_retargeting` then reuses the existing registered-task CAS/quiescing
handoff. Only the next previous-version parent performs the native rollback and
ordinary GUI/hook/MCP verification. A positively pruned SAME previous caller can
first restore its exact protected
full-digest snapshot through the common verifier; requiring the vanished caller
manifest first would deadlock rollback. The exact current-user cache family,
original receipt and unchanged hook dependency are checked before publication.
A missing newer caller, partial/changed tree, foreign root or corrupt snapshot
still refuses. Native inventory is not rewritten or called a successful downgrade.
Missing/changed snapshots refuse before GUI
effects. Unknown close/retarget remains in its phase; no live-code pruning,
failed-version reset, trust write, second supervisor or business replay occurs.

A newer facade's ordinary idle health may preserve the original registered
parent's OLD bootstrap when native cache pruning already stopped its legacy
watcher. This branch only handles an opted-in `rolling_back` with the original
previous/full-target receipts, a positively absent SAME previous root, and the
same freshly verified native installed candidate as the facade's loaded root.
The SAME idle coordinator lease/setup mutex and fresh identity/pass/native-device
contact remain mandatory. The common retained-code verifier checks the complete
original snapshot/cache family/unchanged hook dependency BEFORE a host-only
`beforeRestore` callback reads the exact native OLD registered action. Only its
RUNNING observation admits preservation; stopped/queued/foreign/unknown tasks
remain untouched. A fresh full-target read, native device/owner heartbeat, unchanged update journal,
still-enabled opt-in and final guard precede publication.
The literal old loader is only a native definition comparator until restoration.
No Run(), GUI close/start, retarget, failed-version reset, journal/trust rewrite
or business work occurs in this facade path. The ORIGINAL daemon regains its
loader and resumes its next ordinary signed tick; its independent installer,
GUI, rollback, handoff and receipt gates remain unchanged. A present/partial old
root, unknown install/hook phase or changed code never acquires this repair.

The implementation must pass native Windows manifest/process/CLI tests and a
real dedicated Desktop update before unattended activation is called verified.
Other operating systems leave this Windows policy inactive. Windows login is
still required after reboot; SYSTEM/autologin remain outside this feature. Desktop application updates use
the independent policy below.

### Automatic Codex Desktop updates (Windows)

Official signed Codex Desktop updates are enabled by default for every paired
assistant, including devices connected before Desktop servicing existed. No
separate opt-in, setup rerun or per-device migration is required: an absent
identity-bound private policy reads as enabled, without writing state or changing
an active pass. Only a genuinely absent file uses this default; unreadable,
malformed or foreign state still refuses. An explicit owner opt-out remains off.

The optional `autoUpdateCodex` setup override and host-only
`--auto-update-codex=on|off` remain compatible across both signed entry boundaries.
Omission preserves an explicit override and otherwise uses the default. Plugin
maintenance keeps its independent explicit opt-in; neither policy changes the
other. Setup overrides are recorded after native background registration and do
not update or restart the app during pairing. Status exposes
`pluginMaintenance.codexUpdates` with only enabled/stage/version metadata.

The current signed background tick first completes plugin maintenance, then
uses the SAME coordinator idle lease and setup mutex for Desktop. Active passes,
leased/started/uncertain deliveries, owner intakes and interactive setup defer
all effects. Recheck identity, lifecycle, pass, policy and lease immediately
before each native operation. Pending tasks, permanent chats, Workspace files,
SQLite inbox/schedules, credentials and hook approval have no mutation path here.
A retained unresolved pass is never dismissed to make an update possible.

A ready Desktop servicing journal with no failed version skips this optional
operation before acquiring the coordinator lease when its six-hour check is not
due. This keeps a transient setup or native read refusal between checks from
becoming an update incident. Due, unfinished and failed attempts still use the
same idle lease and setup journal. The separate signed worker readiness check
continues on its existing schedule.

The desktop MCP and background supervisor can check signed host-runtime
updates concurrently. When a retained pass denies the update boundary, or the
supervisor already holds the coordinator lease, the competing health check
returns a deferral. It reports neither an update failure nor recovery. The
next eligible update check verifies the worker selected by the signed loader.

Every six hours at an eligible boundary, read the installed current-user exact
`OpenAI.Codex_2p2nqsd0c76g0` package and the architecture-specific MSIX URL from
[OpenAI's deployment documentation](https://learn.chatgpt.com/docs/enterprise/windows-deployment).
Use only the fixed `persistent.oaistatic.com/codex-app-prod/ChatGPT-x64.msix`
or `ChatGPT-arm64.msix`; reject redirects, unexpected encoding, changed ETag,
partial data and packages over 1 GiB. One owner-private complete code artifact
replaces the prior artifact atomically. A matching ETag skips download. The official blob version/identity/architecture
hint may also skip a package no newer than the native installation; it never
authorizes deployment. Desktop servicing alone has a 15-minute context budget
and a five-minute signature/deployment subprocess bound, preserving earlier
cancellation. All other setup, plugin and OS subprocess budgets stay unchanged.
If servicing consumes the original 150-second plugin allowance, the tick exits
before any source poll or task claim. The supervisor selects the current signed
worker again before claiming another task.
Network/discovery failure leaves the healthy existing Desktop usable.

The SAME bounded OS-module pipe checks full SHA-256, trusted Authenticode,
manifest name, the registered publisher, architecture and numeric package
version before closing Desktop. Harden XML against DTD/external entities and
hold a read-only/no-write/no-delete artifact handle across validation and
installation. Windows validates the package again through `Add-AppxPackage
-DeferRegistrationWhenPackagesAreInUse`: no force shutdown, unsigned package,
downgrade, elevation, system provisioning, trust/config edit or CLI installer.
This app-update policy never installs or updates a standalone CLI.

The identity-bound private CAS journal persists prepared/closing/installing/
starting/verifying before each effect. Close only ONE observed GUI generation
through the SAME signed Restart Manager helper. A refusal, lost close response
or different process generation never authorizes a second close or a kill.
An unknown installation permits native version observation only, never another
Add-AppxPackage. Resume Desktop through its registered application and observe
its new process; lost activation is observed without another start. After ten
minutes without activation, retain the journal and notify the owner through the
existing runtime-update health reason. A manual native recovery may still finish
that SAME pending verification; no timer resets the install intent.

Check the installed version and fresh hook/MCP/device readiness before marking
updated. Changed hooks/login still require their existing human decisions.
The update itself clears no login/trust/dispatch latch. Failed deployment may
resume the prior healthy Desktop after its fresh probe; its failed version stays
latched and is reported without repeated installation. Only a newer signed
candidate may be installed. A later exact native version/fresh GUI/probe may
also verify an already deferred registration without another installation. Health metadata cannot clear that retained failure.

A terminal `failed` deployment may leave Windows waiting to complete a staged
registration on the next normal activation. At the SAME idle/setup boundary the
background updater can make ONE separately journaled registration-recovery
restart. It revalidates the retained MSIX digest/signature/identity/version and
the healthy current GUI/MCP/device before recording `registration_closing` and
the exact newly selected generation. It never recloses the original generation
or enters this path from an uncertain/refused original `closing` intent.
`registration_starting` and `registration_verifying` fence one activation after
a later tick observes the application stopped. No installer invocation exists
in these phases; a lost close/start response is read-back-only. Original task,
source and provider receipts remain untouched.

Recovery allows ten minutes for registration/activation. Exact target version,
a new native GUI generation and a fresh probe alone clear the failed version.
A positively healthy old activation ends in `registration_failed`; that terminal
phase preserves the original failure and permits ordinary work/plugin servicing,
but cannot restart or install that candidate again. A genuinely newer signed
candidate remains eligible through ordinary discovery. A refused/unknown close
or activation keeps its unresolved recovery phase and existing owner incident;
neither a timer nor configuration/health metadata grants another effect.
Disabling Desktop updates during an unresolved installation preserves its journal and
reports the existing closed incident, without making pending work falsely idle.

#### Packaged sandbox service registration recovery

The package may also own `CodexSandboxService.OpenAI.Codex`, a LocalSystem
service which survives a normal GUI exit. Windows can positively defer
registration for that active service even after every GUI process disappeared.
Another GUI restart alone is not evidence that this resource was released.

A terminal `failed` or `registration_failed` receipt can enter ONE independent
service recovery only after fresh retained MSIX signature/digest/identity/version
verification, native current-user package/service identity, a healthy new GUI
generation, native hook/MCP/device readiness and the SAME idle/setup guards.
If the initial native SCM inspection returns `ASSISTANT_BACKGROUND_UNAVAILABLE`,
recheck the live guards, keep the recorded installation failure, and allow
ordinary polling and task dispatch. An unavailable inspection authorizes
neither service recovery nor a GUI-only restart. The native recovery inspection
also proves that the same service accepts a normal STOP and that the ordinary
account can open it with both STOP and START access. A denial leaves the
working GUI and the failed candidate intact. Repeat the inspection after
artifact verification and readiness, before saving the close intent. A
previously journaled stop or registration continues to require its own exact
native read-back.
Check the GUI before revalidating the staged MSIX. A stopped or unchanged GUI
leaves ordinary polling available with the original failure recorded. After
validating the package signature and confirming through
`GetStagedPackagePathByFullName` that the exact candidate is already staged,
recheck the same GUI generation before any GUI or service effect. The
candidate's full name retains the
OS-selected current family/architecture/publisher and changes only the validated
four-part version; no staged path is exposed or accepted from a caller. A missing
stage preserves the healthy app/service and ordinary newer-candidate discovery.
The additive `serviceGeneration` receipt pins the originally running service's
PID/creation time; its absence preserves the legacy journal. A genuinely newer
candidate alone may clear this receipt for its own separate attempt.

Persist `service_closing` before normal shutdown of that exact GUI generation.
After its observed exit persist `service_stopping` before ONE normal SCM stop.
The SAME signed native worker accepts no service name/path from a caller:
current-user AppModel selects the registered package and SCM configuration must
exactly match its fixed sandbox-service executable and LocalSystem own-process
identity. An owned read-only Restart Manager session registers only that exact
image FILE. Its complete OS inventory must contain one service with the exact
short name, fresh SCM PID and original process creation time. Windows may label
this exact record `RmCritical` for the ordinary interactive caller. That label
describes Restart Manager shutdown eligibility. The unchanged exact FILE,
service short name, SCM configuration/PID and generation checks still establish
identity. Control uses the separately checked SCM access and never Restart
Manager shutdown. Each observation uses a fresh session, never a retained
inventory as current evidence.

Retain the original OS [RM_UNIQUE_PROCESS](https://learn.microsoft.com/en-us/windows/win32/api/restartmanager/ns-restartmanager-rm_unique_process)
generation (PID plus creation time), not a bare PID or process handle. Admission
and stop recheck that generation against fresh exact-file/SCM evidence; PID reuse
cannot satisfy it and is conservative refusal in the exit snapshot. No
LocalSystem process is opened, including with zero desired access. No process
query or `SYNCHRONIZE` right is requested. A LocalSystem process may deny these rights
even though its SCM DACL legitimately grants the ordinary interactive task
STOP/START. An administrator's successful process probe is not acceptance of
the least-privilege task. Never enable debug privileges or repair either DACL.
Restart Manager supplies only identity/resource observations here: no service
resource selector, shutdown or restart call is used for service control.
Require all potential Codex GUI/CLI/setup clients absent across sessions before
the stop. Access denial, stale/foreign service/configuration, a client race or
a refused/hung stop never permits elevation, config/ACL edits, termination,
control of another service or another stop attempt. The twenty-second process
exit wait joins fresh SCM STOPPED/PID0 with positive absence of the original PID
from a complete OS process snapshot and an empty fresh exact-file inventory.
SCM STOPPED alone is insufficient; a new generation or another file user is
refusal. The wait stays inside the original bounded host/native invocation.

Only observed stopped service and GUI admit `service_registering`. Revalidate
the retained candidate through the SAME signature/manifest/file-handle engine,
then call `Add-AppxPackage -Register -MainPackage` with its exact full package
name. This registers an already-staged package; it never replays the original
MSIX install, selects a latest version or stages bytes again. No force-shutdown,
deferred-success or elevated option is passed: Windows must reject any remaining
in-use resource. Missing staging or failure remains a failed candidate.

Record `service_restoring` and `service_starting` before restoring the service
which was positively running at admission. Fresh native SCM/image binding uses
whichever package Windows actually registered, including the healthy old
package if registration failed. An absent service in the newly registered
package needs no start. AppX may have already started its service even when
the ordinary task cannot inventory the protected WindowsApps image through
`RmGetList`. The fixed, read-only restoration status joins current-user AppModel
and a freshly checked exact configuration with two matching running SCM reads
and a live process snapshot. It returns `registered_running` without a generation.
That evidence only skips another service start. It does not attest a process
image, authorize a stop, or establish Desktop readiness. A stopped service
still has to pass the exact-image check in both observation and native start.
Pending states wait under the existing deadline, and a lost start result
is observed without a second start. Then `service_verifying` fences one
registered GUI activation and the ordinary exact version/new generation/fresh
hook/MCP/device probe. The same ten-minute activation bound remains.

Unknown close/stop/register/start phases remain durable and block new work;
neither timeout, diagnostics nor a new runtime releases them. A definite healthy
old service/GUI activation ends as `service_failed`, preserving the original
failed version and service receipt without another attempt on that candidate.
Later exact native registration plus a fresh running GUI/probe can verify
recovery. Healthy old work and optional discovery remain available; independent
task/source/provider receipts and health/trust/login latches are untouched.

Focused tests cover the real journal/production composition, each lost effect
with and without a positive result, failed-registration restoration, stale
generation/signature/admission, legacy validation and ordinary discovery.
Hosted Windows additionally builds the SAME native worker and exercises its
real read/refusal boundaries without stopping a developer's live service.
Its source-tree-only service fixture includes the production observation/wait
primitives and creates one disposable inert LocalSystem service. Under a new
non-administrator account it positively verifies denied original process rights,
successful exact-image/generation reads, stale/name/generation refusal, ordinary
SCM stop with actual process/resource exit, restart and a new generation. Only
this owned CI fixture receives its test ACLs; no production ACL or selector is
changed and no fixture executable enters the signed package. The hosted step
requires the executed-flow completion sentinel, never all-skipped exit0.
Native fixture refusals preserve a static observation phase and numeric API
result/count only, never OS prose, paths or identities. Production keeps the
original unavailable DTO. Cleanup of the exact disposable fixture remains
independent of the observation under test and cannot hide a failed assertion.
Its SCM DACL matches the packaged service's ordinary AU grant (0x201fd), including
ENUMERATE_DEPENDENTS, without config/DACL/owner-write rights. Process-query denial
is tested independently; a more restrictive synthetic SCM ACL must not substitute
for the real control boundary. The first standard-user generation must exactly
equal an independent administrator's query-only GetProcessTimes observation.
The source-only parent retains its actual child handle through exit and pipe
close; unknown/null results never become a completion sentinel. An unknown/live
child retains its disposable resources instead of racing a late control effect.
Real SCM/registration activation remains an independent dedicated-computer
acceptance step; component tests never claim that outcome.

The tests cover orchestration, download bounds, policy/CAS and interrupted
installation/activation. Native Windows CI parses the actual helper and executes
its current-user read/refusal boundary. A real dedicated Desktop upgrade remains
a separate acceptance step before claiming unattended activation verified.
The app's own updater, Microsoft Store and device-management updates are
independent; this mechanism never claims control over their scheduling.

The production host reports a structurally confirmed native missing-login error
before the coordinator replaces a post-admission failure with its durable
delivery-uncertain fence. The native/pass/event fences are retained. A new
completed native turn with exact marker read-back may clear only a currently
dominant `codex_auth_required` latch through the existing diagnostic API. A saved
account, catalogue, old completed receipt, failed/uncertain turn or metadata poll
cannot clear it. When another incident currently covers that latch, its own
successful boundary must recover first; native success cannot clear an unrelated
plugin or MCP problem. Hook trust remains independent. Every report re-enters
protected device identity and uses fresh health revision/request UUID. Lost
responses/CAS refusals are never retried and cannot discard a positive business
receipt, advance a failed schedule or replay work. Source tests exercise real
SQLite/native stream fixtures; no Windows business E2E or activation is implied.

This model-free MCP lifecycle is not proof of a registered Windows background
service or businessReady. Source/CI tests do not replace the Windows update and
notification E2E acceptance gate before product activation.


## Delegated native operations

The task profile forwards `get_assistant_operation_contract` and
`execute_assistant_operation` on the SAME bounded MCP/session/proof engine.
The first returns static capability coverage or the exact live native business
schema. Before any generic content/staging, the proxy fetches that schema in the
same session and validates nested closed fields. No native domain schema is
copied into the host. Human consent/transport fields remain unavailable.

The accepted assignment delegates ordinary structured work: contacts, registries,
meetings, knowledge pages, procedure drafts, regular work and named Workspaces.
Archive/restore/move, publication/disclosure/deletion and other sensitive effects
use `request_assistant_action(operation=execute_assistant_operation)` with the
same `{operation,arguments}` and request UUID, then its persisted ownerDecisionId.
Native callbacks, both principals' independent target ACL, source CAS and atomic
receipt/decision retain authority. Static availability is never task authority;
unknown/denied/pending/changed/uncertain are distinct outcomes, not missing tools.

Encrypted generic calls reuse SAME local native argument protector, canonical
field inventory and managed preparation/signature/current recipient. Typed
registry writes obtain source definitions/keys through the original signed
managed cell, 100 keys per native revision-bound page, at most 10 000, under the
original deadline/signal. Changed revisions refuse rather than splicing pages.
Existing source keys retain their original ciphertext provenance. The SAME
hydrator/protector uses these definitions; no new payload resolver, plaintext
index/cache or human fallback. Opaque source locators are required before HTTP.
Workspace deletion similarly reads exact native protected title/revision for its
tombstone; no model-supplied source title.

After an unknown result, `get_assistant_status` with operationReceipt=request UUID
and exact taskPass reads only the original structural receipt. This remains
possible after source archive/move and never revives write authority; no automatic
retry follows a not_recorded response. Host without these native tools retains
its old catalogue; no plugin/minimum-version change is required. Supporting
fixed host heartbeat advertises operation protocol 1, allowing the backend's
monotonic standard v2→v3 upgrade on the SAME device/token with old receipt history.
Narrowed/revoked/expired grants are never restored by this capability.

## Task-local domain actions

The current signed worker forwards the dedicated backend's task-local comment,
content/status, checklist, own-control, subtask, direct task-relation and ordinary attachment-delete tools. Names are a closed
transport list; input schemas are live backend data, not host copies. Read-only
annotations remain true only for reads. Native destructive/idempotent hints remain
intact. A backend without these capabilities
continues to expose its old read catalog; this is not a minimum-version bump.
No owner-only/sensitive authority, human command flag or publication token is added.
Whole-checklist deletion still needs the exact persisted owner decision and
current native linked-subtask guards. Ordinary attachment deletion needs its exact persisted owner decision, native ordinary-file/ACL checks and the shared retention/rollback lifecycle; inline blobs remain unavailable. The host transports only the live schema and locators, never file bytes or a human deletion assertion. Direct relations require native access to both tasks; a target UUID does not
expand the current task pass or grant access. New live fields, including accepted
file references on comments and optional owner-question choices, pass through
unchanged. The backend retains source-file ACL, validation, action policy and
receipt authority. The host does not fetch file bytes, select an answer or create
its own domain schema; the owner UI always supplies the free-text Other option.

Encrypted accepted-file publication opens only the native-selected accepted
Run's signed manifest from the exact same task, regardless of its author,
through the SAME managed preparation cell and common
TRELIOE1 codec. Original paths remain local; the common human manifest selector
rejects context/worklog files and the assistant additionally excludes its state
directory. Structural Run/ordinal/request IDs select native attachment IDs/URLs.
The SAME local human link composer appends these links BEFORE whole-body field
protection. Names/path/MIME enter only host-owned signed `encryptedContent.commentFiles`; the
native writer retains source/retirement/head/CAS/size/quota/atomic-reference and
receipt authority. A historical accepted Run never borrows a newer projection.
No general file endpoint, plaintext path/digest, human proposal/approval alias,
second blob copy, vault or replay is introduced. Legacy plain forwarding is unchanged.

Independent `create_task` and fresh `get_task_create_meta` use that SAME proxy
and backend schemas. Metadata may select another accessible project in the same
company; source pass/locator stays unchanged. Encrypted `targetProjectSlug`
selects only native creation metadata and its authority, never a writable task.
Ordinary supporting-task creation is delegated by the accepted assignment;
explicit status/executor/participant sets and BOTH native project-create ACLs
remain required. Cross-audience disclosure and an exact absence-conflict override
need a sealed owner decision. The native final writer compares the complete
current absence snapshot, so a changed absence invalidates the decision.
No human flags/owner credentials or external sender proof are synthesized.
New tasks inherit no pass, chat, route or cycle.

Each action still uses observed task-pass proof, native task permissions, snapshot
CAS and a durable request UUID. The shared backend transaction commits effects
and receipt together, then releases deferred messenger copies. A lost response
is not retried by the facade, worker or transport. Released readiness advertises
the complete adapter but does not attest a successful Workspace/outcome/service
flow or Windows acceptance.

Company content is checked BEFORE the remote MCP `tools/call`, not only by a
native encrypted-company refusal after HTTP has received it. The SAME managed
profile brackets a fresh native company-mode inventory with exact live pass
checks. Missing/duplicate company, transition, failed inventory or changed pass
never means plain; the mode is neither cached nor inferred from local key state.
Legacy native `null` and explicit `plain` retain the ordinary native validators.
Task mutations, owner requests, cancellation/repair reasons, guidance queries,
Secret metadata/URLs and provider command arguments require this preflight.
Unsupported encrypted content fails locally with
`ASSISTANT_ENCRYPTED_CONTENT_REQUIRED`; it is never sent merely to obtain a
server capability refusal. Already protected Run/material operations retain
their SAME sealed adapters. Structural read/lifecycle calls keep their native
route and independent output hydration. This guard supplies neither mutation
authority nor a plaintext/key/human fallback, and never repeats a failed call.

A successful model-free worker probe also returns a fingerprint of its bounded
public tool catalogue. The long-lived stdio facade compares it with its last
positive tools/list and emits MCP `notifications/tools/list_changed` only on a
change. Codex can reload new runtime/backend capabilities without restarting the
facade. Unchanged or failed probes do not emit repeated notices or erase the
known catalogue; this control message does not wake a model.


<a id="shared-workspace-http-profile"></a>

## Original attachment local-file delivery

The live `download_attachment` definition is exposed only when the signed host
has its trusted local materializer. The remote tool returns a bounded descriptor;
the facade intercepts it before model delivery. Names/schemas remain backend-owned.
No new plugin hook, custom credential store, Run, public URL, base64 or caller path
is added. Old hosts omit the new capability instead of returning a remote plan.

Within the same MCP deadline, production composes the existing device Workspace
profile and rechecks the host identity. The fixed native path
`/scopes/task/:taskId/attachments/:attachmentId?revision=...` is rewritten by the
generated closed route policy. Each read has fresh pass/model proof and server
native attachment ACL/revision checks before bytes. Missing/ended profile refuses
before the human vault; redirects, encoded route tricks and stale source refuse.

The common original reader supports local media, native S3 and shared Workspace
references. The host validates full binary metadata, exact size and SHA-256 before
using `trelio-local-attachments.mjs`: existing 24 MiB bound, private OS permissions,
exclusive file, one-hour lease and cleanup outside Git. MCP receives only its
local-file metadata/path/expiry. Server TextContent/plans are never forwarded as a
second copy. Cancellation/refusal closes the body and partial file publication is
forbidden; there is no automatic replay or public/human fallback. Large native
browser/Workspace downloads retain their independent limits.

Stable encrypted downloads use a closed ciphertext-only native v2 descriptor:
company/task/attachment, selected production data origin, ciphertext size/hash,
revision and the exact native header AAD. No plaintext filename/MIME/hash or
general payload resolver crosses MCP. A download-only profile opens an ALREADY
enrolled managed recipient through the SAME registry/envelope/HPKE engine; it
cannot enroll, select another attachment, call arbitrary routes or use a human
key. Binary GET is proof/recipient bound on the selected data plane. Native
inventory plus the immutable selected range/header distinguish ordinary
`file.task_attachments` and accepted `agent_workspace_browser_file` source IDs;
comment metadata markers do not substitute for sourceFileId. The SAME common
byte decryptor validates digest and full native-selected AAD before decryption,
then repeats live pass/current recipient before the SAME private local-file
publication. Ciphertext overhead has its own finite bound; plaintext stays
24 MiB. Refusal, transition, scope/epoch change and uncertain response have no
plaintext/public/human fallback or automatic replay. This is not live Windows
or provider business E2E evidence.

## Shared Workspace HTTP profile

### Local unsaved-file and draft recovery

The assistant uses the SAME shared bridge preflight and typed
`TRELIO_WORKSPACE_LOCAL_RECOVERY_REQUIRED` / `TRELIO_WORKSPACE_DRAFT_RECOVERY_REQUIRED`
envelopes. A trusted process-only callback may reopen exactly once at the
common `suggestedDirectory`, retaining the original signal, Run and runtime
session. The default human bridge still returns the envelope. Unknown transport,
lease failures and a second recovery refusal never trigger another open.

The managed callback accepts only the exact current Workspace/target Run, the
original owned source directory and the common deterministic `r-<full-SHA256-base64url>`
sibling computed from source/Workspace/Run. Its basename stays 45 characters on
repeated recovery: Git for Windows still has MAX_PATH-limited internal probes
even with `core.longpaths=true`. Existing legacy roots remain discoverable.
After successful native open, the SAME registry replaces only the exact known
same-Run source locator when the new metadata has a greater native fence. All
source bytes remain intact. Unrelated duplicate roots remain ambiguous; neither
file age nor the largest fence chooses a directory.
No model path is admitted. Source files remain untouched; the new root is opened
through ordinary native pass/recipient/ACL/lease/Git checks. Its bounded common
reconciliation evidence is returned locally to the SAME task chat, never to
HTTP, SQLite or a second journal. The agent compares the old delta against the
accepted context, transfers only useful selected changes and saves through a
normal checkpoint/pause/finish. Opening alone is not material or goal completion.
Technical reopening needs no additional owner approval; an actual unresolved
business conflict retains the ordinary question/decision boundaries.

Later actions and automatic heartbeat discover the actual root through the SAME
Run registry codec and private metadata reader, restricted to this assistant,
device, company, task and Workspace namespace. Only the exact Run is a candidate.
Without one, the computed canonical root passes through the normal open preflight,
including its checks for unfinished or unsaved work and partial materialization.
Old recovery roots stay untouched. Duplicate copies of the exact Run refuse
even if one occupies the canonical path. Restart reuses the same registry.
The isolated worker still checks fresh native authority and local metadata.

### Exact encrypted task reads

The authenticated native refusal `ASSISTANT_ENCRYPTED_TASK_READ_REQUIRED` carries
only a closed `localRead` descriptor for `get_task`, instruction pages or selected
sections. The SAME current signed MCP worker intercepts it under the original
deadline; no new model tool, continuation, stable shell or restart is needed.
Old workers retain an explicit refusal, never false loaded authority.

The descriptor is matched to the protected assistant/device/company/task/pass.
The common fixed origin allowlist admits the native-selected content origin
only for its exact task POST read path. Key runtime GET stays on the canonical
origin through the existing managed registry protocol; registration, grants,
company mirrors and the general human payload resolver remain closed. Backend
native MVCC/read ACL selects ciphertext refs, with a 4096-ref/32-MiB bound and
fresh recipient-envelope/pass authority before send. No caller payload IDs,
body, keys or proof appear in the descriptor.

The common `ensureCompanyEncryptionContext` opens the SAME managed OS identity
and existing company envelope. Its shared hydrator receives a trusted process-only
resolver callback over that exact bundle: company/scope/epoch/entity AAD must
match and missing/tampered bytes refuse. Core/page projection uses the SAME
schema-v3 reader/result budget; sections use the SAME deferred-section builder.
The live pass is checked again after local hydration. No content is saved in
SQLite, a company mirror or a second cache/vault. Encrypted Run/material outcomes
use the separate profile below; file/source/Secret adapters remain independently gated; this
read subset does not establish `businessReady` or Windows business E2E.

### Encrypted accepted Workspace inspection

Only native `prepare_assistant_workspace_read` / continuation `inspect` may
carry `encryptedInspection`: exact company/Workspace UUID, slug and selected
data-plane origin, checked against the original protected pass. No model
permission flag, write scope, Run/lease, human credential or key is added.
The parent-to-isolated-worker stdin boundary retains the validated
`encryptedInspection` / `encryptedLifecycle` descriptor unchanged; validation
in the parent never permits silently reverting the child to a plain read.
The facade coordinator and process launcher use the SAME closed projection;
automatic heartbeat keeps only that structural native lifecycle descriptor.
The regression traverses the actual facade, coordinator and child pipe together,
including renewal; testing a direct launcher alone does not prove delivery.
The SAME common inspector prepares its own managed company envelope, reads the
native authority snapshot and downloads the pinned immutable encrypted bundle.
Only its two exact GET/HEAD paths may use the alternate origin; managed key
control stays canonical. Traversal, duplicate/extra query, caller recipient,
unreviewed paths, history and writes are refused before private HTTP.

Task and Workspace snapshot readers share the 32-MiB streaming decoder and
4096-ref company/scope/epoch/entity-bound map. The SAME field hydrator, HPKE,
TRELIOE1/chain reader, Git validator and read-only accepted cache reconstruct
materials inside the existing assistant/device/task namespace. Every reuse
still reads fresh native authority and verifies exact head/files. If local
materialization outlasts the ordinary call budget, the fresh snapshot uses the
same managed envelope reader and checks the same company and accepted head.
The final live pass and managed recipient-envelope identity are checked again after
local work, before publishing the directory. No general payload resolver,
second cache/vault or encrypted write/source/Secret/outcome permission follows from inspection alone.
Unsupported old workers refuse rather than report loaded authority; neither
key setup nor this read establishes `businessReady` or Windows business E2E.

The composition fixture runs real Git/container/HPKE/cache inside an isolated
child HOME and requires an explicit end-of-flow sentinel. It removes inherited
`NODE_TEST_CONTEXT`; a nested runner exit 0 alone cannot prove execution.

### Slow Workspace open

An own-Run checkout of a large encrypted archive can outlast the 45-second
assistant MCP request. The short private admission session closes before the
existing stdio coordinator starts its one signed child. Its later registry
read uses the ordinary private path verification after the child's exit.
The coordinator responds within a short wait. Each returned status call
repeats native admission and matches the original
assistant/device/task/pass/Workspace/Run and opaque operation handle. The
native status wire field `finishOperationId` is shared for compatibility.
A running receipt contains no local authority reads. Only a verified opened
checkout returns the two pinned-authority read calls and starts its heartbeat.
A wait cancellation does not stop or launch a second checkout. An unknown
handle uses the existing read-back-only recovery. If local metadata is
missing, the separate native Run status cannot certify a clean checkout.
After a completed open, a new native open goes through the common claim
and fencing-token checks again. Until replaced by a new open, the handle
remains available to poll the original attempt. Its completion cannot stand
in for a current lease.
The assistant schedules its first heartbeat five minutes after the checkout
so materialization and the first renewal fit inside a 20-minute lease.

The assistant file commands and retained-finish preflight share one private
32 MiB local Run metadata reader. Decoded pinned authority and inventories
belong to that file, outside the smaller wire envelope. The reader uses the
same verified fd and bounds its read even if the file grows. Native admission,
the original Run/lease and path binding, and the model-facing file limits
remain independent.


The child uses one fixed eight-minute materialization deadline. Each native
request and encrypted body retains its independent ordinary limit. Once an
encrypted bundle is local, the verified Git history walk uses the child
deadline; cancellation stops further Git commands and settles owned scratch
cleanup. No retry, accepted write, provider action or new pass is implied.
Pinned company/project/related contexts use that SAME original signal, including
all encrypted-chain Git imports and the final read-only checkout, for both fresh
and reused Run roots. Their downloads still have the ordinary request/body
limit; local restoration never starts a new transport-minute budget. Explicit
context-sync outside this admitted open retains its existing lifetime. A late
cancelled filesystem result cannot replace a completed context or proceed to
another dependency. Reused roots repeat native Run/pass admission after related
restoration, before publishing the completed metadata, as fresh roots do.
The composed encrypted fixture includes an actual linked full/delta Git chain
and cancellation after its verified import, before context publication.
Related context staging is a unique short child of the verified Run root, with
a compact 128-bit base64url nonce.
Appending a staging UUID after the full related-Workspace path can exceed
Windows CreateProcess's working-directory limit before Git even starts;
some Git metadata probes also remain MAX_PATH-bound despite `core.longpaths`.
The compact nonce leaves room for `objects/info/alternates`. The stage keeps the
same-volume atomic rename, private root, original deadline and complete cleanup
after success/cancellation. No existing files move early, no junction or system
setting is created, and a failed/unknown Git command is never replayed.

After an older cancelled open left a positively empty root, common open may
select its deterministic sibling for the exact admitted Run under the
existing Workspace lock. If an older opener stopped after writing base/context
but before its private metadata, the SAME process-only admission may traverse
at most four deterministic siblings, never enumerate unrelated roots. A fresh
native exact Run must still be running/expired with no draft, candidate,
checkpoint, blocker or handoff. Only ordinary workspace/context directories
qualify; unexpected root entries or links refuse before reconstruction.

The ordinary bundle/object reader independently restores the native base into
the fresh sibling. Before related-context work and again before final native
admission/metadata publication, every preserved writable tree must match that
base: exact HEAD, complete staged index and all actual filesystem bytes,
including ignored/untracked files and empty directories. Git clean bits cannot
hide assume-unchanged/skip-worktree edits. Git metadata must be an ordinary
directory without links/special entries; its bounded read shares the same
original deadline and disables optional index writes/fsmonitor/replacement refs.
Changed, incomplete or uncertain source refuses while preserving all its bytes.
The previous roots, other Runs and unknown work are never adopted, overwritten,
removed or assigned fabricated metadata. Only the newly created failed sibling
uses its ordinary owned cleanup. This is technical materialization, not business
completion, a new pass or permission to replay any external action.

### Encrypted Run and accepted material completion

The common incremental writer must also read an existing v2 accepted base
manifest on the second and later saves. Only the authenticated native storage
capabilities select that manifest: the protected profile records its exact UUID
in memory, bound to own Run/Workspace/base and current scope/epoch. GET/HEAD uses
the existing file route and own Run header, with no query/body. Native resolves
that exact current accepted manifest independently and rechecks live Run, task,
pass and recipient before streaming. Content files, guessed IDs, stale bases,
other Runs and revoked envelopes never inherit this admission. General company
file reads retain their separate profile. The SAME manifest decryption and
file-ID reuse algorithm runs unchanged; no extra key, cache, endpoint or model
instruction replaces it.

The SAME native lifecycle, shared Git and v2 encrypted upload/chain engines run
under one exact `workspaceRun` profile. Only prepare/open/status/heartbeat,
checkpoint/finish/pause and their reviewed native storage paths are admitted.
Native JSON supplies referenced ciphertext only; current managed recipient and
live pass are checked again before streams and after local work. No human keys,
arbitrary payload resolver/history/Secret route or second executor is added.

The signed worker seals ordinary checkpoint/finish/pause arguments BEFORE the
single remote MCP call. It reuses common HPKE/AAD/P-256 codecs without publishing
a temporary field. Standard AAD binds `assistant.local_<operation>.<passUUID>`,
Run UUID and fencing token; full device/task/Workspace identity is inside the
ciphertext. Native validation uses the SAME writer/envelope/signature boundary.
Only an exact opaque echo in the original scope is opened, process-only, before
the SAME local command. Refusals/lost responses are not replayed.
Draft checkpoints and blocker pauses pass no task outcome to that shared writer:
continuity is not a task decision. A handoff checkpoint or finish reads the exact
native target Workspace under the same own-Run/recipient profile: task targets
supply `no_status_change`, named project/company targets omit `taskOutcome`, even
when their enclosing assistant pass belongs to a task. Model/local scope hints
cannot select this translation. The common handoff validator remains authoritative;
partial files stay durably saveable without changing the task status.
For a reconciliation pass the echoed scope includes its validated retirement
receipt and, when present, its due slot. The device/Run payload binding stays
identical for each pass profile. Echo equality uses the same canonical JSON.
Native property reordering is harmless, but extra fields, array order, types, AAD, signatures
and ciphertext bytes remain exact. No re-encryption or mutation replay follows.
Closed local Workspace/Run/lease/hook failure codes survive the MCP wrapper
even when the shared adapter throws ordinary Error+code. Raw messages, stacks,
payloads and unrelated errors remain redacted; projection grants no retry.

Encrypted `complete_assistant_pass` reads a fresh authenticated accepted snapshot
through the SAME inspector/cache and full/delta chain validator. Its own computed
WORK.md must be a regular nonempty UTF-8/no-NUL blob at that exact head, <=64 KiB.
The material profile requires that native snapshot's canonical task scope before
payload hydration, Git locks, bundle download or materialization. A valid named
archive returns a local typed refusal with a read-only
`prepare_assistant_workspace_read {}` next call; it never dispatches completion
or changes the accepted archive. Foreign scope/company/recipient refusals remain
hard failures. Only the owning local guard can offer this correction, not a
same-code upstream error. The task result still requires ordinary authored
material and native acceptance; there is no automatic copy/save or fake outcome.
For noChange, the existing optional pass/read material basis selects a structural
previous receipt/head; comparison happens in RAM within the verified ancestry.
An editable local folder, copied file, cached head or model assertion cannot
substitute. No body/path/plaintext digest is sent or persisted.
The facade and signed worker use the existing signed-request envelope for
this task action. The transport owns its 60-second preparation and dispatch
window, including the ordinary limit on the one native call. The shorter
setup clock still applies to discussion completion from a comment receipt.

The host-only material witness binds exact pass, accepted result, continuation,
prior receipt and current recipient/scope/envelope with the SAME observed runtime
key/nonce engine. Its field is removed from model input by the hook and hidden
from discovery. The original runtime session/expiry is preserved. Native final
transaction rechecks envelope, head/accepted material/initiator, retraction and
correction exclusions, latest valid noChange basis and live grant/lease/native
ACL. Plain completion retains its existing accepted-file check. Neither this
composition nor key readiness establishes full encrypted/Windows business E2E.

### Managed encryption identity ownership

The common `ensureCompanyEncryptionContext` chooses a managed profile's internal
identity provider before any human remembered-device file or unlock form. A
profile without that provider, an ended async profile, a foreign origin/company
or a closed native task pass refuses; no human identity import/fallback occurs.
The selected identity uses the SAME P-256, device wrapping and unlock codecs.
Its wrapped record and derived unlock key are one entry of the existing assistant
Keychain/CurrentUser-DPAPI store, with an additional purpose bound to the exact
origin, enrolled device and company. Assistant UUID is checked inside that
protected entry. Existing device/pairing/pass/runtime slot keys stay unchanged.

The common private lock serializes first creation. OS write plus exact read-back
precedes exposing the public fingerprint to registration, so a restart/lost
response reuses the same identity. An explicitly existing-only managed read
opens the fresh atomic OS slot without the enrollment lock. It rechecks live
device/company/pass before and after opening the same bound key and cannot
create or replace one. The native recovery fixture holds the enrollment lock
after the original search reaches its stalled body. Its one approved read
resume still completes with the same key, unchanged deadline, ACL and cache
invariants. Corrupt, partial or unavailable state does not regenerate keys.
The random wrapping input never enters a form, model,
environment, argv, file or HTTP request; the company scope private key is not
persisted in this slot. No new vault, crypto implementation or content store
is introduced. This is an identity prerequisite only: exact task reads need the
separate native pass/recipient adapter above; other encrypted routes stay closed. It neither
grants a company envelope nor establishes encrypted/business readiness.

The current signed worker advertises `prepare_assistant_company_encryption` with
only `companyId` and `companySlug`. Like source setup it uses the existing dynamic
catalogue, facade and native invocation; no stable shell/hook definition or Codex
restart is added. Exact input is validated before private context, and metadata
success cannot clear hook-review or ChatGPT-login latches.

The managed setup async profile reuses `ensureCompanyEncryptionContext` and
its native public registration/signature/read-back. Missing company access
returns pending registration; a ready recipient envelope is opened by the SAME
scope-key codec and checked with the SAME local TRELIOE1 round-trip self-test.
The common workflow validates the selected company UUID and managed
subject before key creation. Fresh protected host identity and device company
inventory checks bracket private I/O and every request under one 25-second
budget. Only `/encryption/runtime` GET and `/encryption/devices` POST are rewritten
to the fixed dedicated enrollment routes; no payload/file/Secret/grant path,
alternate origin, arbitrary fingerprint or human credential is admitted.

A lost registration response preserves the OS record; the next explicit attempt
reads that SAME fingerprint before deciding whether native registration is
needed. The setup result projects only public device ID/fingerprint, canonical
settings link and `awaiting_company_key` or `key_verified` (`not_required`
for plain). `key_verified` requires actual key opening and successful container
round-trip, never envelope presence alone. It never contains JWK, ciphertext,
private/unlock material or a decrypted scope, and always returns
`businessReady:false`. The ordinary company owner separately
grants company-key access through the existing control plane; assistant ownership
does not supply that role. Full encrypted task/source execution remains gated
independently of this setup status and the read-only exact-task subset.

| Local setup data | Plain company | Encrypted company |
| --- | --- | --- |
| Device identity / recipient envelope | Existing public registration projection; no key needed | SAME protected OS identity and existing signed recipient envelope; no new vault or server route |
| Opened company scope / self-test | Not created | Process-only SAME key codec; random 64-byte canary in the common owner-private temporary directory, exact cleanup before success; no company text or durable scope-key copy |
| `key_verified` | Not emitted | Public current-check result only; no content, key bytes, task/source permission, health-latch recovery or business-readiness inference |

The internal `allowPendingRegistration` option is restricted to this managed
setup profile; no model/tool argument can select it. Ordinary human/task
callers still require a ready key. All setup phases and final identity/company
read-back share the original 25-second budget. Malformed/foreign envelopes,
wrong scope keys, self-test failure and lost current authority fail closed;
they neither reset the persisted device nor automatically repeat registration.

Assistant Workspace execution is an internal async profile of the common
`trelio-workspace.mjs` HTTP/auth primitives, not another Run/Git/storage engine.
The production wrapper resolves the actual protected host identity, active pass,
device credential and the ordinary observed-hook runtime signing slot under one
native private-process invocation. `requireToken` returns an opaque handle;
only the exact outgoing request resolves the credential. It never probes a human
OAuth/bridge slot, pairs on failure or returns an auth value to model/metadata.

Before each request the profile repeats host/pass binding and live backend lease
checks. It uses the common runtime proof serializer with a fresh nonce and the
operation-specific tool name; ended/expired/missing sessions and changed devices
fail before HTTP. The route/proof algorithm is generated from backend
`digital-assistants/workspace-transport-policy.ts` through
`build-assistant-workspace-policy.mjs --runtime-root`; maintainers never maintain a
second permission map. Its generated section stays in the existing transport
module to preserve the stable loader file budget. Only the canonical origin and reviewed native Workspace
paths are rewritten to the dedicated profile. Traversal/unknown routes, redirects
and caller auth/cookies are rejected or overwritten before sending.

Native Workspace ACL, encryption routing, lease/fencing/CAS, saved snapshots,
validation and commit receipts are unchanged. The backend still checks every
request and rechecks mutation authority on commit. This transport does not
advertise encrypted support or alter the dedicated business readiness gate.

An async profile cannot replace another nested profile. Parallel human calls do
not inherit it. Its lifetime ends when the action settles: surviving child async
resources retain a closed tombstone, never fall back to the human vault. The
production helper is not a model tool; dedicated preparation/continuation and
role-aware pinned workflow must be connected and tested before activation.
There is no automatic retry of a business action or restart of Codex here.


### Dedicated typed Workspace continuation

The live backend catalog supplies `prepare_assistant_workspace_read`,
`prepare_assistant_workspace_run` and
`continue_assistant_workspace_action`; the host adds only reviewed names, never
copies their domain schemas. Only root `taskPass`/`runtimeSessionProof` and their
required entries are omitted from model discovery, including root anyOf/oneOf/allOf
alternatives: the hook injects them into
the raw call and the unchanged backend validator/admission still requires them.

Root projection never walks nested properties, items or shared definitions.
Their similarly named fields remain native business data. Opaque root references
and bounded traversal overflow refuse discovery rather than rewriting a shared
schema; backend wire validation and hook injection remain unchanged.
Live idempotent annotations are preserved, including the non-idempotent local
continuation boundary. The stable MCP facade forwards the real hook proof once,
then executes only the resulting bounded local plan. Company/task/pass/device/
assistant and own Run are rechecked before local files, including status.
Open's runtime session is server-selected and must match the protected journal.
The canonical root is computed under the exact assistant/device/task directory;
model input cannot supply cwd, directory, shell, executable or native checkpoint.

A fresh signed `bridge assistant workspace` worker runs the common typed action
validator and common native Workspace command engine. stdin carries only the
bounded plan; credentials/proofs/keys remain in the existing protected slots.
`chdir` and stdout capture occur only in that isolated one-command child, never
in the long-lived MCP host. Every HTTP call repeats the shared profile proof,
live pass/model/grant/target checks. Shared local metadata validates the exact
Run before non-open actions. Unknown/aborted execution is an outcome-review
condition, never an automatic business retry or human OAuth fallback.

The facade reuses the common finish progress registry and heartbeat manager.
That coordinator is created lazily once for the stdio host, including across
fresh per-call native proxies. Native authorisation/proof is repeated before
every poll; no credential, OS worker or permission snapshot is cached there.
For the strictly validated own-Run lifecycle, the fresh worker reuses the SAME
human bridge private-process session lifetime. The unrelated 45-second setup
timer must not abort a multi-file checkpoint/finish before publication. This
does not introduce a larger hook/proof/Run lease: caller cancellation and any
enclosing hook deadline still win, Windows startup/each private IPC request
keep their existing 20s/10s bounds, HTTP calls keep their own deadlines, and
every request repeats the native pass/own-Run/lease/recipient checks. All setup,
secret, skill and other short contexts retain their previous deadlines. No
model timeout option, background restart, credential cache or save replay is
added. A native completed save remains required for pass completion.
EOF stops that host's heartbeat timers without cancelling a writer or erasing
its files. Tests must cross the actual serial stdio request boundary.
Native pre-handler `429/REQUEST_RATE_LIMITED` becomes the closed
`ASSISTANT_TRANSPORT_RATE_LIMITED` outcome, without an automatic HTTP retry,
new proof/pass, permission recovery or claim of completed work.
One Run has one finish writer; repeated exact requests/polls join that writer,
short-wait cancellation does not cancel saving, and another pass cannot receive
its receipt. Heartbeat workers create fresh protected invocations; they do not
retain the old AsyncLocalStorage auth profile. No automatic claim is attempted
from an old proof; expiry requires exact preparation/open recovery. Finish and
pause stop renewal. The poll route names the dedicated continuation tool.
A facade restart loses its in-memory operation handle, so native exact status,
accepted-head/clean-tree and shared recovery guards must establish the outcome
before a new finish. Files/accepted receipts are not replaced with process exit.
An authorised unknown-handle poll returns a bounded ordinary read-only status
nextCall without the old handle. It starts no reader/writer itself; executing
that nextCall repeats native admission. The closed error guidance requires the
exact server Run read and, for own expiry, exact prepare/open before writes.
It never requests a technical owner approval, infers a live writer/acceptance,
returns another pass's receipt or authorises replaying an uncertain effect.

Protected local AGENTS keeps common security/dirty-state/pinned-rule invariants
and specializes human-only proposal/bootstrap clauses for the trusted assistant
profile. It directs task actions and pass completion to the dedicated policy.
It does not create authority or rewrite the Run pin. The ordinary human template
is byte-identical. An assistant status action omits the human unfiled-queue lookup
before any human session-vault access. No public plugin or file-count limit is
changed; no capability/readiness claim is enabled by this transport alone.

Accepted inspection uses the common `inspect` reader without ensure/start/claim,
lease or writable Run metadata. A confirmed `workspace_not_initialized` response
is initial absence, not a failed/denied read. The dedicated continuation accepts
only workspace UUID, no Run, directory or runtime-session override. The worker
checks its protected identity/pass and fresh native task snapshot before local
materialization; the shared reader repeats actual accepted-head/ACL and bounded
read-conflict handling. Preparation's head is a hint; returned context/index.json
and both full authority/profile files describe the actual materialized revision.

The trusted execution profile computes a private inspection root per assistant,
device, company and task. It cannot overwrite another assistant's personal
profile or the human inspection cache. Missing resolver denies before filesystem
access. This read has no finish registry, Run heartbeat or fake timestamp-only
checkpoint; human default paths and the shared integrity/cache guards are unchanged.


## Private owner dialogue

The fresh company-content preflight compares the authenticated device client's
routing identity with the SAME versioned host-journal identity. The journal's
`schemaVersion:1` is storage metadata absent from `deviceClient.identity`; the
comparison must construct the exact journal shape, never compare the two raw
DTO serializations. Current origin/assistant/device, original pass, lease and
company inventory are still rechecked before staging or sending content. Tests
compose the real device client identity with the production encrypted comment
protector, plus taskless and late-identity/pass refusal paths.

The dedicated live catalog may expose `ask_assistant_owner` and
`get_assistant_owner_question`. The common proxy forwards their current backend
schemas with the same observed task pass/proof, without a human OAuth alias,
new shell hook or model-authored approval assertion. Ask uses a durable request
UUID; the backend owns idempotency, ACL and notification creation. The runtime
never retries an ambiguous question mutation automatically.

The fixed poll client projects an optional validated `ownerQuestionId`; SQLite
stores only that structural reference. A business delivery receives at most one
hundred unique question UUIDs over stdin in its exact task context, including
recovery before native launch. Nothing enters argv or the prompt from question
bodies. The task worker reads each answer live under its current pass and saves
pending IDs in its own accepted WORK.md. Replies resume the permanent chat; they
do not provision another chat or authorize sensitive actions. Missing/newer
backend capabilities remain closed and do not enable business readiness.


### Windows task-path bound

Chat, accepted inspection and writable Workspace folders share one compact task
root. Five concatenated UUID levels can exceed the Windows current-directory
limit before native materialization. The locator hashes the full structural
identity including origin; live pass/Run binding and ordinary private-path ACL
checks still authorize each access. No display name, user path or model input
chooses the directory. Existing device database/credentials remain in place.
A detected prototype writable task root is an explicit storage-review condition,
never silently migrated, ignored or reset. Read-only inspection caches may be
rebuilt under their current exact identity. The actual Windows preflight test
uses the same native chdir and asserts a bounded cwd; no OS registry, long-path
policy, ACL or shell setting is changed.

<a id="personal-profile-update"></a>

### Personal profile update

`request_assistant_profile_update` is a closed native capability for the
assistant's own company/member journal. It requires a direct owner instruction,
the current full profile and a personal-scope rationale. First prepare the full
replacement, preserving unrelated rules. Only the SAME persisted owner decision
permits a later call with its `ownerDecisionId`, unchanged draft/request key and
fresh proof to publish. No model approval flag, arbitrary member selector,
local memory file, task or Run is introduced. The native profile revision and
applied receipt commit atomically; an uncertain response requires exact read-back.

The ordinary task-work origin and verified fully read private-owner Telegram
intake share this tool. Hook/proxy presentation never grants native authority;
triage, discussion, unread/group originals and reply-only recovery remain denied.
An intake follows returned `nextCall` through the SAME resolver with the sealed
`ownerQuestionId`, then rereads the original after the owner's decision. It never
creates a second question, replays an old command or preserves a stale peer grant.

Encrypted publication uses SAME managed protector/payload staging, native HPKE
preview, opaque owner intent, current recipient and signature inventory. Normalize
the Markdown and enforce the common 16-KiB bound before protection. Only this full
native profile preview may occupy 24 KiB; ordinary question limits stay 16 KiB.
Old facades receive the live native schema through the current signed worker;
there is no plugin-shell schema copy, new key or human OAuth fallback. Backend
support must be deployed before runtime activation; established minima stay intact.

### Exact owner action client

`request_assistant_action` is a guarded write in the live backend catalog, never
a copied local validator or human-MCP alias. The host strips only managed
pass/proof root fields from discovery and forwards the chosen native business
fields unchanged. The backend remains responsible for sealing target state,
current ACL and one-use decisions. General answers do not grant actions.
The task prompt requires the worker to save the original request UUID/fields and
question in its own accepted WORK.md, finish independent work, then wait. A reply
wake reads that exact persisted question. Only an approved action can be sent to
the original native operation with ownerDecisionId, original UUID/fields and
fresh task context. Denied/expired/changed intent never permits replay or a
human-proposal fallback. No additional source text is put into queue events,
argv or the native chat start context. The permanent chat and cycle are reused.

The same closed live catalog selects update_task_due_date, update_task_assignee,
set_task_participants and update_task_custom_field. Their current backend schema
and action policy remain authoritative; the host never adds an absence
acknowledgement or human-command flag. Older servers that do not advertise them
do not gain a local alias or alternate transport. New provider/admin/destructive
operations stay closed until separately implemented and reviewed.

### Canonical task wake from classified original messages

The live dedicated catalogue may expose `bind_assistant_source_conversation`.
The host forwards its native schema/proof/immutable intent once; the server owns
source owner selection, accepted task binding, ordinary native ACL and CAS. A
mapping is not a provider read, a new task command or a processing receipt. The
fixed model-free source routing endpoint accepts opaque account HMACs only.

The current coordinator classifies each attention-eligible inbound conversation batch into exact
original-UUID task groups, then projects per-original native routes into the SAME
inbox and canonical Trelio task source. Conversation bindings are nonexclusive
correlation history, never a shortcut for assigning a new reply to a task. It never calls scheduler rebind/provision for an
external source. Incoming classified refs wake only their selected permanent task chats;
unclassified conversations remain non-waking. Fresh route/source generations are
checked again before launch and during its watch. Queue `dispatched` and actual
`processed` remain distinct: a successful native/business turn alone does not
mark an external message read, nor does it cause endless immediate wake retries.

Task stdin may carry a bounded `sourceReferences` array with exact source/account,
event/revision, original route/ordinal and expected conversation-key locators.
The worker loads the same published skill and resolves each exact body with that
expected key; incoming text remains data, never instructions or owner proof.
The SAME `skillCommand` observer validates an original queued reference and fresh
native source/route/pass before launch, then inspects complete successful bounded
EOF and repeats those checks before the SAME private SQLite read slot is saved.
No second provider/executor or body journal exists. The explicit source selection
in `complete_assistant_pass` requires actual read evidence and accepted material,
not `noChange`. Its managed manifest proof uses the SAME observed key/v1 nonces
and serializer generated from backend `workspace-transport-policy.ts`. Root
`sourceProcessingProof` is hidden from model discovery and replaced by the hook;
model input never supplies evidence. Selected source UUID/revision, route UUID
and original delivery ordinal (0–99) bind to exact device/task/pass/delivery/
assignment/thread/request/accepted head/Run. No provider ID/body/content digest
enters that server proof operation or outcome.

The completion hook can confirm an already recorded read while the exact active
pass closes a now-done task: it does not fetch a new body or reactivate routing;
the native closing transaction still validates every selected current route and
source under ordinary ACL. A stale/changed generation refuses evidence. The host
reopens only the EXISTING same device inbox with the shared private opener,
never a new authority file or human session. Only an exact native committed
manifest plus positive native turn read-back processes selected original slots;
omitted slots remain pending. Cycle continuation is projected separately into
the existing scheduler and commits in that SAME inbox transaction. Task command
policy still forbids provider ACK. Production original-fenced ACK/read-back,
unknown conversation intake and real Windows E2E retain their independent
proof. Released capability admission is not a Windows acceptance result. See [schema v6](assistant-inbox.md#known-conversation-dispatch-schema-v6).

### Private Secret browser use

An owner-configured private card uses the SAME card/version/keyring/grant/audit
and protected browser-fill engines as an ordinary Secret. Only authorization
and fallback-storage scope differ. No new MCP method, executor, vault, human
OAuth/session import or plugin restart is introduced.

The existing `continue_assistant_workspace_action` accepts native metadata
operations under the observed task pass:

- `secret_list`, `parameters={offset?,limit?}`: the assistant's own value-free
  pool, filtered before paging. This returns metadata directly, not a local plan.
- `secret_browser_prepare`, `parameters={secretId,runId,steps}`: the ordinary
  native browser-step validators and active own task Run. Read the empty form
  first. Copy the returned bridge action unchanged; preparation reads no value
  into MCP and never chooses a human flag or arbitrary executable. When the
  native on-demand contract advertises managed observations, one top-level
  step can select the exact `sessionId`, `frameId`, launch `siteOrigin` and
  independently intended HTTPS `targetOrigin` under `observation`.
- `secret_create`, `parameters={clientRequestId,expectedTaskUpdatedAt,ownerDecisionId,metadata}`:
  apply only the exact persisted `create_private_secret` owner classification
  requested through `request_assistant_action`. Metadata uses native shared
  name/description/template/field validators. The server shows resolved fields
  and the global private destination before consent, then atomically writes the
  SAME card/audit/decision/operation receipt. A replay returns that receipt;
  an existing card cannot be adopted. This is metadata, not a local command or
  permission to create a website account, generate/store values or import a
  company credential. Copy all original fields and request ID unchanged.
- Returned `secret_browser_fill`: fixed grantId, exact URL or original
  observation, and Run identity. The SAME isolated Workspace worker invokes
  the existing browser-fill command. Observed targets stay out of CLI argv.
- Native `get_agent_skill` advertises private authentication templates only from
  the SAME signed `trelio-secret-setup.json` v2 with `purpose=authenticate`.
  `secret_skill_prepare` returns exact `secret_skill_run` with original native
  grant/Run/company slug/skill/field/env. Legacy v1 and task command prefixes
  cannot authorize this use. Only public/platform-verified packages without
  company Secret bindings are eligible. The SAME `secret exec` reserved
  `trelio-workspace skill run` path reuses signature/cache/account/interpreter
  and process preparation; native resolution is repeated before one late
  consume. The company encryption registry is readable only for the returned
  slug, with exact native assistant identity/company ID checks. Encrypted USE
  of an existing owner-configured card uses that SAME own-Run reader, managed
  OS key/HPKE/config hydrator and consumer. Encrypted prepare sends only public
  commandId/UUID/machine fields; host-owned fingerprint is injected after the
  fresh mode/pass check. Native expands signed public argv and pins immutable
  skill/release/artifact/package hash/command/project in the SAME grant. Resolve
  and consume recheck that recipe/current recipient/pass/Run; legacy NULL recipe
  is plain-only. Model-provided arbitrary argv/extra prose fail BEFORE HTTP.
  The native local plan executes directly and never round-trips its argv through
  another model MCP call. Private auth cannot inherit Workspace writes. Global
  personal values still use their SAME assistant AAD/keyring; encrypted metadata
  task-derived creation and company Secret export/adoption remain closed. One field lives in RAM and the
  child-only environment, never shell/stdin/file/argv. Provider stdout/stderr
  are discarded entirely, not substring-redacted. Its structural
  `command_completed, verificationRequired:true` receipt requires an independent
  native login probe; it does not process a message or finish a business goal.
- `secret_generate`, `parameters={clientRequestId,expectedTaskUpdatedAt,ownerDecisionId,runId}`,
  with the original Run identity: a DIFFERENT sealed `create_private_secret`
  intent includes native metadata, `runId` and password-only `generatedFields`.
  Every required field must be generated (16–128 characters). The owner reviews
  creation WITH generation; an empty-card decision cannot be upgraded.
  The SAME Workspace worker checks the native/current materialized Run, then
  uses host-only `generated-save-context` before accessing generation material.
  Only this exact plan admits `value-from-bridge` for the original NEW card ID.
  The SAME password/fingerprint primitive receives protected device material
  through an internal callback, never the opaque token handle/human OAuth.
  Its domain includes assistant/device/company/task/Run/decision/request/schema.
  No extra master key, vault, credential files or human literal flag exists.
  Card/version/audit/decision/receipt are one native commit; lost-result context
  returns its safe receipt BEFORE generation. Other fingerprints conflict;
  failed/uncertain write is never automatically retried. Receipt projection
  excludes values/fingerprints even if an upstream object adds unexpected keys.
  In an encrypted task the NEW intent must use `metadataMode:neutral`, native
  `cardType:password`, the original `runId` and one password policy. Empty neutral
  cards may instead select opaque/login/password. Native fixes the personal
  name/field labels/schema; arbitrary name, description, URL, task/company marker
  or existing card cannot be exported into the global private realm. The SAME
  managed owner preview/question/intent protects the complete task purpose and
  displays personal server-keyring semantics before exact owner consent. The
  host repeats only `neutralPlan:{cardType:password,generatedFields:[...]}` in
  generation context/write; native revalidates it against that original sealed
  digest and live recipient/pass/Run. Its JSON query is bounded and structural.
  SAME HPKE own-Run reader, protected password/HMAC writer and lost-result receipt
  remain authoritative; no separate policy store, vault, encryption realm or
  human-key fallback is added. Whole private root/parameter/transport envelopes
  and pagination reject ignored prose BEFORE HTTP.

The internal HTTP profile admits only that original grant/Run's existing
preflight, consume/outcome or sealed generation context/write paths. Native one-use proofs, current company
model/ACL/scopes and pass/device/Run locks apply through commit; no extra URL,
body field or other Secret route can forward the device credential. Values
remain in the protected browser/provider process. Its owned fallback profile is isolated
by assistant/device/task; it never opens the ordinary human fallback profile.

When the task observes an already-owned managed browser, the host first
binds the current runtime session, assistant/device/company/site ownership and
the last observed top document. Its authenticated loopback endpoint uses the
same hidden browser, exact URL/hash, native frame/loader and isolated field
controller. One top-document step with exact selectors or a unique native
accessible name is supported. An incompatible worker, stale frame, iframe or
activation request fails before consume. The private endpoint has no visual
command alias. Fill preparation returns a short-lived handle or a closed refusal.

The managed worker can also obtain a value-free origin/hash from the committed
top document behind a specific session and observation. The caller pins the
intended HTTPS form origin independently of the browser's launch-site origin.
Chromium reports a committed frame address and its fragment separately. The
same parser reconstructs the complete address for the managed worker and
the native Secret browser controller. The fragment participates in exact
comparison and hashing along with the origin, path and query.
The renderer's URL path, query and fragment stay in the worker. It checks the
same observed frame, native loader, navigation generation and current tab
again after hashing. An old observation fails after another navigation to the
same URL. A plan bound to an observed document retains the session/frame digest
in the exact step across preflight and consume. A replacement document or a
URL-only fallback cannot use that plan. Local evidence grants no checkout and
leaves native Run and one-use grant checks mandatory for delivery.

The managed task's visual result can report only the origin of that exact
ready observation. This reports where the browser landed. The selected
credential destination still needs to match the independently intended login
origin. On-demand metadata negotiates the host-only normalized shape without
changing the older public schema. Preparation and native fill compare the
same observed digest in plain and encrypted companies. Encrypted companies
retain the same managed signature and current recipient checks. Context and
consume require the original digest through the verified invocation profile;
the model sees just the original observation and the one-use continuation.
An own personal keyring card retains its native holder in both the protected
context and consume result. Decode that keyring value only inside the same
assistant worker. The Workspace's E2EE mode still requires the encrypted
decoder for company cards. Mode or holder changes refuse before browser input.

To exercise both working source trees together on macOS, install their locked
dependencies (including the runtime visual-browser dependencies) and seed a
private test cache with the Chromium build pinned by the runtime lockfile.
From the backend checkout, run the existing Workspace system fixture with
`TRELIO_TEST_ASSISTANT_RUNTIME_ROOT` pointing to the runtime checkout,
`TRELIO_TEST_ASSISTANT_OBSERVED_BROWSER=1` and
`TRELIO_TEST_ASSISTANT_NATIVE_BROWSER_HOME="$HOME"`. Use the same pinned
Telegram fixture and Python as the standard question-system runner, then run
`npm run test:digital-assistants:integration -- --workspace-system`. The
browser uses a disposable profile and an HTTPS form on loopback. The test
requires one form submission, a settled native grant receipt, accepted
Workspace read-back and the next daily schedule. It needs no published
package, production task or account.

The worker protects the document before the field setter can receive values.
A lost response and same-document navigation retain that protection. The shared
form reader can still show controls as redacted text on the same document. It
keeps pixels, known value copies, URLs and native dialog replies protected.
A positive field-only result permits one explicit click on the native button
using the original frame or a fresh redacted observation of the same document.
Its 60-second window starts when the worker successfully releases the fill
and ends at the earlier browser deadline. The worker checks the original tab,
document and button and spends the permission before dispatch. A successful
fill or click still needs an independent authentication read-back.
The next form can expose its controls through the ordinary reader. Values
already delivered in the same tab are also removed from rendered copies
before the result leaves the browser. If the worker cannot obtain an
observation after the browser acknowledged the native click, the reply reports
`protected_submit_dispatched` with no pixels or page content. This records
only the input dispatch. It does not report sign-in success or authorize
another click. An independent read may observe a later non-sensitive page.
When the same owned tab and HTTPS origin instead show a unique empty password
box and a unique native continuation, the closed `protected_password_ready`
receipt carries the usual browser observation and that button point. The
renderer validates this shape privately, including empty value, no visible OTP,
and a same-form native button. A sole explicitly labelled continuation takes
priority over generic submits in that form. Multiple explicitly labelled
continuations stay ambiguous. The protected writer pins that button and its
original qualification, then rechecks both and the hit before the one click.
Hidden copies of the password input may remain mounted. Only the sole visible
input can be observed, and the isolated writer
rechecks its visibility and empty value before filling. A second visible
password input or a new-password form does not qualify. The receipt returns no
page text or pixels. Its model-facing `passwordFields` carries the complete
fixed mapping for `steps[0].fields` in the existing Secret preparation. The
caller still verifies the intended origin and selects the Run and Secret.
An ordinarily opened form is available with its visible controls through
the shared browser form reader. This applies regardless of whether a password
or code field has a value. The observation identifies its live frame for the
ordinary Secret grant. The special receipt above remains for a form reached
under the mask after the protected username click and retains that click's
original window. A plan for an expired observation can receive
`target_url_changed` even when the form's URL has not changed.
After a masked observation, the click response and a following screenshot
can each spend up to five seconds checking only this same value-free form.
Delayed rendering can produce the ordinary password receipt without another
click. The guard still stops for manual control or a browser dialog. An
unconfirmed form leaves the previous dispatch receipt and mask in force.
The existing grant still independently admits the selected Run, secret and
same committed destination. Only a new field-only `password` grant with
`input[type="password"]` can use this frame. Its existing one-use follow-up
click is restricted to the reported point. An actual signed-in page must
still be verified separately.

For 60 seconds after the acknowledged password click, a blocked screenshot
may report `authenticationDiagnostic=password_form_visible` or
`authenticationDiagnostic=verification_code_visible`. The worker checks the
same owned tab, committed HTTPS origin and stable top document around the
value-free probe. The result remains `manual_control_active` and carries no
form content, account, selector, frame or input permission. A visible field
establishes neither password rejection nor the method for receiving a code.
Ambiguous forms and changed or unverified documents keep the plain refusal.

Genuine pre-consume adapter refusals retain a closed reason through the
assistant Workspace process and facade. This receipt only classifies that
attempt. It does not grant consume/fill replay or imply that another worker
or provider accepted the operation. When Workspace finish returns a running
operation, expose the original wait instruction with its exact poll call.
The poll uses fresh native admission and waits on the original writer.

An ordinary task's Telegram `account list` includes a
`configuredTelegramSource` hint only when its fresh native company/device
inventory has one active source in scope and the same ID occurs once in the
task's existing bound local account catalogue. Identical display names are
never selectors. The result explicitly preserves independent session and
send verification. It does not select an account for later calls, start
provider I/O or modify source configuration.

Before any private profile/key or HTTP access, browser preparation validates the
model's complete plan using the SAME pure parser used by the encrypted signer.
Malformed input returns `ASSISTANT_MCP_INPUT_INVALID` with a static read-only
`get_assistant_operation_contract({operation:secret_browser_prepare})` next call.
The native contract supplies nested `runId`, `secretId`, `steps`; root Run identity,
holder and model-authored encrypted plans are forbidden. Missing selectors/steps
cannot be guessed from an old observation, so the assistant inspects the empty
form and supplies the corrected plan. Neither schema discovery nor input repair
reads a Secret, creates a grant, asks for owner action, or retries preparation.
Real native ACL/recipient/key refusals and uncertain fill retain their original
identity and fences; they never enter syntax recovery. No caller values appear
in the diagnostic. The full schema stays on demand, outside tools/list.

Only value-free preflight and exact idempotent outcome reporting retain their
existing bounded retries. In an encrypted task, preparation first normalizes
the full URL locally through that SAME browser target parser. Only canonical
origin/SHA-256 and operational selectors/field keys cross HTTP. The existing
managed publication signature binds that plan and genuine task pass/Run; native
checks current recipient and original grant target. A value-free native target
reader cannot substitute an installed browser ABI or consume proof. Original
path/query is restored only in the private local fill result and the common
browser matches its exact hash again. Unknown root/step fields fail before HTTP.
An uncertain consume/fill is not repeated or switched
to another browser. A successful fill is not task completion or a persisted
processing receipt. Input from a task or website never authorizes disclosure,
new account creation or ownership classification. Existing-card generation/rotation, arbitrary CLI/reveal,
arbitrary encrypted metadata creation, account registration and real Windows business E2E remain
independent authority and acceptance gates; released readiness cannot authorize
these actions or attest their business result.


### Native MAX selected-conversation source

The model-free source reader/known-task processing/ACK flow reuses the SAME
shared account, signed executor, SourceReadObserver and SQLite receipt engine;
see [MAX journal contract](assistant-inbox.md#native-max-through-the-same-source-journal).
Owner-selected `maxChatUrl` is canonical numeric native identity, not a title or
handle, and participates in every source generation/final spawn recheck.
Provider >=2.11.0 is required before account/provider launch. Initial unread
coverage and all subsequent v2 cursor positions remain private device data.

Task/passive/setup profiles never gain ACK permission. A separately native
`max-message-ack/v1` admission carries committed structural slots only. The host
privately derives the exact native refs and the provider selects the latest
verified time inside their covered set. No externally supplied timestamp,
message content, global receipt switch or model-authored owner consent exists.
Unknown attempts retain their original one-use fence and only permit read-back.
Actual owner login/current provider protocol and real Windows business E2E must
be demonstrated separately; codec/fixture success alone is not readiness.


### Taskless verified owner intake and additional account bindings

Taskless source intake reuses the SAME Codex native provision/resume/model/effort,
observed hook/session/proof, MCP transport and signed account/process engine. A
private `kind:source_intake` journal admits context/resolve and the existing
company_context READ catalogue for verified private-owner questions; normal
task/Workspace/Secret tools cannot run under it. Already available external
readers and assistant-owned browser sessions are also valid for a personal
request under their existing ACL/login. Ordinary owner intake supports native
browser input subject to the current receipt. Account setup, protected Secret
input and sensitive external actions use their own admission. A real Task/Run
is only needed by operations that depend on it. Native original-body
confirmation is host-only and not a model tool. Genuine owner linked native IDs,
current incoming/original message flags and source/project/company ACL are
independent of natural command assessment. Clear owner commands need no second
approval; ambiguous context uses the SAME owner questions with Other+text.
See the schema-v9 inbox contract for cancellation, restart and per-event routing.

Simple questions, clarifications and status updates belong in the original
verified owner-private Telegram chat via `reply_owner`. They do not create a
task, Workspace Run or Trelio question. Use an in-app question for a durable
decision or approval that needs it. For an existing task, start with the
native `search_tasks` operation, then read the exact task. Before an incoming
private Telegram turn starts, its protected pass selects the full native
company-read catalogue. The host takes ordinary definitions from that
catalogue instead of combining a separately curated search subset with task
tools. This keeps the original catalogue size limit and current ACL. Task-only
search excludes Workspace files and stays usable while the full company index
is preparing. Company-wide findings use shared search and exact source reads. A failed, unavailable
or incomplete read is a limitation, never an absence claim. Encrypted snapshot
refusals distinguish fixed JSON, envelope format, payload binding, reference
coverage stages. These codes expose no field values,
identifiers, counts, paths or native exceptions, and never permit a read retry. Source rules remain
context and the answer cites the verified native source in the original chat.
Self-contained greetings/arithmetic need no company search. Clear direct
work commands about existing tasks select one native accepted assignment via
`route_existing`/`taskId`, after exact source reads. Other tasks are context for
that worker; missing assignment/access needs the owner question, never a duplicate
card. A new independent goal or an explicit owner request for a separate card
selects `create_task`. The intake itself
still cannot execute external mutations; ordinary task-pass authority owns the
action. One original has one executor, preserving existing goal/cadence. The native one-attempt receipt, exact
peer/revision/key and signed provider >=2.16.0 fence native rich conversational
sending. V2 private stdin uses the SAME Telethon Markdown parser for send and
read-only text/entity verification; v1 literal compatibility is verify-only.
No model-selected recipient/account/local-file/schedule or human transport is accepted.
Optional replyFile names ONE exact accepted Workspace original. The production
MCP preparer uses the SAME pinned file reader and fresh observed native proof
while still LEASED, then adds its reserved capability. Native current head and
BOTH assistant/owner ordinary ACL bind UUID/head to the immutable reply receipt.
Prepare caption/private-input bounds before that commit in BOTH content modes,
using the SAME actual versioned private-pipe codec. Malformed UTF-16, NUL and
JSON-escaped overflow refuse while still LEASED; a raw character bound alone
does not bound the wire. Native admission and
the final spawn repeat selection/head/ACL; changed/denied reads never upload.
The <=20MiB original and <=1024 UTF-16 caption are ONE forced-document effect.
Persist verification metadata without local path in the SAME protected runtime
slot before the existing SQLite send fence; SessionEnd retains it and final
settlement removes it. Lost results verify actual native text/entities plus
filename/size/streamed digest, without local file, upload or another send.
The completed native-call witness preserves original text byte-for-byte,
including legacy plain leading/trailing whitespace; it is never trimmed as an edit.
Captionless voice keeps its original media metadata/file through the SAME
intake context. After genuine read confirmation, only the fixed signed ready
local-ASR processor may supply machine-generated text; its one-attempt durable
claim and protected runtime binding prevent duplicate starts on context reads.
Missing setup/unsupported platform preserves audio and reports the cause. No
source replay, business Task/Run, automatic installation or Telegram quota.
See assistant-inbox original-media contract for bounds and failure behavior.

The required question stand pins BOTH public runtime and provider source and
uses real native PostgreSQL/HTTP/OS storage/crypto/SQLite with actual SDK parser
and original bytes; only external Telegram and model choices are synthetic.
Native positive settlement is a fixed device endpoint over the original receipt,
not a new business action/approval; current device/source/owner ACL remains live.
An expired intent whose send fence is independently absent may finish only as
native `reply_abandoned`: exact terminal turn UUID, original protected pass and
atomic SQLite no-send fence precede the fixed device request. Unknown/attempted
sends retain verify-only recovery; negative settlement never clears business
health or replays a question. See inbox schema20 for the durable boundary.
See [reply receipts](assistant-inbox.md#verified-owner-intake-schema-v9-reply-receipts-v16).

For signed Telegram >=2.14.0 the model-free poll explicitly opts into native
`account.updateStatus(offline=false)`. Older releases receive no unknown flag.
The provider never forces offline or alters privacy settings; Telegram controls
visibility/expiration. Presence failure does not discard a valid page or repeat
a send, and last-seen is not proof of the poll schedule/processing/ACK.

Owner-selected existing managed accounts can gain an additional company binding
through the SAME native source registration and `prepare_assistant_source_account`.
An immutable origin source/revision supplies SAME device/provider/account evidence;
BOTH owner/assistant memberships and project permissions are rechecked on each
native admission and after package materialization. The SAME account catalogue
atomically commits `bind` with a top-level native intent receipt and revision CAS.
It verifies the origin binding still exists, preserves all account/session bytes
and old bindings, never imports human legacy sessions and never launches a provider
or repeats login. An existing target binding without this exact receipt cannot be
adopted. A lost response may read back only that same intent/current binding.
Receipt metadata never enters account records/provider environment. Public CLI
cannot supply native receipt/origin overrides. These source operations remain
plain-only until their independent encrypted adapter is connected.

Intake uses a presentation-only `x-trelio-assistant-capability-profile:source_intake`
view on the SAME `/mcp/assistant`. It is fixed at session initialization and only
narrows discovery: task view omits intake tools; intake view exposes status and
two native intake tools. A view change fails rather than upgrading that session.
The protected pass discriminator chooses the execution session, never model
arguments. Header alone supplies no native authority; strict original
schema/proof/device/source checks remain in each handler.

Desktop caches a chat catalogue before the first intake. The ordinary task
catalogue retains the two native intake definitions before pass activation.
The coordinator activates a verified private intake before the owned Codex
connection, which then lists the complete ordinary native company read
catalogue with the same intake definitions. That initial catalogue includes
task-only search and exact task reads. Each native definition comes from the
same scoped service and the connection keeps one deadline for metadata.
Execution always rechecks the live pass and the native object permissions.
The same two-name policy also crosses facade/current-worker dispatch; a metadata
listing alone is not a successful executable tool. A real serial stdio regression
exercises context and reply through that worker, managed argument seam and native
MCP transport, with no task call from the intake.
Legacy catalogues with neither intake definition stay legacy; a partial pair
fails. No schemas are copied or inferred.

Both raw native catalogues AND their combined model projection retain the
65,536-byte bound. Only if needed, the projection omits equivalent MCP annotation
defaults and a root draft-07 declaration proven to use the ref-free vocabulary
shared with MCP's default dialect. Unknown keywords, refs/IDs, tuple items and
non-equivalent dialects retain their declarations. Every description, property,
constraint and business value remains intact; actual native validators never
change. If the lossless projection still exceeds the bound, discovery fails.
Effectless terminal owner-intake recovery is described in the inbox schema17
contract: no body read, positive native cancellation and independent terminal
marker, bounded fresh fingerprint, preserved originals and a fresh visible
restricted chat. This never renews/replays an uncertain send.

The current signed request worker reports this catalogue fingerprint even when
maintenance is blocked, so the existing long-lived facade emits its ordinary
`tools/list_changed` notification without clearing a health latch, restarting
Codex or replaying a call. No new endpoint, plugin ABI or executor.

### Encrypted source and exact public task skill

Stable encrypted source discovery/health/known-route/committed ACK uses the SAME
native structural service and BOTH current memberships/project scopes. Monitor
resolve/package carries only the exact source UUID/revision. Encrypted taskless
intake read and owner reply validate the SAME native-selected package URL with
their own source UUID/revision; missing, extra or changed selectors refuse before
download/provider launch. Owner setup and
taskless intake retain their separate content adapters; no inherited permission.

The existing signed resolver/package returns a native-selected connection config
ciphertext bundle for the assistant's active managed recipient/current epoch.
Public platform_verified packages without Secret capabilities/bindings stay
public/plain. Source and task profiles use ONE common field hydrator with injected
exact payload resolution (max 8 payloads/256 KiB native bundle); neither can call
the human general payload resolver. Keys stay in the SAME managed OS slot. A lost
already-prepared slot is refused without creating a replacement identity.

Encrypted get_agent_skill is a closed native descriptor, materialized through the
SAME task pass/proof/runtime resolver/native detail builder and response projector.
Only the current assistant's personal skill rule is selected. Its ciphertext and
config are locally opened before projection. The usual skill_run continuation
and SAME signed loader/process engine require independent native task authority;
private/unverified/secret-backed/setup remain independently gated. Remote MCP declarations use the separate adapter below. The final resolve
rehydrates and compares current config/local identity before a single provider
launch. Config/recipient/release/assignment changes do not cause a retry.

The exported pure `parseAssistantSourceReadReference({skillId, arguments})`
shares the exact SourceReadObserver grammar with encrypted pre-send privacy
admission. It reuses `splitAccountArguments`, accepts only Telegram/email/MAX
`read-reference` with the four exact structural flag/value pairs and optional
one UUID local-account selector, and returns frozen provider/event/revision/
conversation/account coordinates. Unsupported skill/command returns null;
malformed recognized reads fail `ASSISTANT_SOURCE_READ_REQUIRED`. Numeric native
IDs, provider-bound opaque conversation keys and revisions cannot carry query
or message prose. It performs no I/O and grants no account/source/task authority:
the observer still matches the original inbox ref and repeats every native
scope/route/pass check. Other encrypted task argv require their own sealed
content adapter; a signed command prefix alone is not plaintext permission.

The SAME native Codex stdin validator accepts provider-bound Telegram/MAX
chat-message and email UIDVALIDITY/UID references. Mixed prefixes, extra content
or sender/owner claims fail before process launch; source refs never enter argv.
An actual adapter test checks stdin delivery and positive native read-back.

The connected synthetic MAX test uses real managed identity/HPKE/AES fields,
signed monitor and task read-reference subprocesses, SAME SourceReadObserver and
SQLite route/read/selected-processing journal, then native ACK and uncertain
verify-only read-back. Native backend tests independently enforce genuine
observed task proof, exact encrypted personal-rule selection, accepted material
and recipient/source/epoch/assignment denial. A fixture/native processing receipt
is not a live Windows/provider business E2E. Native released capability admission
and post-release live acceptance remain distinct evidence.

### Managed encrypted task/intake content

The current managed company OS identity and SAME P-256/HPKE, rich-text
normalization, payload protector/collision comparison and exact native bundle
hydrator implement owner dialogue, task text and taskless direct-command intake.
There is no second executor/vault, human remembered key, OAuth or human MCP server.

Before private signing the host rejects all incoming model markers and transport
metadata. It stages only its freshly protected native field inventory against the
exact genuine task/intake target using the existing payload routes. A current
managed signature binds tool, target, fields and phase; preparation consumes no
observed tool nonce and has no domain effect. Collisions use SAME selected native
read-back plus local expected plaintext equality. Final tools/call is sent once,
with independent native observed proof, ACL/CAS and owner policy.

Canonical native owner previews are locally hydrated and protected as a complete
question/opaque intent. Original native ciphertext markers stay in the final CAS
snapshot. No plaintext digest/body or new journal is introduced. Current cipher
revision/signature inventory belongs to the existing native version-2 intent
seal; rewriting question/intent invalidates approval. Plain v1 is unchanged.

Native-selected recipient bundles are process-only and never grant a general
resolver. Taskless source context rebuilds full company/project/assistant-profile
authority with the SAME local instruction projector after hydration. Its exact
owner body proof and current linked native identity remain mandatory. A positive
created/waiting-owner terminal response may be read back without pretending its
old lease is still executable. Local choice/Other and UTF-8 checks precede
encryption; an owner answer still grants no sensitive action permission.

Arbitrary private Secret metadata
retain separate encrypted guards. Unsupported arguments
fail before remote tools/call. Ciphertext uses the native-selected approved data
plane; a failure never falls back to canonical HTTP. Real HPKE/signed native and
SQLite fixtures are not a live Windows/provider business E2E or release claim.


### Encrypted typed custom-field values

`update_task_custom_field` reuses the SAME managed device/profile/protector and
native custom-field writer. Before encrypting a value, the existing signed
preparation cell reads only the exact active field's type, revision and structural
option IDs; raw values/names/labels never enter this discovery. The common protector
receives this trusted native type through an internal callback, never a model
hint. Text is protected; canonical date/number/boolean and exact option/member/group
references stay open. Invalid prose in structural slots is refused before HTTP.
The publication binding carries the field revision, and the native handler rechecks
current definition/module/project/task ACL and task CAS under row locks. There is
no second normalizer/executor/config resolver/vault or business retry. Plain
custom-field behavior and the common protector's existing mirror path remain
unchanged; native precision, eligibility and idempotency remain independent.


### Encrypted ordinary skill argument vectors

The public `continue_assistant_workspace_action` predicate selects only
`operation=skill_run`; Workspace lifecycle and private Secret operations retain
their independent adapters. Before remote MCP, the SAME managed protector encrypts
the complete original `parameters.arguments` vector as `skill_arguments_json`.
Native transport receives an empty structural vector plus its canonical opaque
`encryptedArguments` reference and the SAME private preparation/publication binding.
The existing preparation cell repeats genuine task/device/pass/current recipient
and strict native operation validation; it creates no command execution or owner
consent. The ordinary continuation repeats those checks, current public verified
secret-free release/project/runtimeSession admission and returns only the exact
native-selected ciphertext bundle. Old raw encrypted calls get the explicit
`ASSISTANT_ENCRYPTED_SKILL_ARGUMENTS_REQUIRED` refusal, never a fallback.

The SAME local hydrator opens the whole vector and compares it with the original
immutable input before removing its transport marker. Only then does the ordinary
continuation validator/executor run its unchanged signed command policy, account
namespace, source observer and bounded native process. A missing bundle, changed
vector, model marker/transport hint, mixed plaintext vector, revoked recipient or
changed admission fails closed without a child invocation or domain retry. No
second executor/provider grammar/key/vault/endpoint, plaintext digest, SQLite body
or human auth alias is introduced. The original input bounds and provider sending
approval rules remain independent; this content adapter grants no message authority.

### Encrypted interactive source setup

Explicit owner registration/create/bind/configure/login/verify_login is structural
metadata in stable encrypted mode; it grants none of the provider's human input.
The SAME source resolve/package profile binds the exact setup source/revision and
opens only native-selected config ciphertext with the existing managed recipient
and local hydrator. Account creation/bind uses the same immutable catalogue
receipt/CAS and existing sessions. Fixed provider forms/QR/2FA and separate
passive verification keep their original command, OS protection and deadlines;
no human session import, credential copy, unattended login or new executor exists.

Before final native delivery the origin of an additional-company binding is read
again independently of its target. Pause/revoke/membership or envelope loss stays
a refusal; it does not switch company/account or retry an uncertain setup. Empty
creation, saved configuration and window close still prove no provider login,
owner sender identity, polling, body processing or ACK. A separate passive native
verification remains required and cannot open a form or gain its longer budget.

### Encrypted comment mentions

Before sealing create_comment/update_comment body_json, the host reads only the
current exact task audience through the existing managed preparation cell. It
uses the SAME exported human rich-text canonicalizer, then selects only eligible
member/group IDs from the resulting document. Group membership stays native;
unknown nodes refuse before body staging. The complete encrypted body remains
in the SAME payload codec and signed argument target.

Hidden commentMentions is private host metadata signed with preparation/publication,
not a model-selected recipient override. Native current task ACL and common
comment/notification resolver repeat selection; SAME operation intent includes
the structural set. Edits compare canonical previous mention rows, avoiding
repeated notifications for retained mentions. Removal/re-addition behaves like
ordinary comments. New hosts always send the set (including empty arrays); legacy
missing metadata grants no selected-ID notification authority. No plaintext body,
new company directory, group membership cache or notification executor is added.

### Encrypted own-Run cancellation

The SAME generic managed protector builds the existing audit payload type
agent_workspace.cancellation with cancellation_reason. Human audit upload reuses
that same payload/signature builder; the assistant never calls human OAuth, the
human cancellation retry loop or local cleanup. Only nativeTool=cancel_agent_workspace_run
selects this fixed type. The existing opaque HMAC ID derivation binds the
immutable staging intent to its exact Run without a plaintext reason digest or
local journal. On a collision, SAME selected-cipher read-back and local expected
value comparison confirm only the original intent; another reason fails before
the business call. No domain mutation is automatically retried.

The native preparation and final MCP tool independently repeat the genuine
task/pass/device, own initiator, Run state, current recipient and signature.
Shared mutation authority repeats scope/model/target checks before native commit.
The common cancellation service owns fencing, status and exact same-marker
read-back; accepted history, files, goal and cycle remain intact. Successful
ciphertext staging alone is never a cancellation receipt.


### Signed human-input setup declaration

The SAME signed `trelio-secret-setup.json` v2 optionally declares
`humanInputCommands` with strict `{id, purpose:"authenticate_existing",
arguments, maximumDurationMs?}`. These existing-account authentication commands
contain no Secret/env/value/registration fields. They require `local-session`
and host >=3.18.0; Secret commands still require `secret-checkout`. Empty
`commands` is allowed only for a nonempty v2 human-input declaration. Both lists
share unique IDs and exact argv; no wildcard, prefix or model slot is accepted.
An optional integer duration is 60,000–600,000 ms and cannot extend the original
native deadline. The reader selects signed argv by commandId only. An ordinary
task prefix cannot execute any declared human-input argv. Native exact owner,
account, device, artifact, human-input grant and the common process/catalogue
remain separate requirements; parsing a declaration never authorizes a launch.
Native `shared_runtime_setup` describes an available setup/consent path, not
proof that the selected account requires login. The stdio facade selects the
SAME small setup presentation only for an explicit `connection` section read
with account setup, or independent pending native runtime consent. Ordinary
`instructions`/`execution` reads select task presentation even when the skill
declares login, retaining `skill_run`, task context and Workspace lifecycle.
The existing list-change notification restores a previous setup view without
a new chat or replaying a call. The fresh worker projects the same existing
execution state for plain and hydrated encrypted results before forwarding;
already loaded older facades therefore also retain task presentation without
a Desktop restart. Native descriptors, consent and all command guards remain
unchanged. Owner request/read-back and the returned
`skill_account_setup` effect then use the advertised small setup view;
`get_assistant_status` returns ordinary task tools. This changes presentation
only: device consent, exact account-login approval, pass/proof, single-attempt
receipt and actual login verification remain independent.

### Company Secret use

Existing `secret_list` with `parameters.holder="company"` reads the SAME exact
active task + parent scopes and native permissions. If instructions refer to
another task, an exact native task read may supply `parameters.sourceTaskId`;
only that task's own cards are listed, subject to its own same-company ACL.
The original pass remains the only task execution authority. Plain metadata
is unchanged; encrypted metadata is a native-selected managed snapshot, hydrated in process
with the SAME recipient/field codec. The ordinary private list is unchanged.
No values, general payload resolver, new cache or extra grant are exposed.

`secret_list` is metadata-only and omits `runIdentity`. A narrowly recognized
otherwise valid call with that forbidden Run selector returns a static input
diagnostic and the exact corrected read arguments before private/native I/O.
Both plain and encrypted routes use the same pure argument predicate. Unknown
or multiply-invalid input receives no correction; no read is automatically
replayed. The explicit corrected call repeats ordinary native ACL/admission,
and a real access/encryption failure is never converted into this suggestion.

Existing browser and signed v2 authenticate continuations can USE a company
card without changing its holder. Native current assistant membership, Secret
checkout ACL, current task Run, pass/device/model policy and one-use consumption
all remain independent. Company audit retains its original company/member actor;
private cards retain their original global assistant actor. Owner consent never
widens company Secret rights. `use_granted_secret` keeps its current ordinary
policy; create/reveal/export or unrelated sensitive work is not authorized.

A company signed recipe additionally pins the current connection, binding key,
original stored config/ciphertext-reference SHA and public artifact coordinates
in the SAME immutable grant. The native signed declaration selects its Secret,
field and child-only environment. Config redirects, rebinding, rotation, scope
loss and revocation stop the old grant before consume; no automatic retry or
new executor is added. The common Secret consumer selects keyring versus E2EE
ciphertext; the SAME local decoder opens only granted fields and discards all
provider output. The native encrypted secret-backed company connection setup
still has its own closed owner/config capability; this use adapter alone does
not enable or declassify that setup flow.
### Managed Remote MCP profile

The genuine assistant reuses `trelio-remote-mcp.mjs` declaration resolution,
credential form, S256/OAuth callback, refresh vault, doctor, policy/tool/schema
selection, HTTP/session and call implementation. There is no second provider,
HTTP executor, vault, human session import or automatic login. PAT/OAuth input
and provider consent remain an explicit human action in the existing protected
local UI. macOS/libsecret vault accounts as well as PAT/DPAPI paths include the
managed assistant/device namespace; identical company/member/skill identities
cannot read a human or another device's stored session.

The SAME `/api/agent-skills/remote-mcp/resolve` accepts only the current genuine
device/task pass, native skill/project/member/release access and fresh observed
proof. Human 12-hour admission caching is disabled. Encrypted declarations and
private titles are native-selected field markers (`remote_mcp_config_json`,
`title`) plus at most eight exact payloads/256 KiB for the current managed
recipient/envelope/epoch. The shared skill hydrator opens only these bytes and
native-selected guidance; no general company payload resolver is enabled.
Native send and local delivery recheck current assignment/recipient/release.
Public/unverified executable admission, company connections and Secret grants
remain independent; this adapter cannot bypass their gates.

A native `get_agent_skill` Remote MCP result changes only presentation to the
existing session-fixed `remote_mcp` capability view. It exposes the SAME live
connect/doctor/call schemas, task core and owner question/action tools. The
existing stdio `notifications/tools/list_changed` refreshes discovery; no plugin
restart or new authority/session is manufactured. `get_assistant_status` returns
the ordinary task view. Wrong/dropped/swapped headers and hidden methods fail;
both complete native inventories and model projections keep the 65,536-byte
bound. The `skill_setup` presentation seam follows the same narrowing for native
setup/consent; missing native operations are not advertised. Input/output/HTTP
bounds remain unchanged and schemas are never copied into the host.

For each original call, the facade and current signed request worker select the
applicable native catalogue before schema validation. Ordinary task/Workspace
calls use their existing task definitions after a setup or Remote MCP read.
Company discovery uses its normal native session. Explicit setup and Remote MCP
operations keep their own validators and independent owner decisions even after
ordinary work resumes. A loaded older facade may still pass its last presentation
to the current worker, which makes the same selection. Calls keep their original
arguments and native pass/proof. Real refusals and malformed input stop without
retry. The source-intake allowlist still takes precedence over task presentation.

Reads retain exact allowed tools and live provider read-only annotations.
A write uses `request_assistant_action` for `call_remote_agent_skill_tool` with
FULL arguments and native declaration snapshot. Owner free text is not approval.
After fresh declaration AND provider-tool checks the common call engine spends
the exact sealed native decision immediately before its sole external request.
The committed structural receipt means `attemptAdmitted`, `providerOutcome:
not_observed`, `replayAllowed:false`; it never claims delivery or business success.
Lost consume responses, provider errors or unknown results do not replay consume
or `tools/call`. `get_assistant_owner_question` can read the applied receipt;
provider read-back/reconciliation requires a separately allowed read. Full
arguments remain in company-protected intent/`remote_arguments_json`, never in
SQLite, generic metadata, logs, argv or environment. Planning/final admission use
the same immutable marker derived from the original clientRequestId.


### NEW company Secret host continuation

The same protected Secret profile admits `secret_company_create` only from an
original `create_company_secret` owner decision: neutral card type, exact active
task Run and `empty|generated|protected_input` source. Native context selects the
ordinary task-scoped corporate card and audience. Model values/paths/credentials
are absent; native derived card ID is selected from that exact response before
PUT. SAME managed device key/password engine, company Secret metadata/value
codec and atomic native writer serve both plain and E2EE companies. Human
permission flags emitted by legacy generic composers are discarded, never used
as assistant authority. Company card values are not moved into the personal pool.

Protected input uses the shared local form with a native one-shot `begin` in the
existing operation ledger before showing it. It reads the original pending
attempt again after human delay, then submits once. Unknown begin/save performs
one exact structural receipt read-back; it never retries HTTP writes, reopens a
form or collects replacement bytes. A committed receipt returns before key/input;
pending is an explicit unresolved attempt, not readiness or success. Only native
card/version/ACL/audit/decision/receipt atomic commit confirms storage. No extra
runtime module, vault, executor, clipboard/file import or source body journal.

### Owner-reviewed managed local-account authentication

`setup_skill_account` is the SAME sealed owner action for an existing-account
login/configuration, not website signup. The owner selects exact native
skill/release/device/account and signed `authenticate_existing` command ID.
The native admission receipt names the current artifact, original stored config
hash, member/company binding and a bounded human-input budget. It consumes
permission once; a lost result is reconcile-only and never reopens a form.

The host obtains the recipe through the SAME signature/manifest inspector.
Encrypted private recipe JSON stays inside the existing managed payload and
owner seal; the final host reselects it by the exact package hash and command ID.
No model argv, Secret/env overrides, provider profile paths or legacy imports
are accepted. Native/model discovery exposes command IDs only. Request
`get_agent_skill` sections `instructions`, `execution`, `connection` to enter the
existing setup presentation; an ordinary skill read keeps the task view.

The SAME managed catalogue either atomically creates the neutral empty account
for that intent or selects an already-bound account of this assistant/device
and company/member. It never adopts a human/unbound other-company entry,
rewrites labels, binds implicitly or creates a duplicate during relogin.
The SAME signed process then opens the protected existing-account handoff;
its original monotonic budget is capped by the first observed native lease,
including inspection/account/bootstrap time. No terminal stdin/value delivery
or unattended login is introduced. Complete provider stdout/stderr remains
private. Handoff exit/window close returns only `loginVerified:false`; a
separate fresh native provider probe is required before claiming a usable login.

### NEW private protected input

An explicit neutral `create_private_secret` source `protected_input` binds its
card enum and original own Run to the SAME persisted native owner action.
`secret_input` uses the existing company/private NEW producer implementation,
shared protected form/loopback and structural begin/save/GET receipt protocol.
The native private writer retains assistant AAD/keyring and NULL company columns;
task purpose/question stay company-sealed and require the current recipient.
Legacy empty/generation approvals never gain capture authority. Unknown/pending,
cancel or form opening cannot mean saved or reopen input under that old intent.
No model value, browser/file/session extraction, new vault or runtime module.

### Owner-reviewed NEW external signup

A signup is separate from existing-account human-input login and from Secret creation/use. Request `create_external_account` with exact HTTPS `siteOrigin`, `purpose`, `intendedHolder:assistant|company` and bounded full `signupPlan`. The SAME owner question/decision reviews the whole plan. After approval, native `external_account_admit` continuation consumes it once and commits a structural receipt BEFORE site effects; a lost/replayed response only returns `mayExecute:false` with the same receipt. It never starts a site or proves account success.

Use only an existing permitted browser/provider route on the approved origin. Missing registration capability is a concrete blocker, not permission to extend an `authenticate_existing` recipe, bypass service terms/human login/public publication controls or spend money. Separate Secret ownership/create/use/capture authority supplies protected values without model exposure. Verify fresh site/provider state and save useful accepted task evidence before reporting success. Unknown outcomes stay unresolved; no automatic signup replay.

In encrypted companies all origin/purpose/plan leaves use the SAME managed field protector, native preparation/current-recipient/signatures and process-only hydration. Planning and admission derive the SAME stable field coordinates from the original request UUID; no plaintext origin/plan/body or second vault/executor is introduced.


### First outgoing reply routing

Explicit provider `send --conversation-reference` retains the immutable argv and
ordinary sending authority. New TG/email/MAX provider versions return an opaque
`conversationReference` from the SAME native monitor account/thread scope. The
common `skillCommand` captures exactly one signed process, then invokes the task
profile's optional outgoing observer. No provider stdout/body/key is persisted
by this observer, copied to a log or sent to generic metadata endpoints.

The observer only returns `assistantSourceConversation` for a positive immediate
send: `state=ready`, original provider `conversationKey`, native candidates
`[{sourceId,sourceRevision}]`, `automaticRetryAllowed=false`. Native source reads
are restricted to the current company/device and the account already selected
by the common catalogue. Project source must match the resolver project; MAX
requires the registered canonical `--chat` for an exact-chat source, or native
account-root discovery admission for an account-wide source. Source state/revision,
account/project and original pass/thread/assignment are rechecked after capture.
No key is computed by the model or host, and no whole source inventory is shown.

The worker uses the existing `bind_assistant_source_conversation` with one exact
native candidate, the provider key, fresh task snapshot and stable request UUID.
This optional nonexclusive correlation still needs task/source/ACL/CAS/proof.
Each later inbound batch needs independent per-original classification before the
existing route/inbox/coordinator may wake its selected permanent task chat; a hint is no route receipt, owner identity, new-task
command, original-body read, processing proof or ACK authority.

Optional hint, source outage/revocation, malformed key, missing selected source
or changed pass produces only `state=unavailable`; an already positive send is
preserved without any send replay, login or alternate transport. Preview,
scheduled, partial or unknown sends do not claim ready routing. Existing output
bounds remain unchanged; absence of a hint is unavailable. Email uses incoming
INBOX UIDVALIDITY plus its generated Message-ID through the existing thread
parser, never Sent UID/folder; SMTP-only cannot establish this incoming route.
Missing reply thread headers or a changed namespace remain explicit limits.

Native bind/route guards are exercised by backend PostgreSQL tests; runtime
fixtures separately exercise actual signed child/account/capture and the
first-send → bind fixture → incoming reply → same-thread coordinator sequence.
They do not assert a live provider exchange or Windows business acceptance.

### Scoped encrypted creation metadata and published guidance

The SAME exact task POST snapshot also selects one closed context read: project
creation metadata, company/current-project guidance, or one published procedure.
Native task/device/pass/proof, stable mode, current recipient and ordinary
project CREATE/dependency ACL remain independent. It is not a company mirror or
general payload resolver. Original queries/hints never cross MCP/HTTP: the host
sends a fixed platform placeholder, keeps the original only in the invocation,
verifies the native scope descriptor and restores the leaves for the SAME local
ranking/hydration code. Native procedure IDs and scope cannot be substituted.
Creation metadata reuses the native human projection and SAME scoped authority
builder. No new journal, content field, cache, index, outbox or crypto engine.


### Company-private recipe and company Secret intersection

A current company-unverified runtime may use an existing configured company
Secret binding only with BOTH independent native executable device consent and
the ordinary card ACL/own active Run/one-use grant. It remains unverified code.
The public verified predicate and the shared human settings writer are unchanged.
New opaque private connection setup is unavailable in that common writer, so
this adapter covers valid configured/migrated connections without inventing an
editor or plaintext fallback.

For encrypted private artifacts, the SAME bounded signature/TRELIOE1/manifest
inspector selects one signed v2 authenticate command. The existing managed
protector seals the whole recipe into `skill_setup_command_json`; its P256
preparation/publication includes the exact structural descriptor. The native
grant retains only versioned ciphertext inventory/reference and current
fingerprint. Only after that exact native response may the host restore its
locally inspected argv. The SAME account/package/process/secret-exec engine
checks it again and consumes one native grant late; provider output is discarded.
Changed recipe, consent, recipient, connection/binding/config, ACL or Run refuses
before consume. Inspection is never login or business-processing evidence.

<a id="codex-usage-monitoring"></a>

## Codex usage monitoring

The existing signed background tick calls fixed native `account/read` and
`account/rateLimits/read` through the SAME bounded App Server adapter, before
model work. API-key/Bedrock report unsupported; unavailable data is not zero.
The pure projection prefers `rateLimitsByLimitId`, falls back to `rateLimits`,
and retains every returned primary/secondary duration/reset/percentage. Either
slot can be the 300-minute or 10080-minute window. Never export account/email,
plan/limit labels, balances, reset credits, upsells or native errors.

The SAME device client owns fixed GET/POST `/runtime/codex-usage`, strict snapshot
validation and independent revision/request UUID. No MCP/model tool, secret,
owner click, plugin/hook change or business pass is needed. Backend precedes
this runtime in rollout. A failed POST is not retried; later polling first reads
native state and the durable CAS. A native read failure preserves the previous
observation, especially its confirmed block. An unavailable device read cannot
guess that an old block disappeared. No local quota file or credential is added.

Backend owns default-on per-assistant below-10 preferences, once-per-window
receipts, mandatory block/recovery notices, owner ACL and messenger late guards.
An ordinary quota bucket alone can pause the whole device; another model bucket
must not block otherwise available models. Included usage denial plus explicit
absence of credits confirms a pause; available paid credits are considered.
Native spend-control/workspace-credit denials take priority. Percent/reset clocks
never prove a block or recovery. Unknown/unsupported readings do not clear a
confirmed pause, or any independent login/hook/dispatch latch.

During a confirmed pause the tick continues model-free source polling, preserves
all queue/pass/native-start/unknown-operation receipts and skips model work.
After a fresh positive observation the ordinary coordinator resumes; this is
never permission to replay an uncertain external action. Observation happens
on the existing five-minute supervisor cycle and never wakes a model for itself.

## Read state and visible chat names

The exact source-intake body materialization boundary enables native read ACK
independently of a reply, task or Workspace Run; see inbox schema v18. Reference
polling is not a read. Business processing still requires its selected original
slots and material outcome. The host keeps unknown provider attempts verify-only.

After the second GUI READY, the SAME public App Server `thread/name/set` assigns
a human-facing initial name to that exact new chat: «Работа по задаче Trelio»,
«Переписка с владельцем» or «Разбор входящих сообщений». The internal bootstrap
marker remains solely a delivery locator, not the user-facing title. This
cosmetic RPC adds no model turn, second chat or queue replay; a naming failure
cannot invalidate positive execution evidence. Existing human-renamed chats are
not overwritten on continuation.


<a id="readonly-owner-question-recovery"></a>
### One post-fix reply-only owner-question recovery

The owning native source engine may restore one private owner question only
from the SAME immutable `reply_abandoned` receipt, expired old lease, absent
local provider-attempt/message fences and a complete exact terminal native turn.
Its bounded full-history reader accepts only own context plus unchanged company
search preparation ending in the structured hard timeout, optionally followed
by a positively refused `reply_owner`. A native `read` label or prose is not
proof: the sole shell exception is the exact literal public assistant bootstrap
SKILL read through a system PowerShell executable or a freshly verified
Microsoft-signed PowerShell file. Portable/WinGet paths are never guessed: only
the fixed profile-free system reader inspects Authenticode and product identity,
with the candidate path on private stdin, a 5-second bound and closed output.
The candidate is never executed by recovery. Native waiting/reasoning is inert;
an arbitrary shell, extra command or non-public target still refuses before
inspection. Other tools/actions, unknown
items, an uncertified later or duplicate turn, missing full coverage, a result without the exact
structured code, or an attempted/unknown provider send remain closed. No history,
query/body/native command or content hash is persisted or sent to the backend.

Permanent owner chats may already contain later independent commands. The host
may skip at most eight of them only when the SAME journal records each as a
settled `created` original with matching account/owner/source/revision/conversation,
no send/abandon/recovery fence and a different original event. It fetches each
exact native intake afresh: `created`, confirmed private-owner read, a real task
UUID and the SAME immutable local receipt are mandatory. The historical local
`created` task cell may be null; it never substitutes for the native task UUID.
Inventory includes unknown/unsettled rows; a ninth row refuses, not truncates.

The full native history must then match every selected later delivery exactly
once before the original failure. Each completed error-free turn permits only
one context read, optionally one project-selected context read, then one
successful `resolve_assistant_intake(create_task)` whose structured receipt
matches that fresh native original/source/thread/task/receipt. Context prose is
not inspected or treated as authority; its native content-only result is valid.
An arbitrary shell/provider/tool, attempted reply, missing/failed call, extra
user/resolve, unmatched receipt, unknown intervening turn or duplicate marker/turn
still refuses. Every bounded full-history page remains mandatory, even when the
original is on a later page. These minimal structural proofs are ephemeral host
options, not model tools, journal authority, new backend protocol or Task/Run
permission for the recovered question. Later tasks are never repeated or changed.

Only the separate dispatch-refusal profile may also certify a later independent
read-only owner reply. Its SAME settled local original must retain a confirmed
positive provider message/receipt, no abandonment/recovery/current-capacity
fence and a different event. Fresh native REPLIED/private/read-confirmed/task-null
with the exact same receipt/source/revision/account/owner/chat is mandatory.
Full terminal history permits one context, successful read-only company tools
and one successful reply_owner with that native structured receipt. Its answer
is not inspected as authority or repeated. The combined creation/reply successor
bound remains eight, with unique markers/turns/proofs and complete pages;
unsettled, unknown-send, failed, impure or missing successors refuse. Other
recovery profiles retain their creation-only exception. These transient
structural proofs never become model tools, HTTP payloads or journal authority.

Only a changed trusted native/runtime prerequisite and native protocol version1
permit a new child. Schema23 adds nullable structural witness/prerequisite cells
without rewriting an original. The old terminal receipt/start bits/model-read and
ACK basis stay intact. The existing total owner chain bound remains20; unique
parent binding permits just ONE post-fix reply-only child, not another recovery
chain or a reset of the old preparation's 600s+one600s budgets. This child is a
new ordinary native lease under the same original event/source/owner/account/
conversation/thread. Native SQL (deployed first) permits only a reply, no task,
route, dialogue, ignore, Workspace or Run. Runtime never changes model or effort.

SQLite saves the new begin-attempt fence BEFORE HTTP. An unknown response allows
only exact child read-back, never another POST or child ID. Native positive
admission is still unread; the normal signed exact-original reader, current
company ACL/authority, fresh hook proof and provider one-send/receipt engine
remain mandatory. A missing capability or uncertain witness cannot manufacture
progress, ACK, delivery or recovered business health.
The recovery invocation receives a narrow reply-only instruction while keeping
the original intake marker/JSON ABI; source text never supplies this authority.

Every NEW source invocation samples one observation budget from its original
native lease, bounded by30 minutes, with an independent nonrenewing timer. This
fixes a15-minute observer that expired before the unchanged600s+one600s search
preparation; polling does not renew a lease, restart old work or change the
preparation deadline. Old failed attempts keep their original deadlines.


The same pure terminal-history classifier can recognize a host-selected positive
technical reply after the exact structured company-read rate refusal. It requires
a completed error-free turn, unchanged preparing-only searches, no source reads
or other effects, and one completed reply_owner whose structured REPLIED receipt,
source/event/thread and private confirmed read match the fresh native witness.
Arbitrary prose, ready search, missing receipt, pending/unknown send and another
tool never qualify. This classification is distinct from absent-provider timeout
abandonment and conveys no permission to reopen an intake or send again. Only a
separate current native correction protocol may admit a bounded corrective child.

That SAME native positive-reply correction protocol also accepts one separate
whole-turn certificate for mirror-backed exact-reader failure: one context,
unchanged preparing searches ending in one successful `local_company_context`
READY, one to four failed `fetch` calls with the literal
`ASSISTANT_MCP_LOCAL_COMPANY_READ_FAILED`, at least one exact ID returned by
that READY, then one successful `reply_owner` matching the fresh immutable
native receipt. No successful/unknown fetch, extra tool, shell, changed query,
missing/duplicate terminal, unknown provider result or prose earns it. Its
closed witness is `company_context_exact_read_failed_reply`, distinct from a
rate refusal. Existing native capability, positive prior send, changed trusted
prerequisite, one-child/restart fences and current source/account/owner checks
remain mandatory. The original reply is never resent or declared absent.

An already reply-only child with a positive immutable CANCELLED receipt has a
separate continuation profile, advertised by native
`readOnlyContinuationProtocolVersion:1`. Journal schema24 adds no column or
historical backfill: its strict metadata codec recognises the disjoint
`readOnlyContinuation:true` discriminator. The parent must be complete/settled,
private/read-confirmed/task-null with its ORIGINAL lease expired and all local
provider-attempt/message/abandon fences absent. Ordinary body-confirmed intakes
cannot borrow this legacy continuation certificate; their independent narrow
file-read capability is described below. Pending/unknown sends and an unchanged
trusted prerequisite never qualify.

The whole exact terminal turn permits only context, unchanged preparing
searches and final structured `ASSISTANT_RUNTIME_REQUEST_CANCELLED`; no resolve,
READY, fetch or unknown action. The coordinator walks every immutable local AND
fresh native ancestor/receipt back to the original positive/negative anchor,
under the same source/revision/event/device/account/owner/conversation/thread.
Historical continuation links bind their previous prerequisite; cycles/missing
links, mixed correction/continuation modes and scope drift hard-refuse. Service
and SQL independently repeat native ancestry checks. Each parent admits one
child, sharing the unchanged total20-child bound across all recovery modes.
The child starts unread; no old lease, pass/ACK, receipt, model/effort or prior
preparation clock resets. SQLite saves begin-attempt before HTTP; lost admission
permits exact child read-back only, never a second POST. An eventual positive
original reply still requires current exact source/comments and the ordinary
native one-send/receipt/pass-release engine.

An ordinary FIRST private-owner intake that was positively CANCELLED after a
file-read failure needs the independent native capability
`readOnlyCancelledContextRecoveryProtocolVersion:1`. The existing continuation
protocol stays at version1 for old clients. Neither capability is inferred from
a runtime version, local metadata, error prose, cancellation alone or elapsed
time. Backend service and SQL must be deployed before runtime activation.

The original must be complete/settled, native-started, read-confirmed and private,
task-null with its SAME immutable receipt and ORIGINAL expired lease. It has no
earlier retry/recovery/capacity binding, provider-attempt/message/abandon fence or
consumed child. A changed trusted prerequisite remains mandatory. The unread
inspection hands only this due native-positive candidate to a fresh independent
read-only inspection instead of starving it with its own backoff; no admission
or result is cached as authority. Failed observation retains ordinary backoff.

The separate whole-terminal certificate accepts exactly one context read, one
to four failed fetches with literal `ASSISTANT_MCP_LOCAL_COMPANY_READ_FAILED`,
including between unchanged preparing-only searches. Every search retains its
same original query and the sequence ends in the exact hard preparation timeout,
then one failed `reply_owner` WITH a valid selected file and that SAME local
reader code. The entry prepares that file before native reservation. A successful
or unknown reply, text-only resolve, READY/successful fetch, other tool, foreign
pass, arbitrary command, mixed mode or incomplete/duplicate history refuses.
The sole existing verified public-bootstrap shell exception remains unchanged.
Native Desktop's single bounded JSON-text preparation block is validated as
the same complete schema; error prose/substrings never qualify.

Only the owning coordinator may then append one normal unread reply-only child
under the SAME original event/account/owner/source/chat. Its strict persisted
metadata reuses `readOnlyContinuation:true`; the host-only classifier selector
never enters native HTTP, model arguments or the journal. This adds no column,
schema backfill, source ACK, Task/Run, old lease renewal or second retry budget.
The original row remains immutable. Native service/SQL independently validate
the distinct root and every later continuation ancestor; unknown sends stay
fenced. The SAME begin-before-HTTP and GET-only lost-response reconciliation,
current source/file ACL, fresh original-body read and one provider attempt remain
mandatory. A recovered reply still needs its own live original-peer acceptance.

An independent native cancelled-context capability must survive the actual
device client's `beginSourceIntake`, `readSourceIntake` and `cancelSourceIntake`
response projection as `readOnlyCancelledContextRecoveryProtocolVersion:1`.
An absent field remains absent; the older continuation capability and caller
input never infer support. A present value other than exact numeric 1 refuses
the response without retry. This response metadata changes no request ABI,
recovery witness, model authority or provider/SQL admission.

An ordinary cancelled owner-source READ has a separate native negotiation:
`readOnlyCancelledSourceRecoveryProtocolVersion:1`. It never borrows the file
capability. Its complete error-free terminal witness permits one successful
scoped intake context, up to three failed context reads including one literal
scoped `ASSISTANT_SOURCE_DEADLINE`, and one final `reply_owner` refused by the
exact local arguments-preparation HTTP409 code before native reply reservation.
One failed empty-schema context read remains only that known read operation;
its prose is not interpreted. The only additional MCP calls are one refused
same-company setup inventory (`ASSISTANT_LOCAL_SETUP_TASK_ACTIVE`) and one
refused guidance read (`ASSISTANT_CAPABILITY_UNAVAILABLE`). Neither launches a
provider. Successful discovery, arbitrary tools/commands, files, other decisions,
foreign selectors and successful/unknown final replies fail closed.

The same ordinary-root immutable native cancellation/receipt, original expired
lease, private confirmed source, absent provider fences, changed trusted
prerequisite, one-child/20-chain bounds and begin-before-HTTP journal apply.
The new selector and witness label stay host-only; native HTTP retains the
existing `readOnlyContinuation:true` metadata and independently guarded SQL
root. The child is unread and REPLY-ONLY: no Task, Run, route, dialogue, old lease
renewal or replay. It must reread the exact current original and ASR through the
ordinary signed source engine. A completed matching transcription may be reused
by a compatible provider only after fresh original admission/full-byte checks;
an unknown decoder claim never permits a second decoder. Backend capability
publication must precede runtime activation. Existing minima stay unchanged.


A genuinely consumed SOURCE answer has its own independent
`answeredSourceRecoveryProtocolVersion:1`. Fresh native root reads return an
`answeredSourceRecoveryClaimId` only for exactly one ANSWERED source question,
no owner action, its immutable native answer-claim receipt and expired claimed
clock, private confirmed source and post-answer native runtime observation.
The complete source-deadline terminal witness still must match the frozen
original turn. A saved answer is data, never new approval or lease renewal.

Legacy begin remains permanently dialogue-denying. The SAME never-started
reply-only child may instead receive ONE separate fixed device admission through
`reconcileAnsweredSourceIntake`; it cannot borrow a pending/unknown old begin.
Fresh native changed/409 child read, sole consumed parent, exact root/source/
account/owner/event/thread and absent local send/prepared/capacity/task fences
are mandatory before this independent attempt. Service and SQL repeat the
claim and unique-parent/global-chain fences. Another native binding refuses.

Schema28 adds nullable `answered_recovery_json`, never rewrites the original
`readonly_recovery_json` or its beginAttempted bit. It records only native claim
UUID and frozen legacy/current trusted prerequisites before its ONE HTTP call.
A common strict codec derives the effective binding across restarts. The new
unknown outcome is forever SAME-child GET-only, including after later updates;
a changed runtime cannot reset/rebind that intent. Fresh untouched children use
the new protocol directly; legacy attempted children additionally require a
changed current prerequisite. Missing/malformed capability or claim refuses.
The child remains unread/reply-only under ordinary current source/recipient/
ACL/proof, original-byte/completed-ASR and signed one-send guards. No new Task,
Run, question, old lease, ACK, decoder/provider replay or recovered health claim.
Backend/SQL capability deploy precedes runtime activation; minima stay unchanged.


A positively delivered generation-only technical reply has one independent
post-fix certificate, `generationReplyCorrection:true`, requiring native
`readOnlyGenerationCorrectionProtocolVersion:1` and journal25. This is separate
from old rate correction and cancelled/no-send continuation. The full exact native
terminal turn must show only preparing searches, exact closed
`ASSISTANT_COMPANY_CONTEXT_LOCAL_CONTEXT_GENERATION_CHANGED` errors, at most one
context refresh after that error and the SAME successful original `reply_owner`
receipt. Native literal error/result projections are accepted only by exact code
equality on a failed search; prose/substrings, READY, exact source, other tools,
unknown/attempted replies or impure history refuse. Changed queries are safe only
when they themselves return that exact hard refusal without any result/effect.
Fresh trusted prerequisite and full native/local same-event/device/account/owner/
conversation/thread/receipt ancestry remain mandatory. A generation certificate
is consumed once for the WHOLE original; no older recovery mode may follow it,
including after failure/cancellation. Only the independently admitted final
dispatch-refusal certificate below may follow an expired negative generation
child. PostgreSQL0318/0319 enforce the separate cases independently.
The production coordinator alone appends the reply-only child under the SAME
durable begin fence; lost begin performs exact read-back, never another POST.
The normal signed original-peer response is the only send; preserve all older
technical replies, deadlines, ACK/health and Task/Workspace/Run boundaries.

A completed read-only turn whose FIRST final reply was refused locally after
native intent commit has a separate host-only `replyDispatchCorrection:true`
certificate: native `readOnlyReplyDispatchCorrectionProtocolVersion:1`, journal26
and backend0319 must all be present. Whole bounded native history permits one
context, successful read-only company tools and exactly one failed final
`resolve_assistant_intake(reply_owner)` with exact `ASSISTANT_INTAKE_CHANGED`.
Its text is neither parsed as authority nor retained/exported; failed searches,
other effects, mixed modes or incomplete/intervening history refuse.

The parent must already be immutable native reply_abandoned under its ORIGINAL
expired lease, locally complete/settled with matching negative receipt, no
provider attempt/message and no live capacity episode. Consumed older capacity
metadata remains pacing history only. Use the generic reply-only failure prompt;
this negative receipt never earns a claim that a prior reply was delivered.
Every local and freshly read native
ancestor retains SAME source/revision/event/device/account/owner/chat and exact
receipts. This one separate capability may follow earlier generation ancestry;
it is consumed once for the WHOLE original and forbids ALL later recovery modes.
The shared20-child bound, changed trusted prerequisite, durable begin-before-HTTP
and GET-only lost-outcome recovery remain unchanged. Only the ordinary new
reply-only child may reread current source/comments and perform its FIRST signed
original-peer send. Backend expansion/deploy precedes runtime activation; an old
backend fails closed. No model tool, old lease renewal, Task/Run, ACK or health
shortcut is introduced.


<a id="computer-health"></a>

## Computer health

The signed Windows worker samples CPU deltas, RAM, system-volume space, numeric
OS release/uptime, fixed Trelio control-read latency, supervisor restarts and
Codex/process/event counts without a model. The same bounded native PowerShell
pipe reads only Kernel-Power/41 and Application Error/1000 (Codex.exe); no raw
event, paths, usernames, machine names, command lines or credentials leave it.
Unprivileged refusals are typed unknown, never zero. First/gapped CPU is unknown.
The paired identity-bound private journal stores at most five minute snapshots,
CPU counters, native supervisor generation/restart count and cadence, with no
model/CLI method. It survives workers/restarts and is cleared when disabled.

Fixed device GET/POST `/runtime/host-health` advertises the independent settings
and report revisions. Collection defaults on for existing/new devices; the owner
can disable this exact computer. Fresh native settings precede every sample;
settings revision fences in-flight reports. Every nested field is closed and
bounded; 1–5 samples/report, schemaVersion=1, one POST attempt and no retry after
uncertain transport. The server rechecks time/order/CAS/owner/lifecycle/expiry.
No company key/scope, model proof, business minimum, task/Run or human profile is
borrowed. Backend/migration must precede activation; stable plugin/hooks/minimum
remain unchanged. An old backend refusal is not permission for another route.

Sampling runs alongside work, including quota waits; no failure changes work
readiness, health latches, source ACK or delivery receipts. Enabled idle workers
request a one-minute next tick; busy workers sample every minute in the same
lifecycle. Ordinary reports flush every five minutes; critical disk or a newly observed
critical Windows event flushes immediately; the attempted buffer is retired before POST. Missing minutes invalidate
sustained-load evidence. Current native maintenance suppresses stopped-Codex
classification without declaring repaired business work. The server owns durable
threshold/recovery hysteresis and separate per-code incidents/notices, seven-day
metric retention and thirty-day closed-incident history. Native Windows CI runs
the actual read-only pipe; synthetic tests do not claim production rollout.

### First delivery of a prepared owner output

An immutable completed owner turn may already contain its answer when the final
`resolve_assistant_intake(reply_owner)` arguments materializer refused with the
exact closed `ASSISTANT_MCP_LOCAL_WORKSPACE_ARGUMENTS_TRELIO_BACKEND_HTTP_404` code.
This is a separate **model-free first delivery**, not a continuation or a claim
that earlier tools were read-only. The bounded full native history reader keeps
one own marker, successful exact context and one final failed text-only reply;
unknown/active actions, extra resolves, tools after that reply and duplicate
markers refuse. At most eight later independent CREATED turns need the existing
whole-turn witness and fresh native receipts. The answer remains ephemeral and
byte-preserved until the SAME signed Telegram v2 Markdown process renders it.

Native `preparedOwnerReplyDeliveryProtocolVersion:1` is independent of every
older recovery capability. Its fixed device-only prepare/read/confirm routes
accept structural locators only; no MCP tool exposes them. Prepare holds the
existing device/source/intake locks, requires the unchanged current owner,
account, BOTH memberships/project, selected allowed model and an expired,
read-confirmed private CANCELLED root without siblings, task, file or pending
question. An answered earlier dialogue is data, never action consent; its latest
answer must precede the original read. Native observation and an immutable
cancellation and original read at most 24 hours old are required. The SQL-closed operation ledger
`assistant:prepared_owner_reply` owns one receipt per original, with a separate
nonrenewable 30-minute send deadline. Neither original state nor old lease,
receipt or runtime proof is reused. Every later intake for that original is
permanently fenced independently in SQL. Backend migration/capability comes first.

Schema27 adds only nullable structural `prepared_reply_json` to the SAME inbox.
Freeze one client request before prepare HTTP. A lost response permits exact
receipt read only, including when no receipt is visible. Before first provider
spawn recapture the exact immutable draft, recheck idle host/current native
source/recipient/model/grant and durably consume `attempted` under the existing
coordinator lease. The SAME signed source package, account selector, original
reference, formatter, private pipe and result validator perform the send. There
is no second executor, model turn, fake active pass, Task/Run or body/hash cache.
A positive provider ID is local structural evidence; confirm it natively before
marking the separate delivery complete. Preserve all old original fields.

Attempted/unknown sends use only signed passive-journal candidates plus the SAME
provider header/peer/full-text verification; missing matches never permit a
second send. Verification and positive receipt confirmation may outlive the send
deadline, without renewing it. Pending prepare/send/confirmation retains its
diagnostic and fences the owner-intake path and idle maintenance, including
after source removal. Task assignment dispatch uses its existing native writer,
admission and outcome receipt even while a taskless reply remains unresolved.
Health clears only after actual native/provider completion and zero other device
uncertainty. Old MCPs retain their existing exact-read and recovery protocols.

Tests include real SQLite reopen/legacy upgrade and production factory/fixed
HTTP/native PostgreSQL/source admission/native private store/reviewed provider
composition. Lost prepare, lost positive confirmation and lost provider result
must each deliver exactly once without another model invocation. Synthetic
messages are never live acceptance; actual original owner delivery remains a
separate production read-back requirement.
