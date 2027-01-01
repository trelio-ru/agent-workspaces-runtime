# Agent Workspace Runtime

<a id="messenger-files"></a>
## Файлы мессенджера


## Универсальный импорт данных

`upload_import_package` использует обычный `continue_trelio_local_action` с
absolute `localFilePath`, companySlug и стабильным clientRequestId. Native MCP
резервирует metadata, host передаёт выбранный манифест/ZIP immutable binary
stream. Манифест ограничен 16 МиБ; encrypted company отклоняется до mirror/file
обработки. Plugin shell и model-visible local ABI не меняются.

Server-returned missing file sessions остаются внутри host. Он разрешает лишь
portable `files/` paths под каталогом выбранного манифеста, отвергает traversal,
symlink ancestors, чужой upload namespace и несовпадение size/SHA-256. Каждый
файл отдельно snapshot-ится и передаётся по authenticated
`/api/agent-workspaces/import-files/:UUID/content` до 64 МиБ, затем temporary
snapshot удаляется. Пакет ограничен 2 000 файлами/1 ГиБ; remote URLs не скачиваются.
Reservation/file retries привязаны к тем же IDs и bytes; uncertain result
восстанавливается authenticated import-upload read. В модель возвращается
только компактный import receipt, counts/warnings/planHash, без file sessions,
bytes, source paths или stream tokens. Успех staging не запускает импорт:
`start_import` отдельно проверяет plan, live domain scopes и разрешение пользователя.

Пользовательские сообщения bridge, ошибки и подсказки восстановления называют
объект «папкой в Трелио», отличая его от локального рабочего каталога.
Это же название используется в новых runtime-инструкциях и формате журнала.
Старые шаблоны для точного распознавания при миграции, имена API, пути и название
плагина Trelio Agent Workspaces остаются неизменными.

## Содержание

- Приоритет алгоритмического исполнения
- Запуск локального bridge
- Выбор scope
- Локальные вложения
- Контекст и файлы
- Read-only inspection без Run
- Agent Run
- Task-scoped результат
- Blocker и продолжение
- Restore и cleanup

<a id="algorithmic-execution"></a>

## Приоритет алгоритмического исполнения

Все действия, для которых можно задать однозначный алгоритм, проверить входные
условия и результат, должны выполняться кодом владеющего компонента. Инструкция
модели не заменяет такую реализацию. Generic runtime автоматизирует локальную
механику и общие протоколы; доменные правила, ACL и серверное состояние остаются
у backend, механика конкретного сервиса – у provider runtime. Stable plugin
shell не расширяется ради переноса этой логики.

Валидация, нормализация, перенос идентификаторов и revision/hash полей,
детерминированный routing, пагинация, batching, deduplication, lifecycle и
ограниченное recovery по известным условиям выполняются алгоритмически.
Смысл запроса, содержательные доказательства и неоднозначный выбор остаются
у модели. Если процесс смешанный, автоматизируется вся его однозначная часть.

Перед каждой новой функцией и перед добавлением либо расширением инструкции
модели разработчик обязан проверить возможность алгоритмической реализации.
Описание изменения указывает владельца, условия и проверки алгоритма; для
каждого оставленного модели шага – конкретную причину: смысловую неоднозначность,
недостающие проверяемые данные либо ограничение протокола. Однозначное
повторяемое правило реализуется и проверяется тестами, а не только текстом
инструкции.

Автоматизация сохраняет свежие ACL, scope, encryption, CAS/idempotency, bounds
и независимые решения человека, требуемые действующим контрактом. Подготовка
данных не даёт разрешения на публикацию, отправку или изменение бизнес-состояния.
Stale input, неизвестный результат mutation и непроверяемые предпосылки требуют
типизированного отказа и допустимого следующего шага, без угадывания, расширения
прав, скрытого fallback или blind retry. Проверяются отказы и совместимость
затронутых клиентов.

<a id="cloud-bridge"></a>

## Облачный bridge для папок и Run

Облачному агенту нужен терминал с Node.js 22+, Git 2.28+, сетевым доступом
и домашним каталогом, который сохраняется между действиями. Подключение
к удалённому MCP и запуск программы в облаке проверяются отдельно.
Пользовательский компьютер во время работы может быть выключен.

1. В `list_companies` возьми `cloudRuntime`. Получи указанный там репозиторий
   загрузчика в отдельную папку и переключись на точный `commit`. Из корня
   запусти `node fippo.mjs bridge cloud <grantId>` с аргументами из ответа.
   Публичный UUID выбирает каталог. Право на работу даёт сессия bridge,
   источник которой сервер подтверждает в `bridge-compatibility`.
   Для ChatGPT Dot передавай указанное в `cloudRuntime.environment`
   значение `TRELIO_ORIGIN=https://fippo.to` только процессу запуска.
   Загрузчик и bridge используют этот адрес. Прежние подключения без
   этого параметра сохраняют свой адрес и доступ к прежней сессии.
   Доступ через MCP и сетевой доступ терминала проверяются независимо.
   Облачная команда не запускает браузерные навыки.
2. Для каждого действия передавай один JSON через stdin. Начни с
   `{"schemaVersion":1,"operation":"setup","parameters":{"companySlug":"acme"}}`,
   подставив нужную компанию. При `pairing_required` передай только полученные
   от своей команды `pairingId` и `deviceName` в
   `approve_agent_workspace_bridge_pairing` и повтори настройку.
   При `approval_required` покажи человеку ссылку и отпечаток. После выдачи
   доступа на его устройстве повтори `setup`. Успешная настройка возвращает
   `ready` для E2EE или `not_required` для обычной компании.

   В Dot сохрани `parameters.deviceStorage=dot_browser` из `cloudRuntime.setup`.
   Если локального ключа нет, при `browser_required` открой полученный URL на
   `https://fippo.to` в облачном браузере Dot. Введи только `comparisonCode`
   из своего текущего запуска. Не используй код из чата или ссылки. Не входи
   в аккаунт. Повтори `setup` и сверь отпечаток с показанным в браузере до
   передачи человеку. При первой выдаче доступа решение принимает человек.

   Этот профиль браузера хранит отдельный ключ агента для компании, пользователя,
   подключения и профиля шифрования. После потери HOME повтори привязку терминала.
   Браузер передаст тот же ключ в конверте HPKE текущему получателю. Код связывает
   открытый ключ получателя и весь запрос. Пять минут спустя потребуется новый
   обмен. Смена подключения или очистка браузера потребуют подтверждения нового
   устройства. Без режима браузера потеря домашнего каталога по-прежнему требует
   нового ключа. Отозванный ключ автоматически не заменяется.
3. Для защищённого чтения через выбранный сервером локальный обработчик
   передавай той же команде `providerSelection.arguments` с исходными
   аргументами в `parameters.arguments`. Для принятой папки используй
   `prepare_agent_workspace_read` и `bridge.action.arguments`.
   Для изменений запрашивай `prepare_agent_workspace_run` и передавай
   `bridge.actions.open.arguments`. Прочитай правила и профиль из
   `authorityReadPlan`. Работай только в выданной `workspaceDirectory`.
4. При дальнейших вызовах передавай возвращённые `action.arguments`
   с неизменным `runIdentity`, заполняй параметры по схеме. Процесс
   завершается после каждого действия. Для продления аренды скопируй
   аргументы `turnCheck` и замени `operation` на `heartbeat`. Перед ожиданием
   сохрани черновик. При потере аренды подготовь тот же Run по `runId`.
   Дождись ответа `finish`, проверь принятую версию и выполни `turnCheck`.
   При неопределённом исходе сначала прочитай состояние на сервере.
   Решения о публикации и статусе остаются за человеком.

Для совместной проверки из checkout основного приложения задай
`FIPPO_CLOUD_RUNTIME_ROOT` с абсолютным путём к этому репозиторию и выполни
`npm run test:mcp-content-mutations:integration`. Тест использует
временные профили, PostgreSQL и локальный сервер, проверяет отзыв доступа
и сверяет файл с заново загруженной принятой версией. Для черновика
и принятой версии профиль подписи берётся из проверенной конфигурации
компании. Используй один и тот же манифест при подписи и сверке результата.
Доступ к терминалу в реальных Duet и Dot и сохранность диска проверяются
в каждом сервисе отдельно.

<a id="self-device-enrollment"></a>

## Самостоятельное подключение личного устройства

При explicit backend capability `selfEnrollmentSupported` human encryption setup
создаёт отдельный device key прежним codec и сохраняет его с случайным local
wrapping material в прежнем owner-private store. Личная ключ-фраза не запрашивается
в локальной форме и не проходит runtime/MCP. Backend без capability сохраняет
прежний setup; stable plugin shell и minimum не меняются.

После public registration host открывает exact server-selected Trelio path для
того же company/device/fingerprint. Обычный browser unlock использует личную
фразу либо доверенный browser; отдельная кнопка подтверждает подключение своего
устройства. Уже допущенный сотрудник сам подписывает device envelope, backend
повторяет source identity/envelope, ownership/module/ACL/CAS. Первоначальный
доступ человека к company key по-прежнему выдаёт владелец.


<a id="call-time-budget"></a>

## Бюджет вызова и отмена

Общий механизм invocation lifetime находится в `trelio-hook-private-session.mjs`
рядом с отменой private helpers; signed package сохраняет предел 100 файлов.
Generic runtime ограничивает обычный local MCP `tools/call` одним абсолютным
бюджетом 60 секунд. У обычных запросов подготовка, HTTP, чтение тела ответа
и допустимые 429-повторы используют оставшийся срок. Ни retry, ни поступление
bytes/heartbeat не начинают новую минуту. Сигнал передаётся HTTP и bridge child;
до отправки проверяются монотонные сроки всех активных вложенных бюджетов,
начиная с внешнего. Это закрывает окно, в котором синхронная работа задержала
таймер, а более новый внутренний срок ещё не истёк. После async подготовки
HTTP запроса срок перепроверяется непосредственно перед fetch.
зависимость, завершившаяся поздно, сохраняет aborted scope и не может запустить
новый HTTP-запрос или child после ответа о тайм-ауте. Некооперативная platform
операция может завершить локальный cleanup позже; это не разрешает remote dispatch.

HTTP для JSON сохраняет абсолютный срок 60 секунд до конца ответа. Для
закрытого списка бинарных маршрутов действует 60 секунд простоя. Таймер ждёт
подключения, первого ответа и следующих непустых блоков. GET считает принятые
байты, upload – принятие следующего блока транспортом с backpressure. Чтение
локального файла и запрос состояния сами по себе не подтверждают передачу.
Подписанные URL читаются прежним защищённым маршрутом. Размеры, SHA-256,
подписи, ACL и exact head проверяются перед выдачей. После долгого чтения
папки или её отдельного файла bridge ещё раз проверяет текущий доступ и head.


`TRELIO_CALL_TIMEOUT` сохраняет `automaticRetry=false`. Для простоя
возвращается `details.timeoutKind=idle`. Истечение срока не доказывает исход
записи. Exact read-back/CAS и immutable журнал загруженных частей используются
перед повтором. Telemetry сохраняет bucket `REMOTE_MCP_TRELIO_TIMEOUT`.

При тайм-ауте `list_agent_skills` и `get_agent_skill` ответ описывает
задержку чтения навыков. Это относится к прямому MCP Codex, его
`trelio_read` и локальному продолжению `continue_trelio_local_action/action`
для этих методов. Код, срок и `automaticRetry=false` сохраняются.
Для операций записи действует предупреждение о неизвестном результате
и проверке состояния перед повтором.

Для точного `continue_trelio_local_action/action` рантайм сохраняет фазу
на момент дедлайна как дополнительный `kind=timeout`. По умолчанию это локальная
работа (`local`), отдельно отмечаются подготовка bridge-сессии (`bridge`),
HTTP headers/body и ожидание Retry-After. Вложенный HTTP учитывается как
HTTP, а несколько разных одновременно активных фаз как `concurrent`.
Граница внешнего вызова даёт `call_deadline`, собственный HTTP-срок даёт
`http_deadline`. У тела ответа используется исходный сигнал fetch, поэтому
отмена сохраняет тот же typed timeout, что и тайм-аут до headers.
Никакие дополнительные сетевые вызовы, значения аргументов и права на повтор
из этой диагностики не следуют.

Ожидание человека в Remote MCP connect/write confirmation и proposal renderer,
а также exact workspace `login`, `encryption_setup`, `skill_run`,
`secret_skill_run`, `secret_exec` сохраняют собственные прежние сроки и отмену.
Произвольные параметры/nativeTool не создают исключения. Их JSON-запросы сохраняют обычную transport-минуту; provider HTTP сохраняет меньший срок.

Только exact `secret_browser_fill` имеет предел 120 секунд для cold build
и проверки браузера. Общий HTTP-лимит не меняется. У внешнего
`SECRET_BROWSER_CALL_TIMEOUT` исход операции неизвестен и
`automaticRetry=false`. У предварительной проверки есть более ранний
[отдельный срок](#protected-browser-fields), который подтверждает фазу отказа
до получения секрета.

Штатное OAuth-подключение Kimi Work, Мультитула и DeepSeek Harness к
`https://fippo.to/mcp` и сохранённое подключение к прежнему ресурсу используют 60 секунд на HTTP-запрос, включая DNS и тело
ответа. Для Kimi Work и Мультитула внешний бюджет вызова также составляет
60 секунд с учётом каталога и восстановления MCP-сессии. Прямой вызов и
`trelio_call_tool` используют один и тот же транспорт. Сторонние Remote MCP
получают до 30 секунд на отдельный HTTP-запрос. Согласование сессии и
чтение каталога вместе занимают до 45 секунд на попытку в пределах общего
срока вызова.

Для [согласованной формы решения по задаче](#oauth-в-claude-cursor-и-antigravity)
вызов и его HTTP-поток получают шесть минут с учётом времени человека.

Штатный native `search` имеет 140 секунд на HTTP, включая тело ответа.
Внешний бюджет desktop-вызова также 140 секунд, включая каталог, подготовку
и штатное восстановление сессии. Это даёт запас к 120 секундам бэкенда.
Исключение выбирается по имени выполняемого инструмента. В Codex оно покрывает
и исполнение `trelio_read` для `search`. Чтение схемы, handshake и локальные
продолжения используют свои обычные сроки.

Для native `request_user_approval` локальный рантайм задаёт отдельный предел
60 секунд на весь вызов, включая подготовку и восстановление MCP-сессии.
При истечении срока рантайм отменяет ожидание и возвращает `TRELIO_CALL_TIMEOUT`
с `automaticRetry=false`. Инструкция в ошибке направляет агента к ручному
прохождению CAPTCHA пользователем в исходной вкладке. Лимит применяется по
имени инструмента, внешний срок плагина и другие вызовы сохраняют свои бюджеты.

Уже зарегистрированный `finish` отделяет execution от короткого ожидания ответа:
первый вызов и poll возвращают состояние не позже чем через 10 секунд. Отмена
poll не отменяет child и не разрешает второй writer. Этот реестр не переносится
в generic background mutation service; restart/unknown outcome требует прежнего
exact Run read-back. Ограничение signed runtime не меняет client-managed сроки
удалённого native MCP `/mcp`, plugin shell, OAuth, hook trust или минимальные версии.

### Подготовка поиска в обычном чате

Общий MCP `search` использует те же квоты материалов, что native backend.
`guidance` содержит scoped rule previews и опубликованные процедуры, `skills` –
доступные навыки. Текст правил поиска поступает как field-bound markers только
на full manifest с `x-trelio-search-rules-version: 1`. Обе проверки generation
используют этот же header. Legacy ответ без rule corpus даёт typed unavailable
в `guidance.rules`. Matching и фрагменты остаются в доверенном процессе; правило
для применения читается отдельно. Публикация снимка, синхронизация, matching и
fresh generation fence используют прежний deadline и admission.

Human `context/native_read` для `search`, `search_agent_workspace_files`,
`search_agent_secrets`, `search_agent_guidance` использует
тот же полный encrypted mirror, matching/ranking и atomic publication. Sync и
запрос выполняются в одном отдельном Node-процессе с жёстким пределом два часа.
Сборка останавливается после десяти минут без проверенной обработки файла или
Workspace либо без подтверждённого запроса состояния. Отдельное сообщение
progress проходит только из изолированного reader, без путей, идентификаторов,
размеров или счётчиков. Смена стадии и HTTP retry не обновляют срок прогресса,
а poll продлевает только срок наблюдения. Каждый HTTP/body read по-прежнему
ограничен минутой. При нетипизированных 502/503/504 чтение может повторить
конкретный запрос после ограниченных пауз 1/3/8 секунд с исходным сигналом.
Явный доменный отказ, смена ревизии, отмена и ошибки проверки не попадают в этот
retry. Partial mirror не публикуется и не превращается в
неполную успешную выдачу. Бизнес-Task/Run не создаётся; остальные local reads
и mutations сохраняют обычную минуту.
Если зеркало обновляет другой живой writer и есть complete previous generation,
isolated human search не ждёт его завершения и не ищет по stale fallback.
Он использует тот же complete-snapshot builder: свежий native manifest, reuse
только exact revision/head, hydration изменившихся данных и финальный manifest
fence. Полный current snapshot остаётся в RAM reader с прежним TTL; shared
pointer, writer-owned scratchpad и cleanup не изменяются. Новые файлы читает
обычный private staging/crypto engine. Original deadline, bounds и отдельный
fresh recipient/generation fence перед выдачей сохраняются. Отмена закрывает
только собственные reads, не чужой writer/lock. При первой сборке в schema 10
совместимые schema 9 и 8 могут дать только полные файловые записи для этой же
компании и текущего scope epoch. Поиск сверяет доступные Workspace и exact
accepted heads со свежим манифестом. Метаданные и поиск по остальным сущностям
строятся из текущего ответа. При занятом writer этот источник также позволяет
начать отдельную сборку без ожидания его завершения. Если ни current, ни
совместимые файловые записи недоступны, сохраняется исходная bounded cold
preparation. Обычные detail reads сохраняют readable fallback, а proven-stale
refresh – прежний короткий срок.

`list_projects`, списки задач и отдельный поиск навыков, процедур и метаданных
секретов запрашивают только соответствующую проекцию. Они не ждут writer и
не загружают файлы. `search_tasks` строит результат по проекции задач,
затем сверяет generation через лёгкий `tasks_fence` (актуальный видимый
инвентарь и ревизии). Сервер без поддержки узких проекций возвращает прежний
manifest. Host фильтрует его перед расшифровкой и также не загружает файлы.

После свежего admission первый вызов поиска ждёт готовности до 15 секунд,
повторные проверки ждут до 10 секунд. Срок фоновой операции отсчитывается
от её первоначального запуска.
`state=preparing`, readOnly, operationId, elapsedMs, закрытый этап и timings не
являются результатом поиска. Exact nextCall содержит company, method,
`operation=search_poll`, пустые arguments и `parameters.searchOperationId`.
Исходный запрос остаётся только в памяти host и не копируется в каждый poll.
Selector сверяется с origin/company/method исходной операции после admission;
он не разрешает менять запрос. Прежний explicit input с exact ID также допустим.
Одинаковый pending
input присоединяется к одной операции; другой запрос не создаёт конкурирующий
reader. Poll неизвестного/выданного ID после restart возвращает отказ без
автоматического повторения. Отмена короткого ожидания не отменяет исходный reader;
EOF и его собственный deadline останавливают принадлежащий host процесс.
Сначала original AbortSignal отменяет HTTP/reader и даёт до пяти секунд на
settlement workers, очистку private staging и release lock. Только зависшая
неотменяемая зависимость завершается принудительно; это не новый срок работы.
Тайм-аут поиска не сообщает о неизвестном результате записи: эта ветка read-only.

Перед каждым ожиданием заново проверяются native provider, bridge grant и
recipient/scope/device. Хеш точной привязки остаётся только в памяти host;
UUID операции не является capability. Перед однократной выдачей дополнительно
проверяется свежая native manifest generation. Если версия расходится или
native manifest возвращает типизированный HTTP 409
`LOCAL_CONTEXT_GENERATION_CHANGED`, host отбрасывает ответ, закрывает тёплый
reader и один раз пересчитывает тот же запрос со свежим снимком. Публичный ID
операции, исходный срок и остаток бюджета без прогресса сохраняются. Следующий
poll повторно проверяет допуск, а новый ответ проходит ту же проверку перед
выдачей. Второй конфликт завершает поиск с ошибкой. Смена получателя или
доступа, прочие отказы и отмена не запускают пересчёт. Поздняя или одновременная
проверка не может выдать отброшенный ответ, запустить второй пересчёт или
выдать готовый результат дважды.

Для полного human search закрывающая проверка зеркала и проверка перед
выдачей посылают `x-trelio-context-check: generation-v1` на существующий
manifest GET. Текущий backend возвращает только версию того же scoped
MVCC snapshot; старый backend возвращает полный manifest в том же ответе.
Runtime проверяет форму ответа и SHA-256 до сравнения. Ошибка, отказ или
невалидный ответ не инициируют отдельное чтение полного manifest.


Runtime проверяет точные IDs, порядок и длины до расшифровки каждого
`TRELIOE1`; digest, размер plaintext и company/scope/epoch/file AAD
проверяются по прежней схеме. Неуспешный batch не публикует ни одного chunk
в cache. Исходный запрос на локальный поиск, plaintext, файловые пути и
параметры совпадений по HTTP не уходят. Этот путь сохраняет исходные тайм-ауты
и финальный recipient/generation fence.

Локальный файловый поиск использует один набор выражений формулировок внутри
вызова. Совпадения и нормализованные фрагменты принадлежат отдельному файлу.
Для оценки точного совпадения без разделителей полей достаточно убрать
крайние пробелы из готового текста слов. Внутри фрагмента с разделителями
каждое поле нормализуется отдельно. Искусственная граница фрагмента не
даёт бонус за совпадение с целым полем.
После приведения регистра и замены ё на е для печатного ASCII, табуляций,
CR, LF и русских букв а–я достаточно класса `[a-z0-9а-я]`. Если есть другие
символы, весь фрагмент обрабатывается полными классами букв и чисел Unicode.
Дальнейший просмотр этого файла прекращается, когда найдены все части
формулировки и достигнута максимальная лексическая оценка. Сниппеты используют
те же выражения и сохраняют границы Unicode в исходном тексте. Несколько
формулировок переиспользуют подготовленный текст сниппета в пределах файла,
если он помещается в установленный лимит.
Ранжирование подготавливает формулировку один раз для набора кандидатов.
Совпадение по точной ссылке вычисляется по данным самого кандидата.

Тяжёлые JSON, crypto и индекс изолированы от MCP event loop. Parent хранит один
запрос и ответ до 512 KiB, без зеркала. Один warm child обслуживает один recipient;
смена привязки закрывает прежний процесс. При замене или сбросе снимка кэш сразу отменяет его таймер. Старый таймер
не удерживает снимок и не удаляет следующее поколение. Hard TTL decrypted mirror остаётся
600 секунд; idle child и недоставленный ответ также удаляются не позже 600
секунд. Node heap child ограничен 2 GiB: это предел JS heap, не полного RSS.
Ошибка ресурсов/завершение процесса даёт явный отказ без partial success/replay.
Размер конкретного инцидента не задаёт предел компаний: прежние domain bounds
и полный corpus сохраняются, ресурсы устройства остаются конечными.

Настоящий child PID сохраняет обычное восстановление mirror lock после
аварии/OOM; thread с PID живого MCP здесь непригоден. Команда запуска fixed,
запрос идёт только по private IPC. Каждый процесс читает credentials/keys своим
обычным protected storage engine; они, proofs и corpus не пересылаются.
stdout/stderr не выдаются. Progress содержит только allowlisted этапы и
длительности, без текста, paths, business IDs, размеров компании и exceptions.
Plugin shell, package file ceiling и native input schema не меняются.

Проверки: real dispatcher/short waits, cancellation/deadline/EOF, recipient и
generation refusal, одноразовая выдача; отдельный synthetic child сканирует
полный corpus 320 MiB через production matcher до последнего файла, сохраняя
доступность parent event loop. Этот fixture не доказывает live encrypted sync
или неограниченную ёмкость устройства.

<a id="unfiled-response-reminders"></a>

## Очередь «Неразобранные» перед каждым ответом

Очередью владеет backend: personal placement, live ACL, сохранённые правки и
30-дневный TTL/server purge не реализуются в host. При известном проекте
агент сохраняет материалы туда сразу; temporary placement не расширяет права.

Напоминание – условный серверный/model contract в существующих ответах MCP
и `status`/turnCheck. Плагин, bundled instructions и lifecycle definitions
не меняются. Host поддерживает только прежние SessionStart/PreToolUse/SessionEnd;
UserPromptSubmit/Stop, анализ final response, JSON block и отдельной response
capability doctor нет. Контракт требует напоминать в каждом ответе, но не
обещает принудительный перехват текстового ответа без вызова инструмента.

`trelio-unfiled-context.mjs` получает exact компанию из текущего успешного
local read либо открытого Run, без сканирования папок или account-wide списка.
Existing paired session читает bounded structural endpoint
`/api/agent-workspaces/unfiled-queue?companySlug=…`: свежие ACL/scope/module,
count, URL/expiry/timeZone и `responseContext` с server instruction. Нет title,
файлов, decrypt/unlock, persisted queue, pairing/recovery или mutation replay.
Ошибки не включают raw content; advisory failure сохраняет успех исходной
операции и возвращает unavailable, без ложного count=0.

Контекст живёт отдельно от pinned authority и не кешируется в decrypted mirror.
Entry points задаёт generated `trelio-unfiled-response-policy.mjs` из backend:
poll deltas, отдельные proposal contexts/cards и прочие receipts сохраняют ABI.
При непустой очереди он требует перед каждым ответом штатный exact refresh
только этой компании, count, одну exact ссылку/expiry и выбор проекта/удаления.
При смене компании прежнее напоминание приостанавливается; однословный ответ
разбирает Workspace предыдущего вопроса, без implicit batch. Empty response
context содержит только companySlug/count, без reminder prose. Task pagination
учитывает live context до измерения полного text-only envelope.

Native `get_unfiled_workspaces` использует fresh server-selected local action.
Temporary delete после exact read требует явное решение и CAS, но не
retained reason/title; обычное удаление сохраняет обязательную причину.
Backend/native descriptions определяют исключения над generic bootstrap.
Backend/runtime source выпускается независимо от plugin release/minimum/trust.

<a id="human-codex-hook-component"></a>

## Независимые human Codex hooks


Diagnostic Codex main с пустой native definition проверяет отдельный компонент,
а не conventional файл Claude. Native installed/enabled metadata выбирает один
exact versioned cache path; полный inventory проверяет все executable bytes.
Missing, disabled, invalid requirement/component, version mismatch и unreadable
native inventory различаются; отсутствие чтения не считается отсутствием пакета.
`REVIEW_CODEX_HOOK_COMPONENT` сохраняет эти состояния, направляет к штатному
менеджеру и первому human review, не требует перезапуска по одному факту миграции.
Это read-only диагностика: нет native add, auto-enable, trust/hash copying,
обхода approval или изменения OAuth/pairing. Ready metadata не доказывает proof.

Отдельно от diagnostic/tool handlers, после записи успешного initialize,
включённый native human main выполняет автоматическую миграцию отсутствующего
компонента. Ручная команда установки companion обычному пользователю не нужна.
Legacy combined main и другие клиенты пропускаются до Codex discovery: Claude
сохраняет bundled hooks; Cursor/Antigravity и foreign roots не устанавливают
Codex-компонент даже при inherited CODEX_*.

Миграция использует общий native CLI resolver (включая Windows Desktop с narrow
PATH), официальный Git marketplace, exact immutable `hooks-vX.Y.Z`/`./plugin`,
descriptor version/inventory и прежние installer/verifier/retention. Перед add
повторно читается native installed/enabled inventory; disabled, changed, другая
версия, неизвестное чтение или неподтверждённая публикация не разрешают запись.
Исходная main shell сохраняется вокруг native mutation. Hooks/trust, OAuth,
pairing и другие клиентские настройки не редактируются runtime.

Mutable journal живёт в отдельном sibling namespace вне strict snapshot roots;
canonical key не зависит от порядка полей descriptor. Тот же private PID-owned
mutex сериализует параллельные MCP. Protected intent
записывается до native add; потерянный ответ, авария процесса и последующий
uninstall допускают только read-back, без повторной установки. Успех требует
fresh exact inventory и полной проверки bytes. Migration/snapshot не блокируют
initialize или tools/call; EOF отменяет ещё работающий native child. Недоступный
CLI/source и неизвестный исход сохраняют обычный fail-closed диагностический
маршрут; ни одно состояние не выдаёт approval/proof.

После initialize human MCP сохраняет main и verified component прежним
retention engine до EOF, в раздельных namespaces. Restore касается только ранее
проверенных exact путей и bytes; первоначальная установка отсутствующего
компонента принадлежит описанной миграции. Изменённый/выключенный компонент
не перезаписывается и не подменяется похожей версией. Main distribution version,
hook component version и pinned common shell version независимы; native
fingerprint компонента не содержит меняющиеся инструкции или версию main.
Первый переход требует native human approval нового источника. Main-only update
сохраняет это одобрение; настоящее изменение hooks/loader требует нового review.
Security minimum и отказ клиента reload не обходятся обещанием seamless update.

Regression `trelio-plugin-preservation.test.mjs` проверяет production MCP startup
с изначально отсутствующим компонентом, неблокирующую установку, concurrency,
потерянный ответ, opt-out/uninstall и чужие clients. Native fixture в
`trelio-codex-conversation.test.mjs` обновляет настоящий combined main 3.2.4 →
3.2.5, запускает ту же миграцию без предварительного companion add, проверяет
его установку и discovery всех трёх untrusted hooks. Native approval не пишется.

Native hook-discovery fixture retains only a closed failure stage, initialize/
reply-presence flags and numeric process exit/allowlisted signal. Native frames,
stderr, paths and arbitrary error prose stay discarded. A received reply followed
by the original timeout still fails; diagnostics never relax discovery, shutdown,
hook trust or no-replay requirements.

<a id="codex-plugin-preservation"></a>

## Сохранение открытых Codex-сессий при обновлении плагина

Signed runtime находится вне plugin cache, но уже загруженные клиентом команды
hooks и пути skills остаются привязаны к exact старой shell. При запуске обычного
Codex MCP после записи успешного `initialize` runtime сохраняет immutable-копию
loader-selected `TRELIO_PLUGIN_ROOT` / `TRELIO_PLUGIN_VERSION`. Snapshot не входит
в handshake или очередь tools/call и не задерживает появление инструментов.

Пока тот же MCP жив, watcher родительского marketplace и дешёвая проверка раз
в секунду замечают удаление exact каталога. Runtime восстанавливает только
заранее сохранённые bytes на прежний путь, проверяя manifest, полный SHA-256,
regular files, размеры и private storage. Новая установленная версия, config,
OAuth, pairing, hooks/trust и модель открытого чата не меняются. Это сохранение
уже используемого кода, а не установка или публикация другой версии. Проверка
не повторяет исходные business actions и не создаёт runtime proof.

Два закрытых host profile используют этот же engine: обычный plugin и
по exact loader-selected path внутри текущего `CODEX_HOME/plugins/cache` и
namespace отделён от human retention. Metadata/version/path/hash, regular-file,
size, private-storage и concurrent-publication guards остаются теми же; новый
credential store или способ выбрать другой установленный plugin не добавляется.
Dedicated distribution и её pinned common loader имеют независимые версии:
берёт distribution version только из basename exact loader-selected cache path
и проверяет её по native manifest; human environment/version equality прежняя.
проверки exact OS registration и до первого worker; каждый закрывает только свой
watcher при EOF/shutdown. Это сохраняет уже используемую shell, но не исправляет
задним числом старую регистрацию, чьи files были удалены до создания snapshot.

Source checkout, Claude и foreign Codex roots не удовлетворяют точному
Codex layout и не создают retention store. Integrity/type/permission failure
останавливает восстановление с отдельным stderr-сигналом; другая версия или
непроверенные bytes не подставляются. После EOF MCP прекращает наблюдение и
не восстанавливает удалённую установку. Внешний updater может создать короткое
окно отсутствия файлов до уведомления watcher; отсутствие proof в этом окне
сохраняет обычный fail-closed отказ, а не обход admission. Повторная очистка
cache обрабатывается тем же живым MCP без restart.

Native source remove/add может временно удалить весь marketplace parent,
на котором стоял watcher. Свежий no-follow `ENOENT` exact parent сохраняет тот
же периодический observer, без создания marketplace или повторного source add.
Инвалидированный Windows watch handle закрывается; первоначальный timer ждёт
возврата native parent и восстанавливает только свой original snapshot. Ошибки
доступа, unsafe type и повреждение копии остаются terminal. EOF останавливает
оба observer-а; отсутствие parent не разрешает выбирать другую версию.

Windows cleanup может оставить regular version directory без единого child.
Watcher распознаёт этот exact случай как in-place prune. После проверки полной
retained-копии публикация удаляет только положительно пустой nonsymlink root
через nonrecursive `rmdir`, затем выполняет прежний atomic rename. Конкурентно
появившийся файл запрещает удаление; nonempty/changed tree не объединяется со
snapshot, реальный permission failure остаётся terminal. Immutable receipt,
native plugin inventory и hook trust не переписываются.


Если failed candidate уже владеет живым supervisor, его watcher сохраняет этот
код до обычного завершения процесса. Откат сначала выбирает exact previous
version/full digest из защищённого journal и SAME retained-code verifier в той
же native cache family. Разрешён только этот проверенный предыдущий snapshot,
без выбора соседней версии, удаления живого кода или изменения hook dependency.
Если уже удалён exact loader текущего parent и этот caller совпадает с
защищённой previous version, сначала проверяются cache family, полная старая
квитанция, immutable snapshot и прежний hook component. Только положительное
отсутствие самого root допускает его обычное восстановление перед проверкой
manifest. Missing файл внутри существующего root, другой/newer caller,
неверная квитанция или чужой HOME не получают это восстановление. Native
inventory при этом честно продолжает показывать новую установленную версию;
сохранение старого loader не считается downgrade или активацией.

Обычный idle health уже работающего нового facade может восстановить такой
OLD bootstrap для существующего parent, который ещё не умеет исправлять потерю
своего пути. Только `rolling_back` с original previous/full-target receipts,
явный update opt-in, SAME coordinator/setup locks и свежий native RUNNING exact
registered action допускают этот code-only publisher. Native old path служит
только comparator; полная сохранённая копия, cache family и прежний hook component
проверяются до наблюдения, а target/identity/pass — ещё раз до publication.
Stopped/queued/foreign/unknown registration, changed/partial root и uncertain
installer intent сохраняют отказ. Health не вызывает GUI/start/retarget и не
переписывает journals/latches/trust. После возврата старого loader только
исходный daemon продолжает свой обычный подписанный tick. Новый публичный
инструмент, model turn, task/Run или второй scheduler не создаётся.
Далее bounded `rollback_closing` закрывает только известную GUI generation через
прежний native graceful-close и сохраняет неизвестный результат. Фаза
`rollback_retargeting` передаёт SAME зарегистрированную задачу проверенному old
loader. Лишь следующий parent выполняет native downgrade; старый parent и GUI
MCP уже завершили свои watchers. Если parent уже использовал previous version,
тот же close fence всё равно исключает живой MCP неудачной версии. Новая GUI
generation не закрывается повторно; lost handoff наблюдается через штатный CAS.
До успешного native read-back версия не объявляется установленной/готовой.

Protected updater journal может передать exact version/full historical digest
в native inventory. Только соответствующий immutable retained snapshot и эта
же проверка позволяют сопоставить свежий clone с исходной квитанцией;
`observedTreeSha256` отдельно отражает физические bytes. Другая версия, снимок,
изменённый HEAD/config/code или неполное чтение не принимаются. Старые schema-v1
квитанции, Git metadata, hooks trust и journal hashes не переписываются.

Git-backed native cache может менять `.git/index` и `.git/logs/**` после
снимка. Уже существующая установка допускает только такие различия внутри
настоящего root `.git` directory при полном совпадении всех остальных bytes.
Git config/hooks/refs и loose objects остаются строгими bytes. Оба дерева проходят прежние
bounds/type/symlink проверки; gitdir file не получает
исключение. Это in-place read-back: runtime не восстанавливает Git metadata и
не читает её как команды. Полный digest сохранённого schema-v1 snapshot остаётся
обязательным, его metadata/hash не переписываются. Отдельный ephemeral payload
digest не заменяет updater journal, native trust или проверку сохранённой копии.
Changed hook/loader/manifest/instructions и повреждённый snapshot по-прежнему
останавливают maintenance до marketplace mutation. Regression использует real
Git clone для обоих profiles, проверяет index/reflog и сохранение старого receipt.

Native Git также может перепаковать неизменённые objects: физические bytes
`objects/pack/pack-<SHA1>.pack|idx|rev` тогда отличаются. Только этот контейнерный
формат допускает отдельную semantic-проверку при полном совпадении остальных
bytes. Тот же verified Git за общий срок 60 секунд читает все объекты обоих
деревьев, включая unreachable. Собственный temporary bare reader задаёт config/refs;
исходный config, inherited Git variables, alternates, replacements, lazy fetch,
hooks и сеть не используются. Bounded binary framing проверяется локально,
каждый Git SHA-1 ID независимо пересчитывается, затем сравнивается SHA-256
содержимого каждого объекта. Добавленный/изменённый/повреждённый объект запрещает
восстановление. После чтения оба полных дерева проверяются повторно; raw object
bytes не сохраняются и не выдаются в errors/logs. Это проверка существующего
кода без repack/checkout/cache cleanup, перезаписи receipt или native trust.
Real Git fixtures проверяют эквивалентный repack, добавленный unreachable pack
и повреждение pack, сохраняя исходные config/ref/payload negative cases.

Обязательная regression `tests/trelio-plugin-preservation.test.mjs` запускает
production `runStdioHost`, удаляет старую shell внешним действием, создаёт новую,
проверяет старые skill bytes и исполняет прежний hook на том же соединении.
Отдельно проверяются медленный snapshot вне handshake, повреждённая копия,
не-Codex root и прекращение восстановления после закрытия транспорта.
exact старую shell внешним действием и исполняет прежний восстановленный hook;
новая версия, human profile и trust/config остаются независимыми.
Конкурентный directory rename на Windows может дать `EPERM` вместо `EEXIST`:
такой результат принимается только после независимой проверки exact уже
опубликованной копии. При отсутствующем/другом destination исходный permission
failure сохраняется; ACL и повтор rename ради его обхода не меняются.
Если exact destination сначала подтверждён как обычный каталог, а затем исчезает
при проверке, это отдельная наблюдаемая очистка кэша: живой observer проверяет
тот же путь на следующем событии. Одного отсутствующего destination после
`EPERM` для такого вывода недостаточно.

## Запуск локального bridge

Для списка «Работа с агентом» личные клиенты одного системного профиля
используют общий owner-private случайный seed в корне настроек bridge.
Ключ группировки привязан к origin. Изолированные credentials клиентов не
переиспользуются. Новая версия backend объявляет поддержку в compatibility;
каждый существующий bridge сообщает имя компьютера и ключ от своего имени.
macOS использует ComputerName, Linux – pretty hostname при наличии, Windows –
имя устройства. Ошибка чтения имени допускает системный hostname, а сбой
отчёта оставляет bridge работоспособным и не требует повторной привязки.


Local MCP facade запускает bundled bridge через текущий `process.execPath` и
точный entrypoint загруженного плагина. Для Run-bound action с exact
`runIdentity={workspaceId,runId}` runtime находит root в owner-private registry,
повторно сверяет origin и запускает дочерний процесс из его `workspace/`;
переданный `workingDirectory` остаётся только подсказкой при нескольких копиях
того же exact Run. Старые action без identity по-прежнему требуют явный
проверенный `workingDirectory`, для `open` агент передаёт выбранную клиентом binding папку в optional
`workingDirectory`, сохраняя остальные returned arguments. Это placement hint,
не Run identity; глобальная текущая папка MCP не сохраняется. Остальные операции
используют корень загруженного плагина. Удалённый после обновления `cwd` долгоживущего host-процесса
не наследуется; `cwd` самого host не меняется.

Сравнения локальных путей Run, read-only inspection, recovery, onboarding и
временных Workspace-файлов используют правила платформы: Windows допускает
разный регистр букв в записи одного каталога. Проверка дочернего пути требует
точной границы каталога и не принимает соседний префикс либо другой диск.

Перед Codex MCP initialize runtime выполняет узкую миграцию пользовательского
`config.toml`: exact legacy server `trelio-mcp`, созданный прежним setup-flow,
удаляется вместе со всеми дочерними таблицами. Имя принадлежит Trelio, поэтому
миграция не сверяет старую command/path fingerprint и не требует отдельного
подтверждения. Похожие имена и все остальные настройки остаются byte-for-byte;
запись проходит через bounded UTF-8 parser, optimistic read-back и atomic
replacement. После реального удаления текущий local MCP process сохраняет
`restartRequired` в initialize/doctor: уже построенный клиентом tool catalog
может всё ещё содержать `mcp__trelio_mcp__*`, и только полный restart исключает
этот namespace. Ошибка безопасной записи не скрывается статусом ready, а
возвращает exact manual fallback `codex mcp remove trelio-mcp`. Claude-host эту
Codex-миграцию не выполняет. Native Antigravity root `plugin.json` также
исключает эту миграцию до чтения config, даже при inherited `CODEX_*`.
Проверяется только exact loader-selected root, без чтения client OAuth stores.
Штатные `trelio` и `trelio-remote-skills`, hook
matcher и direct-routing confirmation flow не меняются.

Loader передаёт shell-версию отдельно в `TRELIO_PLUGIN_VERSION`, а версию
подписанного runtime – в `TRELIO_HOST_RUNTIME_VERSION`. Doctor сравнивает Codex
и Claude manifests именно с shell-версией; внутренний fallback bridge ABI не
используется. Production entrypoint до запуска `bridge`, `hook` или `mcp`
требует обе точные стабильные версии; отсутствие identity не превращается в
ложный manifest mismatch. Прямой source-tree запуск имеет явную development
identity `0.0.0`, которая не выдаётся за опубликованный plugin или runtime.
`bridge doctor --json` и локальный `diagnose_trelio_installation` возвращают
`hostRuntime.loadedVersion` из identity выполняющего их runtime-процесса.
Это версия текущего процесса, а не версия возможного последующего обновления
в cache. `runtimeSessions` по-прежнему содержит только счётчики: сохранённая
hook-сессия может пережить смену runtime и не закрепляет его версию.

Идентичность инструментов и ожидаемый matcher задаются одним модулем
`trelio-hook-tool-identity.mjs`. Он поддерживает direct, plugin-qualified и
legacy-separated формы точных серверов Trelio, не допускает чужие namespaces
по совпадению подстроки и сохраняет прежний matcher stable shell. Для local
`route=action` имя подписываемого метода берётся только из
`parameters.nativeTool`. Некорректный envelope, конфликт полей имени или
невалидный native method дают `TRELIO_HOOK_TOOL_IDENTITY_INVALID` и JSON deny
до регистрации и отправки. Чужие инструменты и discovery/recovery остаются
в прежнем контуре; proposal/workspace templates могут законно не иметь
`nativeTool`, поскольку не пересылают proof в native action.

Doctor и `diagnose_trelio_installation` возвращают `plugin.hooks.toolRouting`
(в локальном MCP – внутри `local`): это статическая проверка matcher/parser,
а не подтверждение запуска hook. В Codex 0.160.0 `ToolName::Display` склеивает
namespace и method для журнала, тогда как `McpHandler::hook_tool_name`
собирает отдельное canonical имя через `__`. Диагностика сохраняет оба примера
и не объявляет mismatch по dispatch display. После `reason=missing` при уже
подтверждённом trust требуется current-chat проверка owning App Server,
загруженного определения и его trust, effective hooks/managed-only policy и
событий PreToolUse. Версия CLI из PATH и отсутствие доступного события не
доказывают причину; недоступное состояние остаётся unknown. Doctor не читает
credential/log store клиента, не меняет config/trust и не создаёт proof.

Локальный MCP дополнительно читает только пользовательский config Codex
(обычный UTF-8 файл до 1 MiB) и возвращает `codexHookSettings` с
`scope=user_config_on_disk`, `effectiveState=unknown`. Читаются точные ключи
published plugin `trelio-agent-workspaces@trelio-plugins`, `hooks/hooks.json`
и handler `0:0` для SessionStart/PreToolUse/SessionEnd; похожие имена,
profiles и другие слои не сливаются. `enabled` и `trustedHashPresent` независимы;
отсутствующий enabled остаётся null, unsupported/unavailable не означают false.
Сохранённое отключение общего hooks или PreToolUse даёт отдельное предупреждение
с ручной проверкой именно этого hook, перезапуском и одним protected read.
Чтение не выдаёт paths, значения hashes, credentials и прочий config и не
включает hooks автоматически. Только текущий клиент подтверждает применённые
настройки и доверие загруженному определению.

Hook принимает только непустой JSON с поддерживаемым `hook_event_name`.
Пустой stdin или неизвестное событие завершаются блокирующим кодом `2` и
`TRELIO_RUNTIME_HOOK_FAILED`: успешный выход без `updatedInput` для защищённого
`PreToolUse` оставил бы MCP-вызов без proof и скрыл бы локальную причину.

Для Codex запись model/effort берётся из ближайшего `turn_context` exact
transcript. Обратный поиск блоками по 256 KiB занимает до 30 секунд,
размер одной собираемой строки ограничен 2 MiB. Общая длина хода не создаёт tail cutoff.
Oversized non-context записи пропускаются только по известному внешнему
заголовку Codex; неизвестный заголовок, oversized/повреждённый context и
изменение снимка возвращают отсутствующее evidence. Парсер не ищет более старую
запись effort и не берёт значение из tool input или настроек. Admission recovery
отдельно сохраняет ранее известный снимок той же модели. Общий hook deadline
и серверная policy сохраняются. `EFFORT_REQUIRED`
означает отсутствие effort, `EFFORT_TOO_LOW` — наблюдаемый уровень ниже порога.
Локальный MCP Claude Code до 30 секунд ждёт появления записи `tool_use`
с точным ID вызова в журнале своей сессии. Отмена прерывает ожидание.

<a id="runtime-proof-preparation"></a>

### Приватные задачи

Сервер выбирает защищённое продолжение для создания приватной задачи и её
точного чтения. Создание отправляет подписанный payload вместе с самой задачей:
общий загрузчик содержимого не участвует. Локальный ключ даёт стабильный
идентификатор шифротекста для одинакового запроса владельца. Изменение содержимого
меняет идентификатор, поэтому тот же ключ повтора не создаёт другую задачу.
При загрузке шифротекста контрольной точки, отмены или производных материалов
bridge передаёт точный `runId`. При восстановлении ревизии передаёт
`workspaceId`. Сервер применяет ACL задачи к этому payload.

<a id="encrypted-draft-replacement"></a>

### Замена зашифрованного черновика

При создании задачи или подзадачи и поддержанных правках задачи, чек-листа
или контакта первая локальная проверка уже загружает защищённый текст.
Для замены показанного черновика передайте прежний `clientRequestId` и UUID
заменяемой версии в `previousRevision`. Повторите оба значения без изменений
при записи с токеном и при восстановлении результата. Для следующей правки
берут `revision` вновь подготовленной версии.

Runtime адресует данные каждой замены по методу, ключу операции, прежней
ревизии, назначению и пути поля. Это сохраняет исходный текст, включая
вложенные пункты. При совпадении адреса загрузчик принимает только те же
значения после расшифровки. Сервер проверяет версию и решение при записи.
Без `previousRevision` и для остальных методов адреса остаются прежними.

### Proof после долгой подготовки local action

PreToolUse для `continue_trelio_local_action(route=action)` записывает owner-private
индекс runtime ID → basename runtime state, origin и исходный expiry. Индекс не
содержит ключа, observation, аргументов или company content и сам не даёт права
подписывать. Host до provider/mirror/file подготовки читает оба файла через
обычный private reader, сверяет exact origin/session/expiry и проверяет свежесть
и Ed25519-подпись входного proof для exact nativeTool. Inherited chat ID не
используется. Изменённый метод, неверная подпись и уже старый proof не получают
продолжения. Старый hook без индекса сохраняет прежний backend validation path.

Проверенный ключ остаётся только внутри этого invocation. Непосредственно перед
POST host обновляет timestamp и подпись, сохраняя исходные runtimeSessionId и
nonce. Серверный TTL proof остаётся 120 секунд, clock skew – 30; TTL runtime
session не продлевается. Все варианты envelope суммарно могут потребить один
nonce только один раз. Подготовка ограничена 660 секундами; истечение исходной
session остаётся terminal. После успеха, ошибки и отмены signer закрывается;
SessionEnd/clear и bounded stale-state cleanup удаляют companion index. Новый
model/effort snapshot не подменяет observation уже начатого вызова. Сервер перед
действием заново проверяет session, bridge/source grant, policy, scopes и ACL.

Backend для local action проверяет proof до domain callback. Только структурированный
`TRELIO_RUNTIME_HOOK_REQUIRED`, `reason=expired`, `expiredCause=proof_age` и
`beforeDispatch=true` разрешает один автоматический повтор того же подготовленного
POST со свежей подписью и прежним nonce. Ciphertext/file preparation не повторяется.
Transport/5xx, неоднозначная запись, replay, invalid, clock skew, session/bridge/grant
expiry либо legacy refusal без beforeDispatch не запускают retry или auth recovery.
Error diagnostics содержат только закрытую причину, optional proofAgeMs и факт
pre-dispatch; keys/proofs/IDs/аргументы в ответ и telemetry не попадают.

Простой возраст proof внутри подготовки устраняется runtime и не требует решения
пользователя или остановки агента. Unknown/небезопасный отказ сохраняет обычный gate.
Regression проходит настоящий PreToolUse/private filesystem, подготовку 245 секунд
на управляемых часах, Ed25519 verification, сохранение nonce/TTL и negative cases;
backend отдельно проверяет PostgreSQL replay fence для обновлённого timestamp.

<a id="runtime-configuration-refresh"></a>

### Переключение модели и effort в текущем чате

SessionStart сохраняет pending evidence; первая регистрация предпочитает
целое текущее observation. Перед последующими protected calls hook сравнивает
model/effort с принятым snapshot. При изменении создаёт новый key/snapshot через
`POST /api/agent-workspaces/runtime-policy/sessions/:id/refresh`, только если
backend объявил `runtimeRefreshSupported: true`. Снимок не мутирует предыдущие
Run/skill bindings и не продлевает общий expiry. Новый вызов проходит обычную
company policy, включая model deny, insufficient и первый unknown effort.
Effort из transcript другой модели либо другого известного turn ID не подходит.

Если текущий effort отсутствует, но у сохранённого снимка той же модели он был
известен, hook оставляет этот snapshot и исходный expiry. Backend заново проверяет
его по текущей company policy: прежде недостаточный effort не становится
разрешённым, revocation и policy change не обходятся. Для другой модели и первого
unknown значение не заимствуется. Сбой текущего чтения записывается один раз на
hook как `losses.effort_observation_unavailable`, вместе с настоящим outcome
hook. Это потеря наблюдения, а не отказ пользовательской операции. Журнал
не содержит model/effort, IDs, transcript, пути, аргументы или proof; его штатно
доставляет MCP reporter. Сбой диагностики не меняет допуск.

Private state lock сериализует parallel hooks. Pending successor key и
observation записываются в защищённое состояние до HTTP; потерянный ответ
повторяется с тем же key, без нового snapshot. После подтверждения проверяются
capability, observation и непродлённый expiry, затем атомарно сохраняется новый
active state. Старое состояние и instruction boundary сохраняются при ошибке.
Все network/private stages используют исходный общий hook deadline.

При каждом новом защищённом вызове рантайм сверяет отпечаток текущего
парного credential с отпечатком принятой сессии чата. Отпечаток вычисляется
из credential, которым штатная регистрация действительно прошла. Он хранится
только в закрытом локальном состоянии и не передаётся по сети. При совпадении
и прежних настройках модели регистрационный запрос не нужен. При смене
привязки общий механизм для хуков и прямого MCP регистрирует новый снимок с
актуальным наблюдением, новым ключом и обычным сроком действия. Перенос
наблюдения, контекста доставки инструкций и незавершённого refresh между
привязками запрещён. Потерянный ответ регистрации второй привязки повторяется
с тем же ключом этой привязки. Рантайм завершает регистрацию до отправки
исходного защищённого вызова.

Старое локальное состояние без отпечатка проверяется через обычный refresh с
тем же public key. Прежние ID и expiry должны совпасть. Если сервер для того же
владельца, чата, маршрута и ключа подтвердил `409 RUNTIME_SESSION_BRIDGE_CHANGED`,
рантайм регистрирует новую сессию через проверенную текущую привязку. Для
старого сервера только 404 отсутствующего refresh разрешает старому hook
сохранить прежнее поведение при той же привязке без продления срока.
Произвольный отказ auth, policy или транспортный сбой не подтверждает смену
привязки. Ранее согласованный refresh после rollback остаётся обязательным.
Сервер выпускается раньше рантайма. Plugin shell, hook definition и proof
envelope сохраняют совместимость. SessionEnd удаляет локальный key и завершает
снимки exact client chat для этой привязки на сервере.

Локальная регистрация укладывается в [общий срок hook](#восстановление-подписанного-рантайма).
Все попытки захвата блокировки делят 45 секунд. Устаревшей считается
блокировка старше 150 секунд. С первого обращения к сети все HTTP-попытки
регистрации делят 30 секунд. Ни один из этих этапов не продлевает срок hook.

Windows hook и отдельная bridge-команда запускают один подписанный native Win32 helper
на anonymous stdin/stdout для ACL и DPAPI: каждая операция заново читает и проверяет
current-user-only DACL/owner по тому же handle, без cache результата. Exact package path и ACL paths
передаются в extended absolute Windows form для длинных профилей/cache;
короткая копия executable вне проверенного package не создаётся. Worker закрывается при
выходе. На запуск worker отведено до 30 секунд. После readiness каждая
операция получает до 30 секунд в пределах общего срока hook. DPAPI не запускает
PowerShell/CLR: CurrentUser, origin-bound entropy и проверочный unprotect
сохранены, совместимость ciphertext проверяется в обоих направлениях.
Native helper собирается hosted MSVC для x64/ia32/arm64 и доставляется внутри
проверяемого package; на устройстве нет компиляции или fallback на shell.
ACL читается и записывается по handle, конечный reparse point отклоняется,
owner SID и ровно одна protected full-control ACE проверяются до успеха.
Только точное совпадение свежего descriptor с этой политикой позволяет не делать
SetSecurityInfo: повторная запись inheritable directory DACL обходит детей и
превращает последовательную запись растущего кэша в квадратичную работу. SID,
тип/размер/flags/mask ACE, protection и file/directory kind сохраняют прежние
строгие проверки. Любое отличие проходит прежний repair и новый read-back; ошибка
чтения не является private success. Проверка родителя не подтверждает права детей:
каждый последующий file read/write проверяет свой exact объект заново.
Секретные bytes проходят только через anonymous pipes, buffers очищаются,
ошибки не содержат child output. Результаты ACL и credentials не кешируются. Внутренний отказ сохраняет JSON deny и освобождает registration lock
до клиентского timeout; pending observation и прежние credentials сохраняются
для следующего вызова в той же сессии. Plugin shell/approved definition не меняются.

Проверка Windows DACL читает правила сразу как `SecurityIdentifier`, включая
explicit и inherited записи, без name-resolving PowerShell `Access`. Ошибка
чтения private runtime state сохраняется: ACL/I/O/deadline не считаются
отсутствием файла и не инициируют повторную регистрацию. JSON ограничен 64 KiB;
после захвата lock registered/pending разбираются из одного свежего снимка.
Тайм-аут сообщает только закрытые stage/operation/timeout. Worker передаёт
value-free фазы owner/DACL, которые не продлевают срок; неизвестная фаза
отклоняется. Подробный диагностический контракт —
[ошибки lifecycle hooks](../README.md#ошибки-lifecycle-hooks).

HTTP transport, Agent Skill admission и MCP server metadata используют
runtime-версию, а plugin compatibility, Codex retention и Run `clientVersion` –
shell-версию. Локальная Run/inspection metadata сохраняет оба поля:
`pluginVersion` и `hostRuntimeVersion`.

### Signed skill resolution


### Native Codex bridge session

В Windows процессы native MCP могут получить разные `LOCALAPPDATA`. При
подготовке подтверждённого сеанса удалённый MCP сохраняет ссылку на каталог
его подключения в owner-only индексе профиля Windows. Ключ индекса учитывает
origin, фактический UUID чата Codex и runtime session ID. Срок записи берётся
из исходного сеанса. Локальный MCP применяет это правило ко всем продолжениям
с runtime session ID, в том числе к открытию папки для записи, восстановлению
зашифрованной версии и запуску подписанного навыка.

Один вызов открывает исходную запись DPAPI и использует её подключение до
завершения. Вложенные bridge-процессы получают непрозрачный ключ индекса.
Проверка принадлежности сеанса, доступ к объекту и fencing остаются у сервера.
Данные для stdin, рабочие папки, локальные аккаунты и состояние браузера
используют свои текущие маршруты.

### Название чата в системном запросе Agent Skill

После успешного admission текущий PreToolUse сохраняет private companion
`runtime-chat-bindings`: только Codex UUID из exact hook session, runtime session
UUID, canonical origin и исходный expiry. Titles, transcript, signing key и proof
в него не входят. Companion использует прежние owner-only read/write primitives;
неизменная запись не переписывается, конфликт не исправляется угадыванием.
Первый hook нового runtime дополняет прежнюю зарегистрированную сессию без
ротации модели/ключа или продления TTL. Cleanup expired session и SessionEnd
удаляют её exact companion; оставшийся после crash snapshot после expiry не читается.

Каждый `skill run` с runtime session, включая admission cache hit, читает только
её exact companion с пределом 1 KiB и проверяет origin/ID/expiry. Чтение не
сканирует другие чаты и не открывает transcript/private signing state. Host
заменяет inherited `CODEX_THREAD_ID` этим UUID, включая Codex UUIDv7; при
недоступном companion убирает stale ID. Persistent MCP не обязан наследовать
текущий ID из environment. Сам provider читает exact название локальным App
Server и передаёт его native UI через private stdin по собственному контракту.
Companion является только контекстом подписи, не admission/ACL или правом входа.
Optional failure не меняет proof и сохраняет нейтральный provider prompt.

Если `fetch` завершается до HTTP-ответа, bridge передаёт в CLI и local MCP
типизированный `TRELIO_BRIDGE_TRANSPORT_FAILED` с фазой
`bridge_compatibility` либо `api_request` и allowlisted низкоуровневым
`causeCode` (`UNKNOWN`, когда кода нет). Сырой `cause`, URL, токен и proxy-текст
в diagnostic payload не попадают. HTTP 401/403/5xx остаются отдельными
`TrelioApiError`, отмена запроса сохраняет свой исходный сигнал. Local MCP
сохраняет фазу и код без автоматического повтора неоднозначной Agent Skill
или Workspace mutation; видимое `fetch failed` само по себе не доказывает
10-секундный timeout или потерянный process descriptor.

Codex MCP сообщает `TRELIO_RUNTIME_OBSERVATION_REQUIRED`, если в защищённом
вызове не было наблюдения. Остальные отказы допуска отображаются как
`TRELIO_RUNTIME_ADMISSION_REJECTED` с исходным `reason` и доступной причиной
истечения. `TRELIO_RUNTIME_HOOK_REQUIRED` сохраняется на сервере и в метриках
ради совместимости. Hooks проверяются по подтверждённому маршруту с хуками.

### OAuth в Claude, Cursor и Antigravity

Подписанный entrypoint принимает закрытый профиль `mcp --desktop-oauth`
для `claude-code`, `cursor` или `antigravity`. Штатный сервер `trelio`
выдаёт `trelio_connect` до входа. Он использует общий browser opener, один
S256 callback и собственную ячейку OS vault, затем обновляет каталог той же
сессии. Профиль выбирает shell, не аргумент MCP. Vendor OAuth stores сохраняются.

Claude использует прежний hook-гейт: подписанный PreToolUse proof проходит
в неизменный метод backend под тем же namespace. Bootstrap-вызовы входа и
проверки каталога не создают proof. Refusal от backend остаётся исходным.
Cursor и Antigravity используют свои loopback public IDs с прежней компанией
политикой; model-authored proof отбрасывается. Tool schemas, ресурсы MCP Apps
и backend approvals остаются на исходном сервере. Для клиента с form
elicitation host передаёт не более одной формы на вызов через исходный SSE
tool stream. Ответ возвращается на исходную MCP session без повтора tool call.
URL-формы и запросы credentials не пересылаются.

При согласованной форме для решения по существующей задаче сервер ждёт
ответ до пяти минут. Runtime отводит шесть минут всему вызову с учётом
подготовки и передачи. Один срок действует с начала вызова, включая
восстановление сессии. HTTP-запрос не прерывает поток через минуту.
Явная отмена клиента действует сразу. Если согласован MCP App, он имеет
приоритет. Для App и текстовой выдачи карточки остаётся одна минута.
Истечение срока не означает отказа человека и не запускает повторную запись.

Старые HTTP registrations
продолжают работать со своими OAuth grants.

Rollout: сначала совместимый backend и подписанный runtime, затем shell с
новой регистрацией. Автотесты браузерной передачи/loopback используют
локальные фикстуры. Отдельный smoke в установленных приложениях подтверждает
открытие браузера и повторное чтение без повторной авторизации.

<a id="generic-stdio-mcp"></a>

### Подключение стороннего клиента по stdio

Используйте [официальный загрузчик](https://github.com/trelio-ru/agent-workspaces) с совместимым подписанным рантаймом. Нужны Node.js 22+ и Git 2.28+. Запускайте оба сервера на компьютере, где агент работает с файлами. Пример формата `mcpServers` для клиентов, которые принимают JSON:

```json
{
  "mcpServers": {
    "fippo": {
      "command": "node",
      "env": { "FIPPO_MCP_NAMES": "1" },
      "args": ["/path/to/scripts/trelio-host-runtime-loader.mjs", "mcp", "--generic", "remote"]
    },
    "fippo-remote-skills": {
      "command": "node",
      "env": { "FIPPO_MCP_NAMES": "1" },
      "args": ["/path/to/scripts/trelio-host-runtime-loader.mjs", "mcp", "--generic", "local"]
    }
  }
}
```

Укажите абсолютный путь к загрузчику. Если приложение запускается без системного PATH, укажите и абсолютный путь к Node.js. Для OAuth используется браузер и защищённое хранилище ОС. На Linux требуется работающий Secret Service и `secret-tool`. После загрузки серверов вызовите `fippo_connect` и подтвердите доступ в браузере. Для первой операции с рабочими файлами рантайм выдаёт заявку на привязку устройства. Подтвердите её через `approve_agent_workspace_bridge_pairing` и повторите исходную операцию.


Новые подключения получают единый словарь Fippo при инициализации,
в списке инструментов, при диагностике и восстановлении.
Для новых установок публичный загрузчик выбирает каталог Fippo, имена
инструментов и URI карточек `ui://fippo/`. Установленный профиль и старые
карточки сохраняют прежние идентификаторы. При каждом [запросе прав](#codex-stdio-oauth)
используется регистрация Fippo. В уже привязанной папке обновляется существующий
блок без второго маркера или второго расширения Мультитула. Встроенная проверка
контекста доступна и без файлов плагина. Короткий вызов диагностики Kimi
`diag` и полное имя возвращают одинаковые подсказки. Имена в аргументах
продолжения, кодах ошибок и карточках остаются частью исходного протокола.

Для ранее настроенной пары сохраните старые имена и конфигурацию без переменной `FIPPO_MCP_NAMES`. Команда входа в таком профиле — `trelio_connect`.

Обе регистрации используют отдельный общий локальный профиль `generic`. Подписанный entrypoint задаёт его перед запуском процесса. Удалённая часть регистрирует обычного OAuth-клиента и хранит его сессию в собственной ячейке. Локальная часть использует собственную привязку устройства и штатные действия для файлов, Agent Run и шифрованного содержания. Для шифрованной компании действуют обычные права доступа устройства к ключу. OAuth и ACL проверяются сервером. В компаниях со строгой политикой действует проверка допуска. Этот профиль не подтверждает модель и уровень рассуждений.

### Системное открытие браузера

`openBrowser` на Windows запускает exact системный Windows PowerShell без profile
и без command shell. `EncodedCommand` содержит только фиксированный код,
который читает UTF-8 URI из анонимного stdin и вызывает
`ProcessStartInfo` с `UseShellExecute=true`. Query (`&`, `+`, `=`, percent-encoding)
и fragment передаются как данные, без `cmd /c start`, интерполяции в script,
environment либо temporary file. Вход ограничен 32 768 UTF-16 code units;
пустая строка, NUL, CR и LF отклоняются до запуска. Stderr подавляется;
stdout допускает только фиксированный numeric marker `TRELIO_BROWSER_OPEN_ERROR`
в пределах 128 bytes. Raw process/stdin errors не сохраняются в diagnostic
или `cause`. Диагностика содержит закрытый `stage`, errno `causeCode`, numeric
`exitCode`/`nativeCode` и известный `signal`. Отказ `ShellExecute` с native code 5
означает отказ ОС; он сам по себе не доказывает блокировку sandbox Codex.

Opener ждёт exit `0` своего helper, а не только `spawn` или завершение stdin.
Ненулевой exit, ошибка запуска/передачи и 30-секундный timeout дают
`BROWSER_OPEN_FAILED`. Timeout и отмена останавливают только helper;
предварительная отмена не запускает его. macOS сохраняет `/usr/bin/open`
и выбор application, Linux – `xdg-open`.

Передача URI не означает завершение OAuth. Отдельный callback слушает только
exact IPv4 loopback, проверяет host, path, единственный state и issuer,
сохраняет PKCE S256 и 10-минутный предел от начала OAuth-попытки, включая
metadata/registration, OS handoff и ручной переход. Повторная проверка этот
срок не продлевает. Подтверждение может прийти раньше завершения OS helper;
тогда callback выигрывает, helper останавливается и устаревшая ссылка не выдаётся.

<a id="codex-stdio-oauth"></a>

Во всех встроенных клиентах первый вход, расширение прав и повторное
согласие после истечения срока проходят через `https://fippo.to`. Клиент
читает `/.well-known/oauth-protected-resource` без суффикса, выбирает
регистрацию своего профиля Fippo или регистрируется через DCR. Адрес
браузера и запасная ссылка относятся к одной попытке с PKCE.

Чаты одного профиля сначала проверяют системную запись для `https://fippo.to/mcp`.
Если её нет, действует прежняя запись для `https://trelio.ru/mcp`.
Каждый токен отправляется только своему ресурсу. Пока браузер открыт,
чтения продолжаются по текущему подключению. До записи нового токена
клиент открывает с ним сессию и проверяет запрошенное расширение прав.
Отмена, тайм-аут и неполное согласие сохраняют текущий доступ, включая
пилотную запись на том же ресурсе. После подтверждения запись Fippo
получает приоритет во всех чатах. Исходная запись остаётся у прежних версий.
Эти правила относятся к Fippo. Внешние серверы навыков используют собственный OAuth.

Каждая MCP-сессия остаётся привязана к токену своего `initialize`.
Если другой процесс сменил токен, клиент открывает новую сессию перед первой
командой с этим токеном. Уже отправленная команда автоматически не повторяется.

При одновременном входе только один процесс открывает браузер. Остальные ждут
освобождения блокировки профиля Fippo и перечитывают системное хранилище. При
`MCP_REAUTHORIZATION_REQUIRED` или Bearer `insufficient_scope` клиент сверяет
запрошенные права с `get_my_context` на новой сессии до ответа `connected:true`.
При неполном доступе ошибка `REMOTE_MCP_OAUTH_SCOPE_MISMATCH` перечисляет
недостающие права. Ответ HTTP 403 без запроса прав даёт
`REMOTE_MCP_ACCESS_DENIED`. Повторять вход в этих случаях автоматически нельзя.

В Codex соединение с локальным процессом использует stdio. Если Fippo требует
дополнительных прав, процесс сохраняет запрос для текущего подключения.
Наружу он возвращает ошибку и инструкцию вызвать `trelio_connect` или
`fippo_connect` с `reauthorize=true` в зависимости от профиля. После согласия
в браузере агент может один раз повторить исходный вызов.

Для этого отказа процесс исключает `_meta["mcp/www_authenticate"]` и подсказки
входа по HTTP из ответа Codex. Иначе приложение предлагает кнопку Reconnect,
которая требует Streamable HTTP. Остальные метаданные сохраняются. Если схема
инструмента описывает только успех, ошибка остаётся текстовой. Другие клиенты
продолжают получать исходный запрос авторизации.

В shared native connection (`fippo_connect`, ранее `trelio_connect`, в Codex, Kimi Work, MultiTool и
DeepSeek Harness) ошибка opener возвращает обычный успешный tool result с
`connected:false`, `status:awaiting_authorization`, `authorizationUrl`,
`expiresAt` (UTC ISO), безопасной диагностикой `browser` и дальнейшим действием.
Агент показывает пользователю временную ссылку и срок; браузер должен работать
на том же компьютере, где слушает loopback. Этот fallback не требует App,
elicitation или специальной возможности клиента. Только start URL со state и
PKCE challenge разрешён в ответе инструмента; verifier, callback URL с code и
tokens остаются внутри runtime/OS vault, вне ответа, логов и diagnostic.
Не сохранять start URL отдельно в файлы или настройки.

Ответ инструмента не закрывает listener: runtime продолжает token exchange,
сохранение и read-back OS vault и MCP negotiation. После callback статус
`confirming_authorization` убирает использованную ссылку. Следующий
`trelio_connect` возвращает состояние той же попытки, в том числе при повторном
`reauthorize=true`; новая попытка не стартует параллельно. `connected:true`
допустим только после vault read-back и MCP negotiation; адаптер проверяет
каталог перед уведомлением `tools/list_changed`. Это не доказательство
protected read или сохранения business-данных.

Код `REMOTE_MCP_OAUTH_TIMEOUT` сохраняется для совместимости. Штатный
`trelio_connect` возвращает этап и дальнейшее действие. При `metadata`
страница входа ещё не открывалась и чтение настроек можно повторить один раз.
`client_registration` не разрешает повтор сетевой записи с неизвестным результатом.
При `browser_confirmation` срок истёк без подтверждения, можно предложить
новую попытку. При `token_exchange` подтверждение из браузера было получено.
Агент проверяет действующий доступ безопасным чтением в том же чате и
продолжает при успехе. Код обмена не повторяется. При отказе возвращается
`REMOTE_MCP_OAUTH_REJECTED`. Terminal outcome
выдаётся при следующей проверке до разрешения нового входа. Отмена активного
вызова до manual handoff отменяет OAuth; после возврата ссылки попыткой владеет
host. EOF/закрытие native adapter отменяет и очищает её. Listener и timer
очищаются при завершении, timeout и отмене. OAuth error сохраняет своё точное
сообщение и безопасную opener-диагностику на MCP boundary; не заменять его
общим советом о неизвестном исходе записи.

Общий OAuth engine предоставляет host-only callback `onManualAuthorization`;
caller без владельца продолжения сохраняет прежний terminal
`REMOTE_MCP_OAUTH_BROWSER_OPEN_FAILED` с закрытым listener. Provider-skill
connection и managed execution не получают фонового владельца автоматически.

`tests/trelio-browser-open.test.mjs` проверяет transport и реальные Windows
`ShellExecute`/URI handler через уникальный временный HKCU-протокол. В fixture
используются только synthetic данные; exact registry key и файлы удаляются,
default HTTP handler не меняется. Этот native test обязателен в Windows job
`runtime-tests.yml`; его skip на macOS/Linux не является Windows evidence.
Callback/state/PKCE и очистка дополнительно проверяются
`tests/trelio-remote-mcp-oauth.test.mjs`; `trelio-codex-mcp.test.mjs` проверяет
обычную выдачу ссылки без App и отсутствие преждевременного успеха, а
`trelio-remote-mcp.test.mjs` – cleanup завершённого handoff на EOF.
Реальный login провайдера после выпуска
требует отдельного разрешения и не заменяется synthetic CI.

<a id="remote-mcp-oauth-sessions"></a>

### OAuth-сессии Remote MCP

Только GET к OAuth metadata и protected resource metadata использует общие
сетевые повторы. На один GET отведено до 95 секунд. В этот срок входят
до трёх попыток по 30 секунд и паузы между ними. Более ранний срок
вызывающего кода сохраняется. Сетевой тайм-аут, подтверждённый
временный сбой соединения или gateway 502/503/504 допускают новую попытку.
Перенаправление, TLS/issuer, валидация и отказ в доступе завершают этот GET.
Отказ или отсутствие legacy metadata может открыть штатный поиск issuer
через [protected resource metadata](agent-skills-and-secrets.md#remote-mcp)
для стороннего навыка.
DCR, OAuth code/refresh exchange и подтверждение в браузере не повторяются.

Вызовы независимых local hosts объединяют обновление только для одной exact ячейки
OS vault и неизменной декларации. Identity берётся из того же canonical account
hash, что macOS Keychain/libsecret/DPAPI: origin, company, member, skill и
managed namespace. Config fingerprint дополнительно разделяет декларации.
Совпадение provider endpoint, config и member не разрешает вернуть токен
другого навыка, human-профиля или managed device. Сессия, полученная через
protected resource metadata, дополнительно хранит точный MCP `resource`.
Прежние сессии сохраняют свою привязку к MCP origin и не требуют миграции.

In-process promise объединяет callers одного процесса. Между процессами та же
native account transaction сериализует чтение/rotation exact vault cell. После
ожидания повторяются managed admission, cancellation, private read и issuer
guard. Живое обновление другого чата успевает сохранить новый token; оставшийся
после освобождения lock `refreshInProgress` означает неизвестный исход и даёт
прежний uncertain/reconnect отказ. Он не разрешает повторять refresh POST,
открывать login или сбрасывать хранилище. Provider tool calls остаются
параллельными: общий lock покрывает только доступ к OAuth-сессии.
Connect и forget записывают/удаляют ту же ячейку под этим же lock; завершившийся
refresh не может восстановить credential после принятого forget.

Для `connect_remote_agent_skill` отдельная блокировка в каталоге `consent`
той же ячейки оставляет одно окно входа на несколько чатов. Ожидавший чат
снова проверяет доступ у провайдера со своей декларацией. При неудаче он
возвращает ошибку без второго окна. Для [зеркального каталога](agent-skills-and-secrets.md#дополнительные-права-в-зеркальном-каталоге)
предложение расширить доступ привязано к токену просмотра каталога.
После `insufficient_scope` действует отдельное продолжение для токена
исходной операции. Смена токена требует новой проверки в обоих случаях.

Во время входа короткая блокировка записи свободна. Перед сохранением
клиент под ней сверяет токен, отметку незавершённого обновления и решение
`no_access`. После удаления или изменения подключения запоздалый ответ
отбрасывается. Отказ пользователя остаётся в силе до явного повтора.

Перед rotation повторяются все session guards после второго private read.
Исчезнувшая сессия и изменившийся issuer дают закрытый
`REMOTE_MCP_OAUTH_RECONNECT_REQUIRED` до записи marker/POST; null не становится
TypeError. Persisted fence ставится до единственного POST и остаётся после
неизвестного исхода. Cancelled joiner не получает eventual токен другого
вызова; его отмена не запускает второй refresh. Проверки используют настоящий
loader, canonical vault codec и managed AsyncLocalStorage profile с
синтетическими OS keyring и token endpoint, без рабочих credentials. Отдельная
fixture запускает два независимых процесса с production credential loader, общей private-file OS-vault
моделью и одним held HTTP POST; второй процесс обязан увидеть live marker,
дождаться результата и никогда не послать второй POST. Неизвестный исход
сохраняет fence и после завершения первого процесса.

### Локальная подготовка приватных навыков

Private publication сохраняет `browserSession` в manifest из того же parsed
signed package, включая локальный E2EE-путь. Resource marker валидируется общим
package parser до шифрования, а effective minimum host повышается до 3.31.0.
Remote MCP schema 1/2/3 требует соответственно 1.4.7/1.13.3/3.1.0; encrypted
publication дополнительно сохраняет текущий host floor. Backend не может
восстановить пропущенный descriptor или проверить содержимое encrypted package.

### Восстановление подписанного рантайма

Оболочка передаёт рантайму профиль `TRELIO_HOOK_TIMING_PROFILE=60/120/3`.
Для старых оболочек без этого профиля рантайм сохраняет прежние сроки.
Диагностика сверяет все три определения в рамках одного профиля.

| Событие | Лимит клиента | Лимит рантайма | Прежний лимит клиента | Прежний лимит рантайма |
| --- | ---: | ---: | ---: | ---: |
| SessionStart | 60 с | 55 с | 10 с | 8 с |
| PreToolUse | 120 с | 110 с | 30 с | 22 с |
| SessionEnd | 3 с | 2 с | 3 с | 2 с |

Внутренний срок включает запуск Node, импорты и чтение stdin до входа в обработчик. Signed
entrypoint передаёт дочернему hook раннюю отметку `TRELIO_RUNTIME_HOOK_STARTED_AT`;
exact one-shot upgrade сохраняет её, обычный новый запуск создаёт собственную.
Bridge/MCP удаляют эту отметку из child environment. Она может только сократить
срок и не является admission/session authority. При исчерпанном сроке AbortSignal
уже aborted до первой private operation. Исходный срок не возобновляется новым
процессом; отмена HTTP/private helper и cleanup оставляют резерв внешнему timeout.
Stable shell до materialization/runtime entry и зависшие системные вызовы до
доступного JS остаются отдельной границей: runtime не обещает их прерывать.
Для прежней оболочки `trelio-runtime-session-timeout.test.mjs` воспроизводит
задержку в 20 секунд до импорта и зависший HTTP-запрос. До принудительной
остановки через 30 секунд hook должен вернуть JSON deny и снять блокировку.
Следующий hook той же сессии должен пройти.

При сборке рантайма допускается до 1000 файлов, включая нативные компоненты,
файлы зависимостей браузера и уже собранный модуль шифрования. Сборщик
показывает это число в `runtimeFileCount`. Он объединяет внутренние модули
с вызывающим кодом. Если несколько точек входа используют общий модуль,
они получают один экземпляр. Отдельные процессы, прямой импорт MCP из
DeepSeek и загрузка расширений по имени сохраняют прежние пути.

Действующие загрузчики принимают до 100 записей в подписанном пакете v1.
Сборщик проверяет оба предела до публикации. Новый самостоятельный файл
с собственным путём нужно зарегистрировать в `physicalModules` в
`scripts/bundle-host-runtime-modules.mjs`. Внутренние модули подключаются
обычным импортом. Модуль без импорта и без точки входа останавливает сборку.
Ограничения размера и формат пакетов обычных навыков не меняются.

Загрузчик получает обновление рантайма через прежний канал. На устройстве
не требуется менять файлы плагина, регистрацию MCP или доверие к хукам.
При обрыве загрузки доступная ранее проверенная версия продолжает работать,
пока она удовлетворяет минимальной версии сервера. Следующая штатная проверка
повторяет загрузку. Срок перехода зависит от расписания и запуска клиента.

После установки нового подписанного пакета нативный MCP Codex может
переключиться на него в том же соединении. После завершения запросов он
проверяет точный pointer общего кэша и запускает штатный stable loader.
До согласования той же версии протокола, имени сервера и возможностей старый
процесс продолжает отвечать. Переключение откладывается при активном запросе,
OAuth, локальном поиске, карточке, мастере подключения или удерживаемом
Workspace Run. Следующие запросы идут новому процессу. Уже обработанные
запросы остаются в старом. Отказ проверки либо запуска сохраняет текущий
процесс. Путь к общему кэшу определяется без профиля клиента. Пустая строка
недопустима. Проверяй чтение реального `current.json` в изолированном HOME,
согласование дочернего процесса и следующий запрос в прежнем соединении.

Если другие загрузчики не запускаются, внешний MCP Codex сверяет
`update-state.json` каждые 30 секунд. Когда наступает `nextAttemptAt`,
он запускает `__update` только у загрузчика текущей установки. Загрузчик
сохраняет обычный интервал 15 минут после успеха и 5 минут после ошибки,
блокировку загрузки и проверку подписи. Одновременные соединения одного
процесса делят проверку. Загрузка не задерживает вызовы и применение уже
установленной версии. После переключения внешний процесс сохраняет расписание,
а новый исполнитель проверяет указатель. При отключённом автообновлении
новая загрузка по таймеру не запускается.

Если backend вернул точный
`AGENT_WORKSPACE_HOST_RUNTIME_UPGRADE_REQUIRED` либо
`AGENT_SKILL_RUNTIME_HOST_UPGRADE_REQUIRED`, прежний MCP через immutable stable
loader дожидается signed update, запускает новый MCP на анонимных stdio pipe и
проверяет, что его `initialize.serverInfo.version` строго новее текущей. Только
после этого он повторяет exact отклонённый `tools/call` и передаёт новому
процессу все последующие JSON-RPC frames той же клиентской сессии. Аргументы,
runtime proof и результаты не попадают в argv, env, файл или лог. Такой replay
безопасен только для этих двух hard gate: backend возвращает их до проверки и
поглощения proof и до вызова операции. Любая другая ошибка, та же либо более
старая runtime-версия и повреждённый nested transport завершаются fail-closed;
неоднозначная mutation автоматически не повторяется.

Hook, bridge и local MCP разделяют `trelio-host-runtime-recovery.mjs`:
проверяется только exact `TRELIO_PLUGIN_ROOT/scripts/trelio-host-runtime-loader.mjs`
как обычный читаемый файл без symlink. Отсутствие пути (`ENOENT`/`ENOTDIR`)
возвращает `TRELIO_PLUGIN_RESTART_REQUIRED`, `reason=loaded_plugin_unavailable`,
`requiredAction=restart_client`. Полный перезапуск клиента загружает актуальную
установленную оболочку. Runtime не сканирует другие версии cache, не восстанавливает
удалённую оболочку, не меняет hooks trust и не становится вторым verifier.
Если клиент удалил launcher до запуска самого runtime, этот обработчик ещё не
может работать: жизненный цикл установленных plugin files остаётся на стороне клиента.

`EACCES`/`EPERM`, неправильный тип файла, неизвестная ошибка файловой системы,
отсутствие exact shell identity и отказ signed update возвращают
`TRELIO_HOST_RUNTIME_RECOVERY_FAILED` с разными закрытыми `reason` и
`requiredAction`. Файл проверяется до update, после update и при сбое handoff;
потеря пути в этом окне не подменяется общим советом повторить запрос.
Успешный updater не разрешает повтор уже начавшейся операции: результат bridge
replay сохраняется. При потере shell после запуска bridge ошибка содержит
`operationOutcome=unknown` и требует сначала проверить результат.
Hook/bridge имеют one-shot reexec guard; MCP проверяет строго более новую версию.
Bridge recovery сохраняет исходный cwd в process-only
`TRELIO_HOST_RUNTIME_BRIDGE_CWD`. Только bridge с one-shot reexec guard
использует этот absolute path; runtime entrypoint удаляет поле из child env.
Это не metadata/credential transport и не разрешение на Run: origin, ACL,
lease и fencing проверяются штатно. Hook/MCP не меняют package cwd.
Regression проходит actual entrypoint с Run metadata при package cwd
загрузчика, который запускает payload из собственного runtime directory.

Updater запускается текущим Node с `shell:false`. По умолчанию он ждёт
до 180 секунд с учётом закрытия stderr. Для hook действует более ранний
срок события. На восстановление через MCP отводится до 300 секунд.
На согласование нового процесса MCP отводится до 120 секунд.
Вывод updater не наследуется: из максимум 16 KiB принимается только известный
JSON diagnostic ABI stable loader. Проекция содержит `stage`, `reason` и numeric
`httpStatus`; raw OS message, paths, URL, credentials и неизвестные поля отбрасываются.
Network/5xx, timeout и остальные известные отказы имеют отдельные причины; неизвестный
текст старого loader не объявляется сетевой ошибкой или доказательством испорченной установки.
Подпись, minimum shell и выбор пакета по-прежнему проверяет только stable loader.

При передаче ошибки через bridge CLI → local facade → MCP сохраняются закрытые
`code`, `details.reason`, `requiredAction` и исходный hard-gate `originalCode`.
MCP выдаёт `isError`; распознанный PreToolUse – прежний JSON deny с exit 0.
Новые error-only поля не расширяют штатные successful tool responses.

Bridge device-session хранится вне plugin/package cache и Workspace. На macOS
runtime использует login Keychain с service
`ru.trelio.workspace-bridge.session.v2`; подписанный runtime локально собирает
маленький source-reviewed Swift helper системным compiler-ом, передаёт значение
через stdin и получает результат через anonymous fd3, а не argv/env/stdout. На
Windows ciphertext сохраняется в owner-only `credentials.json`, но ключ и
расшифрование принадлежат DPAPI `CurrentUser`; additional entropy привязывает
запись к canonical origin. Linux сохраняет честный owner-only файловый fallback,
поскольку единый обязательный desktop keyring там не является частью runtime
prerequisites. При первом чтении прежний plaintext переносится автоматически:
новое OS-хранилище сначала проходит read-back и constant-time comparison, и
только после этого atomic replacement удаляет старое поле. Очень старая запись
service `ru.trelio.workspace-bridge.session` проверяется тем же helper с
запрещённым SecurityAgent UI и переносится в отдельный v2 namespace. Если её
старый ACL не допускает новый helper без диалога, перенос прекращается без
показа системного окна. Ошибка оставляет рабочую старую копию и останавливает
миграцию без создания новой device-session: текущая операция продолжает
работать с прежним owner-only token, а следующий вызов повторяет перенос. Для новой pairing-сессии
файлового fallback нет – сбой Keychain/DPAPI завершает сохранение fail-closed.

Если после прерванной миграции OS-protected запись и legacy plaintext содержат
разные device-session, runtime не останавливается на локальном сравнении. Он
проверяет каждую копию отдельным authenticated read-only
`bridge-compatibility` запросом без открытия Workspace и ротации lease. Одна
подтверждённая рабочая сессия становится текущей; рабочий legacy token сначала
перезаписывается в Keychain/DPAPI с read-back, а рабочая защищённая запись имеет
приоритет над legacy. Если обе сессии ещё действуют, legacy session сначала
self-revoke-ится и только затем удаляется из файла. Потерянный ответ revoke или
иная неоднозначная ошибка сохраняет plaintext для следующего read-back, но не
блокирует работу через подтверждённую Keychain/DPAPI сессию. Два точных HTTP 401
удаляют обе недействительные локальные копии и переводят штатный flow к новому
pairing. Транспортный сбой, 5xx или version gate не считается доказательством
невалидной сессии и не разрешает удаление.
Reconciliation self-revoke передаёт только фиксированный
`reasonCode=duplicate_legacy_session`; произвольный audit-текст runtime не
задаёт. Отсутствующий body сохраняет прежний pairing-persistence reason для
старых клиентов.

Перед запуском проверяется наличие той же папки плагина и файла entrypoint.
Если их больше нет, `trelio_workspace_action` возвращает
`TRELIO_PLUGIN_RESTART_REQUIRED` с `requiredAction: restart_client` и
`reason: loaded_plugin_unavailable`. Нужно полностью перезапустить owning
Codex/Claude Code, чтобы загрузить установленную версию. Поиск другой версии
в cache, подмена Node, OAuth reset и повтор операции в старом host не являются
восстановлением. При `ENOENT` самого spawn наличие файлов проверяется ещё раз
для гонки с обновлением, без повторного запуска команды. Отсутствие явно
указанной рабочей папки, отказ доступа и ошибка уже запущенного child сохраняют
обычный путь ошибки; пользовательская отмена остаётся приоритетной.

<a id="protected-browser-fields"></a>

## Защищённый ввод в поля без id

Browser grant сохраняет exact HTTPS URL/hash, поля, selectors и one-use
consume; секрет не входит в MCP/browser-tool input/output, argv, clipboard или
диагностику. Runtime выбирает transport до consume; после выдачи нет повторной
подстановки или смены поверхности.

Сетевой сбой отправки audit outcome допускает до трёх попыток с теми же grant,
Run и байтами результата. Это идемпотентная квитанция. Checkout, consume и
подстановка остаются одноразовыми.

Для private-target grant native helper получает тот же origin/full-URL SHA-256,
но bridge action и argv не несут исходного адреса. Пропуск `--target` разрешён
только для `--browser embedded` с соответствующим маркером grant, одним
top-level полем или набором полей и без автоматического клика. Старое требование
`--target` для обычного URL сохраняется. Runtime передаёт
`x-trelio-agent-secret-private-browser-target: v1` на context и consume.
Маркер и хеш входят в сравнение binding. Отдельный Chrome и managed frame
transport для этого grant недопустимы. Сравнение полного URL в AX/UIA, включая
query/fragment, и повторная проверка объекта перед setter сохраняются.

[Защищённый ввод в браузере Fippo](visual-browser.md#secret-target) доступен
через локальный runtime независимо от поддержки MCP Apps и семейства клиента.
Общий worker принимает только план с наблюдением исходного документа.
Авторизация Run, право checkout и раздельные профили клиентов сохраняются.

Native id locators сохраняют прежний ABI. Явный `input[type="password"]`
(также с одинарными кавычками или без них) передаётся helper как
`passwordInput=true`, не как пустой id. AXSecureTextField / UIA IsPassword
проверяются без чтения значения. Во всём exact top-level документе должен
существовать ровно один такой объект; hidden/disabled/read-only, дубликат,
смена URL/объекта либо перекрывающиеся id/role mappings дают отказ.
Native object identity и роль перепроверяются до каждого setter.

Explicit `steps[].frames` задаёт до четырёх ordered immediate-child документов
по exact HTTPS URL того же origin, что основная страница. Backend сохраняет
только origin/full-URL SHA-256 каждого hop. Native AX/UIA обходит родителя до
границ WebArea/Document, выбирает единственный exact child и закрепляет всю
цепочку объектов. Поля ищутся только в конечном документе, без рекурсивного
поиска подходящих inputs в других iframe. Дубликат frame URL (даже hidden),
чужой origin, URL/path/query change, замена root/frame/field и потеря writable
state останавливают выдачу/следующий setter. До consume выполняется весь preflight;
после него никакого повторного заполнения или смены transport нет.

В `fields[]` допустим либо legacy `selector`, либо exact `accessibleName`
наблюдённого native text field (до 120 символов, NFC, без control characters).
Это AXTitle/AXDescription либо UIA Name конкретного edit. На macOS у обычного
edit без title и description подходит точный AXPlaceholderValue того же поля;
для secure edit без имени используется прежний unique password locator.
AXValue/ValuePattern, соседний текст и порядок полей не читаются. Так
поддерживаются поля без id, в том числе внутри shadow roots.
Если native роль пароля не представлена, но пустое поле имеет точное имя,
`field_not_found` подсказывает подготовить новый план по `accessibleName`.
Неоднозначные имена и пересечение name/id locators отклоняются до setter.
Последний step может оставаться field-only для заранее определённого browser
click в той же вкладке; MFA/SMS/push не обходятся, успешный fill не доказывает login.

macOS discovery обходит native shell до границ HTTP(S) WebArea и не читает их
потомков до выбора exact target. Non-HTTP Electron shell остаётся проходимым
для вложенной browser view. Application, `AXWindows`, main и focused roots
обходятся вместе. Явный `AXWindows` учитывает окно, отсутствующее в AXChildren
и main/focused. У подписанного Chrome сначала запрашивается AXRole приложения
для ленивой инициализации Accessibility. На macOS этот запрос может открыть
только дерево окон. Базовое веб-дерево также может показывать кнопку без
действия AXPress. Если exact документ ещё не виден, helper запрашивает
`AXEnhancedUserInterface=true` у допущенных процессов Chrome. Если exact
документ уже выбран в Chrome, запрос нужен для плана с activation или submit
и направляется только его процессу. Helper выдерживает задержку Chromium,
однократно повторяет ограниченный обход всех допущенных поверхностей и
проверяет, что уже наблюдавшийся объект не сменился. Ответ AX на запрос режима
может сообщить ошибку даже при активации дерева. Готовность определяют exact
документ и обычные проверки полей и действий. Режим действует в процессе
Chrome. Helper не отключает его, поскольку Chrome не выдаёт отдельного права
на отключение запроса конкретного клиента Accessibility. Фокус окна не меняется.
CF object identity устраняет повторные aliases/циклы, но разные документы с
одним URL сохраняют ambiguity. За один проход приложения helper проверяет
до 12 000 уникальных узлов за 30 секунд по монотонным часам. В этот срок
входит проверка metadata. Встреча с alias не перезапускает таймер.
Запрос режима и повторный проход входят
в общий срок подготовки. Controls и explicit frame hops сохраняют отдельный
bounded обход.
При исчерпании helper возвращает прежний `reasonCode=timeout` и optional closed
`diagnostic={stage,limit}`: stage только `document_discovery|frame_discovery|
field_resolution|activation_resolution`, limit только `node_count|deadline`.
JS повторно проверяет обе enum и exact shape; raw native text, app/DOM identity,
URLs и values не входят в диагностику, backend audit ABI не меняется.
Такой timeout не разрешает fallback, consume, увеличение лимита или повтор fill.

Любой native locator использует общий discovery клиента и работающего
Google Chrome: macOS проверяет bundle `com.google.Chrome` и
Apple team `EQHXZ8M8AV`, Windows – Authenticode `Google LLC` и product
`Google Chrome`. На macOS процесс с неподтверждённой динамической подписью
исключается до обращения к AX. Например, Chrome, оставшийся запущенным после
обновления, не должен блокировать проверенный процесс Codex. Если ни один
процесс не прошёл проверку подписи, подготовка прекращается. Выбирается
единственный exact документ среди проверенных процессов, затем сохраняются
окно/контейнер/объекты. Подпись выбранного процесса проверяется и перед записью.
Профиль, cookies и вкладка остаются прежними; приложения не активируются.
Если после обхода всех поверхностей AX ещё не видел точный документ,
на macOS помощник может выбрать фоновую вкладку работающего Google Chrome.
Нужен уже выданный доступ к Chrome в разделе «Автоматизация». Помощник не
открывает системный запрос. Apple Events адресованы только проверенным PID.
Адреса сравниваются внутри процесса по HTTPS origin и SHA-256 полного URL.
Два совпадения при поиске фоновой вкладки останавливают проверку до выбора.
Помощник повторно сверяет адрес и выбирает вкладку по стабильным ID окна
и вкладки. Порядок вкладок, заголовок страницы и фокус не доказывают адрес.
Окно и приложение остаются в фоне. В самом окне меняется видимая вкладка.

На другом рабочем столе macOS список AXWindows может быть пуст. Событие
изменения заголовка или значения позволяет добавить окно того же процесса
в обход без чтения заголовка и значений. После выбора помощник до 2,5 секунды ждёт появления дерева,
заново проверяет все разрешённые поверхности и принимает единственный точный
документ выбранного процесса. Перед выдачей и каждой записью проверяется
также ID выбранной вкладки. Потеря ответа, смена документа или вкладки
прекращает операцию. После попытки выбора нет автоматического повтора или
смены профиля. Если проверка ряда без действия страницы отклонена из-за
неоднозначных полей, помощник может вернуть прежнюю вкладку того же окна
по её ID, пока выбор и адрес не изменились. Это даёт возможность заново
обнаружить окно для нового плана с центрами полей. Секрет при отказе
предварительной проверки не запрашивается.

Если помощник не нашёл документ и не переключал вкладку, он отличает это
от смены уже закреплённого документа. План без activation может повторить
value-free discovery в пределах общего лимита трёх попыток. Каждая попытка
закрывает предыдущий helper и заново подтверждает exact URL и поля. Смена
закреплённого URL не получает этот повтор. Если документ всё ещё отсутствует,
field-only план остаётся на исходной вкладке. После подтверждённого отказа до
запроса секрета проверь исходное окно через штатное нативное управление
приложением. Например, в Codex на macOS для уже известного окна Chrome с
пустой формой подходит `cua.getApp("com.google.Chrome")`. Чтение через
расширение Chrome проверяет доступ расширения к вкладке. Если нативный
инструмент недоступен, попроси пользователя показать ту
же вкладку в окне браузера. Повтори проверку один раз только после нового
наблюдения исходной страницы и совпадения полного URL. План с
`activationSelector` требует проверки состояния вкладки без автоматического
повтора. Условия изолированного Chrome fallback и закрытый код аудита сохраняются.
При поиске вкладок Chrome до открытия секрета обход останавливается на
каждой WebArea, даже пока её URL пуст или указывает на служебную страницу.
В Electron по-прежнему проверяется вложенный браузер внутри оболочки.
Exact id и accessibleName не требуют добавлять password-role locator ради
выбора Chrome. Совпавшие документы в разных разрешённых приложениях остаются
неоднозначными. Field-only `embedded` – исходная native-вкладка, включая Chrome;
финальная кнопка без id нажимается обычным browser tool только после fill.
Ready содержит optional closed `application=client|chrome`; неизвестный класс
отклоняется до consume, отсутствие поля у старого helper не угадывается.
Локальная ошибка `SECRET_BROWSER_PREFLIGHT_FAILED` содержит только safe message,
stage `preflight`, закрытый reasonCode, `secretRequested=false` и
`grantConsumedByAttempt=false`. Маркер ставится общей границей подготовки:
ошибки consume/fill и потерянные ответы не могут получить эти флаги.
Он не подтверждает текущую пригодность grant и не разрешает replay.
Unknown preparation exceptions заменяются safe adapter_error без исходного текста.
Команда browser fill отсчитывает 90 секунд с начала подготовки Run до
готовности браузера. Чтение разрешения, сборка помощника, поиск вкладки и
подготовка выделенного Chrome делят один срок. На macOS и Windows ожидание
вложенного документа и поиск полей могут занимать до 45 секунд каждый.
Канал нативного помощника допускает до 90 секунд на ответ в пределах
оставшегося времени. Сборка, смена этапа и новая попытка поиска не дают
дополнительного времени. При истечении общего срока мост отменяет
подготовку и возвращает закрытую фазу, код `timeout` и признаки отсутствия
запроса секрета. Запас до общего лимита MCP нужен для закрытия помощника и
доставки ответа. Опоздавшая готовность закрывает свой handle и не запускает
consume. Полный отказ до запуска bridge и тайм-аут после consume не получают
такой квитанции.
На macOS холодная сборка помощника использует системный Swift без оптимизации.
Новый режим сборки получает свой digest в прежнем приватном кэше.
Так SMTP-форма с публичным username и единственным id-less password input
может получить только password после обычной подготовки публичных полей.

Quoted `[name="..."]` с optional `input|textarea|button` использует DOM
transport: AX/UIA не умеет проверить HTML name и не заменяет его label/order.
Имя – до 128 ASCII-символов `A-Za-z0-9_.:-` с первым `A-Za-z_`.
Составные/partial/positional selectors не входят в новый ABI. DOM выполняет
полный unique/visible/writable preflight до checkout. Submit допускает button
либо input type submit/button, сохраняя exact hit test перед browser mouse
event. File/image inputs и произвольные элементы не принимаются.
DOM использует собственный persistent профиль, не авторизацию обычного Chrome.
Embedded-only field-only план не переключается на него и сообщает конкретную
причину до выдачи секрета. Для уже авторизованной формы подходит явный native
password locator; общедоступные non-secret поля заполняются отдельно.

Проверки – production controller в synthetic SMTP DOM, native request/binding
regressions, compilation macOS helper и настоящие UIA secure-edit fixtures
в Windows CI. Fixtures содержат только искусственные canary credentials.
macOS in-memory AX fixture компилирует production walk/resolver/readiness
без изменений, проверяет непересечение границы WebArea и конкретный отказ;
это проверка алгоритма, без утверждения о live-доступности полей BBVA.

<a id="browser-bootstrap"></a>

## Bootstrap браузерных навыков

Общий `trelio-browser-session.mjs` устанавливает закреплённый `playwright-core`
для browser-навыков. Desktop host может использовать собственный Node.js без
npm, а окружение подписанного навыка сохраняет очищенный PATH. Наличие
standalone Node/npm не требует добавления его каталога в PATH навыка.

Detached visual worker и его installer используют тот же
`buildAgentSkillRuntimePath`, что исходный signed skill: fixed Homebrew/local/OS
roots остаются доступными и при отдельном desktop Node без npm. Второй
sanitization boundary не заменяет их урезанным PATH. `ProgramW6432`,
`ProgramFiles` и `ProgramFiles(x86)` передаются как OS location metadata с
нормализацией регистра на Windows; non-default drives сохраняются. Ambient
PATH, npm config, loader hooks и credentials при этом не наследуются.

Поиск проверяет npm рядом с текущим Node, допустимые absolute PATH layouts и
на Unix фиксированную realpath-ссылку `~/.local/bin/npm`. Windows дополнительно
проверяет `nodejs\node_modules\npm\bin\npm-cli.js` под absolute installation
roots `ProgramW6432`, `ProgramFiles` и `ProgramFiles(x86)`; имена environment
variables нечувствительны к регистру. Без этих переменных используются стандартные
`C:\Program Files` и `C:\Program Files (x86)`. Relative roots не разрешаются
относительно workspace/cwd, произвольные каталоги не сканируются.

После realpath допускается только absolute JavaScript entrypoint `npm-cli.js`.
Он запускается текущим Node через отдельный argv с `shell:false`; `npm`,
`npm.cmd` и другие shell wrappers не исполняются. Поиск и bootstrap сохраняют
существующие bounds, pinned version/read-back и безопасную диагностику ошибок.
Отсутствие Playwright в `doctor.runtimeReady` не доказывает отсутствие Node/npm.

Обычный Playwright и visual worker запускают `npm ci` в каталоге подписанного
lock-файла. В npm 11.19.1 дополнительный абсолютный `--prefix` через симлинк
может вызвать `EUSAGE`: npm считает проект отсутствующей записью lock-файла.
При терминальном сетевом сбое npm registry повторяется тот же `ci`
с закреплёнными tarball URL зеркала Trelio. Пакеты сохраняют прежние версии,
platform selectors и SRI. Обе попытки делят один лимит времени. Ошибки
сертификата, доступа, целостности и неизвестный исход процесса не открывают
зеркало. Visual worker сохраняет атомарную публикацию готового кандидата.
Для загрузки npm-пакетов и Chromium он передаёт штатные HTTP(S)-прокси без
учётных данных, `NO_PROXY` и явно включённый `NODE_USE_SYSTEM_CA=1`. Настройки
действуют на загрузчики публичных зависимостей. Запущенный Chromium сохраняет
собственное сетевое окружение, а параметры отключения TLS-проверок и пути
произвольных CA-файлов остаются за границей дочернего процесса. Явно заданный
`TRELIO_CACHE_HOME` разрешается на хосте и сохраняется в detached worker как
общий корень кэша npm-зависимостей и Chromium. Проверки приватности каталогов
действуют на выбранный путь.

`tests/trelio-browser-session.test.mjs` проверяет Windows fixed layouts при
очищенном PATH, mixed-case variables, native/x86 roots и отказ wrappers/relative
paths. Windows job дополнительно запускает настоящий отдельный Node.exe с
synthetic `npm-cli.js` в каталоге с пробелами: проверяются argv, отсутствие shell
и готовность установленного synthetic Playwright без сети и provider login.
Generic исправление совместимо с прежним browser-session ABI и не требует
новой версии provider либо plugin; доставка происходит signed runtime release.
Visual transport suite дополнительно проходит настоящий изолированный worker и
synthetic npm child: exact lockfile/argv, загрузка всех трёх модулей, atomic
promotion, cleanup и повторное использование без второй установки. Сети,
аккаунта, vault и browser login в этом fixture нет. Unix fixed-root discovery и
Windows installation metadata проверяются отдельно от native OS acceptance.

<a id="caller-browser-controller"></a>

## Продолжение caller-owned браузера между ходами

Продолжение лениво загружается внутри существующего API-модуля
`trelio-browser-session.mjs`. Подписанный host package сохраняет прежний предел
в 100 файлов; новый канал не расширяет ограничения защищённого parser.


Admitted provider `client` вызывает общий
`trelio-browser-session.mjs.prepareBrowserController()`. Inherited поля
удаляются; binding берётся из host-only origin/company/member/project/skill/
release/account/companyBinding/runtimeSession. Hook-bound session принадлежит
текущему чату; hook-free native client сохраняет null без borrowed chat.
Публичный descriptor содержит apiVersion/sessionId/ownerFile/deadlineAt/moduleUrl,
без bearer/port/auth state. Caller импортирует exact moduleUrl и один раз
вызывает `openBrowserController(descriptor,{handle,onClose})`. Source исполняется
в обычном caller, не в host/MCP; visual API не получает JS/DOM/evaluate. Это не
sandbox. Navigation/credential guards остаются у provider, смысл/полномочия
сайтовых действий – у агента/caller.

Общие argv в прежнем runtimeExecution.localAction:

- `browser-controller status SESSION_UUID [--after-sequence N]` – deadline/события
- `browser-controller submit SESSION_UUID REQUEST_UUID --input-file ABSOLUTE_JSON`
- `browser-controller poll SESSION_UUID REQUEST_UUID`
- `browser-controller close SESSION_UUID`

Каждый вызов сверяет полную binding. Model не выбирает endpoint/token/executable.
Owner record под workspace-bridge/browser-controllers хранит только binding,
random bearer, deadline и после one-shot CAS claim PID/port. Используются SAME
native private-file/DACL/reparse guards и PID-owned owner mutex; live lock не
вытесняется по возрасту. Команды, results, auth callbacks и site data – только RAM.
HTTP – exact 127.0.0.1/Host/path/POST/content-type/bearer, без Origin/CORS,
redirect/retry. JSON input – regular owner-only файл вне Git/Workspace без
symlink/reparse, до 64 КиБ с transport overhead, без credentials/auth URLs.

Handler сериализован; request UUID/payload digest резервируются ДО enqueue.
Тот же ID никогда не исполняется повторно, другой payload даёт request_conflict.
Poll различает queued/running/completed/outcome_unknown/unknown_request.
Потерянный ответ требует poll прежнего ID и фактического read-back сайта, не
нового submit. Error handler-а возвращает только outcome_unknown без raw message.
Число команд в действующей сессии не ограничено. Request ID, хеши и результаты
остаются в RAM до закрытия сессии, чтобы ранние команды по-прежнему можно было
проверять через poll и исключить их повторное исполнение. Результат до 8 КиБ;
64 события по 4 КиБ, суммарно до 256 КиБ. Event overflow явный, не отменяет/повторяет auth.
Status возвращает bounded страницу ленты с nextSequence, без потребляющего ACK.
Продолжение – status --after-sequence nextSequence до sequence. Result и каждая
страница измеряются SAME final skill_run stdout/text MCP builder с escaping:
нет усечения внутри JSON; oversized result остаётся outcome_unknown. Private
errors имеют закрытые BROWSER_CONTROLLER codes, не доказывают отказ сайта.

### События вкладок и скачивания

Обработчик `handle(command, browser)` перед рабочим browser-действием может
вызвать `browser.observeBrowserPage(page)` после своих проверок кабинета и origin.
До клика наличие API подтверждает `browserEventsSupported: true` в обычном
`status`. В старом host этого поля и второго аргумента нет. Вызов включает
наблюдение за первой выбранной Page и её новыми дочерними вкладками до закрытия
controller. Повторный вызов с той же Page переиспользует подписки и добавляет
события в ответ текущей
команды. Второй корневой Page, чужие вкладки и прежние popup не подхватываются.
При закрытии наблюдаемой вкладки или controller подписки снимаются. Навыки могут
использовать этот механизм после защищённого входа, без доступа к auth DOM.

События содержат только локальные номера `pageId` и, где применимо,
`openerPageId`/`downloadId`. Типы – `page_opened`, `page_closed`,
`download_started`, `download_finished` (`status: completed | failed`).
Они не содержат URL, имя, путь, тело, ошибку Playwright или байты файла.
Номера используются для связи событий, а не для доступа к вкладке. Завершение
скачивания подтверждает браузерный transfer. Файл сохраняет и проверяет
сценарий, которому разрешён доступ к месту назначения.

Конечный `poll` наблюдаемой команды включает доступные browser events начиная
с момента dispatch. Это хронология сессии, она сама по себе не доказывает, что
именно клик вызвал событие. Запоздавшие или не поместившиеся в ответ наблюдения
читаются через обычный `status --after-sequence NEXT_SEQUENCE`. Если результат
команды занял весь бюджет и поля ленты отсутствуют, используй прежний курсор
`status` (или 0 при первом чтении). Отсутствие события или overflow не доказывают,
что вкладка не открывалась или файл не начал скачиваться. Команда не ждёт
скачивания и не повторяет клик.

Исходные wall deadline и monotonic remaining budget проверяются до dispatch;
новый ход/cwd/poll не продлевает lease. Таймер прекращает input и вызывает
`onClose` даже при ожидающем async handler. На callback отведено 30 секунд.
Статус `closed` подтверждает его завершение, `cleanup_unconfirmed` оставляет
результат очистки неизвестным. Контроллер ждёт ответ на `close` до 75 секунд,
на остальные команды до 30 секунд в пределах оставшегося срока сессии.
Удаляется только exact собственный record; чужие профили/PID не завершаются.
Это cooperative lifecycle, не новый OS watchdog против синхронного JS hang;
native credential guardian сохраняет независимый deadline. Verified callback
не меняется из-за caller/download/cleanup error. Terminal EOF не управляет
сессией, старый denied terminal не мигрируется.

Регрессии проходят реальные child pipes с закрытым stdin, fresh process/новым
cwd, exact IDs/no replay, foreign binding/Host/Origin/bearer, private storage,
lease/cleanup/bounds. Full hosted Linux/macOS/Windows/ARM64/browser gate и
самостоятельные provider auth/native tests обязательны.

## Выбор scope

Локальный Trelio-блок `AGENTS.md` задаёт company/control-plane binding и место
для новых локальных roots, но не выбирает identity writable Workspace
автоматически. Workspace-контекст ищется без project-фильтра, потому что
полезные связи могут быть межпроектными.

Папка онбординга – отдельная обычная точка входа. Она не связывает
репозиторий с Trelio: контекст приходит из правил компании и выбранного проекта,
точной задачи или папки. Доказанную служебную Git-оболочку host-а,
включая exact допустимые Codex turn-diff tree refs, onboarding сохраняет на
месте с корневым исключением `/workspaces/`. Обычный repository с history,
remote, tracked/staged-файлами, parent worktree или неоднозначным состоянием
не изменяется и требует отдельной папки. Standalone Git нужен
bridge для его временных и Run-репозиториев, а не самой папке онбординга.

Production bridge обращается к `https://fippo.to`. Идентификатор прежнего
профиля остаётся ключом для чтения локальных данных устройства, открытых папок
и сессий. Адрес HTTP выбирается при построении запроса. Диагностика Windows,
проверка доступности MCP и каталог разрешений также используют Fippo.
Резервный домен загрузчика не получает запросы bridge с токеном.
После compatibility он делает один authenticated content-free routing lookup по
exact company slug либо Workspace UUID. Ответ переводит data requests на
`https://e2ee.trelio.ru` только для live state `encrypted`; plain, transition и
failed state не меняют origin. Выбранный alternate сохраняется в private Run
metadata и применяется ко всем последующим Workspace/company-context/payload
операциям, тогда как OAuth, pairing, compatibility и Agent Secrets остаются на
canonical origin. Любой другой hostname или URL с path/query/credentials
отклоняется до отправки bearer token.

- у каждой задачи не больше одной основной папки;
- именованная папка имеет primary owner – один проект или
  компанию – и может дополнительно связываться с любым числом проектов и задач
  той же компании;
- один Run всегда записывает ровно в одну папку; остальные выбранные
  папки закрепляются только как read-only context.

Project-wide материал по умолчанию сохраняется в папке проекта. Материал,
который действительно нужен нескольким проектам, можно связать с каждым из них,
не меняя primary project и закрепляемые правила. Company owner выбирается только
для контекста, безопасного для всех активных участников компании.

Если дана canonical task URL или exact coordinates, агент читает задачу
напрямую. Иначе он отправляет каноническим `search` до трёх отдельных
лексических вариантов за вызов в exact company scope. Если контекста не хватает,
агент уточняет формулировки по полученным результатам в новом вызове.
Один ответ объединяет проекты,
активные и архивные задачи, task comments, именованные папки и accepted
Workspace files с exact metadata, а также доступные наборы регулярных работ.
Набор ищется по названию/описанию, активным пунктам, manual comments и именам
закреплённых файлов; system events исключены. Результаты группируются по набору,
а discussion evidence сохраняет exact comment anchor. Архивная папка остаётся в поиске с
меткой `[Архив]` и `workspaceState=archived`, но доступна только для чтения;
обычный inventory скрывает его без `includeArchived=true`. Агент читает relevant
документы, проверяет одну вероятную задачу через `get_task`, а 2-20 уже известных exact-задач –
одним `get_tasks`; повторять `get_task` для такого набора нельзя. Агент не
выбирает цель по одному похожему заголовку.
Backend owns `trelio-context-search-matching.mjs` (portable discovery plus ordinary
list predicates) and `trelio-context-search-ranking.mjs`. Generate both from the
exact companion backend; do not independently patch generated policy. Rank every
semantic leaf before choosing child evidence, score its raw value before decorating
preview, and use the exact discussion URL for stable equal-child ties. Shared
ranking never treats the display wrapper of a meeting as title evidence.

Ordinary lists preserve their native corpus and server catalog order: task lists
include workflow/people but not checklist/control discovery fields; contact lists
exclude channels/history; registry lists distinguish company/project scope.
Registry row query searches published document labels/filenames, never internal
Workspace coordinates. Typed NULL ordering matches PostgreSQL before pagination.
Meeting archives remain in the mirror; unified search hides them by default,
`includeArchived` admits them explicitly, and date bounds compare parsed instants.
`upcoming` includes today, as in the native task filter. For `overdue`, the
dispatcher passes the hydrated status's `stopDeadlineTracking` flag to the
shared predicate before counting and pagination. A review status can keep
tracking. Stopped deadlines remain available to the other date filters.

`tests/trelio-search-provider-parity.test.mjs` exercises the real dispatcher. The
companion backend integration fixture pins an exact runtime commit and compares
actual native services, browser policy and this provider. A developer may supply
the companion task checkout for that test; CI fetches only the public pinned commit.

`search_tasks` и `search_agent_workspace_files` нужны только для task-only или
Workspace-only уточнения, а не как обязательная последовательность.

Если backend вернул structured `MCP_SEARCH_TIMEOUT`, соединение с Trelio уже
состоялось: это ограничение времени read-only SQL, а не HTTP 504, OAuth или
Hooks. Агент не повторяет тот же широкий поиск три раза. Допустим один более
узкий retry с exact `companySlugs`, максимум двумя сильнейшими отдельными
формулировками и `projectSlugs` только для уже известной task-only границы. Если
scope нельзя сузить честно либо timeout повторился, агент просит недостающий
company/project discriminator. Bare HTTP 504 остаётся transport failure.

Правила компании и проекта не входят в поисковый ranking. После выбора exact
scope обычные `fetch`, `get_workspace`, `get_project_meta` и
`get_task_create_meta` возвращают envelope `effectiveInstructions`. Task reads
используют schema v3: уникальные инструкции находятся один раз в
`effectiveInstructions.layers`, а каждый элемент `tasks[]` задаёт собственный
точный порядок через `instructionScope.orderedLayerKeys`. Агент применяет только
привязанные слои и не переносит project/company/profile rules между задачами;
compact core читается из `structuredContent`, а `task.deferredSections`
направляет один выборочный `get_task_sections` к нужным comments, checklists,
attachments, controls или другим тяжёлым данным. Supplemental read не повторяет
authority/core, а компактный `content` не дублирует payload. Статус `loaded` применяется сразу, без отдельного
`get_agent_instructions`; `requires_scope` запускает стандартный consent и
повторное чтение правил. Внутри уже подготовленного Run более новая revision из
exact read не заменяет pinned `agent-instructions.md` и `user-profile.md` этого
Run. Schema v1/v2 не поддерживаются: совместимая пара plugin/backend обязана
использовать schema v3 и `get_task_sections`, а version
mismatch завершается обновлением вместо fallback к монолитному payload.

<a id="reply-language"></a>


Если полный MCP envelope task core и каталога инструкций превышает бюджет, exact read
возвращает `effectiveInstructions.status=incomplete` с manifest. Агент получает
части по 4 КиБ через `get_task_instruction_page` с теми же task locators и
cache keys, сверяет `catalogRevisionKey` и SHA-256 каждого восстановленного
слоя, затем применяет правила. Host хранит receipt по паре revision и
точного упорядоченного списка локаторов. Независимые чтения задач с одинаковыми
слоями и revision сохраняют свои manifests и исходные reuse keys.
Manifest рекомендует `pageSize=4`: значения
2–4 возвращают `instruction_page_batch.parts`. Полный text-only MCP result
проверяется вместе с повторным JSON-экранированием и финальными cache keys.
Omission/1 сохраняет `instruction_page.part` и проходит ту же проверку размера.
Единая native/local policy генерируется из backend
`shared/task-read-budget.ts` в `trelio-task-read-budget.mjs`: 10 000 output tokens
по оценке Codex 4 UTF-8 байта, то есть 40 000 байтов result, без расходования
дополнительного 20% allowance клиента. Это service baseline, не лимит MCP;
см. [основание и ограничения](https://github.com/ivaschru/Trelio/blob/main/docs/mcp-agent-responses.md#task-read-delivery-budget).
Config клиента не читается и не меняется. Уменьшенный output limit требует
согласования на стороне клиента; несколько results в Code Mode не должны
делить один недостаточный общий budget. Начальный inline result, manifest/core
и `requires_scope` проверяются тем же builder envelope, что dispatcher.
Индексы/count считают исходные части, revision не зависит от размера пакета.
Продолжать нужно по фактическому `nextPageIndex`: byte cap может вернуть меньше
запрошенного количества частей. Слишком большая одиночная часть даёт явную
ошибку: нужно сузить task batch или уменьшить слой; текст не обрезается.
Страницы не повторяют task core. При смене revision чтение начинается заново;
отсутствие части запрещает работу по задаче.
Encrypted local route соблюдает тот же контракт. Новые личные правила
ограничены 16 КиБ UTF-8 после нормализации, в том числе до локального
шифрования; старые более крупные редакции остаются читаемыми.

Одиночный exact task read с загруженными правилами и непустым человеческим
названием сохраняет native-подсказку `codexThreadTitleReminder`. При пагинации
она появляется только на последней реально выданной странице либо в последнем
пакете частей и требует сначала собрать и проверить все слои. Manifest,
`requires_scope`, промежуточные страницы и чтение нескольких задач подсказки не
содержат. Общий локальный builder учитывает её в полном budget до выбора inline
ответа и размера пакета; task core в страницах не повторяется. Runtime выдаёт
подсказку алгоритмически, а модель выбирает смысловую тему и проверяет, что чат
новый top-level, не назван пользователем, не fork/delegated/existing и доступен
native title tool. Автоматическое переименование и дополнительные tool calls
в runtime отсутствуют; синхронизация уже выбранного названия Run независима.

На повторном exact read runtime управляет `knownInstructionLayerKeys` и
`knownInstructionRevisionKey`; модель опускает оба поля и не копирует их
из `nextReadArguments`. `reusedLayerKeys`
разрешаются через эти bytes вместе с новыми layers ответа; изменённые правила
сервер возвращает целиком. После compaction или потери текста known keys
опускаются. SKILL/references той же версии также не перечитываются без потери
контекста или смены сценария. История правил запрашивается отдельно через
`get_agent_instructions(includeHistory=true)`.

Standalone `get_agent_instructions` после encrypted onboarding поддерживается
и через native `route=action`, и через `route=context` с exact
`operation=native_read`. Dispatcher направляет только этот read в существующий
native settings handler: snapshot mirror не заменяет editable revisions,
историю и personal profile. Полные native arguments, включая `projectSlug`,
`includeHistory`, `forEditing` и `responseDetail`, сохраняются; hook proof берётся
только из верхнего поля envelope. Backend повторяет scope/ACL/admission, local
handler гидратирует ciphertext, а dispatcher сохраняет native CallToolResult,
отказы и обычную compact/full проекцию. Отсутствующая operation не угадывается;
другие context reads и mutations этот переход не получают. Отказ не запускает
mirror fallback, OAuth/pairing либо повтор исходного вызова.

Encrypted local `fetch`, совместимый `get_task` и native exact reads применяют
тот же schema-v3 envelope. Если ответ вернул `nextReadArguments`, следующий
exact read той же области получает hints от runtime только при подтверждённых полных слоях;
изменённый key и чтение после compaction снова возвращают Markdown целиком.

Поддержанный delivery adapter читает только direct MCP `response_item` Codex
0.160.0 после текущей границы SessionStart и последнего turn/context boundary.
Он проверяет namespace, pair call/result, полные JSON/Markdown, SHA-256 layers
и наличие exact текущего tool call в журнале. Полный JSON на диске не доказывает
полноту model history: обязательный `metadata.fallback_token_limit_override`
проверяется по правилу Codex 0.160.0 (не больше четырёх UTF-8 bytes на единицу
этого лимита). Отсутствие metadata отключает reuse.
Скан ограничен последними 2 МиБ и отдельным worker с бюджетом 250 мс;
тексты и receipts не сохраняются в отдельный кэш. Неполная запись, другой
session/agent, неизвестная версия, raw event, Code Mode или ошибка дают полный
read. `SessionStart` при resume/clear/compact/fork сбрасывает delivery evidence,
не заменяя admission/model snapshot. Пагинация сохраняет первоначальный reused
set для exact catalog revision; новые прочитанные слои не меняют page offsets.
Повторное использование страниц требует всего manifest и всех частей
каждого слоя с правильным общим SHA-256; last-page hint сам по себе недостаточен.
Direct encrypted local `continue_trelio_local_action` использует тот же adapter
только для `route=context`, `operation=native_read` и выбранных schema-v3 mirror
reads. Exact envelope/current call, namespace и company selector проверяются
до reuse; native/local receipts не смешиваются. Codex 0.160.0 single `input_text`
item разбирается целиком после проверки бюджета всей сериализации. Полные
hydrated layers сверяются по SHA-256; keys добавляются только в
`parameters.arguments`. Иные routes/aliases, mixed output и неподтверждённые
форматы получают полный read. Claude Code также использует полный read: его
журнал пока не подтверждает сохранность authority после очистки tool output.
Fallback не блокирует операции, не меняет права и не разрешает обход proof.
Model hints удаляются только из typed argument slots, не из business filters
или содержимого документов. Pinned правила и профиль Run остаются authority.

Офлайн fixture `report:context-budget` проводит настоящий receipt adapter над
локальным schema-v3 payload с двумя длинными авторскими слоями. Полный
request/result: 5 373 tokens `o200k_base`, повторный verified read: 631 (−88,3%).
Это стоимость выбранного синтетического чтения, не всего чата или billing;
Code Mode и чтение после compaction не получают hints и дают 0% этой экономии.

Проверенный upstream-контракт:
[history](https://github.com/openai/codex/blob/rust-v0.160.0/codex-rs/core/src/context_manager/history.rs),
[serialized budget](https://github.com/openai/codex/blob/rust-v0.160.0/codex-rs/history/src/lib.rs),
[UTF-8 bounds](https://github.com/openai/codex/blob/rust-v0.160.0/codex-rs/utils/string/src/truncate.rs).

После результата `get_task_review_context` объединяет свежие core/дедлайн,
видимые controls/checklists и только выбранные `proposalKinds`. Общие коллекции
не дублируются внутри proposal contexts; optimistic revisions и authoring
snapshots сохраняются. В encrypted компании выполняется server-selected
`continue_trelio_local_action` с локальной hydration прежних защищённых полей.
Повторять эти же singular reads перед render не нужно; конфликт требует fresh
read. Каждая карточка по-прежнему имеет отдельное решение пользователя.

ACL папки – union primary owner и явных project/task links. Exact read
проекта или задачи даёт read папки, exact edit – write/Run; project
observer остаётся read-only. Каждый активный участник компании читает
папку компании, а write/Run через owner scope остаётся у owner/admin.
Derived access никогда не даёт transfer/link/reshare права и не раскрывает
primary project. Registry/contact/meeting связи semantic и сами доступ не
расширяют. Company workspace требует конкретной причины и явного подтверждения
широкой видимости.

## Компактные ответы агента

<a id="codex-context-discovery"></a>

### Контекст Fippo по запросу в ИИ-клиентах

В начале инструкции MCP или секции Harness помещается короткая подсказка.
Она напоминает о Fippo для личных и рабочих дел, поиске и сохранении
контекста, предложениях по задаче и выборе навыков перед внешним поиском. При отсутствии полной
инструкции вызывайте `get_fippo_guide` без аргументов. Она доступна на
основном сервере, включая установку с двумя серверами. Повторно используйте
полученное руководство, пока оно остаётся в контексте. После сжатия
восстановите утраченное руководство и заново прочитайте точные правила
и профиль. В Run нужны закреплённые файлы открытой папки.

Руководство объединяет общие правила текущего соединения и подписанного хоста.
После содержательной работы по задаче рассмотрите комментарий, статус,
чек-лист, сроки и контроли независимо. Если поддерживается общий обзор,
используйте `get_task_review_context` с `completionPlan=true` без фильтра
`proposalKinds`. Учитывайте текущие права и предлагайте только обоснованные
изменения. Согласование каждого действия остаётся отдельным.
При продолжении переписки заново оцените, что изменилось. В руководстве
есть входы в процедуры встреч, изменения правил и работы с секретами.
В защищённом `AGENTS.md` папки описаны загрузка связанных файлов,
проверка сохранённого результата и происхождение распознанного текста.
Перед внешним действием агент находит навык через `search` и читает
`get_agent_skill` с разделами `instructions` и `execution`. Для чтения
самой задачи в Fippo поиск навыков не требуется.

Руководство доступно до входа.
В нём нет данных компании, авторизации или разрешения на изменение данных.
При отсутствии подключения оно позволяет начать восстановление.
После входа используйте обновлённые инструкции. В Code Mode ищите нужный
метод по точному имени в `ALL_TOOLS` до перехода к восстановлению каталога.
Проверяйте найденное по полному источнику. Передавайте идентификатор
из поиска без разбора в `fetch({id})`, если метод поддерживает этот тип
результата. Для остальных используйте профильный метод чтения.
Для `get_task` нужны `companySlug`, `projectSlug` и `taskNumber`.
В `search` передавайте массивы `companySlugs` и `queries`. Для известной
компании укажите её код и от одной до трёх поисковых фраз.
Для папки, которую нужно дополнить, используйте `get_workspace({workspaceId})`
и `prepare_agent_workspace_run({workspaceId})`. Добавление даже одного поля
адреса задачи к UUID папки делает адрес неоднозначным. Содержимое заметки
записывайте в файлы папки через Run. В описании папки указывайте её назначение.
Точные правила компании, проекта или задачи,
проверки доступа и подтверждения действуют при любом способе загрузки.
Учитывайте явный отказ от сохранения и доступ к месту записи.
Личную заметку нельзя автоматически публиковать в общем проекте или
превращать в задачу. Для временного личного хранения в «Неразобранных»
сообщайте о сроке в 30 дней.

Способ загрузки схем зависит от клиента. Размер ответа `tools/list`
сам по себе не показывает расход токенов модели.

- Codex использует отложенную выдачу. Claude Code Local и Cursor получают
  прямые определения и короткую инструкцию. Клиент сам решает, когда
  передавать схемы модели.
  В Claude Duet за руководство отвечает облачный сервер.
- В DeepSeek Harness руководство регистрируется вместе со входом.
  Для редких удалённых методов задаётся `deferLoading`. Поставщик модели
  решает, поддерживать ли этот режим. Имена и разрешения остаются
  у отдельных инструментов.
- В Kimi Work сохраняются `select_tools` и локальные псевдонимы.
- В Мультитуле, Xiaomi MiMo Desktop, MiniMax Code, OpenCode Desktop,
  Antigravity и обычном OAuth-клиенте каталог начинается с частых операций.
  Согласованные с клиентом формы и локальные инструменты остаются доступны
  напрямую. Старые прямые вызовы и серверы без поиска сохраняют совместимость.

Для отсутствующей операции в компактном каталоге найдите точное имя
через `search_fippo_tools`. Чтобы получить схему чтения, передайте
в `fippo_read` только `name`. Чтобы выполнить чтение, добавьте
`arguments`. Сервер при каждом обращении проверяет доступ и допускает
только зарегистрированные для этого пути чтения. Для других разрешённых
вызовов используйте `get_fippo_tool_contract` и `fippo_call_tool` с исходными
аргументами и обычными подтверждениями. Кнопки форм остаются в приложении.
В прежних установках используйте имена из каталога с префиксом `trelio_`.

#### Прямая установка Codex

Прямой установщик задаёт `omit_tools_from = []` у видимого сервера.
Прежнее `["deferred"]` допустимо у проверенной видимой регистрации.
Диагностика только читает файл. Правила фонового обновления описаны
[ниже](#codex-standalone-mcp). Если клиент загружает весь каталог
сразу, он по-прежнему получает полные инструкции и схемы при запуске.
Для поставки плагина сначала нужен подписанный рантайм с руководством.

<a id="unified-codex-mcp"></a>

### Единый MCP Codex

Тексты форм, инструкции и ошибки подписанного рантайма используют Fippo.
Старые загрузчики по-прежнему передают префикс `Trelio host runtime loader failed`.
Разбор сохраняет код и причину ошибки. Переименование не меняет системные пути,
профили браузера, идентификаторы заданий Windows и данные пользователя.

Чистая установка использует `fippo-runtime` с `mcp --codex fippo`.
Первый вход выполняет `fippo_connect`, поиск — `search_fippo_tools`,
точную схему возвращает `get_fippo_tool_contract`. Оба маршрута доступны
через `mcp__fippo_runtime`. При переходе с прежнего плагина или прямого
подключения сохраняются оба исторических имени для карточек. Повторная
установка той же версии оставляет настройки без изменений.
При очистке папки рантайм сравнивает служебный файл с текущим шаблоном
или с точным SHA-256 опубликованного шаблона, включая версии 3.40.57 и 3.50.0.
Пользовательские правки сохраняются. Клиент без встроенного рабочего навыка
получает правило сохранения контекста в инструкциях MCP.
См. запись `fippo-mcp-original-clients` в реестре совместимости основного проекта.

Новые загрузчики Kimi Work, MiMo, MiniMax Code и OpenCode Desktop используют `fippo` и
`fippo-remote-skills`. Мультитул использует `fippo`. В DeepSeek Harness
новый загрузчик выбирает `applyFippo`. Установленные загрузчики и публичный
плагин сохраняют свой словарь. Рантайм переводит имена на границе клиента
и сохраняет значения аргументов, содержимое файлов, коды и URI карточек.

До перезапуска уже открытый `mcp --codex unified` под именем `trelio-runtime`
продолжает выдавать обычный каталог и объединяет локальные ресурсы с серверными.
После перехода новые вызовы идут через `fippo-runtime`. Backend по-прежнему
выбирает маршрут и выдаёт exact continuation. Stdio host направляет его к
прежнему local handler, а native запросы к прежнему OAuth proxy с теми же
проверками текущей модели и effort. Действующие `remote` и `local` profiles
старых плагинов остаются рабочими. Память чата сохраняется. Смена имён сама по себе не запускает вход.

Зашифрованные предложения используют отдельный [локализованный URI](#proposal-language)
или прежний `ui://trelio/task-proposals/local/unified-v1.html` и App-only инструменты
`trelio_local_*`. Bundle запрашивает совместимый HTML с backend, где
детям подставляются эти имена. Это сохраняет границу даже у одноимённых
операций и исторических URI. Неизвестный local App tool отклоняется до
upstream. Гранты, одобрение, live ACL и CAS проверяются прежними обработчиками.

Codex записывает имя исходного MCP рядом с карточкой и использует его при
открытии из истории. Для прежних карточек остаются две регистрации.

- `trelio-runtime` запускает прежний `mcp --codex unified` с
  `env.FIPPO_CODEX_APP_HISTORY = "1"`. Старый загрузчик передаёт настройку
  подписанному рантайму. Прежний рантайм при откате понимает исходную команду.
  Обычные карточки используют серверный каталог с действующими правами.
  Адреса локальных карточек и префикс `trelio_local_` остаются у локального обработчика.
- `trelio-runtime-local` запускает `mcp --codex app-compat` для ранних
  локальных карточек, в которых имена действий сохранены без префикса.

Обе регистрации исключены из direct, deferred и Code Mode. При `initialize`
нет инструкций для модели. В `tools/list` и при вызове доступны только
действия карточек с `ui.visibility = ["app"]`. Ресурсы сохраняют исходные URI.
При обрыве сети рантайм оставляет в резервном списке только приватные
действия карточек и сверяет каждое с сервером перед выполнением.
Повторный вход и команды восстановления доступны в основном подключении.
В новом чате набор инструкций и команд совпадает с чистой установкой.
В возобновлённом чате Codex может сохранить сообщение о смене имени.
Рантайм не редактирует историю и не повторяет ранее выполненные действия.

<a id="claude-standalone-mcp"></a>

### Claude Code через MCP без плагина

Выберите постоянную папку в Claude Desktop Code → Local или откройте
Claude Code CLI в этой папке. Оба клиента используют закреплённый загрузчик
Fippo и подписанный runtime.
Из корня официальной оболочки выполните

```sh
node fippo.mjs __update
node fippo.mjs bridge claude install
```

В `~/.claude.json` установщик регистрирует пользовательские серверы stdio
`fippo` (OAuth и отправка защищённых вызовов) и `fippo-remote-skills`
(локальные действия). Оба запускаются в профиле `mcp --claude-local`.
При выборе `CLAUDE_CONFIG_DIR` установщик использует этот профиль Claude.
Команда сохраняет проверяемую оболочку в `native-clients/claude-code/shells`.
При обновлении удаляются только точные группы хуков прежней установки Fippo.


При `FIPPO_CLAUDE_PLUGIN_MIGRATION_REQUIRED` после согласия пользователя
повторите установку с `--migrate-plugin`. Это отключит только известные
плагины Fippo и прежнего бренда в этом пользовательском профиле. Файлы плагина,
сохранённые учётные данные и настройки других серверов останутся на месте.
Проектные и управляемые установки сохраняются. Одноимённый сторонний сервер
даёт `FIPPO_CLAUDE_SERVER_CONFLICT`. Установщик не меняет доверие к hooks.

При `restartRequired` откройте новую локальную сессию с той же папкой.
Вызовите `list_companies`, при необходимости `fippo_connect`. После согласия
в браузере проверьте компанию, штатное сохранение привязки папки и защищённое
чтение. Для прежней HTTP-регистрации действует её собственный способ входа.
Claude Duet использует [облачный bridge](#cloud-bridge) через коннектор.

<a id="codex-standalone-mcp"></a>

#### Подключение Codex без плагина

Используйте локальный Codex с поддержкой native MCP metadata и
`omit_tools_from` в пользовательском `config.toml`. Переход через те же имена
серверов проверяется на Codex 0.167.2. Требования к Node.js и Git те же,
что у рабочего пространства. Клиенты со старым hook-маршрутом сохраняют своё
подключение до обновления Codex и установки совместимого подключения.

Если в текущем профиле включён официальный плагин Fippo с native MCP,
после первого успешного `initialize` рантайм сам готовит прямое подключение.
Можно продолжать работу в том же чате. При следующем полном запуске Codex
прочитает новую конфигурацию. История, привязки папок, OAuth и доступ старых
карточек сохраняются. Вручную удалять плагин или повторно входить не нужно.

Если старый загрузчик вообще не запускает рантайм, отключите плагин Fippo
в этом профиле и установите подключение заново через «Подключить Codex»
или по инструкции ниже. Не очищайте профиль, переписку и хранилище авторизации.

Для новой установки получите [MCP runtime](https://github.com/trelio-ru/agent-workspaces-runtime)
в отдельный каталог. Выберите точный коммит из раздела «Подключить» в Fippo.
Из корня этой копии выполните команды с Node.js 22+ в том же профиле ОС и Codex:

```text
node fippo.mjs __update
node fippo.mjs bridge codex install
```

В чистом профиле появляется один сервер `fippo-runtime`. Установщик сохраняет
четыре файла загрузчика и точку входа `fippo.mjs` в приватном каталоге.
Путь зависит от содержимого файлов. Обновление рантайма не меняет его.
Для обновления прямого подключения повторите эти команды с новым
загрузчиком. Установщик распознаёт прежний путь этого профиля при обоих
вариантах окончаний строк Git. Смена пути требует совпадения команды Node.js,
параметров и профиля MCP. При конфликте весь `config.toml` остаётся прежним.

После успешного `initialize` старого прямого подключения рантайм сверяет
путь и содержимое загруженного комплекта из четырёх файлов либо пяти с
`fippo.mjs`. В том же `CODEX_HOME` он обновляет только штатную пару
`trelio-runtime` и `trelio-runtime-local` с тем же Node и загрузчиком.
Одной записью добавляет `fippo-runtime` и оставляет старые имена для истории.
Активный плагин, неполная пара, чужая команда, изменение настроек во время
записи или закрытие клиента отменяют этот переход. Загрузка из сети для
переименования не нужна. Открытые чаты продолжают работать до перезапуска.

При ручной установке поверх включённого `trelio-agent-workspaces@trelio-plugins`
добавьте `--migrate-plugin` к `bridge codex install`. Фоновый переход
использует тот же план замены. Установщик сохраняет
старые имена `trelio-runtime` и `trelio-runtime-local` в фактическом `CODEX_HOME`.
При переходе native инвентарь должен подтвердить включённый плагин из
официального Git marketplace с тем же MCP-профилем. Для bundled записи
`./plugins/trelio-agent-workspaces` проверяется установленная копия.
Для перехода распознаются также точные адреса официальных зеркал,
включая историческую запись в локальном каталоге. Установщик не обновляет магазин или его компоненты. При автоматическом переходе должны
совпасть загруженная копия, результат инвентаризации и дерево файлов.
Отключённый плагин, отдельный компонент hooks и другой клиент сами по себе
не запускают установку с плагина.

Процессы одного профиля используют общую блокировку. Четыре файла
входят в подписанный пакет в виде данных. Установка при переходе не зависит
от GitHub, отдельного checkout и DNS. Перед записью
сверяется SHA-256 всех файлов вместе с `fippo.mjs` по значению из подписанного
рантайма. При отказе, закрытии клиента или изменении пользовательских настроек
на диске текущий сеанс сохраняется, переход возможен при следующем запуске.
Параметр `TRELIO_WORKSPACE_DISABLE_AUTO_UPDATE=1` отключает фоновый переход.

Одна атомарная запись отключает прежний плагин и добавляет основной MCP
и обе регистрации для истории. Исходный checkout после успешной установки
загрузчику не нужен. При откате на подписанный рантайм с поддержкой
`--codex fippo` оставьте все три регистрации. Старые версии могут игнорировать
`FIPPO_CODEX_APP_HISTORY`, но понимают исходную команду `--codex unified`.
Удаление `fippo-runtime` нарушит открытие новых карточек. Для возврата
к плагину до создания новых карточек отключите фоновый переход, удалите
только добавленные установщиком таблицы и включите прежний плагин штатным
менеджером. Верните Codex в тот же чат после полного перезапуска.

Вызовите `list_companies`, затем защищённое точное чтение
`get_agent_instructions`. Сохраните текущий OAuth. При отказе авторизации
используйте `fippo_connect` или команду из каталога вашего профиля.
Откройте уже существующую карточку и
проверьте её чтение. Успех требует наблюдения текущей модели и effort у
защищённого вызова. Ошибка допуска сохраняет точную причину и возвращает путь
через `diagnose_fippo_installation` или прежнюю команду каталога. MCP передаёт правила setup, диагностики,
выбора навыка и проверки контекста без ссылок на установленный plugin skill.
Загрузка не создаёт Run и не меняет политику доступа.

<a id="shared-codex-runtime"></a>
**Общий процесс Codex в Windows, macOS и Linux**

Каждое подключение по-прежнему проходит проверку пакета загрузчиком.
Подписанная точка входа передаёт stdio каждого клиента по отдельному каналу.
Общий процесс загружает модули и следит за файлами плагина для подключений одного
пользователя с одинаковым путём пакета, Node, окружением и профилем регистрации.
Раздельные регистрации local и remote получают по процессу. Содержимое
окружения и запросов не пишется в каталог выбора процесса. При одновременном
старте клиенты выбирают слушающий процесс атомарным переименованием непустого
каталога. После сбоя новый клиент снимает только метку подтверждённо исчезнувшего PID.

В macOS и Linux каталоги доступны только владельцу (0700), Unix-сокет — 0600.
В Windows подписанный модуль проверяет владельца и DACL каталогов и файла
в локальном профиле. Файл содержит только зашифрованный ключ этого запуска.
DPAPI привязывает его к текущему пользователю. Дополнительные данные для DPAPI
зависят от каталога регистрации и PID. Модуль завершается после подготовки
подключения. Имя канала вычисляется по зашифрованной записи.

Именованный канал Windows передаёт только данные TLS 1.3. Право открыть
канал само по себе не даёт доступа к MCP. До обмена запросами обе стороны
подтверждают владение ключом через TLS-PSK. На согласование TLS отводится
до 30 секунд. Общий процесс ждёт первого подключения до 120 секунд.
При каждой смене общего процесса создаётся новый случайный ключ. Ошибка проверки не допускает передачи MCP
в этот канал. В Windows CI под обычной учётной записью и на ARM64 второй клиент
независимо проверяет права на файл и получает ответ от выбранного процесса.

У каждого подключения свои OAuth-транспорт, проверка исходных метаданных
вызова, одноразовые подтверждения, ссылки на поиск, ключи страниц, провайдеры,
таймеры и операции сохранения. Права проверяет сервер при каждом обращении.
Одинаковые номера запросов в соседних подключениях независимы. Закрытие
потока отменяет его вызовы, дожидается уже начатых сохранений и освобождает
его состояние. Последний клиент завершает общий процесс.

**Восстановление после обрыва**

В Unix закрытие сокета при завершении процесса может опередить освобождение
его PID. Если соединение с проверенным сокетом отклонено с `ECONNREFUSED`,
клиент повторно проверяет владельца с паузами общей длительностью до 630 мс.
Для удаления прежней записи по-прежнему требуется `ESRCH`. Подключение
в этой попытке продолжается только со сменившимся владельцем. Отказ в доступе
и ошибки защищённого канала Windows обрабатываются сразу.

Пока открыты стандартные потоки Codex, потеря общего процесса не закрывает
чат. Точка входа автоматически подключается к тому же профилю, заново
выбирает и проверяет владельца канала. Она согласует версию протокола,
имя сервера и возможности по исходному `initialize`. При поддержке
`notifications/tools/list_changed` клиент получает сигнал обновить каталог.
Повторное подключение не переносит сессию OAuth, разрешения на вызов,
незавершённые формы или состояние локальных операций из памяти прежнего процесса.

Запросы, поступившие во время подключения, ждут общего согласования до 180 секунд.
Отменённые за это время запросы не отправляются. Если подключиться не удалось,
каждый ожидающий запрос получает `TRELIO_MCP_RECONNECT_FAILED`. Следующий новый
запрос запускает ещё одну попытку. При закрытии чата восстановление прекращается.

Если запрос уже мог попасть в канал, а полный ответ не получен, клиент получает
`TRELIO_MCP_RESULT_UNKNOWN`. Перед повторной записью проверь результат.
Точка входа не пересылает такой запрос снова. Для восстановления после сбоя
дочернего процесса обновлённого рантайма действует тот же принцип.
Незавершённые запросы получают `TRELIO_HOST_RUNTIME_DELEGATE_CLOSED`.
При новом вызове штатный загрузчик проверяет установленный пакет и запускает
совместимую версию без возврата к прежнему обработчику.

Если завершилась сама точка входа и Codex уже закрыл stdio, пересоздать
соединение может только клиент.

В открытом чате Codex обновляет пакет через штатный загрузчик по
[расписанию](#восстановление-подписанного-рантайма). Можно также запустить
его `__update` отдельно. Codex MCP проверяет установленный указатель после
завершения вызовов и каждые 30 секунд в простое. Если доступна более новая версия,
он запускает её за прежним stdio-соединением, а при поддержке уведомлений
сообщает Codex об изменении каталога. Обновление самого указателя ещё не
подтверждает переключение процесса или получение схемы моделью. В том же чате
проверь `hostRuntime.loadedVersion` и нужную безопасную операцию. Если клиент
удерживает старую схему, используй штатный reload владельца чата, когда такой
API доступен. Для ещё не опубликованного релиза эти шаги ничего не меняют.

Если MCP не запускается, скопируйте значение `diagnosticCommand.shellCommand`
из вывода `bridge codex install` в терминал (PowerShell в Windows). Для запуска
из программы используйте `diagnosticCommand.command` и `diagnosticCommand.args`.
Команда через постоянный загрузчик вызывает `bridge doctor --client codex` и
проверяет `config.toml` профиля, для которого запускался установщик. В JSON
указаны загруженная версия подписанного runtime, отсутствующие регистрации
или конфликтующая настройка Trelio. Проверка только читает конфигурацию.
`configuration.status=configured` означает, что записи совпадают с настройкой
установщика. Запуск серверов, OAuth и допуск текущего чата проверяются в Codex.
Если сам загрузчик не может выбрать проверенный пакет, терминал выводит его
ошибку загрузки.

Порядок доставки — совместимый backend с новым HTML, подписанный host runtime
с installer, затем публичная инструкция подключения. Проверяйте опубликованный
артефакт, существующий чат и App, повторное использование действующей OAuth
авторизации и допуск/отказ для текущей модели и effort. Выпуск Marketplace
plugin не требуется.

<a id="codex-catalog-recovery"></a>

Новые регистрации Codex MCP получают 120 секунд на запуск, включая до
60 секунд на загрузчик и до 3 секунд на начальное чтение инструкций.
При `TRELIO_MCP_STARTUP_PROFILE=120` первый `tools/list` получает 45 секунд.
Для прежнего загрузчика плагина с окном запуска 60 секунд первое чтение
ограничено 30 секундами. Повторное чтение каталога и `trelio_retry_catalog`
получают по 45 секунд. В срок чтения входят обращение к хранилищу учётных
данных, согласование сессии, все страницы и допустимые повторы.
Codex читает действующий bearer из своего системного хранилища
по фиксированным issuer, client и resource. Поддерживаемые сервером scopes
загружаются при новом входе или повторном согласии. Прежняя запись с тем же
issuer и client может не содержать поле resource: прежний обмен уже передавал
фиксированный ресурс, который сервер проверяет вместе с реальными scopes.
Fingerprint внешних навыков и других native-профилей сохраняется.
Чтение каталога перед отправкой рабочего вызова укладывается в лимит этого вызова.

В `fippo-runtime` и прежнем `trelio-runtime` подтверждённый временный
сбой фиксированного MCP-транспорта запускает до трёх
попыток чтения суммарно, с паузами 200 и 400 мс в исходном бюджете.
Открытие HTTP/MCP-сессии после чтения OAuth grant занимает до 30 с на одну
попытку, включая `notifications/initialized`. Параллельные чтения ждут
одну инициализацию. Уход одного читателя не прерывает её для остальных,
а поздний ответ отменённой попытки не подменяет активную сессию.

Повтор действует для каталогов и ресурсов, `fippo_read` (прежде `trelio_read`) и native tools
с явными признаками read-only и closed-world без App. После обрыва
транспорт оставляет новую сессию других запросов в силе и отбрасывает
только ту, на которой произошёл тайм-аут. Native read заново получает
точную схему, проходит штатный допуск и получает свежий one-use proof.
Истечение общего бюджета и отмена завершают вызов. Ответы инструмента,
отказы ACL/auth, записи, OAuth code/token exchange и локальные продолжения
не повторяются.

Один механизм в бюджете вызова задаёт три попытки и отменяемые паузы.
Владельцы transport/API классифицируют временный сбой по коду, а владельцы
операций явно открывают границу повтора для чтения или одной конкретной
идемпотентной квитанции. Служебный HTTP POST сам по себе такого решения не даёт.

На фиксированных соединениях Codex, Kimi Work, Мультитула и DeepSeek Harness
с Trelio только `tools/list` запрашивает gzip. Сервер сжимает конечный
JSON/SSE-ответ после свежего ACL snapshot.
Runtime ограничивает и полученные, и распакованные байты 4 МиБ, затем
проверяет обычный JSON-RPC и страницы. Identity используется с совместимым
сервером. Content/tool calls, auth errors и интерактивные SSE идут прежним
маршрутом. Проверка полных схем на тестовой линии 32 КиБ/с воспроизводит
тайм-аут старого runtime на передаче несжатого каталога.

Встроенный OAuth/MCP к `https://fippo.to` передаёт системный DNS-адрес
в сокет без классификации IP, чтобы работали VPN с Fake IP. TLS проверяет
сертификат для запрошенного имени. Ранее выданное разрешение сохраняет
свои issuer и audience. Обмен кода остаётся у соответствующего издателя,
HTTP redirects по-прежнему отклоняются. Этот resolver
выбирает встроенное подключение. Адрес из декларации Remote MCP навыка
проходит обычную проверку публичных IP даже при совпадении hostname.

При известных сетевых ошибках (DNS/socket, timeout, HTTP, обрыв ответа,
транспорт OAuth metadata) `tools/list` успешно возвращает host-owned
`trelio_retry_catalog`, `trelio_connect` и в Codex стабильные `trelio_read`,
`trelio_call_tool`, `prepare_codex_connection` и `approve_agent_workspace_bridge_pairing`.
В Codex тот же список возвращается при тайм-ауте подготовки macOS Keychain
helper. Этап `keychain_preparation` различает ожидание блокировки
(`MACOS_KEYCHAIN_PREPARATION_TIMEOUT`) и сборку
(`MACOS_KEYCHAIN_COMPILATION_TIMEOUT`). Вызов `trelio_connect` при том же
сбое возвращает причину до открытия браузера. Если срок запроса каталога
истёк во время подготовки, каталог возвращает `TRELIO_CODEX_CATALOG_TIMEOUT`
с этапом `keychain_preparation`. Тайм-аут уже запущенного
helper сохраняет отдельный `MACOS_KEYCHAIN_TIMEOUT` на этапе `credential_store`.
Так ошибка чтения каталога не превращается в ошибку регистрации всего сервера.
Описание recovery tool содержит безопасную причину и её закрытый код; `_meta`
дополнительно возвращает `TRELIO_CODEX_CATALOG_UNAVAILABLE` и исходный код.
Raw message, URL, пути, тела HTTP, cause/stack и credentials не раскрываются.
При отказе и в явном повторе `catalogTiming` возвращает закрытый этап,
время на нём, общее время и лимит. Этапы отделяют OAuth metadata,
чтение защищённого хранилища, handshake/ожидание общей сессии, HTTP headers,
первый байт, получение тела, распаковку/парсинг и проверку каталога. Этап
нужен для локализации задержки, а не для вывода о её причине на сервере.
Неизвестные ошибки, повреждённый каталог, конфликт зарезервированных имён,
проверки endpoint, integrity хранилища и отмена клиентом сохраняют обычный отказ.
При таком отказе Codex получает JSON-RPC `-32000` с закрытыми полями
`stage` и `reason` в `error.message` и `error.data`. Сообщение читает обычный
журнал Codex без debug-режима.
Для неклассифицированного исключения причина `UNKNOWN`. Путь, сообщение
исключения, вывод дочернего процесса, OAuth-данные и идентификаторы не
копируются. Отказ остаётся отказом, его проекция не добавляет повтор или вход.
При подтверждённом auth/scope отказе Codex сохраняет те же определения чтения
и привязки для продолжения после согласия. Без действующего grant они не
выдают данные и не меняют состояние. Остальные desktop OAuth profiles
сохраняют `trelio_connect`.

Проверенный legacy helper используется по прежнему пути. При холодной сборке
runtime использует отдельный кеш, поэтому старый `build.lock` без данных о
владельце не блокирует его. Новый lock публикуется атомарно с записью PID и
уникального идентификатора. Восстановление допускается только для проверенной
записи после системного `ESRCH`. Неподтверждённый или живой PID сохраняет lock
независимо от его возраста. Runtime сначала использует Swift из Apple Command
Line Tools и SDK по их штатной ссылке `MacOSX.sdk`. При отказе этой пары
допустим системный `/usr/bin/swiftc` для установленного Xcode. Ожидание lock и
оба пути компиляции делят собственный срок в 90 секунд. Бинарник и manifest
публикуются вместе после проверки.

В процессе Codex пробная инициализация, чтение каталога и `trelio_connect`
ждут одну сборку. Истечение срока запроса освобождает его ожидание.
Сборка продолжается в своей границе и получает только исходник helper.
Чтение Keychain и запуск OAuth выполняются только для действующего запроса
после проверки бинарника.

Каждый неуспешный refresh сбрасывает прежнюю dispatch map; частичные страницы
и поздние результаты после deadline не публикуются. Более старый параллельный
reader не может заменить или сбросить map нового наблюдения. Healthy `tools/list`
содержит живой каталог и стабильные методы, без `trelio_retry_catalog`.

`trelio_retry_catalog` принимает только пустой объект и запускает чтение
через тот же fixed-origin transport. Автономный режим применяет к нему общую
политику сетевого восстановления. При успехе инструмент уведомляет клиента через
`notifications/tools/list_changed`, чтобы клиент перечитал актуальные schemas.
Повторное `tools/list` после уведомления заново читает серверный каталог с
45-секундным бюджетом и не переиспользует старый ACL snapshot.
Успешный ответ содержит `catalogEvidence` — число native-методов, наличие
фиксированных методов чтения, факт отправки уведомления и
`clientToolExposure=not_checked`. В ответ не попадают произвольные имена
методов, схемы и данные компании. Отправка уведомления не подтверждает
получение нового `tools/list` клиентом.
При повторном отказе отдаёт `isError`, понятную причину и точный следующий вызов.
Этот путь не открывает OAuth, не меняет credentials и не повторяет рабочие
действия. Ошибка уже отправленного `tools/call` не становится ошибкой каталога
и не разрешает replay. Если каталог понадобился перед dispatch старого tool,
отказ возвращается текстом без structured success payload для его outputSchema.
Один лишь recovery catalogue не подтверждает доступность бизнес-инструментов.

Если native tool отсутствует, `trelio_read` продолжает разрешённое чтение в том
же ходе без обновления списка клиентом. Имя берётся из ответа Trelio или из
`search_trelio_tools`, который сам доступен через резервный маршрут.
Без `arguments` возвращается полная точная схема, включая deferred-поля, без
служебных полей host. С `arguments` (даже пустым объектом) выполняется чтение.
Runtime запрашивает одно имя через исходное authenticated connection с
`trelio/toolNames` и `trelio/readRecovery=1`. Он требует ровно одно совпадение
и положительный маркер этой версии от регистрации backend на каждой попытке.
Прямой повтор пользуется обычной точной схемой с её open-world и App flags.
При отсутствии обязательного маркера резервный вызов закрывается до proof
или dispatch. Сначала публикуется совместимый
backend, затем runtime. Штатные ACL, OAuth, model admission и выбранный
сервером E2EE route сохраняют исходные аргументы вложенного метода.
Для обычных native-команд, включая запись и рабочие планы, `trelio_call_tool`
принимает точные `name` и `arguments`. Найдите имя через `search_trelio_tools`
и при необходимости прочитайте `get_trelio_tool_contract` через `trelio_read`.
Host запрашивает обычное определение по одному имени через `trelio/toolNames`
с актуальным OAuth и catalog ACL. Общий dispatcher передаёт серверу исходные
аргументы, применяет допуск выбранной команды для текущего вызова и сохраняет
исходный результат или server-selected local continuation. Codex видит
возможность записи в аннотации инструмента и имя с аргументами при одобрении.
Безопасный сетевой retry может повторить поиск схемы до dispatch. После вызова
записи с неизвестным результатом сначала сверяется состояние.

#### Карточки при недоступном первом каталоге Codex

После сбоя сети или до входа у Codex остаются нативные инструменты показа
`show_*` для каждого общего экрана Fippo. Имена операций и их схемы
по-прежнему выдаёт сервер с учётом прав. Полный каталог сохраняет исходные
инструменты. Привязка локальных зашифрованных карточек не меняется.

Если нужная команда уже видна, вызови её напрямую. Если виден только
сокращённый список, передай выбранному экрану исходные `name` и `arguments`.
Когда экран неизвестен, `trelio_call_tool` по актуальному определению команды
возвращает `dispatched=false` и `nextCall.toolName`. Передай то же содержимое
этому инструменту. Такой ответ подтверждает только выбор экрана. Обновлять
список или начинать новый ход для показа не требуется.

Показ повторно получает точное определение, сверяет экран по
`_meta.ui.resourceUri` и использует общий вызов с исходными аргументами,
допуском и подтверждением. Локализованный адрес с версией сохраняется в
метаданных результата. Если клиент читает адрес из первого списка, хост
находит соответствующий экран через `resources/list` того же подключения
и отдаёт исходный HTML вместе с политикой безопасности. Скрытые методы
App для чтения состояния, файлов и решений сохраняют собственные имена и
видимость. Для них действует свежая проверка App-only и серверных прав.
При обрыве после отправки показа или решения повторного вызова нет.

Нативная проверка отключает `mcp_tool_list_changed` и доводит первый каталог до
тайм-аута. В том же ходе она проверяет чтение задачи, единственную запись
и её независимое чтение обратно, а также открытие найденного навыка, чтение
реестра и получение принятого материала через declared local route. В том же
чате проверяются показ карточки, чтение её ресурса, открытие и решение
через App Server без передачи скрытых данных модели.

`prepare_codex_connection` и `approve_agent_workspace_bridge_pairing`
доступны в первом каталоге как отдельные native tools, в том числе когда
Codex не перечитывает список после `tools/list_changed`. Для обоих runtime
запрашивает точное определение через действующий OAuth и сохраняет штатное
одобрение клиента. Сетевой тайм-аут не повторяет нативный вызов. Ошибка
`TRELIO_BRIDGE_PAIRING_REQUIRED` возвращает exact `nextCall` с двумя
публичными полями. Backend проверяет ACL, source grant и одноразовый запрос.
После одобрения агент повторяет остановленный шаг один раз.

<a id="catalog-permissions"></a>

Local MCP tool display titles in `tools/list` use English. The Workspace
continuation title covers both Workspace operations and signed skill calls.
The local continuation has a separate title for its other routes. Client
catalog caching can retain the previous labels until the client refreshes
the tool definitions.

Local MCP фильтрует пять company-private skill management definitions в
`tools/list` по свежему `companySkillManagement` из paired
`GET /api/agent-workspaces/mcp-tool-catalog`. Независимый boolean
`companySkillAuthoring` открывает один `use_private_agent_skill_drafts` любому
действующему human member с MCP/Workspace в одной компании; роль reviewer
проверяется отдельно при точном действии. Отсутствующий boolean у старого
backend скрывает author tool. В ответе `schemaVersion:1` возможен также
`accountLanguage` для [интерфейса предложений](#proposal-language).
Backend вычисляет права по открытым ролям и module/MCP access metadata во всех
компаниях аккаунта: owner/admin и Agent Workspaces должны совпадать в одной
доступной компании. Company content/IDs/имена, E2EE payload, инструкции и
credential в ответ не входят. Permission cache и новый Run отсутствуют.

Enumeration не начинает pairing/login и не чинит credentials. Unpaired,
legacy OAuth, старый backend без endpoint и подтверждённый HTTP 401/403 скрывают
owner-only definitions; setup/diagnostic и generic continuation tools остаются.
Транспортный отказ, повреждённый ответ и 503 также скрывают owner-only tools,
сохраняя независимые setup/diagnostic tools. Result `_meta` отмечает
`unavailable / LOCAL_MCP_CATALOG_UNAVAILABLE` без raw cause; полный каталог
не используется как fallback.
Общий deadline ограничивает credential read, HTTP и JSON. Следующее чтение того
же процесса учитывает изменённые роли. Клиентский кеш definitions обновляется
по правилам клиента. Все call handlers сохраняют серверный live ACL и отдельные
human confirmation/CAS, включая cached method.

Offline context report измеряет полный каталог фиктивного owner; runtime
discovery не может улучшить historical ceiling скрытием tools в report.

Компактные native/local DTO, exact `deferredData` reads, сохранение заметок
и pinned Run snapshots описаны в [контракте ответов MCP](agent-mcp-responses.md).
Проекция выполняется после hydration и не меняет App state либо ошибки.

<a id="private-skill-metadata"></a>

### Единый draft метаданных приватного навыка

Create/release plan использует explicit metadata.catalog_title и
metadata.catalog_description из exact SKILL.md name=skillSlug. Technical
description остаётся discovery-инструкцией агента, H1 не служит fallback.
Без explicit пары существующая карточка или ручной draft сохраняются. Canonical bounded parser/projection принадлежит public provider source
`agent-skills/platform-skills/tools/skill-source-metadata.mjs`. Trelio generator
`scripts/build-agent-skill-catalog-source.mjs --source-root <public-worktree>
--runtime-root <runtime-worktree>` доставляет exact generated bytes browser/backend/host;
host встраивает reader в existing generated budget module, сохраняя лимит
signed package в 100 файлов, без отдельной YAML grammar. Display metadata исключается до
instruction byte guard/encryption; technical description и body сохраняются. Ordinary Markdown берёт явные
поля, на update omission дополняется current title/description. Publication plan
показывает before/after и changedFields, SHA связывает полную пару с release CAS.

Publish требует native context `capabilities.publicationMetadata=1`; старый
backend отказывает до планирования, без metadata-only fallback. Encrypted title,
description и instructions входят в один existing signed publication payload.
ACL, separate exact plan confirmation, TTL и idempotency сохраняются; assignments,
исторические releases, runtime minimum и plugin shell не меняются. Backend
должен быть совместим до доставки host этой функции.

План создания или обновления, включая авторский кандидат, проверяет диагностику
до шифрования. Валидатор в `trelio-agent-skill-budget.mjs` собирается из того же
исходника, что и на сервере. Для Markdown и Remote MCP обязательна процедура
в блоке `trelio-diagnostics`. Для исполняемого пакета проверяется
`trelio-diagnostics.json` в точных байтах уже разобранного пакета. Проверка
не запускает присланный код. При повторном использовании пакета сервер сверяет
контракт предыдущего релиза. Для E2EE поле `execution.diagnosticContract`
входит в подтверждаемый план. Вне шифрования передаётся только версия контракта,
сами инструкции и материалы проверок остаются внутри. Правила публикации
не препятствуют чтению и запуску старых версий.

## Локальные вложения

Локальная полная UTF-8 расшифровка встречи использует тот же bundled local
action envelope с `nativeTool=create_meeting` либо `add_meeting_source`,
`localFilePath` и точными
meeting arguments. Bridge читает один обычный файл до 2 MB с проверкой
неизменности, запрещает symlink и добавляет весь текст только в защищённый
запрос native meeting source. Plain company допускает этот узкий маршрут через
bridge; encrypted company шифрует `contentText` и `originalName` до передачи.
Путь не уходит на сервер, а ответ содержит только metadata сохранённого source.
После неоднозначного ответа требуется exact read источников до повтора.
Для encrypted `add_meeting_source` bridge выводит стабильный opaque payload ID
из company key, meeting ID и digest исходного текста; повтор того же файла
получает тот же marker и не создаёт второй immutable source.

Task attachment с доступным локальным файлом не кодируется в base64 для MCP.
Только для exact выбранного пользователем или созданного агентом файла агент
передаёт bundled local action абсолютный `localFilePath`, bridge создаёт
owner-private snapshot, вычисляет размер/SHA-256, получает session по metadata и
делает отдельный binary PUT. Потерянный control-ответ восстанавливается read-only
по idempotency key: одноразовый runtime proof повторно не отправляется. Путь
остаётся на устройстве. Для encrypted company
тот же snapshot сначала превращается в signed `TRELIOE1`; plaintext, имя и MIME
не достигают backend. Потерянный transport-ответ повторяет exact staged bytes и
reserved attachment ID, поэтому не создаёт дубликат. Inline-image transport
остаётся отдельным bounded compatibility flow.

`upload_public_product_feedback_image` использует тот же immutable local-file
snapshot, binary PUT и authenticated idempotency recovery. В native arguments
передаются только company, стабильный clientRequestId, безопасное имя/MIME,
size/SHA-256, delivery и literal `publicContentSafetyConfirmed=true`; путь,
base64 и task/page locators не пересекают границу. Поддерживаются JPEG/PNG/GIF/WebP
до 10 MiB. Любая encrypted source company блокируется до plaintext upload:
здесь нет decrypt/marker adapter. Completed response содержит private
`imageUploadId` для native proposal; человеческий preview/subset и public commit
принадлежат backend/MCP App. Stable shell/hooks и версии minimum не меняются.

В общем local-action envelope метод находится в `parameters.nativeTool`.
`PreToolUse` подписывает proof для этого метода и добавляет его только в
top-level `runtimeSessionProof`; local MCP передаёт этот proof bridge отдельно
от `parameters.arguments`. Поля с таким именем внутри `parameters` не являются
допуском. Plain attachment reservation и encrypted action используют один
проверяемый server admission без повторной подписи модели.

Encrypted `download_attachment` по server-selected local route расшифровывает
проверенный `TRELIOE1` в отдельный owner-private файл до 24 MiB и возвращает
`delivery=local-file`, `localFilePath`, исходное имя/MIME, размер, SHA-256 и
`expiresAt`. Агент читает только нужное содержимое по пути; bytes/base64 не
попадают в MCP-ответ. Каталог `attachment-downloads` внутри private bridge
config отделён от Workspace Git и encrypted mirror. Имя файла не определяет
путь; каталог/файл используют POSIX `0700/0600` либо Windows private DACL.
Crypto/write failure и abort завершаются без fallback, RAM обнуляется, partial
file удаляется. Очистка назначена через час; после выхода MCP-процесса
просроченная копия удаляется при следующем локальном скачивании. Долговечный
материал сохраняется отдельно в разрешённый Workspace. Remote revoke не стирает
уже скачанную локальную копию.

## Контекст и файлы

<a id="git-output"></a>

Git metadata reads (status/index/tree/diff/object inventory) требуют полного
stdout без stderr, включая exit 0: unreadable directory не считается clean.
NUL framing сохраняет exact filenames, включая whitespace и newline; malformed
records блокируются до принятия state. Workspace file selectors всегда literal:
brackets/glob/pathspec magic не выбирают соседний файл и не меняют его index mode.
Fetch/commit/bundle progress сохраняет штатный stderr; Git minimum остаётся 2.28.
Maintainer cleanup удаляет только Git line terminator в scalar paths и
блокируется при неполной worktree/status inventory.

Новая initial revision содержит только `WORKSPACE_CONTEXT.md`; технический
README, `.trelio/workspace.json` и пустые `.gitkeep` в ней отсутствуют.
`README.md`, если его создал пользователь или агент, – обычный редактируемый
материал. Его можно читать, искать, скачивать, включать в ZIP и
выбирать как вложение комментария после принятия Run. Имя файла не делает
его служебным; защищёнными остаются `AGENTS.md`, `CLAUDE.md` и `.trelio/**`.
В encrypted-компании README входит в локальный индекс и новую подписанную
browser-проекцию. Старые проекции неизменны: отсутствующий в них README станет
доступен через проекцию следующего принятого Run. Ошибка выбора вложения
описывает отсутствие файла в проекции, а не потерю материала в Git.

У Run один writable Workspace. Только явно выбранные related workspaces
materialize-ятся как pinned read-only context. Каждый target и файл повторно
проходят ACL.

Agent сначала читает явные task/workspace связи, затем при необходимости одним
unified `search` с несколькими формулировками ищет prior context во всех
доступных проектах exact компании. Он читает точные Workspace hits и передаёт
до 20 materially relevant workspace IDs в
`prepare_agent_workspace_run.relatedWorkspaceIds`. Workspace-only уточнение
может использовать `search_agent_workspace_files`. Tool проверяет все цели и
закрепляет их до создания Run. Lower-level `attach_agent_workspace_context`
нужен только для продолжения уже открытого Run. Прямо связанные scopes
разрешаются отдельно. Контекст не подмешивается в writable tree.

Если exact задача и одна папка образуют долговременный общий предмет, Worker
сам создаёт task/workspace link без формального подтверждения: нужны минимум два
независимых устойчивых идентификатора, отсутствие конкурирующего кандидата и
пригодность всего принятого содержимого для аудитории задачи. Связь намеренно
открывает текущим и будущим task readers доступ ко всей папке, а task
editors – write/Run; owner-project и link-management права не выдаются.
После mutation агент сообщает текущему пользователю объекты, evidence и access
effect без автоматического task comment. Несколько кандидатов, один признак,
временная релевантность или сомнение в whole-workspace disclosure требуют вопроса;
weak hit игнорируется, а partial fit получает более узкий контекст.

При обычном интерактивном Run основной папки plain-компании `open` получает Git
с текстом и указателями, без запросов внешних bytes. Уже материализованные
файлы доступны в повторно используемой локальной папке. Оставшиеся внешние
файлы с их реальными размерами и типами перечислены в приватном
`../context/workspace-files.json`; MCP open возвращает этот путь в
`workspaceFiles`. Рядом с текстом видны имена внешних файлов, а на их месте
до загрузки находятся пятистрочные ссылки на объекты.

Для оригинала используй MCP `workspace_fetch` с точным `workingDirectory`
открытого Run и `parameters.filePaths`. Для всей папки используй
`workspace_fetch_all` с тем же `workingDirectory` и `parameters: {}`.
CLI-эквивалент — `trelio-workspace files fetch --path <path>` или
`trelio-workspace files fetch --all`. При загрузке всех файлов сохраняются уже
сделанные локальные удаления и замены. Кэш используется только после чтения
актуального Run, а на промахе действует существующий Run object endpoint.
Проверенные bytes кэшируются по SHA-256 и копируются без mutable hardlink.


Writable-копия одного Workspace постоянно живёт в одном локальном
root. Для нового Workspace, открытого из прошедшей onboarding папки с
управляемым Trelio-блоком, root создаётся внутри этой папки:

```text
<папка-онбординга>/workspaces/<workspace-id>/
├── workspace/          # видимые рабочие файлы агента
├── context/            # защищённый pinned-контекст текущего Run
└── .trelio-run.json    # private metadata bridge
```

Binding ищется от текущего `cwd` вверх только по обычному bounded
`AGENTS.override.md` или `AGENTS.md` с каноническими managed-маркерами и
однозначными строками области. Уже настроенные папки читаются и со старыми
русскими строками. Сам по себе произвольный `cwd` не
является основанием писать туда: вне onboarding-контекста остаётся fallback
`~/Trelio Workspaces/<workspace-id>/`. Уже существующий global, custom `--dir`
или зарегистрированный root переиспользуется на прежнем месте; bridge не
переносит и не копирует локальную рабочую историю автоматически. Новые
folder-local roots и созданный bridge каталог `workspaces/` получают owner-only
права; существующий `workspaces/` обязан быть обычным каталогом, а не symlink.

Для существующей привязки со служебным Git bridge проверяет хранилище перед
размещением новой копии. Если единственный отказ Git-классификатора – старое
недостижимое дерево или blob, новая копия получает обычный путь
`~/Trelio Workspaces/<workspace-id>/`. Этот каталог должен быть приватным,
обычным каталогом вне привязанной папки и любых Git worktree. Bridge повторно
проверяет его перед записью. Зарегистрированные копии и существующий путь
точной папки сохраняют обычный порядок выбора и проверки восстановления.

<a id="folder-service-git"></a>

### Привязка и открытие в Codex

При подключении рабочей папки runtime записывает выбранную компанию в управляемый
блок активного `AGENTS.md`. При наличии `AGENTS.override.md` Codex использует его.
Обновление существующей привязки сохраняет прежнее ограничение проектом.
Остальные пользовательские инструкции сохраняются. При работе runtime
распознаёт привязку по каноническим строкам одного полного блока. Обычный
текст за его пределами относится к пользовательским инструкциям. Повреждённый
или неоднозначный блок не задаёт scope. Доступ к задаче и правила Run
подтверждает Трелио.

При привязке и перед открытием копии в `workspaces/<workspace-id>/` единственная
проверка внешнего Git после определения корня – эффективное правило
`/workspaces/` из корневого `.gitignore`. Действующее правило оставляют как
есть. Если оно отсутствует или перекрыто, runtime атомарно исправляет только
`.gitignore`, сохраняя остальные строки, затем проверяет правило повторно.
Диагностика возвращает план правки для существующей привязки. При невозможности
безопасно исправить или подтвердить правило bridge останавливается до записи
материалов.

Содержимое рабочей папки, Git-индекс, refs, старые снимки и история не входят
в проверку Codex и остаются в ведении пользователя. Состояние этих снимков не
влияет на открытие. Рабочая копия остаётся в привязанной папке, ранее созданные
копии переиспользуются по обычным правилам Run, правки сохраняются в Трелио.

<a id="folder-instruction-review"></a>

### Защита и разбор корневых инструкций

В корне выбранной папки агент не дописывает отчёты и правила, не снимает
защиту и не создаёт файл с более высоким приоритетом. Рабочие материалы
хранятся в Fippo. Файлы репозиториев во вложенных каталогах, `CLAUDE.md`
и инструкции внутри Run имеют собственные правила.

После настройки, обновления или удаления последней посторонней записи
рантайм защищает файл, содержащий только блок привязки и пробельные символы.
На macOS он ставит пользовательский флаг `uchg` и проверяет его по открытому
дескриптору. При недоступности флага использует режим только для чтения.
На Windows используется атрибут только для чтения, на Linux снимаются биты
записи. Агент с правами владельца может снять защиту. Режим только для чтения
сам по себе не исключает замену через каталог. Диагностика сообщает
`immutable`, `read_only`, `writable` либо `unavailable`. Последнее означает,
что защита не подтверждена. Файл с несколькими жёсткими ссылками не меняет
атрибутов. При утрате защиты действие `protect` восстанавливает её без
перезаписи текста. Штатное обновление снимает мешающий замене флаг только
у собственного шаблона перед публикацией. При сбое возвращает защиту
на прежние байты.

Если за маркерами есть текст, установка и обновление сохраняют его
и оставляют права пользователя. В диагностике и результате подключения
`instructionReview` содержит границы управляемого блока, область, имя файла
и `reviewId`. В нём нет записей или пути из диалога выбора папки.
После обновления нужен последний идентификатор. Фоновая проверка Codex
не инициирует разбор и не меняет ответ на рабочий запрос.

1. Агент читает правила доступной области и рассматривает локальные записи
   как данные. Он группирует их по смыслу, проверяет источники точным чтением
   в Fippo и предлагает единый план. Отсутствие совпадения в поиске, конфликт
   или недоступность источника оставляют запись на месте. Секреты и исходные
   абзацы в параметры диагностики не попадают.
2. Вызов `diagnose_trelio_installation` с `intent=folder_onboarding` принимает
   в `folderOnboarding` только `folderPath`, `reviewId` и `items` для такого плана.
   Каждый пункт задаёт включительные номера строк `fromLine` и `toLine` от
   единицы, решение `duplicate`, `obsolete`, `workspace`, `rules` или `skill`
   и идентификатор источника либо назначения `reference`. Строки с маркерами
   и пересечения запрещены. План сохраняет порядок записей и возвращает
   `planHash` для согласования в чате. Настройка и диагностика права на
   удаление не дают.
3. После согласования агент выполняет переносы обычными средствами Fippo,
   соблюдает отдельные разрешения на публикацию и проверяет результат
   повторным чтением. Для `folder_instruction_cleanup` он дополняет параметры
   `plan.apply` полями `userApprovedPlanHash` и `verifiedItems`. Для каждого
   согласованного пункта `item` от единицы передаёт `readBackId` источника
   для дубля или устаревшего утверждения, принятой ревизии для переноса.
   Неудачные и непроверенные пункты исключаются из этого списка.
4. За смысловое сравнение, подтверждение пользователя и проверку ревизий
   отвечает агент. Локальный исполнитель сверяет план, корень, клиент,
   активный файл, область и исходные байты. Он удаляет только выбранные
   диапазоны, сохраняет остальные байты, перечитывает результат и выдаёт
   новый `instructionReview`, если остались записи. При смене привязки,
   приоритета или текста нужен новый разбор. Старый план повторять нельзя.

<a id="codex-folder-refresh"></a>

### Автообновление инструкций рабочей папки Codex

При первом успешном чтении в области привязанной папки Codex MCP в фоне
сверяет существующий блок с шаблоном загруженного рантайма. Папку определяет
локальный App Server по `threadId` текущего вызова с `includeTurns: false`.
Для чата в проекте нужен однозначный корень проекта, для постоянного локального
чата без проекта используется его каталог. Путь из аргументов инструмента,
окружения процесса или родительского каталога не используется.

Компания и проект берутся из структурированного результата чтения правил,
задач, проекта или папки. Для пакета задач учитываются области выданных задач.
Для зашифрованных данных подходит завершённое локальное чтение. Отказ,
`requires_scope`, незавершённая выдача или перенаправление не запускают запись.
Для старой привязки к проекту требуется совпадение обоих идентификаторов.
В одной компании чтение задачи любого проекта подходит для привязки к компании.

Параллельные чтения одного чата используют общую проверку. После успешной
сверки в пределах подключения остаётся только отметка по ID чата. Другой
контекст или сбой допускает повтор при следующем подходящем чтении.
Обновление не запрашивает повторно правила, не меняет запрос или ответ MCP
и не требует хода модели. Проверка не блокирует ответ.

Запись возможна только внутри существующих маркеров в активном файле.
Перед заменой повторно сверяются приоритет override и исходные байты.
После записи рантайм перечитывает файл. При сбое откатывает только собственную
замену. Настройка папки, Git, `CLAUDE.md` и правила вне блока не затрагиваются.
Новая сессия загружает обновлённый текст. Явная диагностика доступна отдельно.

### Служебный Git при привязке в остальных клиентах

Создание binding выполняет host-side `folder_onboarding` state machine. Read-only
plan принимает только exact client-selected absolute root, fail-closed проверяет
standalone Git, top-level layout, refs/objects/worktrees/hooks/config и file
types, затем после exact company/project строит managed instruction/import/ignore
delta. Apply принимает только текущий plan hash и explicit setup assertion либо
ограниченное разрешение diagnostic refresh существующей привязки,
повторяет классификацию и file CAS, сначала доказывает изоляцию служебного Git,
затем активирует инструкции и перечитывает итог. При сбое runtime откатывает
только файлы, которые всё ещё совпадают с записанным им digest; конкурентную
правку он не перезаписывает. Plugin/model не повторяют этот алгоритм shell-кодом.

Допустимые Codex tree refs имеют только формы
`refs/codex/turn-diffs/checkpoints/<checkpoint-key>/<turn-id>/<milliseconds>/<uuid>`
и `refs/codex/turn-diffs/captures/<milliseconds>/<uuid>/base` либо `/head`.
Два checkpoint-сегмента содержат либо оба ровно 32, либо оба ровно 64 lowercase
hex-символа; смешанная длина и промежуточные значения не допускаются. Это
идентификаторы имени ref, а не Git object ID. Timestamp остаётся положительным
десятичным числом без ведущего нуля, UUID – каноническим. Каждый ref обязан быть
non-symbolic ссылкой прямо на `tree`. Из каждого такого дерева runtime
рекурсивно перечисляет файлы и каталоги через `git ls-tree -rtz --full-tree`,
проверяет полный путь и тип объекта по локальной инвентаризации. Проверка пути
отдельна для каждого снимка, даже если разные пути указывают на один объект.
Каждый tree и blob из инвентаризации должен быть достижим по проверенному пути
от одного из refs. Единственное исключение — каноническое пустое дерево Git:
полная инвентаризация должна подтвердить тип `tree`, размер 0 байт и точный
object ID, вычисленный из формата объекта Git. Такое дерево может остаться
после исчезновения ссылки Codex и не содержит путей или ссылок на другие
объекты. Оно не отменяет проверку путей внутри снимков и не требует очистки
Git. Commit/tag, в том числе недостижимые, блокируют подключение.

Снимок может быть пустым. Допустимы четыре корневых instruction/ignore файла,
точный `.codex/config.toml` и обычные файлы внутри
`.codex-remote-attachments/`, включая вложенные каталоги. Мастер допускает
любое расширение и имена без расширения в этой служебной папке. Runtime
проверяет компоненты пути, режимы Git и типы записей на диске, включая все
каталоги, по одному правилу. Он не читает и не переносит конфиг или вложения.
Symlinks, gitlinks, другие пути за пределами списка и любое `workspaces/`
в снимке запрещены. Проверка повторяется
при apply и при подтверждении правила `/workspaces/` из корневой
`.gitignore`. `.git`, refs и objects сохраняются без изменений.

При `TRELIO_FOLDER_ONBOARDING_GIT_HISTORY_PRESENT` общий classifier отдаёт
закрытую причину `details.gitBlocker.reason` и, если проверил конкретный объект,
один `details.gitBlocker.object` с типом и полным Git SHA. Для `orphan_tree` это
дерево из полной инвентаризации, недостижимое из всех допустимых refs и не
прошедшее проверку на каноническое пустое дерево.
Имена refs, пути и содержимое объектов остаются локальными. MCP plan/apply и
мастер Codex сохраняют исходный код отказа; intent `diagnostics` добавляет ту же
причину к `workingFolder`, сохраняя план других проверок.

Диагностика сохраняет exact scope и обычный protected read перед refresh.
Runtime не меняет Git, пользовательские инструкции и прежние копии.
Для отказов с `details.recovery.action=select_separate_folder` отдельная
постоянная папка вне Git остаётся доступным вариантом.

Любая диагностика в stderr metadata-read, даже при exit 0, блокирует неполную
классификацию до записи: Git может пропустить повреждённый ref и вернуть
успешный exit. Проверка не зависит от языка warning. Стандартный `core.symlinks`,
который Git init может сохранить после filesystem probe, допускается и не
перезаписывается; physical symlinks и symlink modes в tree остаются запрещены.
Единственный primary worktree разбирается по полному уже проверенному real root,
без trim либо разделения имени папки по строкам. Пробелы, кириллица и допустимые
на POSIX control characters сохраняются буквально; дополнительные, неполные и
неизвестные worktree records блокируются. Используется Git 2.28-compatible
`worktree list --porcelain`, без требования более нового `-z`.

Следующие Run переиспользуют тот же `workspace/`, а не создают копию по
`run-id`. Перед `start` или `claim` bridge получает live server overview; если
прежний локальный или продолжаемый Run вышел из списка последних 50, bridge
читает его и последний checkpoint по exact ID через ACL-checked API. Отсутствие
в overview не является
доказательством активного или завершённого состояния. Затем bridge проверяет
terminal status предыдущего локального Run и чистоту Git. Для `expired` Run
без draft, candidate, blocker, handoff и checkpoint bridge повторно получает
точный серверный снимок и только после 48 часов без активности допускает новый
Run при чистой локальной истории, рабочем дереве и служебном root.
После зашифрованной отправки в корне может остаться пустой каталог
`.encrypted-uploads`. Он не мешает повторному открытию. Ссылка вместо каталога
или любая запись внутри него по-прежнему требует сохранения локальных данных.
Эта проверка
относится к общему persistent root: недавний либо содержащий работу `expired`
Run в нём требует восстановления и не пропускается. Bridge сравнивает
локальный head с current `acceptedHead` и при необходимости синхронизирует
tracked tree. Dirty/diverged данные не перезаписываются; неизвестный server
status или недоступный backend не допускает новый writable Run. В одном
persistent root одновременно открывается только один локальный Run. Уже
начатый legacy Run из `<workspace-id>/<run-id>/workspace` продолжается на месте.
При выборе другого Run каждый старый UUID-каталог сверяется с точным серверным
Run. Новый persistent root открывается отдельно даже при свежем `expired`,
checkpoint или действующей сессии чистого старого Run: старые файлы и серверная
работа остаются доступны для продолжения. Игнорируемые обычные `AGENTS.md` и
`CLAUDE.md` прежнего bridge остаются в старом каталоге и не блокируют открытие
соседнего checkout из-за несовпадения с текущим шаблоном. Для удаления старого
root действует прежняя строгая проверка его содержимого. Реальная локальная
дельта принятого или отменённого Run возвращает
`TRELIO_WORKSPACE_LOCAL_RECOVERY_REQUIRED` с точным отдельным
`suggestedDirectory`; агент сам сравнивает её с принятой версией и переносит
нужные материалы, не перемещая старый каталог. Дельта известного незавершённого
Run получает `TRELIO_WORKSPACE_RUN_RECLAIM_REQUIRED` для exact lifecycle review
перед продолжением target, без архивирования и автоматического takeover/cancel.
Неизвестное серверное состояние и неуправляемая запись рядом с `workspace/`
остаются `TRELIO_WORKSPACE_LAYOUT_MIGRATION_BLOCKED` с точным `reasonCode`. Остаток только с
read-only `context/` и подтверждённым Run также остаётся на месте и не
блокирует другой Run независимо от его статуса.

`context/company`, `context/project` и UUID-каталоги `context/related/`
являются exact snapshot `contextHeadsJson` текущего Run. После успешной
materialization нового набора bridge удаляет исчезнувшие dependency-каталоги;
authority snapshots (`agent-instructions.md`, `user-profile.md`, worklog format,
checkpoint и index) этим reconcile не затрагиваются. Поэтому переиспользование
persistent root не сохраняет неактуальный pinned-контекст предыдущего Run;
metadata ссылок на hydrated objects также сохраняется только для exact текущих
workspace/head и больше не защищает старые cache blobs от LRU.

Корень onboarding-папки остаётся только control-plane entrypoint: агент не
создаёт рядом с `AGENTS.md` рабочие `tmp/`, `output/`, исходники или результаты.
После `open` он работает в напечатанном `workspace/` и при необходимости создаёт внутренние
`sources/`, `work/`, `artifacts/`, `derived/` и `worklog/` по runtime-контракту.

Управляемый блок `AGENTS.md` задаёт область компании и, при наличии, проекта.
Setup и диагностический refresh используют один английский шаблон с заголовком
`## Fippo` для всех клиентов. Он направляет агента к контексту Fippo для каждого
запроса в папке. Названия компании и проекта сохраняются в оригинале, а язык
ответа приходит с [рабочими правилами](#reply-language). Refresh обновляет только
управляемый блок по CAS, сохраняя пользовательский текст.

Для запроса только на чтение `prepare_agent_workspace_read` возвращает
`bridge.action` к локальному MCP. Bridge закрепляет принятый head и
материализует `agent-instructions.md` и `user-profile.md` в отдельном read-only
каталоге без Agent Run, lease или изменений задачи. Зашифрованный bundle
открывается локальным bridge. Запись начинается отдельным
`prepare_agent_workspace_run`.


Company owner/admin history analytics сохраняет тот же plaintext boundary.
Native `get_workspace_revision_diff` и `read_workspace_revision_file` выбирают
общий `continue_trelio_local_action` с `route=workspace`; bridge загружает
structural accepted-Run
descriptor и два opaque encrypted bundle, строит manifest/bounded patch либо
bounded UTF-8 chunk во временном private Git-каталоге и удаляет его до возврата.
Control paths не раскрываются, а backend не получает file path или bytes.

Рекомендуемая структура:

- `sources/` – исходники;
- `work/` – промежуточные материалы;
- `artifacts/` – итоговые результаты;
- `derived/` – OCR и другие извлечённые представления;
- `worklog/` – отдельная автоматически собранная запись каждого
  содержательного Run с человекочитаемым автором из trusted Workspace overview.

## Выбор локальной папки

Без явного `parameters.directory` (CLI: `--dir`) bridge сначала сохраняет
прежний legacy root. Для зарегистрированных roots приоритет имеет точный
`runId`. Если подходящих папок несколько, однозначное нахождение `cwd`
внутри одной из них выбирает её; общий onboarding root, похожий prefix и
несколько вложенных кандидатов выбором не являются. Filesystem aliases
сравниваются через realpath. Root-symlink и записи с чужими Workspace/origin,
повреждёнными metadata либо невалидным Run не становятся кандидатами.
Разные написания одной записи реестра учитываются один раз после нормализации пути
либо проверки identity каталога и Run. Отдельные каталоги с одним Run остаются
разными кандидатами. Для действий по открытому Run `runIdentity` выбирает
только его checkout. Если его нет, действие возвращает
`TRELIO_WORKSPACE_ACTIVE_RUN_REQUIRED` до запуска дочернего процесса.
Если найдено несколько копий того же Run, повторяется исходное действие с
тем же `runIdentity` и выбранным корнем в `workingDirectory`. Явное
совпадение с корнем имеет приоритет над его родительским каталогом среди копий
того же Run. Для фонового `finish` этот корень сохраняется в продолжении
`status`, а `workspace/` служит рабочим каталогом дочернего процесса.

Если старый корень содержит служебный файл Run, а весь его `workspace/`
отсутствует, обычный `open` другого Run может использовать существующий
`<binding>/workspaces/<workspace-id>`. Для этого bridge сверяет metadata
обеих копий, подтверждает терминальный статус старого Run точным серверным
чтением и выполняет обычный Git и Run preflight выбранной копии.
Проверка metadata не меняет права доступа, включая ACL Windows. Старый корень
и его резервные файлы сохраняются. Точный запрос старого Run,
явный выбор старого пути, неизвестный или незавершённый Run и существующий
`workspace/` без `.git` эту замену не разрешают. При отсутствии рабочей копии
или её Git preflight сообщает `RUN_CHECKOUT_MISSING` в
`TRELIO_WORKSPACE_LAYOUT_MIGRATION_BLOCKED`.

Для нового Run exact managed working-folder binding является отдельным
доказательством канонического persistent root: если среди зарегистрированных
кандидатов существует ровно один
`<binding>/workspaces/<workspace-id>`, bridge выбирает его без предварительной
ошибки. Exact Run и уникальный root, содержащий текущий `cwd`, сохраняют
приоритет. Это правило не выбирает recovery-копию, duplicate exact Run или
каталог из произвольной непривязанной папки.

Оставшаяся неоднозначность до start/claim возвращает
`TRELIO_WORKSPACE_DIRECTORY_REQUIRED`. MCP сохраняет этот код и
`details.workspaceId`, `requiredAction=select_directory`,
`parameter=parameters.directory`, до десяти `candidates[]` с
`directory` и `runId`, а также `omittedCandidateCount`.
Это локальные пути; они не отправляются серверу. Полные metadata, содержимое
Workspace и повторная копия stderr не включаются. CLI печатает тот же
JSON-envelope после `Ошибка: `; остальные ошибки сохраняют прежний формат.

Повторяется тот же `open` с прежними Workspace/Run/runtime arguments и
выбранным `parameters.directory` – корнем над `workspace/`.
`parameters.dir` отклоняется с подсказкой правильного поля.
`workingDirectory` остаётся cwd дочернего процесса, а не явным directory
override. Список подтверждает только локальную identity: live terminal state,
clean Git и принятый head проверяются обычным preflight до записи. Плагин не
повторяет mutation автоматически, не выбирает первый root, не создаёт
новую папку ради обхода и не удаляет старые roots.

## Agent Run

1. Агент вызывает `prepare_agent_workspace_run` один раз для exact
   `workspaceId` либо canonical workspace точной задачи; Trelio создаёт Run с
   pinned base head, ACL, model policy, immutable
   instruction snapshots и related context. Exact native reads/Run control plane
   не требуют поиска. Discovery использует `search` с отдельным компактным
   `guidance`; full skill list нужен для явной инвентаризации.
2. Bridge открывает локальный Git root и защищённые runtime control files.
3. Агент читает `agent-instructions.md`, `user-profile.md`, optional
   `run-checkpoint.json`, затем `WORKSPACE_CONTEXT.md`. Read-only
   `worklog-format.md` описывает запись, которую создаёт bridge.
4. Завершённая дельта сохраняется до дальнейшей работы, ожидания, compaction,
   передачи и границы хода. Если она сразу завершается, достаточно `finish`:
   он уже создаёт handoff checkpoint; отдельный draft перед ним не нужен.
   Canonical typed action использует `filePaths`, а `evidence`, `filePaths` и
   `questions` передаются массивами строк. Одиночные строки и alias `files` не
   входят в ABI и отклоняются до запуска bridge.
   Непосредственно перед финальным ответом агент выполняет returned
   `bridge.actions.turnCheck` (`status`). Server-issued `runIdentity` связывает
   checkpoint, pause, status и finish с exact зарегистрированной папкой, поэтому
   модель не переносит `cwd` между вызовами. `dirty=true`
   требует `checkpoint`, `pause` либо `finish`; ошибка сохранения становится
   явным blocker и не разрешает очистить локальные файлы. Это проверяемая
   model-facing граница, а не фоновый filesystem autosave хоста.
   Короткое уточнение обновляет канонический материал; bridge строит краткий
   worklog из handoff без ручной копии тех же фактов. Dirty blocker сохраняется
   одной `trelio-workspace pause`; чистый подготовительный вопрос не создаёт
   пустой draft.
5. После `open` живой MCP-host автоматически продлевает lease каждые 20 минут.
   Если компьютер проснулся уже после срока, exact `LEASE_EXPIRED` либо
   `RUN_NOT_ACTIVE` запускает один повторный `open`/claim того же Run; stale
   fencing и terminal Run не перехватываются автоматически. После restart
   первый успешный workspace action снова подключает активный Run к renewer.
   Origin/path-bound local terminal receipt (`accepted`/`cancelled`) прекращает
   продление, в том числе при `status` после restart/сохранения. Успешное чтение
   terminal Run не доказывает действующую lease и не запускает её восстановление.
   Подготовленный `open` другого exact Run того же Workspace дожидается уже
   начатого renewal и снимает только прежнюю in-memory запись. Он проходит
   обычные server ACL/claim/fencing, terminal-state и clean-tree проверки CLI;
   файлы, серверный Run и same-Run fencing этим переходом не меняются.
   Остановленный после `CLAIM_FAILED`/истечения lease renewer пропускает явно
   подготовленный `open` даже из самой папки Workspace. Старый stop заменяется
   только после полного успешного native claim/materialization; неудачный open
   его сохраняет. Stale fencing и terminal refusal по-прежнему не допускают
   этот recovery. Исходное сохранение автоматически не повторяется.
6. Агент завершает работу одной `trelio-workspace finish`: bridge проверяет и
   печатает changed paths, сначала продлевает lease, создаёт handoff с итогом,
   evidence, материалами, вопросами и одним следующим действием, создаёт одну
   детерминированную запись `worklog/` со строкой автора Run и отправляет
   candidate. Имя и username – только человекочитаемая атрибуция; каноническим
   аудитом остаётся server-side initiating member. Повтор `finish` использует
   тот же путь, а manual entry старого клиента не дублируется. Если
   metadata нового Run содержит точный автоматический путь другого Run и этот
   файл уже входит в pinned base, bridge сохраняет прежнюю запись и привязывает
   текущий Run к новому детерминированному пути. Произвольный, отсутствующий в
   base либо небезопасный путь остаётся fail-closed ошибкой.

   Local MCP tools/list описывает handoff поля parameters прямо в inputSchema:
   summary/nextAction – string; evidence/questions – до 50 строк, filePaths – до
   1000 строк. Описание инструмента ограничивает эти поля операциями
   checkpoint/pause/finish для клиентов с одной общей сигнатурой. Для open и
   status передаётся исходный `action.arguments`. Dispatcher проверяет
   разрешённые параметры каждой операции до запуска bridge. Backend
   checkpoint имеет другой wire format; объект evidence/nextAction не приводится
   к строке автоматически. Типизация помогает caller до выполнения, не снимая
   validation-before-child или требований handoff.

7. Trelio принимает candidate атомарно, только пока current accepted head
   совпадает с pinned base head.

<a id="workspace-context-size"></a>

При изменении корневого `WORKSPACE_CONTEXT.md` предупреждение с 64 КиБ
передаётся в результате сохранения. Свыше 128 КиБ новая версия получает
`WORKSPACE_CONTEXT_TOO_LARGE`. Агент сохраняет рабочие файлы, выносит подробности
по относительным ссылкам и заново вызывает `finish` того же Run. Исторический
неизменившийся файл и переносимый черновик доступны как прежде. Для plain
папки backend возвращает предупреждение и точный размер из проверки принятия.
Для encrypted папки runtime сверяет blob с pinned base у точного Git candidate
до staging проекции и ciphertext. Это относится и к принятию переносимого
черновика, при этом Git path, размер и данные не добавляются в серверный
transport. Восстановление исторического дерева сохраняет его исходные файлы.

<a id="finish-progress"></a>

### Длительный finish и прогресс

Local MCP ждёт `finish` не более 10 секунд за вызов. Если child ещё работает,
ответ содержит `state=running`, `operationId`, elapsed time, закрытую стадию,
счётчики файлов/bytes и exact `nextCall` для `status` с `finishOperationId`.
Агент продолжает опрос; running не подтверждает сохранение и не разрешает
завершить работу или менять файлы. Отмена отдельного MCP-ожидания не отменяет
само сохранение. После child exit возвращаются исходный результат либо ошибка;
`completed` не подменяет server-side проверку acceptance внутри CLI.

Standalone CLI `finish` завершает свой процесс после settlement всей команды,
включая release exact process lock и private-session cleanup. Перед выходом
он дожидается записи обоих stdout/stderr pipes и сохраняет исходный exit code.
Оставшийся referenced handle зависимости не удерживает уже завершённый writer.
Progress frame, истечение времени либо один server receipt не являются этим
условием: работающий/неоднозначный finish не завершается и не повторяется
родителем автоматически. Остальные CLI-команды сохраняют собственный lifetime.

Реестр живёт в текущем MCP-host, ограничен 64 операциями и хранит завершённые
результаты 30 минут. Одновременные одинаковые `finish` присоединяются к одной
операции; другие параметры и конкурирующие mutations требуют дождаться её
результата. Отдельный private process lock на exact Run также запрещает второй
`finish` из другого host/CLI. После restart неизвестный operation ID требует
обычного status и server read-back до нового finish; это не сервис фоновых jobs.
Принятый local Run повторно не загружается. При утрате ответа существующий
immutable encrypted cache и upload/publication read-back сохраняют прежние
UUID/подписи и пропускают готовые части.

Перед handoff bridge сохраняет в owner-only Run metadata structural
`finishRecovery={schemaVersion:1,workspaceId,runId}` без текста, plaintext hash,
ключей либо нового server state. Следующий явный `finish` читает exact Run
и latest checkpoint через прежний ACL-checked endpoint. Совпадение Run/base,
lease/fence, current draft/checkpoint head и всего decrypted handoff payload
разрешает использовать существующий immutable handoff без новой записи и
повторного encryption upload. Changed intent, files, outcome или draft получают
обычную новую запись; этот механизм не меняет явные checkpoint-команды.
В encrypted-компании сравнение выполняется только после локальной hydration.
Ошибка read-back прекращает recovery без mutation replay.

Если сервер уже принял candidate, bridge восстанавливает local receipt только
при exact совпадении base, candidate head и чистого локального дерева. Изменения
после acceptance сохраняются и блокируют такой shortcut. Подтверждённая
acceptance удаляет structural marker. Backend schema, CAS, lease, storage
protocol и запрет автоматического повтора неоднозначной mutation сохраняются.

Child передаёт allowlisted progress frames сразу: validation, heartbeat,
checkpoint, preparation, derived/projection/revision/publication, retry wait и
acceptance. В progress нет paths, имён, текста файлов, credentials или raw
HTTP errors. Обычный stdout/stderr остаётся локальным bounded terminal output;
большое число progress frames не убивает child из-за `execFile.maxBuffer`.

`WORKSPACE_OUTDATED` не обходится force push: агент начинает новый Run от
current head и осознанно переносит inspected changes. Restore создаёт новую
accepted revision со старым деревом, не переписывая историю.

`COMPANY_STORAGE_BALANCE_REQUIRED` означает, что Trelio не смог сохранить
новый платный объём. Bridge не повторяет такой HTTP-ответ автоматически и
показывает точный recovery: локальные файлы не удаляются, текущий Run не нужно
отменять или заменять новым, а после пополнения баланса повторяется та же
`checkpoint`, `pause`, `finish` либо `submit` команда. Это отдельный billing
blocker, а не подтверждение сохранённого draft и не переход в
`waiting_for_human`.

<a id="workspace-context-review"></a>

## Финальная проверка контекста

До итогового ответа после содержательной работы агент выполняет
[`workspace-context-review.md`](https://github.com/trelio-ru/agent-workspaces/blob/main/plugins/trelio-agent-workspaces/skills/trelio-workspace-worker/references/workspace-context-review.md).
Этот шаг доступен через MCP initialize, worker и каталог даже после внешнего
поиска без task/Run. Exact effective rules или pinned snapshot задают разрешение
записи; неизвестная или legacy policy не становится maintain.

Исход `saved` требует проверенного результата и подтверждённой accepted revision
нужного Workspace/Run/head. `no_new_context` означает отсутствие существенной
дельты после сравнения, `not_authorized` – отсутствие полномочия по правилам
или прямому ограничению пользователя, `blocked` – конкретную причину незавершённой
нужной записи. Разрешённая дельта сохраняется обычным Run до ответа; локальный
output, draft/checkpoint или handoff без acceptance этого не заменяют.

Это инструкция с проверяемым основанием результата, не автоматический stop hook
и не новая серверная запись о диалоге. Пустые Run и файлы отчёта не создаются,
ACL и отдельные подтверждения сохраняются. После сохранения выполняются
применимые независимые task-проверки ниже.

## Task-scoped результат

Task handoff содержит semantic outcome:

- `work_completed` – вся задача готова; recommendation для `review`, а при
  отсутствии такого kind – для `done`;
- `review_passed` – recommendation для `done` после успешной проверки уже
  review-задачи;
- `direct_completion` – recommendation для `done` только по явному
  разрешению/правилу или для задачи, которую тот же пользователь поставил сам
  себе;
- `no_status_change` – safe default для частичного/информационного результата,
  failed review или открытых вопросов.

Accepted Run сохраняет outcome, но не меняет статус. Прямое поручение агенту
может быть лишь частью задачи, поэтому readiness оценивается отдельно по описанию,
чек-листам, вопросам и контексту задачи.

Accepted Run создаёт группируемый системный комментарий из immutable handoff –
это технический аудит и контекст для агентов. После каждого содержательного
accepted task Run агент отдельно вызывает `propose_task_comment` один раз и
готовит обычный комментарий для людей. Server сам читает свежий public-comments
snapshot и optimistic proposal revision. Для сложной коррекции, сравнения с
публичной дискуссией или нового mention сохраняется двухшаговый
context/render-flow.

### Локальное открытие proposal-файлов в Codex

Когда файл уже есть в зарегистрированной папке exact Run, runtime готовит
private read-only snapshot вместо открытия изменяемого worktree. Plain Codex
`PreToolUse` добавляет optional independently signed `localFilePreviews` к
admission v1: source Run/Workspace/path, SHA-256/size, local path/expiry связаны
с исходными session/tool/issuedAt/one-use nonce. Backend сверяет accepted
attachment после ACL; extension не даёт полномочий и не попадает в DB/log/index.
Старый backend игнорирует поле, старый runtime оставляет downloads; plugin ABI
и minimum не меняются. Optional hook preparation имеет отдельный бюджет две
секунды внутри непродлеваемого общего deadline.

Поиск source просматривает весь зарегистрированный inventory под тем же
abort/deadline, без позиционного prefix-limit. Сохраняется только metadata
запрошенных Run либо явной компании completion plan; чужие workspace files
не читаются. Проверка уникальности охватывает и поздние копии exact Run.
В completion flow отсутствующие файлы других Run не расходуют лимит:
20 файлов считаются по успешно созданным snapshots, а 24 MiB/cache/deadline
остаются независимыми ограничениями. Неполный поиск при отмене оставляет
download, не выдавая частичный inventory за уникальное совпадение.

В encrypted-компании native hook snapshots не готовит. Local proposal save
берёт `plaintextSha256` из authenticated decrypted accepted manifest и сравнивает
с локальными bytes/size перед созданием snapshot. Descriptor передаётся между
локальными этапами non-enumerable Symbol, не меняя HTTP save или model receipt.
Legacy manifest без digest и отсутствующий/изменённый файл сохраняют скачивание.
Только model-hidden App `_meta["trelio/taskProposalLocalFiles"]` получает точную
proposal/attachment/digest/path/expiry привязку; encrypted binding содержит
existing ciphertext attachment digest, plaintext digest не отправляется серверу.

Копии вне Git и Run живут 31 день при review grant не больше 30; подготовка
ограничена 20 файлами/24 MiB за вызов и private cache 512 MiB/512 entries.
POSIX использует 0500/0400, Windows – current-user private DACL/read-only file.
Cleanup удаляет только просроченные validated собственные snapshots, не
вытесняя живые карточки и не полагаясь на сохранность исходного Run.
Перед выделением места runtime сверяет имя файла, размер и SHA-256 с
неизменяемыми копиями, включая созданные прежними версиями. Совпадение
сохраняет исходный путь и дату удаления. Подпись и принадлежность файла
формируются заново для каждой карточки.

Для встроенного просмотра даже при наличии готового пути runtime
добавляет в скрытые метаданные `previewRef`. Это локально зашифрованная
ссылка на исходный Run, Workspace, относительный путь и точные свойства
файла из ответа сервера или проверенного manifest. Ключ выводится из
приватного ключа App с привязкой к origin, провайдеру и разрешению.
Ссылка переживает перезапуск и сама по себе не даёт доступа.

При клике локальный обработчик `get_task_proposal_app_state` убирает
`localPreviewRef` перед HTTP. После live ACL сверяет предложение,
идентификатор вложения и SHA-256 в текущем черновике или опубликованной
выборке. Проверенная копия открывается без обращения к реестру. При промахе
проверяется источник exact Run, при заполнении постоянного кэша создаётся
временная копия в `proposal-file-views` под той же блокировкой.
Лимит временных копий равен бюджету одной подготовки (20 файлов/24 MiB).
Следующий запрос удаляет временные копии старше часа и при необходимости
освобождает место начиная с самых старых. На каждом клике путь выдаётся
заново только в `_meta["trelio/taskProposalResolvedFile"]`.

Remote revoke локальную копию
не стирает, но App на каждом клике повторяет live ACL и точный file binding.
Advertised experimental `openai/files` вызывает `openai/files/open({path})`;
если открыть путь нельзя, карточка может передать `previewAttachmentId`
вместе с `localPreviewRef` в тот же App-only read. Оба поля удаляются до HTTP.
Совпадение live attachment ID и digest с запечатанным источником позволяет
вернуть до 8 MiB из уже проверенного буфера в скрытом
`_meta["trelio/taskProposalPreview"]`. В E2EE сравниваем plaintext с локальным
manifest, наружу в карточку передаём идентификатор по ciphertext. При отсутствии
источника доступен просмотр через задачу после входа и разблокировки.
Без локальной ссылки обычная карточка может запросить файл у сервера. Смешанный bundle
пропускает opener только для assigned path своей дочерней карточки.
Полный [backend/UI contract](https://github.com/ivaschru/Trelio/blob/main/docs/agent-workspaces-production.md#task-comment-attachments).

### Подстановка служебных полей предложений

При наличии `preparationRef` в exact context host переносит её в headless
`nextCall.payload` автоматически. Model/caller добавляет только semantic draft
fields и сохраняет exact target; ручные `expected*` поля вместе со ссылкой
запрещены. Перед encrypt/upload host обращается к read-only
`proposals/preparation` с `{kind,target,preparationRef}` на выбранном data plane.
Из ответа берутся только state revision, comment basis hash либо current status
ID. Content, target, reasons и authority flags из ответа не подставляются.
При заголовке `x-trelio-proposal-review-selection: 1` новая ссылка `pr2_`
добавляет только выбранные ID или код статуса. Ссылка `pr1_` сохраняет прежний
запрос, в том числе к backend без поддержки selection.
Обычный save затем сохраняет свои validation/ACL/CAS и human decision boundary.

Header `x-trelio-proposal-preparation: 1` объявляет только поддержку этого
optional контракта для context/native action. Старый backend игнорирует header;
без ref host использует прежние exact snapshot fields. Новый backend без header
не выдаёт ref старому host. Дополнительной версии minimum/plugin ABI нет.

Ref привязана backend-ом к user/source OAuth grant, kind и canonical task/Run
context. Свежее чтение продлевает срок идентичной ссылки на 15 минут. Process-local
store bounded: 2048 записей, 64 на user/grant. Потеря после restart/eviction/другого worker либо изменение
снимка возвращает `PROPOSAL_PREPARATION_STALE`. Host сохраняет ошибку, не
подставляет актуальные revisions и не повторяет save; агент должен перечитать
и оценить context. Неверный/mixed input – `PROPOSAL_PREPARATION_INVALID`.
Ссылка не является правом доступа, подтверждением человека или cache контента.
[Backend contract](https://github.com/ivaschru/Trelio/blob/main/docs/agent-workspaces-production.md#proposal-preparation)
определяет fingerprint и guards; encrypted markers не расшифровываются сервером.

Local company search и Workspace-file search получают один top-level
`nextCall`. Он фиксирует exact local continuation и
`copyFromSelectedResult` для selectionRef, не повторяя route на каждом
результате. Модель выбирает hit и передаёт parameters.selectedResultRef. Host
подставляет exact id либо workspaceId/head/filePath из bounded process RAM:
256 entries, абсолютный TTL 600 секунд с cleanup timers. Title/query/snippet и
credentials не сохраняются; cache не записывается на диск. Origin/company/tool,
route и locator override проверяются до IO. Expiry/restart/eviction возвращают
LOCAL_CONTEXT_SELECTION_STALE без auto-refresh. Клиент получает этот код
в ответе MCP. В закрытом словаре диагностики недействительная ссылка
учитывается как `LOCAL_CONTEXT_INVALID_INPUT`, без самой ссылки.
Ref не является capability:
обычный read заново проверяет ACL/provider/head. Explicit locators остаются;
fetch responseDetail и file delivery выбираются отдельно. Agent Secret требует
своего exact read и не получает fetch ref.

Для encrypted company exact task read дополнительно возвращает компактный
`proposalProvider=local_company_context` с canonical task target и двумя exact
маршрутами: общий `continue_trelio_local_action` с `route=proposal_context`
читает данные без App metadata и возвращает `nextCall` с целью внутри
`payload.target`, а
`render_trelio_local_proposal` создаёт review-карточку только после `save`.
Агент использует их сразу и не вызывает native proposal tool как отдельный
preflight. Первый подтверждённый local company read сохраняет короткий
owner-private marker без company content; он позволяет
`PreToolUse` остановить ошибочный native renderer до MCP/App. Для plain company
поля нет, поэтому обычный one-call `propose_task_comment` и его model context
не меняются. Local proposal App v14 выдаёт подписанную review capability только
в hidden metadata сроком до 30 дней. Owner-private signing key хранится вне
workspace, поэтому карточка переживает restart local MCP. Review grant не
разрешает mutation. Перед publish/apply/dismiss App перечитывает live state и
получает отдельную одноразовую action capability на 5 минут; она связана с exact
action и редактируемым input, включая Markdown и attachment IDs комментария.
Права, актуальность proposal и provider/E2EE границы проверяются при каждом
действии. Успешная публикация, применение или отклонение закрывает право
повторной записи только этой карточки.
При возврате в чат она до исходного срока заново читает состояние с сервера и
показывает завершённый результат; это работает и после завершения всех карточек
одного bundle. Ответ не кешируется вместо проверки текущего доступа.

<a id="proposal-language"></a>

#### Язык локальных карточек и форм

При подключённом пользовательском bridge `tools/list` берёт язык аккаунта из
текущего ответа `mcp-tool-catalog`. Каждое создание локальной карточки
берёт свежий `accountLanguage` из обычного `GET /api/agent-workspaces/bridge-compatibility`.
Это позволяет учесть смену языка между обновлениями каталога без нового
запроса, повторной авторизации или общего кеша языка на компанию. Параметры
инструмента и документы не задают локаль. Обе ссылки в метаданных описания
инструмента и его результата, `ui.resourceUri` и `openai/outputTemplate`,
ведут к одному варианту для своего вызова. В `resources/list` остаются
базовые ресурсы без повторения описаний для каждого языка.

| Регистрация | URI локального App | Путь под `/api/agent-workspaces/mcp-app-resources/` |
| --- | --- | --- |
| Раздельная, в том числе история через `app-compat` | `ui://trelio/task-proposals/local/s3/<lang>.html` | `task-proposals-v13?lang=<lang>` |
| Единая | `ui://trelio/task-proposals/local/u3/<lang>.html` | `task-proposals-unified-v1?lang=<lang>` |

Таблица разрешённых URI строится по 46 кодам `PROPOSAL_LANGUAGES`.
Сохранённая карточка открывается с прежним языком. Ответ на новый URI
должен иметь совпадающий `Content-Language`. Неизвестный URI внутри
`ui://trelio/task-proposals/local/` или ресурс чужой регистрации отклоняется
локально. Прежние ссылки на поколения App открываются теми же обработчиками.
При отсутствии поддерживаемого кода используются v16 и local/unified-v3.
Клиент продолжает читать v14–15, local/unified-v1–2, local/s1–2 и local/u1–2 по
исходному маршруту (`runtime-proposal-before-deferred-preview`).
Локальный кеш разделён по origin и полному URI. Ответы с `no-store` и
зависящие от языка ответы на старые ссылки без кода языка не кешируются.

При сохранении предложения для клиента с поддержкой форм без App runtime
добавляет `X-Trelio-Proposal-Labels: form-v1` к тому же запросу совместимости.
Полный набор `proposalFormLabels` содержит только статические подписи
`task`, `comment`, `status`, `controls`, `checklist`, `keep`, `publish`, `apply`,
`dismiss`, `body`, `bodyHelp`, `attachments`, `attachmentsHelp`, `controlsTitle`,
`itemsTitle`, `intro`. Если набора нет или он неполный, применяется прежняя
форма целиком. Подписи передаются только в `elicitation/create`. Тексты
пользователя, поля схемы, идентификаторы, значения решений и исходное
`keep` сохраняются. Регрессия проверяет бюджет описания инструмента на
каждом языке и размер всего ответа с двумя карточками. Сначала выпускается
совместимый backend, затем подписанный runtime без изменения minimum.

<a id="local-proposal-app-payload"></a>

Local render передаёт в App только review state: exact saved draft целиком,
attachments, mentionable members, target, revision и published/dismissed state.
Authoring rules, public-comments/accepted-Runs snapshots, Run handoff и review
baseline остаются в headless authoring context и серверной CAS-проверке, без
копии в hidden `trelio/taskProposalPayload`. Это относится к одиночным и
смешанным bundle-карточкам, generic и legacy App-only refresh/action replies.
Только известные top-level context fields исключаются из presentation;
Markdown и вложенные пользовательские значения не обходятся и не обрезаются.
Projection не меняет исходный context, signing, ACL/CAS либо срок grant.

Публикация локального зашифрованного комментария из App, формы или подтверждённой
команды сначала читает review projection по exact proposal UUID и revision.
Этот read не отправляет Markdown и не получает private draft prose. При
замене или уже завершённом решении preflight не начинает новый upload или
publish. Обычное чтение карточки показывает текущий итог.
Доверенный host строит rich-text с выбранными файлами и берёт unique member IDs
из его canonical mention nodes. Markdown, JSON и plain projection шифруются
вместе прежним writer. За transport boundary выходят только markers и
выбранные structural IDs. Backend повторяет live audience ACL и создаёт
канонические упоминания и inbox wake в исходной транзакции комментария.
Verified publication сравнивает весь сохранённый документ с локальным
reviewed document. Capability не хранит его вторую копию. Backend выпускается
до runtime, legacy payload остаётся совместимым, minimum не меняется.

Codex [`truncate_mcp_tool_result`](https://github.com/openai/codex/blob/rust-v0.167.2/codex-rs/utils/output-truncation/src/lib.rs#L64)
ограничивает полный serialized result при
создании MCP event/rollout. При превышении бюджета он заменяет envelope одной
текстовой JSON-preview с middle-truncation и убирает structuredContent/_meta.
Такую повреждённую строку App не может безопасно восстановить. Поэтому
регрессия двух local comment cards с большим synthetic authoring context
проверяет весь итоговый envelope в пределах наблюдённого event budget `64 KiB`, включая hidden metadata,
capability и text-compatible delivery, затем lossless history replay. Нельзя
парсить fragments повреждённого JSON или восстанавливать authority из preview.
Новые plugin hooks, client config либо повышение limits/minimum не требуются.

Полный successful payload передаётся один раз в `structuredContent`; совпадающая
JSON-копия в text `content` заменяется коротким указателем. Errors, независимый
текст, смешанный media и hidden `_meta` остаются без изменений. Данные и
отдельное действие пользователя каждой карточки сохраняются.
Короткая action capability хранится только в памяти локального MCP-процесса. Если
она исчезла при restart между preflight и действием, App один раз бесшумно
повторяет preflight; заново готовить карточку не требуется. При stale revision
write не выполняется, ручной ввод сохраняется, а raw capability error не
показывается. Generic app-only state/action tools
не попадают в model context, а v5 kind-specific tools остаются resource-level
совместимостью уже сохранённых карточек.

MCP App даёт редактируемый текст и кнопку «Опубликовать». Если current host не
заявил `io.modelcontextprotocol/ui`, но заявил form elicitation как
`elicitation.form` либо совместимым пустым `elicitation: {}`, local MCP
отправляет ему flat native form с independent decision каждой карточки,
редактируемым comment body и выбором файлов/контролей/пунктов. Двунаправленный
stdio dispatcher связывает server request с исходным tool call и отменяет его
вместе с родительским вызовом. Submit возвращает exact
`render_trelio_local_proposal(operation=action)` в model-visible receipt, но не
выполняет mutation внутри render. `decline`, `cancel`, transport error и
отсутствие обеих capabilities оставляют proposal pending; последний случай
использует прежний text-only flow с явной командой. В proposal включаются только
важные итоговые и действительно полезные промежуточные файлы. Пользователь может
убрать любой; attachments создаются при публикации, а не при подготовке.
`WORKSPACE_CONTEXT.md`, legacy `PROJECT_CONTEXT.md` и `worklog/**` по умолчанию
не предлагаются. Только прямой запрос пользователя прикрепить exact файлы
разрешает `payload.userExplicitlyRequestedContextAttachments=true`; просьба
прокомментировать, принятие Run или вывод о полезности недостаточны. Для текущего
контекста используй ссылку на доступный Workspace. Shared pure policy из
`trelio-comment-attachment-policy.mjs` генерируется backend helper-ом
`scripts/build-comment-attachment-policy.mjs --runtime-root <checkout>`; `--check`
проверяет совпадение. Runtime проверяет пути до fetch/upload, повторяет проверку
при выборе exact accepted manifest. Direct-request flag остаётся локальным
параметром выбора, HTTP save сохраняет прежние opaque UUID/E2EE markers.
Отказ `CONTEXT_ATTACHMENT_REQUIRES_USER_REQUEST` не отражает private path и не
записывает предложение. Новый runtime совместим с прежним backend без новых
полей transport, plaintext fallback или server-side расшифровки.
Чтение, экспорт Workspace и пользовательский выбор при publish не меняются.
Model-visible receipt всегда содержит отдельный `interactivePresentation`:
App payload имеет `delegated_unconfirmed`, ответ native form –
`client_responded`, неответивший form – `not_confirmed`, а unsupported host –
`text_only`. Runtime поэтому не утверждает, что карточка или форма показана,
если получил только сохранённый draft либо вернул payload клиенту.

Если вся задача готова, агент независимо читает
`get_task_status_proposal_context` и вызывает `render_task_status_proposal` с
expected revision/current status и конкретной причиной. Пользователь отдельно
оставляет статус или применяет выбранный переход. Partial work не создаёт эту
карточку, но всё равно получает comment proposal. Immediate status tool
допустим только после прямой однозначной команды изменить exact задачу на exact
статус сейчас с literal `userExplicitlyRequestedImmediateStatusChange=true`;
accepted Run, вывод агента и условное «когда закончишь» этого права не дают.

## Blocker и продолжение

<a id="saving-rate-limit-retry"></a>

### Сохранение после ограничения частоты

Heartbeat, checkpoint и plain draft/candidate используют bounded rate-limit
retry: максимум восемь повторов в одном общем бюджете 60 секунд,
Retry-After до пяти минут либо паузы
1/2/4/8/16/30 секунд и далее по 30 секунд с jitter до 250 мс. Для этих mutations
повтор разрешает только HTTP 429 с `REQUEST_RATE_LIMITED`: backend явно отказал
до исполнения domain operation. Неизвестный proxy 429 и старый backend без
marker не разрешают replay; 401/403/409/5xx и потерянный ответ также не
повторяются этим механизмом. Checkpoint создаётся один раз, а bundle на каждом
разрешённом retry читается новым stream из тех же immutable bytes.
После исчерпания повторов файлы и Run остаются локально; сообщение об успешном
серверном сохранении появляется только после подтверждённого ответа.

Register/content upload сохраняют прежнюю идемпотентность и 429 retry;
encrypted v2 сверяет upload/publication state перед новой mutation.
Backend квоты разделяют файлы, control traffic и publication по verified userId
для всех его Run/устройств; IP остаётся широким pre-auth flood ceiling.
Storage concurrency ограничивается пользователем и backend process, чтобы
общий офисный NAT не объединял сотрудников в одну малую квоту.

Перед вопросом, без которого нельзя продолжить dirty Run, `pause` сначала
готовит и загружает validated draft, включая external objects, затем создаёт
blocker с exact summary/question/next action и `draftHead`. Только после
успешной записи агент задаёт вопрос. Если изменений ещё нет, вопрос задаётся
сразу без искусственного checkpoint.

Другой компьютер может claim-нуть тот же Run и получить draft плюс read-only
`context/run-checkpoint.json`. Полная переписка не переносится. Dirty или
diverged локальное дерево никогда не перезаписывается автоматически.

Если это exact активный Run и его local root отстал от server draft, bridge
возвращает `TRELIO_WORKSPACE_DRAFT_RECOVERY_REQUIRED`, а не свободный текст.
Envelope различает `DIRTY_WORKTREE` и `DIVERGED_HISTORY`, содержит base/local/
server heads, bounded changed paths и exact `suggestedDirectory`. Агент в том
же ходе повторяет exact `open` в этой папке, оставляя source root нетронутым,
сопоставляет дельту и сохраняет объединённый результат. Вопрос человеку нужен
только при смысловом конфликте; технический recovery не завершает ход сам по
себе и не создаёт новый Run.

Recovery directory – сосед с постоянной длиной имени `r-<SHA256-base64url>`.
Полный digest связывает исходный путь, Workspace и target Run; повторное
восстановление не удлиняет имя. Это необходимо и при `core.longpaths=true`:
некоторые Git for Windows metadata probes всё ещё ограничены MAX_PATH.
После успешного native open общий registry заменяет только точный same-Run
source locator, доказанный этим digest и большей новой fencingToken в metadata.
Исходные файлы и metadata сохраняются; source переходит в `retainedRoots` того же
owner-private registry. Этот список участвует только в безопасной очистке и
защите object cache, но не в выборе writable root или exact Run. Повторный exact
open использует уже зарегистрированный recovery, без ещё одной копии.
Для recovery нового Run поверх другого terminal Run действует тот же переход
source в retention-only, но лишь после fresh exact native read, подтверждающего
`accepted` или `cancelled` прежнего Run. Неизвестный/живой source не вытесняется.
Физически оставшийся default root из retention-only больше не перехватывает
ordinary open: выбирается активный registered root с прежними ACL/Git guards.
Посторонние duplicate roots остаются
неоднозначными; ни возраст файла, ни максимальный fence не выбирают путь.


Успешный ответ содержит `recovery` с прежними bounded source/target locators,
changed paths и следующим шагом. Агент сравнивает весь материал с открытой
принятой версией/server draft, пропускает проверенные дубли, переносит только
полезную совместимую дельту и продолжает исходное авторизованное сохранение до
acceptance. Одного hash файла недостаточно для оценки всего каталога.
Модель сохраняет смысловую оценку материалов; код не может определить их
полезность или разрешить конфликт содержания. Само открытие не означает
сохранение. Исходный каталог не перемещается и не архивируется для разблокировки;
согласие человека требуется только при содержательном конфликте.
Real Git/HTTP fixtures проверяют clean sibling, automatic legacy recovery,
повторное exact открытие и сохранность source в generic и Windows direct lanes;
HOME/USERPROFILE/config изолированы, individual child deadlines не расширяются.

Этот recovery code, его model-facing action contract и local MCP description
принадлежат independently signed runtime/server contour. Ради их изменения
public stable plugin и его bundled references не меняются.

Если новый exact Run открывается поверх root завершённого Run с локальной
дельтой, bridge возвращает structured
`TRELIO_WORKSPACE_LOCAL_RECOVERY_REQUIRED`: source/target Run, bounded Git
changes и отдельный `suggestedDirectory`. Повторный `open` целевого Run в этом
root не трогает source. Агент сравнивает дельту, переносит только выбранные
материалы и сразу сохраняет их через `checkpoint`, `pause` либо `finish`.
Тот же маршрут применяется к дельте подтверждённого terminal Run в старом
`<workspace-id>/<run-id>/`: Git-изменения, расходящаяся локальная история и
посторонние ignored-файлы названы в `changes`; старый root не перемещается.
Автоматически перемещать `.DS_Store` или очищать старую папку для обхода ошибки
запрещено.

При первом переходе старого `<workspace-id>/<run-id>/` container на persistent
layout обычные ограниченные `.DS_Store`, `Thumbs.db` и `desktop.ini` также не
блокируют миграцию и остаются нетронутыми рядом с legacy Run. Любая другая
top-level запись, а также каталог, symlink, special file или файл больше 1 МиБ
с системным именем возвращает structured
`TRELIO_WORKSPACE_LAYOUT_MIGRATION_BLOCKED`. `details.rootDirectory` называет
фактически выбранный root, а bounded `blockingEntries` – exact имена, типы и
reason codes; `automaticChangesPerformed=false` подтверждает отсутствие
переноса и удаления. Local MCP сохраняет этот envelope вместо общего
`TRELIO_WORKSPACE_ACTION_FAILED`, поэтому агент сообщает конкретную запись и не
угадывает root по `workingDirectory` либо общей фразе о старой структуре.
Старый подтверждённый Run без `.trelio-run.json`, чей каталог пуст либо содержит только `context/`
и безопасные системные metadata-файлы, bridge оставляет нетронутым и открывает
новый persistent root: в таком каталоге нет writable Workspace для переноса.
Run без подтверждённой identity на сервере или с любым другим содержимым без metadata
по-прежнему блокирует миграцию, теперь с точным
`blockingEntries[].reasonCode=LEGACY_RUN_METADATA_NOT_FOUND` вместо generic ошибки.

Run-bound действие, запущенное вне открытого writable Run, возвращает
`TRELIO_WORKSPACE_ACTIVE_RUN_REQUIRED`, а не общий filesystem-текст.
Identity-bound action сначала ищет exact `workspaceId/runId` в owner-private
registry; cwd другого проекта или Workspace не может вызвать ложный поиск
`.trelio-run.json` в этом каталоге. `workingDirectory` старого клиента остаётся
совместимым и при exact identity используется только для разрешения нескольких
зарегистрированных копий того же Run.
На Windows проверка сохранённого `workspaceDirectory` учитывает регистр пути по
правилам самой платформы: различие регистра букв не делает действительный Run
отсутствующим в registry.

`details.reasonCode=READ_ONLY_INSPECTION` отдельно обозначает штатный каталог
`prepare_agent_workspace_read`, где `.trelio-run.json` намеренно отсутствует;
`RUN_METADATA_NOT_FOUND`, `RUN_METADATA_INVALID` и `RUN_ID_MISSING` описывают
остальные состояния metadata. Во всех случаях `requiredAction` равен
`prepare_and_open_workspace_run`, `automaticChangesPerformed=false`: агент
вызывает `prepare_agent_workspace_run` для уже выбранной цели, исполняет
returned `open` и повторяет исходное действие один раз. Эта ошибка не является
доказательством старой структуры. Настоящая migration blocker по-прежнему
обязана содержать exact `rootDirectory` и `blockingEntries`.

Если default root занят другим exact `running`, `waiting_for_human` либо `review`
Run, независимый подготовленный Run открывается в отдельном `p-<digest>` root.
Digest связывает parent/Workspace/Run; повторный exact open использует свою копию.
Source files, lease и registry не меняются; explicit directory не перенаправляется.
Этот путь требует собственной проверенной metadata выбранного root. Старый
multi-Run container без неё сохраняет прежний migration/reclaim refusal:
один живой child не разрешает обход проверки остальных каталогов.
Один последовательный Run переиспользует существующий checkout. Parallel roots
имеют те же 3 дня retention и terminal/clean/idle guards, что recovery copies.

Если persistent root требует восстановления незавершённого Run либо его server state
не удалось подтвердить, preflight возвращает тот же structured
`TRELIO_WORKSPACE_RUN_RECLAIM_REQUIRED` с
`reasonCode=LOCAL_UNFINISHED_RUN_REQUIRES_REVIEW` и exact прежним `runId`.
Агент подготавливает и открывает прежний Run через
`prepare_agent_workspace_run(runId)`, сохраняет изменения и разбирает его
состояние. Bridge не повторяет новый open, не отменяет Run, не захватывает
чужую lease и не заменяет source root; сервер заново проверяет ACL и fencing.
Неизвестный статус не объявляется истечением или завершением.

### Слияние параллельных результатов

Exact native `WORKSPACE_OUTDATED` после submit означает подтверждённый отказ
публикации. Bridge сохраняет полный portable draft даже при устаревшем base и
возвращает `TRELIO_WORKSPACE_MERGE_REQUIRED`: source Run/head, исходный/current
heads, native prepare nextCall и typed `merge` recipe. Source base и правила
immutable. Transport failure/unknown outcome не разрешают replay/replacement.
Агент продолжает в том же ходе: prepare fresh Run → open → read pinned authority
→ `merge` с target runIdentity и sourceRunId/sourceHead → finish. Новые Runs
не создаются повторно вместо разбора одного конфликта.

Merge проверяет fresh native own-Run identities/ACL, exact source draft и clean
локальные snapshots; Git объединяет base/source/current в private temporary
repository. User drivers/filters выключены, external pointers атомарны. До
разрешения всех конфликтов target остаётся нетронутым. Конфликт возвращает bounded
`TRELIO_WORKSPACE_MERGE_CONFLICT` с путями и сохранёнными обеими версиями; вопрос
человеку нужен только для содержательного решения. Совместимый результат проходит
обычные draft/checkpoint/finish и acceptance CAS. Никакого server plaintext для
E2EE, force, takeover или публикации комментария этот helper не разрешает.
После проверенного объединённого acceptance агент разбирает source как уже
сохранённый собственный Run и завершает его обычным cancel flow; source не
отменяется до проверки. Typed operation входит в существующий generic workspace
dispatcher; public plugin/новый hook не нужны.

Если persistent root хранит другой `expired` Run, preflight сначала отделяет
реальное незавершённое состояние от пустого остатка. Свежий Run, server draft,
candidate, checkpoint, blocker/handoff, изменённый либо расходящийся Git,
ignored user file и неизвестная top-level запись возвращают structured
`TRELIO_WORKSPACE_RUN_RECLAIM_REQUIRED` с exact прежним `runId`: агент
подготавливает и открывает именно его, а не повторяет новый `open`. Только после
48 часов без локальной и server activity, при отсутствии всех этих признаков и
полностью чистом root bridge может бесшумно переиспользовать ту же папку для
нового Run. Это не удаляет принятую историю или server Run и не трактует возраст
как разрешение отбросить содержательные изменения.

После перезапуска MCP-host structured `TRELIO_WORKSPACE_RUN_RECLAIM_REQUIRED`
возвращает non-secret exact `workspaceId/runId` из owner-private metadata.
`prepare_agent_workspace_run(runId)` возвращает новый runtime-bound open того же
Run, bridge выполняет claim, после чего исходное сохранение повторяется один раз.
Новый Run для этой ошибки не создаётся; завершать работу с несохранённой delta
нельзя. Живой host возвращает `TRELIO_WORKSPACE_RUN_RECLAIMED`, когда claim уже
выполнен и нужен только один повтор исходного действия.

При storage billing blocker агент останавливает mutation без частых повторов,
сохраняет локальный root и сообщает, кому нужно пополнить баланс. После
пополнения он продолжает exact Run и повторяет исходный шаг; новый human
blocker, новый Run или cancellation для этого не создаются.

## Restore и cleanup

`trelio-workspace clean --dry-run` показывает exact persistent Workspace roots
и reclaimable bytes, а для сохранённых roots выводит стабильную причину пропуска.
Root становится кандидатом после 30 дней без локальной
или server Run-активности, если связанный локальный Run принят/отменён или
истёк более 48 часов назад без черновика, кандидата, блокировки, handoff и
checkpoint. Для старого или истёкшего Run bridge запрашивает точное состояние,
поскольку список в Workspace overview ограничен. Git должен быть чист, а
root не должен открываться. Общий persistent root сохраняется, пока в
Workspace есть другой открытый Run.
Для отдельного legacy-каталога `<workspace-id>/<run-id>` срок считается по
его собственному Run: новые Runs того же Workspace не продлевают хранение
старой копии и не блокируют её проверенную очистку. Для общего persistent root
активность всего Workspace по-прежнему учитывается.
Recovery-копии также независимы от активности и открытых sibling Runs того же
Workspace. После трёх дней без собственной локальной/server Run-активности
они допускаются к тем же проверкам terminal status, Git, ignored content,
top-level entries и open-lock; возраст сам по себе не разрешает удаление.
Распознаются exact `r-<SHA256-base64url>`, исторические
`<workspace-id>-recovery-<8hex>` (включая повторные suffix) и `recovery-<run-id>`.
Похожее имя custom root не меняет его policy; registry и валидная metadata
обязательны независимо от имени. Настройка `recoveryRetentionDays` меняет
отдельный срок в пределах 1–365 дней, default – 3; `workspaceRetentionDays`
сохраняет default 30 для остальных roots. Повторная проверка под общим lock
выполняется непосредственно перед удалением. Источники, вытесненные из активного
registry exact same-Run recovery, остаются в `retainedRoots` до этой проверки;
confirmed `ENOENT` и успешное удаление очищают обе части индекса.
Очистка распознаёт игнорируемый рабочий `AGENTS.md` по точным байтам
текущего шаблона или SHA-256 предыдущего шаблона до добавления выбора языка.
Отличающиеся файлы остаются пользовательскими и блокируют удаление.
После всех проверок под lock bridge удаляет фиксированный managed `context/`
общим no-follow helper: read-only related snapshots сначала получают права
на удаление только внутри этого контекста. Git-worktree и общие hard-linked
objects не проходят recursive chmod; symlink targets не меняются. Dry-run и
пропущенные roots сохраняют исходные файлы и права.
Открытыми считаются `running`, `waiting_for_human` и совместимый `review`;
истёкший sibling Run не блокирует terminal root. Содержательный `expired` Run
сохраняется для возможного claim. Active, unknown и dirty roots сохраняются;
backend outage делает auto-prune no-op. Настройка
`workspaceRetentionDays` меняет срок в пределах 1–365 дней; удалённый ключ
`terminalRunRetentionDays` больше не читается.
Незавершённые legacy-каталоги только с `context/` и без `.trelio-run.json`
не проходят проверку локального Git и не удаляются автоматически.

Обычные ограниченные untracked metadata-файлы `.DS_Store`, `Thumbs.db` и
`desktop.ini` не считаются пользовательским содержимым ни рядом с `workspace/`,
ни внутри Git-worktree, ни при безопасной миграции legacy container. Tracked-файл,
каталог, symlink или файл больше 1 МиБ с таким именем остаётся содержательной
дельтой и блокирует замену/удаление.
Одинаковый local preflight выполняется до выбора plaintext или E2EE transport.
После `open`, успешного `finish` и локального `cancel_run` bridge запускает
автоочистку в отдельном процессе. Ответ о lifecycle и регистрация renewer не
ждут этот процесс. У lifecycle остаётся прежний внешний дедлайн. Фоновый
процесс использует существующую защищённую сессию того же клиента. Он не
запрашивает pairing, новый OAuth или credentials другого профиля. Операции
с ограниченным авторизационным контекстом не передают его фоновой очистке.

Процесс автоочистки запускается напрямую, без загрузчика плагина. Родительский
bridge передаёт ему свои версии плагина и host runtime через `TRELIO_PLUGIN_VERSION`
и `TRELIO_HOST_RUNTIME_VERSION`. Уже первый запрос `bridge-routing` проходит
обычную проверку совместимости с теми же версиями, что и запросы родителя.
Общее окружение навыков при этом не меняется.

Один воркер на локальный индекс проверяет до четырёх Workspace одновременно.
Недавно использованные корни и локаторы без доступного Git checkout
отсеиваются локально до запроса статуса.
На проверку одной Workspace даётся до 30 секунд, включая повторную сверку
сервера и локального дерева под open-lock, если есть кандидаты. Воркер сохраняет
курсор после каждой порции и перестаёт начинать новые порции после двух минут.
Следующий подходящий lifecycle продолжает с курсора. Если не ответила часть
папок, остальные проверяются. Если недоступна вся порция, следующий проход
откладывается минимум на 15 минут. Непроверенные папки остаются до следующего
полного обхода. Только законченный проход без таких сбоев ставит суточную
отметку для origin. Кэши проверяются по отдельной полной локальной инвентаризации,
поскольку порция Workspace не показывает все ссылки на общие объекты.

Перед проверкой статусов из owner-private `runs.json` убираются только exact
пути с повторно подтверждённым `ENOENT`. Повреждённые, недоступные и неизвестные
roots сохраняются. Ручной `clean` сохраняет отдельный маршрут, проверки
terminal/Git/lock и прежние transport bounds.

Object cache очищается по возрасту/LRU/лимиту, signed runtime packages – только
целыми проверенными digest-каталогами. Очистка удаляет лишь локальную копию;
accepted revision и история Run остаются на сервере Trelio.

<a id="bridge-transport-diagnostics"></a>

## Диагностика transport bridge

Обычный signed Telegram `read --link` или `read --message-id` сохраняет
`TELEGRAM_EXACT_READ_UNAVAILABLE` как `details.process.providerCode` поверх
прежнего `TRELIO_WORKSPACE_ACTION_FAILED` и exit bucket 2. Только полный
ограниченный JSON-отказ из stderr дочернего процесса принимается до final
bridge frame. Хост повторно проверяет provider/command и закрытую пару
category/stage, сам формирует nextStep и `automaticRetry=false`. При
неизвестной причине, включая пустой lookup, предлагается сверить исходную
ссылку и доступ к чату. При несовпадении возвращённого peer/ID предлагается
сверить внешнее сопоставление с нативным ID. Сырые stderr, stdout и поля
provider-а не входят в эту диагностику; telemetry сохраняет прежний exit bucket и только отдельно согласованную закрытую причину.

<a id="closed-runtime-diagnostic-details"></a>

`detailEvidenceKinds` согласует http/process/browser отдельно при v1: старому
серверу передаются только исходные четыре вида с теми же UUID/counters. HTTP400
имеет fixed proposal stage/reason; browser fill — origin stage/reason; process —
проверенный OS/signal/provider code из полного bounded отказа. Неизвестное остаётся
unknown. Raw fields/values/prose не попадают в telemetry; mutation replay запрещён.

### Закрытые runtime diagnostic details v1

В `use_trelio_browser` отказ собственной проверки аргументов до отправки команды
учитывается как `REMOTE_MCP_INVALID_INPUT`. Сигнал живёт в пределах одного
вызова. После отправки совпадение причины в ответе worker не доказывает,
что действие не выполнялось. Аргументы браузера в сборщик не передаются.
Список `nativeTools` синхронизируется с закрытым словарём backend.
Очистка истории папки (`purge_workspace_file`) и корзины вложений
(`purge_deleted_attachment`) учитываются раздельно. Пути, хеши версий
и идентификаторы вложений остаются за пределами диагностики.
Незнакомое имя по-прежнему сворачивается в `unknown` при сборе или согласовании.

Финальная строка bridge с ошибкой процесса отделяется LF даже после stderr
без перевода строки. Публичный exit и отказ выбора аккаунта сохраняют свой ABI.
Точное чтение Telegram до поиска сообщения передаёт проверенный операционный
код без выдуманного этапа поиска.

Для исхода `TRELIO_SKILL_RUNTIME_EXIT_*` приоритет имеет проверенная причина
из финального кадра bridge. Занятая локальная сессия Telegram, отзыв сессии,
тайм-аут и разрыв соединения различаются по закрытым данным старого формата
и новым кодам. При точном чтении Telegram выбор аккаунта обрабатывается
одинаково в bridge и MCP.

При точном чтении Telegram код выхода 2 с проверенной парой
`reference_validation` и `reference_mismatch` даёт
`TELEGRAM_EXACT_REFERENCE_MISMATCH`. Пустой поиск остаётся без точной
причины. До поиска возможен и выход 1 с полной переносимой диагностикой,
например при отсутствии зависимости. Для `TELEGRAM_BOOTSTRAP_FAILED`
полная диагностика и пара `stage` и `reason` подтверждают ошибку создания
окружения либо отдельную причину отказа установки инструментов или SDK.
Код адаптера сохраняется, поле `bootstrapReason` проходит повторную
проверку в MCP. При подключении или входе по IMAP учитывается только
совпадающий этап с закрытым кодом сетевой ошибки либо кодом ответа сервера.
Одних BAD, NO, ALERT или общего отказа транспорта недостаточно.
Новые коды уточнений не принимаются от адаптеров напрямую.

Вид `skill` сохраняет причину из одного полного JSON-отказа обычного вызова,
до 64 КиБ на поток. Для прежних форматов таблица `skillAdapters` связывает
публичный адаптер с конкретными кодами. Старые коды в нижнем регистре проходят
ту же сверку после перевода в верхний. Новые общие коды `SKILL_*` в том числе
для приватных навыков требуют полного `trelio.skill-diagnostic/v1` с известным
этапом, категорией и проваленной проверкой. Приватный адаптер сопоставляет
свои ошибки с общим словарём на месте. Собственные коды остаются в локальном
ответе. Например, `SKILL_ACCESS_STATUS_UNKNOWN` обозначает отказ до запроса
при явно прочитанном неопределённом состоянии доступа. Это не запасная
причина для произвольной ошибки. Неизвестный результат записи совместим
с подтверждённым разрывом связи и запретом повтора. Неизвестная категория
или стадия проверки не подтверждает общую причину.
Недоступность защищённой формы ввода и недоступность источника данных —
отдельные причины. Общий отказ открытия окна или сетевой сбой сам по себе
не подтверждает ни одну из них. Разные коды верхнего уровня и заключения
не дают однозначной причины. Визуальный отказ `visual` проходит
строгую валидацию и при ненулевом exit. Содержимое результатов и сообщения
исключений не используются для догадок.
Идентификатор навыка, команды, текст и содержимое потоков в журнал не попадают.
Метки `REFUSAL_*` различают защищённый, неполный, пустой, слишком большой,
некорректный, неоднозначный ответ, отсутствие кода и код вне словаря.
Эти метки оставляют причину открытой. Прежний сервер с поддержкой `process`
получит только прежний этап, остальные получают исход в согласованном формате.
Ни один из вариантов не разрешает повтор.

Для `continue_trelio_workspace_action` с операцией `skill_run` три причины
за пределами выхода процесса требуют согласованного вида и словаря.

| Вид и словарь | Что подтверждает отказ |
| --- | --- |
| `skill_guard`, `detailSkillGuardReasons` | Типизированная проверка ввода, команды браузера или доступа к аккаунту до запуска. Нужны согласованный выход bridge 79 и полная последняя строка хоста. |
| `skill_cancel`, `detailSkillCancelReasons` | Контроллер активного вызова получил уведомление клиента, повторный идентификатор активного запроса или закрытие транспорта. Текст уведомления и идентификатор не сохраняются. |
| `bridge_transport`, `detailBridgeTransportReasons` | Закрытые фаза и причина ошибки bridge до получения HTTP-ответа. Неизвестная причина не подтверждает отказ конкретного типа. |

Счётчики исходных ошибок и UUID сохраняются. Для отказа визуального
браузера `http_document_failure` согласованный вид `visual_http`
передаёт только проверенный HTTP-статус 400–599 в дополнение к стадии
и причине. Прежний получатель `visual` получает прежний вид без статуса.
Булева сетевая ошибка документа не позволяет восстановить причину по CDP.

Для `secret_skill_run` и зарезервированной команды `secret_exec` →
`trelio-workspace skill run` причина подтверждается внутри bridge.
Исполнитель подписанного пакета с `secret-checkout` и выданным окружением
проверяет отказ после завершения процесса с ненулевым кодом. Достаточен
один полный JSON из одного потока, до 64 КиБ. Нужны `ok: false`, общий
код `SKILL_*` и совпадающая проверенная диагностика v1. При выводе в два
потока, превышении лимита, отмене или сигнале такой причины нет.
В финальном кадре bridge поле `grantedSkillReason` содержит только этот код.
MCP сверяет маршрут, словарь и группу завершения. Он не разбирает приватный
ответ повторно. Произвольный `secret_exec`, stdin, настройка и защищённый
канал Telegram не получают это расширение. Доставка секрета, разрешения,
локальный ответ и условия восстановления сохраняются.

Сервер объявляет `detailSkillReasons` и `operations` отдельно от видов подробностей.
При отсутствии этих списков применяются исходные словари. Новые коды для
прежнего получателя сворачиваются в `REFUSAL_CODE_UNREVIEWED`, новые операции
`secret_skill_run`, `transfer_status` и `transfer_cancel` в `unknown`.
Сохраняются исходные UUID, счётчики и журнал. Если новый вариант причины не
помещается в 4 подробности на строку или 16 на наблюдение, сборщик до отправки
выделяет следующему исходу и его причине общий новый UUID при наличии места
в очереди. При полной очереди остаётся видимый пропуск. Невалидный UUID
отсекается при чтении журнала до объединения с другими записями.

На маршруте `continue_trelio_local_action` → `action` отказ нативного метода
сохраняет классификацию Fippo. Для `get_project_meta` точный отказ в доступе
к метаданным учитывается как `ACCESS_DENIED`. Внешний Remote MCP остаётся
непрозрачным даже при совпадении кода.

Native MCP telemetry учитывает server-selected local continuation как
ROUTED, включая успешный envelope. Для text-only отказа из authenticated
Trelio connection она принимает закрытый код из
`_meta["trelio/diagnosticCode"]`. Со старым сервером без marker сохраняется
MCP_TOOL_ERROR. Model text, provider output и App payload не разбираются.
Код и descriptor для telemetry не меняют решение о выполнении или повторе.
Типизированный `AGENT_SQL_ADMISSION_LIMITED` от обоих native инструментов
точного пакетного чтения задач входит в словарь runtime. V2 отправляет этот код
после согласования с backend. Формат tool result остаётся прежним.

Обычный браузер сообщает только закрытое имя `use_trelio_browser` и исход.
Действие браузера, параметры, URL, профиль и результат не передаются в сборщик.
Если сервер ещё не объявил инструмент в capabilities, исходы с тем же UUID
и счётчиками доставляются как `unknown` по обычному согласованию словаря.

Канонический словарь `trelio-agent-diagnostics-contract.json.detailEvidence`
синхронизируется с backend `agent-diagnostics/contract.json`. При capability
`detailEvidenceVersion=1` optional row `details` содержат исходные четыре
строгих варианта, а новые виды требуют `detailEvidenceKinds`: generation stage/guard reason, input stage/reason/known key/
expectedType/actualType, delivery stage/reason/httpStatus либо journal stage/
reason/ageBucket. Каждый tuple имеет count, не более 4/row и 16/sample;
tuple counts не превосходят исходный counter. Parent code/field и loss reason
остаются уникальны. Новые dimensions с company/user/device/Run/skill IDs,
хешами, путями, значениями, headers, exception/provider prose запрещены.

`trelio-diagnostic-observation.mjs` повторно валидирует каждую boundary и
держит annotation Error в private WeakMap. Getter/extra fields и чужие code-
shaped properties не считаются evidence. Typed HTTP 409 принимает generation
reason только из strict native envelope. Общий final child frame и isolated
search IPC сохраняют его, повторяя projection; поздние/посторонние frames
сохраняют прежние отказы. Native grants, HTTP status и эти причины никогда
не разрешают повтор business action.

Mirror фиксирует stage и originating reason последней из прежних трёх попыток:
starting manifest, candidate, final manifest либо explicit generation mismatch.
Backend guards различают scope/missing projection, task/document/section
revision и rolled-back manifest serialization/deadlock. Локальные exact source
и delivery fences имеют собственные причины. Public codes/recovery details,
число попыток и запрет mixed publication прежние. История предыдущих попыток
и nativeTool исторических отказов не восстанавливаются.

Finish/checkpoint `evidence`/`nextAction` и общие валидаторы сохраняют только
container types. Array item не содержит index/value; unknown key сверяется
с reviewed vocabulary (`files/filesChanged/openQuestions/checkpointType` и
остальные structural keys), произвольное имя становится `unknown`.
Parent diagnosticCode/field и validation-before-child остаются прежними.

Локальная проверка capability мастера Codex записывает
`codex_connection_app_action / CODEX_CONNECTION_EXPIRED` для отсутствующей,
истёкшей или привязанной к другому origin capability. Классификация основана
на типизированном отказе этого guard. Формат App-ответа сохраняется, код в
телеметрии проходит обычное согласование словаря со старым backend.

Collector запоминает фазу credential, capabilities headers/body, observations
headers/body, legacy и acknowledgement. Rejection различает body limit/JSON/
schema/catalog, credential missing/read failure и полученный HTTP error status.
Status 0 означает отсутствие сохранённого error status, не успешную доставку.
Timeout фиксирует фазу до abort; occupancy и один credential read сохраняются
до actual settle. Error body/headers/URL и native exception не анализируются.
Journal reader различает temporary expiry, entry TTL, type/size/read limit,
JSON/schema/filename и I/O/directory refusal. Age – только bucket из stat,
не timestamp/path/UUID. Failed writer/kill до записи остаются best-effort gap.

Details агрегируются отдельно внутри прежних outcome/loss rows; overflow
теряет только подробность, не paired count. Backend report v6 показывает
coverage/missing/omitted groups и сохраняет разные loss units отдельно.
Если сервер не объявил exact capability, sender убирает только details из
нового wire projection, не меняя frozen sample/journal/UUID/counters. Все
повторы batch идентичны. Старые v2 journal rows принимаются без details.
Backend rollout предшествует signed runtime; stable plugin и minimum версии
не меняются. Source merge не доказывает, что следующий отчёт уже получит
новые facts от обновлённых клиентов.

`BridgeTransportError` до HTTP-ответа сохраняет публичный
`TRELIO_BRIDGE_TRANSPORT_FAILED`, `phase` (`api_request` либо
`bridge_compatibility`) и закрытый `causeCode`. Неизвестные значения
проецируются в `unknown`/`UNKNOWN`; native cause, stack, endpoints,
proxy diagnostics, произвольные details и provider payload не выдаются.
In-process company mirror и child bridge используют эту же проекцию.
Local MCP не заменяет типизированный отказ общим `REMOTE_MCP_HOST_ERROR`;
code-shaped поле нетипизированной внешней ошибки не принимается как authority.
Сериализация не повторяет ни чтение, ни mutation и не сбрасывает credentials.
Для завершённого `skill_run` с выходом bridge 1 и согласованным
`bridge_transport` сборщик сохраняет фазу и проверенный код причины.
Без согласования передаётся прежний код ошибки без подробностей.
Child parser читает только последний complete `Ошибка: {...}` frame до 8 KiB
при stderr до 64 KiB UTF-8. Предшествующие warnings не скрывают transport code;
посторонний текст после frame, malformed и oversized frame его не подтверждают.

Для завершённого `skill_run` с exit 1 bridge сохраняет closed process code
из последней полной строки до 8 КиБ, даже если предыдущий provider stderr
превысил 64 КиБ. Читается только ограниченный хвост уже захваченного pipe.
Требуются оба разделителя строки и reviewed skill code с `operation=skill_run`.
Отмена, сигнал и переполнение process buffer не расширяют прежний допуск.
Предыдущие строки, provider content и новые telemetry dimensions не добавляются.

### HTTP-отказ через дочерний bridge

Runtime admission использует тот же общий frame для Run, навыков и Secret:
allowlisted `reason`, `expiredCause`, optional integer `proofAgeMs` и boolean
`beforeDispatch` сохраняются до MCP без session/proof IDs, ключей и raw payload.
Parser заново применяет тот же projector; legacy prose не восстанавливает
утраченную причину. Ошибка больше не теряет независимые proof/session/bridge/
source-grant clocks за общим CLI exit. Telemetry по-прежнему получает только
исходный закрытый code, без новых dimensions.

Для `skill_run` только `runtime_session_ended|runtime_session_expired` ведут к
`reload_agent_skill_in_current_chat`: свежий native `get_agent_skill` с
`instructions,execution` для той же компании/проекта/навыка, затем использование
его exact execution declaration. Generic host не выбирает новую identity,
не переписывает старый Run/skill snapshot и не продлевает TTL. Этот context read
требует обычного нового approved hook; старый descriptor нельзя чинить вручную.
Остальные причины ведут к exact admission diagnosis. Completed HTTP admission
refusal сам по себе не является failed MCP startup и не требует plugin toggle,
restart, OAuth/pairing или смены hook trust. Local MCP возвращает эту развилку
типизированно и без raw stderr, не повторяя provider/Secret/Run action. Fresh
skill read — восстановление контекста, а не разрешение повторить неизвестную
отправку. Lease/fencing, transport, missing plugin и legacy ошибки сохраняют
собственные recovery и не превращаются в skill-context expiry.

Владелец проекции – generic runtime. Typed `TrelioApiError` после специальных
lease/storage recovery branches сериализуется final JSON frame
`TRELIO_BRIDGE_HTTP_ERROR` с прежним bounded локальным message, numeric
`details.httpStatus` и optional allowlisted `details.backendCode`.
Backend payload, headers, URL, credentials и arbitrary Error properties в
frame не переносятся. Closed backend code либо fixed HTTP bucket выбирается
одним pure helper для in-process и child execution; telemetry schema не меняется.

Parser принимает только последнюю complete строку `Ошибка: {...}`, до 8 KiB
при stderr до 64 KiB UTF-8, и status 400–599. Legacy prose, произвольный code
и malformed frame не интерпретируются как HTTP. Public MCP wrapper остаётся
`TRELIO_WORKSPACE_ACTION_FAILED`; local details сохраняют numeric status,
а diagnosticCode получает исходную HTTP/domain категорию вместо CLI exit.
Эта механика не повторяет action, не меняет квоты и не разрешает auth recovery.
Регрессии проверяют real subprocess, 400/422/429, 401/403, bounds/privacy,
один child launch и неизменность специальных lease/storage branches.

<a id="readiness-diagnostics"></a>

## Диагностика готовности

На macOS для Codex и Claude Code вызов `diagnose_trelio_installation` с
`intent=diagnostics` запускает команду `check_accessibility` того же
[нативного помощника](#protected-browser-fields), который заполняет форму.
Он проверяет `AXIsProcessTrusted()` без системного запроса, блокировки ввода,
обхода окон, чтения полей и получения секрета, затем завершает работу.
Обычное заполнение проверяет разрешение заново. При настройке подключения
и в отдельном CLI doctor проверка пропускается. Терминал может иметь другие
разрешения, чем приложение, из которого вызван MCP.

`local.secretBrowserAccessibility.status` и `readiness.checks.secretBrowserAccessibility`
показывают `granted`, `access_required` или `not_checked`, если проверку
выполнить не удалось. Только подтверждённый отказ добавляет предупреждение
`SECRET_BROWSER_ACCESS_REQUIRED` с той же подсказкой, что и ошибка заполнения.
Он не блокирует независимые чтения. Отсутствие дерева вкладки при действующем
разрешении по-прежнему имеет отдельную причину `accessibility_unavailable`.

Для подсказки помощник по возможности определяет ответственный за запуск процесс
через доступный в системе символ `responsibility_get_pid_responsible_for_pid`.
Это необязательный механизм macOS. Он не участвует в решении о допуске.
После проверки подписи наружу передаётся только категория приложения
(`codex`, `chatgpt`, `claude`, `terminal`). Если процесс или подпись подтвердить
нельзя, в отчёте `application: null`. Имя браузера с формой, тип клиента из
запроса, PID, путь и произвольный текст процесса не используются как подсказка.

В обычном Codex новые `mcp__trelio_runtime` и `mcp__trelio_runtime_local`
вызываются через доступный direct tool или Code Mode. Runtime использует
outer metadata текущего вызова в обоих маршрутах. В Code Mode локальное
продолжение передаёт полный original input вместе с возвращённым
`providerSelection`: native recovery из direct transcript не читает exec.
Храни exact input и результат в `store()/load()`, если продолжение идёт
следующим exec. Подтверждение мутаций и проверка шифрованного маршрута
сохраняются. Для legacy Codex с хуками `mcp__trelio` и
`mcp__trelio_remote_skills` по-прежнему вызываются напрямую.

`clientInspection.toolExposure` задаёт ожидаемые namespaces и одно безопасное
чтение через доступный маршрут. Local MCP не видит model toolset owner-процесса,
поэтому exposure и `readiness.checks.toolExposure` остаются `not_checked`.
Config, CLI inventory и server `ready` не подтверждают доступность инструмента.
Для нового маршрута отсутствие только direct schema или только nested tool
не доказывает отсутствия обоих. Один local `diagnose_trelio_installation` с
`clientKind=codex,intent=diagnostics` собирает проверяемые факты; если tool тоже
не доступен на подходящем маршруте, допускается только read-only bootstrap
навыка через exact loaded plugin launcher. Legacy routing plan применим только
к hook-маршруту. Диагностика не разрешает обходить выбранный маршрут через
browser/HTTP/другой MCP. Непроверенное состояние не объявляется
недоступностью; само отсутствие schema не доказывает неисправность config или OAuth.

Для [прямого MCP Claude Code](#claude-standalone-mcp) диагностика проверяет
обе регистрации. Статус входа и допуск проверяются отдельно.
Для прежнего плагина Claude Code Local `liveVerification.oauth.recovery` и условная ветка
`clientRecoveryByKind.claudeCode` CLI bootstrap задают один маршрут запуска
OAuth. Отсутствующий `list_companies` ведёт к проверке точного plugin-scoped
сервера через `claude mcp list` из выбранной постоянной папки. Только при
подтверждённом запросе на подключение/восстановление и статусе
`Needs authentication` агент сам запускает один штатный `claude mcp login`
и ждёт браузерного согласия. На macOS Bash даёт CLI псевдотерминал через
`/usr/bin/script`, скрывая вывод OAuth; на Windows используется локальная
консоль. Агент повторяет безопасное чтение в текущем чате. При `Connected`
и отсутствующих tools нужна новая сессия с той же папкой, без нового OAuth.
Этот план не запускает процесс и не меняет состояние диагностики `unverified`.

Bootstrap doctor и MCP-диагностика на остальных клиентских маршрутах проверяют
anonymous GET `/mcp` (ожидаемый 405),
`/.well-known/oauth-protected-resource/mcp` и
`/.well-known/oauth-authorization-server` (200 и canonical resource/issuer).
Публичный origin берётся из host configuration; redirects, credentials и
произвольные model URLs не используются. Размер metadata ограничен 16 KiB.
Запросы выполняются параллельно. Только сетевые сбои, тайм-ауты, HTTP 429
и 5xx допускают повторы. Четыре раунда по 30 секунд с паузами 2, 5 и 15 секунд
занимают до 142 секунд без учёта накладных расходов.
Больший Retry-After завершает probe без раннего повтора и продления бюджета.
Текущий Codex MCP пропускает этот этап. После локальной диагностики доступный
инструмент выполняет обычное чтение в том же чате.
Результат `publicService` хранит только closed outcomes, numeric HTTP status и
номер/паузу попытки: `available`, `recovered`, `unavailable`,
`unexpected_response`, `cancelled` либо `not_checked`. Response bytes и native
exceptions не выходят из probe. Результат описывает публичную сеть и не
блокирует штатное MCP-чтение. Проверка независима от рабочей папки и не
выполняется при чистом onboarding/folder plan.

MCP-вызов с `intent=diagnostics` запускает независимые проверки параллельно.
Медленные локальные проверки могут занять больше минуты, поэтому этот
read-only intent получает общий лимит 180 с. Лимиты этапов — 150 с для
локальных компонентов, 60 с для legacy Codex hook/routing, 120 с для рабочей
папки и 150 с для этапа `public_service` там, где он выполняется.
Вызов возвращает завершившиеся проверки,
а при тайм-ауте этапа выставляет `status=partial` с
`diagnosticTimeouts[{stage, timeoutMs}]`. Неизвестное
состояние после тайм-аута не порождает repair action. При непроверенных
локальных предпосылках `liveVerification.read.state=prerequisites_not_checked`
и `nextCall=null`. Тайм-аут рабочей папки сохраняет план независимого
чтения, если остальные предпосылки проверены. Отмена клиента прерывает вызов.
На общей границе возвращается `TRELIO_INSTALLATION_DIAGNOSTIC_TIMEOUT`
с `timeoutMs=180000`. Onboarding и обычные MCP-вызовы сохраняют 60 с.

CLI bootstrap с прежним `bridge doctor --json` также возвращает
`readVerification` и `clientRecoveryByKind`. Они строятся теми же pure builders,
что `liveVerification.read` и `clientInspection.mcpRecovery` MCP-диагностики:
общие local prerequisite guards, безопасный следующий read и проверка результата.
CLI без scope выбирает `list_companies`; это ещё не protected readiness.
Старый `connectionRecovery` сохраняется и ссылается на `clientRecoveryByKind`.
Новых flags, plugin shell и обходного proxy не требуется. Клиент CLI неизвестен:
`clientKind=not_checked`, ветка `codex` условная, выбирается только для фактического
Codex. Inherited environment и наличие manifest не устанавливают clientKind,
effective routing, tool exposure или необходимость restart. Оба пути сохраняют
`readResult=not_checked` и `connectionRetried=false` до клиентской проверки.

`liveVerification.connectionRecovery` явно сохраняет `connectionRetried=false`:
doctor и public probes не переподключают remote MCP. Когда
`liveVerification.read.nextCall` заполнен, доступный штатный маршрут выполняет
одно чтение в текущем чате. OAuth, proof и выдача инструментов остаются
непроверенными до его ответа. При отсутствии
schema штатный reconnect используется только если клиент предоставляет такую
функцию; неизвестную команду не изобретать. Runtime не наблюдает toolset клиента,
поэтому этот шаг остаётся модели. Старый 5xx не является текущим отказом после
восстановления. Без отдельного matching evidence/requiredAction не советовать
restart/new chat, login/pairing или переустановку; отсутствие reconnect-функции
не доказывает необходимость restart. Сохраняется конкретный client exposure
blocker, без циклического повторения doctor и без обхода admission.

Для Codex `clientInspection.mcpRecovery` в диагностическом ответе отдельно
описывает штатный `config/mcpServer/reload` текущего owner и пользовательские
варианты восстановления в том же чате. Local MCP не исполняет
эти клиентские действия, не создаёт второй App Server и не использует private
desktop IPC. Штатный reload относится ко всем загруженным чатам, не к одному
серверу; его доступность остаётся `not_checked` до client inspection.

При подтверждённом сбое MCP либо отсутствии поддерживаемого инструмента на
доступных маршрутах используй штатный reload текущего App Server, если он
доступен. Перед этим попробуй `trelio_read` для поддерживаемого чтения.
При прямом подключении Codex (`mcp --codex unified`) диагностический план
исключает переключение плагина, даже если на диске осталась его оболочка.
Для остальных маршрутов `sameThreadFallback` предлагает переключение только
после подтверждения, что соединение предоставляет включённый плагин и клиент
показывает его переключатель. Полный выход применяется, если доступные
способы не помогли. Закрытие окна или новый чат в прежнем процессе его не заменяют.

`mcpRecovery.evidence` разделяет основания для восстановления и недостаточные
наблюдения. Пустой nested `ALL_TOOLS`, тайм-аут публичной проверки и CLI inventory
не подтверждают сбой. При наличии схемы сначала выполни обычное чтение и
обработай точный отказ ACL, OAuth или допуска. Если загруженная версия ещё не
поддерживает нужную операцию, проверь опубликованный подписанный релиз.
`invalid_input` сам по себе не запускает восстановление. Успешное чтение
завершает ветку восстановления.

`userOptions` перечисляет применимые условные действия.
`restartAlternative` и доступный `sameThreadFallback` получают
`state=requires_client_evidence` до наблюдения в целевом чате. При exact requiredAction
с `restartRequired=true` остаётся только полный выход с
`state=follow_required_action`, а применимый до этого `sameThreadFallback` получает `state=not_applicable`.
Полный выход выполняется на этапе, указанном в requiredAction.
Это сохраняет обязательный process restart для direct
routing/config repair или несовместимого owner. Переключение не заменяет
подтверждение Hooks, не исправляет ACL/OAuth и не является универсальным
объяснением недоступности tools. Уже выполненный restart не повторяется без
нового evidence. Оба варианта остаются клиентскими действиями: runtime не
редактирует config ради имитации reload, не автоматизирует UI/выход и не
возвращает executable arguments. Он не удаляет/переустанавливает плагин и не
меняет OAuth, pairing либо hook trust.

`archiveRecoveryAllowed=false`: архивирование не предлагается для reconnect,
поскольку может удалить связанные scheduled tasks; unarchive их не
восстанавливает. Расписания не удаляются, не переносятся и не пересоздаются.
После выбранного варианта сохраняются прежний чат и расписания, проверяется
новый `starting → ready`, если клиент раскрывает эти события.
Это подтверждает переподключение, но не выдачу schemas модели: отдельно нужен
обычный direct read именно в целевом чате. Отправка сообщения в другой чат
сохраняет отдельное разрешение пользователя; никакие tools/call с записью не
повторяются. Сам diagnostic остаётся read-only и не утверждает выполнение.

Агент предлагает только подтверждённое диагностикой исправление.
`REVIEW_CODEX_DIRECT_ROUTING` сохраняет отдельное подтверждение показанного exact
`planHash`, CAS apply, полный restart Codex/ChatGPT и исходное protected read в
том же чате. Новый чат с той же выбранной постоянной папкой нужен только после
фактического сбоя этого чтения; наличие локального проекта не является
предпосылкой восстановления. При ready routing сохраняется client exposure blocker без
необоснованного изменения config, OAuth или trust. Недоступный bootstrap
возвращается как конкретное ограничение с разрешённым следующим шагом.
Отсутствие schema до вызова видит только клиент/модель; runtime не может
автоматически наблюдать owner toolset. Поэтому переход к диагностике задаётся
общей инструкцией, а сбор фактов и guarded repair остаются алгоритмическими.

Диагностика алгоритмически возвращает `liveVerification.read`: `readResult`
всегда `not_checked`, `insufficientEvidence` включает пустой nested `ALL_TOOLS`,
public availability, server ready и CLI inventory. Optional `readTarget` принимает
только exact `companySlug`, optional `projectSlug` и положительный `taskNumber`
с обязательным проектом. При известной задаче `nextCall` содержит `get_task`,
иначе – `get_agent_instructions` для request scope или прежней привязки папки;
без области – `list_companies`. Target не меняет folder scope/refresh plan.
Неизвестные поля, модельные proof/result claims и target в onboarding отклоняются
до probes. Полная небольшая schema публикуется в `tools/list`.

При available/recovered и отсутствии блокирующего requiredAction state –
`client_read_required`; иначе `nextCall=null`, с сохранением prerequisite/service
причины. Отсутствие Git не блокирует обычное remote чтение. Исполняет следующий
вызов клиент напрямую в текущем чате с обычными ACL/proof/E2EE; local MCP не
становится proxy и не повторяет исходную mutation. Только фактический ответ
либо точный native отказ проверяет чтение; doctor не принимает self-reported
успех или недоступность. `list_companies` проверяет только OAuth, затем нужна
exact область. Runtime не наблюдает и не гарантирует поведение модели, поэтому
последний dispatch/evidence check остаётся клиенту. Повтор doctor его не заменяет.

Local `diagnose_trelio_installation(intent=diagnostics)` принимает реальный
`clientKind` (`codex|claude-code|cursor|antigravity|deepseek-harness`) и optional
`folderOnboarding={folderPath}` из client-selected постоянной папки.
Tool остаётся read-only: host-owned component checks дополняются folder state,
`readiness` и `liveVerification`. Отсутствующий root не выводится из cwd;
папка остаётся `not_checked`. Root проверяется существующим safe Git classifier,
затем разрешены только инструкции, safe OS metadata и ordinary `workspaces/`.
Чужие root materials возвращают `TRELIO_FOLDER_DIAGNOSTIC_DEDICATED_FOLDER_REQUIRED`
без чтения содержимого. Service Git должна уже иметь доказанный ignore.

Live OAuth, exact rules/profile, личная задача и accepted Workspace проверяются
обычными protected reads с текущими ACL/admission и server-selected E2EE route.
Workspace materialization использует `prepare_agent_workspace_read`, без lease/Run;
обе authority files читаются до материалов. Safe skills probes выбираются только
после exact instructions/execution. Diagnosis не создаёт test task, Workspace,
Run, connection, secret unlock или business mutation. Отчёт остаётся в чате;
success чтения не доказывает save, `savingResults=not_checked`.
Folder blocker не стирает остальные независимые read steps.
Cursor проверяет свой manifest и не читает runtime attestation sessions;
Codex/Claude hooks для native клиентов `not_applicable`; folder binding/refresh
использует общий Git/CAS/read-back planner с реальным clientKind.

Managed block извлекается только из единственной полной пары existing markers.
Canonical company/project lines должны разбираться однозначно; malformed project
не превращается в company scope. Reader `folder-managed-binding-ru` принимает
предыдущие русские строки компании и проекта, а `folder-managed-binding-sentences`
сохраняет чтение двух более ранних опубликованных строк компании с точными
name/slug и окончанием шаблона. Допустимы
известный перенос строки и CRLF; parsing не меняет snapshot bytes. Смешанные,
повторные или повреждённые scope declarations отклоняются, включая отступ перед
project line. Диагностика готовит обычный same-scope refresh, выполняемый после
protected read; company/project, personal bytes и CAS сохраняются.
Exact block сравнивается с current signed
template, существующая active override имеет приоритет. Без привязки diagnosis
не выбирает компанию и не создаёт файл. При дельте `workingFolder.refresh`
содержит exact existing `folder_onboarding_apply` action с текущим planHash,
`userExplicitlyRequestedInstructionRefresh=true` и `instructionRefreshClientKind`.

Штатный диагностический refresh переводит найденный русский блок на английский
с сохранением привязки. Клиенты, использующие обновлённую папку, читают новый
формат через runtime с его поддержкой. Правила вызовов MCP приходят через MCP.

Диагностический запрос разрешает этот refresh, если пользователь не запретил
changes. Агент объясняет delta и выполняет returned action unchanged только после
successful protected read прежней exact области. Apply заново классифицирует root,
проверяет неизменность scope и file CAS; personal UTF-8 bytes/whitespace вне range
сохраняются. Codex не меняет CLAUDE.md; Claude может добавить единственный missing
import без нормализации personal text. Conflicting import, invalid UTF-8 или
конкурентная правка блокируют write. Ignore/config/trust/OAuth не меняются.
Read-back и rollback принадлежат общей onboarding implementation.

Устаревший план требует новой диагностики. При актуальном шаблоне возможна
только [повторная защита файла](#folder-instruction-review) или независимая
правка служебных файлов. После изменения текста агент напоминает, что клиент
загрузит обновлённые инструкции в новой сессии.
Остальные исправления используют свой прежний setup/approval flow.
Backend initialize содержит общий route; stable plugin shell не изменяется.
Тесты проверяют scoped refresh, сохранность personal rules, override, Claude
import, CAS, service Git, Cursor и независимое продолжение после folder failure.

<a id="mirror-retention"></a>

### Ограничение локальных зеркал компании

Зеркало поиска – восстановимый encrypted cache, не история revisions.
После успешной публикации и при sync без изменений runtime оставляет current
и один наиболее свежий previous до 512 MiB. Current не ограничивается этим
лимитом: большой действующий контекст нельзя удалить ради квоты. Снимки моложе
15 минут временно сохраняются для совместимости с readers прежнего runtime;
после grace лишние снимки удаляются независимо от прежних семи дней хранения.

Pointer и encrypted bytes читаются под коротким `retention.lock`; удаление
использует тот же lock, а сетевой sync остаётся вне него. Schema 10 хранит
отдельный cache root для атомарного writer lock. Совместимые schema 9 и 8
открываются только под их собственным retention lock без ожидания. Из них
переиспользуются полные файловые записи с подтверждённым текущим head, после
чего runtime повторно сверяет generation. Прежние pointers и locks остаются
в своих roots. Mutation marker по-прежнему общий для всех схем.

Ожидание lock при чтении и восстановлении writer использует исходный сигнал
вызова. Отменённый read завершается с исходной причиной, даже когда владелец
продолжает держать lock. Полученный после отмены snapshot не отдаётся.

Retention с schema 9 и writer с schema 10 готовят private PID/nonce record в уникальном каталоге и атомарно
публикует каталог целиком. Сбой до rename может оставить только staging с
локальной структурной metadata. Такой staging не блокирует чтение.
После публикации shared root проверяет владелец claim. Contender не меняет
parent DACL. Живой PID защищает reader без истечения по часам. Подтверждённый
dead owner восстанавливается после protected чтения exact nonce и совпадения
PID/id. Пустой claim атомарного протокола возможен при обрыве release/recovery. `rmdir`
может убрать его, сохраняя любого уже опубликованного непустого successor.
Unknown/unsafe и пустые legacy claims сохраняются. Ошибка protected inspection
допускает повтор только захвата lock под прежним deadline, когда fresh metadata доказывает
исчезновение/замену exact каталога либо уникального nonce прежнего owner;
новый owner проверяется заново. ENOENT самого первого lstat после конкуренции
тоже доказывает отсутствие. Successor, успевший появиться до следующего lstat,
не отменяет bounded retry захвата. Protected permission/unknown ошибки
сохраняют отказ, successor сохраняется, операция не повторяется.
Windows EPERM/EACCES неуспешного rename считается
конкуренцией только при наблюдаемом destination. Для delete-pending handle
без наблюдаемого destination, как и для legacy mkdir, допускается не более
пяти коротких повторов под прежним deadline. Persistent отказ сохраняет
исходную ошибку, а успешный claim проходит обычную private/DACL проверку root.
Windows EPERM/EACCES при `rmdir` после удаления nonce допускает не более пяти
коротких повторов при подтверждённой той же identity атомарного claim. Если
каталог исчез или его занял successor, освобождение завершено. Проверка
не следует по symlink. Persistent или непроверяемый отказ сохраняет исходную
ошибку. Повторы не продлевают ожидание contender и не повторяют операцию.
Cleanup после публикации best-effort: ошибка не превращает уже заменённый
pointer в failed mutation и не разрешает повтор публикации.

Каждый запуск signed entrypoint запускает отдельный тихий metadata-only sweep,
не задерживая hook/MCP initialize. Новый sweep использует атомарный
`retention-v2.lock` и отдельный 15-минутный cooldown. Пустой lock и отметка
прежнего sweep остаются в legacy namespace. Sweep охватывает известные schema 1–10 во всех origin/company roots,
включая заброшенные форматы и компании без новых изменений. Для каждого schema
захватывается её `sync.lock` по соответствующему протоколу. Занятые живым
процессом writer и retention locks пропускаются без ожидания. Current
и previous сохраняются в каждом старом формате для уже работающих старых hosts.
Поэтому compatibility-копии и незавершённые чтения временно могут превышать
целевой бюджет; новые schema неизвестного формата не изменяются.

Удаляются только exact regular owner-private `<hash>.json` generations с
повторной проверкой inode/size/mtime. Symlinks, hardlinks, unknown файлы, partial
writes, повреждённые pointers и missing current сохраняются. Generation payload,
keys, credentials и Workspace files не читаются; server state и ACL не меняются.
Summary хранит только счётчики и время локально в `retention-v2-state.json`.
Scratchpad файлов сохраняет свой отдельный лимит 512 MiB/семь дней.
После смены accepted head файл из предыдущего полного зеркала переиспользуется
только при наличии текущего `encryption.searchFileInventory` в ACL-checked
overview и совпадении всей его текущей принятой v2 projection с расшифрованным
manifest. Opaque ID, ciphertext digest, размер, локальные path/type и scope,
epoch/device связывают кешированный текст с одним неизменившимся контейнером.
Текст переносится в запись нового head; старые файлы вне текущего manifest
не добавляются. Proof остаётся внутри защищённого локального зеркала.
И пакетная, и индивидуальная загрузка сверяют digest контейнера с этой
квитанцией. Её запрашивает только paired human bridge. Управляемый профиль
дескриптор проекции объявляет поддержку пакетной загрузки.
Старые записи без proof читаются штатно, final generation/recipient fence
остаётся обязательным для выдачи.
В schema 10 `sync.lock` использует тот же atomic nonce-протокол, что и
retention. Возраст каталога и прошедшее время не снимают блокировку живого
writer. Новый reader и sweep не исправляют locks старых layout. Сбой до атомарной публикации оставляет только
уникальный staging, который не блокирует следующий поиск. Освобождение
и восстановление удаляют только уникальный nonce и подтверждённо пустой claim.
Cold managed read без
complete pointer ждёт под исходным first-sync bound; 30-секундный refresh wait
относится только к уже существующей stale generation. Сигнал managed pass и
первоначальный deadline не продлеваются, incomplete generation не публикуется.
Проверки: `tests/trelio-mirror-retention.test.mjs`, включая Windows gate.

## Учёт контекста агента

`worktree:bootstrap` выполняет проверяемый `npm ci --include=dev --ignore-scripts`
и устанавливает закреплённый `tiktoken@1.0.22` только для отчётов/тестов; новый
task worktree запускает bootstrap автоматически. Bridge и MCP runtime этот пакет
не импортируют.
`npm run report:context-budget` измеряет UTF-8 bytes и `tokensO200kBase`
офлайн-кодировкой `o200k_base`. Русский и английский текст проходят один
tokenizer; служебные маркеры в документах считаются обычным текстом.
Итоги складывают независимо измеренные части, без неизвестных разделителей
сообщений клиента. Метаданные `tokenizer` описывают этот контракт; `limits`
и `tokenLimits` независимо ограничивают байты и токены. Старое JSON-поле
`estimatedTokensUtf8Div4` – только совместимая эвристика, в текстовом отчёте
показываются подсчитанные токены. Это не billing trace и не гарантия совпадения
с tokenizer-ом текущей модели. Обязательный Run-layer отделён
от условных recovery, relation mutations и encrypted provider instructions.
Решение о подходящей durable связи остаётся в обязательном scope-reference;
полный mutation-контракт загружается перед созданием/удалением связи.

Local MCP отчёт включает initialize, все model-visible schemas без App-only
инструментов, отдельную schema dispatcher-а обычного Run и client-сценарий с
initialize в каждом tool description. Старый слой пяти provider schemas
сохранён для сравнения и не называется полным локальным каталогом. Synthetic
proposal/result builders и файл 1 MiB измеряются отдельно, без hidden App
capabilities и без чтения данных компании. Эти условные ответы не прибавляются
к каждому Run. Оптимизация сохраняет состав сценариев, ACL, E2EE и human decisions.
Подробные инструкции остаются в своих references; router и lifecycle направляют
к ним без повторного изложения условий.

## Поиск и отдельный файл

Native detail/list/fetch, read-only подготовка строк реестра и typed task fields
используют один bounded recovery: только настоящий HTTP 409
`LOCAL_CONTEXT_GENERATION_CHANGED` обновляет discovery locator и повторяет чтение
один раз. Это включает `update_task_custom_field`, `plan_task_update`,
`apply_task_patch` и `batch_update_tasks`; все batch targets заново выбираются из
одного refreshed mirror, повторяющиеся task IDs делят один projection read.
Runtime публикует прежний content-free mutation marker для соседних host,
сбрасывает RAM/startup freshness и выполняет `forceSync`/`requireFresh` без
readable fallback. Второй конфликт, ACL, crypto, transport и отмена возвращаются
без нового цикла. Исходный deadline не меняется; смена company/scope/epoch/public
key/device прекращает чтение до новой hydration. Row/task revisions,
clientRequestId, typed date/number values и оригинальные operations не
переписываются. Uploads, proof submission и mutation POST остаются вне recovery;
неизвестный результат записи требует read-back, а не автоматического повтора.


Подготовка local action явно различает domain evidence и поиск aliases.
Закрытый reviewed allowlist `MIRROR_INDEPENDENT_LOCAL_ACTIONS` разрешает не
загружать зеркало для операций с контактами/их обсуждением, встречами/источниками/
итогами/планами/доступом, named Workspace metadata/связями/переносами, task relations,
`get_task_review_context` по Run или точному адресу задачи, `create_task_control` и `update_task_control`,
registry definitions/links, страницами БЗ/вложениями, regular-work sets/checks и
procedure plan/apply/publication. Их protector не использует cached row locators,
field types, deletion tombstone или reconstructed task document. Свежие provider,
proof, schema/scopes, объектные ACL, CAS и независимое human approval остаются в
прежнем native dispatch. Подготовка не даёт новых прав и не повторяет POST.

Для контроля локальный обработчик шифрует заметку штатным способом.
Ключ идемпотентности, дата, время, видимость и условия обновления передаются без
изменений. Сервер возвращает `followUp` после записи или подтверждённого повтора.
При потере ответа результат по-прежнему требует сверки.

`projectSlug`, `sourceProjectSlug`, `targetProjectSlug`, `registrySlug`, `pageSlug`
включая вложенные планы/пункты допускают этот путь только с canonical `e-UUID`
либо допустимым null/omission. Новое content-поле `slug` по-прежнему шифруется
общим codec. Historical/неверные aliases сохраняют локальный discovery; неизвестный
метод сохраняет mirror prerequisite. Комментарии, история и изменения по
каноническому адресу задачи не требуют поиска. Для квитанций с документом
задачи обработчик читает названия из проекции проектов, в том числе для
переноса. Для записи пользовательского поля одной задачи дополнительно
запрашивает только секцию `custom_fields` и использует проверенный тип.
Отказ останавливает подготовку. Многоадресный пакет с пользовательскими полями
сохраняет единый снимок. Чтение задачи по точному адресу через `fetch`
и старый формат `get_task` использует тот же серверный снимок задачи.
Строки реестра и удаление папки требуют своих проверок по зеркалу.

Single-card и bundled task proposals используют один target normalizer. Exact
Run UUID либо canonical `e-UUID` project + положительный task number сразу идут
через тот же native context/save, без company index. Historical aliases разрешаются
в прежнем ACL-filtered mirror; bundle лениво разделяет только реально нужный
снимок. Наличие старой задачи в cache не является полномочием. Исходные proposal
revision/hash/preparation refs и независимые решения человека сохраняются;
ошибка native save не запускает новый sync/save или автоматический retry.

`search_tasks` использует свой существующий task-only корпус. Для encrypted
company native-read host собирает в памяти только свежие task projections:
название, описание, чек-листы, контроли, имена вложений и ручные комментарии.
Общий hydrator/matcher и начальный/финальный native manifest сохраняют ACL,
проектные/архивные фильтры и три bounded попытки при revision conflict.
Чтение файлов остальных Workspaces, mirror writer и публикация неполной
company generation для этого пути не нужны. Нового cache, endpoint или
повторного использования proof/permission между вызовами нет. Этот отдельный
read остаётся доступен после исчерпания двух исходных clocks общего поиска;
план выбора/fresh admission описан в company-context контракте scheduler.

Точные encrypted bridge-чтения задач, секций, документов и Workspace при
временном сетевом сбое заново собирают снимок в исходном бюджете, до трёх
попыток. Тайм-аут отдельного JSON-обмена – 30 секунд. ACL, binding, revision
и crypto проверяются заново. Отказ доступа, конфликт ревизии или ошибка
валидации завершают чтение. Результаты всех попыток остаются отдельными.

Точный `get_workspace` и `fetch` с `workspace:<UUID>` или ссылкой
`/<company>/workspaces/catalog/<UUID>/` не запускают company sync.
В обоих вариантах вызова `fetch` локальный обработчик сверяет компанию ссылки
с выбранной компанией до чтения папки. Ошибка пути каталога не ведёт в проект
`workspaces`. Для удалённой папки действует то же правило выдачи метаданных.
Точный `get_workspace` возвращает только список метаданных принятых файлов
порциями до 100 записей и 64 КиБ. `filesPage.nextArguments` передаётся в
следующий вызов с тем же `workspaceId` как `filesPage`. Изменение accepted
head отклоняет эту страницу, а metadata ACL проверяется на каждом вызове.
В идентификаторе `workspace-file:` путь передаётся через `encodeURIComponent`.
Лимит 2048 применяется к декодированному пути. Выбор из результатов поиска и
`fetch` принимают полный идентификатор с UUID, Git head и закодированным путём.
Backend exact GET `/company-context/:companySlug/workspaces/:workspaceId`
проверяет paired read bridge/source OAuth scopes, company MCP policy и canonical
relation-union ACL, возвращая один read-only MVCC snapshot: видимые metadata/
связи, accepted head и governing rules/profile. Hidden owner project не становится
источником правил. Snapshot не является search generation и не публикуется в mirror.
Host гидратирует только его и читает файлы выбранного head прежним encrypted
file engine. Финальный GET с `expectedRevision` повторяет ACL и сравнивает
target metadata/head/authority; conflict, revocation, crypto/transport failure
не возвращают частичные файлы и не включают mirror/stale-cache fallback.
Unrelated company changes не участвуют в target fence. Новый backend route
доставляется до активации runtime; старые hosts сохраняют прежний путь без
изменения plugin shell/minimum. Managed exact-read adapters остаются отдельными.

`context-search-v2` задаёт одинаковые matching patterns и ranking для native и
local provider: регистр, ё/е, границы слов, полное покрытие и явные семейства
русских окончаний. Filename/path/hash сохраняют пунктуацию. Сначала сравниваются
точные references и сильнейшее совпадение поля, затем независимые формулировки.
Повторные формы одного набора слов не увеличивают вес. Rank строится один раз,
файловый preview строится при проверке резерва категории или доставке результата.
Reference/field/lexical metrics каждого match живут
только в текущем candidate evaluation; sort comparators не нормализуют prose.
Shared ranking генерируется из backend `shared/context-search-ranking.ts` через
`scripts/build-context-search-ranking.mjs --runtime-root <checkout>`; `--check`
проверяет exact bytes и не допускает ручного semantic/performance fork.

Общая Unicode policy принадлежит backend `shared/unicode-text.js` и генерируется
в существующий `trelio-context-search-matching.mjs` вместе с matching/list policy.
Guidance, task-list previews, metadata/file names и bounded process text используют
тот же helper, без дополнительного файла package или повышения minimum.
`readUtf16TextChunk` для accepted файлов/diff сохраняет целые code points и выдаёт
cursor фактического конца порции. Сборка по cursors равна исходному тексту; ручной
offset внутрь пары и limit `1` перед supplementary point получают существующий
`LOCAL_CONTEXT_INVALID_INPUT`, без пустого непродвигающегося nextOffset. Лимиты
измеряются UTF-16, а grapheme-cluster segmentation не вводится. Source validation,
ACL/crypto/revision и hard bounds сохраняются.

Preview сохраняет прежние UTF-16 offsets и предел длины, но обе границы каждого
фрагмента сдвигаются внутрь, если разрезают surrogate pair. Это относится и к
первому witness, и к итоговому snippet, включая два далёких фрагмента и fallback
без evidence. Valid source не превращается в lone surrogate или replacement
character: такой JSON ломает строгие Unicode-клиенты до доставки результата.
Matching генерируется из backend `shared/context-search-matching.ts` через
`scripts/build-context-search-matching.mjs`; размер корпуса, ACL и rank неизменны.

<a id="regular-work"></a>

Encrypted regular-work mirror получает отдельную bounded search projection со
всеми доступными активными пунктами, ручными комментариями и закреплёнными
именами вложений. Значения остаются protected markers до trusted local hydration;
backend не строит plaintext index. Проекция входит в revision token, поэтому
изменение комментария вне 50-entry detail page создаёт новое immutable generation.
Комментарий exact check occurrence сохраняет открытый structural `occurrenceId`:
локальный search ведёт на `/checks/:occurrenceId/#regular-work-comment-...`, а
`get_regular_work` с этим ID точечно гидратирует только один dated thread и не
кэширует его под общим set ID. `create_regular_check_comment` проходит через
generic local action: body преобразуется в canonical rich text и шифруется,
тогда как set/occurrence IDs и явное разрешение публикации остаются structural.
Top-level description лёгкого check-пункта проходит через тот же generic
rich-text protection, а task-пункт сохраняет описание внутри `item.task`.

У проверки `dateKey` остаётся датой запуска набора. Для срока используй
`dueDateKey` и `dueTime` из той же строки. Время указано в часовом поясе
компании, при отсутствии точного времени приходит `null`. Сервер вычисляет
`lateStatus` по фактическому сроку и политике `latePolicy` пункта или набора.
Значение `missed` означает пропуск, `overdue` означает просрочку.
Локальный клиент сохраняет поля `item.checkDeadline`, `item.latePolicy`,
`item.requireNote` и явные сбросы настроек без пересчёта по часам устройства.

Запрашивай первую страницу истории через `get_regular_work` с
`responseFields: ["history"]`. Следующую выбирает тот же инструмент
с `historyCursor` из `history.nextCursor`, без `occurrenceId`.
Если `nextCursor` равен `null`, история исчерпана. Страница содержит
`history.periodKeys`, `history.occurrences` и `history.nextCursor`.
Оба чтения exact-v1 используют один курсор, включая финальную сверку
ревизии. При чтении через `expectedRevision` курсор сохраняется и после
обновления манифеста. Страницы не подменяют друг друга или полный набор в кэше.

В `complete_regular_check` передавай смену состояния только по прямому
сообщению пользователя с `userExplicitlyReportedCheckState: true`.
При выполнении можно сразу передать `note`. Для отдельной правки примечания
у выполненной проверки передай `note` и `expectedUpdatedAt` из
`occurrence.updatedAt` без `isCompleted`. До шифрования клиент нормализует
переносы строк и убирает пробелы по краям. Пустая строка очищает необязательное
примечание. Непустой текст хранится в защищённом поле `note`.
Примечания и системные события не считаются сообщениями и не меняют
`hasComments` и `hasUnreadComments`.

Local mirror читает accepted browser manifest и весь safe UTF-8 текст
частями до 64 KiB плюс overlap 2048 символа; прежних лимитов 1 MiB/16 MiB у индекса
нет. Pure chunker/matcher генерируется из backend `shared/workspace-text-chunks.ts`;
проверка – `scripts/build-workspace-text-chunks.mjs --runtime-root <checkout> --check`.
Файлы до 1 MiB читаются фиксированным пулом не более четырёх, чтобы не складывать
HTTP latency тысяч маленьких документов последовательно. Крупные файлы идут
строго по одному после завершения этого пула; unbounded streams не параллелятся.
Каждый файл сохраняет прежние backpressure/ACL/AAD/digest/head guards, все начатые
workers завершаются до возврата ошибки и освобождения writer. Ciphertext временно лежит в
owner-private staging, plaintext на диск не записывается. После проверки exact
AAD binding, размера и digest staging удаляется, включая ошибку/отмену. Полное
поколение содержит `searchCoverage` каждого файла и chunks; бинарные/NUL/невалидные
UTF-8 файлы имеют `unsupported` и остаются доступны по имени без binary download.
Термины в разных частях дают один file hit; искусственные границы слова исключены.
Все формулировки текущего документа используют один batch matcher, который
проверяет необходимые literals до Unicode regex и делит normalization/segments.
File-local retained normalization ограничен 8 Mi code units с резервом segments;
при переполнении весь source evidence обрабатывается без retention. Этот cache
не сохраняется между документами, query invocations или mirror generations.
Локальный поиск файлов использует общий deferred matcher. Его исходные
фрагменты живут только в текущем поиске. Метаданные и первый исходный чанк
хранятся отдельно и склеиваются для сниппета при выводе. Ранжирование использует
готовую лексическую оценку и структурные ссылки файла. Резерв категории
проверяет, что все термы видны в одном фрагменте, когда этого требует общее
правило. Полученный preview повторно используется при выдаче. Даже при
запросе деталей совпадения в ответ входят только готовые строки.
Если свежий ACL-filtered overview явно сообщает `browserProjectionRequired=true`,
подтверждает exact accepted head, но не содержит проекции, search и выдача одного
оригинала читают canonical encrypted bundle через общий accepted-inspection
движок. Это покрывает полный снимок после включения шифрования: backend не может
подписать browser projection от имени устройства. Неизвестное/отсутствующее поле,
ошибка ACL, transport, crypto, manifest либо stale head не разрешают этот маршрут.
`browserProjectionRequired=false` сохраняет прежнее initial-empty поведение.

Bundle проходит прежние scope/AAD/digest/head проверки. Только для этого пути
расшифрованный bundle и Git tree временно материализуются в owner-private
`search-staging` текущего human/managed namespace и обязательно удаляются до
возврата, включая ошибку и отмену. Нового persistent plaintext cache нет.
Проверяются regular-file types и допустимые пути; snapshot с неразрешёнными
external-object pointers отклоняется. Текст читается потоково из immutable Git
blobs, поэтому `.gitattributes`/CRLF checkout не меняет результат; прежние chunk,
UTF-8/NUL и download bounds сохраняются. Workspace не пропускается и не выдаётся
за пустой; готовая generation публикуется только после полной проверки файлов.
Нет Run, upload проекции или mutation восстановления. Современная browser
projection остаётся основным путём с отдельной загрузкой выбранного ciphertext.

Первичная синхронизация сохраняет каждый успешно проверенный текстовый файл
в отдельном зашифрованном scratchpad `search-files-v1` внутри schema-root mirror.
Существующий per-entry предел scratchpad ограничивает только reuse; крупные
файлы индексируются полностью и сохраняются в итоговой encrypted generation.
Содержимое и имена файлов остаются ciphertext; ключ записи привязан к origin,
компании, scope/epoch, устройству, Workspace/head и точным метаданным файла.
Перед reuse runtime заново читает ACL-filtered Workspace overview и manifest;
кэш не является разрешением доступа и не используется для выдачи оригинала.
Он сохраняется после отмены, конфликта или перезапуска процесса, но никогда не
публикуется как готовый mirror. Retention – семь дней; предел – 512 MiB и менее
20 000 записей на schema-root компании, с удалением старых записей под writer lock.

В том же scratchpad и общей квоте сохраняется контрольная точка полностью
прочитанного Workspace. Она шифруется тем же codec с отдельным AAD/domain
`agent_context.search_workspace`, привязана к origin/company/scope/epoch/device
и exact Workspace/head и не содержит новых credentials или plaintext-файлов.
Незавершённый Workspace не получает такую запись: все file workers должны
завершиться, а исходный signal оставаться действующим. Предел размера записи
ограничивает только reuse; большие Workspace по-прежнему индексируются полностью
и используют прежний per-file cache.

Возобновлённая сборка сначала получает свежий ACL-filtered company manifest.
Только его актуальные Workspace/head могут переиспользовать эти checkpoints,
как неизменные Workspace предыдущего полного поколения. Metadata берутся из
нового manifest, отсутствующие/revoked Workspace исключаются, смена head/scope/
устройства/origin запрещает reuse. Так второй исходный first-sync budget не
расходуется повторно на последовательные HTTP overview/manifest и чтение всех
файлов уже завершённого префикса. Checkpoint никогда не читается как готовое
зеркало и не используется для выдачи оригинала; финальный свежий generation/ACL
fence и единственная атомарная публикация остаются обязательными. Тайм-ауты,
число разрешённых подготовок, native pass и proof не меняются.

`WORKSPACE_OUTDATED` и `LOCAL_CONTEXT_GENERATION_CHANGED` при начальном чтении
manifest, сборке candidate либо контрольном чтении manifest запускают следующую
из максимум трёх общих попыток с новым manifest. Полностью собранный, но
неподтверждённый candidate можно использовать только как источник неизменных
revision/head; shortcut готового поколения для него запрещён. Ошибки доступа,
криптографии, транспорта и отмена возвращаются без такого повтора. Все начатые
file workers завершаются до освобождения writer lock; конкурентная ошибка
доступа/криптографии имеет приоритет над конфликтом head. Публикация `current.json`
происходит только после совпадения начальной и конечной generation и не входит
в recovery: ошибка или неоднозначный результат публикации не разрешают повтор
записи. Local MCP сохраняет точный `LOCAL_CONTEXT_GENERATION_CHANGED` из
типизированного HTTP 409 без копирования backend payload/details; неизвестные
HTTP-коды ошибок остаются за прежней общей границей сериализации.

Один file hit разрешается через `get_agent_workspace_file(delivery=local-file)`
либо server-selected local `get_workspace_file`/`fetch`, затем typed
`download_file`. Путь не попадает в argv или env: операция выполняется в MCP
процессе. Bridge проверяет свежие ACL/head/rules, получает один оригинал до
24 MiB и возвращает owner-private `localFilePath`, имя/MIME, SHA-256 и одночасовой
lease через общий download primitive вложений. Plain файл с `head` не теряет
revision fence в object redirect; E2EE использует только opaque UUID и ciphertext.

Повторный `inspect` после свежего read-snapshot сверяет exact bindings и
fingerprint реальных bytes. Неизменный Workspace не скачивается заново, правила
и профиль обновляются. Подмена bytes, head, origin или encryption scope исключает
reuse; локальная папка не подтверждает текущий ACL.

Изменение относится к generic host: encrypted matching, безопасная локальная
выдача и проверка cache не могут выполняться на backend без раскрытия plaintext.
Для выпуска требуется согласованная пара plugin/backend с search v2 и
`download_file`; live activation следует обычному marketplace/policy read-back.


Для `get_tasks` при переполнении 40 000 байтов возвращается помещающийся
префикс с полными cores. `nextBatch` содержит готовый вызов для остатка.
Сначала соберите authority текущей части. При `incomplete` передайте
`get_task_instruction_page` соответствующий префикс исходных локаторов.
Reuse подтверждается только для этого префикса после проверки exact
продолжения в доставленном результате.

## Инкрементальное encrypted хранилище

Bridge получает protocol 2 capabilities и per-file limit компании до проверки
candidate. Общего ограничения 96/100 МиБ для этого протокола нет: ciphertext
передаётся частями по 8 МиБ, manifest ограничен 8 МиБ, число файлов – server
capability. Отсутствие capability или маршрута завершает операцию fail-closed;
монолитный transport старого backend не используется.

Каждый файл – отдельный `TRELIOE1` с random UUID. Bridge сверяет exact committed
path/type/size/plaintext digest с расшифрованным manifest принятой base revision.
Неизменённые bytes сохраняют прежний UUID; новые и изменённые файлы шифруются
отдельно. Paths, MIME и plaintext digests остаются защищёнными. Scope rotation
создаёт новые containers. Server повторяет ACL и разрешает reuse только из
exact base того же Workspace либо текущего Run/device.

Предел цепочки из 128 ревизий относится только к истории Git. При полном
снимке Git в прежней области шифрования и эпохе ключа bridge по-прежнему
читает принятый манифест v2 и передаёт для веб-просмотра только новые
и изменённые файлы и новый манифест.

Перед формированием browser projection bridge читает один exact Git tree.
Материализованные blob hashes проверяются пачками до и после чтения SHA-256;
Git применяет обычные clean/EOL правила и возвращает один hash на literal path.
Для новых файлов сохраняется post-stream проверка candidate, а шифратор
проверяет SHA-256 фактически прочитанных bytes до публикации cache descriptor.
Переиспользование старых ciphertext IDs тоже обслуживает heartbeat между
пачками, даже если ни одного файла не пришлось загрузить.


Git передаётся encrypted delta относительно exact parent revision. Full
checkpoint создаётся при смене scope/epoch и после цепочки из 128 containers.
При чтении bridge проверяет `TRELIOH1` descriptor, каждый ciphertext digest/AAD,
parent/head и Git ancestry, затем собирает полный bundle в private local state.
Inspect, draft resume, history и restore используют тот же локальный путь.

До первого HTTP ciphertext и точные подписи сохраняются в owner-only
`.encrypted-uploads/<runId>` рядом с Run metadata, вне Workspace Git. После
обрыва или restart bridge сначала читает upload/publication state, затем
передаёт только недостающие части или незавершённую публикацию. HTTP 429
запускает до восьми повторов логической операции в одном бюджете 60 секунд:
Retry-After до пяти минут,
при отсутствии заголовка – 1/2/4/8/16/30 секунд и далее по 30 секунд, с jitter
до 250 мс. Каждый повтор сначала сверяет состояние, сохраняя UUID, ciphertext
и точную подпись; готовые части и публикации не отправляются повторно.
Heartbeat во время загрузки тоже соблюдает Retry-After. HTTP 401/403/409/5xx
не повторяются этим механизмом. Transport-обрыв возвращается сразу, без cooldown
и автоматического replay; следующий явный save использует прежний upload-state read-back.
Backend отделяет upload metadata/parts
от control/publication traffic, ограничивает verified userId и оставляет широкий
pre-auth IP ceiling. Plain/encrypted storage разделяют user/process concurrency
pool без малой квоты на офисный IP. После подтверждённого acceptance cache удаляется;
при ошибке он сохраняется. Server backup и maintenance учитывают upload parts,
reused file references и зависимости full/delta истории.

<a id="удаление-именованного-воркспейса"></a>

## Удаление именованной папки

`delete_workspace` требует явную просьбу или согласие пользователя и его причину.
Повторное подтверждение уже прямой просьбы не требуется. Владелец/администратор
компании удаляет Workspace без ограничения возраста; автор — только в первые
24 часа без чужих изменений и зависимых материалов. Незавершённые Run блокируют
операцию. Run ради удаления не создаётся.

Прежний UUID возвращает `state=deleted`, название, дату/автора создания и удаления,
причину и источник. Live ACL сохраняется, связанные объекты не удаляются.
Содержимое очищается без восстановления. Local mirror оставляет metadata для
exact read, но исключает удалённые Workspace из list/search и запрещает file read.
Причина передаётся в `reason`; local adapter шифрует canonical `deletion_reason`
вместе со свежим title из mirror, передавая `expectedUpdatedAt` для CAS. Это
исключает удержание description через прежний общий title payload. Неизвестный
старому клиенту контракт завершается fail-closed без отправки plaintext reason.

## Исполнители задач

Local hydration сохраняет полный `task.assignees`. Личные списки и фильтры
человека/группы проверяют каждое равноправное назначение. Legacy `assignee`
служит совместимости одиночных старых снимков, а не выбирает главного.
Portable projection генерируется из backend и сохраняет смысловые поля
каждого исполнителя. UUID-списки mutations передаются без текстовой hydration;
шифруемые поля продолжают идти через защищённые markers.

## Названия связанных Codex-чатов

Связь Workspace/чат возникает только через verified Agent Run. Обсуждение и accepted
read без Run не создают её и не требуют дополнительных инструкций модели.
При открытии task Run без hook session local MCP берёт UUID текущего чата
из per-call `params._meta.threadId` нативного `codex-mcp-client`. Поле из
аргументов модели или общего окружения MCP не используется. Host передаёт UUID
только дочернему open через stdin, а bridge добавляет его к start/claim как
`x-trelio-codex-thread-id`. Автоматический reclaim использует тот же input
из памяти host. При отсутствующем/некорректном UUID обычный open продолжается.
Эта навигационная подсказка не передаёт подтверждение модели и не меняет
допуск Run.

Generic runtime после успешных open/claim, heartbeat и checkpoint читает
private `GET /api/agent-workspaces/runs/:runId/codex-conversation`. Backend
возвращает только initiating member locator текущего Run и CAS hash для любого
Workspace: task, project, company, включая unfiled. Локальный scope не ограничивает
синхронизацию: существующую связь, live ACL и допустимость Run определяет private
endpoint. Без его verified locator App Server не читается и title не записывается;
унаследованный `CODEX_THREAD_ID` не выбирает чат.

Exact UUID передаётся локальному `codex app-server --listen stdio://`: initialize,
initialized, `thread/read {threadId, includeTurns:false}`. Проверяются exact ID,
непустое название до 500 символов, 256 KiB общего stdout и общий срок 30 секунд,
включая поиск и проверку исполняемого файла и запуск App Server.
CLI получает только allowlisted process environment без Trelio/provider secrets,
stderr игнорируется, дочерний процесс завершается при любом исходе. Transcript,
thread/list, resume и model turn не запрашиваются. Официальный контракт:
[Codex App Server](https://learn.chatgpt.com/docs/app-server).

Изменившийся title отправляется по тому же private пути PUT с exact locator,
state hash и lease/fence. При E2EE existing title гидратируется для сравнения
только в RAM, новое значение защищается existing `api.browser_mutation` title
payload до отправки через server-selected data plane. Неизменившийся title
не создаёт mutation. Названия не сохраняются в локальном metadata/Git/logs.
На всю синхронизацию отводится до 30 секунд. Безопасный GET имеет три
коротких повтора transport/5xx, PUT не повторяется. Старый route/CLI, denied ACL,
CAS/crypto/network failure молча сохраняют результат основной команды Run.

Переименование отражается при следующем lifecycle событии. Фоновой подписки
нет; без локального App Server остаётся общая подпись. Legacy MCP sync tool
остаётся совместимым, но модель не вызывает его после prepare. Private
bridge-only endpoint не входит в обычную Run serialization и не создаёт связи.

## Машинная подготовка итоговых task proposals

После окончания всех работ запроса backend `get_task_review_context` с
`completionPlan=true` выдаёт одноразовый план и local `nextCall`. Runtime
объявляет поддержку заголовком `x-trelio-task-review-completion: 1`. Старый
runtime сохраняет прежний flow и получает явный отказ только при запросе
неподдерживаемого completion mode; plugin minimum/shell не меняются.

`render_trelio_local_proposal(kind=bundle, operation=save)` принимает в payload
либо старые `blocks`, либо `completions` с `completionRef` и четырьмя semantic
`decisions`: comment/checklist/status/control. `null` явно оставляет kind без
предложения. Оценка доказательств, публичной дельты и готовности всей задачи
остаётся модели, поскольку её нельзя вывести из технических permissions.

До любого encrypt/upload `prepareLocalTaskReviewCompletions` отправляет
`completionRefs` на server-selected `/proposals/completion`. Для `tr2_` запрос
также несёт структурный выбор вида, ID и кода статуса. Сервер расходует планы
и возвращает descriptors и устаревшие виды. Для недоступной ссылки сервер
возвращает только её и виды устаревших карточек. Локальный bundle сохраняет
остальные карточки и показывает stale на исходном месте. `tr1_` сохраняет
исходный формат и проверку всей выборки. Optional saved-start projection сохраняет
исходные protected markers и гидратируется локально перед presentation. Тексты/причины/пути остаются в local RAM.
Ответ связывается с exact refs, компанией и разными задачами; assembler переносит
только allowlisted target/CAS fields, валидирует все decisions до первой записи
и задаёт порядок comment → checklist → status → control. Completion-status intent
всегда `whole_task_ready`, затем действуют прежние kind-specific encryption/save.
Пустой выбор не пишет и не dismiss-ит drafts; при существующем допустимом
auto start общий assembler может вернуть только эту сохранённую карточку.

`trelio-task-review-completion.mjs` генерируется из backend pure module командой
`scripts/build-task-review-completion.mjs --runtime-root <checkout>` в продукте;
`--check` подтверждает parity. Ручное расхождение копий запрещено. Проверки находятся
в `tests/trelio-local-context.test.mjs`; package builder включает этот модуль.

`TASK_REVIEW_COMPLETION_STALE` означает изменившийся, использованный, истёкший
или недоступный в этом worker план. Нужны fresh read и новая оценка, без auto-refresh
и blind retry; lost response также не разрешает повтор. Подготовка не является
общей транзакцией: независимая ошибка save не отменяет успешную соседнюю карточку.
Ни план, ни semantic decision не разрешают publish/apply/dismiss; это отдельные
human actions с прежними live ACL/CAS. Backend хранит лишь keyed fingerprint и
structural binding, максимум 2048 refs/64 на actor+grant с абсолютным TTL 15 минут.

Bridge claim и proposal requests объявляют `x-trelio-work-start-presentation: 1`.
Backend при successful claim готовит private start только с source scopes и
owner-task edit ACL; открытые enum/IDs не содержат prose, authored reasons
по-прежнему encrypted. Final bundle либо single-comment save переносит уже
сохранённый start после hydration с прежними UUID/revision и отдельной capability.
Explicit completion/status, dismissal, stale epoch и applying state имеют
приоритет; новый work_started save после acceptance не выполняется. Controller
не переносит модели ref/revision bookkeeping. Feature negotiation additive:
старый bridge не вызывает automatic staging; plugin shell/minimum не меняются.

## Removed native clients

The local MCP supports no client-specific subprofiles. An old `mcp gigacode`
launch is rejected before bootstrap or credential access. GigaCode is not a
diagnostics/onboarding client and its manifest does not select text delivery.
Its imported hooks still cannot borrow Codex/Claude identity, and its old
manifest never enables migration of another client's configuration. Backend
retirement separately closes OAuth issuance, existing tokens and bridge grants.

## Antigravity native shell diagnostics

`clientKind=antigravity` поддерживает diagnostics/onboarding/folder_onboarding. Doctor читает
exact installed root `plugin.json`, `PLUGIN_VERSION` и выбранные public поля
`mcp_config.json`; native schema не содержит version. Проверяются собственный
OAuth profile и absolute stdio loader/cwd. OAuth token stores, чужие hooks и
runtime hook sessions не читаются. `not_applicable` не является OAuth readiness:
защищённое server-selected чтение, pairing/crypto grant и scope/ACL остаются
отдельными live checks. Folder diagnostics проверяет existing binding и готовит refresh; initial binding
создаёт отдельный folder_onboarding plan/apply. Cursor/Antigravity читают
AGENTS.md напрямую, без CLAUDE.md import. Codex-only override для native
клиента блокирует настройку до явного решения. Общий bridge использует прежний signed loader
ABI и exact source grant; clientKind сам по себе не выдаёт admission.

## Native text-only delivery

Exact native Antigravity shell (root plugin.json, выбранный loader-ом) включает
JSON TextContent после hydration/projection. Другие shells сохраняют compact
выдачу. Root App _meta/capabilities никогда не копируются в text; independent
text/media/errors сохраняются, нормализация идемпотентна. Это presentation,
не OAuth/runtime admission. Backend учитывает итоговый TextContent Antigravity,
Мультитула и Harness в бюджете native exact task reads и страниц. Local
text-only reads измеряют собственный envelope.

## Чтение объявленных гайдов навыка

С host 3.35.0 пакет может объявить порядок страниц в подписанном
`trelio-instruction-guides.json`. Общий parser проверяет полное объявление
при валидации пакета. После обычного admission, signature, device consent
и локальной E2EE-расшифровки `guides` отдаёт part 0, `guides --part N` —
конкретную следующую страницу. Host берёт Markdown из проверенных байтов
пакета по объявленному пути, без импорта аккаунтов, процесса провайдера,
checkout grants или доступа к браузеру и credentials. Managed pass сохраняет
свой signed command policy и штатное paging. Чтение гайда не даёт witness
рабочей операции. Релизы без объявления продолжают использовать обычную
команду навыка и её account gate.

## Личные аккаунты навыков

<a id="device-skill-account-catalogue"></a>

Signed capability `local-accounts-v1` (host 3.7.0+) требует `local-session` и
несовместима с `secret-checkout`. Host разрешает capability только после обычной
проверки admission, scope, signature и package. Inherited account environment
отбрасывается; текущие company/member/connection bindings никогда не заменяются
идентичностью прежнего хранилища.

`trelio-skill-accounts.mjs` владеет личным каталогом всех поддерживаемых
ИИ-клиентов одного пользователя ОС. Он хранится в
`<device-config>/personal-skills/skill-accounts/<sha256(origin, skillId)>.json`.
OAuth, pairing и runtime admission продолжают использовать профиль каждого
клиента. Личный каталог содержит schemaVersion, revision, до 64 accounts и 512
company/member bindings. Название – 120 Unicode
code points, комментарий – 2000 с переносами; весь файл – максимум 1 MiB.
Индекс owner-only, atomic write/read-back, optimistic revision; concurrent
writers сериализуются, подтверждённый dead PID восстанавливается без удаления
нового lock. Повреждённый/неизвестный state и неизвестный owner fail-closed.
Если protected проверка contended lock отказала, повтор захвата разрешён только
после свежего `lstat`, подтвердившего отсутствие самого каталога lock. Это
закрывает окно release между Node и Windows ACL worker, сохраняет исходный
deadline и не повторяет изменение каталога. При существующем/непроверяемом lock
исходная ACL/I/O ошибка сохраняется; отсутствие одного `owner.json` не разрешает
удаление, смену ACL или обход проверки.

На первой штатной операции с аккаунтом host объединяет точные каталоги
прежних клиентов внутри транзакции. UUID, ссылки провайдера на хранилище
и действующие company/member bindings сохраняются. Совпадение имени не
объединяет аккаунты. Если два старых каталога выбирали разные аккаунты в
одном scope, host сохраняет обе привязки и предлагает выбрать. Ревизия
общего каталога больше импортированных ревизий. Повторный запуск применяет
только ещё не импортированные каталоги, поэтому явная отвязка или удаление
не отменяются. Стартовая сводка вычисляет то же наблюдение без записи и
запуска провайдера. Старая версия клиента сохраняет исходный каталог.
[Браузерный пароль и сессия](visual-browser.md#device-skill-accounts)
остаются зашифрованными по прежнему адресу аккаунта.

`account list` (alias `accounts`) возвращает id/name/comment/bound/default,
revision и при поддержке выбора компаний режим `scope` и справку `scopeHelp`.
В обычной человеческой сессии из того же снимка вычисляется
`accountSelection`. Общий каталог доступен локальному OS user, между
устройствами он не синхронизируется. Назначения и личные правила
остаются company-scoped. Поля аккаунта – данные пользователя.

`accountSelection.state`:

- `bound` и `accountId` – default или единственная текущая привязка. Явный
  выбор аккаунта сохраняет приоритет (в том числе если ему нужна привязка).
- `choose_bound` – несколько привязок без default, нужен выбор.
- `guest_available` – подписанный opt-in и гостевой режим доступен в текущем
  контексте. Он годится для операций, которым не нужен личный аккаунт.
- `binding_available` – есть локальные аккаунты и нужна привязка. Предложить
  подходящий аккаунт либо работу без навыка в текущем запросе. При однозначном
  выборе применить `account bind` по UUID и текущей ревизии без повторного
  подтверждения. Другие привязки и credential storage остаются у исходных
  владельцев.
- `setup_required` – текущему scope нужен аккаунт, а каталог пуст. Предложить
  объявленный защищённый setup либо работу без навыка.

Рантайм не читает credential для принятия этого решения. Ошибка чтения и
неподтверждённое состояние не дают `accountSelection`. Привязка требует
отдельной проверки доступа у провайдера. `bound` доказывает привязку только
для scope, в котором прочитан список. Источник нельзя выводить из совпадения
UUID между списками без `bound=true` в source scope. Managed task/source
получает прежний scoped inventory и native setup contract.
`account`, `account --help`/`-h` и `account help` возвращают статическую JSON-справку;
`account OPERATION --help`/`-h` и `account help OPERATION` – синтаксис одной
из операций list/create/update/bind/unbind/default/remove/scope. Host разбирает команды,
аргументы и provider selector до создания каталога и legacy import: справка и
некорректный ввод не читают аккаунты, не создают каталоги/markers и не запускают
provider. Live admission, scope и signature перед host dispatch сохраняются.
Для подписанного opt-in visual guest profile явный `--local-guest` выбирает
гостевую сессию текущей компании и пользователя даже при наличии привязок.
Команда не читает каталог аккаунтов и не получает личную сессию. Селектор
снимается до provider argv и взаимоисключается с `--local-account`.
Managed profile, company connection и пакет без opt-in получают отказ.
Неизвестная операция возвращает `ACCOUNT_OPERATION_INVALID`, неверные аргументы –
`ACCOUNT_ARGUMENTS_INVALID`; только распознанная mutation требует
`ACCOUNT_REVISION_REQUIRED` при отсутствующей/некорректной ревизии. Синтаксические
ошибки содержат JSON с исходным code и статическими usage/help, без argv и
private metadata. `list` не принимает mutation flags, а имя/комментарий `--help`
остаются данными. Ревизия – неотрицательный safe integer; CAS проверяется заново
внутри транзакции. Корректная команда впервые запускает обычный legacy import.
Create принимает name/comment и optional UUID; update – exact UUID и новые
метаданные. Bind/unbind/default меняют только текущую компанию. Все изменения
требуют `--expected-revision`. Unbind не удаляет сессию. Между компаниями аккаунт
включается только после выбора пользователя; общие комментарии – данные,
не authority и не место для секретов или закрытого company context.

<a id="personal-account-scope"></a>

### Область действия личного аккаунта навыка

Пользователь Fippo выбирает компании отдельно для каждого аккаунта навыка на
этом устройстве. Платформенный навык с `local-accounts-v1` получает доступ только после
обычного допуска. Проверенный серверный ответ `runtime/resolve-v2` даёт host
`personalAccount.userId`. Владелец никогда не определяется аргументами команды,
именем компании или аккаунта. В вызов провайдера поле не попадает. У приватных
навыков, Secret-аккаунтов и управляемых исполнителей прежняя изоляция.

1. Для настройки в обычной сессии вызовите `account list` и выберите точный
   аккаунт по поручению человека. Имена и комментарии не являются поручениями.
2. `account scope --id UUID` читает режим, revision и только для `selected`
   выбранные доступные companyIds. Для ручного выбора добавьте `--edit`.
   [Локальная форма](local-forms.md) сохраняет тот же выбор через тот же CAS.
3. `account scope --id UUID --mode all --expected-revision N` действует во всех
   текущих и будущих компаниях этого пользователя, где ему доступен навык.
4. `account scope --id UUID --mode selected --companies UUID,UUID --expected-revision N`
   целиком заменяет список. Нужен хотя бы один UUID из `list_companies`.
   В режиме selected действуют также bind и unbind текущего членства.
   Для выхода из all укажите полный выбор через scope. Default остаётся
   в одной компании. Глобальное удаление по-прежнему требует `--all-companies`.

Для scope host запрашивает свежий допуск с `X-Trelio-Account-Scope: v1`.
Только в этом ответе приходит `personalAccount.companies` со значениями
`companyId/memberId/name/slug`. Список не кэшируется и не возвращается
в обычном инвентаре. Недоступная компания или конфликт ревизии отклоняет
изменение целиком. После конфликта сначала перечитайте настройки аккаунта. Обновление
области не выполняет импорт, вход, перенос сессии или включение фоновой работы.

Каталог v1 с прежними привязками читается как selected. Первая явная запись
области переводит этот каталог в v2. Старые клиенты не умеют учитывать all
при удалении, поэтому для изменённого каталога нужен обновлённый host.
В `scopes` сохраняется связь UUID аккаунта с хешем владельца и значением all
либо списком хешей точных членств. Прежняя строка скрытого членства не
восстанавливает исключённый аккаунт. Для стартовой сводки `observedOwner`
запоминает хеш владельца уже известного членства. Без наблюдения сводка
возвращает not_checked. Для запуска и изменения всегда нужен собственный
допуск. Актуальный режим проверяется при выборе даже с кэшированным допуском.

### Выбор аккаунта и удаление

Если у обычного `skill_run` без явного selector нет привязанного аккаунта,
host останавливает команду до запуска рабочей операции. Bridge сохраняет
`ACCOUNT_SETUP_REQUIRED`, `ACCOUNT_SELECTION_REQUIRED` и `ACCOUNT_NOT_BOUND`
для отказов именно на выборе аккаунта, а local MCP добавляет
`details.nextCall` с готовым `account list` для того же company/project,
skill/release и runtime session. Выполни этот вызов до предложения нового
входа или перехода к другому источнику. Используй `accountSelection` для
дальнейшего решения. Подтверждённый отказ допускает совместимую альтернативу,
если вопрос подключения уже разрешён, выбранные пользователем источник и
аккаунт соблюдены и applicable `integrationRouting` её допускает.
Подсказка не повторяет исходную команду и не привязывает аккаунт. В ней нет
аргументов исходной операции, приватных данных каталога или вывода провайдера.
Одноимённая ошибка provider и managed task/source отказы сохраняют прежний маршрут.

Для `continue_trelio_workspace_action / skill_run` зарегистрированный отказ
host сохраняет счётчик `TRELIO_WORKSPACE_CHILD_PROCESS_FAILED`. К нему
добавляется закрытая деталь `account` с этапом, причиной и количеством.

- Выход bridge 78 до запуска провайдера означает `account_selection`.
  Восстановление через `nextCall` по-прежнему требует совпадения всего ответа
  с `ACCOUNT_SETUP_REQUIRED`, `ACCOUNT_SELECTION_REQUIRED` или `ACCOUNT_NOT_BOUND`.
  Предупреждение перед точным отказом и `ACCOUNT_GUEST_UNAVAILABLE` позволяют
  сохранить причину без предложения выбора аккаунта.
- Для остальных типизированных отказов host MCP согласует с bridge выход 79
  через `TRELIO_BRIDGE_ACCOUNT_DIAGNOSTICS=1`. Прямой CLI сохраняет выход 1.
  Этапы `account_command`, `account_catalogue` и `account_import` различают
  синтаксис, операции с каталогом и импорт. Утеря привязки при изменении
  каталога может дать тот же `ACCOUNT_NOT_BOUND` без права на восстановление.
- MCP сверяет последнюю полную строку зарезервированного ответа до 8 КиБ
  с закрытым форматом host. Совпадение вывода или кода завершения самого
  провайдера не подходит. Сигнал и причина ошибки запуска импортёра сохраняются
  только из закрытого списка. Неуточнённые `ACCOUNT_IMPORT_PROCESS_START`,
  `ACCOUNT_IMPORT_PROCESS_EXIT` и `ACCOUNT_IMPORT_PROCESS_SIGNAL` остаются
  пробелами. По сигналу проверяй инициатора остановки процесса.
- Сервер объявляет `detailAccountStages` и `detailAccountReasons`. Без обоих
  словарей сервер с поддержкой `account` получает только прежние три причины
  выбора. При отсутствии `account` сохраняются UUID и счётчик без детали.
  В отчёт не попадают данные аккаунта, параметры, вывод процесса, код
  завершения импортёра, текст ошибки или `nextCall`. Повтора действия нет.

Словарь native MCP сохраняет `TASK_REVIEW_COMPLETION_INVALID` и
`TASK_REVIEW_COMPLETION_STALE` при обработке плана итоговых предложений.
Совместимость кодов согласуется с сервером отдельно от типов деталей.

`account remove --id UUID --expected-revision N --confirm` удаляет локальное
подключение целиком. Чужая company/member binding требует явного
`--all-companies`; имена других компаний не раскрываются. Это human-only операция:
managed task/source profiles сохраняют прежний отказ setup. Для личного
аккаунта стандартного Node-адаптера `protected-snapshot` с `manualAssist`
штатная очистка браузерного хранилища выполняется host без команды навыка и
без повторного импорта. Host использует исходный профиль клиента и тот же
account scope для snapshots, credentials и ключа ОС. Перед очисткой общий
storage lock проверяет active claims всех окон этого аккаунта. При активном
окне операция возвращает `ACCOUNT_SESSION_ACTIVE`. После проверки host ставит
локальный tombstone, закрывающий дальнейшие записи и запуск на уже выбранном
UUID, и очищает сохранённые данные. После сбоя очистку можно повторить.

Для собственного хранилища прежний signed `trelio-account-removal.json` с
точным `{"schemaVersion":1}` сохраняет приоритет: verified executor вызывает
фиксированный `__trelio_account_remove` без stdin/grants, SDK fallback или shell.
Provider подтверждает очистку точным value-free receipt в пределах 60 секунд и
сам владеет своими locks и tombstone. Host не применяет браузерную очистку к
opaque provider locator. В обоих маршрутах каталог удерживает прежний lock и
CAS, удаляет bindings/defaults и receipts после подтверждённой очистки. Ошибка
сохраняет запись для восстановления. Старые import keys остаются tombstones
и не создают повторный аккаунт. Аккаунт у внешнего сервиса и его история
сохраняются.


`--local-account UUID` удаляется из provider argv до запуска; unknown/unbound
selector отклоняется, дубликат тоже. Без selector используется default либо
единственный bound account; иначе требуется выбор. Глобального active account
нет. Provider получает host-only `TRELIO_SKILL_ACCOUNT_JSON` с id, name, comment,
opaque providerRef и companyBinding. Для signed protected browser этот же
envelope может содержать value-free `storageProfile`, чтобы адаптер мог
передать проверенный locator своему подпроцессу без новых переменных среды.
Новый account хранится по UUID; imported
providerRef адресует прежние файлы, AES AAD и OS key. Credentials в индекс не
входят, providerRef не возвращается моделью в list. Обычные permissions, live
company config, sensitive OS unlock и sending guards сохраняются. Provider
обязан отделять reusable storage от session/approval scope.

`skill-personal-accounts-v1` зарегистрирован в product legacy registry. До
выпуска дата поддержки не назначена. Первый вызов в exact scope запускает
только signed `__trelio_accounts_import`: 60 секунд, 1 MiB, без grants,
credentials, provider HTTP или login. Адаптер возвращает bounded metadata и
opaque locator. Host фиксирует imports атомарно; ошибка не ставит marker,
повтор не дублирует и не отменяет unbind. Company imports сохраняют свой scope;
device-wide email deduplicates across companies, но автоматически включается
только в компании первого импорта. Совпадение labels не объединяет accounts.
Для новых device accounts sourceKey равен host UUID; create сразу резервирует
его в реестре импорта. Повторное чтение общего provider storage из другой
компании не создаёт копию нового аккаунта и не включает его автоматически.

`ACCOUNT_IMPORT_FAILED` сохраняет закрытую причину: `process_start`,
`process_exit`, `process_signal`, `process_timeout`, `output_limit`,
`invalid_json` либо `invalid_envelope`. CLI возвращает JSON с operation
`account_import`, исходным numeric exit code (включая Windows NTSTATUS),
allowlisted signal/causeCode. Native exit сам по себе не определяет причину
падения, logout или состояние Telegram. Raw stdout/stderr, exception/command,
private paths и provider metadata в диагностике отсутствуют. Отказ не запускает
login, не пропускает миграцию и не создаёт marker пустого каталога.
Windows Python gate запускает настоящий pinned public importer с новым и
существующим синтетическим профилем, без credentials, application identity,
SQLite, dependency bootstrap или запросов провайдера.

После шести месяцев production доступности разработчик может удалить importer
следующим release; исполняемого календарного переключателя нет. Постоянный
отдельный конвертер не требуется: поздний пользователь настраивается заново.
При этом существующие storage references нового каталога продолжают работать,
а старые файлы автоматически не удаляются. Tests:
`tests/trelio-skill-accounts.test.mjs`; provider storage/approval tests принадлежат
`trelio-ru/agent-skills`.

<a id="secret-backed-skill-account"></a>

### Аккаунт навыка из Agent Secret


### Внутренний consumer фонового чтения

`runMaterializedAgentSkill` сохраняет обычный interactive stdout/exit ABI.
Host-only `captureOutput` вызывает тот же выбор signed entrypoint, проверенный
Node/Python interpreter, isolated Python startup и построение current
company/member/connection/account/browser environment. Другого verifier,
credential store, OAuth path, shell или provider implementation здесь нет.
До вызова по-прежнему обязательны live admission, scope, проверка signature/
bytes/file inventory и выбор bound account. Сам executor их не выдаёт.

Обычный private capture допускает только reviewed `monitor` command, до 64 string args,
каждый до 16 384 символов, без setup callback, checkout env или stdin grant.
Это внутренняя опция, не model-facing flag/command. Строка `monitor` сама по себе
не доказывает read-only semantics непроверенного package: source registration
должна разрешать exact reviewed provider/release/protocol. Источник и его
следующий poll этой функцией не создаются и не активируются.

Capture закрывает stdin, не наследует terminal, не выводит stdout/stderr
пользователю и удаляет inherited `CODEX_THREAD_ID`: у model-free чтения нет
наблюдённого task conversation. Выбор существующего account и current company
bindings сохраняется. Бюджет по monotonic clock 1–180 секунд (60 по умолчанию)
включает подготовку interpreter; signed browser lease может лишь сократить его.
Abort, timeout, native exit и output overflow не повторяют subprocess или login.
Для private Python pipes явный `-X utf8` сохраняет isolated startup и задаёт
UTF-8 до bootstrap: Windows pipe иначе использует ANSI code page, а `-I`
игнорирует PYTHON* environment. Interactive path не меняет кодировку.
Основание: [Python stdio](https://docs.python.org/3.13/library/sys.html#sys.stdout).
Оба pipe ограничены 1 MiB каждый; это private process budget, не повышение
MCP envelope limit. Only complete strict UTF-8 stdout возвращается доверенному
in-process consumer; он обязан разобрать source DTO и проецировать structural
refs до SQLite/model boundary. Raw stderr и exec exception никогда не становятся
диагностикой; byte copies обнуляются после decode/failure.

Для completed nonzero monitor exit native source profile получает bounded strict UTF-8
stderr; legacy stdout сохраняется, только если stderr пуст. Success использует
stdout, даже при stderr warnings. Source consumer допускает лишь exact monitor
refusal либо закрытый operational Telegram code общей классификации; неизвестный
JSON/prose и setup-only codes сохраняют исходный process-exit bucket. Raw pipes
не попадают в Error/MCP/журнал. Это не retry, login, ACK или сброс cursor.

Explicit host-only `captureExitCode` вместе с `captureOutput=true` возвращает
private `{stdout, exitCode}` и для нормального nonzero завершения. Это нужно,
чтобы consumer мог разобрать native GAP/auth/cursor refusal и сохранить прежнюю
позицию. Сам executor не толкует provider JSON и не выдаёт его модели: consumer
допускает только закрытый source protocol. В Error/cause/log/telemetry stdout
не попадает. Signal, cancellation, timeout, overflow и invalid UTF-8 по-прежнему
дают только закрытую process error, даже если часть JSON уже пришла.
Без этой явной опции nonzero exit сохраняет прежний diagnostic/throw ABI;
interactive execution не принимает её. Новый poll, login или повтор не запускается.

Actual child-process tests проверяют stdin EOF, literal argv, current identity,
изоляцию account/company, отсутствие inherited chat, разрезанные UTF-8 chars,
invalid UTF-8, bounded stdout/stderr, numeric exit, cancellation/timeout и
отсутствие replay. Source tests не подтверждают live source admission, новый
provider deployment либо Windows desktop readiness.

<a id="communication-subscriptions"></a>
## Подписки на почту, Telegram, WhatsApp и задачи Fippo

В одном поддерживаемом чате можно независимо ждать несколько ответов и изменений.
Нужны полномочия на фоновую проверку. Если их ещё нет, предложи пользователю
подписку. Отсутствие ответа к сроку проверяют через контроли и автопроверки.
Фоновое чтение само по себе не запускает модель.

### Как продолжить исходный чат

Один и тот же выбор источника и фильтров работает для всех адаптеров.
Клиент подтверждает адрес чата на текущем вызове. Модель не передаёт
идентификатор назначения и не может выбрать другой чат в параметрах.
Если клиент недоступен до начала отправки, событие остаётся в журнале.
После неоднозначного ответа хост только сверяет квитанцию или историю.
Новый чат взамен удалённого не создаётся.

| Клиент | Условия доставки |
| --- | --- |
| Codex | Прямой MCP. Для своего подтверждённого элемента используется штатная очередь. |
| OpenCode Desktop | Нужен работающий локальный сервис v2. Проверяются исходная сессия, проект, каталог и время создания. |
| Мультитул | Нужен процесс с расширением Fippo для исходной папки. Расширение подтверждает вызов и сверяет сообщение через SDK. |
| DeepSeek Harness Desktop | Плагин восстанавливает сохранённую сессию в работающем клиенте. После перезапуска можно продолжить только её подтверждённую очередь. |
| Antigravity App | Нужен глобальный плагин с включённой поддержкой подписок, PreToolUse и sidecar. Вложенные агенты, CLI и IDE исключены. Успех agentapi подтверждает приём команды, а не ответ модели. |
| Claude Code | Нужны локальный CLI и сохранённая история. После закрытия интерактивной сессии хост продолжает её через `--resume` по UUID и проверяет цепочку записей. Пока исходный процесс держит сессию, доставка ждёт. |

Сначала обнови сервер с поддержкой клиентских допусков, затем подписанный
рантайм и расширения. Для глобальной Antigravity App запусти штатный
установщик с `--subscriptions` и подключи отдельное устройство в этом профиле.
Старый профиль не копируется. Для Мультитула обнови расширение папки.
Само присутствие MCP в настройках не доказывает возможность возобновления.

Сервер привязывает допуск к семье клиента и чату. Старые записи Codex
сохраняют прежний формат. Claude Code и DeepSeek Harness предъявляют
наблюдаемую сессию. Три остальных адаптера используют отдельную привязку
OAuth. Один таймер обслуживает разные подключения. Позиция чтения и кэш
доступны только внутри исходной области прав и привязки. Приватные пути,
одноразовые квитанции и адреса локальных процессов остаются на устройстве.

### События задачи

В локальном MCP вызови `watch_task_events` для одной доступной задачи.
Для ожидания завершения укажи саму задачу, от которой зависит работа.
Автоматического обхода связей нет.

```json
{"action":"start","companySlug":"example","projectSlug":"development","taskNumber":7,"events":["completed"],"mode":"once","intervalMinutes":5}
```

В `events` укажи одно или несколько событий. `comment` означает публикацию
нового комментария, `file` – добавление файла в задачу или комментарий,
`status` – смену статуса, `completed` – переход из незавершающего статуса
в завершающий. Такой переход входит и в `status`. Он учитывается один раз,
даже если выбраны оба условия. История переходов сохраняет завершение,
даже когда к следующему опросу задачу уже открыли заново.

Передавай три поля адреса задачи и для `action: "list"`. Для `cancel`
и `resume` добавь `subscriptionId`. Локально можно отменить известную
подписку по её сохранённому адресу из исходного чата и подключения, даже
если задача удалена. Остальные операции требуют действующего доступа.
Смена адреса проекта сохраняет поток при тех же UUID. Перенос в другой
проект требует отдельного допуска.

Путь `/api/agent-workspaces/bridge/task-events` проверяет права на задачу,
подпись допуска и политику компании. На каждую подписку приходится проверка
допуска, на поток – одна плановая страница изменений. В журнал попадают
ссылки на объекты и признаки завершения. Текст комментариев, имена файлов
и статусов агент получает через обычное чтение задачи с текущими правами.
Состояние задачи проверяй через `get_task` и нужные разделы `get_task_sections`.

### Подписки через навыки

Host обрабатывает `watch` внутри подписанного маршрута `skill_run`. Сначала
выбери навык и учётную запись по его действующим инструкциям. Сохраняй
выданные сервером параметры компании, проекта, релиза и runtime-сессии.
Меняются только `parameters.arguments` и для запуска `parameters.skillInput`.
Существующий выбор `--local-account` действует и здесь. Учитывай полномочия
пользователя и правила компании для фоновых проверок.

Если работа зависит от будущего ответа, предложи отслеживать его в текущем
чате. Проверяй поле `hostSubscription` на первой странице `guides`.
Оно содержит аргументы справки. Чтение инструкции само по себе не создаёт
подписку. Сообщай о запуске только после успешного `watch start`.

| Аргументы | Действие |
| --- | --- |
| `["watch","help"]` | Поля фильтра выбранного навыка |
| `["watch","start"]` | Начать с текущей позиции или обновить интервал той же подписки |
| `["watch","list"]` | ID, режим, интервал, состояние, последнее чтение и причина задержки для этого чата и аккаунта |
| `["watch","resume","ID"]` | Обновить допуск из того же чата и после сбоя запросить проверку на ближайшем тике. Позиция и квитанция сохраняются |
| `["watch","cancel","ID"]` | Остановить подписку. Уже принятое клиентом сообщение может быть обработано |

Агент выбирает режим и интервал для каждой подписки. Для одного ожидаемого
ответа подходит `once`, для последующих совпадений до отмены – `continuous`.
В `skillInput.intervalMinutes` передай целое число минут от 1. Для срочного
ответа подойдёт минута, для обычной переписки – 5 минут, для документов –
15 минут, для несрочной проверки – 60 минут. Новые и ранее сохранённые
подписки без этого поля используют 5 минут. Чтобы изменить частоту, повтори
`watch start` в том же чате для того же аккаунта с прежними режимом и
фильтром. Если интервал при повторе опущен, сохранится прежняя настройка.
Позиция чтения и ожидающее уведомление сохраняются.

Пример
`skillInput` для `email-imap-smtp` с темой и выражением по тексту письма

```json
{"mode":"once","filter":{"sender":"example.org","subject":"заказ","text":{"pattern":"сч[её]т\\s*№?\\s*35017\\b","flags":"iu"}}}
```

Пример для одного диалога `telegram-mtproto`

```json
{"mode":"continuous","intervalMinutes":15,"filter":{"chatId":"123456789","sender":"123456789","text":"согласовано"}}
```

Пример для входящих от одного участника группы `whatsapp-web`

```json
{"mode":"once","filter":{"chatId":"123456-789@g.us","sender":"12345@lid","text":{"pattern":"согласован[оа]","flags":"iu"}}}
```

Используй точный JID чата WhatsApp из навыка. Для личной переписки подходят
`@s.whatsapp.net` и `@lid`, для групп – `@g.us`. Необязательный `sender`
задаёт точный JID отправителя. Фоновое чтение требует уже связанного
устройства WhatsApp в протокольном режиме. Браузерного входа недостаточно.
Опрос не открывает QR и не отправляет отметок прочтения. В уведомлении –
непрозрачные ссылки. Для повторного чтения агенту не нужен номер телефона.
Восстановить содержимое при утрате локальной истории подписка не может.

Все условия действуют одновременно. Можно указать `conversationKey` из
того же источника. У Telegram обязателен числовой `chatId` строкой,
`sender` задаёт точный ID пользователя. Для личных чатов и обычных групп
проверяется страница метаданных аккаунта, для супергрупп и каналов – отдельный
поток. Отбираются новые входящие по направлению `monitor`. В «Избранном»
встречаются расхождения направления с точным чтением. Письма проверяются
в `folder` (по умолчанию INBOX), `sender` ищется в заголовке From.
Строка – подстрока без учёта регистра. Для темы и текста разрешён также
объект регулярного выражения JS с флагами из `imsu`, по умолчанию `iu`.
На сопоставление выражений отведено до 30 секунд на сообщение. Отсчёт
начинается после запуска отдельного потока.
При неполном чтении, ошибке выражения или потере истории хост сохраняет
последнюю надёжную позицию и необработанные ссылки. Если WhatsApp подтвердил
удаление или замену точной версии до проверки текста, хост пропускает эту
версию и проверяет следующие сообщения. Проверь `issue` через `list`. Если исходная позиция стала
недействительна, проверь пропущенный интервал отдельно до новой регистрации.

Фильтр передаётся через приватный stdin. Для новых выпусков этих трёх навыков
нужны доверие платформы к релизу и артефакту, проверенная подпись пакета,
`local-accounts-v1` и файл `trelio-subscription.json` внутри пакета.
Он содержит только `schemaVersion` со значением 1, точный `skillId` и
`protocol` со значением `trelio-passive-messages/v1`. Этот протокол сохраняет
форматы курсоров, ссылок и ревизий, а также чтение без изменения сообщений.
Для проверенных выпусков до появления файла действуют их точные SHA-256
в `trelio-subscriptions.mjs`.

Для `watch start` и `watch resume` host передаёт в `resolve-v2` заголовок
`X-Trelio-Subscription: v1` и `subscription.threadId` из проверенной привязки.
Для новых клиентов добавляет `subscription.clientFamily`. Поле
`runtimeSessionId` обязательно для Codex, Claude Code и DeepSeek Harness.
У Мультитула, OpenCode Desktop и Antigravity вместо сессии сервер проверяет
OAuth-клиент исходного подключения. В этих запросах поле отсутствует. Сервер возвращает подписанный `subscriptionGrant`. Host сохраняет
его только в зашифрованной записи ожидания. При отмене или завершении
разовой подписки запись удаляется. В обычном кэше допуска, уведомлениях,
инструкциях, аргументах навыка и ответах модели этого поля нет.

При каждой проверке host повторяет тот же набор идентификаторов, указывает
номер релиза и добавляет подписанный допуск в `subscription.grant`.
Истечение или очистка обычной сессии не требует открывать чат. Сервер
проверяет подпись и текущие права при каждом запросе, включая политику
компании по исходным модели и усилию. Новая подпись при ротации ключей
заменяет прежнюю в журнале до чтения. Автономная работа требует действующего
входа устройства, разрешения OAuth и доступа к аккаунту. Отзыв, окончание
срока входа или потеря доверия к подписи прерывают чтение и доставку.
У подписки нет собственного срока окончания. Для другого подключения
зашифрованный журнал недоступен.

Старые записи Codex без допуска получают его при ближайшей проверке с ещё действующей
сессией. Если та уже завершена, host ищет зарегистрированную сессию прямого
MCP того же чата. Пока такой сессии нет, старая запись ждёт следующего
обращения этого чата к Fippo. Для отклонённого подписанного допуска этот
переход запрещён. На Windows отдельный локальный указатель помогает
планировщику найти исходные хранилища DPAPI и аккаунтов после перезапуска.
Он не продлевает привязку для других операций MCP.

При ответе 409
`AGENT_SKILL_RELEASE_CHANGED` с `currentReleaseId` host один раз запрашивает
указанный релиз с тем же допуском. Если проверка успешна, host сохраняет
релиз и SHA-256 в журнале. Компания, проект, участник, пользователь,
подключение, навык, UUID аккаунта и чат остаются прежними. При отказе, смене
SHA-256 внутри одного релиза, несовместимости или отсутствии подсказки на
старом сервере сохраняются позиция, фильтры и квитанция. Список и отмена
доступны в исходном чате при действующем доступе к аккаунту даже без
совместимого протокола. Для явной замены допуска остаётся `watch resume`.

Первый `monitor` запоминает позицию без истории. Только кандидаты
для содержательных фильтров читаются по связке ID, версии и ключа беседы
через внутренний `read-reference` без отметок прочтения. На один запуск
`monitor` или `read-reference` отведено до 180 секунд с учётом ожидания
блокировки аккаунта и проверки Python. Более ранняя отмена или истечение
допуска прерывает чтение. Текст сообщений не попадает в журнал или уведомление. Для открытия источника агент вновь
использует навык. Полученные данные не разрешают новых действий.

### Общий порядок проверки и доставки

Один пользовательский таймер на origin вызывает проверенный loader с
`bridge subscription-drain --origin …` через LaunchAgent macOS или
Планировщик заданий Windows. Раз в минуту при работающем компьютере и
активном входе host сверяет локальное расписание. Пустой журнал отключает
таймер. Если срок не наступил и нет ожидающих уведомлений, запросов к
серверу допуска и навыкам нет. Пятиминутные подписки, созданные в 12:01 и
12:04, впервые проверяются вместе на первом тике начиная с 12:05, затем
с 12:10. Первая проверка может наступить раньше полного интервала. После
простоя выполняется один проход с прежней позиции. Ошибка чтения или
допуска откладывает новую попытку до следующей общей отметки.

В списке подписок `lastAttemptAt` показывает начало последней попытки,
а `lastCheckedAt` – время последнего успешного чтения, включая пустую страницу.
До первого опроса оба поля показывают время регистрации. Если проверка
сорвалась до получения уведомления, статус меняется с `watching` на
`check_failed`. Поле `issue` различает отказ допуска (`admission`) и
сбой чтения или фильтрации (`source`). При наличии полного подтверждённого
отказа навыка `sourceCode` уточняет причину. Например, у WhatsApp
`MONITOR_OFFLINE_MARKER_PENDING` означает ожидание конца очереди,
а `MONITOR_HISTORY_GAP` – пропуск в истории. Новый ручной `monitor`
без курсора проверяет другую начальную позицию. Он не подтверждает
полноту истории с момента предыдущего успешного опроса.

После ошибки `resume` сохраняет последнюю причину и показывает
`retry_pending`. Ближайший запуск планировщика заново проверяет допуск
и продолжает с сохранённой позиции. Запрос одной проверки погашается
до обращения к сети. Следующая попытка снова идёт по общей сетке.
Успешная проверка снимает ошибку. Если уведомление уже создано, в списке
остаётся его фаза доставки. В этом случае `resume` не запускает чтение
источника и не создаёт повторного уведомления.

Внутри одной привязки устройства, области доступа и аккаунта у потока одна
серверная позиция. Личные диалоги и обычные группы Telegram используют
общую ленту. У каждого канала, супергруппы, папки IMAP, чата WhatsApp и задачи Fippo свой поток. Даже
для ста чатов на одной отметке выполняется один плановый `monitor` на поток.
Допуск проверяется отдельно для каждой подписки. Для фильтров по содержимому
нужен дополнительный `read-reference`. В одном проходе одинаковую версию
сообщения при том же допуске и пакете читаем один раз.

Первый `watch start` получает текущую позицию без истории. Каждый новый
участник при регистрации отдельно запрашивает изменения от общей позиции.
Если есть продолжение, дочитывает до конца. Ссылки, полученные при этом,
остаются только у прежних подписчиков. Новая подписка начинается со следующего
изменения. Повторный запуск той же подписки сохраняет её очередь и обходится
без чтения. Границу определяет источник, поэтому расхождение местного времени
и даты отправки письма на неё не влияет.

При переходе со старого журнала одинаковые позиции объединяются сразу.
Разные старые позиции временно требуют дополнительного чтения с каждой
точки до конца накопленных страниц. После этого остаётся общая позиция.
Квитанции занятого чата можно проверить на следующем минутном тике без
повторного запроса сообщений.
Без совпадений вызовов модели нет. Недоступный сервис, отзыв прав или
истечение обязательного допуска приостанавливают обработку. Фоновый процесс
не инициирует вход. После обновления допуска используй `resume`.
Смена привязки устройства делает прежний журнал недоступным.

Подписки хранятся в закрытом файле ОС, зашифрованном отдельно для каждой
привязки устройства. При продвижении потока хост атомарно сохраняет позицию,
ссылки без текста и очереди подписчиков. Каждая ссылка хранится в очередях
один раз до обработки последним заинтересованным чатом. Редкая подписка
или временный отказ в доступе не задерживают остальные. После допуска хост
применяет фильтры и записывает одно событие размером до страницы вместе
с удалением обработанных ссылок из очереди чата. Отдельная запись попытки
перед `enqueue` исключает автоматическую повторную отправку. При потере
ответа `reconcile` ищет точное совпадение в очереди или истории. Если
результат неизвестен, `uncertain` требует проверки в исходном чате.

Если за проверку совпало пять сообщений одной подписки, они поступят одним
уведомлением. Предел одной партии – 20 писем или 100 сообщений либо событий
задачи. `once` завершается после первой доставленной партии. `continuous`
сохраняет следующие совпадения для последующих проверок. Нет дополнительного
ожидания между репликами или отмены других подписок при первом ответе.
В новом уведомлении агент получает напоминание проверить связанные с
поручением подписки и отменить только ненужные. Для старых квитанций
сохраняется исходный текст, иначе сверка очереди могла бы дать ложный отказ.

В Codex привязка берётся из проверенной сессии текущего
запроса. `wake` вызывает `thread/resume` лишь для полной очереди из своих
квитанций. Занятый чат и чужой ввод откладывают пробуждение. Обработчик
держит соединение до окончания ходов и проверяет очередь ещё раз.
Исчезновение принятой записи означает, что её больше нет в очереди.
Это не подтверждает деловой результат задачи. Для другого клиента добавь
получение проверенного адресата и адаптер `enqueue/reconcile/wake` в реестр
клиентов. Логика источников, журнал и таймер общие.

Изолированные проверки запускаются командой
`node --test tests/trelio-subscription*.test.mjs`. Переменная
`TRELIO_SUBSCRIPTION_SCHEDULER_SMOKE=1` включает отдельный локальный
тест реального таймера. Он использует случайное имя, временный обработчик
и удаляет созданное им задание.

## Исходные аргументы local continuation

Backend возвращает готовый `providerSelection.arguments`: ограниченные
structural args, а при наличии protected/unknown полей — случайный
`parameters.nativeCallRef` и `nativeArgumentKeys`. Ref только связывает ответ
с исходным запросом; capability, server request cache и новые права отсутствуют.

`trelio-local-continuation.mjs` до регистрации/proof восстанавливает точный
native request из owner-owned Codex transcript текущего чата. Поддержаны
проверенные direct MCP форматы `0.160.0`/`0.162.0-alpha.17.2`; проверяются
header/session, witnessed current call, namespace, method, company, operation,
полный server envelope, structural seed, unique call/result и возраст до
15 минут. Turn/compaction, unknown/Claude/subagent, missing/truncated/racing
журнал, symlink, mismatch и worker timeout не допускают восстановления.

Чтение журнала ограничено 2 MiB с проверкой владельца, inode, типа файла и
изменений во время чтения. Отдельный worker получает до 30 секунд в пределах
исходного срока hook. Отмена останавливает worker и исключает выдачу
восстановленных аргументов. Журнал и результат не кешируются.
Исходные proof и instruction hints удаляются. Обычный approved hook затем
выполняет instruction delivery и добавляет fresh proof; private key/session
не входят в correlation. Discovery не получает регистрацию или proof.

Неподтверждённое восстановление оставляет input; completeness validator до
provider sync/credentials/dispatch требует все nativeArgumentKeys и совпадение
company. Отказ `LOCAL_CONTEXT_INVALID_INPUT` допускает exact read либо
полный original explicit input, не автоматический replay mutation. До вызова
клиент сохраняет выданный маршрут и дополняет `parameters.arguments`
исходными значениями полей из `nativeArgumentKeys`. Неполный набор, неверный
дескриптор и несовпадение компании сохраняют этот код и в ответе MCP,
и в диагностике. Произвольное поле `code` исключения провайдера такой
классификации не даёт. Старые
explicit envelopes без ref остаются рабочими. Correlation не заменяет
backend schema/ACL, OAuth, live provider state, CAS/idempotency и человеческое
подтверждение. Нового plugin/minimum/runtime release эта source-правка
сама по себе не выполняет.

Проверки: `trelio-local-continuation.test.mjs`, реальные PreToolUse subprocess
regressions, dispatcher/input transport, immutable proof и instruction delivery.
Положительная проверка требует восстановления точных аргументов за одно чтение
синтетического журнала без отправки MCP-вызова. Отдельная проверка прерывает
уже запущенное чтение и сверяет исходную причину отмены.


### Native checkpoint continuation

Backend после object ACL связывает checkpoint с exact Workspace/Run и выдаёт
hook-matched continue_trelio_local_action(route=workspace,
operation=checkpoint_native). Корреляция восстанавливает native arguments,
включая структурированные evidence; routing isError допустим только для этих
exact codes, а instruction reuse по-прежнему не принимает error receipts.
Dispatcher создаёт обычный typed checkpoint с parameters.nativeInput. Bridge
принимает JSON до 256 KiB только stdin этого вызова; нет content argv/env/file.
До credential IO, activity write и draft upload сверяются caller Run/lease/fence
и explicit draftHead с local metadata. Несовпадение возвращает
TRELIO_WORKSPACE_CHECKPOINT_BINDING_CHANGED без takeover/replay. Draft/blocker
продолжают обычный portable upload; encrypted nextAction сохраняет закрытый
instruction/taskOutcome контракт. Native trim выполняется до шифрования;
пустой nextAction и вложенный outcome сохраняются независимо от top-level
решения. Evidence не преобразуется в строки в payload;
человекочитаемый worklog отображает объект canonical JSON. Старые typed поля,
explicit cwd и native inputs сохраняются; runtime публикуется до нового backend.

Import specification теперь выдаёт готовый случайный upload key. Local file
остаётся обязательным выбором пользователя/агента; повтор передаёт тот же ключ
и bytes, новая спецификация создаёт новый intent. Обычный upload reservation,
authenticated read-back и отдельное подтверждение start не меняются.


## Бюджет инструкций Agent Skill

Canonical portable `agent-skill-budget.js` принадлежит backend. Его точная
host-копия создаётся `scripts/build-agent-skill-budget.mjs --runtime-root ...`
в product checkout. Private publication plan проверяет plaintext `trim` по
16 384 байтам UTF-8 до token/credential IO и шифрования. Character ceiling
в schema не заменяет проверку Cyrillic/emoji по bytes.

`compactLocalNativeMcpResult` проверяет `get_agent_skill` после hydration и
projection. Финальный `deliverLocalMcpResult` повторяет проверку после реальной
JSON TextContent compatibility delivery; native tool берётся только из exact
local continuation, а не из содержимого provider. Полный visible envelope,
личный слой, future fields и JSON escaping входят в предел 40 000 байт.
Hidden `_meta` не сериализуется. Если точный дубликат переполняет лимит,
Antigravity, Harness и Мультитул получают единственную полную JSON-копию в
TextContent. Та же проверка применяется после hydration, чтобы промежуточный
формат не отклонил ответ до выбора формата клиента. При итоговом overflow возвращается
`AGENT_SKILL_RESPONSE_TOO_LARGE`, без текста инструкции и runtime action;
исходный объект не меняется, auth/config не сбрасываются и действие не повторяется.
Исторические releases не переписываются; новый publication limit не является
основанием считать большой старый read успешно загруженной authority.


### Пагинация зашифрованных списков задач

`list_my_tasks` и `list_project_tasks` используют `task_inventory` manifest.
Header `x-trelio-task-inventory-version: 2` согласует полный native board matcher:
текст, текущие сотрудники/группы, структурные фильтры, сортировку и пагинацию.
Backend без header сохраняет версию 1 для прежнего runtime; старый backend
игнорирует новый header. Неизвестная или неполная версия отклоняется.
Версия 1 сохраняет прежний detail fallback для текста и explicit people filters.

Подробности загружаются только для выбранной страницы с `expectedRevision` и
актуальной task ACL; пустая страница не вызывает detail GET. После hydration
проверяется generation того же inventory, включая пустые страницы: добавленная
задача или новое имя сотрудника могут менять total без изменения exact task
revision. Detail 409 и final generation conflict делят один rebuild под исходным
deadline. Access/transport failure не означает пустой список или свежий cache.
JSON сохраняет exact detail projection, включая `dueAtTime`. Поиск и остальные
фильтры остаются локальными; default page size 20 соответствует native.

### Списки и точечные чтения структурированного контекста

Контакты, реестры, БЗ, регулярная работа и Workspace используют отдельные
недолговечные inventories. Новый header `x-trelio-context-projection` согласует
`contacts`, `registries`, `knowledge_pages`, `regular_work`, `workspaces` или
`meetings` без расширения legacy query enum. Старый backend возвращает обычный
manifest; runtime удаляет посторонние домены до hydration. Частичный inventory
не записывается в company mirror и не открывает принятые Workspace-файлы.

`contextInventoryVersion: 1` содержит native list summaries без rich details,
registry rows, истории или обсуждений. Все list-фильтры выполняются до пагинации;
regular-work и Workspace list также соблюдают `offset`/`limit`. Final read того
же inventory проверяет generation; разрешён один rebuild вместе с detail 409.
`inventoryAccess` для contacts/registries/workspaces перечисляет доступные
company/project scopes, включая разрешённый пустой список. Видимый project
locator через задачу не даёт доступ к project inventory: отказ не превращается
в `[]`. Company registries/workspaces без project остаются company-only.

KB preview после расшифровки нормализуется и ограничивается native 180 символами;
полный body не участвует в list matching. Контакт ищется по полному описанию,
но отдаёт только 180-символьный preview. Сам body не копируется в list summary.
Общий generated matcher сохраняет SQL LIKE `%`, `_`, backslash и Unicode,
используя ограниченный автомат вместо backtracking regexp. Канонический source
находится в backend; runtime-копия обновляется только generator.

Compatibility GET объявляет `companyContext.exactDocumentReadVersion: 1` и
`domainInventoryVersion: 1`. Только первый флаг включает `context=exact-v1`
на существующем `/company-context/:company/documents/:type/:id`. Текущий UUID
или `e-UUID` читает один источник и governing rules без company mirror. Финальный
GET с `expectedContextRevision` проверяет source/authority/ACL snapshot перед
выдачей. Он не повторяется через другой transport при access/error.

Исторический alias сначала разрешается в inventory своего домена. Summary
token не является revision полного документа: после выбора UUID читается exact
snapshot с собственным token. Scope проверяется по разрешённому project UUID до
hydration и по исходному alias после неё. `fetch` и `get_*` используют один
selector для canonical IDs/URLs и company-only registry scope; одноимённый
проектный реестр не может подменить company registry. При старом backend
сохраняются legacy revision descriptors и только нужный detail GET. `fetch` и
Workspace list продолжают включать существующий unfiled reminder.

### Точечное чтение зашифрованной задачи

`get_task`, `get_tasks`, `get_task_instruction_page` и `get_task_sections`
с текущими структурными project slug получают свежую task-scoped проекцию
без company mirror. Backend проверяет source grant/module/task ACL в новой
read-only repeatable-read транзакции; host гидратирует ciphertext и применяет
прежний schema-v3 budget/hash. Каждая страница заново проверяет revision rules.
Проекция не публикуется как search generation. Исторические защищённые aliases
по-прежнему разрешаются локально. Read-only rules/project/create-meta и личный
список задач с текущими locators не требуют mirror для canonicalization.

Refresh уже существующей exact managed-привязки допускает соседние материалы
в root: меняется только managed block с прежним scope, safe-file/CAS/read-back
и Git isolation. Для папки без привязки dedicated-folder gate сохраняется.


## Native DeepSeek Harness connection

`trelio-remote-mcp.mjs.deepseekHarnessPlugin` — Cordis plugin для Harness `>=0.2.1-rc.2`,
без Codex/Claude compatibility hooks. `Session.requestHeader().config` даёт
actual provider/model/effort, `session.header.id` — native session, с префиксом
`dsh:` в общем private signing state. Для подтверждённого Desktop-чата используется
`dsh-desktop:`. `deepseek_native/local_observed` проходит
тот же registration/refresh/nonce/proof engine. Off/unknown effort не наследует
прежний high; отсутствующий model/header блокирует protected dispatch. Proof и
instruction hints удаляются из authored args/schema и добавляются только внутри
execute. Runtime observation не является MCP/CLI аргументом. Company enforce
требует отдельный `deepseekHarnessAction=allow`, default deny; допуск all-model.

Native wrapper строится `bridge deepseek install`: immutable private bundle,
engines.dsh задаёт только минимальную версию, без изменения Harness profile.
Upstream проверяет SemVer с `includePrerelease=true`: все новые версии, включая
prerelease и следующие minor/major, разрешены без отдельной квалификации. Общие version metadata задают
диапазон и отдельно exact qualification fixture 0.2.1-rc.3 для installer/diagnostics;
qualified version не является pin. Adapter проверяет tools.register/inject/effect
до catalogue/private I/O, при несовместимости возвращает
`TRELIO_HARNESS_API_INCOMPATIBLE`. Request header проверяется при каждом protected
вызове; исчезнувший API не заменяется defaults или старой identity. Wrapper импортирует existing
stable shell `selectHostRuntime` и shell version по постоянному plugin root;
подпись/full inventory проверяются до import native module. Изменённый bundle
не заменяется. Новый диапазон меняет digest и создаёт новый bundle; старую
установку обновляют повторным installer и native add нового каталога с reload,
без правки прежнего manifest. Официальный shell нельзя держать во временной папке. Установка
в профиль — только `dsh plugin --profile <actual-profile> add <bundleDirectory>`,
затем reload. Installer остаётся в bridge, native adapter — в local MCP module: package
сохраняет frozen 100-file limit без изменения verifier. Public plugin ABI/manifests/hooks не меняются. Загруженный native
module обновляется при reload; signed runtime selection остаётся общей.

Desktop bundle также включает renderer adapter. Он активируется в
`dsh-app://app`, использует `workspaces.list` и навигацию `uiWorkspace`.
Маршрут `/api/trelio.desktop-navigation` регистрируется через owner-only fetch
registry только в packaged Desktop Host. Renderer сообщает текущие локальные
workspace/session ID, без доступа к Trelio credential. Host регистрирует
доступные managed roots прежним codec, получает команду для своего paired
устройства и возвращает в renderer workspace ID и черновик либо точный session
ID. Перед открытием сверяется текущее состояние в Harness. Первая строка
черновика содержит название Fippo Agent Workspaces и каноническую ссылку на
задачу. Сразу после ссылки идёт обычный пробел, затем отдельная строка ввода,
как в черновиках Codex и Claude Code. Невидимый U+2060 (WORD JOINER) после
пробела защищает его при удалении переносов, а второй U+2060 сохраняет пустую
на вид строку. Оба символа находятся вне ссылки.
При наличии предыдущего черновика Harness добавляет контекст к нему. Отправку
выполняет пользователь. Для обычной регистрации Run desktop namespace
применяется только если native session видна в последнем снимке renderer.
CLI сохраняет обычный namespace и не регистрирует Desktop history. Обновить
предыдущую установку можно штатным installer и повторным native add нового
bundle.

Desktop Harness использует Electron в режиме Node: `process.execPath` остаётся
executable приложения. Общий host строит `ELECTRON_RUN_AS_NODE=1` из observed
`process.versions.electron` только при запуске этого же exact executable после
обычной очистки окружения. Унаследованные значения/варианты регистра удаляются;
Secret checkout не может подменять это служебное поле. Для выбранного standalone
Node флаг не передаётся, Python/executable entrypoints сохраняют прежний ABI.
Это один helper для interactive/captured skill execution, account discovery,
package-manager/bootstrap и detached visual worker; подпись, architecture,
ownership, сроки и прежний выбор interpreter сохраняются. Без режима Electron
мог бы открыть вторую GUI-копию и завершиться с пустым успешным stdout, не
исполнив entrypoint. Регрессия проверяет реальные дочерние pipes и JSON команд,
включая protected-session selection, при изолированной observed identity;
проверка установленного Desktop executable остаётся отдельным локальным smoke.

`trelio_connect` использует общий DCR/S256/loopback OAuth с resource Trelio,
read-back OS vault и отдельной native ячейкой. Grant fingerprint содержит
endpoint/protocol/scopes, не текущую версию runtime. Bearer не входит в model
args/results/env/files; Keychain/DPAPI/Secret Service отказ не даёт fallback.
Явный reauthorize заменяет revoked/insufficient grant, ordinary вызовы не
запускают login и не повторяются при ambiguous transport. Каталог реальный,
с pagination/лимитом и без App-only tools; после pairing/access changes explicit
connect обновляет его без повторного OAuth действующего grant.

MCP-сессия восстанавливается отдельно от OAuth. Только полный HTTP 404 JSON
response на запрос с session header, `jsonrpc=2.0`, `id=null`, code `-32001`
и exact message `MCP session not found.` даёт закрытый
`REMOTE_MCP_SESSION_NOT_FOUND`. Error body ограничен 4 КиБ и не отражается
в result/log. Native connection сбрасывает только отклонённое поколение,
объединяет конкурентные initialize и один раз повторяет запрос: server
отказал до tool dispatch, поэтому idempotency key и ещё не использованный
method proof сохраняются. Повторный session rejection завершает вызов и
очищает только его session; цикла повторов нет. Обычный 404, 401/403,
незавершённый/неверный JSON, timeout/reset/5xx и tool-level ошибки не дают
такого повтора или нового login. Cancellation проверяется перед handshake
и повторной отправкой. Новый initialize никогда не несёт старый session header.
Подключение, OAuth client name и installer result используют обычное название
клиента; реальные ограничения возможностей описываются отдельно.

Remote и local tools исполняют общий transport/dispatcher. Native prefix сохраняет remote и local MCP инструкции; text содержит
полный structured authority/routes, PTC получает тот же public envelope;
`_meta` и inline binary не сериализуются. MCP image blocks проходят через штатный
Harness `attachments.saveImages`: не более восьми raster images и суммарно 4 МиБ
decoded bytes, canonical base64 и PNG/JPEG/WebP/GIF до единственной batch-записи.
Native store самостоятельно проверяет фактический формат, pixels, нормализацию,
private storage и retention. В native renderer и PTC возвращаются только durable
attachment refs, без base64, local paths, hidden metadata или второго file cache.
Перед записью требуется `llm.resolveModelInfo` actual request provider/model с
явным image input. Missing API/header, text-only/unknown model, malformed batch,
отмена и смена route до/после await не дают image delivery. Ошибка отображения
сохраняет исходный успешный tool result с закрытой причиной и никогда не
повторяет browser/MCP operation. MCP error не начинает image storage. Реальный
qualification fixture проверяет registry → native store → reopen/read и поздние
route/cancellation fences; эти проверки не являются live чтением сайта.
Local continuation использует общий
receipt/scope/seed/Run validator и per-Agent WeakMap: до 16 записей, 2 MiB,
15 минут. Content generation mismatch после compaction закрывает recovery.
Credentials/key/grant не являются correlation state. Explicit полные args
сохраняют обычную completeness/schema validation; другой Agent не заимствует
сохранённый input. Публикация через MCP Apps недоступна. Обычные
proposal approval/ACL/CAS остаются отдельными человеческими решениями.

`diagnose_trelio_installation(clientKind=deepseek-harness)` не проверяет foreign
hooks; общий folder planner пишет AGENTS.md. Planner/file writer и local apply
dispatcher используют один exact client predicate из `trelio-folder-onboarding.mjs`
для setup и refresh. Returned `plan.apply.arguments` и `refresh.action.arguments`
исполняются unchanged через `continue_trelio_workspace_action`, с прежними
confirmation, scope/file CAS и read-back guards. Unknown client, alias, неверный
регистр или тип отклоняются до file writer; legacy omission clientKind при setup
сохраняется. Выбор instruction format не даёт OAuth/runtime-policy допуска.
Неизвестные компоненты остаются
not_checked. Actual native core fixture + shared proof/installer/OAuth tests
запускаются в full hosted gate на Linux/macOS/Windows. Живой OAuth/E2EE save
проверяется отдельно после signed artifact и backend rollout; offline gate не
является live readiness. Fixture зависимости не входят в runtime artifact.
Qualification fixture rc.3 содержит Zod 4.4.3 с [GHSA-mrhx-c7xc-m3w5](https://github.com/advisories/GHSA-mrhx-c7xc-m3w5); bundle не исправляет Harness.

## Kimi Work

`bridge kimi install` builds a fresh private import directory from signed code
and returns it as `bundleDirectory`. Plugin Builder may add presentation
metadata such as `interface.category` when registering it. Each invocation,
including concurrent installs, writes its own directory. Prior imports and
legacy digest bundles are preserved and never reused as install input.
The directory contains `kimi.plugin.json` and a bootstrap for the existing
official stable loader. Both stdio profiles
(`trelio`, `trelio-remote-skills`) verify the selected signed runtime before
import, using Node 22+ and a permanent plugin root. The bootstrap traverses the
SAME stable loader's MCP startup/update path with its original bounded foreground
budget, rather than merely reading a cached selection. Closed forwarded
`mcp --kimi-work remote|local` selectors are checked at both executable boundaries;
old/unknown runtime selectors refuse without starting ordinary local MCP.
Native registration and installation remain Work's ordinary user-facing flow.
The generated manifest uses the Fippo name in its setup prompt and the
canonical public Fippo icon via
`interface.iconUrl`. New installs receive it with the import. For an existing
install, register the new import under the same plugin ID and apply the update
in Work. The native manifest version is independent of the signed runtime version.
The installer only writes the new import directory and preserves other clients'
configuration and trust.
No stable plugin change, copied provider implementation or new package file is
required; the signed package retains its 100-file ceiling.
Kimi's manifest uses the executable basename on PATH, as required by its native
schema. Before runtime selection the bootstrap enforces Node 22+; GUI and terminal
may use different compatible installations. Ordinary Node updates need no
reinstall, binary copy or escape from plugin paths.

The remote stdio profile reuses the SAME native connection/session transport
and OAuth S256/state/loopback engine. Host-only fixed public client
`trelio_kimi_work_agent_workspaces_v1` has an exact IPv4 loopback template;
arbitrary skill declarations cannot select this profile. Separate native
Keychain/DPAPI/Secret Service storage precedes company selection without invented
company/skill IDs. Credentials never enter MCP, prompt, manifest, argv or env.
The bootstrap's closed `TRELIO_WORKSPACE_CLIENT_PROFILE=kimi-work` marker selects
only a local namespace, never admission. Bridge files, pairings, Run registry,
encrypted device state and Keychain account are isolated from common human
clients. Kimi never adopts a legacy/common bridge or OAuth credential. Exact
bridge children, isolated search and signed provider callbacks retain this
observed namespace; arbitrary inherited provider values cannot select it.
Valid grants are reused; revoked/insufficient grants require explicit
`trelio_connect(reauthorize=true)`. Only positive pre-dispatch session rejection
permits the existing one-handshake retry; ambiguous mutations never replay.

Company `kimiWorkAction` defaults to allow, including old policy revisions
without this field, while explicit deny is preserved. Server-owned OAuth
provenance, scopes/object ACL and live paired-data-plane policy remain the
authority. This profile makes no model/effort claim and creates no hook proof.
Kimi hooks cannot substitute for Codex/Claude updatedInput or native Harness
observation. Authored proof/reuse hints are removed, not trusted.

After connect the actual remote catalogue is read before
`notifications/tools/list_changed`. Work may reuse the initial tool list in
the same chat and in new chats after login. Either chat can run its request
with the current grant using the tools available from that first listing.
`trelio_find_tools` and `trelio_call_tool` are available from the first
listing, alongside `trelio_connect`. Direct and fallback invocations check
the live definition of the selected tool through
`tools/list` with `params._meta["trelio/toolNames"]`. Exact lookup requests
only that definition and the compact search tool. Ranked search verifies
the returned names against up to five live definitions to retain App visibility.
Older servers may return a complete list, which the client intersects locally.
MultiTool preserves the same authenticated gate for its local tool names.
Both invocation paths share native authorization, argument handling and
guarded decisions. A missing grant still requires browser OAuth.
Kimi's local catalogue publishes `diag`, `local`, `ws` and `prop` for the
existing diagnostic/setup, local dispatcher, Workspace bridge and local
proposal handlers. These names fit the Kimi limit after the plugin and
server prefixes. Canonical definitions remain available for cached legacy
catalogues. Select the advertised name with Kimi's `select_tools` when
the definition is deferred. Exact misrouted local names on the remote
catalogue return `TRELIO_KIMI_LOCAL_TOOL_REQUIRED` with the local server
and alias before any remote dispatch. The original arguments stay in
the chat. Restart the client if it is still using the pre-update local
catalogue.

Kimi and MultiTool share a response projection for typed local actions in
provider selections, Workspace replies, file delivery, import and skill
execution, local context continuations and setup. It maps only protocol
route fields at the client boundary. Action inputs, native selectors and
admission remain under the original handlers. Other clients keep their
existing route presentation.

Protected read and saving remain
`not_checked` until their independent evidence. Complete structuredContent and
native media remain native MCP values; hidden App grants are never flattened
into text. Desktop stdio hosts negotiate MCP Apps using the UI extension
from initialize. Only native UI calls carry App-only actions and private
metadata. Model-facing discovery and generic invocation cannot access either.
With form elicitation, forward a review on the same authenticated session.
Exact textual human decisions keep their normal
backend guards. Diagnosis/folder setup use `clientKind=kimi-work`, AGENTS.md and
the SAME planner/apply/CAS without foreign configuration migration.
The shared managed block reminds Kimi to use real MCP calls, its stable remote
discovery/invocation tools, and the exact returned local MCP action. Existing
blocks receive this guidance through the same diagnostics and CAS refresh.

Tests compose the actual OAuth callback/PKCE, native credential separation,
serial stdio, catalogue notification and structured authority. A stdio client
that keeps only the initial tool list can connect, find the exact schema and
read overdue tasks in the first and later chats without re-listing. Installer
regressions cover repeat and concurrent imports after manifest edits.
Backend acceptance composes exchanged OAuth, pairing, real HTTP draft/handoff/
candidate acceptance and exact Git file read-back. These synthetic fixtures are
not a live user login in Work. Native Work qualification and production save
require the signed runtime/backend rollout and independent app read-back.

<a id="skill-awareness"></a>
## Company skill awareness

Backend передаёт идентификаторы и помещающиеся в бюджет `routingSummary` вместе с effective
company/project rules. Это discovery; company configuration и локальная запись
не являются executable authority или подтверждением authentication. Current
member/assignment ACL и project-only ограничения сохраняются;
список не запрашивается перед каждой операцией. Direct exact reads/Run не требуют
дополнительного catalog search. Selected skill требует обычных полных instruction
и execution reads. Explicit user choice и published fallback/approval остаются.

Перед встроенным веб-поиском и другими внешними инструментами проверяй
навыки выбранной области по смыслу запроса, даже если сервис не назван.
Если поиск по теме дал только материалы, перед встроенным веб-поиском
повтори подбор навыка. В `search.intent` опиши нужный веб-поиск на языке
пользователя. Выбирай подходящий навык по задаче. Начало unified initialize
задаёт общее правило даже с прежним backend. Подробности для Codex
и других клиентов входят в `get_fippo_guide`.
До первого внешнего действия разрешай каждый явно названный сервис через
`search.skillQueries` или используй известный exact skill ID. В encrypted scope
локальный host проверяет `skillQueries` и возвращает `skills.named` из того же
ACL-filtered inventory, что и обычный поиск. Отдельный результат каждого имени
не зависит от `intent` и лимита общих рекомендаций. Используется общий matcher,
сгенерированный из backend source. Сами запросы остаются в локальном маршруте.

Company setup отмечается в backend Markdown. Native-selected `skillConnections`
в exact rules/layer/paged manifest или pinned Run содержит exact company/member
и `id/slug/connectionId` только для `local-accounts-v1`. После native read/local
hydration и успешного Run open host добавляет bounded отдельное наблюдение
существующего каталога: `account_saved`, `selection_required`, `account_required`
либо `not_checked` с причиной `catalogue_not_observed`, `scope_not_observed` или
`catalogue_read_failed`; неподдерживаемая проверка даёт `local_check_unavailable`.
Отсутствующий каталог не создаётся, legacy import и
provider не запускаются; ошибки ACL/I/O не означают logout. Общий account scope,
private reader и managed namespace совпадают с исполнением. Labels, comments,
account IDs, providerRef, storage paths и credentials не выдаются. Наблюдение
не меняет pinned Markdown/hashes/retention keys и не подтверждает authentication.
При неназванном сервисе сначала выбирается подходящий сохранённый вариант;
explicit choice/default/published routing и live login check остаются обязательны.
После изменения аккаунтов требуется новое наблюдение. Старые backend без
selectors сохраняют честное отсутствие локальной проверки, без guessed probes.

Private authoring create/release требуют `routingSummary` в JSON schema и common
input, проверяют portable policy до credential/network/encryption/plan и включают
значение в exact plan/hash/change preview. English capability sentence: 12–180
ASCII characters, обычно 6–12 слов. Нельзя синтезировать её из keywords или менять
`searchTerms`. В encrypted draft поле становится exact `routing_summary` marker
того же signed payload; backend повторяет field/ownership/CAS checks. Generated
policy принадлежит backend (`scripts/build-agent-skill-budget.mjs`). Старый host
без поля не может опубликовать новую версию. Backend и runtime обновляются
согласованно, с сохранением backend-first metadata capability gate выше;
stable plugin shell и общий minimum ради инструкции не меняются.
Create/release требуют согласованного rollout: новый host со старым strict
backend также откажет из-за неизвестного поля. Этот короткий upgrade gap
не считается отсутствием навыка и не разрешает другой transport/fallback.

`search(queries=[slug], intent=request)` сохраняет смысл original intent и
отдельно разрешает exact slug только среди ACL-filtered current enabled навыков
и published процедур. Native/local используют одну generated pure matching
policy. Unknown/hidden slug не даёт доступа и не создаёт результат; обычные
лексические material queries не становятся новыми aliases. Runtime принимает
локально гидратированные private hints через прежний encrypted flow и не создаёт
plaintext index/cache/outbox. Scope/compaction invalidate verified retention;
unknown clients получают full authority, без server «уже отправлено» cache.

<a id="codex-new-chat"></a>

## Запуск новых чатов Codex

`trelio-codex-conversation.mjs` регистрирует личный launch root через existing
PreToolUse implementation без изменения stable plugin hook definition.
Навигация и title maintenance используют один существующий Codex-модуль,
сохраняя signed package ceiling 100 файлов; folder parser загружается lazy.
Native `hookInput.cwd` задаёт выбранную клиентом папку; cwd MCP и модельный
`workingDirectory` не являются источниками. Общие `findTrelioWorkingFolderRoot`,
`readWorkingFolderInstructionFile` и `readManagedBinding` находят родительский
managed root, effective override и опубликованные legacy формы. Company/project
берутся из binding, никогда из задачи: запрос компании Б из папки А не создаёт
Б → А. Symlink/unknown/ambiguous/overshadowed binding не регистрируется.

После live runtime admission optional регистрация использует максимум две
секунды исходного hook budget. Существующий credential читается без pairing;
company routing выбирает сервер. GET личного `codex-folders` предшествует PUT
immutable target и повторяется для read-back после неизвестного результата.
Opaque UUID – HMAC выбранной папки/scope с device credential, без server plaintext
digest. Внутреннее E2EE шифрование использует существующий signed payload writer
с dedicated personal type `agent_codex.launch_folder` и `folderPath → folder_path`; `existingOnly` запрещает unlock/device registration.
Plaintext fallback, новый Run, model turn, folder edit и вывод путей в logs нет.
Ошибка optional регистрации сохраняет исходное допущенное действие.

Подтверждённый receipt кешируется только в owner-private session observation,
не служит ACL/cache authority. Bounded companion удаляется при SessionEnd/устаревании. Старые managed папки регистрируются при обычном
первом protected обращении после обновления. Без existing effective managed
binding hook молчит и останавливается до private observation, credentials и
network: выбранный Codex project и чтение задачи не являются запросом настройки.
Новый чат не повторяет вопрос о папке, не запускает Git-классификацию/onboarding
и не предлагает другую папку из-за Git-истории текущего проекта. Первоначальная
привязка выполняется только по явному setup-запросу через existing
folder_onboarding plan/apply с прежними consent/Git/CAS guards. Source
development/audit/diagnostics такой authority не создают. Backend с новым endpoint/content adapter
публикуется раньше dependent runtime; old backend refusal не запускает fallback.
Browser кнопка и выбор другого компьютера/папки принадлежат Trelio frontend,
не local runtime; новая ссылка не создаёт relation задачи с Codex thread.


<a id="claude-desktop-local-navigation"></a>

### Claude Desktop Code Local: native tab и папка

Прямой MCP и прежний hook распознают Claude Desktop по native host entrypoint,
версии и `local_<uuid>`; SSH, WSL и remote markers не подходят. Runtime сверяет
только exact owner-private запись в `claude-code-sessions` текущих account/org
с отдельным UUID сессии Claude Code текущего вызова. При отсутствии подтверждения admission не
меняется; transcript UUID, title, cwd и содержимое записи не передаются как
locator. Bridge передаёт только подтверждённый `claudeDesktopSessionId` в
runtime registration/refresh. Существующий engine UUID по-прежнему задаёт
lifecycle и ключ. Старый backend не обязан возвращать native locator:
без exact server acknowledgment runtime не регистрирует папку Claude.

На Windows регистрация и обновление заголовка ищут файл одной и той же
вкладки текущих аккаунта и организации. Каталоги проверяются по порядку.

1. `%APPDATA%\Claude\claude-code-sessions`
2. `%LOCALAPPDATA%\Packages\Claude_pzs8sxrjxfjjc\LocalCache\Roaming\Claude\claude-code-sessions`
3. `%LOCALAPPDATA%\Claude-Data\claude_pzs8sxrjxfjjc\claude-code-sessions`

В третьем варианте индекс лежит прямо в каталоге пакета. Нативный компонент
проверяет этот путь и прежний формат с родительским каталогом `Claude`.
Переход к следующему пути допустим только при отсутствии файла.
Перенаправление зависит от истории установки
([описание MSIX](https://learn.microsoft.com/en-us/windows/msix/msix-troubleshooting-guide),
[пример для Claude Desktop](https://github.com/anthropics/claude-code/issues/85209)).
Отказ в доступе, повреждённый JSON или несовпадение сессии прекращают поиск.

Операция `claude-record` подписанного Windows worker открывает файл только для
чтения. На одном дескрипторе она проверяет тип, владельца и права доступа,
затем читает до 1 МиБ. Допустимы унаследованные права пользователя, SYSTEM,
локальных администраторов и пакета Claude.

При совместной установке Codex и Claude Desktop файл может унаследовать
от каталога право `ReadAndExecute` локальной группы `CodexSandboxUsers`.
Только для чтения индекса Claude допускается такая унаследованная запись
в пределах `FILE_GENERIC_READ | FILE_GENERIC_EXECUTE`. Worker получает SID
[по имени группы с указанием компьютера](https://learn.microsoft.com/en-us/windows/win32/api/winbase/nf-winbase-lookupaccountnamew)
и сверяет тип, компьютер и SID. Одна допустимая запись не отменяет проверку
остальных. Явное разрешение для этой группы, [права за пределами чтения и выполнения](https://learn.microsoft.com/en-us/windows/win32/fileio/file-security-and-access-rights)
или разрешение для другой посторонней группы приводят к отказу.
Права на файл сохраняются. Для собственных файлов Fippo по-прежнему
требуется защищённый список доступа только для текущего пользователя.

Запись передаётся по локальному каналу только на время проверки. Ошибка
чтения не прерывает работу с основной сессией MCP.

При подтверждении тот же optional managed-root workflow использует
`claude-folders`, отдельный HMAC namespace и прежний E2EE personal path adapter.
Нет изменений plugin hook shell, native picker, запуска Run, автоматической
настройки или маршрута для CLI. Ссылки запуска и продолжения строит Trelio.
Сначала обновляется backend, затем активируется совместимый signed runtime.

В CLI настройка MCP завершается после привязки папки и защищённого чтения.
Для привязки браузера откройте эту папку в Claude Desktop → Code → Local и
выполните `get_agent_instructions`. Если Fippo не распознал Desktop, локальная
диагностика возвращает `CLAUDE_DESKTOP_SESSION_REQUIRED` с этапом
`create_challenge` и HTTP 403. Старый сервер сообщает эту причину точной
фразой о настройке рабочей папки без кода. Она учитывается только у Claude.
Клиент не передаёт произвольный текст отказа и не повторяет запрос автоматически.

<a id="codex-connection-wizard"></a>

После регистрации папки и read-back локальная настройка Codex открывает
подтверждение браузера. В мастере это App-only `confirm_browser`
в продолжение нажатия «Подключить». Автоматический вызов
возможен один раз для подтверждённого результата этого нажатия. Открытие и
перерисовка карточки его не запускают. Если привязка не завершилась, мастер
даёт повторить попытку. После подтверждения мастер показывает результат без
кнопки привязки. Другой браузер привязывается в разделе «Работа с агентом».
Исходный setup prompt остальных интерактивных клиентов открывает страницу после
проверки папки и защищённого чтения через
`diagnose_trelio_installation` с `intent=onboarding` и
`folderOnboarding={companySlug,confirmBrowser:true}`. Ручной сценарий Codex также
передаёт `folderPath`. Если локальной привязки ещё нет, runtime применяет
штатный план для точного корня, подтверждённого нативным проектом текущего чата.
При конфликте области или необходимости выбрать файл инструкций runtime
оставляет папку без изменений. Подтверждённый корень регистрируется с read-back
на том же paired bridge. Ручной путь и App используют общую
блокировку записи на устройство и компанию. Перед созданием browser challenge
и после него этот путь подтверждает ту же локальную привязку и живой доступ.
При отмене или истечении challenge `folderRegistered=true, connected=false`
выдаётся только после такой проверки. Повтор читает ту же регистрацию перед
любым PUT и запускает новый browser challenge. Native Harness перечитывает папку точной
сессии из каталога Desktop перед подтверждением, даже если фоновый кэш был
заполнен до привязки. Путь берётся из каталога Desktop. Runtime открывает Fippo в
системном браузере и ждёт одноразовый receipt на локальном `127.0.0.1`.
Короткоживущую ссылку можно перенести в нужный профиль того же устройства
до подтверждения. Verifier и bridge credential остаются в локальном процессе.
Запоминание браузерного профиля принадлежит backend и не зависит от времени
жизни мастера. Повторное подтверждение не регистрирует папку и не создаёт Run.
После регистрации открывается setup-страница с `reuseBrowser=1`. Fippo
проверяет текущий профиль браузера и привязку к тому же paired bridge.
Действующая привязка проходит одноразовый обмен без повторного согласия и
продления доступа. Другой профиль получает обычную форму. Отдельная команда
привязки браузера по-прежнему открывает форму.

Все desktop-клиенты открывают страницу подтверждения и возвращаются после
локального обмена сразу на `https://fippo.to`, в том числе при сохранённом
прежнем профиле. Создание и завершение запроса подтверждения используют
один и тот же подключённый bridge и его адрес сервиса. Отдельные
развёртывания используют собственную страницу.

В отдельной команде Codex без `folderPath` уже зарегистрированное устройство
сразу открывает страницу подтверждения. Если Fippo требует личный OAuth-профиль
Codex, штатный локальный MCP использует наблюдение текущего нативного хода,
как при подготовке мастера. Bridge передаёт серверу только идентификатор этой
runtime-сессии. Сервер сверяет клиента и то же подключённое устройство.
При отсутствии подтверждённого наблюдения остаётся исходный отказ.
Если Fippo отклоняет создание запроса
точным отказом о незавершённой регистрации Codex, runtime восстанавливает
регистрацию на том же paired bridge. Он использует корень нативного проекта
исходного чата или точный сохранённый локальный каталог постоянного чата без
проекта. Принимается только существующий managed binding точной компании.
Этот путь проверяет регистрацию чтением с сервера до новой попытки открыть
страницу и сохраняет явное подтверждение браузера. Любой другой HTTP-отказ,
сбой запуска браузера или сбой после получения подтверждения не вызывает
повторного запроса. Ответ Codex сохраняет конкретный этап, HTTP-статус или
допустимые технические признаки системного запуска. Текст неизвестного ответа,
URL подтверждения, verifier и receipt остаются в локальном процессе.

При ручной настройке `CODEX_CONNECTION_BINDING_UNCONFIRMED` относится к точной
локальной привязке папки. Проверьте тот же выбранный путь с `intent=diagnostics`.
Если диагностика возвращает `TRELIO_FOLDER_ONBOARDING_BINDING_REQUIRED`, завершите
обычную настройку папки по плану `intent=folder_onboarding` и повторите исходный
вызов. Не перепривязывайте папку с другой действующей областью автоматически.
После завершения или ошибки браузерного обмена мастер повторно читает доступ
того же аккаунта и устройства и проверяет именно зарегистрированную папку под
исходным deadline. Истёкшая ссылка сохраняет готовность папки только при успешных
серверной и локальной проверках. Отказ, смена аккаунта или неподтверждённое
состояние папки убирают прежний успех. Receipt предыдущей привязки не выдаётся
за подтверждение нового браузера.

При чтении `get_agent_instructions` через локальный компонент или при
интерактивной настройке HTTP 401 с кодом `BRIDGE_SESSION_INVALID` или
`BRIDGE_SESSION_REQUIRED` возвращает `nextCall` для `login` в профиле клиента.
Так восстанавливается в том числе привязка с неактивным исходным OAuth
разрешением. Login заново проверяет состояние устройства. При подтверждённом
отказе используется обычная заявка `approve_agent_workspace_bridge_pairing`
в том же MCP. После одобрения повторите login один раз. Действия с папкой
и подтверждение браузера автоматически не повторяются. Для новой привязки
снова получите аргументы через `prepare_codex_connection` в Codex.
Если срок истёк при открытой карточке, маршрут восстановления виден
в квитанции того же чата. Успешная проверка убирает прежний отказ.

## Мастер подключения Codex

Владелец алгоритма – generic runtime в `trelio-codex-conversation.mjs`.
Backend `prepare_codex_connection({companySlug})` проверяет read/workspaces:read
и доступ к точной компании и возвращает только открытые метаданные
и действие `open_codex_connection_wizard`. Нативный MCP Codex сохраняет
действие и его аргументы с `memberId` или `runtimeSessionId`. В профиле
Fippo сервер называется `fippo-remote-skills`, включая `presentationCheck`.
Агент открывает мастер и сразу выполняет проверку показа. При `presented`
выбор папки и согласие на Chrome остаются в карточке.

При недоступном мастере или `unconfirmed` агент продолжает в том же чате
через `setup_codex_project` с исходными аргументами компании. Повторно
открывать мастер для этого шага не нужно. Агент поясняет создание проекта,
управляемых инструкций и личной регистрации, добавляет выбор `folder` и
при согласии пользователя `chrome=true`. В ручном сценарии агент передаёт
путь уже привязанной папки. Этот инструмент доступен только нативному
клиенту Codex. Оба сценария используют общую проверку доступа и план
изменения папки. Для подключения не требуется business Run.
Существующие hooks, настройки Codex и доверие сохраняются. Чужой grant
не переносится. При несовместимой версии используйте доступный сценарий
подключения. Копировать код локального компонента в плагин нельзя.

- `default` создаёт папку `~/Fippo/<companySlug>` на Mac или
  `~/Documents/Fippo/<companySlug>` на Windows по выбору пользователя.
- `pick` открывает системное окно. Отмена завершает вызов без открытия
  проекта, сохранения нового выбора, установки расширения или регистрации.
- `current` требует подтверждённый корень проекта нативного чата. При отсутствии
  связи предложите `pick` или `default`. Они работают и без ID чата. Процесс
  MCP не выбирает папку по своему cwd.
- `saved` возобновляет последний локальный выбор того же устройства,
  участника и компании после проверки. Согласие на Chrome не хранится в нём.
- Абсолютный путь из ручной настройки принимается для точного корня с уже
  проверенной привязкой только к этой компании. Новой папки по нему не создаём.

При вызове локального мастера только с корректным `companySlug` ошибка
`CODEX_CONNECTION_INVALID_INPUT` возвращает `details.nextCall` для
`prepare_codex_connection`. Дальнейший шаг определяет возвращённый
`bridge.action`. Неполная попытка не запускает привязку и не показывает карточку.

Кнопка подключает MCP и OAuth до выбора папки. Ссылка открывает локальный
чат с черновиком запроса. При ручной настройке пользователь сначала выбирает
рабочую папку. В карточке сохранённый черновик или предложенный путь требует
подтверждения. Название подключения остаётся локальным и не меняет проект.

В чате с локальным проектом мастер заранее подставляет его корень. Локальный
MCP берёт ID этого чата из native `tools/call.params._meta.threadId`.
Ограниченный App Server read вызывает `thread/read` с `includeTurns=false`,
затем `project/read` только для возвращённого native `projectId`. Текущий cwd
должен однозначно совпадать с корнем или находиться внутри одного из корней
этого проекта. Чат без подтверждённого корня показывает экран выбора. Native
project IDs остаются в памяти мастера и в приватных данных App.
При нажатии «Подключить» мастер повторно подтверждает ту же связь чат → проект
→ корень до создания файлов. Смена или потеря подтверждения останавливает
настройку.

По кнопке «Выбрать проект» мастер читает `project/list` в локальном Codex App
Server. Каталог ограничен тремя страницами по 100 результатов с общим лимитом
вывода и времени. В меню входят проекты с одним локальным корнем. Для
нескольких корней пользователь может выбрать нужную папку или открыть чат
в её проекте. Выбор из каталога сверяется через `project/read` при выборе
и перед записью, включая точный неизменный корень. Уже существующий проект
подключается без нативного диалога доверия.

На macOS мастер сначала проверяет безопасность и применимость плана для явно
выбранной папки. Если её ещё нет в каталоге проектов, он передаёт путь в штатное
приложение Codex через macOS LaunchServices. Путь передаётся локальному
вспомогательному процессу через stdin. Доверие подтверждает пользователь в
нативном диалоге. Мастер ждёт до 30 секунд и подтверждает появление точного
корня через новый `project/list`. Отмена или отсутствие подтверждения сохраняют
выбор и оставляют действие повтора. До подтверждения возможны создание папки
по явному выбору и запись локального черновика. Запись AGENTS/CLAUDE и
регистрация в Fippo после подтверждения используют свежие ACL, диагностику
пути и CAS-план. Смена привязки на другую компанию или проект во время диалога
прерывает повторное планирование.

На Windows после чтения каталога отсутствующий проект добавляется через
экспериментальный `project/create` App Server. Единственный корень передаётся
через stdio с постоянным ключом повторного вызова для этого пути. Доверие
и настройки Codex остаются у пользователя. После попытки, включая потерю
ответа, выполняется отдельный `project/list`. При отсутствии точного пути
пользователь открывает папку в Codex и повторяет с `saved`. При недоступном
каталоге создание вслепую запрещено.

Чат различает `folderRegistered` по GET, `projectVerified` по каталогу
после подтверждения браузера, `browserConfirmed` по квитанции и
`chromeStatus` по локальному результату. Каталог подтверждает наличие
проекта. Фактическая отрисовка боковой панели остаётся за Desktop.
Отдельный повтор привязки браузера идёт через диагностику без `folderPath`.
В ответе нет списка проектов, пути из окна или управляющей capability.

Локальный UI `ui://trelio/codex-connection-v1.html` offline, без network/assets.
Host передаёт пути, название и random capability только через App-only `_meta`.
`codex_connection_app_action` скрыт от модели, capability живёт 30 минут,
привязана к exact origin/company/member/bridge credential. Новый action
из Codex может пройти обычное pairing при первом открытии, после чего bridge
проверяет участника из плана. Каждый App action повторяет bridge-only
`GET codex-connection` и проверку участника. Legacy action с
`runtimeSessionId` дополнительно сверяет observed session.
Проверки модели и effort выполняются при работе с Run.
Повторный OAuth под другим аккаунтом/device не переносит старую карточку.
Один company/device writer исключает двойное нажатие и параллельные карточки.

Fixed native picker использует macOS choose-folder, Windows FolderBrowserDialog,
Linux zenity/kdialog. Данные пользователя не интерполируются в код/argv; shell=false,
bounded captured output/deadline; cancel сохраняет выбор. Без GUI остаётся ручной
absolute path. Создание разрешено только по явному выбору, symlink ancestors/root
отказываются. Actual folder classification и AGENTS/CLAUDE/Git isolation используют
существующий planner/apply/CAS/read-back; другая company/project binding, чужие
файлы, Git history и неизвестный override не перепривязываются автоматически.

Явная регистрация делит immutable HMAC ID/GET-before-PUT/E2EE writer с optional
hook sync. В отличие от hook, wizard требует повторный GET и exact locally
hydrated path/platform/scope match; неизвестный PUT проверяется чтением, без replay.
Encrypted setup может открыть штатный local unlock, hook по-прежнему existingOnly.
Поле `folder_path` использует прежнюю signed personal-content matrix; новых DB
content fields, plaintext caches или path hash на сервере нет. Переход encryption
и незавершённая регистрация не дают «Готово». Смена локального binding во время
HTTP также блокирует успех. Retry повторно читает состояние и сохраняет тот же ID.

Перед показом готовности после регистрации и после браузерного обмена мастер
повторяет локальную проверку точного пути, области и изоляции Git. Если Codex
создал служебный Git во время одного из этих шагов и проверка вернула
`TRELIO_FOLDER_ONBOARDING_IGNORE_FAILED`, мастер один раз проверяет штатный
план для этого же корня. При допустимом служебном Git и неизменной привязке
план может изменить только корневой `.gitignore`, после чего мастер снова
проверяет готовность. Смена scope, иной Git blocker или неподтверждённый
read-back блокируют успех. Восстановление не повторяет регистрацию или
браузерное подтверждение.

Draft path/name/create choice живут в bounded owner-private local file по HMAC
company/member/device key. При повторном открытии они восстанавливаются, но старый
успех не восстанавливается без проверки. Явный Save настроек имеет local dirty
flag/beforeunload; busy отключает native controls. App actions не создают новые App
карточки. Ответ opener подтверждает только подготовку App. Для native-чата
он отдаёт отдельный неприватный `presentationCheck`. Получив исходный результат
и заполнив элементы, App ждёт их пересечения с viewport хоста и отправляет
`presented` с приватной capability через App-only action.
`check_codex_connection_presentation` ждёт до 30 секунд
в том же локальном MCP и сверяет native ID чата, origin и время жизни мастера.
После ответа пользователя агент вызывает тот же инструмент с `{}`: один живой
мастер в этом чате определяется по native ID. Если живых мастеров несколько,
нужен точный `checkId` из `presentationCheck` выбранной карточки. Для
`presented` результат отдельно показывает `folderSelected`,
`folderRegistered` после read-back и `browserConfirmed` после обмена.
Путь и управляющая capability остаются в App. Если проверка квитанции
недоступна после показа карточки, пользователь сверяет её результат или
продолжает в мастере с сохранённым выбором.
Сетевой результат tools/call и чтение ресурса сами по себе не являются
подтверждением. Отмена проверки сохраняет pending. При `unconfirmed` этот
экземпляр App больше не может менять папку или регистрацию. Запоздавшая
карточка показывает продолжение в чате. Без native ID opener не выдаёт
управляющую capability. Старая версия без инструмента проверки начинает
настройку в чате по запросу из браузера.

В запасном сценарии используется явно выбранная папка и действующее
подключение. Незавершённая регистрация не даёт «Готово».
Backend/source интеграция не означает публикацию runtime;
активация подписанной версии и backend deploy идут отдельным release flow.

Проверки находятся в существующем `trelio-codex-launch.test.mjs`, который входит
в Linux/macOS и Windows full lanes: actual planner/apply, lost PUT, encrypted
read-back, scope/conflict/revocation, поздний Git в обеих фазах мастера, native
picker vectors и App RPC lifecycle.


Схема `setup_codex_project` ограничена 576 байтами и 132 токенами o200k.
Для открытия карточки сохранены пределы 672 байта и 160 токенов, проверки
показа — 400 и 92, действия внутри карточки — 592 и 136.
Общий лимит схем сохранён. В метрике клиента учитывается ещё один повтор
инструкций initialize. Лимиты обычного task Run прежние. Полный HTML,
приватная capability и черновик в контекст модели не входят.

### Восстановление @Chrome

После явного согласия в чате или карточке на Mac и Windows локальный
компонент предлагает Chrome установить официальное расширение ChatGPT.
Если `@Chrome` уже работает, этот шаг пропускается. Операция выполняется
после проверенной регистрации и до подтверждения браузера. В карточке
повтор доступен по кнопке «Подключить @Chrome». При успешном обмене браузера
и запрошенной установке чат возвращает `chrome_pending` до отдельной проверки
живого `@Chrome` в нужном профиле. Агент предлагает включить расширение
или открыть его страницу в Chrome Web Store. Готовность папки и привязка
браузера Fippo не зависят от наличия расширения.

Рантайм ищет в стандартных профилях только наличие каталога фиксированного
расширения `hehggadaopoacecdllhhajmbjkdcmajg`. При его отсутствии macOS
атомарно добавляет JSON в пользовательский `External Extensions`, Windows
регистрирует `update_url` в HKCU через системный `reg.exe` без флага
перезаписи и учитывает приоритет HKLM. Совпадающую настройку используют
повторно. Конфликты, недоступные и перенаправленные каталоги сохраняются.
Единственный источник – сервер обновлений Chrome Web Store. Операция не
импортирует архив, не меняет политики Chrome, не запускает и не закрывает
браузер. Переустановка профиля, включая ранее удалённое пользователем
расширение, принадлежит Chrome.

Сохранение настройки подтверждается чтением. Ни эта квитанция, ни найденные
файлы не подтверждают активацию расширения или связь с Codex. Chrome скачивает
расширение при обнаружении настройки и сам запрашивает согласие. App предлагает
открыть или перезапустить Chrome при необходимости, включить расширение и
проверить `@Chrome`. Ошибка локальной настройки отображается независимо от
готовности Fippo. В модель и журнал не попадают пути и вывод системных команд.

## Xiaomi MiMo Desktop

`bridge mimo install` возвращает две готовые записи stdio для верхнеуровневого
`mcp` в конфигурации MiMo Desktop на Windows и macOS. Путь из настроек
приложения имеет приоритет над предлагаемым `configurationPath`. Установщик
учитывает `MIMOCODE_HOME`, `XDG_CONFIG_HOME` и существующий JSON/JSONC файл.
Он только подготавливает команды. Оба сервера запускаются через immutable bootstrap
и тот же подписанный loader. Entrypoint и stdio проверяют точную пару
`--mimo-desktop remote|local` и отдельную локальную namespace.

Удалённый сервер переиспользует Kimi Work exact discovery/call и S256 со
своим `trelio_mimo_desktop_agent_workspaces_v1`. Используется отдельная
OAuth vault ячейка. Paired bridge, Run registry и E2EE device state используют
`mimo-desktop` и не переиспользуют данные другого приложения. Оба процесса
сохраняют полное task authority и ссылки на локальные продолжения в
TextContent через общий single-copy projector. Локальный каталог MiMo использует
полные имена инструментов из native маршрута. Поиск или вызов точного
локального имени на удалённом сервере возвращает
`TRELIO_MIMO_LOCAL_TOOL_REQUIRED` и канонический инструмент
`trelio-remote-skills` до удалённого вызова. Карточки зависят от поддержки MCP Apps клиентом. Диагностика и планы
привязки папки проверяют `clientKind=mimo-desktop` и существующий `AGENTS.md`.
Изоляция процессов и защищённый доступ проверяются раздельно.

## MiniMax Code

`bridge minimax install` stages an immutable bootstrap for macOS and Windows.
Its `mcpServers` contains two `stdio` entries with an exact Node executable,
bootstrap path and lane. Add them through MiniMax Code's native `Add server →
JSON` editor. The installer writes its own private bootstrap directory. MiniMax
Code owns the active MCP settings file.

The bootstrap selects the signed loader with `mcp --minimax-code remote|local`.
Both startup boundaries require the matching client namespace. The remote lane
uses `trelio_minimax_code_agent_workspaces_v1` with the shared S256 browser
consent and a separate OAuth vault entry. Paired bridge, Run registry and
E2EE device state share that namespace across the two lanes. The host does not
attest model or reasoning effort. Strict company policy grants this channel
separately from MiMo and the other clients.

The two lanes keep canonical tool names, native scope/ACL and complete authority
and continuation payloads in the shared TextContent projection. The local lane
negotiates MCP Apps through the same UI extension. Use `clientKind=minimax-code`
for the native folder planner, protected-read diagnostics and browser binding.
The folder plan updates the managed `AGENTS.md` range. MiniMax Code reads task
and folder materials through the existing bridge.

## OpenCode Desktop

На Windows и macOS команда `node fippo.mjs bridge opencode install` готовит
приватный bootstrap. Повтор с тем же загрузчиком возвращает те же команды.
В [конфигурацию проекта OpenCode 2](https://opencode.ai/docs/mcp-servers/#local)
переносят только две записи из `mcp.servers`. У каждой записи `type: "local"`
и массив `command` с полными путями к Node.js, bootstrap и именем канала.
`protocol: "legacy"` сразу начинает согласование MCP через `initialize`.
Установщик не меняет настройки приложения.

Загрузчик проверяет подпись рантайма и вызывает `mcp --opencode-desktop remote`
для `fippo` или `mcp --opencode-desktop local` для `fippo-remote-skills`.
Оба процесса используют профиль `opencode-desktop`. Первый получает разрешение
`fippo_opencode_desktop_agent_workspaces_v1` для `https://fippo.to/mcp` через
браузер с PKCE S256. У профиля нет старой регистрации на trelio.ru.
Второй выполняет локальные действия, диагностику и привязку папки с тем же
`clientKind`. Используется общий механизм подготовки `AGENTS.md`.
Текстовые ответы содержат полные правила и аргументы локального действия.
Модель и уровень рассуждений не подтверждаются. MCP Apps зависят от возможностей клиента.

При подтверждении браузера с `folderPath` хост регистрирует выбранную папку
компании и сверяет её с сервером. Для уже привязанных компьютеров папка
добавляется и при открытии Run из неё. Применяется обычное шифрование пути.
OpenCode передаёт `params._meta["ai.opencode/sessionID"]` с вызовом MCP.
После успешного `open` хост сверяет каталог с локальной привязкой компании
и отправляет серверу ID беседы вместе с ID папки и действующей арендой Run.
Аргументы модели не задают беседу. При отсутствии метаданных или ошибке
навигации работа с папкой продолжается. Дополнительный плагин не требуется.

## Мультитул

`bridge multitool install` готовит неизменяемый bootstrap для локального MCP
в «Мультитуле» на Windows и macOS. Команда возвращает путь к конфигурации
и одну запись `mcp.trelio`. Предложенный путь учитывает `XDG_CONFIG_HOME` и
штатную отметку переноса конфигурации в `%LOCALAPPDATA%` на Windows.
Действующий файл выбирается по настройкам клиента. Bootstrap каждый раз
запускает штатный signed loader с закрытым селектором `mcp --multitool`.
Оба runtime entry проверяют профиль до запуска чужого хоста.

Канал использует собственный public OAuth client
`fippo_multitool_agent_workspaces_v1` и общий с Kimi Work native OAuth S256.
Список фиксированных client ID общий для адаптера и проверки OAuth.
Сохранённое разрешение `trelio_multitool_agent_workspaces_v1` работает
на исходном ресурсе до [нового согласия на Fippo](#codex-stdio-oauth).
Запрос OAuth использует полный каталог разрешений Fippo. Старый ключ ячейки
сохраняется. Расширение прав требует нового согласия пользователя.
Keychain, pairing, реестр Run и encrypted device имеют собственную namespace.
В строгом режиме действует общее разрешение по умолчанию. Хост объединяет
удалённый и локальный каталоги с проверкой прав участника. Для зашифрованных
карточек используются отдельные локальные URI и имена действий.
При открытии Run расширение берёт название из SDK той же корневой сессии
в одноразовую приватную квитанцию. Только после привязки на том же устройстве
bridge сверяет идентификатор беседы и сохраняет название с проверкой версии
через GET/PUT runs/:runId/client-conversation. В зашифрованной компании на
сервер уходит только ссылка на защищённое поле. Ошибка не блокирует открытие.

Claude Desktop использует этот же маршрут. Подтверждённый hook сохраняет
в приватной записи до истечения сессии только идентификаторы для поиска
точной вкладки. После сверки провайдера и вкладки с сервером bridge читает
название из записи приложения, повторно сверяя CLI-сессию и локальный
режим. В индексе нет названия или переписки.

Явный план привязки выбранной папки MultiTool включает
`.gigatool/plugins/trelio.js` в тот же CAS/apply. Пишется только маленький
загрузчик, после сохранения binding в `AGENTS.md`. Существующий точный
загрузчик переиспользуется, неизвестный файл и ссылки не заменяются.
Диагностический refresh ограничен существующим блоком инструкций.

При загрузке расширения exact Node запускает тот же стабильный signed loader
с командой `bridge multitool extension --folder <folder>`. Выбирается
проверенный package, bridge читает из `AGENTS.md` точную область и выдаёт только
свой packaged модуль и структурные slugs. Мультитул применяет текущий код при
следующей загрузке расширения после подписанного обновления; перезапись
файла в папке и повторная авторизация не требуются. При первой установке нужен
перезапуск клиента. В первом пользовательском ходе верхнеуровневого чата
после загрузки расширения оно фиксирует точную область для
`multitool_scope_authority`. Подагенты пропускают начальное чтение. Внутри
вызова фасад выполняет обычный `get_agent_instructions` и, если сервер
выбрал локальный маршрут, его точное encrypted продолжение с прежними
проверками доступа. Редактирование и обычные чтения правил сохраняют свои
инструменты и формат.

Мультитул обрезает длинный `TextContent` результатов. Стартовый вызов
передаёт в `TextContent` компактную квитанцию и состояние Неразобранных,
а в `structuredContent` полные правила и личный профиль точной области.
Расширение получает их через `tool.execute.after` до обрезки и держит в
памяти этого чата. При следующем обращении к модели системный хук вставляет
оба полных текста. Остальные инструменты доступны после этой вставки,
включая вызовы, которые были запланированы одновременно со стартовым.
После compaction следующий проход загружает правила заново. В Run действуют
закреплённые правила и профиль. Порядок вызовов и наличие текста в системном
промпте проверяются отдельно от успешного ответа MCP.

При вызове навыка расширение привязывает точную команду к нативному ID
чата MultiTool. MCP однократно забирает короткоживущую локальную квитанцию
и передаёт браузерному рантайму только производный идентификатор. Текст
запроса, ID чата и квитанция не уходят в Trelio или браузер навыка. Два
чата используют разные вкладки и временные профили одного сохранённого
аккаунта. На Windows квитанции наследуют DACL владельца от каталога,
подготовленного подписанным загрузчиком. При потреблении bridge снова
проверяет закрытый каталог и файл квитанции. Если расширение не загрузилось,
браузерное действие просит открыть чат в привязанной папке и перезапустить MultiTool. Остальные навыки
и чтение списка аккаунтов сохраняют прежний маршрут.

Локальные маршруты, доступные в этом клиенте, указывают на его единственный
MCP `trelio`. Та же проекция применяется к выдаче оригиналов и
зашифрованным локальным продолжениям, включая возвращённые локальным
обработчиком follow-up действия. Адаптер передаёт подготовленные open/inspect
как отдельные инструменты с точными UUID, чтобы cwd чата не попадал в аргументы. Действие с дополнительными
аргументами для восстановления сохраняет исходный typed envelope. Адаптер
передаёт общий MCP-ответ `open` и `inspect` с `authorityReadPlan`. Если уже
установлено расширение и оно передало подтверждённое наблюдение чата, адаптер
может добавить привязку навигации отдельным действием.

Для возврата в чат с сайта signed extension получает ID верхнеуровневой
сессии и папку проекта через SDK Мультитула перед точным Run open.
Приватная одноразовая квитанция привязана к полному вводу этого вызова.
После успешного open runtime регистрирует наблюдаемую папку через общий
защищённый каталог launch folders и связывает её UUID и native session ID
с Run под его действующим lease. Ни координаты навигации, ни lease не
добавляются в результат MCP. Недоступность этой функции не прерывает работу
с уже открытым Run. Навигация не даёт runtime admission и не запускает OAuth.

До первого Run локальный метод `diagnose_trelio_installation` с
`clientKind=multitool`, `intent=onboarding` и
`folderOnboarding={companySlug,folderPath,confirmBrowser:true}`
проверяет точную managed папку с загрузчиком и привязкой к компании.
Он использует обычный device pairing и подтверждает регистрацию папки через read-back до открытия
страницы привязки браузера. При отмене или истечении подтверждения
`folderRegistered=true` сохраняет результат первого шага.
