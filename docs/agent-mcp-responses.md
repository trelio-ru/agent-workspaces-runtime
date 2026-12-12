# Ответы MCP для агента

Локальный host сокращает известные Trelio DTO после расшифровки тем же
переносимым контрактом, что и native MCP. Обычные API/browser DTO и данные
MCP App не изменяются. Поля пользовательских документов не удаляются
рекурсивно по имени.

- У известных людей/авторов исключены `avatarUrl`, `initials`, `color`.
  Effective имя, отличающееся исходное имя, непустой `profileNote`, ID,
  roles/permissions, presence, `null` и `false` сохраняются. Неизвестное
  поле человека сохраняет исходный объект до классификации.
- Task mutation возвращает compact core, revision, bounded description summary,
  operation effects и `task.deferredSections` для всех десяти тяжёлых секций.
  Производные `document.text` и полный `descriptionPlainText` исключаются только
  при полном task/document locator; canonical rich text остаётся доступен через
  `rich_description`. После переноса continuation указывает новый проект/номер;
  повторная mutation ради подробностей запрещена.
- `get_project_meta` откладывает workflow options вместе с template/custom-field/
  membership справочниками; выбранные данные возвращаются через
  `responseFields`, а полный exact read – через `responseDetail=full`.
  `get_contact`, `get_registry`, `get_knowledge_base_page`,
  `get_regular_work` и `list_recent_activity` принимают `responseFields` и
  возвращают только выбранные тяжёлые поля вместе с compact core.
  `responseDetail=full` остаётся совместимым явным чтением. Эти arguments
  передаются через `native_read`; registry values/technical rows/provenance и
  ошибки не откладываются. Для задач сохраняются schema v3 и sections.
  Exact `get_regular_work` с `occurrenceId` и ответ
  `create_regular_check_comment` уже bounded одной проверкой и её тредом,
  поэтому возвращаются целиком без set-level continuation.
- Каталог навыков сохраняет purpose, routing, assignment, readiness, trust
  и requirements. Default `get_agent_skill` также compact: возвращает exact
  scope/release, summary, `instructionKey` и continuation. Перед первым внешним
  действием запрашиваются `sections=[instructions,execution]`; connection и
  publication – только для setup/provenance. `knownInstructionKey` подавляет
  повтор Markdown лишь пока полный exact текст остаётся в текущем context.
- Компактный Workspace overview оставляет активные Run, недавнюю историю и
  короткие превью checkpoint. `acceptedFilesRead` ведёт к постраничному
  `get_workspace`. Продолжения списка файлов обходятся без истории и
  манифестов. Exact HTTP overview запрашивает `view=compact` до расшифровки.
  Явный `responseDetail=full` сохраняет полную аудиторскую выдачу и pinned
  правила выбранных Run.
- Task lists используют тот же lossless dictionary contract, что native MCP:
  envelope company/project заменяет exact дубли строк, а общие project/status/
  actor DTO лежат в `taskListEntities` и адресуются zero-based refs. Словарь
  применяется только при net savings; task fields, controls, порядок и pagination
  сохраняются.
- Model-facing proposal context заменяет повторяемые статические authoring prose
  на content-addressed instruction key с источником `tool_description`.
  Combined review дополнительно выносит одинаковые run/context/company/project/
  task в `proposalEntities`, но оставляет `stateRevision`, snapshot/CAS hashes,
  permissions и decision state внутри каждого независимого proposal.
- Успешный JSON не дублируется в `content`/`structuredContent`. File text
  удаляется только из доказанной второй копии; revision, coverage, диапазоны,
  hash и media остаются. Errors, самостоятельный текст и hidden `_meta`
  сохраняются. Проекция не запускается над arbitrary provider JSON.
- В известных task/project/workspace DTO сокращаются только повторные
  browser routes, UI tone и доказанные дубли; исторические snapshots
  исключаются лишь при точном `null`. Календарный `dueDate`, непустая история,
  поисковые совпадения и ACL сохраняются. Notification path опускается только
  при абсолютном `targetUrl`; успешный update knowledge-base page может
  заменить длинный повтор body на exact full-read continuation с revision.
- Unified `search` по умолчанию возвращает пять кандидатов и сохраняет
  `hasMore`/coverage для осознанного расширения. Каждый результат оставляет
  stable ID, compact exact locator, archive/state, matched formulations и
  фактический `preview` до 300 символов; полные `matches`, повторные scope names,
  file size/MIME и другие детали выбранного объекта читаются только через exact
  `fetch`/read. Далёкие совпадения представлены двумя короткими фрагментами, а
  формат сниппета применяется после rank и не меняет native/local top-N.
- Headless local proposal context сохраняет полный proposal DTO и добавляет
  компактный `nextCall` с exact local tool и `payload.target`. Это routing
  metadata, а не App result; UI metadata появляется только после local `save`.

`doctor_remote_agent_skill` по умолчанию возвращает каталог допустимых tools
с назначениями, annotations и policy mismatches. Перед вызовом выбранного
метода агент повторяет doctor с точным `schemaToolName` и получает всю его
input schema, включая required arguments. В `schemaSelection.arguments`
сохраняются `companyId`, переданный `projectId`, `skillId` и `releaseId` исходного
вызова, как требует входная схема doctor. `schemaSelection.found=false`
не разрешает выдумывать аргументы. No-auth connect возвращает тот же компактный
каталог. Generic provider result сокращает только точную JSON-копию.

Существующие local-file/stream, binary bytes, Apps и legacy commands сохраняют
свои контракты. Сокращение не меняет ACL, encryption, human decisions или
поведение повторной записи. Генерируемый модуль
`trelio-agent-response-projection.mjs` синхронизирован с серверным контрактом;
ручные изменения копии не допускаются.

`trelio-mcp-results.test.mjs` проверяет локальную выдачу и сохранение смысла,
а `report:context-budget` считает токены и bytes отдельно от постоянных
instructions/schemas. Экономия каталога/справочника условна: последующее выбранное
чтение возвращает стоимость только запрошенного содержимого.

`unfiledQueue` – live structural context exact текущей компании. Он приходит
через существующий read/status, вне pinned rules и persisted mirror. Empty
count снимает прежнее напоминание без инструкции; unavailable не считается
empty. Exact task/page считает этот контекст до выбора envelope pagination.
Обязанность повторения задаёт server/model contract, без новых plugin hooks.

### Большие ответы чтения

Локальный MCP измеряет итоговый сериализованный ответ с учётом TextContent.
Страница реестра заканчивается на целой строке. Запрос с `page.nextOffset`
сохраняет исходные сортировку, фильтры и лимит.
`responseKind=mcp_read_page` указывает на ответ из нескольких фрагментов.
Тот же локальный вызов принимает `nextPage` в `parameters.responsePage`.
Поставщик повторно проверяет исходный запрос и доступ к выбранному объекту.
Курсор вычисляется локальным ключом и остаётся в локальном MCP.
