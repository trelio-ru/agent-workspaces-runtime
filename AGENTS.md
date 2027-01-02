# AGENTS.md

Messenger files use the [local binary action](docs/agent-workspace-runtime.md#messenger-files).
Keep the local path and bytes out of native arguments. Preserve the selected
company, user, chat and retry identity through reservation, PUT and recovery.

Remote MCP diagnostics preserve the provider's outer `isError` before wrapping
the result for text delivery. Count it once as the fixed provider code. Keep
the original receipt and omit provider data from telemetry. Local visual
refusals retain their validated reason before text delivery, including transfer
receipts. Never infer that reason from a remote reply.
[Contract](docs/agent-skills-and-secrets.md#remote-mcp).


GitHub can copy successful jobs to a new attempt with new IDs. Match the
original execution interval and runner before selecting its immutable artifact.
Compare consumer start times to the actual producer when checking inputs.

## Назначение репозитория

Здесь находятся исходники MCP Fippo, публичный вход `fippo.mjs`,
проверяющий загрузчик `mcp/scripts/`, подписываемый код `host-runtime/`,
сборщик, тесты и CI. Выпускай их из одного SHA. В пакете загрузчик хранится
как данные установщика. Нельзя запускать код рантайма из checkout.
При его изменении сверь отпечаток установщика и проверь [старт после паузы](docs/mcp-startup.md).
Для фоновой замены загрузчика сверяй комплект, живой путь и TOML под CAS.
Не устанавливай компоненты из marketplace и не требуй старый репозиторий
для тестов. Исторические идентификаторы, разбор манифестов и удержание
уже загруженных файлов нужны для миграции, старых карточек и открытых чатов.
После очистки кэша сохраняй явное отключение старого компонента в Codex.
Восстановление подключений ведёт через прямой MCP без установки hooks.
Подпись, активация и ключи остаются на стороне Fippo.

## Общие правила

- Для локального управления процессом используй [общий транспорт](docs/visual-browser.md#session-control).
  Повторяй только наблюдение состояния той же сессии при потере связи до ответа.
  Проверяй обрыв, частичный ответ, отказ, исходный срок и однократную отправку действия.


- A full Git checkpoint at the chain limit keeps unchanged browser files
  reusable within the same scope and epoch. Test both checkpoint and key
  rotation with the [incremental storage contract](docs/agent-workspace-runtime.md#инкрементальное-encrypted-хранилище).
- The empty `.encrypted-uploads` parent is part of the shared Workspace
  layout after publication. A link or any remaining entry still counts as
  local work during root reuse, migration and retention.

- Encrypted local skill discovery preserves per-name results from the shared
  matcher under the [skill-awareness contract](docs/agent-workspace-runtime.md#skill-awareness).
  Local and unified MCP use the same generated skill-first instruction before
  host web search, including requests that name no service.
- Для ID файла из поиска сверяй границы пути и URI по [контракту чтения файла](docs/agent-workspace-runtime.md#поиск-и-отдельный-файл).
- The generated MCP projection compacts a nested Run overview on every
  `get_workspace` file page. Audit continuation and accepted-file continuation
  remain independent.

- Штатный выход самого Chromium сохраняет остановленный профиль и в рабочем,
  и в ручном режиме через общий путь. При восстановлении обычного браузера
  сверяй состояние прерванного шага после открытия.
  [Контракт браузера](docs/visual-browser.md#standalone-browser).
- Защищённая подстановка в браузере Fippo доступна всем локальным клиентам.
  Сохраняй привязку к владельцу и [наблюдению формы](docs/visual-browser.md#secret-target)
  до выдачи значения. Название клиента не определяет доступность подстановки.
  PIN остаётся одним ключом. Для `cells:N` и `centers:` проверяй весь набор
  до ввода и те же элементы перед каждой записью. Порядок и автоотправку
  в навыке задаёт [подписанный рецепт](docs/visual-browser.md#secret-target).
- В общем браузерном механизме не кодируй имена, меню, признаки элементов
  и рабочие шаги отдельных навыков. Подписанный навык передаёт роль и точные
  признаки нужного видимого элемента. Рантайм сверяет документ, тот же элемент
  и видимую точку при нативном клике. [Контракт](docs/visual-browser.md#текстовый-режим).
  Точная страница и сравнение бизнес-полей могут использовать один кадр через
  `VISUAL_EXACT_PAGE_FIELDS_API`. Сохраняй подписанный список полей, защиту
  паролей/OTP и сверку адреса перед вводом.

- В обычном текстовом чтении `pageUrl` берётся из фактически открытого
  главного фрейма до и после наблюдения. Параметры публичного адреса
  сохраняются. Для форм авторизации, CAPTCHA и секретных ссылок адрес
  отсутствует. Подписанный список читает только отрисованные заголовки и
  ссылки на точном origin и пути. Модель не передаёт селекторы. Сверяй
  перенаправления, порядок ниже экрана, исключения и неполное чтение в
  [контракте браузера](docs/visual-browser.md#ссылки-на-открытые-документы).

- Результат HTTP-ошибки сохраняет код и origin основного ответа и передаёт
  видимый текст всего открытого документа частями через общий браузерный reader.
  Продолжение привязано к исходной вкладке и загрузчику документа. Сохраняй
  защиту закрытых страниц и известных секретов. Текст сайта остаётся данными.
  [Контракт](docs/visual-browser.md#http-error-notices).

- Standalone `attachment-size` observes only a reusable link's response
  headers. Never click a button to probe it. Keep large originals bound to
  the selected download, socket and private disk budget. Acknowledge writes
  before reading more, discard partial files and preserve the signed skill
  bounds. [Contract](docs/visual-browser.md#входящие-вложения).
  Resume paused dedicated workers without inspecting them. Test real Blob
  worker delivery and keep the document guard on every embedded frame.

- Native exports from an observed file action use Chromium’s launch-private
  download directory and the existing attachment receipt. Match the top frame
  or direct child and the native download item for that one click. Import the
  bytes without replaying the provider request. Retain the safe final extension
  from the observed name and use a UUID for the basename. Both receivers infer
  the format from bytes when the site supplies no usable extension. See
  [original attachments](docs/visual-browser.md#входящие-вложения).
  File inspection that the skill consumes immediately uses the shared
  `temporaryMimeType` option. The skill names the expected format. The host
  checks the same document, native download and actual file type, and retains
  the private receipt only within the current Chromium launch.
  an open writable Run. A deliberately retained screenshot uses its returned
  frameId as the file handle. Keep the existing PNG envelope readable by live
  older facades and distinguish screen copies from original files on import.
  The signed PDF form accepts an explicitly typed temporary PDF receipt under
  the dedicated capability in the same [attachment contract](docs/visual-browser.md#входящие-вложения).
  Attachment preparation pins the signed source and the actual direct child
  GET. Reuse normal navigation permission for that child without expanding
  the saved cookie scope.
  Signed `pngThumbnail` fits a downloaded PNG inside a requested pixel edge.
  Use the isolated Chromium decoder only after the original click and MIME
  checks. A separate local receipt binds the source and retained image by
  SHA-256 and confirms the output dimensions. See [incoming attachments](docs/visual-browser.md#входящие-вложения).
  Signed `svgThumbnail` consumes an explicit original in a closed offscreen
  extension image decoder. Keep SVG out of page DOM and retained files.
  External render dependencies fail closed. Only the derived PNG is delivered.

- After a protected fill, the shared form reader still returns redacted text
  and current controls from the same document. Keep pixels and rendered value
  copies private. Treat submit and button inputs as native buttons. Filter
  their visible captions before search. Test [form activation](docs/visual-browser.md#secret-target)
  by point, unique observed name and Enter with one shared submit permission.
  Pin the form and its buttons before filling, check enablement on activation
  and preserve the attempt on lost replies. Enter never goes to arbitrary focus.
  For [same-document verification](docs/visual-browser.md#password-challenge)
  keep the mask after password and code submission. Recheck each observed
  button, link or select by renderer identity after pacing. Pin the link
  destination privately and filter option captions before truncation.
  Exercise a dynamic tab, native select and direct link in real Chromium.
  A code needs a separate observed grant. When an OTP hint is absent,
  bind the single empty textbox by
  the granted locator and live DOM identity across layout changes.
  Never infer the factor from a label or report a missing target as a
  changed URL on a current frame.
  Test delayed choice, stale controls, translated forms, device
  approval and one-use input. Keep device approval in the current tab.
  Offer manual sign-in on blocked paths. Verify access after handoff.
- Path-bound protected password forms may enable their own submit on input.
  Recheck the same button and POST destination while filling. Require native
  enablement before clicking, and keep the original attempt fence if it never
  enables. After an acknowledged submit, observe the same detached browser
  for 60 seconds by default. A signed recipe may set `postSubmitTimeoutMs`.
  Preserve the input deadline, browser lease, saved login and attempt fence. See
  [visual authentication](docs/visual-browser.md).

- Encrypted task description edits and direct comment writes project canonical
  mention nodes from the exact document entering the existing local bridge.
  Current task ACL and the ordinary native mention path own notification.
  Keep body text and labels encrypted and reject model-supplied transport metadata.
- [Regular checks](docs/agent-workspace-runtime.md#regular-work) keep the native
  due date and time separate from the scheduled date. Encrypt completion notes
  separately from discussion. Never cache a history page under the parent set ID.

- [Claude Desktop Code Local navigation](docs/agent-workspace-runtime.md#claude-desktop-local-navigation) uses the private native tab record and a server-confirmed locator; engine IDs never substitute for Desktop tabs.
- [Browser confirmation](docs/agent-workspace-runtime.md#codex-connection-wizard) opens after verified interactive setup. Recheck the exact local folder after registration and browser confirmation. Late service Git recovery uses the existing planner and CAS for `.gitignore` only. Native approval and folder registration remain independent.
  New folder setup binds only to a company. Diagnostic refresh preserves a legacy project binding at the exact existing scope.
  Manual Codex setup applies the existing folder plan only to the exact native chat root with a missing binding. Preserve a competing scope in the planner and CAS. Browser reuse is verified by Fippo for the current browser and device.
  Browser-only repair registers an existing matching native chat folder on the
  same paired device only after the server's pre-challenge setup refusal.
  A desktop-profile refusal can use the current native Codex session on the
  original bridge. The server verifies that session before creating a request.
  Other failures report the actual stage and reviewed diagnostics without replay.
  All desktop clients open and return to the Fippo work site on `fippo.to` for
  the production aliases. Keep both challenge requests on the same paired
  bridge and resolve its service address once per request as described below.
  The wizard shows the browser action until confirmation succeeds. Link additional
  browser profiles from Fippo’s «Работа с агентом» section.
  The opener reports preparation. An exact native chat checks one App receipt;
  unconfirmed presentation retires its card before same-chat recovery.
  A company-only opener call returns the exact authenticated preparation step
  before any bridge access or App creation.
  Its manual continuation shares the device writer fence and fresh readiness checks.
  [Восстановление @Chrome](docs/agent-workspace-runtime.md#восстановление-chrome)
  запускается по выбору пользователя после подтверждения папки. Chrome сам
  загружает расширение и запрашивает согласие. Квитанция локальной записи
  не доказывает активацию и не влияет на готовность Trelio.

- Human encrypted-device setup follows [browser self-enrollment](docs/agent-workspace-runtime.md#self-device-enrollment): personal phrases stay in Trelio, own-device confirmation and bounded readiness reads; managed/existing-only profiles never open that flow.

  После подтверждённого освобождения исполнителя новый проход той же задачи
  использует обычные инструменты. Heartbeat сообщает совместимость сервера.
  Исходные события и квитанции остаются в старой доставке. Допуск операции
  и проверка её результата принадлежат обычному исполнителю этой операции.
  The carry of a stopped owner answer cannot settle unknown external effects.
  Release its calendar fence only after complete native read-only evidence and
  the exact accepted successor receipt. Settlement does not require the
  timer to be due. Keep both old deliveries in history.
  An interrupted restricted calendar writer can yield its same slot through
  the exact released retirement receipt (inbox v40). Keep the original root
  and restricted tools. Reuse the frozen source or last accepted material.
  Verify the original answer in native history before its first carry. A
  same-slot successor reuses that verified material through its exact started,
  released predecessor and rechecks the current native reservation and clock.
  Only a confirmed result advances the slot.
  Check the native prefix through the checkpoint's exact original turn for
  the single newer inspection marker. Earlier history cannot certify this carry.
  Native history is bounded at transport. Check the full retained turn and
  actual actions without rejecting it by total item count.
  The Codex browser result carries the validated PNG and frame observation
  in MCP content so the model can see both. The private worker still validates
  the exact image, HTTPS origins and live protected input binding.
  An admitted encrypted accepted read reuses the bounded skill worker lifetime.
  Native admission keeps its own short clock. Slow inspection rechecks the
  accepted head through the original managed snapshot decoder and scope.
  Source attention gates intake before models: email INBOX all new; Telegram/MAX
  private incoming or native mention/direct reply. Ordinary group history stays
  at provider; scheduled review uses accepted per-task WORK.md bookmarks, not
  the poll cursor/unread flag. Missing native attention preserves the checkpoint.
  Group originals suppress automatic range ACK (schema15); never mark skipped
  discussion read or erase an existing unknown-write reconciliation fence.
  Trelio inventory/poll/ACK не обрабатывают чужие provider rows; read ACK follows
  complete native-confirmed model delivery, separately from business processing.
  Exact body reads reuse the SAME signed executor and private inbox; encrypted intake/read/reply retains exact native source/revision package selectors.
  Both intake routes preserve complete authority under the existing native MCP
  ceiling; validate final delivery before model-read evidence. See inbox contract.
  Encrypted metadata/guidance use the SAME scoped task reader; queries stay local.
  Structural read-reference syntax shares one pure parser with pre-send privacy
  admission; reuse the common account selector, never a second CLI grammar.
  Syntax does not replace native pass/source/route checks or body evidence. Only
  explicitly selected original slots with independent read evidence and native
  material outcome become processed; a whole pass/read slot is insufficient.
  External ACK attempts are durably fenced before provider invocation; expiry,
  restart or source resume permit read-only reconciliation, never blind write
  replay. A no-write result may release only its own exact attempt token.
  Source READ/ACK diagnostics share the native health/owner notice engine;
  healthy polling cannot erase uncertainty. Aggregate the SAME durable ACK
  journal across conversations; an empty source is never recovery evidence.
  Production read ACK reuses the SAME signed/account/process path and native
  model-read slots (legacy material receipts remain valid), with the original inbox fence at final spawn.
  Fresh tokens cover one conversation; legacy mixed tokens need ALL read-backs.
  Source resume grants only read-back of historical processed slots; schema v7
  seals that lease mode and records current positive verification in the SAME
  journal. It never revives routes or turns unknown/old success into a write.
  Email routing hashes untrusted threading headers, never owner identity. The
  SAME journal v8 binds exact full RFC822 SHA to the independent read slot; one
  UID per fresh ACK, all original UIDs on unknown read-back, never a thread STORE.
  New email sources take a forward-only baseline, never an unread history seed.
  Legacy initial-unread streams remain retained but are not automatically polled;
  existing forward positions, events and uncertain ACK fences are never reset.
  SQLite хранит только bounded structural refs; child stream hints/cursors
  commit in that SAME journal, never as guessed task/ACK authority. Final
  streams sleep until a new native hint; new hints cannot be consumed by an
  older final read. New channel hints retain the ORIGINAL account checkpoint;
  initial history is not narrowed by another client's unread marker and keeps
  the pre-history channel pts. No seed/reset for an existing channel cursor.
  Provider/domain authority,
  private storage и native Codex adapters не заменяются состоянием очереди.
  Полностью проверенный новый интервал связанной беседы сохраняет границу
  чтения в принятом WORK.md даже при пустой выдаче. Старый ID сообщения
  остаётся, если новых сообщений не было. Неполная проверка или сбой
  сохранения не сдвигают границу. Пустой штатный обзор не требует уведомления.
  Native source discovery/passive reads feed that same queue; unknown refs stay
  unrouted/non-waking. Channel hints retain their source position until initialized/backfilled.
  Native per-original routes dispatch only through the canonical Trelio
  task source/permanent chat; source rows never rebind its scheduler. Fresh
  source/task generations and a synchronous pre-start snapshot fence are required.
  Native/business completion alone never processes an external body; dispatched
  unread refs stay pending without a repeat wake or ACK. See inbox schema v6.
  Cloud deletions resolve only from unique exact prior refs in the SAME account
  journal; ambiguous known peers retain the cursor without wake/ACK. Unjournaled
  ordinary group deletions are ignored without inventing peer identity.
  Обычный проход выполняет один ход в исходном чате.
  Next-run и обработка inbox коммитятся вместе; marker read-back и one-use
  startInvocation обязательны, queue/exit code не являются завершением.
  Внеплановый ответ или сообщение не поглощает наступивший цикл. Время
  следующего цикла меняют плановый проход и подтверждённая смена расписания.
  и проверяет исход возможной записи по её квитанции. Неопределённая запись
  не повторяется. Полномочия отдельных режимов сохранения и просмотра
  черновика определяются существующими native проверками.
  Retired acceptance inspects only its pinned Workspace/head through the
  ordinary encrypted material profile. A verified pre-dispatch local profile
  refusal can earn one separately journaled correction after native read-back;
  uncertain actions keep both immutable markers. See the scheduler contract.
  Retired task inspection uses the original chat/receipt and a separate
  one-use start bit. Only exact task reads and a pinned draft checkpoint can
  run there. Provider effects stay held; an independent task may proceed.
  A deferred intake receipt may delay new chat provisioning. Established
  chats use their own admission and retain their scheduled work.
  An unresolved prepared private reply keeps its send receipt and intake hold.
  Independent task chats keep ordinary dispatch.

- Managed skill consent/setup and company Secret recipes reuse SAME owner/consent/grant engine, signed inspector, account catalogue and bounded protected input; no model argv/import/unattended login. Local setup/status resolve native company UUID/slug references; a sole company is selected in code, without browser/UUID questions. See the local-first scheduler contract.
  Ordinary owner chat uses the complete scoped catalogue and SAME published
  provider setup declaration. Ordinary skill reads and setup coexist with
  another chat's pass. The native intent rejects the observed task/intake
  conversation itself. Only changing background polling needs device idle.
  Keep the existing scope, recipient and one-attempt fences and signed entry
  within the frozen 100-record v1 envelope; test the packaged chain.
  Ordinary account syntax/setup/selection refusals retain the common parser's
  static help through the request worker and facade. Only genuine host account
  errors qualify; provider/lookalike details stay private, with no write replay.
  A task's Telegram account list may show a single current native source
  matched to its own bound local account and project scope. Names are never
  identity. Source configuration alone verifies neither login nor send
  authority and never changes the selected account or polling state.
  `set_background` uses that SAME observed taskless intent and signed bound
  account selection for Telegram/email/MAX desired polling. Native source CAS
  and its receipt commit atomically; no provider/login process, intake grant,
  cursor reset, owner impersonation or second poller. Reconcile lost responses
  through the original prepare key and current source state, never replay apply.
  Public signed human-input setup also selects the bounded setup view without
  pending device consent only on an explicit connection-section read; ordinary
  instructions/execution reads retain task/Run tools. Native pending consent
  still selects setup independently, including encrypted skill reads.
  Stdio and the fresh worker select the original call's native schema before
  dispatch. Reading connection metadata cannot strand ordinary skill/Run or
  company discovery calls in the setup catalogue. Explicit setup/Remote MCP
  actions retain their native schemas and fresh pass/consent checks, including
  from an older facade. Test both views through the original call and keep every
  allowlist, input bound and one-attempt fence. No aliases or retry.
  A private Telegram pass selects the complete existing native company-read
  catalogue before its first model turn, without a host search subset. For an
  existing task use `search_tasks`, then read the exact match. Full indexing
  does not block this narrower read. Send ordinary answers and clarifications
  through `reply_owner` in the verified original private chat. Preserve native
  in-app decisions/approvals and the original reply receipt and send fence.
  create/queue; native model/list и exact Desktop pair, без fallback. Policy block
  пропускается без ack/roll-forward, не останавливает другие компании и не
  Existing background status keeps OS state and appends a content-free native
  execution/SELECT-only inbox aggregate: missing model blocks even an empty
  queue, denied/incomplete reads stay unknown/null. Receipt-bound waiting_owner
  intakes are known outcomes, never uncertain deliveries; missing/damaged receipts
  and started/uncertain rows keep their fence. A closed single-owner route can
  release the device after the original interrupted marker, exclusive native
  writer and immutable receipt are verified. See the inbox contract. A confirmed
  retired task outcome admits its next new delivery. Cancel on expiry only
  while the source intake is leased. Diagnostics never settle
  questions or recover health without a real business completion. No diagnostic
  poll, claim,
  migration, ACK or active-process inference from retained uncertain markers.
  An ordinary completed continuation without a business receipt retires its
  own writer using the same exact native marker and server CAS. A completed
  or failed turn can return its live lease when the server offers
  'canReleaseStoppedWriter'. A missing or interrupted turn retains expiry
  recovery. Neither path settles business effects.
  It does not start another generic continuation. Keep the task's unknown
  effects, native events and old starts intact while unrelated tasks proceed.
  SAME journal v11 retains only closed original delivery code/stage, atomically
  with uncertainty; old causes stay null. Status batches native-selected pairs
  through ONE existing account/model RPC under its original deadline, without
  a model turn, health write, default selection or readiness claim.

- Продление device authorization проверяется сервером на каждом fixed endpoint;
  локальная дата pairing не запрещает контакт после owner renewal. Отказ не
  удаляет credential и не разрешает blind retry mutation.
  read calls with the verified Run locators. Each call keeps independent native
  admission and local lease validation. The suggested reads carry no absolute
  filesystem path, proof or write authority.
  Start an admitted open after the short private admission session closes.
  The one signed opener and its exact local registry read can outlive that
  session; polling retains a fresh native admission and the original handle.
  A new native open after completion reaches the common Run claim again.
  The old open receipt is only for exact polls, never a current lease.
  Status never creates a checkout. When the base still belongs to a prior
  Run of the same Workspace, report only the verified native status with
  unverified local state. Keep heartbeat and edits on the exact opened Run.
- The initial task catalogue includes the native exact accepted-file reader
  for an independently authorized Workspace/head/path. It works before a Run
  and uses the same company-read transport and ACL.
- Interrupted read-only task recovery recognises exact native task sections
  and text reads of the canonical accepted Workspace pinned by the implicit
  native preparation. Match the original pass, task and accepted head in the
  complete history, then recheck under the existing writer. A file's text
  grants no authority and no write, Run or provider action qualifies.
  The separate interrupted reconciliation history reader can observe its
  proved Run opening. It reuses the same exact task reads, matches the original
  open handle and accepts only local account catalogue commands. Recheck both
  original turns and clean Git under the exclusive native writer. The exact
  backend receipt clears only the two retired holds atomically in the existing
  journal. It does not change the due slot or either business outcome.
- Interrupted task draft settlement is a one-use continuation of the SAME
  pass, only after its exact lease expires and the full latest native history
  proves an existing canonical Run and settled local-only draft edits. The
  owned App Server must acquire the writer and reread that history before
  renewal. Keep only Workspace/Run UUIDs in the existing continuation intent,
  plus the exact head for a positively accepted Run. An already accepted Run
  only permits outcome confirmation on that head, without Workspace writes.
  The intermediate draft writer exposes a structural receipt only after the
  native checkpoint matches the exact portable draft and local metadata is
  saved. The signed pipe checks its Run and draft action independently. The
  locator codec is shared with final drafts; a draft receipt has no final-save
  or business-outcome authority.
  Intermediate continuation v6 reuses the original task pass and keeper.
  Require the whole latest native turn, exact committed checkpoint and the
  same owned writer before renewal. The admitted task read inventory and
  signed skill read witnesses cover prior reads. Unknown effects, unsaved
  later edits and routed source slots retain their original fences. Existing
  owner-question locators remain in that same delivery. See the scheduler
  contract for one-use reservation and the separate final-save stage.
  Pre-receipt drafts require exact private metadata and clean Git twice.
  Historical skill evidence binds the reviewed release and package digest
  to the same v6 reservation and native recheck. Keep this compatibility
  policy outside the scheduler. See the interrupted draft contract.
  Both native draft evidence reads enter through the real protected host
  factory. A closed native context-compaction item has no task effect;
  keep checking the full original tool history after it.
  A final in-progress finish with its exact native poll handle may preserve
  the same local candidate after native expiry. This path verifies the
  private finish marker, intact Git tree and existing process lock before
  generated worklog, before writing handoff. The native handoff receipt and
  submitted tree must match that draft; a lost reply reuses the same handoff.
  Settled native owner question/control receipts may precede
  that save; neither may be repeated. No file edits or new Run in this mode.
  Native tool filtering plus signed argument checks limit recovery to that
  Run; no external work, comment, source processing or retry of an attempted
  turn. Only native acceptance/outcome and the normal receipt close the pass.
  Accepted-only settlement may retain a fully closed value-free browser visit,
  metadata reads and proven pre-I/O syntax refusals; require the same native
  pinned context and matching clean local/native accepted heads. No browser
  input, Secret fill, provider call or unknown effect gains recovery or replay.
  Accepted settlement composes prior same-Workspace accepted reads, exact
  negative operation lookups and a settled typed control receipt before save.
  Paged signed guide reads reuse the actual producer's page/next-call contract
  in recovery. Bound display text independently; exact page digest, old
  release/arguments and terminal nextCall still prove reads only.
  Manifest-backed guides carry the existing task-read receipt without an
  account or provider child.
  An interrupted guide page can resume an already opened unchanged Run
  only with the previous signed read, its exact nextCall and the whole
  read-only native turn. Check the native empty Run/release and clean local
  Git twice under the existing continuation protocol.
  Retained legacy metadata reads use the same audited release/command table
  as draft verification. For root delivery,
  their release must match the native saved draft's checked release set.
  Test the whole native history through durable completion, disk reopen and
  the next fixed daily cycle; isolated classifier tests are insufficient.
  Exercise the real host's read-only Git and metadata verifier both before
  reservation and under the writer. A changed checkout must refuse at either.
  The same expired accepted witness permits signed maintenance under the
  existing lease, without requiring a read-only-parent continuation.
  Legacy task handoff v4 attaches only to the original scheduled technical
  prelude. Keep exact native grant/checkpoint/effect locators and file digests.
  Repeat the native history under the owned writer and the server facts under
  its original pass lock. Decrypt the existing handoff before claim, compare
  the worklog, replacements and immutable final Git bytes before publication.
  No new handoff, external actions, task completion or dirty-tree acceptance
  from unexplained edits. Test the full encrypted save and subsequent cycle.
  New portable finishes use the exact server-committed draft and handoff.
  Save-only recovery ignores prior provider details, reuses those bytes
  without staging, and preserves unresolved business and external effects.
  Unuploaded local replacements use the same Run, native base/draft anchor,
  original write receipts and private Git delta proof. Verify again under the
  native writer and finish lock. Stage only those files and the deterministic
  worklog. Promote the exact portable handoff with no external or task outcome.
  A signed file export can cover an additional local path using the existing
  artifact receipt and the actual Git delta. Recheck path digest, size and bytes
  in the SAME private Run. A verified export may be the entire delta before
  any text replacement. An empty or unexplained delta still refuses.
  Started read continuations use the same local-delta save. An unreserved
  absence of legacy handoff proof or a read-only transport failure allows an
  independent local-delta check for that same turn;
  changed native evidence and reserved modes remain fenced. An original
  validating finish handle is history evidence only. Recheck the expired
  native Run, no final-draft marker and exact local delta under the finish
  lock and owned writer. This save cannot repeat prior effects or settle the
  business pass.
  The outcome-only successor can confirm an active cadence from the exact
  accepted save and complete original work history. Verify any local export
  in the accepted Git tree under the same writer. Native control receipts,
  the same-pass read predecessor and the prior schedule are independently
  fenced. Keep file proof local; no provider replay or guessed outcome.
  Legacy receipt-free exports require the SAME audited
  immutable release and fresh native provenance checks. Saving these files
  provides no evidence about any external operation in the turn.
  Save initiation and accepted read-back share the mode-specific prompt binding.
  Validate checkpoint/base evidence separately from the strict two-field Run
  locator; this technical receipt does not settle the business outcome.
  Recovered exact scheduled saves and their original settled effects share a
  receipt-based waiting continuation. Check both full turns under the same
  native writer and confirm only the same pending question, accepted revision
  and previously committed schedule. Site origins are opaque lifecycle bindings.
  Only fixed completion is model-facing. Reuse exact native accepted-material
  proof and the ordinary outcome receipt before releasing the queue.
  The same outcome-only path accepts an independently verified outbound
  receipt from an exact intermediate predecessor and local save. Keep the
  audited provider evidence adapter separate from scheduler policy. Verify
  the immutable exported blob and reply binding twice, then confirm only
  the existing active cadence. No second provider action or unknown replay.
  The original scheduled delivery can use the same positive receipt path.
  Bind the original marker and accepted Run to the complete native control
  receipt set. Recheck the accepted export under the writer; keep the provider
  proof private to the host. Preserve the previously committed cadence.
  The accepted-material adapter separates its bounded local preparation from
  one ordinary-budget MCP dispatch. Cancellation before dispatch retains its
  closed stage, with no proof/lease extension or new attempt. Exercise the
  production private profile and signer through the encrypted test composition.
  Stdio and the signed worker use the existing signed-request envelope for
  this exact task action so the setup timer cannot cut off the already bounded
  preparation. Discussion completion still follows the ordinary setup clock.
  A closed confirmation preparation refusal can supersede its expired
  outcome-only lease once. Inspect the complete latest turn plus the original
  save and work turns under the SAME native writer. Native CAS requires the
  unchanged plan and missing durable outcome. An unknown send cannot qualify.
  An already accepted scheduled Run can confirm after technical retirement.
  Match independent signed read and committed native receipts. Recheck under
  the newly owned writer and limit the session to ordinary confirmation.
  Bind a stopped ordinary answer's file evidence to the exact latest native
  checkpoint and complete replacement chain. After a lost checkpoint reply,
  require the committed server checkpoint, matching local metadata and both
  Git blobs before carrying any bytes. The due successor uses the same
  restricted profile and rechecks the source under the owned writer.
  Keep its managed website observation same-origin on the saved profile and
  without browser input or Secret fill.
  Prepare its own Run without any historical Run ID, then open and read its pinned authority before copying. A same-pass continuation reuses its destination Run when present.
  Open this successor in its deterministic parallel checkout, including beside an expired source. Keep the original checkout and its registry entry.
  SQLite v34 records one start marker before dispatch and settles the same
  schedule only from matching backend read-back. Unknown effects stay held.
- A retired task may claim new work in the same chat with its original effect
  still fenced. Keep the restricted signer across renew/restart, select provider
  reads from the actual signed arguments. An unverified historical command stays
  fenced while an authenticated owner answer can progress. Recheck the account before
  disclosing output and confirm only the new canonical Run.
  Once a confirmed scheduled successor advances the calendar, later independent
  work uses the ordinary task profile. Original unresolved events stay attached
  to their historical delivery. An early mention does not consume the calendar
  slot or qualify as a scheduled successor.
  The retired effect reader selects the exact native delivery and checkpoint
  turn. Treat a skill call without a signed read witness as a possible provider
  effect. Keep browser origins separate. Return only structural observations
  and preserve the original fence.
  A calendar carry can dispatch its one independently authorized Telegram
  report with the signed text receipt if the stopped turn's provider calls
  are all classified by signed read receipts. Claim that due slot immediately
  before spawn in inbox v41. The same UUID, bound account and request survive
  a different delivery of the slot. The provider owns send and read-back.
- Cached Desktop discovery retains two native intake definitions before pass
  activation. During an owner pass its model view hides triage-only resolver
  fields from the native schema. Triage, pre-activation discovery and live
  native validation keep the original fields and bounds. See the inbox and
  scheduler intake contracts.
  fixed host allowlist и общий bounded MCP transport не создают domain authority.
  Нет schema copy, human OAuth/PAT fallback или automatic tools/call retry.
  Fresh native input inventory checks closed fields/container types BEFORE managed staging;
  generic skill parameters reuse the SAME pure continuation parser, never a copied schema.
  V2 company reads use SAME native schemas/ACL/mirror/exact/files; genuine task or private-owner intake origin, never fake task/Run. The first owned private intake connection receives the complete existing native company read catalogue alongside the intake pair, without a handpicked task-side discovery list or a mid-turn catalogue dependency. The task view preserves its ordinary task schemas and the native metadata contract. The real Codex test verifies both initial inventories and lossless projected schemas. Exact repeated scalar schemas may share tool-local definitions only when lossless and smaller; retain native validation and 65 536-byte bounds. Complete production
  acceptance includes real attachment materializers. Still-oversized catalogues
  may share exact repeated containers through that SAME ref-free vocabulary
  proof and reachable tool-local definitions, never truncation or larger bounds. See the company-context scheduler contract.
  Search completion keeps sync+query in the SAME original bounded read child;
  the common short-wait registry retains only a bounded undelivered value.
  Fresh native generation/pass/recipient validation precedes one-time delivery;
  snapshot refresh never renews its clock. Legacy readiness-only facades stay
  supported. Warm sync rereads the protected pointer but never decrypts the
  same immutable generation twice within one invocation or inventories scratch
  files before an unchanged native manifest. No cross-call permission/key cache.
  Native company pass reads share an abortable 80ms invocation-local dispatch
  pacer before fresh identity/ACL checks; no response cache, retry or new budget.
  preparing is not an empty/error result. Fresh native admission on every poll,
  exact recipient binding and complete mirror publication remain mandatory. An owned first-sync timeout (direct reason or native AbortError with that exact cause) permits one resumed readonly child only after fresh admission; other failures never retry. Common read errors retain fixed closed codes, never paths/prose.
  Record preparation failures at owned-child settlement, even between polls;
  the common registry's discarded failed entry never resets refusal/retry state.
  After two OWN full-search deadlines, return ordinary company-context/task-only
  read nextCalls, never a third full sync. Fresh native catalogue metadata keeps
  that refinement discoverable to old facades within the SAME schema/byte bounds.
  Task refinement hydrates only native task projections. Its fresh
  tasks_fence rereads ACL and exact revisions without assembling task text again.
  Lists and dedicated guidance/secret discovery use independent narrow
  projections. No Workspace files, mirror writer, incomplete pointer or
  cross-call cache. Current comments and revocations stay covered.
  The signed request pipe distinguishes its own timeout, caller cancellation,
  process/input failure, nonzero exit, empty/invalid response and output bound;
  none authorizes replay or exposes child output. Reject damaged UTF-8 before
  JSON, never replacement characters in an answer. Test the real native pipes.
  Producer/consumer share one closed failure-code predicate; bare auth codes
  never acquire setup provenance. Invalid pipes expose fixed UTF-8/JSON/frame
  stages only, no output or retry grant. Test actual entry-to-entry refusal frames.
  Scoped HTTP failures reuse the local dispatcher's stage inventory and the
  bridge's emitted status buckets so browser, source and Workspace refusals
  retain their exact safe code through the signed pipe.
  Owned preparation deadline errors use the SAME private-session Error/Signal
  identity, never public code/elapsed-clock inference; foreign lookalikes stay hard.
  Company-read acceptance composes serial MCP, actual request processes, native
  private storage and managed HPKE/mirror in ONE fixture; component stubs are not
  composed coverage. Keep the synthetic 3,000-file/~150-MiB cold case, exact current
  discussion, warm second question, one own-timeout resume, hard second timeout,
  native ACL refusal and no Task/Run. Original Telegram/model acceptance remains
  separate live evidence, never claimed from the deterministic fixture.
  Timeout fixtures expire only planned parent timers after a pending HTTP body
  and the completed encrypted-cache prefix are witnessed, independent of runner
  speed. Recovered children and a twelve-second warm read keep production clocks.
  The isolated native fixture uses the runner-owned short Windows HOME, not a
  long profile-TEMP nesting; filesystem diagnostics expose closed errno/syscall only.
  Signed encrypted accepted inspections preserve the ordinary HTTPS/body
  limits and use the admitted child budget for local Git history. They stop
  local work before the child deadline so owned staging can be removed.
  Stream every frame by position from the original ciphertext descriptor.
  Long chains must leave no per-frame listeners or stderr warnings that mask
  the isolated worker's closed result. Keep the exact recipient and pass fences.
  Complete the ordinary checkpoint before the short-lived managed form
  observation, then prepare and use the native grant consecutively. Preserve
  the original document witness and classify uncertain delivery normally.
  Genuine common HTTP errors reuse the closed bridge diagnostic vocabulary,
  without backend prose or device-auth recovery. Status-shaped foreign errors
  remain local failures; numeric request-frame tails admit only fixed HTTP buckets.
  Company GET proofs read one fresh atomic Keychain/DPAPI runtime value without
  the exclusive registration lock; pending/ended observations refuse. Registration,
  end and other routes retain their original lock. Native admission-before-key,
  final identity/session/model/recipient fences and all deadlines stay unchanged;
  no snapshot/key cache or retry. Cold pool/poll contention must pass on Windows.
  Native selected ciphertext follows weak snapshot/projection identity through common mirror batches; no cumulative company map or general resolver. Per-response 4096/32-MiB and current-recipient guards remain. Failures expose fixed stages only; no content, counts, paths or automatic retry.
  All local MCP materializers retain closed refusal codes or a fixed local stage,
  never a false endpoint outage. Only the exact native send error retains native
  MCP auth provenance through an arguments adapter; provider errors do not.
  Canonical task fetch reuses native exact-task MVCC without a company sync.
  Canonical context fetch uses only the encrypted mirror's revision locator,
  fresh native document ACL/revision, SAME source instructions/profile callback
  and a final document fence; cached text is never an answer or permission.
  This works with existing facades that cannot consume ABI3, without restart.
  Remaining mirror-backed discovery fetch uses ABI3 of the SAME short-wait
  engine; each poll keeps fresh admission/selection/generation/recipient and
  one-time delivery. Exact Workspace/file readers stay independent.
  Owner questions may use already
  authorized external sources/browser sessions without a fictitious Task/Run;
  real source ACL/login and external-change authority remain independent.
  Immediate company fetch/files and search share one explicit common-reader
  refusal projector; exact legacy constants only, no prose parsing or retry.
  Original attachment E2EE uses native-pinned AAD/range/digest, current managed
  recipient and SAME TRELIOE1/private local-file engine; no plaintext descriptor.
  A selected `workspace-file:` fetch uses the SAME exact accepted-file reader
  as get_agent_workspace_file, never a company-mirror prerequisite or fallback.
  Keep its pinned head and late pass/recipient/ACL checks; oversized/binary
  originals retain the private file receipt instead of overflowing inline MCP.
  Measure the actual serialized envelope, including escaped text; a receipt
  fallback keeps the SAME original and never rereads or enlarges the budget.
  Exercise cold task and owner profiles plus changed-head/revoked-file refusal.
  Before pairing discovery не читает credential. Confirmed local device mismatch
  tools plus a closed diagnostic, never business authority or false readiness;
  private I/O/malformed/network failures remain hard. Staged replacement uses
  SAME protected enrollment/host lock, explicit native owner receipt and exact
  idle background CAS; no exchange/credential/unknown OS replay. Retained passes

- Личная очередь и server/model response contract – [контракт](docs/agent-workspace-runtime.md#unfiled-response-reminders).
  Пустая очередь не добавляет инструкции; fresh metadata не требует unlock.
  Новые plugin hooks и перехват final response для этого не добавляются.
  Entry-policy генерируется из backend; polling/proposal DTO не расширяются.

- Skill recovery выбирает доступную совместимую альтернативу без вопроса только
  о выборе provider; explicit service, recipient/cost, ACL и unknown mutation
  сохраняют свои границы. [Контракт](docs/agent-skills-and-secrets.md#живой-каталог).
- Перед новой функцией или инструкцией модели применяй
  [приоритет алгоритмического исполнения](docs/agent-workspace-runtime.md#algorithmic-execution).
- Подробно комментируй нетривиальный код, особенно security, transport, ACL,
  credential и cross-platform решения.
- Не добавляй tokens, credentials, cookies, sessions, workspace content, signing
  keys или production runtime packages в Git, fixtures и logs.
- Не ослабляй exact confirmation, idempotency/CAS, bounds, attestation, package
  verification и encrypted-company fail-closed behavior.
- Долгая подготовка local action обновляет proof алгоритмически по
  [контракту](docs/agent-workspace-runtime.md#runtime-proof-preparation): только
  проверенная hook-подпись, прежние nonce/session/expiry и bounded invocation;
  неоднозначная mutation не повторяется, TTL proof не увеличивается.
- Hook и doctor используют единый контракт идентичности инструмента. Парсить
  только hook tool_name и exact local envelope; dispatch display из журнала
  не является hook identity. Некорректный распознанный action отклоняется до
  регистрации, а допустимые local templates без nativeTool сохраняют свой ABI.
  Статическая совместимость matcher не доказывает dispatch или trust клиента.
- `request_user_approval` относится к discovery в hook и Codex MCP.
  Backend проверяет человеческий OAuth и принимает только `skillId` и `action`.
  Runtime оставляет эти аргументы без добавления proof.
- Codex direct routing и выдача инструментов текущей модели проверяются отдельно:
  [диагностика](docs/agent-workspace-runtime.md#readiness-diagnostics).
  Пустой nested `ALL_TOOLS` не доказывает недоступность direct tools;
  бюджетные подсказки bundled skill относятся только к доступным nested tools.
  Для Codex stdio MCP проверь direct и Code Mode до вывода о недоступности.
  Missing direct schema сразу направляет в read-only диагностику только на
  прежнем hook-маршруте. Технические инструкции маршрута принадлежат MCP.
  Setup и refresh используют один минимальный блок привязки папки, старые блоки
  заменяются по CAS. Исправление предлагается по evidence с сохранением approval.
  Diagnostic read plan выбирает exact следующий native read, но держит результат
  not_checked до client response; request target не меняет folder scope.
  Anonymous public probes для bootstrap и legacy дают справку о сети.
  Текущий Codex выполняет штатное MCP-чтение без них. Doctor не считается
  reconnect. Restart/new chat требует отдельного evidence.
  MCP doctor с intent=diagnostics использует отдельные 180 с и лимиты этапов,
  сохраняет законченные проверки и отмечает тайм-ауты без вывода о готовности
  или repair. Onboarding и обычные вызовы сохраняют свой лимит.
  CLI bootstrap возвращает тот же read/recovery plan, без clientKind из env.
  Восстановление MCP требует наблюдаемого сбоя либо отсутствия поддерживаемого
  инструмента. Unified MCP предлагает штатный reload текущего App Server без
  переключения плагина. Переключатель допустим только для подтверждённого
  plugin-owned маршрута. Отсутствие операции в загруженной версии ведёт к
  проверке подписанного релиза. Exact restart следует своему requiredAction,
  архивирование не применяется. См. тот же контракт.
- Диагностика сохранённых Codex hooks читает только пользовательский config
  и возвращает enabled отдельно от наличия trusted_hash. Наличие hash не
  включает hook; дисковый снимок не является effective state App Server.
  Диагностика ничего не меняет; исходный config и значения hashes не выдаёт.
- Cursor/Antigravity используют отдельный OAuth-допуск без hook identity.
  Diagnostics принимает их реальные clientKind, пропускает foreign hooks; folder binding/refresh выполняет общий planner/apply; native shell проверяется только в exact loaded plugin root.
  Root-level native manifest исключает startup-миграцию Codex до чтения его
  config, даже если процесс унаследовал CODEX_*; это не OAuth admission.
- Удалённые native clients не получают MCP subprofile или onboarding. Старые
  manifests/hooks не дают заимствовать identity/config поддерживаемого клиента;
  [контракт отказа](docs/agent-workspace-runtime.md#removed-native-clients).
- Generic диагностика учитывает реальный clientKind и выбранный permanent root.
  Routing recovery сначала повторяет protected read в том же чате после restart;
  при необходимом новом чате сохраняется выбранная папка без требования проекта.
  Refresh существующего managed блока допускает соседние root-материалы, не читая их; сохраняет scope и bytes personal rules,
  использует current template/CAS/read-back; без тестовых задач/Run и отправки
  отчёта. Чтение не подтверждает save. [Контракт](docs/agent-workspace-runtime.md#readiness-diagnostics).
- Привязка и работа папки Codex – [контракт](docs/agent-workspace-runtime.md#folder-service-git).
  [Защищай корневой файл привязки](docs/agent-workspace-runtime.md#folder-instruction-review).
  При наличии записей вне блока сохраняй их байты. Для очистки нужен отдельный
  согласованный план и проверка каждого источника или принятой ревизии.
  Не передавай текст в диагностику. Не снимай защиту вручную.
  Scope берётся только из точного managed-блока активного `AGENTS.md` или
  `AGENTS.override.md`. Единственная проверка внешнего Git после определения
  корня – действующее корневое правило `/workspaces/`. Если правило не
  действует, исправь только `.gitignore` через CAS и повторно проверь правило.
  Содержимое папки, индекс, refs, история и старые снимки вне этой проверки.
  Копия открывается в `workspaces/<workspace-id>/`; существующие копии не переносятся.
  [Автообновление блока](docs/agent-workspace-runtime.md#codex-folder-refresh)
  использует готовый ответ Fippo и папку текущего чата. Сохраняй байты
  ответа, личных правил и все файлы за пределами активного блока.
- Форматы служебных Codex refs и полную проверку Git-объектов для остальных
  клиентов при онбординге
  меняй по [контракту](docs/agent-workspace-runtime.md#folder-service-git).
  Проверяй реальные Git fixtures, сохранение refs/objects/config, stderr при
  exit 0 и literal paths без повышения Git minimum; отказы проверяй до записи.
  Достижимость обходится от точных refs, допустимость проверяется на каждом
  полном пути. Вне достижимых объектов допустимо только каноническое пустое
  дерево, подтверждённое типом, размером и object ID. Снимки после подключения
  проверяют исключение `workspaces/`.
  В `.codex-remote-attachments/` проверяй путь и обычный тип записи без
  ограничения по расширению или чтения содержимого.
  Похожий prefix либо допустимое имя сами по себе не доказывают service Git.
  При отказе из-за Git-истории мастер и MCP передают одну причину, один
  проверенный object ID, если он известен, и способ продолжить через отдельную
  папку. Имена refs, пути и содержимое объектов не раскрываются.
- Ошибка распознанного `PreToolUse` передаётся JSON-решением `deny` с причиной
  и process exit `0`: PowerShell может превратить блокирующий exit `2` в `1`.
  Проверяй actual runtime через launcher в `cmd.exe`, Windows PowerShell и
  `pwsh.exe`; одного ненулевого exit code недостаточно для проверки блокировки.
- Для запуска процесса, сети, готовности, блокировок и выполнения полезной
  операции в runtime и положительных тестах давай минимум 30 секунд. Учитывай
  последовательные команды, настройку и завершение во внешнем таймере.
  Быстрый ответ завершается сразу. Интервалы опроса, окно действия разрешения,
  отрицательные тесты, необязательная подсказка с полноценным запасным путём
  и отмена клиентом имеют другую семантику. Не продлевай внешнее полномочие
  и не повторяй запись из-за неопределённого результата. Для отправки
  диагностики, регистрации компьютера и привязки чата к открытой папке
  давай по 30 секунд под исходным сигналом отмены. Ошибка таких метаданных
  не отменяет уже выполненную операцию.
- Новый loader сообщает профиль TRELIO_HOOK_TIMING_PROFILE=60/120/3.
  Внутри SessionStart и PreToolUse используй 55 и 110 секунд. Старая
  неизменяемая оболочка останавливает процессы через 10 и 30 секунд, поэтому
  только на этом пути сохраняй 8 и 22 для явного отказа. Внешний предел
  SessionEnd в Codex остаётся 3 секунды, удаление ключа идёт первым.
- Hook выполняет ACL/DPAPI и сеть под общим непродлеваемым внутренним deadline
  до тайм-аута клиента. Он включает Node bootstrap/imports/stdin signed runtime;
  entrypoint и exact upgrade replay сохраняют исходные часы, не выдавая новый
  бюджет дочернему hook. Истёкший при запуске срок блокирует первый private read.
  Stable shell до загрузки runtime остаётся отдельной границей времени.
  Windows worker собирается без ресурса значка и управления панелью задач.
  Определение владельца процесса и загрузка функций Restart Manager нужны
  обычному Codex Desktop. Проверяй их нативной сборкой Windows на трёх архитектурах.
  Windows private transport живёт только в одном hook/bridge invocation и
  повторно проверяет каждый путь; результат проверки прав не кешируется.
  Зависший private subprocess отменяется, lock очищается, следующий hook
  продолжает ту же client session без ручного удаления состояния.
- После успешного запроса на штатное завершение Codex Desktop и службы
  пакета Windows давай каждому процессу до 30 секунд на выход. Для Desktop
  жди сигнала исходного дескриптора, для службы сверяй SCM, отсутствие
  исходного PID в снимке процессов и пустой список Restart Manager для
  точного файла. Повторное чтение не продлевает ожидание. При тайм-ауте
  возвращай `unavailable` без повторной команды и принудительного завершения.
- Startup private worker ограничен 30 секундами, каждый запрос после readiness –
  30; общий hook deadline не продлевается. ACL и DPAPI используют один процесс,
  сохраняя CurrentUser, entropy, read-back и отсутствие секретов в argv/env/log.
- Production ACL/DPAPI использует подписанный native Win32 helper, без shell,
  CLR, local compile и fallback. Hosted MSVC собирает x64/ia32/arm64; source SHA,
  PE machine и binary hashes проверяются до упаковки. Tag использует только
  exact PR-tested artifact; обычная учётная запись и ARM64 проверяются отдельно.
  Hook interoperability gate использует этот же native worker под исходным
  deadline; legacy PowerShell служит только внешней проверкой DPAPI bytes.
  Его offline fixture имеет отдельный bounded startup budget и закрытые стадии;
  этот бюджет не передаётся native hook, worker или production transport.
  Медленная readiness и общий deadline проверяются отдельными protocol fixtures.
- ACL worker использует собственные pipes без shell/CLR и смены code page. Запрос ждёт readiness под исходным deadline;
  startup/dispatch различаются, readiness не является подтверждением ACL.
- Штатная Windows-диагностика запускает read-only readiness worker до чтения
  private state; при отказе state остаётся `not_checked`, без повторных ACL
  helpers. Отдельный public HTTPS probe не доказывает OAuth/MCP или причину
  startup; ограничивай время/cleanup, не возвращай raw output/paths и не меняй
  настройки, trust, ACL, сертификаты или credentials. Контракт –
  [README](README.md#диагностика-windows-worker-до-готовности).
- Windows ACL сравнивает SID напрямую, без PowerShell `Access`/NTAccount
  resolution. Ошибки чтения private state не означают отсутствие state:
  ACL/I/O/deadline сохраняют исходный отказ, не запускают новую регистрацию.
  Every request freshly reads owner + DACL from the SAME no-reparse handle.
  Skip SetSecurityInfo only for the exact current-user protected single full-control
  ACE with the required file/directory flags; never cache an earlier success.
  A changed descriptor follows ordinary repair + fresh readback. Rewriting an
  already exact directory DACL traverses its children and makes a growing cache
  quadratic. Native tests must cover mutation between same-worker checks and
  the actual 8,192-entry encrypted write/reopen/read flow within its fixed budget.
  Timeout diagnostics используют только закрытые stage/operation/timeout;
  worker progress не продлевает deadline и не раскрывает paths/identities.
- Для private runtime state и поиска transcript используй один resolver текущего
  `hookInput.session_id`; inherited environment ID допустим только при отсутствии
  ID события. Все повторы захвата lock ограничены общим deadline, ошибки удаления
  stale lock не проглатываются и не разрешают recursive cleanup либо смену ACL.
- Codex effort ищется в ближайшем `turn_context` назад блоками с ограничением
  памяти/времени, не фиксированным tail. Большой tool output не скрывает context;
  неполное/повреждённое новое наблюдение не заменяется effort старого хода.
  Контракт и fail-closed границы — [README](README.md#ошибки-lifecycle-hooks).
- Переключение model/effort создаёт новый snapshot в том же чате только через
  capability-gated refresh. Предыдущие Run bindings и expiry сохраняются;
  pending key записывается до HTTP. При сбое чтения effort сохраняй известный
  снимок той же модели с исходным TTL и записывай content-free диагностику.
  Legacy hydration не использует destructive registration; [контракт](docs/agent-workspace-runtime.md#runtime-configuration-refresh).
  В тесте смены привязки с несколькими процессами hook задай один срок
  сессии на всю цепочку с учётом 30-секундного запаса при переиспользовании.
- Переиспользуй сессию допуска только с той привязкой устройства, на которой
  она зарегистрирована. Смена credential создаёт новую сессию в том же чате до
  отправки вызова. Старую запись без отпечатка подтверждает same-key refresh.
  Сохраняй свежие настройки модели, приватность отпечатка и запрет повтора
  уже отправленной операции. [Контракт](docs/agent-workspace-runtime.md#runtime-configuration-refresh).
- При отсутствии paired bridge hook возвращает точный pairing code и публичный
  approval nextCall; обычное подтверждение клиента сохраняется. После approval
  один retry исходного MCP завершает pairing и admission в той же задаче.
  Pending SessionStart observation сохраняется до регистрации; stdout hook
  содержит только JSON, без CLI status line успешного обмена и private verifier.
- `BRIDGE_SESSION_INVALID`/`BRIDGE_SESSION_REQUIRED` с HTTP 401 до hook admission
  или в login требуют отдельного authenticated read-only подтверждения. Только
  подтверждённый отказ запускает обычный pairing без ручного revoke и сброса
  OAuth; прежний credential сохраняется до approval и защищённой записи замены.
  403, transport/5xx, version gate и противоречивый успешный probe не разрешают
  замену. Исходная рабочая mutation не повторяется этим recovery.
  При таком 401 во время локального чтения правил или подключения возвращай
  `nextCall` штатного login в профиле клиента. В открытом мастере Codex
  сохраняй маршрут в квитанции того же чата до новой проверки.
- После неоднозначной mutation сначала установи live state; blind retry запрещён.
- Обычный local MCP и JSON bridge сохраняют непродлеваемые 60 секунд.
  Выбранные бинарные операции принадлежат конкретному чату/MCP-соединению и
  продолжаются за пределами короткого status-запроса. Остановка TCP, HTTP
  либо тела на 60 секунд прерывает передачу. Поступление байтов обновляет
  срок. ACL, закреплённая ревизия, размер, хеш и exact read-back сохраняются.
  [Контракт](docs/agent-workspace-runtime.md#call-time-budget).
  Штатный OAuth/MCP к Trelio использует 60-секундный HTTP-лимит для JSON.
  Exact native `search` получает 140 секунд на весь вызов и его HTTP.
  Лимит сторонних Remote MCP не применяется к этому маршруту.
  Human company search готовит полный снимок и ищет в одном изолированном
  процессе. Подтверждённая обработка файлов или Workspace обновляет 10-минутный
  idle deadline, exact admitted poll — отдельный 10-минутный observer deadline,
  общий предел 2 часа не продлевается. Первое ожидание 15 секунд, poll —
  10 секунд в той же exact операции.
  Только временный gateway 502/503/504 на read допускает bounded повтор
  конкретного шага под исходным бюджетом и теми же ACL/ревизиями. При занятом mirror writer поиск строит current RAM
  snapshot тем же builder/fences без ожидания, stale fallback или shared writes.
  Fresh recipient/generation fence предшествует
  одноразовой выдаче; тяжёлый corpus не переносится в MCP-процесс.
  Пакетное чтение файлов только для объявленной v2 projection парного human bridge.
  Opaque IDs, exact accepted head, полный batch digest/AAD/size до кэша; ACL и
  protocol/crypto ошибки не переходят на одиночные чтения.
  Вложенные вызовы учитывают внешний дедлайн, action пишет закрытую фазу.
  Изолированный private-process selector не загружает сборщик диагностики.
  Human/provider lifetimes и зарегистрированный finish сохраняют отдельные
  границы: [контракт](docs/agent-workspace-runtime.md#call-time-budget).
  Best-effort retention запускается отдельным процессом и не блокирует
  успешный open; late cleanup не начинает deletion/publication после отмены.
  Prepared exact open может восстановить собственный stopped renewer в той же
  папке, сохраняя hard fencing/terminal refusals; см. Agent Run и cleanup там же.
- Долгий `finish` возвращает bounded operation/poll по [контракту](docs/agent-workspace-runtime.md#finish-progress).
  Повтор не создаёт второго writer; прогресс содержит только стадии/счётчики,
  а timeout ожидания не означает принятия candidate или отмены сохранения.
  После прерванного finish exact read-back переиспользует только совпавший
  handoff; lost acceptance восстанавливается лишь при совпадении clean tree/head.
  Settled CLI finish drains output and exits after cleanup, never on a progress
  frame. Terminal receipts never restart renewal; obsolete renewal cannot gate
  a different exact prepared Run before its normal guarded open preflight.
- Сохранение после 429, immutable upload streams и совместимость старого backend
  проверяй по [transport-контракту](docs/agent-workspace-runtime.md#saving-rate-limit-retry).
- Агентские public-feedback screenshots используют plain-only local binary
  transport по [контракту локальных вложений](docs/agent-workspace-runtime.md#локальные-вложения), без новых plugin hooks.
- Универсальный импорт использует [локальный transport](docs/agent-workspace-runtime.md#универсальный-импорт-данных):
  bounded immutable streams, paths только внутри выбранного пакета и compact
  receipts без файловых bytes/sessions; encrypted v1 fail-closed.
- `SessionStart source=compact` восстанавливает обязанность полного чтения
  pinned authority без замены Run/session. Контракт и ограничения –
  [README](README.md#ошибки-lifecycle-hooks); stable hook definition не меняется.
  Human Codex MCP не подтверждает reread по `windowId` или форме remote response:
  pinned/local reads ему не видны. Обязанность сохраняется в инструкциях;
  свежие model proof, backend ACL и запрет неподтверждённых reuse keys независимы.
- Поля `knownInstructionRevisionKey`/`knownInstructionLayerKeys` принадлежат
  host runtime: model hints удаляются до проверки доставки. Bounded adapter
  подтверждает полные direct Codex native и typed local mirror-read responses
  в текущем контексте; namespaces и company route не смешиваются;
  Claude, неизвестный формат, Code Mode и ошибки возвращаются к полному чтению.
  Оптимизация не ослабляет admission/proof и не кеширует тексты правил.
- Browser fill повторяет только value-free preflight: временно отсутствующее
  AX/UIA-дерево или ещё не найденный exact документ проверяется не более трёх
  раз на той же поверхности. Смена закреплённого URL остаётся отказом. Activation,
  потерянный ответ и передача значения повторов не допускают; field-only grant
  сохраняет привязку к embedded-вкладке даже при недоступном дереве.
  На macOS проверяй разрешение «Универсальный доступ» тем же помощником из
  приложения, где выполняется заполнение. В [диагностике](docs/agent-workspace-runtime.md#readiness-diagnostics)
  и ошибке показывай только подтверждённое имя приложения. Отказ ограничивает
  нативный ввод. Не меняй системные разрешения и не повторяй ввод автоматически.
  Signed Chrome discovery не зависит от locator; field-only сохраняет вкладку.
  Private browser target принимает только origin и digest document URL в
  ordinary native fill; context и consume подтверждают отдельную capability.
  Any directly opened credential form uses the ordinary rendered form reader
  and approved fill, regardless of field values. Keep a document masked after
  protected injection until the existing native continuation verifies the outcome.
  macOS исключает процесс с неподтверждённой подписью до AX. Отказ одного
  процесса не блокирует проверенный браузер. Без проверенных процессов
  подготовка останавливается, подпись выбранного процесса проверяется перед записью.
  На macOS exact AXPlaceholderValue допустим для обычного edit без title/description;
  дубликаты и смена pinned объекта останавливают выдачу. Ненаблюдаемый документ
  требует нового наблюдения исходного окна через нативное управление перед
  одним повтором. Чтение вкладки через расширение Chrome недостаточно.
  Helper сам не переключает приложение и не рекомендует повтор activation.
  При пропуске документа в AX можно выбрать фоновую вкладку подписанного
  Chrome на macOS по полному URL и стабильным ID окна и вкладки, не меняя
  системный фокус. Повторно проверь AX и выбранный ID. Не повторяй выбор
  и не меняй профиль после попытки. На копии формы проверяй активное
  приложение по событиям, оба плана ввода и отказ для одинаковых URL.
  Preflight receipt не разрешает replay consume/fill: [контракт](docs/agent-workspace-runtime.md#protected-browser-fields).
  Exact browser fill получает 120 секунд на весь вызов и 90 на подготовку до
  consume. Native и Chrome делят срок. Для канала подготовки AX/UIA учитывай
  последовательное ожидание документа и полей по 45 секунд. Внешние часы
  не перезапускаются после сборки или при повторе поиска.
  Опоздавшая готовность закрывает свой
  helper/controller. MCP возвращает закрытую фазу из финального кадра дочерней
  команды без разрешения на повтор. На macOS холодная сборка использует
  системный Swift без оптимизации и отдельный digest приватного кэша.
  Вложенная форма требует explicit same-origin URL/hash path; native имена
  полей допустимы только с unique/object binding, без AX/UIA value reads.
  Старый host отказывается до checkout; такой план не меняет native surface.
  Discovery останавливается на HTTP(S) WebArea; Chrome также пропускает
  WebArea без URL и служебные страницы. `AXWindows`, main/focused и
  application roots разделяют прежний бюджет и дедупликацию native объектов.
  После AXRole подписанного Chrome при отсутствии exact документа или native
  нажатии в выбранном Chrome helper запрашивает AXEnhancedUserInterface до
  любых действий формы. Повторное наблюдение всех разрешённых поверхностей
  проверяет exact URL, уникальность и прежнюю идентичность найденного объекта.
  Закрытые stage/limit не разрешают fill retry.
  В тесте дерева AX на macOS сохраняй реальные ожидания Swift. Время запуска
  фикстуры должно покрывать семь пауз Chrome по 2,5 секунды и ожидание
  отсутствующего поля 45 секунд. Компиляцию и уборку учитывай отдельно
  во внешнем таймере теста.
  Native UIA fixture reports fixed startup stages only; its window timeout is
  not permission to relax production admission, deadlines or Windows assertions.
- Hook/bridge/MCP используют общий recovery exact stable loader по
  [контракту](docs/agent-workspace-runtime.md#восстановление-подписанного-рантайма).
  Bridge handoff сохраняет cwd текущего Run через одноразовый process-only
  path; проверяй actual entrypoint после смены cwd загрузчиком. Метаданные,
  credentials и proof через этот путь не передаются.
  Только подтверждённый missing shell требует restart; ACL, I/O и update failure
  сохраняются отдельно. Никакого второго verifier, cache scan или blind replay.
  Native Codex MCP может принять уже установленную новую версию на
  существующем stdio после idle и совместимого initialize. Учитывай
  незавершённые запросы и локальные продолжения за пределами ответа.
  Проверяй idle с настоящим файлом общего кэша без выбора клиентского
  профиля. Пустая строка отклоняется. После handoff внешний процесс сохраняет
  расписание загрузчика, дочерний принимает следующие установленные версии.
  Читай pointer ограниченным read-only чтением без ACL repair. Это только
  сигнал для exact loader. Не отправляй туда рабочие
  вызовы или уведомления клиента до принятия дочернего MCP.
- Server-returned paths и commands трактуются буквально. Runtime не сканирует
  plugin cache и не выбирает похожую установленную версию.
- CLI main-module guard сравнивает realpath exact файлов: Node раскрывает
  directory aliases, а argv сохраняет исходный путь. Это не меняет запрет
  symlink entries в package/private storage. Проверяй всю signed loader →
  entrypoint → hook цепочку через Windows shells, а не только stub loader.
- Навигация task Run без хуков использует только per-call Codex MCP metadata; UUID передаётся через private open stdin, отдельно от допуска модели. См. [контракт](docs/agent-workspace-runtime.md#названия-связанных-codex-чатов).
- Обычный Codex Desktop получает модель и effort из outer MCP frame и
  выдаёт одноразовый proof через прежний paired bridge с источником
  `codex_mcp`. Старые и новые сессии имеют раздельный private state.
  Имена `trelio-runtime` и `trelio-runtime-local` находятся вне matcher
  старого `PreToolUse`. Не читать или менять hook trust ради перехода.
  В этих MCP-ответах показывать фактический отказ допуска и сохранять reason.
  Прежний код на сервере и в диагностических метриках совместим с hook-маршрутом.
- Запуск новых чатов Codex в общем `trelio-codex-conversation.mjs` – [личная привязка папки](docs/agent-workspace-runtime.md#codex-new-chat); company задачи не определяет launch root. Без existing managed binding hook молчит: чтение задачи не запускает onboarding и не просит выбрать или привязать папку.
- [Формат черновика запуска DeepSeek Harness](docs/agent-workspace-runtime.md#native-deepseek-harness-connection) согласован с запуском из карточки задачи в Codex и Claude Code.
- Явная [настройка Codex](docs/agent-workspace-runtime.md#codex-connection-wizard)
  открывает мастер через `prepare_codex_connection`. При недоступном мастере
  или `unconfirmed` продолжай в чате через `setup_codex_project` с теми же
  аргументами компании. Ручной сценарий принимает привязанную папку.
  Для текущего проекта нужен точный native read. Отмена выбора завершает попытку.
  Системное открытие на Mac и `project/create` на Windows требуют сверки корня
  в каталоге перед записью. Сохраняй чужую привязку и нативное доверие.
  Проверяй проект, регистрацию, привязку браузера и живой @Chrome отдельно.
  Продолжение после показа мастера читает квитанцию той же карточки по native
  чату. Выбор папки, подтверждённая регистрация и браузерный обмен читаются
  отдельно без раскрытия пути и повтора записи.
- Привязка браузера повторяется отдельно от настройки папки. Подтверждение
  открывает браузер, а локальный listener держит verifier до одноразового
  обмена. Team/Run access и срок браузерной привязки принадлежат backend.
- Синхронизация названия связанного чата – optional механика runtime после Run lifecycle,
  без модели, для task/project/company Workspace, включая unfiled:
  [контракт](docs/agent-workspace-runtime.md#названия-связанных-codex-чатов).
  Локальный scope не заменяет серверный допуск.
  Exact locator выбирает сервер, inherited `CODEX_THREAD_ID` не заменяет его.
- Для session-bound Agent Skill `CODEX_THREAD_ID` берётся из private exact-ID
  binding текущего hook-события, а не окружения долгоживущего MCP. Отсутствующий
  binding исключает stale inherited ID. Этот ID не даёт прав Trelio или внешнего
  сервиса; название проверяется по exact ID ответа. Регрессия проходит реальный
  hook с отсутствующим/чужим environment ID и отдельный skill subprocess.
- Browser-навыки используют общий host-owned `browser-session-v1`: signed
  descriptor выбирает класс хранения, absolute lease и opt-in manual assist;
  host один раз реализует browser discovery, Playwright bootstrap, process
  lifecycle и profile lock. Provider-specific navigation, selectors, read
  guards и mutation authority в generic host не переносятся; профили разных
  навыков не объединяются.
- [Одновременная работа с аккаунтом](docs/visual-browser.md#single-account-session)
  разрешена по умолчанию. Очередь или отказ при занятом аккаунте задаёт только
  подписанный навык. Не определяй режим по имени сервиса. Проверяй одновременное
  открытие из разных чатов, вход, обновление и выход при обоих порядках закрытия.
  При [сохранении профиля](docs/visual-browser.md#parallel-skill-sessions)
  проверяй, что новые гостевые cookies второго окна не вытесняют общий вход
  даже после закрытия первого без изменений. Проверяй повторное открытие
  из обоих чатов и чтение из третьего до и после закрытия рабочего окна.
  Учитывай приоритет явного входа, обновление прежних cookies и выход.
  Сохраняй исходную ревизию, отдельные окна, управление и сроки. В режиме
  одного клиента проверяй очередь, отмену и закреплённый стартовый адрес.
- Caller-owned Playwright использует общий [controller](docs/agent-workspace-runtime.md#caller-browser-controller),
  signed opt-in и SAME admitted skill/account path. Terminal stdin не является
  межходовым протоколом; новый канал не подключается к старому denied terminal.
  Unknown result читается по прежнему request ID без replay. Сохраняй историю
  до закрытия сессии без лимита числа команд. События рабочей Page добавляет
  общий controller по opt-in caller после проверки кабинета; параметры файла
  и URL остаются у provider. Host не исполняет caller source и не меняет
  provider auth/mutation authority.
- Локальные формы и private skills используют общий [renderer](docs/local-forms.md):
  декларативные поля/QR/status, без собственной HTML/CSS-копии и secret prefill.
  Protected input новых company/private Secret использует тот же loopback и writer;
  после persist failure форма терминальна, exact native receipt читается без
  повторной записи. Открытие формы не является сохранением или входом.
- [Открытие внешних приложений](docs/visual-browser.md#external-application)
  согласует агент в общем браузере. Сохраняй адрес внутри расширения,
  исходный документ и одноразовый кадр. Отмена, смена документа или потеря
  ответа исключают повторный клик и повторную передачу ссылки.
  Проверяй продолжение после отмены до реальной передачи протокола ОС.
  Системный диалог после передачи может удерживать ввод.
- Визуальные browser-навыки следуют [контракту](docs/visual-browser.md):
  Signed presentation по умолчанию windowed; hidden opt-in, owner pinning и
  видимый human setup сохраняют исходную lease и stop/save-before-relaunch.
  Ordinary visible startup and agent input preserve OS foreground. Only explicit
  setup/show-login request focus for the owned manual window. Restore it when
  minimized, use attention when foreground is not confirmed, and return the
  presentation receipt without claiming sign-in. Native failure keeps the
  manual gate and content private.
  Signed manualCompletion reuses the SAME manual stop/save gate after two stable
  readonly exact-origin/document observations; blockers/unknown/expiry never
  authorize close, input, credential access or lease renewal. Default remains off.
  Общий UI fallback использует только уже допущенные controls, без write replay.
  Copy/paste uses an explicit rendered selection and fresh frame in the same
  worker. One-use RAM only, no ambient clipboard or copied text in receipts.
  [Workflow](docs/visual-browser.md#как-перенести-выделенный-текст).
  Signed headless text workflows can paste one generated HTML table through
  the Chromium process-local clipboard. Keep the fresh frame, exact tab,
  before-input credential guard and one native dispatch. No desktop
  clipboard, standalone action or model-visible clipboard data.
  Фиксированная клавиша Alt/Option+Shift+S использует прежний свежий кадр
  и проверку доступа. Результат сочетания определяет и сверяет навык.
  Безымянное обычное поле семантический кадр связывает с нативным фокусом
  только по геометрии, без передачи значения или изменения защиты форм.
  Cross-window work text uses one declared type-text call with the destination
  frame. Keep common skill guidance in the generated MCP projection.
  Signed semantic controls/field comparisons pin exact owner policy before IO;
  compare business intent privately, return enums only, preserve auth/manual gates.
  Signed row observations use visible cells and native ARIA state. Capturing a
  site's Copy Link result binds one fresh click to the same signed document and
  returns only a route-approved file URL. See [visual controls](docs/visual-browser.md).
  Signed row details pair each rendered data cell with a visible column header
  inside the same table. Keep cells bound to their row, preserve the existing
  private text policy and omit ambiguous columns, hidden content and IDs.
  Signed ordered lists compare the selected item with the observed address.
  Return an order witness without authorizing input. Temporary exports and
  original-file read-back retain ordinary file validation and use the current
  launch's private cache under the exact signed route.
  Embedded properties use one visible same-origin frame on a signed exact
  document route. The text receipt carries the parent reference and never
  supplies coordinates or a frame that can authorize input.
  Signed embedded item actions compare an opaque key in the visible item and
  its direct child, or require that exact item as the sole visible selection
  for a separate confirmation button. The signed skill supplies the markers.
  Recheck both documents and the same hit-tested control after hover.
  Отдельный `controlPanelPaths` допускает чтение видимых элементов панели.
  Сверяй путь и попадание в обоих документах. Для ввода в нативную панель
  нужен отдельный подписанный `inputPanelPaths`. Привязывай действие к тому же
  документу, элементу, фокусу и выбранным вариантам. Ссылки и значения полей
  не выходят из панели. См. [контракт](docs/visual-browser.md#embedded-control-input).
  Signed collection observations pin the caller's HTTPS page and search query.
  A same-document route change retires its coordinates at native dispatch.
  Only the match flag crosses the browser result boundary.
  Managed visual/persistent profiles disable Chromium sign-in with both current
  and next-startup preferences; website login and personal Chrome stay separate.
  Website notifications are blocked and read back before provider navigation in
  every owned profile, including restore. Native site dialogs retain the
  original input without replay. Prompt values stay private until a fresh
  confirmation; beforeunload only stays on the page. Text shows the whole
  bounded message; screenshots page it and enable confirmation at the end.
  Unreadable messages on verified pages can be dismissed. Report exact closed
  site dialog refusals without declaring manual handoff. Login and OS gates
  use their own routes.
  the value-free form reader with visible labels and controls. The presence
  of a password/OTP field changes presentation only. Signed authentication,
  protected Secret delivery, field comparisons and manual handoff keep their
  existing native guards.
  Detached workers close owned windows after ten idle minutes through the SAME
  graceful save/cleanup path. Only valid working commands reset idle; status,
  wait and heartbeats never do. In-flight bounded work finishes first; manual
  login cannot disable idle. The original absolute lease never slides.
  managed browser with fixed hidden presentation, never silent ordinary
  Chrome/computer fallback. Native browser admission is structural only;
  URL/input stay local. Verified private-owner intake admits browser input
  through the current native receipt. Reply-only recovery stays read-only;
  protected Secret input stays task-only. Each command repeats the pass/proof
  checks. Its local five-second budget starts before native HTTP, including
  private I/O; server/device wall-clock skew never renews or rejects it. See
  Production startup failures carry the SAME closed stage/code result through
  worker HTTP/MCP and later status/wait. Never forward exception prose, enable
  native logs, guess a root cause or retry startup from diagnostic evidence.
  A retired unresolved response refused by Fetch fences only its guarded
  tab until a fresh allowed top-document commit. Preserve the old-document
  refusal through request start, same-document navigation and history restore.
  MCP explains the observed cause and limits recovery to a new read navigation
  with the same account. See [visual browser](docs/visual-browser.md).
  An observed main-document redirect outside the allowed origins returns
  `navigation_origin_mismatch` without closing the browser or exposing its URL.
  Stop a denied HTTP Location at the paused response before a browser error
  document can trigger another request. Keep signed file redirects separate.
  The signed provider owns any alternate entry point and verifies its result.
  Windows visual profiles and extensions use an exclusive short, owner-only
  staging directory separate from the encrypted account snapshot. Validate the
  Chromium path budget before reading that snapshot. An authenticated upgrade,
  accepted socket or socket closure establishes observed transport progress.
  Windows/Linux and hidden startup use one public, value-free extension page
  to wake MV3 through runtime messaging. Its bounded wake repeats only before
  a value-free acknowledgement from the exact owned worker. Reuse that tab
  after policy/auth via about:blank; provider URLs/tokens never enter argv,
  and the original handshake deadline/single launch remain unchanged. Visible
  Windows enables Chromium's worker priority voter in its isolated browser.
  Visible macOS retains windowless start.
  Protected automatic sign-in uses signed recipes and host-owned encrypted
  credentials, never model values; see [authentication](docs/visual-browser.md#protected-authentication).
  Preserve the pending sign-in reason for status/wait across denied commands.
  A blocked screenshot reports manual_control_active for that command only.
  A successful manual handoff clears the old reason without retrying input.
  Signed protected form login binds the exact document and optional distinct
  native POST path in the secret-delivery fingerprint. Force the same-document
  HTML fallback to POST before either field. Distinct actions must already be
  POST. Recheck the same form, action and method before each setter and the
  single click. Alternative layouts share one password attempt; selectors
  stay in the signed skill.
  A protected follow-up password observation selects one visible empty field,
  even with hidden template inputs. Its private writer rechecks those same
  conditions. General Secret selectors retain exact DOM uniqueness.
  The password observer and writer share one continuation rule. A unique
  named button takes priority over generic same-form submits. The writer
  pins that button and rejects replacement or ambiguity before click.
  A protected password receipt gives the exact field mapping used by the
  private writer. Copy it into the existing prepare schema. Keep independent
  origin/Run/Secret checks and the original click's 60-second window.
  Missing API support is a runtime capability gap, not a ban on automatic login.
  Signed setup guidance uses `trelio.protected-browser-auth-setup/v1` and the
  common local-form renderer. Static paragraphs/approved-origin links never
  change credential/fence fingerprints or trigger account-setting navigation.
  The setup worker pins the existing encrypted credential revision before
  presenting the form. It can replace that pair without decrypting the old
  values or requiring a separate status call. CAS rejects a concurrent change.
  Compatible authentication updates use `trelio.protected-browser-auth-compatibility/v1`:
  bind reusable secrets to exact delivery forms; legacy migration requires full
  signed previous recipes matching the encrypted hash, never a hash exception.
  Status is read-only; pending input/unknown ACK fences survive without writes.
  Generic email OTP uses `trelio.protected-browser-mail-auth/v1`; provider
  matchers/selectors stay outside host. Capture native UID baseline BEFORE any
  mail-triggering input, serialize browser attempts per mail account, keep OTP
  in private pipes, and grant exact Seen only after positive browser success.
  Persist attempt/ACK fences in the SAME encrypted credential record; a lost
  result permits observation/verify-only, never code/STORE replay.
  Signed authentication `follow` transitions use the additive
  `trelio.protected-browser-auth-transitions/v1` capability: exact same-origin
  anchor/path, no fields/values/popups/downloads or visible password/OTP.
  The SAME private attempt fences the click before dispatch; lost response,
  loop or restart never replay it or the password. Provider selectors stay
  outside generic host; pure and native browser guards are mandatory.
  image-only MCP по умолчанию с явным text opt-in, managed Chromium с private live profile и AEAD snapshot
  после нормальной остановки, native OS keyring, company/member claim и
  непродлеваемая lease. Собственный capture удаляет bounded ancillary iCCP без
  распаковки/выдачи профиля; CRC и весь PNG проверяются, обычный MCP validator
  остаётся строгим. На границе CLI/MCP проверяй PNG с метаданными рабочего
  браузера: ID сеанса и кадра совпадают со снимком, сайт совпадает с запросом,
  адрес после редиректа передаётся только как HTTPS origin. Late bootstrap отменяется до browser launch; main-frame
  navigation отзывает старый frame token; browser load metadata ожидается bounded
  без DOM/selector polling. При [возврате из ручного входа](docs/visual-browser.md#live-login-handoff)
  проверь один и тот же документ по подписанным условиям до и после
  восстановления защиты. Проверь отказ, повторный `ready`, снимок
  и однократное сохранение при остановке. Ошибку остановки отличай от ошибки записи.
  Windows/Linux startup использует внутреннюю new-tab вкладку без URL в argv;
  background-only lifetime без окна применяется только к macOS.
  Видимый Windows Chromium получает `SW_SHOWNOACTIVATE` от signed worker.
  Chromium использует размер окна из профиля, сохранённый maximized сбрасывается
  при восстановлении временного профиля. Worker ждёт exact browser
  exit и владеет дочерним Job Object. Native startup-info, OS foreground
  regression и ignored browser stdio обязательны.
  The Windows fixture reports closed foreground process categories on failure,
  distinguishing console, shell, browser and Windows UI/dialog actors.
  Every change from the baseline PID still fails, including unavailable actors.
  No executable path, window title, extra observation or focus restoration.
  Startup-info fixture импортирует Utility по fixed PSHOME без module discovery;
  его closed stage diagnostics не продлевают 30s bound и не заменяют Win32 assertions.
  Новый owned профиль заранее получает обычный continue-session preference;
  одного --restore-last-session недостаточно до первого закрытия Windows/Linux.
  Existing Preferences не перезаписываются; policy ставится до provider URL,
  readiness подтверждается отдельным hello. Fixture diagnostics возвращают
  только закрытый stage/exit и категории sandbox/display, никогда raw stderr.
  Native fixtures keep production's ignored stdio and default logging flags.
  Stage diagnostics never enable Chromium file logging; explicit diagnostic
  repros alone may read a bounded private log. A pipe/log must not alter stop lifetime.
  Loopback transport permission отделён от origins/content matches; CSP connect
  ограничен exact private портом. Fixture log tails дают только закрытые счётчики;
  detached fixture сохраняет те же bounded stages в частный diagnostic-файл.
  Each pending browser command belongs to its exact socket. Retired connections
  cannot change readiness, auth or window state on a newer one. The native
  fixture delays an old close into the restored browser's first capture.
  Both detached session/authentication fixtures preserve the original assertion,
  always close their synthetic listener/keyring handle, and never erase an active
  claim/profile. Assertions never print the bearer-bearing owner descriptor.
  The native authentication fixture also closes its own HTTP listener directly
  on abort, independently of a blocked browser queue; closed variant/action/
  state/reason diagnostics retain the original failure and unchanged deadlines.
  Synthetic startup failures retain only closed startup phases and common native
  process categories; messages/paths/owner data never enter fixture evidence.
  Fixture startup keeps at most 32 closed transport/bootstrap milestones in RAM,
  emitting one snapshot after the original handshake. Distinguish absent socket
  from a closed prior connection; no per-event disk writes, native logging,
  extra API probes, retry or longer deadline. Revalidate at the file boundary.
  Owner-publication failures also retain an allowlisted filesystem syscall;
  authentication fixtures retain only closed reasons and synthetic effect counts.
  A failed authentication bootstrap also retains its current browser's numeric
  exit/signal/category and fixed native-log counters, never raw native output.
  Synthetic auth diagnostics distinguish finished POST responses from consumed attempt steps without raw values; the original success assertion and no-replay fence remain strict.
  Fixture-only authentication transport evidence retains the last eight closed
  operation/result buckets from original calls, never an extra probe or input retry.
  After a positively acknowledged authentication action, only a closed native
  receiver transition may repeat the value-free probe under the same deadline.
  Input, policy errors and unclassified transport failures remain non-retryable.
  The exact native BFCache receiver-close constant shares that readonly mapping;
  an initial probe or unknown input never gains retry authority. Compose the
  materialized extension with the real attempt controller and unchanged clock.
  Parallel detached fixture failure tails are execution-owner-specific; ready
  retains closed stop/snapshot/persist/cleanup cause without retry or raw errors.
  Post-sibling navigation keeps the original validated reason, elapsed time and
  closed extension transport outcome without changing deadlines or retrying.
  Parallel fixture cleanup preserves the first assertion even if either worker
  fails shutdown, closes each own sibling independently and stops its synthetic
  listener on cancellation; failed evidence/active profiles remain intact.
  Authentication fixtures assert the first native navigation before input, distinguish its exact error/manual_control_active observation gate from startup failure, retain only common validated diagnostics and reset evidence per browser generation; no readiness inference, retry or deadline extension.
  A cold worker's wait preserves the original navigation refusal even after the
  saved profile has restored. Status does not retire it; subsequent explicit work
  supersedes it. Repeated wait is read-only and never replays navigation.
  Fresh navigation's initial screenshot/read-text retains the SAME closed
  fixture phases and original response reason, independently for both owners.
  No extra observation, retry, weaker assertion or longer deadline.
  Scroll keeps the SAME original closed transport/input/capture phases and
  response before cleanup; no additional input, capture or larger deadline.
  Diagnostic evidence alone never fixes or permits replay of a failed action.
  Browser document refusals project closed evidence of response, renderer or
  the first global guard failure under the same session fence. Do not expose
  URL/MIME/native text or use this evidence to relax policy or replay input.
  An already-retired Fetch response for a positively identified child of
  the guarded native tab only retires the observation. Require Chromium's
  exact structured missing-request failure; keep root/unknown frames and
  every unexpected command error fail-closed. Never retry a native command.
  See [visual browser contract](docs/visual-browser.md).
  Native manual-close regression shares the auth fixture's owned HTTP abort
  helper: abort its failed producer before HTTP-close waits, close listener/sockets
  before browser-queue cleanup, retain the original assertion, and emit only
  fixed phase/completion/state/reason/errno/syscall/stage counts before cleanup.
  Stopped, already persisted profile disposal has bounded transient rm retries;
  snapshot/auth/ACL/persist/input never replay. Detached-worker fixture disposal
  preserves the original assertion if final removal also fails; claim absence
  remains mandatory before removing its disposable directory. Native fixtures retain strict failure.
  Browser stop joins native stdio close as well as main exit under the SAME
  stop budget; failed fixtures retain their profile without recursive rm retries.
  Cleanup diagnostics expose only closed owned-file categories, never paths.
  Detached owner descriptor I/O/cleanup share the SAME PID/nonce private mutex
  as mirror readers; no age-based eviction of a live/paused holder. Its empty root
  stays outside the claim. Recheck complete original ownership/lease after
  waiting; never retry failed writes, ACL checks or browser/credential input.
  Ubuntu namespace restriction решается exact AppArmor profile в CI, без
  --no-sandbox и глобального отключения ограничений; production не меняет OS policy.
  Linux CI APT preparation использует bounded HTTPS mirror recovery, не skip
  native fixtures; [контракт](docs/visual-browser.md#проверки-и-текущие-границы).
  Its isolated Xvfb display also owns a real Openbox window manager. Verify
  live-child/EWMH readiness before the native suites and stop only that child;
  an X server alone cannot prove minimize/restore behavior. No OS test is skipped.
  Manual-completion fixtures preserve the original startup result and closed
  lifecycle evidence, stop their owned HTTP listener on abort and keep failed
  profiles; an isolated passing run never erases an unexplained hosted refusal.
  The synthetic site acknowledges each phase transition from its owned server.
  Observe the actual document requests and save count before cleanup.
  X11 child сохраняет DISPLAY и путь XAUTHORITY без выдачи auth cookie модели.
  crash не доказывает save/login. Native OS tests обязательны.
  macOS protected-session CLI/worker проверяет library-validation policy своего Node. При несовместимом
  embedded Node выбирается проверенный standalone Node >=22 той же архитектуры
  из fixed host roots под общим deadline; signatures/OS policy не меняются.
  Public identity probe использует оставшийся исходный бюджет 30с, без отдельного
  1.5с cutoff или принятия late result; нет повторного запуска после deadline.
  Нет plaintext vault fallback, model executable override или запуска shell.
  Native vault deadline подтверждается JS-границей, а не только N-API signal:
  late result обнуляется и не продолжает preflight; неизвестный set не повторяется.
  Его отдельная input copy живёт до native settle, чтобы caller cleanup не менял
  ещё выполняющуюся запись OS. Secret delivery идёт только после выбора Node.
  Обычный запуск не использует DevTools pipe/port или WebDriver spoof.
  Debugger adapter имеет fixed Page/Input, единственный постоянный
  Emulation.setFocusEmulationEnabled(true) для owned work target и response-only Fetch guard;
  явное скачивание временно маршрутизирует Document GET при нажатии кнопки
  и связывает его Request и Response по [контракту вложений](docs/visual-browser.md#входящие-вложения),
  без чтения request headers/body, XHR или POST replay. В остальном guard остаётся response-only,
  без чтения body/headers в MCP. Headerless HTTP redirects разрешаются по status.
  Основной документ в обычном режиме `use_trelio_browser` допускает также
  [текстовые документы](docs/visual-browser.md#standalone-text-documents).
  Используй фактический тип ответа и отрисованный текст. Проверяй первый
  переход с пустой вкладки и сохранность пробелов в JSON при чтении частями.
  Защищённый режим, навыки и вложенные фреймы по-прежнему требуют HTML.
  Загрузка файла остаётся отдельной операцией. MIME exception
  DNR даётся exact tab только после включения Fetch и auto-attach вложенных
  фреймов. Новые popups сохраняют строгий DNR default. Вложенная страница
  проходит тот же status-aware Fetch guard, включая отдельный Chromium target
  и его дочерние фреймы. Guard включается до возобновления этого target,
  а команды ответа идут с его native sessionId. Проверяй iframe-редиректы
  с binary MIME и отказ конечного файла даже при наличии Location.
  Отказ подтверждённого дочернего фрейма закрывает
  его ответ и отзывает прежний токен, но не блокирует свежее чтение родителя;
  основной и неопознанный фреймы закрыты по [контракту](docs/visual-browser.md).
  Навигация и отказ привязаны к той же вкладке, что и наблюдение. Известный
  HTTP-статус основного ответа выдаётся одинаково для текста и снимка.
  Состояние вкладки сверяется после наблюдения и перед первым вводом после
  асинхронной подготовки, без повторного capture/input.
  Служебная new-tab Windows/Linux переводится в
  about:blank до attach; bounded native metadata wait не делает HTTP.
  Detach отзывает exception и блокирует input
  до завершения policy write. Cookie API отдельно
  обслуживает private session-auth: signed domain scope, bounded schema, CHIPS
  identity и AEAD snapshot, без cookie-valued полей в MCP. Restore идёт до
  provider navigation и не повторяется при reconnect.
  Navigation DNR rules живут в browser session, ставятся до provider URL и
  не требуют persistent ruleset в auth archive. Read/write/inventory failures
  сохраняют отдельные закрытые startup stages.
  Last-window cleanup не считается logout; explicit logout при открытом окне
  очищает overlay.
  Last-window handoff отправляется синхронно по tracked native window events:
  async windows query после закрытия может не получить callback при teardown.
  Last-window auth/event frames drain before closing the owned MV3 WebSocket;
  deliberate stop and an already queued reconnect never revive that transport.
  A live connection can retain windowless Chromium. Keep actual native exit/close
  before snapshot, the original deadline, explicit logout and no-replay fences.
  If the socket drops before or during the final auth read, allow native Quit
  or a live reconnect within the same stop budget. Before hello the worker
  republishes its current jar, including logout. Never restore twice or force
  a successful save from a stale connection. Keep [shutdown regression
  coverage](docs/visual-browser.md#visual-auth-shutdown).
  Apply cookie events immediately and replay them over the latest pending
  inventory. Closing a nonfinal window never consumes that replay. On restore,
  preserve a native persistent replacement with the same full cookie identity.
  Legacy snapshots сохраняют native cookies, explicit empty overlay удаляет stale
  session rows. NetworkDataMigrated сохраняется вместе с native Cookie DB.
  Restore проверяет Base64 линейно до записи файлов: крупный IndexedDB entry
  сохраняет schema-v2 limits, строгие alphabet/padding и исходные bytes.
  Никакие auth values не входят в worker.js. Локальный isolated link router
  читает href exact trusted click для same-tab navigation,
  не выдаёт модели DOM/код и не принимает произвольные scripts/selectors.
  Capture/input не активируют app; native foreground tests следят за событиями
  со старта на macOS и Windows без возврата прежнего фокуса. Anchor routing не доказывает поддержку всех site
  popups/iframes. Source probes не входят в package и не являются fallback.
- Визуальный браузер по умолчанию открывает HTTP(S)-ссылки и редиректы и
  применяет тот же режим к штатным файловым командам публичных и приватных
  навыков. Явные signed legacy значения `externalNavigation` поддерживаются.
  Default действует при новом запуске; режим живого owner сохраняется.
  [Visual contract](docs/visual-browser.md#внешние-ссылки).
  Headless Chromium использует desktop User-Agent с major выбранного binary
  с первого запроса. Режим окна и scopes сохраняют свой отдельный контракт.
  [Версия и запуск](docs/visual-browser.md#обычный-chromium-и-локальный-adapter).
  Синтетический Playwright проверяет подстановку и отказ пробы версии через
  подставной ответ процесса. Фоновая очередь не зависит от запуска shell;
  срок реальной пробы и проверки профиля остаются в рабочем коде.
  Cookie overlay по умолчанию сохраняет exact scopes. Signed profileAuthentication
  вместе с externalNavigation сохраняет все auth cookies изолированного профиля
  без списка SSO; protected credential delivery сохраняет exact scopes.
  overlay для своей сессии входа. Живой браузер сохраняет прежний режим
  до обычного закрытия. Проверь native reopen с отдельным хостом входа.
- Входящие вложения – отдельный signed `attachmentDownloads` opt-in в
  [visual contract](docs/visual-browser.md#входящие-вложения). Только координаты
  fresh frame. Для встроенной кнопки привязывай обработчик к документу под
  точкой клика. Сверяй документ после наведения, относительный адрес разрешай
  в самом просмотрщике. Проверяй в Chromium разные origin, одинаковые URL
  соседних фреймов, фоновый переход и единственный запрос оригинала.
  Проверяй также временную ссылку без вставки в DOM, ссылку с отдельной
  вкладкой и сохранённый при загрузке страницы обработчик открытия окна.
  Обработчик страницы может принять действие дочернего просмотрщика только
  во время обработки сообщения выбранного окна. Если родитель открывает
  вкладку позже, требуй нативную отметку Chromium о действии пользователя
  для того же адреса, источник из выбранной ветви и подтверждение нажатия
  в исходном документе. Для отдельного окна того же origin требуй передачу
  действия из выбранного документа и расход активации Chromium. Проверяй
  прямой вызов с остановкой всплытия, сообщение другому окну и отказ для
  фонового таймера с общей активацией. Совпадения URL недостаточно.
  Для перехода из iframe
  в основную вкладку останови GET до сети и подтверди нажатие в том же документе.
  Для новой вкладки свяжи источник и фрейм с одноразовым локальным перенаправлением
  до сети. Проверяй оба порядка событий и отзыв правила при отказе.
  В обычном браузере используй для GET уже остановленную вкладку. Исходный
  документ с черновиком не должен получать даже `beforeunload` при отказе.
  Проверь связь последнего GET и его ответа до чтения байтов. Закрывай
  вкладку после выдачи файла и при отказе, сохраняя открытый HTML-просмотрщик.
  Не повторяй запрос из уже открытой вкладки с ошибкой браузера.
  Локальный href/one-click popup router, browser-owned authenticated
  stream, 20 МиБ/30с, exact main-frame DNR exception и отзыв. Не raw HTTP и не
  body/URL в MCP; проверенный original выдаётся private local receipt на 24ч,
  с quota/unsafe-path guards, без исполнения, извлечения архива или auth reset.
  При inline-чтении CSV возвращай текст только в исходный private вызов навыка,
  минуя файловый кэш. Сохраняй проверку типа и размера исходных bytes. Проверяй,
  что продолжение диалога и публичный MCP не получают приватный результат.
  Markdown выдаётся как проверенный UTF-8 файл. Храни `.md` отдельно от
  старого typed cache, чтобы откат рантайма сохранял обычные скачивания.
  TSV сохраняет исходные UTF-8 bytes в том же каталоге расширений.
  Пустое вложение TSV требует тех же явных метаданных, что и CSV.
  EPUB проверяет первый физический ZIP-элемент и наличие контейнера.
  Сохраняй исходный архив в каталоге расширений.
  Для GET из скрытого iframe сохраняй нативную связь с корневым фреймом до
  остановки запроса. Она включает iframe, созданные самим кликом. Не читай
  дерево фреймов, пока Fetch держит их навигацию. Корневое поколение, signed
  URL policy и один исходный клик остаются общей границей.
  PDF продолжает нативную форму из прямого дочернего кадра
  открытого документа по [подписанному контракту](docs/visual-browser.md).
  Ответ привязан к исходному запросу и проходит файловую проверку.
  Для `window.open` достаточно возможности заменить дескриптор. Поддерживай
  configurable-функцию без writable и восстанавливай исходные флаги.
  Chrome устанавливает fixed MAIN router по подписанному opt-in прямо перед
  file-button click. `document.open()` может удалить ранний listener при том
  же URL. Используй прямой результат установки в текущем верхнем фрейме.
  Обычные non-HTML navigate остаются запрещены; native fixtures проверяют
  anchor/button, bytes, сохранение чата и отсутствие focus на всех OS.
  HTML viewer возвращает обычную observation, никогда file receipt. Внешний
  сайт не расширяет исходный provider: дальнейшая UI-работа принадлежит общему
  браузеру либо отдельному навыку сервиса, без чужих recipes в provider/host.
  Generic ARIA menuitem получает
  прежний button DTO, без расширения mutation authority. Empty 204 не кешируется.
  Signed attachment CDN redirects use a temporary exact top-frame GET rule,
  revoked before other navigation. Signed `attachmentFilePolicy` also admits an exact
  file-only origin for the direct GET. При перенаправлении внутри service worker
  сайта без видимого HTTP Location связывай выбранный адрес с началом навигации,
  инициатором расширения и текущим запросом Chromium. При смене сетевого ID
  в исходной вкладке требуй прежний загрузчик и совпадение перехватов
  Request и Response последнего GET. В изолированной вкладке сверяй
  статус ответа по ID и адресу. Не переноси подтверждение со старого
  запроса. Проверяй цепочку после
  открытия через другой фрейм и 302. Для расхождения кодировок Location
  сопоставляй оба конца перехода и идентификаторы Fetch и webRequest.
  Подмена загрузчика или неподтверждённый запрос обрывают эту связь. Не расширяй точное
  исключение для CDN. Для обычного чата проверяй закрытую причину отказа
  в MCP сразу и через `transfer_status`. Согласование формата со старым
  процессом навыка относится только к его вызовам.
  Если service worker передал оригинал менеджеру скачиваний Chromium,
  связывай его с тем же GET по кадру и обоим адресам. После выбора
  получателя не разрешай второй ответ. Проверяй прямую передачу и 302.
  Site-declared unsupported formats use
  data under separate rollback-safe directories and the same quota. Known active
  suffixes cannot override the verified type or the `.bin` fallback.
  No new browsing, cookie or execution access. Closed navigation diagnostics
  carry the refusal stage and supported fixed codes. Only an origin-policy refusal
  can carry SHA-256 of the canonical origin for comparison with an independently
  known public endpoint. Never copy URL, path, headers or query. Zero-byte CSV
  needs explicit empty identity attachment metadata. Signed document references project the top-frame ID and
  approved tab or slide selector only. Reconstruct the native top-frame URL
  with its split CDP fragment. See the same visual contract.
  Если сервис показывает несколько допустимых адресов страницы, навык
  узнаёт фактически открытый адрес и передаёт его для точной сверки.
  Embedded upload requires a signed direct same-origin picker pathname and
  pinned top editor reference, on the original native target and fresh frame.
  Native office-viewer fixture retains only fixed action phases, closed result
  state/reason, control/request counts and frame/title booleans from the original
  responses. No extra observation, input retry, readiness wait or weaker menu/
  bytes/single-GET assertion is permitted by that diagnostic evidence.
- Голосовые плееры требуют отдельный signed `audioDownloads` и API marker:
  [контракт](docs/visual-browser.md#голосовые-сообщения). Только fresh координаты,
  native audio source либо один trusted play; локальный blob того же документа
  или прежний guarded main-document stream. Не XHR/HTTP extractor, не запись
  микрофона/системного звука. MIME/bytes, общий deadline, late credential/frame
  guards и private receipt обязательны; unknown не разрешает replay.
  Audio refusals retain only closed stage/code/format-family or numeric HTTP
  status through the SAME result validator; no raw headers, prefix bytes, URL
  or exception prose. Diagnostic evidence never admits a container or a retry.
  MP4 refusal details distinguish MIME mismatch, bounded boxes and required
  audio/data from forbidden video tracks without disclosing metadata or bytes.
  AAC MIME labels may describe a fully validated audio-only M4A container;
  retain canonical audio/mp4 receipts and exact bytes, never relax box/video guards.
  Native fixture-only arm phases retain only the exact pending operation's closed
  stages; no page/source/error data, extra input, retry or larger deadline. See
  the same audio contract; phase evidence alone is never a fix.
- Исходящие файлы в обычном браузере доступны через `upload-files`.
  Подписанные навыки включают `fileUploads` через additive API marker по
  [контракту](docs/visual-browser.md#исходящие-файлы). Один coordinate
  click/native chooser получает только frozen regular files, без фильтра
  расширений, DOM/source/bytes в MCP и OS dialog. Source не меняется;
  copies вне auth profile живут до cleanup. Loader/frame/manual/lease и
  no-replay сохраняются; native fixtures проверяют разные типы и multi-file.
  Site acknowledgement is observed in a fresh frame after its own completion;
  chooser dispatch never proves asynchronous site completion or permits replay.
  The signed upload receipt exposes only frozen sizes and digests, after the
  same chooser accepts the files. The ordinary browser keeps its current reply.
  Native upload fixtures use unique fresh rendered-control coordinates, not
  fixed pixels; missing controls fail before the one chooser click.
- Signed provider может явно выбрать bounded text observation по
  [контракту](docs/visual-browser.md#текстовый-режим). Default image-only не
  расширяется автоматически. Fixed isolated reader не выдаёт HTML/JS, input
  values, cookies/storage или произвольный DOM; оба MCP variants проверяются.
  Явные contenteditable=false документы читаются вне form/label; editable-
  предки, false-вставки в редакторе и значения ARIA textboxes остаются закрытыми.
  [Поиск нативных полей без имени](docs/visual-browser.md#клик-и-фокус) доступен
  подписанному читателю в обычном кадре на origin навыка. Сохраняй hit-test,
  совместный кадр с кнопками и границу защищённых форм.
  Полнота bounded rendered text проверяется пагинацией, не скриншотами.
  Режим rows отдельно сообщает геометрию общей области списка. DOM-атрибуты
  ARIA дают число строк и состояние загрузки только там, где их указал сайт.
  Подписанное чтение контрола с обязательным выделением принимает точный URL,
  роль и публичный идентификатор выделенного элемента. Признаки интерфейса
  задаёт навык. Chromium сверяет выделение и тот же контрол после наведения.
  `VISUAL_RENDERED_CONTROL_MATCH_API` использует два точных классовых маркера
  для одного видимого элемента без ARIA-роли. Сохраняй приватный дескриптор,
  сверку после наведения и запрет клика по вложенному отдельному контролу.
  `VISUAL_SCROLLPORT_MATCH_API` использует два точных классовых маркера
  на подписанном маршруте документа. Кадр разрешает один вертикальный wheel
  в пределах оставшегося хода. Узел, точка и полный адрес со ссылкой на
  выбранный элемент сверяются повторно после наведения.
  `VISUAL_ORDERED_ITEMS_API` читает порядок видимых элементов по подписанным
  структурным маркерам маршрута. `VISUAL_ORDERED_DOTTED_IDS_API` допускает точку
  в буквальном префиксе DOM ID. Префикс не используется в CSS, суффикс и его
  сверка с точным селектором URL сохраняются. `VISUAL_ORDERED_NUMBER_API`
  читает порядок по видимым номерам независимо от формата ID. Пропуск или
  повтор номера оставляет порядок неподтверждённым. Если подписанный
  рецепт задаёт индекс в префиксе ID, он должен совпасть с позицией элемента.
  `VISUAL_ORDERED_SELECTION_MARKER_API` читает выбор по присутствию видимого
  маркера на подписанном дочернем пути. Маркер и класс могут подтверждать
  один ID. Разные ID или несколько видимых маркеров делают снимок неоднозначным.
  `VISUAL_ORDERED_DOCUMENT_TREE_API`
  читает выбор по прямому пути к дочернему контролу. Только здесь CSS
  `visibility` проверяется на самом элементе с сохранением остальных проверок
  всей цепочки. Видимая свёрнутая ветка делает снимок неполным. Пакет сохраняет
  хеш всего видимого порядка и не выдаёт кадр с правом ввода.
  [Контракт](docs/visual-browser.md#ссылки-на-открытые-документы).
  Режим list-items сохраняет границы видимых подписанных карточек, готовый
  текст и позицию в области прокрутки. Черновики и поля не входят в карточку.
  Подписанное копирование ссылки на комментарий принимает видимый
  `controlMatch` и возвращает `discussionId` из единственного параметра,
  заданного подписанным маршрутом, в ссылке на тот же открытый файл.
  Остальные параметры закрыты. Квитанция не выдаёт право на действие в ветке.
  [Контракт](docs/visual-browser.md#ссылки-на-открытые-документы).
  Подписанное чтение list-items проецирует нужные поля карточки. Заголовок
  ограничен видимым полем вне формы и фокуса. Значение строк определяет навык.
  `controlMatch.withinSelectedItem` связывает обычный клик с контролом внутри
  выбранной карточки. Хост повторно сверяет обе DOM-ссылки после наведения.
  Подписанная кнопка в прямом дочернем фрейме берёт origin, путь и метки
  из рецепта навыка. Родитель, дочерний документ и точка сверяются до нажатия.
  Смена центра при наведении допустима, если исходная точка остаётся в том
  же элементе и вложенном действии, в том же документе и iframe.
  Подписанное скачивание оставляет точный служебный GET из рецепта навыка
  в его дочернем кадре под обычной политикой и ждёт файл от того же клика.
  Подписанный клик по метке кнопки обновляет её позицию после паузы ввода
  в исходном браузерном документе. При потере однозначной цели ввод закрыт.
  Signed external-navigation opt-in дополнительно выдаёт только видимые anchor
  URL для общего browser handoff: SAME self-contained validator в reader/MCP,
  без field/draft/credential/callback values, сетевого разрешения ссылки или
  site-specific logic. Optional URLs сохраняют прежний legacy DTO; 2048 chars
  на адрес и 8192 JSON bytes суммарно, whole-target omission с явным
  linkTargetsLimited. Ссылка не передаёт session/credentials или mutation authority.
  Точный адрес документа при чтении подтверждает браузер до и после извлечения
  текста по [контракту](docs/visual-browser.md#ссылки-на-открытые-документы).
  Read-only recovery follows the real anchor at the observed point, including
  accessible embedded documents. Keep target URLs in the browser worker.
  A missing anchor, inaccessible frame, download or foreign destination
  returns its fixed reason without dispatching mouse input.
  Один completion-based pacing controller живёт в browser worker: те же 2–15с
  от готового результата, что в поисковых навыках, с зачётом размышлений.
  Учёт пяти вкладок включает blank/login popups, не сбрасывается tool calls
  или закрытием вкладки; tabs.onCreated закрывает overflow. Нельзя обещать
  предотвращение самого transient popup creation до browser event.
- Parallel skill workflows use the common execution-session API, never an
  account-global implicit live worker. Observed runtime identity partitions
  control/profile/cleanup; reusable auth stays account-scoped with ciphertext
  CAS and private conflict retention. Fresh launches read the account head.
  Persistent browser profiles share a 64 MiB limit on original auth files.
  Derive archive, store and startup preference bounds from that limit.
  Keep the same refusal across restore, manual/idle close and provider
  boundaries. Join the original save before reuse. A failed save never
  erases the prior login or authorizes a replay of a website action.
  See the [profile round-trip contract](docs/visual-browser.md#parallel-skill-sessions).
  Messenger profiles restore native session cookies after joined shutdown.
  Seed the startup preference in new profiles and repair stopped owned messenger
  profiles before launch. The first page still starts blank after provider guards.
  Indivisible SDK/device work uses the signed resource policy/common queue and
  logical leases, without replay or deadline renewal. On POSIX, join the
  cancelled foreground owner before releasing the resource. Test actual
  lock reacquisition after both cooperative and forced shutdown.
  See [parallel sessions](docs/visual-browser.md#parallel-skill-sessions).
  Fixture navigation traces retain only the last closed phase of the exact
  failed request, without changing native execution, deadlines or replay rules.
  Owned headed Windows Chromium disables native compositor occlusion and
  selects the pinned Playwright fresh-surface capture path per process.
  Headed Linux selects that SAME fresh-surface path after the real minimized
  X11 gate exposed a legacy capture stall. Native occlusion remains Windows-only;
  no window restore, capture/input retry, hidden-mode change or weaker gate.
  Owned work attachments also pin the renderer's capture/visibility handle
  through the SAME fixed focus-emulation method used by pinned Playwright.
  A successful screenshot has only a temporary capturer and does not prove the
  next wheel can receive its visual-state commit. Never focus/restore OS windows,
  toggle per input, replay a wheel or extend its clock. Manual startup omits
  emulation; native detach releases it, and activation refusal fences work.
  The headed native regression must retain one wheel, an actual scroll, stale
  frame refusal and an unchanged minimized own window on every supported OS.
  Keep selected-tab, credential, focus, sandbox, presentation and no-replay
  guards; the same three real native two-owner lifecycles gate this change.
  Protected-store init/DACL hardening shares that account transaction; Windows private-path validation is a write and must not race another owner's publication.
  First macOS Keychain access to another client's selected personal account
  awaits the same existing-key read in its original worker and lease.
  Status/wait retain the detached credential result. A readable pair rejected
  by the signed recipe keeps its authentication refusal on cold startup.
  Only a failed storage read carries the terminal storage diagnostic.
  A pending read tells the
  operator to answer the OS dialog if shown, without another login or relaxed
  Keychain permissions. [Contract](docs/visual-browser.md#защищённый-автоматический-вход).
- HTTP-ошибки browser document сохраняют только numeric status и approved
  origin через общий observer; transport failure не получает выдуманного кода.
  Provider interpretation и отсутствие credential reset/replay сохраняются по
  [контракту HTTP-диагностики](README.md#http-диагностика-браузера).
- Изменения системного открытия браузера проверяй по
  [контракту opener](docs/agent-workspace-runtime.md#системное-открытие-браузера):
  Windows handoff требует настоящего URI handler test; mock argv не подтверждает
  передачу полного OAuth URL, а успех helper не заменяет OAuth callback.
  Native OAuth fallback выдаёт временный start URL и expiresAt обычным tool
  result; агент показывает их человеку. Та же попытка живёт в runtime до
  callback, отмены/EOF или общего 10-минутного deadline, без продления на poll.
  Native OAuth timeout сохраняет этап. После callback сначала проверяй доступ,
  exchange не повторяй. Отсутствие подтверждения сообщает только срок callback.
  Verifier/code/tokens не выдавать; raw opener errors не логировать. Диагностика
  сохраняет этап и закрытые OS-коды, не угадывает sandbox по «Отказано в доступе».
- Persistent messenger adapter по умолчанию использует `startInBackground=true`: headed
  process запускается без startup window, provider guards ставятся до exact
  inactive CDP target, viewport не изменяет native window bounds. Host не
  активирует и не скрывает чужие приложения. Launch policy и target binding
  проверяются deterministic tests и synthetic macOS focus smoke.
  Последующие `context.newPage` также неактивны; `bringToFront` не меняет фокус.
  Windows-профиль настраивает сохранение сессии через штатный сервис Chromium
  в отдельном headless запуске. Короткий приватный путь профиля оставляет
  запас до Win32 MAX_PATH для вложенных файлов Chromium. Настроенный профиль
  сразу переходит к запуску навыка. [Контракт](docs/visual-browser.md).
  Явный `startInBackground=false` допустим только для согласованного ручного
  шага, когда пользователь попросил показать окно. Provider popup guards
  обязаны исключать самопроизвольное открытие foreground-окон.
- Playwright bootstrap допускает отдельную системную Node/npm-установку, даже
  когда host работает своим Node и очищает runtime PATH. Запускать можно только
  exact `npm-cli.js`, найденный в стандартном absolute layout либо через
  проверенную realpath-ссылку `~/.local/bin/npm`, текущим Node и с `shell:false`;
  `npm`, `npm.cmd` и другой shell-wrapper не исполняются.
  Windows дополнительно проверяет `nodejs` в absolute `ProgramW6432`,
  `ProgramFiles` и `ProgramFiles(x86)` без расширения PATH. Detached visual worker
  сохраняет эти OS locations и использует SAME `buildAgentSkillRuntimePath`,
  не второй урезанный PATH; ambient PATH/config/credentials не наследуются.
  Genuine missing npm получает closed `dependency_install/npm_unavailable`,
  без stderr/prose и разрешения на повтор. Native bootstrap
  проверяется Windows job по [контракту](docs/agent-workspace-runtime.md#browser-bootstrap).
  Ordinary and visual browser bootstrap run native `npm ci` from the directory
  holding the signed lock. A redundant absolute `--prefix` through a symlink
  breaks npm 11.19.1. Preserve original SRI and the fixed Trelio dependency
  mirror after an exact registry transport failure. The alternate download
  keeps the candidate fence, deadline, sanitized child environment and native
  read-back. The detached visual worker passes host proxy endpoints without
  credentials and the OS trust opt-in to public dependency installers only.
  It also keeps the host-selected `TRELIO_CACHE_HOME` for npm and Chromium
  downloads under the same private-directory checks.
  The native Windows and Electron npm fixtures verify the pinned package
  and SRI from the generated lock, using the same `npm ci` invocation.
- Python discovery учитывает стандартную per-user установку Windows без
  ambient PATH, сохраняя canonical-path проверки и isolated startup. Не требуй
  all-users reinstall из-за отсутствия PATH; missing prerequisite сохраняет
  `TRELIO_SKILL_PYTHON_REQUIRED` до provider launch. Контракт и Windows fixture –
  [README](README.md#поиск-python-для-agent-skills).
- Encrypted mirror – восстановимый кэш: текущий снимок, один ограниченный
  предыдущий и короткий compatibility grace. Startup cleanup охватывает старые
  schema roots без чтения content/keys; sync/read locks, current pointers и
  unsafe paths и смена lock до первого lstat защищены по [контракту](docs/agent-workspace-runtime.md#mirror-retention).
  Dead-writer regression diagnostics retain closed acquisition subphases and
  filesystem/native categories, never raw child output or paths.
  Schema 10 atomically publishes both reader and writer nonce directories.
  Recover only a verified dead PID or an empty atomic release directory, never
  an old heartbeat, live owner, malformed record or unknown identity. Sweeping
  uses the same writer lock. Earlier layouts keep their own protocols; a cold
  current sync may seed completed files from schema 9 or 8 under their own
  no-wait reader lock, with current scope/epoch, fresh ACL-filtered exact heads
  and final generation checks. See [mirror retention](docs/agent-workspace-runtime.md#mirror-retention).
- Для canonical task используй точное чтение, для квитанции — названия
  проектов, для типа поля — секцию custom_fields. Отказ ACL не открывает
  запасной путь через зеркало. Смешанный typed batch требует общего снимка.
- Полные снимки human MCP для чтения и подготовки записи открывай в отдельном
  PID. В основной процесс передавай только результат чтения или выбранные поля.
  Загружать ciphertext и отправлять изменение может только исходный обработчик.
- Сброс и замена RAM-копии зеркала отменяют её таймер без продления TTL.
  Проверяй число активных таймеров при серии изменений и поздний callback.
- Незавершённый encrypted mirror не публикуется. Resume-кэш файлов остаётся
  зашифрованным и привязанным к exact head; свежие manifest/ACL и bounded
  обработка read-conflicts всех этапов чтения обязательны по
  [runtime contract](docs/agent-workspace-runtime.md). Публикация не повторяется;
  HTTP 409 `LOCAL_CONTEXT_GENERATION_CHANGED` сохраняет code без backend payload/details.
  Human search delivery refreshes a rejected snapshot once under the same
  operation ID and deadline. Typed final manifest conflicts share this limit.
  Full human search negotiates a version-only fence under the same native ACL
  before mirror publication and result delivery. Legacy servers answer with the
  full manifest in that same GET. Follow the [search contract](docs/agent-workspace-runtime.md#подготовка-поиска-в-обычном-чате).
  Recipient/ACL refusals never restart the query. Managed validation reports
  the same optimistic conflict to its existing bounded refresh. One managed
  poll validates each completed worker result at a time; concurrent polls stay pending.
  Native detail/list/fetch и read-only подготовка строк реестра/typed task fields
  обновляют stale locator один раз под исходным deadline; fresh sync без readable
  fallback. Row/task CAS, payload uploads и mutation POST не входят в retry.
  [Encrypted task list](docs/agent-workspace-runtime.md#пагинация-зашифрованных-списков-задач)
  выбирает страницу из versioned inventory до exact detail reads и проверяет
  final generation, включая пустую страницу. [Domain inventories/exact reads](docs/agent-workspace-runtime.md#списки-и-точечные-чтения-структурированного-контекста)
  не открывают чужие домены/Workspace-файлы; legacy negotiation, scope ACL,
  bounded retry и native preview/matching сохраняются.
  Reviewed canonical actions (включая review задачи и создание/перенос контроля)
  и single/bundle proposal targets не требуют mirror;
  historical/nested aliases, domain evidence и unknown methods сохраняют discovery.
  При [замене зашифрованного черновика](docs/agent-workspace-runtime.md#encrypted-draft-replacement)
  сохраняй ключ операции и адрес полей на обоих шагах. Проверяй смену
  ревизии и отказ при подмене текста на том же адресе для обеих версий E2EE.
  Completed Workspace prefixes share that SAME encrypted scratchpad/quota and
  exact origin/company/scope/epoch/device/head binding. Persist only after every
  file reader settles; reuse only entries in a freshly ACL-filtered company
  manifest, with the ordinary final generation fence before publication.
  Cancellation never earns a complete pointer or a checkpoint for an unfinished
  Workspace. Test real HTTP + HPKE + reopened-cache resume across many Workspaces,
  including deletion, revocation, changed heads and final-manifest conflicts.
- Пакетное чтение больших task rules сохраняет immutable части/revision и
  legacy single-part формат. Бюджет полного MCP envelope генерируется из
  backend `shared/task-read-budget.ts`; его копию вручную не менять.
  Native/local bounds и continuation проверять
  по [контракту exact read](docs/agent-workspace-runtime.md).
  Split batches carry intact cores and exact prefix authority; Workspace file pages pin the accepted head.
- Exact task read сохраняет native `codexThreadTitleReminder` только после
  полной authority для одной задачи с человеческим названием; при пагинации –
  на последней реально включённой странице. Подсказка входит в envelope budget
  до выбора inline/batch и не запускает rename из runtime. Границы и роль модели –
  [контракт exact read](docs/agent-workspace-runtime.md#выбор-scope).
- Файловый поиск использует generated `trelio-workspace-text-chunks.mjs` из backend
  pure module.
  Reuse между heads требует современный native inventory текущей v2 projection,
  неизменный ciphertext digest и ту же scope/epoch/device. Чанки переходят
  в новую запись по свежему списку; private reuse key остаётся в зеркале.
  `search` и `search_agent_workspace_files` отклоняют четвёртую формулировку
  до подготовки зеркала по общей границе из generated context matching.
  В пределах поиска повторно используй скомпилированные формулировки для всех
  файлов. Совпадения и bounded нормализация принадлежат одному файлу.
  Оценка целого поля без разделителей использует готовый wordText.
  Быстрый класс букв и цифр допустим только для своего полного алфавита,
  остальные фрагменты проходят общее правило Unicode.
  В тесте отсутствующих слов учитывай выбор алфавита один раз на подготовленный
  фрагмент. Выражения границ слов без вхождения подстроки не запускаются.
  Сниппет файла строится только для проверки резерва категории или доставки
  результата, без повторного матчинга и без выхода deferred witnesses из поиска.
  Rank metrics вычисляются один раз, comparators не нормализуют prose. Shared
  ranking генерируется backend `build-context-search-ranking.mjs`; проверяй `--check`.
  Task list due-state parity uses the [same generated predicates](docs/agent-workspace-runtime.md)
  and the hydrated status flag for deadline tracking.
  Bounded human text uses the generated common Unicode policy; preserve UTF-16
  budgets and exact paging cursors. Test both emoji edges, lossless reconstruction
  and the fixed observer's self-contained script; see the runtime Unicode contract.
  Проверяй native/local parity, большие файлы, границы UTF-8/слов,
  crypto binding и очистку staging по [контракту](docs/agent-workspace-runtime.md).
  Company E2EE suite comes from the native runtime. Preserve v1 bytes and keep
  v2 ML-KEM/ML-DSA dependencies pinned and bundled into the signed host. The
  encryption suite is independent of the Workspace storage protocol version.
  Modern projection reads use at most four <=1-MiB files; large streams remain
  exclusive/serial, and all started workers settle before mirror lock release.
  Chunk/batch bounds не являются лимитом полного индексируемого текста.
  Отсутствующая обязательная browser projection допускает только проверенный
  encrypted accepted bundle с ephemeral private Git по тому же контракту;
  unknown/ACL/crypto/stale ошибки не разрешают fallback или пропуск Workspace.
- Сохраняй чужие изменения и отделяй scope текущей задачи.
- Recovery и parallel roots имеют собственные 3 дня retention; sibling Runs не продлевают срок.
  Lifecycle лишь запускает фоновый процесс. Он сохраняет курсор проверенных
  папок после порции и заново проверяет кандидатов под open-lock перед удалением.
  Для проверки совместимости передавай процессу автоочистки обе версии из
  заголовков родительского bridge. Не расширяй общее окружение навыков.
  Недавние корни и локаторы без checkout не требуют server status read.
  Тайм-аут порции не задерживает открытие, продление аренды или результат записи.
  Последовательный Run переиспользует checkout; prepared независимый Run получает
  отдельный materialized root без takeover; legacy container сохраняет migration guards.
  Stale publication сохраняет portable source и
  направляет в fresh Run + typed local merge; base остаётся immutable.
  Human open автоматически открывает exact LOCAL/DRAFT recovery sibling один раз;
  bounded evidence остаётся модели для сравнения и продолжения сохранения.
  Старый каталог не архивируется; вопрос человеку – только о содержательном конфликте.
  Проверенный recovery source остаётся в retention-only индексе, не в выборе writable root.
  Read-only managed context удаляется общим no-follow helper только после всех guards;
  permissions skipped roots, symlink targets и Git objects не меняются.
  Все native/Git/lock guards обязательны: [cleanup](docs/agent-workspace-runtime.md#restore-и-cleanup).
- Диагностика local MCP следует [контракту](README.md#статистика-ошибок-local-mcp):
  opt-in startup trace пишет только закрытые этапы и process clocks в stderr,
  не request content; запись initialize не доказывает получение клиентом.
  только закрытые технические dimensions, без input/message/paths и без
  auth recovery. Сбой сборщика не меняет ответ исходной операции.
  Negotiated detailEvidence v1 retains closed generation guards, argument
  container types/known keys and collector/journal phases under the SAME paired
  counters. Old servers strip details only; preserve UUIDs, bounds and retries.
  The canonical vocabulary is backend-owned; see the same diagnostics contract.
  Match skill refusals to exact adapter codes or validated portable diagnostics.
  Keep private provider codes local. Unknown business outcome can coexist
  with a verified cause. Unknown diagnostic stage or category cannot certify it.
  For signed Secret checkout, only the bridge may project a portable refusal.
  MCP checks its final frame and reserved invocation, never the Secret pipe.
  Negotiate the reason catalog and operations independently. Roll over paired
  counters together at the detail limit. [Contract](docs/agent-workspace-runtime.md#closed-runtime-diagnostic-details).
  Preserve account_selection only for the reserved pre-dispatch skill_run
  refusal. Keep the child count, omit account data and never replay a call.
  Other typed account failures require the negotiated bridge exit and final
  host frame. Negotiate both account vocabularies. Reporting never enables
  discovery, changes a binding or interprets a provider exit as a host refusal.
  Сохраняй раздельно отказ проверки хоста до запуска навыка, причину отмены
  активного MCP-вызова и ошибку соединения bridge. Подтверждай их в месте
  отказа и согласуй вид и словарь причин с сервером. Для Telegram и IMAP
  уточняй только проверенные пары полей адаптера. HTTP-статус визуального
  отказа передавай без адреса, текста страницы и данных CDP.
  Retain typed review, decision and delegation refusals through native MCP.
  Keep native tool names aligned with the backend catalogue.
  Preserve local search lifecycle codes without poll IDs or queries.
  At most one collector retry waits for a bounded 429 Retry-After per frozen
  batch, within the original retry count. Shutdown journals the known refusal.
  Native Codex tools/call records one settlement, including preparation/login;
  upgrade delegates own their observation. Negotiate additive tool/field labels
  before strict-server delivery. Standalone browser outcomes carry only the
  registered tool name, never the action, arguments or result content.
  Journal ENOENT races are not corruption;
  retain unread records on real I/O failures.
  Failed child допускает только closed failure category; classification не
  разрешает повтор mutation или передачу stdout/message в telemetry.
  Typed HTTP failure bridge передаётся отдельным final frame: только exact
  status и allowlisted backend code участвуют в той же проекции, что in-process.
  Runtime admission сохраняет закрытые reason/expiredCause через этот же frame;
  истёкший skill context ведёт к fresh exact skill read в том же чате, не к
  plugin toggle. Proof/session/bridge/grant/Run lease различаются; отказ никогда
  не повторяет provider action. См. тот же transport-контракт.
  Legacy prose не разбирается как HTTP; wrapper и правила повторов сохраняются.
  Сохраняй внутренний skill exit отдельно от CLI exit; Windows private worker
  различает startup/request/protocol/ACL/DPAPI.
  Для обычного exact Telegram read через signed skill допускается закрытый
  provider diagnostic из полной failed pipe, с повторной проверкой на MCP
  boundary; сырой вывод и автоматический повтор запрещены.
  Hook deny сохраняет закрытый failureCode/phase. Hooks имеют отдельную
  boundary и content-free user-temp очередь без private helper; legacy
  error-only данные не входят в v2 rates.
- In-process и child bridge сохраняют один закрытый transport error contract:
  [контракт](docs/agent-workspace-runtime.md#bridge-transport-diagnostics).
  Не раскрывай native cause/stack и не добавляй автоматический повтор исходного действия.
- Test subprocess fixtures изолируют HOME/USERPROFILE, config roots и origin:
  CODEX_HOME не отделяет hook journal. Проверяй настоящий writer в fixture-очереди
  с cleanup; stdio collector не должен читать рабочий журнал/credential.
  Native locked-Keychain and owner-company composition fixtures prepare the
  real helper in their isolated HOME and check an empty slot before timing
  lookup or private-session seed. Owner-company preflight gives the real
  compiler a separate test budget. Cold compilation remains covered by the
  migration/rebuild fixture; never relax production deadlines.
- `search` возвращает материалы по категориям, `guidance` для правил/процедур и отдельный `skills`; matching и
  projection генерируются из backend pure module через
  `scripts/build-agent-guidance-search.mjs --runtime-root <checkout>`.
  Учитывай для оценки слова из всех фраз. В выдаче ранжирования оставляй
  первые пять совпавших фраз по порядку публикации, в краткой выдаче — три.
  Проверяй `--check`, scope parity и раздельные limits. Legacy guidance tool
  сохраняется, а searched block не требует второго catalog call.
  Company skill awareness приходит с effective rules: без повторного inventory.
  Account hints читают только существующий каталог; saved ≠ authenticated, pinned authority неизменна.
  `routingSummary` обязателен для create/release, валидируется общей generated
  policy до encryption и защищается как `routing_summary`; keywords не меняются.
  Exact slug queries разрешаются после scope ACL общим matcher, original intent
  сохраняется. Контракт – [routing](docs/agent-workspace-runtime.md#skill-awareness).

- В интерфейсе и инструкциях различай аккаунт навыка и профиль браузера Fippo.
  Для личных аккаунтов, их миграции и гонок блокировок читай
  [общий контракт](docs/agent-workspace-runtime.md#личные-аккаунты-навыков);
  [выбор компаний](docs/agent-workspace-runtime.md#personal-account-scope)
  берёт владельца из допуска и применяет одну ревизию для формы и агента.
  Код авторизации провайдера остаётся вне host. `account remove` очищает стандартный
  protected browser в host по его account scope, без provider code. Reuse общего
  vault, lock и tombstone обязателен. Для собственных хранилищ действует прежний
  signed erasure marker и provider receipt. CAS и explicit all-companies общие.
  `--local-guest` требует signed visual opt-in, не читает личный каталог и
  сохраняет отдельный guest scope даже при привязанных аккаунтах.
  Private `monitor` capture использует тот же materialized executor: bounded
  pipes/deadline, EOF, без inherited chat, setup/grants или нового admission.
  Explicit private exit DTO не переносится в Error/log и не принимает partial pipes.
  В [подписках](docs/agent-workspace-runtime.md#communication-subscriptions) отделяй
  источник от доставки. Команды `watch` выполняет host. Только проверенные
  отказы адаптера могут добавить `sourceCode` в `watch list`. Проверяй
  `stop` → сбой → `resume` → пустую страницу с прежним курсором.
  Отдельно проверяй время попытки и последнего успеха. Только проверенные
  пакеты почты, Telegram и WhatsApp получают `monitor` и при фильтрации
  `read-reference`. Для WhatsApp используй связанный протокольный аккаунт
  и отдельный поток на JID. Пропускай недоступную версию только по точному
  доказательству удаления или изменения из этого же источника.
  События Fippo подключай через локальный `watch_task_events`. Привязывай
  каждый вызов к наблюдаемому чату конкретного клиента. Сверяй очередь
  в его родном адаптере, не выбирай последний чат и не создавай замену.
  Для Codex, Claude Code и DeepSeek Harness проверяй сессию. OpenCode Desktop,
  Мультитул и глобальная Antigravity App используют отдельные OAuth-привязки
  без подстановки runtimeSessionId. Не передавай пути и IPC-ключи серверу.
  Проверяй ожидания всех привязок даже во время длинного хода другого клиента.
  Общий протокол привязки и IPC держи в `trelio-runtime-chat-binding.mjs`.
  Для Мультитула проверяй автономную загрузку функции IPC из подписанного
  пакета. Не добавляй ей зависимости из внешней области видимости.
  Сервер подтверждает UUID задачи, проекта и права каждого чата. Не включай
  адрес проекта в идентичность потока. Храни адрес в квитанции для сверки.
  Отмену известного ID разрешай в той же привязке и чате по сохранённому
  адресу даже после удаления задачи. Чтение по-прежнему требует допуска.
  Объединяй совпадения каждой подписки до размера страницы, включая `once`.
  Новое уведомление напоминает проверить остальные ожидания. Не отменяй их
  автоматически. Сохраняй прежний текст при сверке старых квитанций.
  Агент выбирает `intervalMinutes` отдельно для подписки, по умолчанию 5.
  Сверяй срок по общей сетке минут до сетевого запроса. При пустом журнале
  снимай таймер. Держи одну позицию и один плановый `monitor` на поток
  внутри области доступа и привязки устройства. При вступлении дочитай
  предыдущие страницы до конца для прежних подписок. Новый чат подключай
  за этой границей. Не сравнивай непрозрачные курсоры и локальные часы.
  Атомарно сохраняй позицию с очередями проверенных ссылок без текста.
  Разделяй допуск, фильтры, квитанции и доставку. Точное чтение содержимого
  переиспользуй только в одном проходе для того же владельца, пакета и версии.
  Повторяй live admission перед чтением и восстановлением доставки. Совместимость
  новых пакетов подтверждай через `trelio-subscription.json` из проверенной
  платформенной подписи. Список SHA нужен только для выпусков до декларации.
  При смене релиза повтори точный `resolve-v2` один раз по `currentReleaseId`
  из ответа 409 `AGENT_SKILL_RELEASE_CHANGED` на фоновый запрос. Сохраняй
  прежнюю область доступа, привязку чата и запись доставки. Для start/resume
  проверяй живую сессию или соответствующую OAuth-привязку. Допуск подписки храни только в зашифрованном
  журнале. Каждый опрос проверяет его с действующим подключением и правами.
  Не продлевай сессию чата и не применяй этот допуск к обычным командам.
  Windows ищет хранилище DPAPI отдельно от временной привязки MCP. Курсор
  и событие сохраняй вместе. Сначала запиши попытку, затем один раз вызови
  enqueue. После потери ответа допустима только сверка. Codex возобновляет
  лишь полностью проверенную собственную очередь. Другой клиент подключай
  через отдельный адаптер с собственной проверкой привязки к чату.
  Справка и синтаксический отказ обрабатываются до account I/O/import;
  неизвестная операция не требует ревизии и не запускает provider.
  Обычный `skill_run` при host-отказе `ACCOUNT_SETUP_REQUIRED` возвращает
  точный `account list` в том же scope. Используй host `accountSelection`: подходящую
  сохранённую запись предложить привязать до fallback. Выбор пользователя и
  проверка входа отдельно от привязки. Вывод provider не может выдать продолжение.
  Ошибка importer сохраняет закрытую причину и numeric exit, без provider
  stdout/stderr или private paths; отказ не превращается в пустой импорт.
  Windows gate проверяет настоящий публичный Python provider как read-only input.
  Monitor fixtures создают собственную real Python installation в native fixed
  root на hosted Windows в обеих Node lanes через общий CI helper, а не зависят от toolcache/PATH; bounded cleanup retry
  применяется только к их disposable cwd после native abort, не к provider work.

  Handoff outcomes follow the exact native target scope, never the enclosing task pass: named Workspaces omit taskOutcome; task targets use no_status_change.
  Positive common LOCAL/DRAFT recovery may reopen its exact owned sibling once;
  retain original files and return reconciliation evidence in the same chat.
  SAME registry/metadata resolve later actions and heartbeat after restart;
  no model directory, blind retry, automatic transfer or material-outcome shortcut.
  Recovery uses a constant-length shared sibling locator and a verified same-Run registry handoff; source files remain intact, unrelated copies remain ambiguous.
  Resolve registered roots by the exact native Run in its own task namespace.
  If there is no current root, the deterministic base goes through the existing
  guarded opener. Historical sibling roots stay untouched. Duplicate exact Runs
  still refuse, including a duplicate in the deterministic base. Exercise the
  real encrypted open-to-finish chain with several old recovery roots.
  The stdio host owns one lazy finish/heartbeat coordinator across fresh native
  proxies; every poll reauthorises before registry access. EOF stops its timers,
  not a writer or private state. Exercise real serial MCP frames, not one proxy.
  An admitted own-Run open uses the same short-wait machinery with an
  independent, fixed local materialization clock. Fresh status admission
  locates the same child; no claim replay, longer HTTP deadline or second
  writer. An interrupted empty directory stays untouched. See
  Pinned parent/related context shares that SAME original open signal through
  encrypted-chain Git and checkout, on both new and reused roots. Ordinary
  context-sync keeps its normal transport budget. Late cancellation cannot
  publish a staged context; final native admission also follows reused-root
  context restoration. No additional deadline, request or claim retry.
  Context staging uses one short random child of that verified Run root, not
  another UUID appended to the related-context path. Preserve same-volume
  atomic rename and cleanup; Windows CreateProcess cwd is still MAX_PATH-bound
  independently of Git's long-file support. The compact 128-bit nonce also leaves
  room for native metadata probes. Composed native tests remain strict.
  Pre-metadata partial opens may select at most four deterministic same-Run
  siblings only with fresh native unsaved-Run evidence. Preserve all source
  roots; compare complete Git index/HEAD and actual bytes, including ignored
  work, against the freshly restored base before metadata publication. Refuse
  links, divergent/staged/local work or new server work; never adopt or repair
  old metadata. The SAME private admission, lock and deadline remain mandatory.
  Exact own-Run lifecycle reuses the human bridge private-session lifetime, not
  setup's 45s timer; caller/outer-hook cancellation and per-IPC/native lease checks remain.
  Native pre-handler 429/REQUEST_RATE_LIMITED has a closed distinct transport
  result; it never authorises request replay, pass release or auth replacement.
  Lost finish handles return only a fresh native-authorised read nextCall, never
  a finish retry, cached receipt, owner approval or implicit claim.
  Draft/blocker continuity has no task outcome; only handoff/finish supplies
  no_status_change to the SAME handoff validator. Test the real shared command boundary.
  Preserve validated encrypted inspection/lifecycle descriptors across the real
  isolated stdin boundary. Keep closed local recovery codes through MCP without
  copying raw exceptions or authorizing replay; parent validation is not delivery.
  Exercise facade -> coordinator -> real child and automatic heartbeat together;
  both parent boundaries reuse one closed plan projection.
  Native opaque echo equality uses existing canonical JSON, not object insertion
  order; include the active reconciliation receipt and calendar slot in the scope
  comparison. The encrypted payload retains its original device/Run tuple.
  Exact encrypted task reads reuse the SAME schema-v3/MVCC reader and hydrator,
  with native-selected ciphertext bundles only; no general payload resolver or
  human key fallback. Other encrypted adapters retain their independent gates.
  Accepted inspection reuses the SAME readonly Git/container cache with fresh
  native snapshot and final managed pass/envelope read-back; only exact pinned
  snapshot/bundle reads open. Child fixtures require an executed-flow sentinel,
  never inherited NODE_TEST_CONTEXT plus exit 0 as proof.
  Encrypted Run arguments are sealed before remote MCP with the SAME payload
  codecs and native writer validation; accepted material completion uses that
  SAME readonly inspector and observed signer. Never send/persist own WORK.md
  body/path/plaintext hash or treat a model witness as authority. Native
  acceptance/retraction/noChange/head/recipient guards remain independent.
  noChange supplies the current accepted head and omits acceptedRunId. Reject
  the incompatible fields locally before protected material reads or completion.
  Managed setup uses that SAME registration/read-back, OS store and local scope
  opening/TRELIOE1 self-test; key_verified grants no content execution. See
  catalogue and process engine. Only native read admission/profile changes;
  Stdio closes its 45s native admission before starting the validated signed
  task child once. Execution keeps a separate fixed 240s outer bound, the
  existing 180s provider limit, fresh child admission and all original HTTP,
  account and browser checks. No model timer, retained proof or automatic replay.
  Test the real stdio and child pipe across expiry of the admission clock.
  Signed v2 humanInputCommands reuse the SAME setup parser; existing-account
  auth requires independent owner/account admission and never ordinary task prefixes.
  Shared task admission still checks device, company, pass, release and bound
  account before execution. Protected account/setup and native source entry
  points are checked before account/bootstrap and again at execution. Honor
  existing signed release restrictions, including v2 exact/equals options.
  Missing policy yields unknown effects and cannot supply recovery receipts.

- Typed custom fields use native type/revision discovery and the SAME value protector; no model type hint or structural prose over HTTP.
  Local-first setup reserves inert available refs; only owner activation enters the SAME inbox. See scheduler.
  Fixed device discovery returns scoped desired refs only, never login/readiness
  evidence; failed/foreign/malformed inventories are not empty configurations.
  Source/task reads share the managed device namespace without human import or
  unbound labels. Separately admitted owner empty-create uses the SAME catalogue
  and atomic intent receipt; no provider login or readiness inference. Current
  signed worker discovery does not require a new stable plugin setup ABI.
  Stable encrypted owner source setup uses SAME exact config/recipient hydration and human-only form;
  Email incoming verification reuses one passive signed read and the same
  registration recheck as polling; it never commits its baseline/cursor or
  proves SMTP/background readiness. Source reasons remain closed/typed.
  Poll diagnostics use native per-source revision/CAS and shared account notices;
  reporting failure never replays work or changes committed inbox positions.
  Protected email setup needs a separate native owner opt-in; fixed browser-only
  capture reuses the same account/process engine and original human-input budget.
  It never accepts credentials/terminal args or upgrades passive reader limits.
  Telegram QR/2FA onboarding uses the SAME protected provider and catalogue;
  exact native `login` admission is separate from email configure/empty-create.
  Telegram receives only `login --qr`; the SAME catalogue selects its account
  through host metadata, never an invented provider `--account` argument.
  Failed setup projects only closed stderr categories or the original process
  exit through the SAME worker/facade; empty stdout never hides a failed child
  as malformed success. Raw provider text/fields stay private, with no retry.
  MAX reuses the same handoff path; only a fresh short native probe verifies
  its structural login, never owner identity/streams/processing readiness.
  Login never proves owner identity, enables intake/ACK or clears hook trust.
  MAX native sources require owner-selected numeric maxChatUrl and reviewed
  provider >=2.11.0. SAME journal/read observer/receipt/ACK engine; native IDs,
  complete unread time-range, one exact browser frame and verify-only unknown
  recovery, never names, a global receipt switch or numeric-ID range guesses.
  No local source/codec fixture proves a real MAX/Windows business E2E.
  Encrypted public source/task skill uses SAME managed keys/native builders and
  injected exact ciphertext hydration, not human payload resolve or a second
  company discovery metadata; the file executor remains own-Run-only and
  outside the company-read allowlist.
  Encrypted comment files reuse native-selected signed same-task accepted manifests and the SAME local human link composer before whole-body sealing; native atomic references/receipts remain authoritative, never server append to opaque JSON.
  Structural encrypted own-error retraction uses the SAME native authority; correct files through an ordinary encrypted Run and verify before correction attachment.
  Content-bearing calls also require the SAME fresh managed company-mode
  preflight before remote MCP; unsupported encrypted content refuses locally,
  never after exposing prose to HTTP. Native ACL/CAS and sealed adapters remain
  independent; failed/missing mode is not plain and no mode cache is authority.
  Supporting task creation uses the SAME proxy/native creator with independent
  project ACL and exact disclosure/absence decisions; no inherited pass/chat/route or sender proof.

- Expired task recovery may read one exact native context for intermediate
  draft and local anchor selection. This partial observation grants no replay
  or renewal. Final checkpoint settlement keeps its terminal-task selector.
- Terminal continuation: SAME pass/ledger, native trusted-hook preflight and
  indexed history. Every task continuation reserves its marker before
  preflight, renews only under the exclusive native writer and requires live
  authority before crossing the start fence. A lost renewal permits read-back
  of that receipt. Twenty attempts per actual hook/signed-worker fingerprint
  still bound generic completion repair. Native failed model-capacity turns
  use separate unlimited paced continuations (1/5/15/30 minutes), SAME
  chat/pass and schema19 episode clock; no quota/network/prose inference or
  uncertain-action replay. Empty READY retries keep their original
  provision/thread. Health v3 notifies after fifteen minutes and preserves
  Native browser attachment recovery stays in eligible task/owner handoffs only;
  Never turn a tab failure into new login, provider bypass or uncertain input replay.
  Unread owner questions use the SAME clock and original event/chat in schema21;
  exact native capacity plus absent body/task/send gates one durable cancel
  attempt before HTTP. Lost outcomes are GET-only; positive native cancellation
  precedes fresh admission. Preserve the existing twenty-owner-chain bound,
  original receipts/start bits and independent health/ACK. Test the real
  worker/factory/device-codec/SQLite-reopen path, not only injected coordinator methods.
  Done permits only its existing canonical Run settlement, never new work; original binding/source receipts remain exact.
  Taskless reply schema20: terminal exact native marker + expired intent + atomic absent-send fence only; original receipt settles as reply_abandoned, never delivery/ACK/health/replay. Attempted/unknown sends stay fenced; backend first.
  A dispatch-uncertain GUI turn may cross its FIRST reply spawn only on fresh
  unexpired native admission with no capacity/abandon/attempt/result fence.
  Share entry/final-SQL predicates; never reset dispatch state or replay resolve.
  Test production MCP -> signed source process -> reopened SQLite and late fences.
  Its fixed host-only device method must also cross the production runtime
  factory's fresh identity/private-context forwarding. Exercise that factory,
  real HTTP codec and SQLite restart together; direct coordinator injection
  alone cannot prove the background recovery path is connected.
- Dispatch uncertainty uses SAME independent device-health/owner notice latch; clear only after durable native/business completion + pass release + zero retained device uncertainty, never metadata/READY. Health protocol v2 preserves old closed readers.
  New leased task invocations sample their original native lease once (max 30m),
  including preflight, rather than the shorter 15m observer default. Renewals never
  reset that clock; old uncertainty and expired zero-start recovery stay unchanged.
  Idle maintenance shares the dispatch predicate for an unreleased delivery.
  Setup, status, supervisor recovery and servicing use the loaded standalone
  shell directly. The old plugin journal and disabled marketplace entry are
  irrelevant to its native registration. Desktop maintenance still applies.
  The standalone writer loads its two staged role documents directly. Only
  the legacy plugin writer reads and validates the Marketplace manifest.
  A committed writer release frees the device slot while the historical task
  and its external effects keep their original receipts. Active passes,
  unfinished native intakes and pending prepared replies still defer servicing.
  Optional plugin candidate failures use the existing automatic servicing health
  code, never a hard-minimum/manual-restart claim; failed-version and trust fences
  remain intact. Ordinary MCP success refreshes contact without closing a reported
  update incident. The maintenance health check reads both update journals before
  reporting recovery. See the same maintenance contract.
  A competing health check defers when the retained pass or its coordinator
  lease prevents a signed host-runtime update. Deferral changes neither the
  reported incident nor the owner notice.
  Windows closes the observed idle Desktop before native cache replacement
  when the pinned release keeps the installed hook companion. A confirmed
  Desktop upgrade admits one new install of an already rolled-back candidate
  under that ordering. A candidate with new hooks keeps its ordinary review.
  A terminal failed Desktop install permits ONE separately journaled idle
  registration-recovery restart after retained-signature and fresh readiness
  checks. It never repeats the MSIX Add-AppxPackage -Path, an uncertain original close or a
  lost activation; registration_failed exhausts that candidate's restart.
  A positively identified packaged sandbox service has ONE independent SCM
  recovery receipt in the SAME journal. Check for a fresh GUI generation
  before revalidating the retained MSIX and recheck that generation before
  recovery. A stopped or unchanged GUI leaves ordinary task polling available.
  A refused initial SCM read in a terminal journal also leaves polling
  available after rechecking live guards. Preserve the failure and admit
  neither service recovery nor a GUI-only restart from that observation.
  Before closing the GUI, verify actual SCM STOP and START access and repeat
  that read after artifact/readiness checks. Denied control keeps the terminal
  journal and ordinary polling. An exact FILE witness can identify the same
  SCM service despite RM's RmCritical label; keep its exact short name, PID and
  creation time. The label grants no Restart Manager or SCM control.
  Close a healthy new GUI generation,
  normally stop only the exact OS-package-bound service after all Codex clients
  are absent, register the retained signed candidate by its already-staged full
  name once, then restore that service/GUI and verify the actual version/probe.
  Service control identity joins fresh SCM configuration/PID with Restart
  Manager's exact-image FILE association, service short name and original
  creation time. Restoration has a separate read-only registered-running
  observation without a generation so WindowsApps access denial cannot block
  Desktop activation once SCM already reports the service running.
  The OS RM_UNIQUE_PROCESS generation is rechecked for admission/stop, never a
  bare PID or an opened LocalSystem process (including zero-access handles).
  Ordinary tasks never require process-query/SYNCHRONIZE rights. Stop completion
  joins fresh SCM,
  process-snapshot absence and an empty fresh exact-file observation under the
  original 30-second bound. RM never controls the service. Hosted acceptance
  uses a disposable LocalSystem service with independently granted SCM rights
  and denied process rights under a real standard account, not runner-admin.
  Fixture refusals retain only static stages/numeric results; independent owned
  fixture cleanup never hides the original failed acceptance assertion.
  The fixture matches the packaged service's ordinary SCM AU grant (0x201fd,
  including ENUMERATE_DEPENDENTS), while independently denying process rights.
  First ordinary generation must equal an administrator's query-only OS read.
  Retain the actual owned child handle through exit/pipe close; null exit is not
  success. Unknown/live children preserve their disposable fixture, never race
  cleanup or supply a completion sentinel. No fixture ACL is copied to production.
  Ordinary SCM ACLs only: no force, elevation, config/ACL changes or other users'
  process control. Lost stop/register/start results remain read-back-only;
  service_failed preserves the candidate latch and permits healthy old work.
  native App Server. Verify disabled execution features and the dedicated MCP
  in that process before a model turn. No GUI queue, alternate writer or config
  edits. Native resume must acquire the existing chat's writer even if the
  reader reports `notLoaded`. Retain both empty READY markers, the one-use start
  and read-back. Every owned process, including ordinary resumed tasks and
  restricted continuations, waits for its SAME pending MCP connection under
  the original clock. Cached descriptions never grant readiness; foreign,
  incomplete or failed inventories still refuse before renewal/model input.
  Role documents come from the exact running plugin. Opened
  Run UTF-8 files use the same native pass/recipient/lease and finish lock;
  scoped local edits use expected SHA-256. Signed guides return part zero by
  default and exact nextCall paging with the SAME account selector/parser.
  Pre-encryption and admitted execution share the same paging-to-CLI projection;
  keep guidePart in native signed bindings/echoes, never in provider argv.
  Compose protected nextCall paging with the real signed provider child in tests.
  A signed v3 task-command policy can classify reads for the same verified
  platform executor. Bind the witness to the exact release and complete
  projected output, separately from stdout. Unknown or legacy classifications
  grant no replay, external-effect resolution or business completion.
  Package-relative guide names use one producer/wire predicate: both
  instruction-guides/ and scripts/instruction-guides/ are valid build roots.
  Verify the complete manifest against signed bytes before any page. Test the
  real signed provider child and account-bound paging, not handwritten pages.
  New signed `trelio-instruction-guides.json` packages read Markdown from the
  verified in-memory package after admission and before account/provider I/O.
  handlers keep their normal account gate. The shared parser is generated by
  the product repository's `build-agent-skill-budget.mjs` script.
  Label both complete platform documents after the current execution adapter;
  disabled Code Mode is intentional, never a missing-environment diagnosis.
  Ordinary full-task continuation rechecks historical technical blockers through
  the current relevant read-only route; restricted recovery stays narrow.
  Semantic blocker assessment stays with the model, not a WORK.md prose parser.
  Test actual model input after a new owned process resumes stale history,
  preserving direct MCP, complete documents and no-replay/approval boundaries.
  The native isolation fixture retains every actual spawned child through its
  close event. Restart phases join those events before opening native history
  again, preserving the intentionally live competing writer and no RPC replay.
  Hosted Windows disposes its own short pinned CLI/fixture root
  only after the entire test process exits successfully, with the original
  bounded removal. Inspection clients receive EOF for native MCP cleanup.
  After positive process exit, fixture cleanup releases only its own pipe ends
  and still requires close. The carrier checks its own directory separately.
  Production termination remains unchanged. Unknown close or a failed hosted
  fixture preserves its root and first failure, with closed counts/codes.
  The same Windows Codex gate runs after its setup inputs and before slow
  Workspace groups, without an extra native invocation or reduced assertions.
  Verified package bytes and closed bounded pages only, never provider paths
  or provider-authored continuations. See scheduler native invocation.
  An owner-private tool-free handoff may earn ONE independent readiness verification
  in that SAME chat after complete, exact, sole PREPARE/READY history. Schema22
  preserves the original provision/start/event and adds a separate one-use marker.
  Fresh source/model/cwd/empty-queue and no-active-pass checks precede its CAS;
  only its exact tool-free GUI READY admits the original business intake. Missing,
  impure or running history refuses. Lost verification is read-back-only forever;
  no business/provider/old-queue replay, new chat, false health/ACK or manual state edit.
  An expired, never-attached third-party triage reservation is a distinct
  pre-business case. Require fresh backend negative-attachment evidence, both
  exact native not-loaded reads and the original coordinator lease. Schema29
  retains the old chat/start and one new technical READY marker. First attach
  is separately fenced before HTTP and reconciled by read-back only. The
  original frozen batch runs through normal source admission after READY.
  Scoped triage polls a complete correctly identified native catalogue while
  connection status is null, notStarted or starting, before any model input.
  Earlier staging formats get one separately recorded recovery only after all
  historical chats are unmaterialized and native attachment is still absent.
  Preserve all staging IDs and every corrected start/attachment fence.
  A recovered triage IGNORE explicitly rejected before resolve proof can get
  a separate receipt after ordinary expiry/cancellation. Schema30 preserves
  original history and one device attempt. Exact whole-terminal proof, batch
  and live backend receipt are required. No model/provider replay or new lease.
  Stored history may project an active GUI turn as interrupted; keep its reader
  until actual completion/failure or the original deadline. This snapshot never
  certifies cancellation, pass release, a new invocation or recovery authority.
  Independent READY read-back reuses the SAME production prompt generator,
  byte-for-byte including its final LF; no trim or handwritten prompt copy.
  Test the actual queue payload through native polling and final reconciliation,
  not only an independently constructed completed-history fixture.
- Codex discovery shares that original deadline. A fixed public mode of the SAME
  native binary selects the current-user Codex package; vendor four-file hashes
  select/verify its exact existing relocated copy, never cache scanning/newest.
  The optional official standalone current/bin layout needs complete companions.
  No Store execution, PATH/ACL edit or install; discovery proves no business result.
  SAME narrowed child environment preserves Windows ComSpec/PATHEXT with canonical
  case for native MCP CMD discovery; no broad env/shell/auth fallback. Native CI
  uses pinned public CLI + isolated synthetic MCP, never an account/model turn.
  All native Windows scenarios stage directories under the pinned CLI carrier
  for cleanup after Node exits. Keep the CMD fixture's space in its path.
- Maintainer QA launcher is source-tree-only: SAME verifier/factories, exact QA
  origin/configuration hash, isolated state; no model/env origin override or readiness mock.
- Explicit Windows autostart uses current paired identity/SID, least-privilege
  InteractiveToken and exact native Task Scheduler read-back. No saved password,
  autologon, force overwrite, active-pass termination or readiness inference.
  New tasks grant that principal control of its own registration; legacy ACLs
  are not silently rewritten or elevated during a maintenance retry.
  Explicit maintenance setup verifies native task write access and may resume
  only an untouched failed bootstrap; polling never resets candidate/trust latches.
  Constant public-metadata PowerShell is separate from native ACL/DPAPI.
  Owner rebind may inspect/hash and remove only the exact idle old registration;
  protected snapshot/identity fences never permit stop, force, path execution or session migration.
  It loads only the fixed OS utility manifest with process-local autoload off;
  slow module discovery never permits extra time or OS mutation replay.
  Idle MCP recovery of a previously started failed supervisor uses that SAME
  native task/idle lease and a durable pre-start CAS fence; unknown starts stay
  read-back-only. Never reinstall, retarget, replay work or override a user stop.
  The SAME registered parent retains its five-minute clock on closed transient
  startup identity/native-status READ failures, without an open MCP. Definitive
  refusal, code preservation and metadata writes never enter that retry loop.
- Windows console/taskbar branding uses the SAME signed native binary after
  only the direct parent's owned visible classic console may change. Ownership
  includes at most three contiguous same-user, exact-image Node ancestors
  (registered loader/entry/supervisor), pinned by live handles and creation times;
  every other occupant refuses. Recheck membership/lifetimes before mutation.
  Shell relaunch/name/icon properties precede its version-independent AppID;
  relaunch targets only the SAME registered task, never bare Node/plugin paths.
  Window HICONs and PE taskbar artwork derive from one reviewed PNG array.
  No hidden/shared/ConPTY host, foreground change, new window, registry/pin edit
  or Node.exe patch. Restore only own values at EOF/partial failure; private
  worker startup stays unchanged. Native fixtures independently read Shell
  properties/resources and EOF restoration, not only WM_GETICON receipts.


## Граница plugin/runtime

- [Контекст ИИ-клиентов](docs/agent-workspace-runtime.md#codex-context-discovery).
  В первых 247 символах основного MCP сохраняй личные и рабочие дела,
  поиск, сохранение, вход в полную инструкцию и предложение изменений задачи.
  Руководство и служебный AGENTS.md должны работать без файлов плагина.
  Проверяй выбор навыка до внешнего действия и чтение Fippo без каталога.
  Проверяй полное рассмотрение результата на старом и новом сервере.
  При замене шаблона проверь SHA-256 опубликованной версии и сохранность
  пользовательской правки при очистке. Проверяй split, unified
  и новое имя Fippo, восстановление после OAuth, точные правила и доступ.
  Проверяй поиск с обрезанным фрагментом. Агенту нужны полная запись
  и различие между ID результата поиска и параметрами `get_task`.
  Учитывай native deferLoading Harness и select_tools Kimi. Проверяй
  компактную выдачу, поиск, fippo_read, отзыв доступа и App.
  В примерах поиска и Run проверяй массив queries и единственный адрес папки.
  Проверяй повторный install, чужие настройки и обе регистрации App из истории.

В новых регистрациях проверяй имя Fippo и в каталоге, и в подсказках
восстановления. Сверяй с прежним профилем по [контракту MCP](docs/agent-workspace-runtime.md).
Не меняй ключи допуска, сохранённый маршрут, параметры и содержимое пользователя.

В сообщениях, формах, подсказках MCP и новых заголовках используй Fippo.
Старый префикс диагностики загрузчика остаётся частью протокола. Имена сервера,
namespace команд и URI карточек доступны старым клиентам под исходными именами.
Для нового профиля используй Fippo в каталоге, URI карточек, установке и
маркерах папки. Привязку, рабочий OAuth и существующие файлы не переименовывай.
Межрепозиторная проверка стартовых подсказок Codex сверяет все три текста
с публичным именем конкретного манифеста Fippo или Trelio. Порядок онбординга
и проверки безопасного подключения одинаковы для обеих версий плагина.

- [Сторонний stdio MCP](docs/agent-workspace-runtime.md#generic-stdio-mcp):
  один namespace для удалённой и локальной частей, обычная OAuth-регистрация
  и привязка устройства. Чужой профиль не даёт допуск этому маршруту.

Пользовательское название Workspace – «папка в Fippo». В локальных
подсказках, ошибках и журнале отличай её от рабочей папки на компьютере.
Сохраняй точные байты прежних шаблонов для миграции. При изменении текста
защищённого AGENTS.md сверь хеш последней опубликованной версии с тестом
очистки, включая отказ для пользовательской правки. [Контракт](docs/agent-workspace-runtime.md).

- Обычное интерактивное открытие plain Run оставляет внешние файлы основной
  папки указателями до `workspace_fetch`. Сохранение связывает унаследованные
  указатели с точным Run без скачивания. Только материализованные файлы
  получают `skip-worktree`; fetch-all сохраняет локальные замены и удаления.
  [Контракт](docs/agent-workspace-runtime.md#контекст-и-файлы).

- [Приватные задачи](docs/agent-workspace-runtime.md#приватные-задачи).
- Тайм-аут `request_user_approval` – 60 секунд от начала локального вызова.
  При тайм-ауте агент передаёт ту же вкладку пользователю без повтора запроса.
  [Контракт](docs/agent-workspace-runtime.md#call-time-budget).
- Тайм-аут чтения `list_agent_skills` и `get_agent_skill` описывает чтение
  в прямом MCP Codex и локальном action. Формулировка выбирается по exact методу
  при выдаче ответа, сохраняя исходный срок, диагностику и запрет автоповтора.

- Human Codex main и его immutable hook-компонент используют тот же verifier и
  retention по [контракту](docs/agent-workspace-runtime.md#human-codex-hook-component).
  После initialize включённый native human main сам доустанавливает отсутствующий
  exact компонент штатным менеджером из официального immutable source. Общие
  CLI discovery, verifier/retention и PID-lock сохраняются; protected intent до
  native add запрещает replay после unknown outcome или позднего uninstall.
  Disabled/changed/foreign компоненты не включаются и не перезаписываются;
  диагностика read-only, approval/trust остаётся у человека. Проверять реальный
  переход combined main без заранее установленного companion и все клиенты.
  Main-only update не меняет hook identity.

  dormant candidate snapshot. Never resurrect a failed newer cache entry during
  native rollback; see [preservation](docs/agent-workspace-runtime.md#codex-plugin-preservation).
  A live failed-version parent must first close its known GUI generation and
  hand off the SAME registered task to the exact retained previous receipt.
  Native downgrade waits for that parent; unknown close/handoff stays fenced,
  without pruning live code, resetting the failed candidate or replaying work.
  Keep native source pinned to the verified immutable version. Public bounded
  main discovery reuses the SAME source parser and both exact Git-ref proofs;
  source metadata is never edited by hand. Native bundled marketplace rows
  need only their common name/root shape; Git provenance belongs to the exact
  A positively absent marketplace parent keeps the SAME live preservation timer;
  never create that parent or turn access/integrity errors into prune evidence.
  Native return permits only the original caller's verified restoration. A
  rollback whose SAME previous caller was already pruned uses its exact protected
  full receipt before requiring that missing manifest; changed/partial trees,
  a missing newer caller, foreign cache roots and corrupt snapshots still refuse.
  A newer facade's ordinary idle health may preserve a positively pruned OLD
  bootstrap only under the SAME idle/setup lease, explicit update opt-in,
  original rollback/full-target receipts and fresh exact RUNNING native task
  definition. No GUI, Run(), retarget, latch/journal rewrite or business work;
  the original daemon alone resumes its next normal signed tick.

  Positive source gaps recover only
  through the protected intent, explicit enabled setting and original previous
  receipt. Native failed-version reselection preserves its latch and hook basis.

- Mention-derived comment-only access uses native `workMode:discussion`, the SAME
  permanent chat/proof/comment/outcome engine, no Workspace or periodic timer.
  Completion requires the exact native reply receipt; full task material and
  source ACK guards stay independent. See the scheduler discussion contract.

- Подписанный браузерный навык принимает текст через
  [browserText](docs/visual-browser.md#ввод-текста-в-подписанный-навык). Текст
  идёт по stdin в ту же допущенную сессию; агент не готовит временный файл.
  Команда остаётся привязанной к свежему кадру и существующему аккаунту.
  Для заявленных команд браузерных и API-навыков ввод передаётся через `parameters.skillInput`
  по тому же приватному каналу.
- [Прямой MCP Codex](docs/agent-workspace-runtime.md#codex-standalone-mcp)
  использует оригинальный signed loader и тот же профиль OAuth. Только
  `fippo-runtime` выдаёт модели инструкции и команды. В обновлённом профиле
  скрой `trelio-runtime` и `trelio-runtime-local` от direct, deferred и Code Mode.
  Сверяй App-only список и вызовы, адреса и разрешения обычных и зашифрованных
  карточек после перезапуска. Не переписывай историю.
  Сохраняй issuer и ресурс выданного разрешения. Любое новое согласие
  для встроенного MCP, включая расширение прав и продление пилотной
  выдачи, открывай на `https://fippo.to`. Инструкции выдаёт MCP.
  После initialize официального плагина с native MCP переноси активное подключение
  в фоне через тот же установщик. Сверяй профиль, загруженное дерево и включение
  в Codex. Исторический адрес зеркала нужен только для чтения старой настройки.
  При переходе бери загрузчик из подписанного пакета. Не запрашивай
  исходники на GitHub или в зеркале из работающего MCP.
  До установки сверь SHA-256 комплекта с закреплённым в рантайме.
  Проверяй параллельный запуск, отмену, смену конфигурации, отказ загрузки
  и сохранность старых карточек. Не меняй чужой config, hook trust и admission.
  При смене загрузчика проверь переустановку поверх предыдущей версии для Git
  с LF и CRLF. После initialize прежнего прямого подключения переводи в фоне
  только штатную пару из того же профиля. Сверяй загруженный комплект и
  config.toml перед заменой. Смена пути загрузчика допустима только при явном
  install. Сохраняй другие регистрации и отказ при конфликте настроек.
  При сбое старта используйте `diagnosticCommand` из установщика. Terminal doctor
  сверяет настройки того же профиля локально через signed loader. Проверяй
  имя ошибочной команды отдельно для чистого профиля и перехода с плагина. На Windows
  привязка загрузчика использует native realpath обеих сторон, включая junction.
  Проверки bundled инструкций покрывают прямую установку и прежний сценарий
  отдельно. Одинаковый MCP manifest не определяет, какой сценарий описан.
  Общие ошибки файлов загрузчика и рантайма сохраняют recovery ABI и описывают
  отказ для действующего подключения.
- Подписанный entry обслуживает MCP без ожидающего промежуточного процесса.
  В Windows, macOS и Linux подключения Codex одного профиля используют общий процесс.
  В Windows проверяй DACL записи и CurrentUser DPAPI через подписанный worker.
  В именованный канал передавай MCP только после взаимной аутентификации TLS.
  Проверяй реальное второе подключение под обычной учётной записью и на ARM64.
  Изменяемое состояние сессии создавай через connectionResource. При потере
  общего процесса сохрани stdio чата. Для новых запросов повтори проверку
  владельца и согласование MCP. Уже отправленные вызовы не повторяй,
  ответы на старые формы не переноси. При потере дочернего рантайма после
  обновления используй тот же проверенный загрузчик. Проверь разрыв до
  ответа, отмену во время подключения, повторный обрыв и штатный EOF.
  В Unix проверь закрытие сокета до освобождения PID. При отказе сокета
  та же попытка может заново выбрать владельца. Живой процесс сохраняет
  свою запись.
  Профиль хранилища выбирается до импорта bridge. [Контракт](docs/agent-workspace-runtime.md#shared-codex-runtime).
- OAuth Claude, Cursor и Antigravity использует закрытый signed launcher profile
  по [контракту](docs/agent-workspace-runtime.md#oauth-в-claude-cursor-и-antigravity).
  Claude Local подписывает exact remote tool внутри MCP. Legacy Claude сохраняет hook proof. Cursor и Antigravity
  сохраняют свои company policies. Form relay живёт только на исходном MCP
  tool stream и не принимает URL/credential elicitation. Для согласованной формы
  проверь оба срока ожидания, внешний вызов и HTTP. App и текст сохраняют обычный срок.
- [Claude Code через MCP](docs/agent-workspace-runtime.md#claude-standalone-mcp)
  использует два stdio-сервера в Desktop Local и CLI. Cowork и Code Cloud
  отклоняются. Модель и effort читаются из записи exact текущего tool use,
  без хуков. Миграция отключает только известный плагин по решению человека
  и удаляет только точные predecessor hook groups. OAuth, разрешения
  и допуск модели сохраняют свои проверки. [Облачный bridge Duet и Dot](docs/agent-workspace-runtime.md#cloud-bridge)
  работает на компьютере агента. Сохраняй origin и изоляцию по OAuth-подключению.
  Проверяй полный цикл в обычной компании и на обоих профилях шифрования.
  Для Dot проверяй новый HOME с тем же браузером. Только код своего текущего
  setup, без передачи личных ключей, автоподтверждения или замены при ошибке.
  Подпись и сверка записи папки используют один манифест с профилем компании.
- Диагностика Claude Code Local возвращает точную проверку статуса OAuth и
  штатный запуск браузера агентом при подтверждённом запросе на подключение.
  [Контракт](docs/agent-workspace-runtime.md#readiness-diagnostics).
  Для [привязки браузера Claude Desktop](docs/agent-workspace-runtime.md#claude-desktop-local-navigation)
  проверяй отказ до открытия браузера на текущем и прежнем ответах сервера.
  Защищённое чтение CLI само по себе не подтверждает Desktop.
  На Windows проверяй обычный Roaming, перенаправленный Roaming MSIX и
  индекс Claude-Data для того же пакета. К следующему пути переходи только
  при отсутствии файла. Сверяй оба формата пути в нативном компоненте.
  Файл принадлежит Claude. Читай его через подписанный worker без изменения
  владельца и DACL. Проверяй это в нативном тесте с правами только на чтение.
  Для `CodexSandboxUsers` допускай только унаследованные права в пределах
  ReadAndExecute по SID локальной группы. Проверяй точную группу и отказ
  при лишних правах под обычным пользователем Windows. Правила приватных
  файлов Fippo остаются отдельными.
- Сетевой отказ Codex tools/list сохраняет host-owned recovery и закрытый код
  причины. `trelio_retry_catalog` проверяет каталог без OAuth и replay действий.
  Фиксированные native connections Trelio запрашивают gzip для tools/list,
  wire/decoded size ограничены.
  Первый list имеет 25 с, обновление 45 с. Тайм-аут сохраняет закрытый этап.
  Единый standalone MCP автоматически повторяет только безопасные чтения
  при временном сетевом сбое – до трёх попыток в исходном бюджете. Переговоры HTTP/MCP на
  попытку ограничены 6 с и разделяются живыми читателями. Ошибка старой
  сессии не сбрасывает новую. Повтор точного чтения обновляет схему и
  one-use proof. Записи, OAuth code/token exchange и локальные продолжения
  не повторяются.
  Общий механизм безопасных сетевых повторов принадлежит бюджету вызова.
  Маршрут явно ограничивает его чтением либо точной идемпотентной квитанцией.
  Encrypted exact readers заново проверяют снимок и ACL. Remote MCP заново
  валидирует сеть и каталог, повторяя вызов только из опубликованного списка
  чтений. OAuth повторяет только metadata GET, browser fill – только DTO
  квитанции. Отмена и исходный deadline останавливают повторы.
  Тайм-аут подготовки Keychain в Codex сохраняет recovery tools и отдельный
  этап; тайм-аут запущенного helper остаётся на этапе credential_store.
  Холодная сборка Keychain helper начинается со штатной пары Apple CLT/SDK и
  делит свой предел в 90 с с ожиданием lock. Codex читает результат одной
  сборки из нескольких вызовов. Отмена запроса завершает его ожидание.
  Сборка не читает Keychain и не запускает OAuth после отмены запроса.
  Восстановление lock требует точной записи PID/nonce и ESRCH. Legacy lock
  без владельца остаётся в старом кеше. Остальные ошибки запуска Codex
  сохраняют закрытые stage/reason в JSON-RPC message для журнала клиента.
  Ни raw exception, ни вывод helper в startup error не передаются.
  Действующий OAuth grant Codex читается из его private cell по фиксированным
  issuer, client и resource до discovery. Запрос текущих scopes нужен только
  для нового согласия. Другие профили сохраняют привязку fingerprint.
  Все native-клиенты привязывают MCP-сессию к токену, с которым прошёл
  initialize. После замены токена соседним чатом заново согласуй сессию до
  отправки команды. Не повторяй исходную операцию из-за смены токена или 403.
  Блокировка согласия одна на профиль Fippo между процессами. После
  ожидания перечитай grant. Сначала ищи выдачу Fippo, затем исходную.
  До записи в хранилище проверь сессию нового токена и запрошенные
  дополнительные права через get_my_context. Незавершённый вход сохраняет
  рабочее подключение. Обычный 403 без insufficient_scope не требует входа.
  В Codex stdio запоминай запрос прав до формирования ответа. Для входа
  используй локальный инструмент профиля. Не передавай клиенту HTTP-команду
  или сигнал показа кнопки Reconnect. Проверяй оба формата отказа через
  [штатное подключение](docs/agent-workspace-runtime.md#codex-stdio-oauth).
  Receipt подтверждает только count, наличие фиксированных read tools и отправку
  list_changed. При сохранённом первом списке `trelio_read` читает, а
  `trelio_call_tool` выполняет разрешённую обычную native-команду в том же
  ходе. Для карточки он выдаёт маршрут без записи. В резервном списке Codex
  публикуй экраны без бизнес-схем и прав пользователя. Выбирай экран по
  текущему UI-ресурсу сервера. Сохраняй native admission, ACL, подтверждение
  и приватные действия App. Для нового экрана или действия обнови
  `trelio-codex-review.mjs` и тест сокращённого каталога. Проверяй в одном
  чате Codex с отключённым обновлением списка чтение задачи, одну запись,
  её read-back, получение HTML и ответ через App.
  Мастер подключения и одобрение устройства доступны с первого списка как
  отдельные native tools. Используй exact OAuth lookup и штатное одобрение
  клиента. Сбой транспорта не повторяет эти вызовы.
  [Контракт](docs/agent-workspace-runtime.md#codex-catalog-recovery).
- Secret-аккаунт подписанного навыка использует текущие поля exact карточки
  через выбранный data plane, без импорта в локальный каталог.
  [Контракт](docs/agent-workspace-runtime.md#secret-backed-skill-account).
- Plugin shell и host runtime имеют независимые release histories и versions.
  Изменение runtime само по себе не требует plugin release.
  Переход на standalone MCP принимает bundled main entry только из официального
  Git marketplace и сверяет уже установленный native профиль.
- Desktop bridge, диагностика запуска, каталог прав для первичного поиска
  подключения и ссылки Fippo используют `https://fippo.to`. Для сетевого
  адреса bridge применяй `fippoServiceOrigin`. Сохраняй идентификатор
  профиля для связки ключей, устройства и открытых папок. Не меняй адрес
  зашифрованного контура или отдельной установки и не повторяй запросы с
  токеном на резервном домене. Выданные OAuth сохраняют issuer и audience.
- Встроенный OAuth/MCP использует ответ системного DNS, включая VPN Fake IP,
  и проверяет TLS для исходного hostname.
  Remote MCP из декларации навыка сохраняет проверку публичных адресов.
- Local tools/list скрывает owner/admin-only private-skill management по свежему
  content-free backend каталогу; отдельный `companySkillAuthoring` открывает
  `use_private_agent_skill_drafts` участникам. Trial продолжает protected native
  `get_agent_skill`, без подмены observed tool/session и без admission cache.
  Без cache/pairing/Run. Диагностика остаётся доступна;
  проверка точного действия остаётся у backend. [Контракт](docs/agent-workspace-runtime.md#catalog-permissions).
- Публичный ABI между ними включает signed package format, три entrypoint mode
  `bridge|hook|mcp`, descriptor fields, `minimumPluginVersion`, environment
  variables, headers и typed upgrade errors.
- Открытый Codex MCP сохраняет точную loader-selected shell после записи initialize
  и восстанавливает только её проверенные bytes при внешней очистке cache.
  for its snapshot after exact OS registration, before starting workers; no
  human plugin store, version discovery, trust/config change or task replay.
  An in-place empty regular cache root uses only nonrecursive rmdir before
  verified publication; concurrent bytes/permission errors stay protected.
  Handoff validates the new loader; exact old journal paths are native CAS
  comparators only and need not survive cache pruning.
  A freshly verified/retained newer native main may supersede settled pending
  activation only at the official desired version, preserving the rollback
  basis and normal trust/GUI/MCP/parent gates; unknown install/dependency phases
  and the failed version never authorize adoption or another native add.
  receipt, detached commit/content and bounded Git reader; see preservation.
  Dedicated cache/native-manifest version is independent of the pinned common
  loader's TRELIO_PLUGIN_VERSION; exercise the actual differing versions.
  Native root .git index/reflog changes require all remaining bytes to match.
  Repacked pack/idx/rev additionally require the SAME isolated verified Git to
  decode ALL objects, independently check their Git IDs and compare SHA-256
  content, then fence both complete trees. Legacy config/hooks/refs remain byte-strict;
  retained schema-v1 copies keep their full historical digest. Never
  rewrite receipts, overwrite checkout metadata or relax changed-code/trust guards.
  Lifecycle работает и для signed runtime: независимый runtime не делает
  hook/skill paths независимыми от plugin cache. Нужен production MCP regression
  внешнего обновления, cleanup после EOF и сохранение trust; см.
  [контракт](docs/agent-workspace-runtime.md#codex-plugin-preservation).
- Production loader передаёт exact `TRELIO_PLUGIN_ROOT`,
  `TRELIO_PLUGIN_VERSION`, `TRELIO_HOST_RUNTIME_VERSION` и immutable runtime
  source directory. Runtime не предполагает совместное source tree.
- [Standalone browser MCP](docs/visual-browser.md#standalone-browser) reuses
  the visual engine with a native chat/connection owner and its own encrypted
  chat profile. Before a fresh unselected launch, the host returns available
  named profiles without starting Chromium. Reuse an active or saved chat
  session. An explicit `profileId: "chat"` selects the native owner's chat profile.
  Named profiles reuse the protected snapshot across chats on the same device
  and Trelio origin. Keep the current window bound to its native owner and
  pass the selected named profile on each call. Catalogue metadata stays local
  Choose `args.mode` at `create-profile` or chat launch (`navigate`/`setup`).
  Default to `normal` for new profiles and launches. Choose `protected` on
  request, for visual-only work or after site access trouble. Preserve legacy
  profiles, snapshots and active workers as protected. A normal profile can
  narrow access for one launch. Never switch a live worker or replay a write.
  Only normal standalone sessions can use `read-dom`. Keep the structural CSS
  subset, rendered nodes, frame checks and field exclusions. No DOM reader in
  protected sessions, manual sign-in or signed skills. Test both modes, legacy
  restoration, credential redaction and fallback with the same account.
  Ordinary work starts headless. After owner confirmation, `ready` resumes
  the same visible HTTPS document under the work guards. Verify sign-in with
  a fresh observation. Save the stopped profile on close. Test a blocked form,
  a racing navigation and a tab-only export in both modes.
  Keep downloads and uploads discoverable in the standalone tool description
  independently of a skill's command list. Check the dropdown index and label
  guidance in the navigation reply. File downloads consume one fresh coordinate
  frame and reuse the private receipt, without accepting a URL, destination
  path or inline CSV. Test ordinary catalogue/call dispatch, cross-owner
  isolation, named profile selection/reuse, real manual handoff, restored
  access and original file bytes. Test `upload-files` through a visible chooser
  after a named profile is restored headless. Both chat and named profiles reuse
  private staging of originals and the native chooser on the main or direct
  same-origin frame. Signed embedded pickers retain their route policy.
  Standalone `read-text` uses the rendered controls and issues the same frame
  tokens as a screenshot. It includes native dropdown labels and indices.
  `select-option` changes the observed `<select>` through that same document
  and frame, emits input/change once, and returns a fresh text observation.
  Verify the native Chromium selection through a separate synthetic form save.
  Keep public browser arguments, operation discovery and error guidance in
  the [same command table](docs/visual-browser.md#standalone-argument-recovery).
  Test every operation through MCP. Only a local validation refusal proves
  that no command reached the browser. Never reflect caller data in a hint.
  Other navigation and input still return images by default.
  A visible password/OTP field, empty or filled, permits redacted same-document
  reading. Return that text instead of pixels and keep the original page open.
  Partial reads alone never authorize input or native dialogs from the
  protected document. [Contract](docs/visual-browser.md#standalone-browser).
  The shared worker paces agent navigation, link follow, clicks and Enter with
  one monotonic 2–15s interval across its tabs. Native file-action clicks share
  that interval. Explicit `submit` retains its existing result-review contract.
  Wait before validating input for dispatch and keep read, scroll, typing,
  native dialog answers and manual work immediate. Test mixed input paths.
  Ordinary file and audio downloads use the existing private receipt; explicit
  opaque attachments preserve bytes without adding a file-only origin.
  No skill selection or business Run for this tool.
  Keep the public-page fallback in local MCP initialize instructions and
  verify its delivery in unified Codex within the existing context budget.
- Caller browser continuation stays lazy inside `trelio-browser-session.mjs`;
  preserve the v1 envelope's 100-record ceiling and verify the actual packaged
  loader chain, not only source imports.
- `host-runtime/scripts/report-context-budget.mjs` – maintainer-only report и не
  входит в package. Измеряй прямой MCP без чтения старого каталога.
- Исходные args, checkpoint binding и search selection исполняются по
  [контракту](docs/agent-workspace-runtime.md#исходные-аргументы-local-continuation).
  Проверяй код отказа и в JSON-RPC, и в диагностике. Сохраняй границу
  доверия между типизированным локальным отказом и чужим полем `code`.
  Native hook/worker fixtures сохраняют production budget и требуют closed refusal плюс positive recovery без MCP dispatch.
- Все non-UI local-company continuations используют один model-visible
  `continue_trelio_local_action` envelope (`route` + exact native
  `parameters.arguments`). Новый native MCP-метод добавляется в backend
  capability matrix и runtime dispatcher без изменения plugin shell. Отдельный
  `render_trelio_local_proposal` сохраняется только из-за MCP App metadata, а
  typed `continue_trelio_workspace_action` – как bridge ABI. Старые отдельные
  local aliases и прямой pre-envelope ABI не публикуются в MCP catalog.
- Описание Workspace action ограничивает handoff поля операциями
  checkpoint/pause/finish. Для open и status сохраняй exact action.arguments
  и проверяй опубликованный tools/list вместе с dispatcher.
  [Подписи в каталоге](docs/agent-workspace-runtime.md#catalog-permissions).
  `browserText` остаётся строкой в общем каталоге. Неинтерактивный MCP
  завершает stdin дочернего процесса и при отсутствии данных.
- Standalone encrypted rules read через `context/native_read` использует native
  settings handler и верхний hook proof, сохраняя history/editing и native
  envelope. Этот exact переход не допускает context mutations или guessed
  operation; [контракт](docs/agent-workspace-runtime.md#выбор-scope).
- Resolve Workspace catalog URLs before project fallback and match the provider company.
  Encrypted exact Workspace UUID reads use only their scoped MVCC/authority
  snapshot and final live ACL/revision fence after pinned files, never a company
  mirror or stale fallback; see [contract](docs/agent-workspace-runtime.md#поиск-и-отдельный-файл).
- Имена полей action и native preparation tools не становятся executable
  aliases. Unsupported operation возвращает безопасный recovery к exact
  `action.arguments` до registry/process access; произвольный вход не отражается.
  Подсказки добавляются только ошибкам, а обычный context budget не увеличивается.
- Проверяй переход со старых установок на локальной fixture
  `tests/test-layout.mjs`, включая Windows ARM64. Подписанный установщик
  сверяй с реальным `mcp/scripts/` и собственным отпечатком.
- Search discovery и ordinary list/refinement имеют разные корпуса. Matching,
  list predicates и ranking генерируются из backend; parity проверяется реальным
  local provider, включая raw-leaf score, child locator, archives и pagination.
  Контракт – [поиск](docs/agent-workspace-runtime.md#поиск-и-отдельный-файл).
- Production runtime source меняется только вместе с targeted tests и актуальным
  контрактом. Generated package вручную не редактируется и не коммитится.
- Размер изменённого корневого контекста проверяется для exact candidate до
  encrypted publication: [совместимость и повтор finish](docs/agent-workspace-runtime.md#workspace-context-size).
- Optional proposal `preparationRef` подставляет только structural CAS fields:
  [контракт](docs/agent-workspace-runtime.md#подстановка-служебных-полей-предложений).
  pr2/tr2 отправляют только выбранные ID/код статуса. Stale относится к карточке;
  legacy refs сохраняют ABI. Без auto-refresh либо replay записи.
- Сохранённый start и итоговые task proposals собирает общий generated assembler по
  [контракту completion](docs/agent-workspace-runtime.md#машинная-подготовка-итоговых-task-proposals).
  Решения остаются локально; stale/использованный план не повторять автоматически.
- Локальное открытие proposal-файлов, signed evidence, E2EE и fallback –
  [контракт](docs/agent-workspace-runtime.md#локальное-открытие-proposal-файлов-в-codex).
  Registry lookup не обрезает positional prefix и проверяет поздние duplicate
  Run; лимит файлов считает successful snapshots, не missing candidates.
  Исходные abort/deadline, ACL/digest и private-cache quotas сохраняются.
  Сверяй имя, размер и SHA-256 до выделения новой копии. При заполнении кэша
  временный просмотр разрешён после live App-only проверки выбранного вложения.
  Для встроенного просмотра возвращай проверенные байты только через App-only
  metadata. Не перечитывай временный путь после освобождения блокировки.
- Default selection context/worklog вложений, прямой пользовательский exception
  и E2EE local selection – [контракт proposals](docs/agent-workspace-runtime.md).
  Pure policy генерируется из backend, вручную не дублируется.
- Local proposal render и App-only refresh передают только review state, без
  authoring history; полный Codex event envelope проверяется вместе с hidden
  metadata и text delivery. Headless authoring read сохраняет evidence/CAS:
  [контракт](docs/agent-workspace-runtime.md#local-proposal-app-payload).
  Local encrypted comment publication reads the exact approved draft before
  upload. It derives structural member IDs from the same encrypted document
  and leaves native ACL, notifications and original idempotency to the backend.
- Metadata create/release: [единый draft и source reader](docs/agent-workspace-runtime.md#private-skill-metadata).
  До шифрования нового пакета и инструкций применяй общий generated validator
  диагностики. Не запускай загруженный код и не меняй чтение прежних версий.
- Основная инструкция новой публикации ограничена 16 КиБ UTF-8 до encryption.
  Полный `get_agent_skill` после hydration/projection и final text delivery
  ограничен 40 000 байтами. Text adapters используют
  [общий контракт доставки](docs/agent-workspace-runtime.md#бюджет-инструкций-agent-skill).
  Shared guard генерируется из backend, а не поддерживается копией.
- Личный слой навыка в model projection сохраняется отдельно от signed base;
  lazy/reuse semantics проверяются в `tests/trelio-mcp-results.test.mjs`.
- Exact task instruction paging binds host receipts to both the catalog revision
  and the ordered task locators. A second task with identical rules cannot
  replace the first manifest or its frozen reuse set.
- Additive diagnostic kinds are negotiated independently from detailEvidenceVersion;
  preserve frozen UUID/counters and never derive retry authority from evidence.
  Separate the final bridge process frame with LF. Attribute only reviewed
  skill codes from complete refusals. Keep missing causes explicit and
  native action errors distinct from opaque provider refusals.
  Keep nativeTools aligned with the backend. Record only the operation name
  for file purges, excluding file paths, revision hashes and attachment IDs.
  Mark standalone browser input
  errors only at the local guard before dispatch, never from worker text.
  Codex wizard capability diagnostics come from its typed local guard.
  Native MCP counts successful local continuations as ROUTED and reads the
  closed diagnostic marker from authenticated text-only backend refusals.
  Keep the backend SQL admission code in the signed diagnostic vocabulary.
  See [closed diagnostics](docs/agent-workspace-runtime.md#closed-runtime-diagnostic-details).

- [Signed skill resolve](docs/agent-workspace-runtime.md#signed-skill-resolution)
  combines admission and release resolution using the existing compatibility
  handshake. A rejected combined request never switches to the legacy route.
  [Native Codex continuations](docs/agent-workspace-runtime.md#native-codex-bridge-session)
  share the registering Windows bridge for the current chat and session.

Public search uses the [signed browser recovery contract](docs/visual-browser.md#выбор-представления-и-восстановление-ui).
Return control in the same tab only for the exact query after the work guards
are restored. Report CAPTCHA from fresh visible evidence, never from HTTP or
manual state alone. Preserve the protected sign-in flow and request pacing.
For a failed signed public-search GET, preserve the native document cause in
status and the next submission refusal. Only the common `resume-browser`
operation on the original session can spend the one recovery. The worker
owns the URL and tab. A fresh exact observation still needs acknowledgement.
Never put provider command names, arguments, selectors or success semantics
in generic runtime code, MCP schemas or guidance. Those belong to the signed
skill or its validated declaration under the visual browser contract.
Общее правило попыток после одобрения CAPTCHA приходит в инструкциях локального
и desktop MCP. Проверяй его доставку для обычного браузера и всех навыков по
[контракту](docs/visual-browser.md#standalone-browser).

Native Chromium fixtures use bounded filesystem retries when removing their
own stopped temporary profiles, because Windows can release file handles
after the browser closes. Keep browser operations and assertions single-run.

## Git workflow

- Канонический checkout регистрируется через `npm run git:configure-main` и
  остаётся clean на `main`.
- Перед правкой выполни `git fetch --prune origin`, `git status -sb` и
  `git rev-list --left-right --count HEAD...@{upstream}`.
- Работай в отдельном worktree/ветке `codex/*`, созданном через
  `npm run git:new-worktree -- codex/<task-slug>`. Успешная команда также
  устанавливает и проверяет exact devDependencies; после bootstrap-ошибки
  продолжай в сохранённом worktree через напечатанный `worktree:bootstrap`, не
  создавая вторую ветку. `--skip-bootstrap` допустим только без локальных
  отчётов, сборок и тестов.
- Если planner блокирует задачу из-за чистых, уже влитых worktree из
  штатного списка cleanup, сразу заверши их через `git:finish-worktree` и
  повтори исходную команду. Отдельное подтверждение для этой уборки не нужно.
  Worktree с локальными изменениями или невлитой работой сохраняй.
- Завершённая правка получает commit на русском, затем `npm run git:integrate`.
  Общая очередь linked worktree удерживает место до fresh fetch/rebase, локальных
  проверок diff и guarded main push/read-back. Runtime release принимает
  уже влитый SHA, резервирует версию и фиксирует hosted run. Пока CI идёт,
  обычные вливания продолжаются. Не менять HEAD или files ожидающей/работающей
  ветки. Canonical pre-push проверяет live owner, exact SHA и scope ref:
  release-ticket разрешает только свой tag.
  Waiter ticket/process observation shares the same short mutex as predecessor removal; dead/unknown owners still refuse. A disappeared/replaced mutex is freshly reacquired after owner exit; unchanged dead claims are never stolen.
  The bounded unpublished-owner allowance belongs to the SAME directory's ownerless observation, never the preceding live-owner wait; unchanged empty claims still refuse without removal.
  Shell transport retries only natural live-FIFO mutex acquisition under one fixed bound; never delete an unchanged dead/foreign claim, borrow authority or replay a push.
  Правила версии, восстановления и общего maintainer dependency –
  [контракт координации](docs/git-coordination.md).
  GitHub jobs читаются страницами по 25. При HTTP 502 повторяй с того же
  непрочитанного места страницами по пять и при необходимости по одному.
  Для каждого имени берётся последняя
  попытка в том же run и SHA. Успех сохраняется при выборочном повторе
  с тем же планом и неизменными входными артефактами.
  Временная занятость CI и TCP dial timeout точного GitHub GET до HTTP-ответа
  сохраняют тикет в исходном бюджете. После прерывания продолжай тот же hosted
  run. Допустимые наблюдения описаны в контракте координации.
  `git fetch` и точный `git ls-remote` повторяются при временном транспортном
  сбое в том же тикете по контракту чтения origin.
  Повтор `push` требует read-back текущих remote refs.
  В Codex обычная задача: `npm run git:integrate -- --finish-worktree`.
  В macOS Codex launcher до worker сохраняет сопровождение исходного чата через
  общий maintainer LaunchAgent. После durable admission и chatFollowUp укажи
  тикет и заверши ход; terminal result автоматически поступит в native-очередь.
  При обновлении дождись выгрузки своего LaunchAgent до повторной регистрации.
  Сначала доставляй новые результаты. Сбой запуска App Server до записи
  оставляет событие на следующий проход. Не повторяй thread/queue/add.
  Служба возобновляет чат через thread/resume, только если в очереди
  остались одни подтверждённые уведомления. Не перехватывай активный чат.
  При неопределённом результате записи допустима только сверка очереди и истории.
  Callback требует точного status/remote read-back и отдельного --ack получения;
  он не даёт нового push/release authority. Один чат может сопровождать несколько
  clone/ticket: записи и one-use send fences независимы. Не создавай model heartbeat.
  Shared status reader закреплён вне source; stale canonical dependencies не
  определяют его protocol. Product queue сохраняет собственный exact reader.
  Без native Codex context автоматического возврата нет; результат читают при
  следующем обращении. Worker проверяет/вливает ветку и убирает чистый worktree.
  При полном релизе жди один exact ticket
  через `--wait` без промежуточных отчётов о CI. Продолжай выпуск только из
  исходного запуска. Повтор с теми же tag/source SHA может присоединиться к
  ожидающему тикету. `releaseRole=observer` и exit 3 дают результат интеграции
  без повторной публикации.
  Если GitHub не выделил машину, применяй [частичный локальный прогон](docs/git-coordination.md#runner-capacity).
  Для релизного `Runtime tests (macos-15-intel)` нужна физическая Intel-машина
  с macOS 15 и Node 22.23.2. Адаптер скачивает и проверяет Windows worker
  именно от выбранной сборки этого запуска. Подмена кэшем и Rosetta исключены.
  Оба теста реального рабочего стола macOS остаются на GitHub. Не запускай
  их на рабочем столе владельца для замены недоступного раннера.
  Пройденные задания не повторяй. Состав профиля сохраняется: unknown/shared/native/crypto/hook/transport/
  CI требуют полной матрицы Windows, ARM64, macOS и browser jobs при релизе.
  Windows ARM64 ставит exact корневые зависимости перед тестами общего runtime.
  При обычном вливании их проверяет локальный план. [Контракт CI](docs/runtime-ci.md).
- После read-back очередь удаляет свою опубликованную origin-ветку по SHA.
  Pending cleanup повторяется через `git:integrate -- --retry-cleanup <ticket>`.
  При ручном запуске или `localCleanupState=pending` заверши worktree штатным
  `git:finish-worktree` из canonical checkout.
  Git paths и complete-read guards – [контракт](docs/agent-workspace-runtime.md#git-output).
- Выбор рабочей папки – [контракт](docs/agent-workspace-runtime.md#выбор-локальной-папки).
  Считать физические каталоги, а не варианты написания пути в реестре.
  Действия с `runIdentity` требуют exact Run checkout, переиспользование — только при open.
  При вложенных копиях явно выбранный корень того же Run важнее содержащего
  каталога. Продолжение `finish` сохраняет выбранный корень.
  Только подтверждённый terminal legacy Run без всего `workspace/` может
  уступить существующей привязанной копии. Обычные проверки local Git и native
  Run идут до claim; старые каталоги не удаляются.
- Для явно порученного runtime release сначала влей исходники через
  `npm run git:integrate -- --wait`. Из чистого worktree этого SHA продолжи
  `npm run git:integrate -- --wait --tag vX.Y.Z`. Тег фиксирует проверенный
  hosted run. Рост main допускается, пока он содержит этот SHA.
  Низкоуровневый `git:push-main` остаётся транспортом вливания.

## Проверки

- Обычный локальный gate выбирает прямые suites и ближайшие проверяемые
  consumer boundaries по обоим exact Git snapshots: [контракт](docs/runtime-ci.md).
  Signed-chain заранее подготавливает проверенный hosted Windows worker по
  исходнику и build script. После rebase обновляй только неизменённый worker
  с receipt этого worktree. The compiled package-service fixture and its
  PowerShell carrier both select the native private suite in the local plan.
  Hosted execution under the disposable Windows account stays mandatory.
  Общий Git cache не заменяет обязательную сборку релиза.
  Не заменяй реальные imports/fixtures совпадением префикса имени. Computed/native
  inputs требуют явного owner; неизвестный executable/fixture блокирует план
  до targeted coverage, без автоматического full или нерелевантного smoke.
  Maintainer Markdown проверяет полный Git diff без запуска runtime.
  Полный набор из `.github/workflows/runtime-tests.yml` выполняет release.
  Tag проверяет план, SHA, последние обязательные jobs и артефакты их производителей.
  Windows ARM visual core, extension, session and focus run as separate
  mandatory hosted jobs. The native focus fixture owns its runner desktop.
  Keep all four results in the exact release plan and retain per-job reruns.
  in both profiles. Both consume the same verified worker artifact.
  The planner owns the host and visual matrices and their required job names.
  The macOS owner-company suite and the macOS/Windows x64 extension suites
  have separate required jobs. Each still uses the original native boundary.
  Native visual fixtures: confirm child exit or removal of the exact worker
  claim before bounded cleanup of the owned test tree. Persistent failures
  fail the fixture.
  The terminal legacy locator fixture joins its own maintenance child before
  removing its temporary home. Verify real detached maintenance separately.
  The native text fixture budgets the maximum dispatch pauses in its fixed
  lease and closes both local HTTP listeners even after a failed assertion.
  A local fixture that starts system Chrome directly closes its own browser
  with DevTools `Browser.close` and waits for exit before deleting its temporary
  profile. On macOS Chrome starts its code-sign clone cleanup during normal exit.
  Use a forced stop only after a bounded graceful shutdown fails.
  Short-wait Workspace open fixtures observe terminal state through the
  original operation handle. Every poll keeps fresh native admission.
- The Linux native browser gate normalizes official main/Azure/EC2 mirrorlist
  URLs to Ubuntu's primary HTTPS archive or the probed Linux Kernel Archives
  mirror for the same suite. Desktop and Chromium installs have separate
  bounds. Keep signed APT refresh and the full native fixture lane.
- Перед локальным gate `npm run check:dependencies` должен подтвердить exact
  root dependency tree. Отдельные npm-пакеты связывай с их suites в
  `lockedTestPackages`. Local gate ставит каждый выбранный пакет из lock
  candidate один раз до первого теста. Общий npm cache допустим,
  `node_modules` разных worktree не объединяются. [Контракт](docs/runtime-ci.md).
- Package builder проверяй двумя сборками одной версии и byte comparison.
  The local gate exercises the actual signed hook chain on each addition or
  removal in the builder's shared source layout. Keep behavior tests independent.
  Allow 1,000 staged runtime files, including the offline codec and native
  assets. Keep at most 100 signed v1 records for installed loaders and skills.
  Import internal modules normally. Register a new file in `physicalModules`
  only when it needs its own stable path, e.g. a separate process or an
  installed bootstrap. Keep generated function sources and direct entry
  paths executable. Test the real signed upgrade, interruption, shared state
  and 1,000/1,001 boundary in `tests/trelio-hook-signed-chain.test.mjs`.
  Isolated subprocess fixtures use the same bundled company codec as the
  signed package. Developer npm dependencies stay in the checkout.
  The signed hook fixture pairs its synthetic runtime session with the device
  token in the same temporary profile and at the same origin. Leave the loopback
  server limited to package requests so the test exercises cached proof delivery.
  The same suite launches the installed Claude Local stdio command with hooks
  disabled, checks hosted-mode refusals, and verifies current-call proof in
  the signed package with an independent paired Claude session fixture.
- Search pacing parity executes the actual provider controllers from one immutable public revision; all CI lanes pin that same source, and controller names follow its declared API. Never skip parity or copy snippets after provider drift.
- Для CI и интеграции используй загрузчик проверяемого SHA.
  [Контракт](docs/runtime-ci.md#ordinary-integration-inputs).

- Windows retention claim: bounded sharing retries before acquisition, during an unacquired atomic directory scan, and for removal of the same empty atomic claim. Private validation and protected operations never replay. See [mirror retention](docs/agent-workspace-runtime.md#mirror-retention).
- Concurrent plugin-retention tests await both real publication finalizers before the next prune; file visibility alone is not completed verification. Keep EPERM/access-denial and observed-deletion cases separate.
- Company search hydration tests advance the timer callbacks and monotonic
  clock together after a poll is awaiting its response. The fixture retains
  native Timeout.refresh semantics on Node 22.
- Browser controller expiry fixtures advance their synthetic clock only after
  the real awaiting poll. Keep native ACL, cleanup, and effect counts.
- Native scheduled-fixture start evidence is immutable JSON published under a
  fresh name before polling; never replace a file held by the reader. Keep the
  first proof open across real recovery and preserve Task Scheduler starts,
  failure receipts, exact counts and stale-snapshot assertions.
- Для продолжения doctor используй идентификаторы из [контракта точного чтения схемы](docs/agent-mcp-responses.md).
  Interactive [first-use OAuth](docs/agent-skills-and-secrets.md#первый-вход-remote-mcp-oauth)
  offers the exact connection continuation only for a missing binding. The
  human grants provider consent. Persist an explicit no-access decision
  locally for that connection and block automatic prompts until explicit retry.
  [Повторный вход](docs/agent-skills-and-secrets.md#remote-mcp-reauthorization)
  сохраняет прежнюю сессию до проверки новой. Успех каталога не подтверждает
  доступ к операции. Отдельно проверяй HTTP 401 чтения и ошибку внутри ответа.
  Remote MCP v4 binds a registered public OAuth client ID to the same issuer,
  resource and protected PKCE flow. Only names present in both the reviewed
  read-only allowlist and live catalogue can be called. A missing tool does
  not block other declared reads, and provider additions never widen access.
  Third-party Remote MCP can discover a separate issuer from the exact MCP
  resource's public metadata when legacy issuer discovery is unavailable.
  Keep the original MCP resource and discovered issuer bound through login
  and refresh, using the existing public HTTPS transport. Native Trelio OAuth
  keeps its fixed issuer.
  A third-party issuer advertising Client ID Metadata Documents without DCR
  uses the stable public Trelio document URL as client ID. Keep its exact URL,
  IPv4 loopback callback and public-client metadata compatible with existing
  sessions. Sign-in, exchange and refresh send the exact MCP resource.
  Keep the legacy handshake and accept negotiated 2025-06-18/2025-11-25.
  Probe 2026-07-28 before any provider tool call after an unsupported
  handshake. Use request metadata and matching HTTP routing headers without
  initializing a session in the stateless protocol. A live Bearer challenge
  can select resource metadata only for the exact MCP endpoint. OIDC
  discovery and refresh keep the exact issuer bound to the grant.
  Remote MCP v5 проверяет доступность и роль каждой объявленной команды
  отдельно. Изменение каталога провайдера не должно блокировать другие команды.
  Отдельное подтверждение определяется `confirmationTools` (по умолчанию `[]`).
  После него хост заново проверяет допуск выбранной команды перед вызовом.
  Remote MCP v6 выбирает весь живой OAuth-каталог вместо fixed allowlist.
  `contextKinds`, `optionalScopes` и confidential OAuth входят в fingerprint
  v6 и требуют host 3.41.0+. Контекст читается через допущенный MCP endpoint.
  Первый личный вход v6 запрашивает все права конкретного MCP. Явные
  `optionalScopes` ограничивают дополнения. Без них используй проверенные
  метаданные того же ресурса и issuer. Включай проверку даже при рабочем
  issuer и пустом tools/list. Разделяй необязательный `oauthScopeOffer`,
  повторный вход и отказ операции HTTP 403. Расширение требует согласия
  человека и привязано к исходному токену. Проверяй частичную выдачу,
  отмену, смену аккаунта и отсутствие повтора действий по
  [контракту каталога](docs/agent-skills-and-secrets.md#дополнительные-права-в-зеркальном-каталоге).
  Сериализуй интерактивный вход между процессами для одной ячейки OS vault.
  Пока открыт браузер, оставляй доступными удаление, отказ и обновление.
  Перед сохранением под блокировкой ячейки сверяй прежнюю сессию и решение
  пользователя. Запоздалый вход не должен вернуть удалённый доступ.
  Закрытый ключ или секрет вводится в локальной форме и хранится вместе с
  OAuth-сессией в OS vault. Декларация содержит только публичные параметры.
  Provider annotations не разрешают replay и не заменяют решение владельца
  See [Remote MCP](docs/agent-skills-and-secrets.md#remote-mcp).
  OAuth refresh joins only the SAME canonical vault-account/declaration promise
  and native cross-process transaction, including company/skill/device namespace;
  never share a provider token by config/member alone. Recheck admission/cancellation and the
  exact vault after waiting; a retained uncertain marker never permits replay.
  Private publication preserves browserSession and validates signed resources
  before E2EE; schema-specific minimum versions remain exact.
  A live same-cell rotation is not a reconnect failure.
  Missing/changed-issuer rereads refuse before POST; uncertain persisted fences
  and each joiner's cancellation remain intact. See the [OAuth contract](docs/agent-workspace-runtime.md#remote-mcp-oauth-sessions).
- An interrupted ordinary task continuation can recover once after its lease
  expires only from exact full native read-only history and its completed parent.
  The same native writer rereads both before renewing the original pass; no
  provider/source/owner-answer inputs or unknown effects qualify.
  The first event-free scheduled invocation uses its exact signed input
  instead of a completed parent. Require all selected authority pages, the
  newest full native turn and the same writer before renewing once. Persist
  this distinct witness in the existing continuation row; older workers fail
  closed. Provider commands and Workspace operations still prevent recovery.
  Task account inventory attests the existing-only bound host catalogue with
  the same read witness. It never creates/imports accounts or starts a provider.
  Signed artifact commands return a separate file-effect witness. Match only
  exact changed Git blobs in the same portable Run, twice under native recovery.
  Local path/content digests stay on the device. Historical releases use the
  same verifier and keep the existing server release check.
  The separate historical technical prelude uses backend v3 and exact signed
  diagnostic release/untouched canonical Run proof. Check the full original
  turn under the same writer and freeze its structural witness. No provider
  replay, new Run, source/owner input or ordinary v1/v2 receipt substitution.
  A later exact named-archive finish may settle through its separate restricted
  tool set and retained native handoff. Only accepted native/clean Git evidence
  permits one subsequent ordinary task continuation; the archive alone never
  releases the pass. A completed save history may retain only the closed hook
  refusal of its exact open-status poll before finish; native handle/Run/pass
  and later clean accepted-head evidence remain mandatory. No failed write or
  completion uses native read-back. An interrupted marker with a closed pass
  verifies the exact native writer release through exclusive tool-free resume,
  empty queue and observer close before rechecking the receipt. No tool
  history, timeout or native status alone proves writer release. Schedule and
  inbox commit together. Post-commit release reuses that journal receipt and
  fresh exact backend confirmation. Signed maintenance can use the same
  writer proof without settling the delivery. Only adapters without a writer
  An ordinary task follows its live native writer lease. Test lease renewal
  through the HTTP device client with native state, mode and full binding.
  App Server caps each JSON frame, discards processed notifications and allows
  the same lease-owned turn to stream past 32 MiB in total. Keep bounded
  metadata/history response sizes, restricted/discussion deadlines, session
  and assignment checks, and the original uncertain-start fence.
  Fixed daily clocks use negotiated v2 receipts and keep wall time across late passes.
  SELECT-only dispatch summaries accept scheduler v1/v2's unchanged task/source
  projection. Test actual daily completion, health boundary, read-only SQLite
  reopen and the next scheduled cycle; unknown schema and retained uncertainty
  stay closed. Status never migrates schedules or clears health by itself.
  for read-only status and claims. A paused source cannot starve the next timer.
  Test a fresh wake after 50,000 completed records. Retain original receipts.
  For new Workspace checkouts keep the common error category or failing step
  through the worker, without paths or command output. Dispatch recovery and
  maintenance consult the same update journals before announcing readiness.
  Dispatch and its diagnostics share the journal's committed writer-release
  predicate. A retired attempt remains in history, including unknown effects.
  Only a later confirmed business outcome can clear the device incident.
  A completed ordinary post-archive turn may re-enter generic reconciliation
  only after a changed verified hook/runtime fingerprint and fresh pending
  native outcome. Preserve original save/start history and the existing bound;
  restricted, unstarted and unknown turns cannot borrow this transition.
  Encrypted completion checks native canonical-task scope before Git/bundle
  materialization. A valid named archive offers canonical read-only discovery,
  never completion replay or automatic task material. Metadata-only secret_list
  similarly offers an exact argument correction only for a forbidden Run
  selector; real ACL/encryption refusals remain unchanged. See the scheduler.
- Encrypted own cancellation reuses SAME managed audit codec/store/collision equality; no human retry/local cleanup.
- Own accepted-error repair also forwards only the live dedicated native schema:
  retire evidence, safe accepted correction, exact file verification and record
  the correction before a valid business outcome. No local history reset or
  replay; source/correction never complete the goal. Same MCP contract.

- Private/company Secret use retains separate holder/ACL and SAME grant/crypto.
  Company recipe snapshots never replace native rights. Browser plans reuse the SAME one-use/native browser engine,
  with original grant/pass/device/Run binding and isolated fallback storage.
  No human profile, arbitrary CLI/reveal or uncertain fill replay. Signed v2
  private authentication reuses the same Run grant/package/account/process engine;
  exact auth-only argv/env, late one-use consume, all provider output discarded.
  Encrypted existing-card use sends commandId only; native immutable public
  recipe/current managed recipient/pass/Run precede consume. No model argv/prose
  crosses MCP. Browser preparation uses SAME URL parser, origin/hash-only native
  grant and managed target signature; full path/query stays local. Native
  context/consume retain genuine ABI/recipient/pass/Run checks. Unknown root or
  step fields fail before HTTP. The SAME pure browser-plan parser rejects syntax
  before private I/O and points only to the native on-demand preparation schema.
  For a task's already-owned managed browser, bind the observed runtime
  owner and exact top document before native consume. The private endpoint
  reuses the installed extension, isolated world and common field controller.
  Its value-free target reader hashes the browser's actual committed HTTPS
  URL for an explicitly selected origin. Reconstruct CDP's separate
  `urlFragment` in the common Secret preflight and managed worker before
  any exact comparison or hash. Both materialized worker fixtures inject the
  same parser as the signed extension. Ordinary Chrome fallback also tests
  a separately reported fragment after navigation commits. Reuse the private
  profile lock through DevTools readiness on cold start. A failed handshake
  must not delete Chrome's endpoint file. The same origin,
  loader and stale-frame guards still apply. Site storage and credential
  destination stay separate. Test a real cross-origin redirect and stale
  document rejection after another navigation to the same URL. Negotiate the
  observed plan through native on-demand metadata. Plain/encrypted use the
  same grant witness; only the private worker sends the exact frame digest
  for context/consume. Old clients retain the URL-only contract.
  Its original one-use handle never moves to another tab or a general CDP
  method. Mask both text/images and dialogs before the setter, including
  lost outcomes and same-document navigation. A successful field-only fill
  may activate a bound native button once using the original or refreshed form.
  Its 60-second input window starts at confirmed private release, is bounded
  by the browser lease, and retains the original tab/document/button checks.
  Capture and checkout deadlines remain independent.
  Acknowledged submit and a protected next observation are distinct. A closed
  dispatch receipt retains the mask and spent input, with no sign-in verdict.
  After the acknowledged protected submit, an empty password step may expose
  only an exact observed-frame binding and one native continuation point.
  A masked transition gets a bounded private re-observation of the same form.
  Delayed same-document rendering never repeats the click or exposes pixels.
  The synthetic download fixture waits for worker readiness and exact command
  results under a real deadline. Background hashing can outlive immediate
  event-loop turns.
  After an acknowledged password click, a blocked screenshot may add only its
  closed visible-field diagnostic. Keep the same HTTPS tab/document, original
  clock, content mask, and read-only result. A code field grants no factor,
  Secret or submission permission.
  Reuse the existing single-field grant and independently verify sign-in.
  Real pre-consume refusals keep a closed reason through the signed request
  worker. Test real Chromium HTTPS and keep provider sign-in verification
  independent. Running Workspace finish presents its existing poll instruction
  and exact nextCall, without a second writer.
  Real ACL/key/unknown-fill failures never become argument repair or replay. NEW encrypted private cards admit only native
  neutral metadata and sealed owner policy; task prose stays company ciphertext,
  values use SAME private writer/receipt. No company credential adoption/export.
  Sealed empty-card receipts
  remain metadata. Separately reviewed NEW password generation reuses the same
  HMAC/fingerprint/keyring writer, original pass/Run and protected device material;
  no human intent flags, new vault, account signup or existing-card adoption. Metadata operations

- Rate-limit and portable-Workspace fixtures budget all sequential CLI calls plus
  setup/cleanup separately. Give each real CLI invocation 60 seconds and retain
  every assertion against duplicate writes. Diagnose timeout with closed stage/counters, never private output.
  Isolated encrypted inspection/open/recovery/finish/material fixtures likewise
  have one bounded aggregate budget, with actual child exit/signal and closed
  phase evidence; never infer their internal failure from elapsed time alone.
  Saved-handoff fixture cleanup retries only its disposable cwd after every
  child has settled and its server closed; no bridge request or assertion retry.
  Synthetic Windows carrier uses the scheduler's exact Utility manifest import,
  not module auto-discovery; fixed phase diagnostics never extend its deadline.


- Verified owner source intake is taskless, uses the SAME observer/proof/native
  creator/question/account engines; private owner replies use signed exact peer
  and schema16 attempt/positive receipts without task/Run. Lost provider results
  reconcile only through exact completed-call text + signed journal candidate +
  native read-only admission/header/peer/full-text checks, never another send.
  Preserve original completed-call text without trimming. Validate the actual
  versioned private-input envelope before native reply reservation in BOTH
  content modes; malformed text must not consume an irreversible send intent.
  Never replay unknown sends or borrow task ACK. Native
  incoming/original linked sender ID is separate from model command assessment.
  Task and source-intake registrations both preserve the native observation
  source (Codex MCP or the legacy hook during migration) through device transport.
  proves absent media; unknown starts never restart the decoder.
  Read-only delivery rechecks native admission after local I/O and again at
  final MCP output; structural source status never substitutes for recipient ACL.
  Positively select original read-reference/ASR; preserve the original deadline
  and exclude irreversible reply/ACK/setup/unsubscribe.
  Explicit/configured creation scope returns full exact authority once; company
  questions defer creator metadata via native metadataNextCall, never guessed rules.
  Keep per-event routes and original-event dedup across company redirects;
  native create alone does not earn ACK. Positive native cancellation plus an
  explicit source generation remains the normal retry. Schema17 permits only a
  fresh native-confirmed unread/terminal owner attempt under a changed trusted
  runtime/hook fingerprint and the exact full-turn preflight refusal. A different
  build does not repair provider/reference failures. Keep original cancellation,
  capacity and unknown-outcome fences; closed ACL/transport failures never recreate or ACK.
  Additional company bind uses immutable owner origin-source/revision admission
  and SAME atomic catalogue intent receipt/CAS, preserving sessions/old bindings;
  no human import, pre-existing binding adoption, provider login or extra vault.

NEW company Secret uses the SAME neutral sealed intent/generator/metadata/value
writer. `secret_company_create` binds holder, current task Run and original
valueSource; protected input records one native begin before the SAME local
form. Unknown begin/save permits exact receipt GET only, never automatic form
or value retry. Private legacy holder/AAD and company ACL remain separate.


- Existing-task source triage reuses SAME v10 inbox, nullable-thread native company
  selection, observed proof and two-tool `source_intake` view. Freeze original UUID
  batches before native begin; selected-scope refs must come from the actual signed
  journal before body access. Complete-inventory local queue preference grants no
  company authority. Telegram triage can display the current original's matched
  sender name/username as context (including the forwarder). Ambiguous routing
  pages that exact Telegram chat in the existing context read until resolved or
  at the beginning; every history page preserves source/lease scope and grants no ACK.
  A stopped original writer and the same closed native receipt release the
  device independently of the intake decision. Keep each original event,
  question, external effect and ACK fence on its existing journal.
  Native `routed` receipts install only original batch routes;
  presentation-only `intakeKind:'route_existing'` never grants read/ACK/binding.
  Conversation binding is nonexclusive correlation; every inbound batch is
  partitioned by original UUID across tasks before delivery. Permanent task
  routing and material processing remain independent. See the
  Autonomous email unsubscribe uses the same signed source engine and native
  one-attempt receipt, never owner approval per list or a mail skip filter;


Pre-native reservation recovery keeps the same delivery, zero start bit, lease
and native history. An exact committed renewal that has expired permits the next
lease revision under the same owned writer. Unknown renewal outcomes keep their
original key. After guarded renewal, observe the same live lease through
the ordinary watchdog. Test the real coordinator and native executor together for
an answered notification and scheduled reconciliation with/without an answer.
Resume that calendar check's own draft or accepted Run and preserve later edits to its WORK.
Calendar work keeps its own native input, marker and scope header. Signed read-only
commands check new source intervals with existing accounts. The old action stays fenced.
  Reconciliation browser clicks resolve a visible same-origin link on the fresh native
  frame and navigate without calling page input. Buttons, downloads and protected
  forms retain their ordinary authority requirements.
  within the original call and lease. The caller gets the first navigation's
  result without repeating navigation or racing it with a screenshot.
  Restricted native browsing uses the existing profile on its exact origin.
  The signed provider owns cross-origin routes, exact page evidence and
  fallback within its existing account and approved scope.
An authenticated owner mention may wake the same restricted profile after writer
release. Prefer the admitted calendar continuation so the existing guarded
report can use its original evidence. Reread from the accepted bookmark when
the checkpoint cannot be carried. The early notification has its own receipt
and preserves the calendar slot.
After a stopped continuation, bind its last start, marker and stored turn under
the exclusive native writer before retiring its lease. Keep its business fence.
After another interrupted owner-answer, verify the closed pass, original
retirement receipt and notification before releasing its device writer.
  A due calendar check carrying that answer's existing WORK requires the exact
  restricted pass, source checkpoint and new own Run. Keep previously released
  writers out of the device-key retirement gate; their task outcomes remain

Native DeepSeek Harness connection принадлежит host runtime; его bootstrap,
compatibility range, exact qualification fixture и границы описаны в [runtime contract](docs/agent-workspace-runtime.md#native-deepseek-harness-connection). Desktop navigation включается в новом native bundle, использует owner-only Host route и общий формат черновика запуска из задачи.
MCP images use the SAME native attachment store and current-route image admission,
with bounded canonical input, cancellation and route-change fences. Render only
durable byte-free references; never base64 text, a second file cache or operation
replay after display failure. Test real registry/storage reopening and refusals.
Folder planner и apply dispatcher используют общий exact client predicate;
проверяй returned action целиком для setup и refresh, а не только file writer.
Public plugin shell для этого клиента не меняется.
Negotiate MCP Apps and review forms by initialize capabilities across desktop
clients. Keep App-only tools out of model wrappers. MultiTool shares the same
scopes and local skill ACL, with separate encrypted App routes in its single
server. Its exact private open receipt can synchronize the observed title
after the server confirms the same Run, provider, bridge and conversation.
Claude Desktop uses the same title route with a verified local tab and CLI
session. Keep only its expiring UUID locators in the private hook index.
Kimi Work uses its own default-allow OAuth profile and the SAME bridge/data
plane, without foreign hooks. The installer generates a fresh private import
from signed code so Plugin Builder can update metadata without blocking later
installs. Preserve all previously handed-off paths and legacy digest bundles.
Kimi branding belongs to the generated manifest. Use the Fippo prompt and public icon
and the native plugin's own version for updates through Kimi Work.
The initial tool list includes exact discovery and invocation alongside OAuth.
Check live exact tool definitions and retain the same invocation guards for
both routes, so a chat retaining its first list can complete its request after login.
Kimi's short local tool aliases and MultiTool's single-server routes share a
client-facing projection of typed protocol results. Cover original file delivery
and encrypted continuations as well as open/inspect; preserve native arguments
and all existing admission, scope and approval guards.
Kimi's MCP discovery, invocation and local continuation guidance belong to
its MCP. The shared English Fippo folder block contains the binding and the
context instruction. The ordinary diagnostic refresh migrates published Russian
declarations in place and preserves their exact scope and surrounding bytes.
See [Kimi Work](docs/agent-workspace-runtime.md#kimi-work).
[Xiaomi MiMo Desktop](docs/agent-workspace-runtime.md#xiaomi-mimo-desktop)
shares the guarded Kimi stdio transport. Its two JSONC entries use its own
fixed OAuth client and private bridge namespace. The installer stages launchers
only. Keep complete authority and local continuations in text delivery.
MiMo uses canonical local tool names in returned routes and wrong-server
recovery; Kimi's short aliases belong to Kimi only.
[MiniMax Code](docs/agent-workspace-runtime.md#minimax-code) shares these two
stdio lanes with standard MCP JSON, its own OAuth/bridge namespace, and the
common native folder planner.
[OpenCode Desktop](docs/agent-workspace-runtime.md#opencode-desktop) uses both
lanes via v2 `mcp.servers` on Windows and macOS. Keep its Fippo-only OAuth
registration and shared local profile independent of Codex hooks.
Register the company folder on setup. Only the native tools/call metadata
`ai.opencode/sessionID` of a successful local open can bind a chat to its Run.
[MultiTool](docs/agent-workspace-runtime.md#мультитул) uses the same signed loader
and an independent OAuth/bridge namespace. The Windows/macOS installer
returns one config entry. MiMo returns two entries on the same platforms.
Windows bootstraps and MultiTool receipt storage use the existing private ACL
path, and native launch folders require a drive-qualified absolute path.
Explicit folder setup adds the stable project extension adapter after the binding, with CAS and no replacement of unfamiliar files.
Only exact generated 20-second adapters can be upgraded to the 120-second
loader in a reviewed setup plan. Require restart after an upgrade. The adapter
loads only the selected signed module and exact managed scope. The extension
uses MultiTool's original MCP and gates the first observed top-level turn
until the system prompt contains the complete rules and profile. The native
scope read completes its exact encrypted hop before delivering structured
authority to the extension and emits a small text receipt for the tool viewer.
After compaction the extension loads fresh scope authority. Exact MultiTool open/inspect routes omit chat
cwd. The shared Workspace action handler builds one `authorityReadPlan` for human
MCP clients from locally materialized rules and profile, using the same bounds
as the snapshot writer. Preserve stdout and the completed action when the plan
projects the result and handles optional navigation. Read through EOF before
using the Workspace.
Pass Node imports into the serialized MultiTool receipt protocol explicitly.
The packaged folder entry may rename imports from private modules. Exercise
the standalone extension through the signed package after such changes.
MultiTool's signed extension observes the native chat on each skill call.
The local MCP consumes a one-use receipt for the exact call. This separates
live browser state while preserving account authentication and admission.
On a native Run open it separately observes the top-level session and its exact
project directory. Use the private one-use receipt, the existing encrypted
launch-folder registration, and the opened Run lease. This optional navigation
step never replaces admission, starts OAuth, or returns a locator through MCP.
First-time browser confirmation registers the exact managed MultiTool folder
before showing approval, using the ordinary pairing and read-back route.
Keep both fixed client IDs in the shared OAuth inventory and test each native
adapter through the real callback and token exchange.
Its bootstrap uses the SAME loader's bounded MCP update/startup path; both entry
boundaries reject unknown selectors before a foreign host or private namespace.
Node children reconstruct `ELECTRON_RUN_AS_NODE=1` only for the currently observed
Electron executable, after environment sanitization. Standalone fallbacks,
Python/executable packages and Secret bindings cannot select that mode; see the
same runtime contract. Cover actual skill/import/bootstrap child processes.
Потерянная MCP-сессия восстанавливается только по полному pre-dispatch отказу
из этого же контракта: один handshake/retry, без OAuth и blind mutation replay.


  An ordinary cancelled file-read root requires its separate native capability
  and exact pre-reservation whole-turn certificate. Legacy continuation never
  borrows that root; no provider attempt, ready result or arbitrary action qualifies.
  Independent native capabilities must cross the actual begin/read/cancel device codec; mocked coordinator DTOs are insufficient. Missing fields stay unsupported, and malformed versions refuse without retry.
  Cancelled source READ deadlines have their own native capability and complete
  read-only terminal certificate. Never borrow the file capability, infer an
  absent send from a generic error, replay a decoder or give the child Task/Run
  authority; see the same scheduler contract. Backend support precedes activation.
  A later independent task creation may be skipped only with SAME settled local
  original, fresh native created/task/receipt and whole exact completed native
  context/resolve chain. Inventory unknown rows before the eight-row bound;
  unknown/attempted/provider/intervening/duplicate history still refuses. Tests
  compose worker/factory/device codec/SQLite restart and content-only context;
  a synthetic success is never live Telegram acceptance.
  Already consumed SOURCE answers use a separate native claim-bound admission;
  legacy begin stays dialogue-denying and is never retried. Schema28 keeps its
  independent pre-HTTP intent without rewriting the old attempted binding.
  Lost outcomes remain SAME-child read-only; see the same recovery contract.

- One positive technical reply after READY plus exact-reader refusals may use the
  SAME native one-child correction protocol only after full terminal evidence:
  one context, unchanged preparation then one READY, one to four literal failed
  fetches including a returned selection, and the exact positive reply receipt.
  No successful/unknown read, provider call, business tool or prose earns this
  certificate. Keep its failure label separate from rate-limit diagnostics.


Agent Secrets используют приватный каталог для файлов. Для stdin проверяй
полную запись и ранний выход реального процесса через одноразовый checkout.
При неоднозначности нативной подстановки передавай только тип цели из
закрытого списка. Сохраняй отказ до запроса секрета без повторного ввода.
[Контракт выдачи](docs/agent-skills-and-secrets.md#agent-secrets).
При [правке карточки](docs/agent-skills-and-secrets.md#secret-edit) сохраняй
пропущенные поля и исходные ключи TOTP. Для метаданных checkout не нужен.
