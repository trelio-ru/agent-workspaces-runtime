# Визуальный браузер Trelio

API v1 принадлежит общему рантайму. Он управляет Chromium, связывает
профиль и сессию, применяет ограничения доступа, хранит диагностику и
исполняет общие операции. Подписанный навык определяет команды провайдера,
параметры, разрешённые origins и маршруты, селекторы, критерии успеха и
запасной переход. Исходный код и stable release проверяются отдельно.

<a id="guest-browser-profile"></a>

<a id="standalone-browser"></a>

## Инструмент use_trelio_browser

Локальный MCP-каталог публикует `use_trelio_browser` для обычных чатов Codex
и клиентов с локальным stdio-соединением, включая Claude Code. Инструмент
запускает тот же Chromium напрямую. Для вызова достаточно `operation` и
аргументов действия. Он подходит для любых порученных пользователем сценариев
браузера, в том числе на сайтах с установленным навыком. Установка навыка,
выбор компании, задача, Workspace и Run для вызова не нужны.

Инструкция локального MCP направляет агента в `use_trelio_browser`, если для
ответа нужна конкретная публичная страница, а веб-поиск вернул только сниппеты
или не смог прочитать страницу. Агент открывает тот же URL и сохраняет
маршрутизацию применимого специализированного навыка и правила доступа.

Общие инструкции локального и desktop MCP задают до пяти отправок ответа
после одобрения CAPTCHA в любом навыке и в обычном браузере. Агент считает
отправки в рамках той же одобренной проверки, остаётся в исходной вкладке и
перечитывает её после чекбокса и каждой отправки. Если текст не передаёт задание
или точные области для клика, агент использует свежий снимок. Следующая попытка
требует явного отказа и свежего задания в рамках той же проверки. При неизвестном
исходе агент перечитывает вкладку без повторной отправки. После пятого отказа он
передаёт ту же вкладку пользователю. Успех подтверждает ожидаемый результат
исходной операции.

`navigate` принимает `args.url` и запускает Chromium в headless после выбора
профиля. Во время запуска `wait` проверяет исходный переход. `screenshot` выдаёт PNG
и `frameId` для `click`, `scroll`, `type-text` и `key`. `read-text` выдаёт
отрисованный текст, видимые элементы управления и такой же `frameId`. Для поиска
и постраничного чтения используй `query`, `offset`, `controlQuery` и `controlOffset`.
Просроченный или уже расходованный кадр отклоняется тем же движком.
`follow-link` открывает адрес видимой ссылки, включая ссылки на другой сайт.
Для нативного списка `<select>` `read-text` показывает `options` рядом с
координатами элемента. Список содержит подписи, индексы и признаки выбранных
и отключённых пунктов. Значения `value` остаются внутри браузера.
Вызови `select-option` с `frameId`, `x`, `y`, `optionIndex` и `optionLabel` из
этого чтения. Браузер выбирает пункт по подписи и индексу в текущем списке,
вызывает `input` и `change` при изменении и возвращает свежий `read-text`.
Кнопка «Сохранить» остаётся отдельным действием сайта. Такой выбор работает
в фоновом Chromium, где системное всплывающее меню отсутствует на скриншоте.

Нативный тест проходит через MCP, локальный воркер и Chromium. Он проверяет
наблюдаемый эффект каждой команды из текущего каталога. Отдельная матрица
передаёт каждой команде некорректные данные и проверяет отказ до обращения к
браузеру. Добавление новой команды требует сценария в обеих матрицах.
При обновлении живой браузер старой версии сохраняет свой
режим. Если он вернёт `observation_mode_mismatch`, сначала установи исход
предыдущих действий, затем закрой собственный браузер и открой его заново.

<a id="standalone-argument-recovery"></a>

### Исправление аргументов команды

При `reason=invalid_input` прочитай `instruction` в том же ответе MCP.
В ней указаны обязательные и необязательные поля для выбранной операции,
их формат и источник данных. Передавай поля команды внутри `args`.
Сохраняй выбранный `profileId` на верхнем уровне. Для `list-profiles` и
`create-profile` опускай его. Для команд без параметров опусти `args`
или передай пустой объект.

Если ошибка возникла до обращения к браузеру, подсказка прямо сообщает
об этом. Исправь пропуски и убери лишние поля. Например, для `select-option`
возьми `frameId` из свежего ответа `read-text`, координаты `x` и `y` из
найденного списка, а `optionIndex` и `optionLabel` из полей `index` и
`label` одного доступного пункта в `options`. Фильтр `controlQuery`
относится к чтению. После выбора проверь `selected`.

Chromium тоже может отклонить команду, например при неподдерживаемой клавише
или изменении списка. Кадр уже мог быть использован. Сверь состояние страницы
и исход предыдущего действия, получи свежий кадр. Не повторяй запись
с неизвестным исходом.

Таблица `standaloneCommands` в `trelio-visual-result.mjs` задаёт операции
для `tools/list`, допустимые поля и подсказки. Проверки значений и привязки
к окну остаются в диспетчере и браузере. Подсказка называет только известные
публичные поля. Значения аргументов, произвольные имена полей и внутренние
параметры подписанных навыков в неё не попадают. Проверяй каждый отказ
через `tools/call`, включая исправленный вызов на тестовой форме.

### Восстановление сеанса

При любом сбое `use_trelio_browser` агент использует доступное разрешённое
восстановление и продолжает независимые шаги. Недоступный результат остаётся
непроверенным. Перед повтором действия с последствиями прочитай результат
прежней попытки. После закрытия, потери процесса или истечения срока сессии
открой нужный адрес в прежнем профиле и проверь, вернулся ли прерванный шаг.
Если сайт открыл стартовую страницу, дойди до прерванного шага в рамках уже
данного поручения. Если продолжить не удалось, укажи наблюдаемое препятствие
на конкретном шаге. Переход к ручному окну применяется по запросу пользователя.
Неподдерживаемый диалог сайта возвращается как отказ действия.
При видимом поле пароля или одноразового кода обычный браузер возвращает
частичный текст вместо PNG в том же вызове. Рантайм сохраняет вкладку и
проверяет, что наблюдение относится к исходному документу. Агент проверяет
результат на открытой странице через `read-text`. Отказ ввода
`credential_form_visible` оставляет документ доступным для чтения. Если
следующий шаг требует входа, агент использует уже разрешённый способ входа.

<a id="secret-target"></a>
**Защищённая подстановка в браузере Fippo**

В режимах `normal` и `protected` клиент с локальным браузером может использовать
Agent Secret при разрешённом входе. Проверь пустую форму и запомни кнопку.
Вызови `secret-target` с прежним `profileId`, передай в `args` полученные
`sessionId`, `frameId` и ожидаемый HTTPS origin без пути в `url`. Проверка
действует для текущего наблюдения до 60 секунд. В полном URL могут быть
приватные параметры, поэтому worker возвращает его SHA-256.

Передай `fippoTarget` без изменений вместе с `fields` в одном шаге
`prepare_agent_secret_browser_fill`. Для `protected_password_ready` используй
готовые `passwordFields`. Выполни выданное действие bridge в исходном подключении.
При заполнении без отправки нажми проверенную кнопку с исходным `frameId`.
Проверь результат входа. Если ответ о вводе потерян, не повторяй ввод.

Владелец определяется хостом по потоку Codex или локальному подключению.
В Harness у каждой сессии свой идентификатор. Именованный профиль не даёт
доступа к чужому окну. При смене документа или владельца подстановка
останавливается до выдачи значения. Ручное окно остаётся под контролем человека.

Для видимого элемента скачивания `download-attachment` принимает свежий
`frameId` и координаты `x`, `y`. Используется штатный ограниченный поток
[входящих вложений](#входящие-вложения). Успех возвращает квитанцию локального
файла с форматом, размером, SHA-256 и сроком хранения. Явное вложение можно
сохранить и при незнакомом формате. Его байты остаются неизменными и хранятся
как `application/octet-stream`. HTML-просмотр возвращает наблюдение страницы.
Для видимого аудиоплеера используй `download-audio` с теми же аргументами.
Обе команды сохраняют оригинал в приватный каталог браузера.

Чтобы прикрепить локальные файлы, вызови `upload-files` со свежим `frameId`,
координатами `x`, `y` видимого элемента выбора файлов и массивом `files`
с абсолютными путями. Это работает в фоновом Chromium и с именованным
профилем. Поддерживается [выбор файлов](#исходящие-файлы) в основном фрейме и
во вложенной форме того же сайта. После выбора проверь список вложений или
результат на странице.

Если найден вход, обычная фоновая навигация ещё не передала окно человеку.
Когда ручной вход разрешён, агент вызывает `setup` с известным адресом входа
и тем же выбранным профилем. При `preparing` проверяет `wait` в этом профиле
до того, как попросить человека ввести данные. Если согласие ещё нужно, агент
предлагает открыть окно. `show-login` повторно выводит существующее окно входа.
Если ручное окно не открыто, `show-login` возвращает `manual_window_not_open`.
Пока пользователь управляет окном, скриншоты и ввод агента закрыты.
После входа пользователь закрывает окно или сообщает, что закончил, и агент
вызывает `ready`. Следующая навигация без окна использует сохранённый профиль.
Сохранение профиля подтверждает сохранение браузерного состояния. Успешный
вход проверяется повторным открытием рабочего интерфейса.

Профиль чата привязан к native `threadId` каждого вызова Codex или к ID
соединения, созданному хостом для другого stdio-клиента. Повторное подключение
к тому же чату Codex сохраняет профиль. Новое stdio-соединение получает новый
профиль. Действуют таймеры простоя и абсолютного срока сессии.

### Выбор режима браузера

Для нового именованного профиля агент выбирает `args.mode` в `create-profile`.
Без именованного профиля он выбирает режим при запуске через `navigate` или
`setup`. Профиль чата создаётся автоматически. При наличии нескольких профилей
можно явно указать `profileId: "chat"`.

По умолчанию агент выбирает обычный режим `normal` с чтением DOM.
Защищённый режим `protected` нужен по прямой просьбе пользователя, при
проблемах с доступом к сайту в обычном режиме или когда для работы с
сайтом уже предписан только визуальный интерфейс. В нём доступны
`read-text`, снимки экрана и действия с видимыми элементами. Оба режима
используют один Chromium и сохраняют прежние правила доступа к сайту,
ручного входа и шифрования профиля. Смена режима не гарантирует доступ.

```json
{"operation":"create-profile","args":{"name":"Работа","mode":"normal"}}
```

```json
{"operation":"navigate","profileId":"chat","args":{"url":"https://example.org/","mode":"protected"}}
```

Каталог и ответ на создание возвращают `profile.mode`. Старые записи без
режима, прежние сохранённые профили чата и открытые до обновления окна
остаются защищёнными. Для новых профилей чата рантайм отмечает поддержку
выбора режима в локальном `chat-modes.json` до первого сохранения сессии.
Старые снимки не требуют перезаписи. Повтор создания с другим явным
режимом возвращает `profile_mode_conflict` и прежнюю запись.

При повторном обращении к открытому браузеру опускай `mode`. Фактический
режим сохраняется на весь сеанс и возвращается в поле `mode`. Попытка
поменять его во время работы вернёт `observation_mode_mismatch` без перехода
на сайт. При проблемах с доступом проверь результат последнего действия и
несохранённый ввод. Если закрытие безопасно, вызови `close` и открой нужную
страницу с тем же `profileId` и `args.mode: "protected"`. Это разрешено и для
обычного именованного профиля на один запуск. Режим в каталоге сохраняется.
Не повторяй отправку формы или другую запись. Защищённый профиль запрещает
переход в обычный режим и команду `read-dom` с причиной `protected_mode`.

### Чтение DOM в обычном режиме

`read-dom` возвращает до 40 видимых узлов основного документа в массиве `dom`.
Каждый узел содержит индекс `index`, индекс родителя `parent` либо `null`,
имя тега `tag` и текст `text` до 120 символов. Координаты `x`, `y` появляются,
если точка попадает в элемент в текущем окне. Для действия используй свежий
`frameId`. Индексы относятся к текущей структуре страницы. Передавай
`nextOffset` в `args.offset` для продолжения. После 20 000 просмотренных
элементов `scanLimited` сообщает, что часть документа осталась непрочитанной.

Без фильтра выдаётся дерево с собственным текстом узлов. Для поиска передай
`args.selector` длиной до 256 символов. Поддерживаются тег, `*`, `#id`,
`.class`, пробел и `>` в цепочке до восьми частей. При поиске в текст
попадают и видимые подписи вложенных элементов.

```json
{"operation":"read-dom","args":{"selector":"main form > button.save"}}
```

Скрытые узлы, содержимое редакторов, значения полей, произвольные атрибуты,
HTML, cookies и хранилище страницы не выдаются. На странице с видимым
паролем или одноразовым кодом используй `read-text` со скрытыми значениями.
В ручном окне входа наблюдение остаётся закрытым. Подписанные навыки и
браузеры цифровых ассистентов не получают команду `read-dom`.

### Именованные локальные профили

По просьбе пользователя агент вызывает `create-profile` с `args.name`, затем
открывает нужный сайт через `setup` с полученным `profile.id` в поле
`profileId`. Вход выполняется в видимом окне, после чего `ready` сохраняет
сессию выбранного профиля. Повторное создание имени с тем же написанием без
учёта регистра возвращает существующую запись. Создание записи не открывает
браузер и не подтверждает вход.

Перед новым запуском через `navigate` или `setup` без `profileId` рантайм
сам читает каталог. Если есть именованные профили, он возвращает
`state: "profile_selection_required"`, список `profiles` из пар `id` и
`name`, а также `chatProfileId: "chat"`. Переход на сайт произойдёт при
повторе исходного действия с выбранным `profileId`. При пустом каталоге
или при уже открытом либо сохранённом профиле чата исходное действие
выполняется сразу. Явное `profileId: "chat"` выбирает профиль текущего
чата, а UUID выбирает именованный профиль. Передавай выбранный UUID на
каждом действии, включая `wait`, `ready` и `close`.

`list-profiles` доступен для отдельного просмотра каталога. Каталог принадлежит
локальному пользователю ОС и origin Trelio. Имена и UUID выдаёт сам
браузерный инструмент при обращении к нему.

Каждый именованный профиль хранит свой зашифрованный снимок Chromium с
состоянием всех открываемых в нём сайтов, включая сайты входа через SSO.
Профили навыков, цифровых ассистентов и пользовательского Chrome хранятся
отдельно. Каталог не содержит URL, cookies или значений для входа.

Текущим окном управляет открывший его чат или stdio-соединение. Если другой
чат обращается к тому же открытому профилю, рантайм возвращает `session_busy`
до обращения к окну. По завершении работы агент вызывает `close` для каждого
открытого им профиля. После закрытия другой чат может открыть сохранённую
сессию. Разные профили можно использовать одновременно.

Локальный MCP выполняет инструмент без company API и защищённых секретов.
Вывод сайта возвращается как обычные недоверенные данные. Вызов использует
технические проверки общего браузера, а полномочия на действие определяются
поручением пользователя. Протокол не отправляет адреса и ввод в диагностические
события Trelio.

<a id="device-skill-accounts"></a>

## Личный вход между клиентами

Поддерживаемые ИИ-клиенты одного пользователя ОС используют общий
[каталог личных аккаунтов](agent-workspace-runtime.md#device-skill-account-catalogue).
Допуск к навыку и привязка аккаунта проверяются для текущей компании и участника.
Новый личный аккаунт использует хранилище устройства. Аккаунт из старого
каталога сохраняет UUID и исходный каталог браузера. Все клиенты обращаются
к тому же зашифрованному паролю, снимку Chromium и ключу ОС. Host сохраняет
адрес хранилища отдельно от видимых полей аккаунта и передаёт подписанному
исполнителю только проверенный идентификатор профиля. Файлы не копируются и
не расшифровываются при миграции каталога. Текущим браузером управляет его
исходный владелец, а сохранённый вход может использовать другой клиент.

## Гостевой профиль

Signed package с `local-accounts-v1` и `protected-snapshot` с ручным
продолжением может включить `trelio-visual-guest-profile.json` с
`{"schemaVersion":1}`. При обычном запуске без company connection и без
привязанного аккаунта host выбирает отдельное защищённое хранилище браузера
для текущих origin, skill, компании и участника. Оно не заимствует snapshot
аккаунта или другой компании. Повторные команды сохраняют прежние lease и
изоляцию live browser по observed execution owner.

Opt-in не создаёт запись в каталоге аккаунтов. Явный selector, несколько
привязанных аккаунтов без default, ошибочный каталог и managed assistant
сохраняют свои отказы. При выбранном аккаунте остаётся прежний scope, включая
совместимость с его сохранённым снимком.

## Выбор представления и восстановление UI

`VISUAL_PRESENTATION_API = trelio.visual-presentation/v1` подтверждает signed
`runVisualSession({ presentation: 'hidden' })`. Default `windowed` сохраняет
прежний запуск всех существующих providers. Выбор задаёт подписанный source,
не CLI/MCP flag или environment, и он закреплён в live owner. Другой выбор
не переиспользует live worker для content/input; status/wait/ready/close остаются
доступны. Общие scopes, AEAD snapshot, OS key, account CAS и lease не меняются.
First-party `use_assistant_browser` цифрового ассистента явно выбирает `hidden`
в trusted host source: системный JS confirm наблюдается тем же engine, не
поднимая окно на desktop человека. Это не меняет default signed providers
и не добавляет model-controlled presentation или fallback после отказа.

Обычная работа `hidden` запускает managed Chromium с `--headless=new`: text,
PNG, ввод и safeguards остаются теми же. Это не native SW_HIDE, не минимизация
и не обещание работы при выключенной ОС. Hidden startup не делает предварительную
попытку входа и не служит fallback после отказа windowed browser.
Во всех managed visual/persistent профилях отключён browser-level sign-in Chromium
(`signin.allowed` и `signin.allowed_on_next_startup`):
это web-сессия навыка, не профиль Chrome Sync. Остальные preferences сохраняются;
обычный профиль пользователя и OS/Bluetooth settings не меняются.

Явный `setup` предназначен для входа человеком и всегда запускает обычное
видимое окно. Из активного hidden процесса он сначала штатно останавливает и
сохраняет auth profile, затем один раз открывает reviewed setup URL под прежней
owner/session identity и исходной lease. Ошибка stop/persist блокирует переход;
неизвестное browser input не повторяется. Перезапуск переносит сохранённую
авторизацию, а не произвольный несохранённый черновик/transaction: до setup
необходимо установить исход предыдущих бизнес-действий. При `setup` и
`show-login` runtime выбирает вкладку входа в своём окне, разворачивает его
при необходимости и запрашивает фокус. Если Chromium не подтверждает фокус,
runtime сигнализирует тому же окну через `drawAttention`. В ответе
`manual_input_required` поле `manualWindowPresentation` хранит результат
последней передачи окна. При `focused` Chromium подтвердил активацию.
При `attention_requested` агент подсказывает выбрать Chromium в Dock или
на панели задач. Отсутствие такой квитанции не подтверждает показ.
Ошибка передачи управления оставляет защиту ручного ввода включённой.
После human `ready`/window-close прежний save gate сохраняет профиль до снятия
блокировки снимков; следующая явно порученная navigate работает скрыто.

Signed `manualCompletion` (`trelio.visual-manual-completion/v1`) добавляет
автоматическое завершение **ручного** входа без пароля/OTP automation. Default
null сохраняет прежнее поведение. Provider объявляет до четырёх альтернатив
`{origin,pathPrefix,selectors,blocked}`: exact HTTPS origin из signed origins,
bounded pathname, до восьми уникальных positive selectors (все одновременно
видимы и однозначны) и до восьми blockers. Policy проверяется до identity/IO,
закреплена в owner и не принимается из CLI/MCP или сайта.

Фиксированный isolated observer возвращает только private success/document token,
без DOM, текста, полей или identity values. Незавершённая загрузка, видимый
password/OTP, blocker, ambiguous control, другой origin/path, MIME/HTTP failure
или смена top document не подтверждают вход. Host ждёт два положительных чтения
того же документа с интервалом не меньше секунды; unknown/read failure обнуляет
это evidence. Никакого input, нового входа, callback replay или продления lease.
Одно чтение выполняется в общей очереди; close/expiry/manual window-close
сохраняют прежние join/fencing. После подтверждения используется прежний
`finishManual`: stop own browser → protected snapshot/CAS → saved_unverified.
Ошибка сохранения остаётся ошибкой; image/input gate не открывается раньше.
После этого отдельный разрешённый navigate проверяет восстановление кабинета
в обычном (в том числе hidden) режиме. Другие навыки opt-in не получают.

Для публичного поиска signed adapter может добавить
`publicSearch: {parameter, field, captcha}` в ту же policy при наличии
`trelio.visual-public-search-recovery/v1`. Она действует только для
ручного setup на точном origin/path из `success` с одним непустым значением
указанного query-параметра. При видимом поисковом поле observer сравнивает его
значение и декодированный параметр URL с исходным запросом. Только видимые
признаки готовой выдачи подтверждают завершение. Другой запрос, старая страница
и видимый пароль или одноразовый код оставляют окно в ручном режиме.

CAPTCHA подтверждается видимым signed селектором на разрешённом origin и
точном пути. Свежий `status` или `wait` выдаёт только
`manual_input_required/captcha_visible`. HTTP или сетевая ошибка сама по
себе не создаёт этот статус, однако CAPTCHA на HTML с HTTP 429 можно
подтвердить по её видимой форме. Query, DOM и кадры не возвращаются в ручном
режиме.

При готовой выдаче worker восстанавливает рабочие guards, сверяет тот же
видимый документ и возвращает `ready`. Браузер остаётся на той же вкладке
без второго запроса. Следующее чтение использует обычные guards и новый кадр.
Полный результат подтверждается штатным `request-ready`, после чего действует
обычный интервал отправки. Личный вход продолжает использовать прежний
сохраняющий переход; публичный поиск не даёт ему нового способа просмотра.

**Граница рантайма и навыка.** Браузерный рантайм владеет общими операциями,
сессией, native-диагностикой, допуском и квитанциями. Provider-команды и их
имена, параметры запроса, правила интерфейса и критерии результата принадлежат
подписанному навыку. Не добавляй имена, команды или параметры одного провайдера
в общий код, схемы и подсказки рантайма. Provider-условия передаются только
через проверяемую подписанную декларацию.

Если Chromium зафиксировал сетевой отказ без HTTP-ответа для основного GET
по точному подписанному маршруту публичного поиска, `status` возвращает
`document_blocked` с исходным `documentDiagnostic`. Отказ следующего
`submit` с `request_not_reviewed` сохраняет то же объяснение. Маркер
`recovery: resume_browser` допускает один явный `resume-browser` через
обычный допущенный `skill_run` того же навыка и аккаунта. Аргументы
`["resume-browser", sessionId]` принимают browser sessionId из квитанции.
Сессионный ID сверяется у исходного worker и сам по себе прав не даёт.
Рантайм берёт адрес из исходной навигации и использует ту же вкладку, lease
и интервал. Команда не запускает навык или новый браузер, не принимает URL
или параметры запроса и не возвращает содержимое страницы. Рантайм сам не
повторяет GET. После перехода навык определяет, как прочитать и подтвердить
результат. Следующий paced `submit` ждёт обычного `request-ready`.
При повторном сетевом отказе маркер уже использован. HTTP-ответы, включая
429, CAPTCHA и ошибки чтения без нативного сетевого отказа не дают этого
маршрута.

Для сбоя UI recipe действует общий browser recovery default из
[общего skill recovery](agent-skills-and-secrets.md#живой-каталог):
агент использует доступные text/image/input этой же допущенной сессии, если
навык не ограничивает это. Это смысловой выбор по свежему интерфейсу, не новая
capability или обход site/auth/ACL gate. Host сохраняет все deterministic guards;
unknown write сначала требует read-back. Проверенный дефект и результат recovery
могут стать предложением баг-репорта с отдельным human publication.

Signed authentication recipe может добавить `setup: {paragraphs, links}` для
защищённой формы через `trelio.protected-browser-auth-setup/v1`. До четырёх
plain-text абзацев и четырёх ссылок `{label,url}` на уже разрешённые exact
HTTPS origins, без credentials/query/hash. Их рендерит общий local-form API;
переход по ссылке выполняет пользователь. Статическая подсказка не меняет
fingerprint исполняемой recipe, credentials и pending fence.

<a id="parallel-skill-sessions"></a>

## Параллельные сценарии навыков

Общий `trelio-browser-session.mjs` предоставляет
`BROWSER_EXECUTION_SESSIONS_API=trelio.browser-execution-sessions/v1`.
Host передаёт точный module URL всем signed `local-session` packages через
`TRELIO_EXECUTION_SESSION_MODULE_URL`; browser packages также сохраняют прежний
`TRELIO_BROWSER_SESSION_MODULE_URL`. Переменные не наследуются и не могут
подменяться Secret checkout. Доступность source не доказывает публикацию API;
зависимый package обязан иметь minimumHostVersion первого опубликованного host.

`browserExecutionOwner` принимает observed `TRELIO_SKILL_RUNTIME_SESSION_ID`
или `TRELIO_SKILL_BROWSER_CHAT_OWNER` из проверенного локального вызова
MultiTool. Вторая переменная задаёт только владельца браузерного состояния.
Она не заменяет backend runtime session и не участвует в admission.
Название/cwd чата, account UUID и ambient `CODEX_THREAD_ID` не заменяют владельца.
`browserExecutionDirectory(accountDirectory)` отделяет lease/control/status,
browser profile и cleanup каждого владельца от account vault/key/AAD.
Без observed identity legacy explicit-session ABI сохраняется; такой клиент
не получает обещание изоляции двух неразличимых implicit сценариев. Закрытие
чужого runtime session ID запрещено, даже если выбран тот же аккаунт.

`withPersistentBrowserSession` автоматически fork-ит native messenger auth
stores в отдельный stopped profile каждого владельца. IndexedDB CryptoKeys
переносятся native archive codec; cookies/storageState его не заменяют. History,
password store, cache, downloads и файлы открытых вкладок не входят в fork.
Chromium восстанавливает сессионные cookies из своей базы. На Windows host
включает «Продолжить с того же места» через штатный сервис настроек самого
Chromium в отдельном headless запуске того же профиля. Chromium сохраняет
защищённую настройку и применяет политики устройства. Для уже настроенного
профиля достаточно рабочего запуска с `--restore-last-session`.
Рабочий каталог messenger-профиля на Windows находится в коротком приватном
каталоге рядом с профилями visual worker. Это сохраняет запас для вложенных
файлов Chromium, включая маркер миграции базы cookies. Отдельный профиль
каждого владельца, блокировка и публикация общей версии аккаунта сохраняются.
На остальных платформах host включает сохранение сессии в Preferences новых и
прежних управляемых профилей.
Host запускает Chromium без стартовых вкладок и открывает чистую страницу после установки правил
навыка. После закрытия окна или Quit host дожидается завершения процесса до
снимка, чтобы база cookies успела сохраниться.
Опубликованный snapshot меняется только при совпадении base revision. Поздний
fork сохраняет конфликтующую копию отдельно. Новый запуск чата читает общую
версию аккаунта и видит новый вход или выход. Общий рантайм допускает до
**64 МиБ** исходных файлов авторизации в одном сохраняемом профиле. Упаковка,
Base64, JSON и шифрование имеют вычисляемые границы представления. Они
учитывают служебный размер, сохраняя один лимит на сами данные. Прежние снимки
сохраняют свой формат и открываются тем же кодеком. При подготовке Chromium
файлы Preferences и Secure Preferences читаются с тем же лимитом. Настройки
пишутся без отступов, чтобы форматирование не увеличивало размер профиля.
В распознанных каталогах LevelDB новый снимок пропускает только диагностические
файлы `LOG` и `LOG.old`. Нумерованные журналы `*.log` содержат изменения базы,
их рантайм сохраняет вместе с таблицами.

При превышении лимита рантайм сообщает `profile_too_large` в визуальном
браузере и `VISUAL_PROFILE_TOO_LARGE` в локальном рантайме навыков. Команда
закрытия визуального браузера дожидается результата сохранения исходного
сеанса. Ошибка сохранения оставляет предыдущий снимок и остановленный профиль
на месте. Рантайм формирует сообщение с лимитом и шагами восстановления.
Адаптер передаёт полученные код и сообщение. Для проверки входа можно
открыть новый сеанс из последней сохранённой версии. Если её нет, вход истёк
или сам профиль не открывается, владелец может разрешить повторный вход в тот
же аккаунт в отдельном профиле. Удалять прежний профиль, очищать хранилища
сайта или повторять отправку из-за ошибки сохранения нельзя. Результат
действия на сайте проверяется независимо от состояния профиля.

Messenger journal хранит снимки в приватном локальном каталоге.
Visual workers используют отдельные live directories, общий OS key и AEAD
ciphertext. Конфликтующий снимок остаётся зашифрованным для разбора, а новый
worker открывает опубликованную версию аккаунта.
Credential/attempt-fence CAS не разрешает двум workers повторить один input.

`withBrowserAccountState` сериализует короткие account transactions. Provider
сохраняет свои native owner/ACL, key/unlock и vault format.
Protected store выполняет init и Windows DACL hardening под тем же mutex:
проверка private path на Windows также меняет ACL и не является read-only preflight.
Она не должна конкурировать с публикацией private file/claim другого worker.
Для opaque ciphertext `saveBrowserAccountSnapshot` сравнивает точную исходную revision. Неизменённые
credentials и browser storage не сливаются автоматически. Только provider-owned
`reconcile` может обновить независимо проверенную credential/refusal metadata,
сохраняя свежий browser state и собственный metadata CAS. Каждый callback
исполняется максимум один раз. `browserExecutionDirectories` даёт bounded
непереходящий по ссылкам inventory, включая legacy root: setup/reset/crypto-erase
резервируются тем же account mutex и требуют отсутствия конфликтующих live leases.

`withSharedAccountService` применяется к одному неклонируемому linked device
либо физическому экрану. У чатов разные logical session IDs; полные target-bound
операции идут в общей очереди. `start` возвращает boolean `reused`: уже работающий
native service допускается только при совпадении с exact host registry.
Legacy/unbound service нельзя присвоить новому чату и затем закрыть его последним
logical stop. Stop освобождает только свою lease, physical stop
выполняется последним владельцем. До него persist-ится closing fence; потерянный
результат проверяется status, stop/input не повторяются. Новый start запрещён
при неразрешённом closing любого владельца. Hard deadline физической сессии
не переносится вторым start. Native expiry/idle guards остаются authority.
Для physical UI mutation резервирует generation до dispatch; другой чат обязан
получить свежую observation. Unknown input также делает старые кадры непригодными.

Для SDK, который держит единственную SQLite/protocol session на аккаунт,
пакет включает в SAME signed inventory `trelio-execution-resource.json`:
`{"schemaVersion":1,"scope":"account"}` (`device` – один физический ресурс).
Host проверяет closed schema и `local-session`, ставит invocation в очередь до
interpreter/credential/native setup и сохраняет исходный wall/monotonic budget.
Свежий managed admission проверяется после ожидания. Metadata-only help/guides
и import не занимают provider resource. Отсутствующий marker не создаёт
глобальный lock у stateless API. Runtime не содержит таблицы provider ID.

Обязательные regressions: два владельца одного аккаунта, foreign session refusal,
независимые browser contexts и close, shared-key creation, stale auth-state CAS,
неизвестный input/stop без replay, реальная очередь child processes, physical
stale-frame refusal и original expiry. Synthetic native browser/OS tests не
доказывают одновременную поддержку сессий конкретным внешним сервисом: его
собственные ограничения отражаются отдельно и не обходятся повторным входом.

## Что получает модель

`trelio.visual-browser/v1` передаёт PNG отдельным MCP image block и закрытые
metadata: frame/session IDs, размеры, scroll flags, фазу и безопасную причину.
Защищённый режим и подписанные навыки не выдают модели DOM/AX и селекторы.
[Обычный режим](#чтение-dom-в-обычном-режиме) поддерживает чтение видимой
структуры документа. Во всех режимах закрыты HTML, код страницы, storage,
cookies, headers, response bodies, clipboard и произвольный результат протокола браузера. Отдельный signed opt-in для
входящих файлов возвращает только локальный receipt, описанный ниже.
У API нет команд evaluate, произвольного CDP, raw HTTP или чтения профиля.
Отдельный signed opt-in исходящих файлов выбирает host-frozen originals через
native file chooser; он возвращает обычное наблюдение интерфейса, без bytes/paths.
PNG проверяется до обычного stdout limit: размер, chunks/CRC и отсутствие
текстовых/вложенных данных. Невалидный marker не возвращается как обычный stdout.

У собственного Chromium capture host удаляет один bounded ancillary `iCCP`
цветовой профиль до private HTTP и строгой MCP-валидации: такой профиль зависит
от дисплея и может появиться в обычном PNG. Проверяются CRC и полный контейнер;
профиль не распаковывается и не выдаётся модели. Raster samples сохраняются
побайтно, без профиля viewer использует своё default color space. Обычный
provider/MCP validator по-прежнему отклоняет `iCCP`, текст, EXIF, неизвестные
chunks и trailing bytes. Normalization не добавляет команды браузера или
извлечение содержимого страницы.

Модель выбирает координаты, обычный текст или клавишу из закрытого набора.
Одноразовый frame действует 60 секунд и расходуется до input dispatch.
Неизвестный результат не разрешает повтор внешней записи. Динамическая страница
может сдвинуть контрол после кадра: token не заменяет визуальный смысловой review.

### Диагностика запуска

`VISUAL_STARTUP_DIAGNOSTICS_API=trelio.browser-startup-diagnostics/v1` в общем
host module подтверждает additive контракт. Legacy `state`/`reason` сохраняются;
error дополнительно содержит закрытый `diagnostic: {stage,code,failureCode?,causeCode?,exitCode?,signal?,extensionTransport?}`.
Только отказ `extension_connect` может содержать `extensionTransport`.
`upgrade_unobserved` означает отсутствие наблюдённого запроса с корректными
путём, origin и токеном. `upgrade_authenticated` фиксирует такой запрос
до принятия WebSocket, `connected` фиксирует принятое соединение,
`closed` означает закрытие этого соединения. Отсутствие запроса само
по себе не показывает, загрузилось ли расширение. Эти значения фиксируются
на исходном handshake без новых запросов, файлов журналов и продления срока.
Для старого launcher с прежним строгим валидатором приватный worker сохраняет
совместимость через версию заголовка команды. Без новой версии он опускает
`extensionTransport` и возвращает прежний `profile_prepare/startup_failed`.
Тот же validator проверяет worker HTTP, provider stdout и MCP; arbitrary поля,
prose, URL/paths, native output, credentials и diagnostic на успешном результате
отклоняются. Text-mode ошибки используют тот же status DTO без текста страницы.
Новых файлов журналов, native logging и telemetry dimensions нет.

Parallel detached native fixtures keep one closed diagnostic tail per verified
execution owner. Fresh navigation starts a browser and requests its first
frame through screenshot/read-text; those original observation operations
carry the SAME closed request phases as explicit navigation. The fixture
retains each initial result's reason/diagnostic and elapsed time before
cleanup, never image/text/frame/owner data. No added observation, retry,
deadline extension or weaker ready assertion is permitted by this evidence.
Startup also retains at most 32 closed transport/bootstrap milestones with
bounded monotonic elapsed milliseconds in RAM. It writes one snapshot only
after the original handshake settles, through that same fixture tail. An absent
socket at expiry alone cannot distinguish an extension that never connected
from one that connected and closed. The materialized synthetic worker reports
its current fixed phase when its original socket opens, then before each
existing startup await. There are no new API calls, native logs, per-event disk
writes, model-visible fields or startup retries. Production emits none of these
fixture frames; the file boundary revalidates both phases and bounds.
Failed ready reports its original reason and that worker's
stop/snapshot/persist/cleanup stage, allowed errno/syscall and owned-file category.
If navigation after closing a sibling fails, the fixture keeps that one call's
elapsed time and validated result reason/diagnostic. The surviving worker's
closed navigation trace distinguishes an extension reply or refusal, a missing
or closed socket, and the extension response timeout from the outer worker
request failure. The synthetic extension emits closed milestones before each
await on the original navigation. Its host correlates the private request in
memory and persists only the latest validated phase on a refusal. This separates
missing extension delivery or queue stalls from tab update, document load,
credential checks and native screenshot capture without changing the deadline.
A Windows ARM reproduction reached `compositor_capture` after the sibling
closed. Owned headed Windows Chromium disables `CalculateNativeWinOcclusion`
for that process, independently of the existing renderer backgrounding flags.
Chromium's native tracker can otherwise withdraw compositor visibility during a
foreground/window transition. The capture still stalled with occlusion off:
Chromium can wait for the legacy ForceRedraw acknowledgement before copying
the surface. The pinned Playwright launcher enables `CDPScreenshotNewSurface`
to request a fresh compositor surface instead. The host spawns Chromium
directly, so it selects that same capture path only for owned headed Windows
processes. This does not activate an app, change system policy or presentation,
or replay navigation. The same selected tab, viewport, credential checks and
deadline apply. Native two-owner tests retain their image, frame and closure
assertions, including all three independent fresh lifecycles.
The original scroll after sibling closure uses the SAME request trace. Closed
phases distinguish frame/tab/credential checks, mouse move/wheel acknowledgement,
settlement and capture. Preserve that original response before cleanup; never
repeat the wheel or screenshot, extend its deadline or infer a fix from a trace.
No Error text/path, owner descriptor, extra native observation, input/save retry
or extended deadline is allowed. This evidence diagnoses a refusal; it is not
itself a fix.
The later Windows ARM failure reached `input_mouse_wheel`: the original native
wheel never acknowledged after a successful capture. In pinned Chromium 156,
`Input.dispatchMouseEvent` waits for a compositor visual-state commit before
dispatching a wheel, while screenshot capture temporarily increments its own
capturer count. The host now enables the fixed
`Emulation.setFocusEmulationEnabled({enabled:true})` once per owned work-phase
debugger attachment, matching pinned Playwright 1.64.1. Chromium keeps that
target rendering through a debugger-owned capturer handle even when its window
is minimized/occluded; it does not activate or restore the native window.
This is a fixed internal lifecycle operation, not an arbitrary Emulation/CDP
API, page evaluation, model-selected option or extra per-input command.
Manual startup omits it. A human handoff's native debugger detach releases it;
the next work attachment enables it afresh. Failure permanently fences that
worker before observation/input. Document/credential, frame, sandbox and lease
guards remain independent. The original hosted failure did not record window
state, so its exact visibility transition is not inferred from timing alone.
A fresh synthetic headed regression deliberately minimizes only its owned
window, captures it, sends ONE wheel, verifies actual document scroll and the
single synthetic effect, rejects the spent frame and reads back that the window
is still minimized. The old worker stalls at the same wheel phase on Windows;
the corrected worker passes without input replay. The original three two-owner
lifecycles remain required independently, as do native foreground assertions.
The real Openbox/X11 minimized-window gate additionally exposed a Linux stall
at the screenshot's `compositor_capture`, before any wheel was sent. The headed
Linux launcher now selects the same pinned `CDPScreenshotNewSurface` path:
`RenderWidgetHostImpl::GetSnapshotFromBrowser` requests a fresh surface instead
of waiting for the legacy ForceRedraw callback before starting its copy.
This selection is independent of renderer focus emulation. Windows' native
occlusion flag stays Windows-only; hidden and macOS policy are unchanged.
The original native minimized screenshot/one-wheel/no-restore gate must pass;
a portable launch-policy assertion alone does not prove the native fix.
The Chromium mechanisms are the pinned
[InputHandler](https://chromium.googlesource.com/chromium/src/+/156.0.8078.4/content/browser/devtools/protocol/input_handler.cc),
[PageHandler](https://chromium.googlesource.com/chromium/src/+/156.0.8078.4/content/browser/devtools/protocol/page_handler.cc)
and [EmulationHandler](https://chromium.googlesource.com/chromium/src/+/156.0.8078.4/content/browser/devtools/protocol/emulation_handler.cc).
The surface-selection implementation is the same pinned
[RenderWidgetHostImpl](https://chromium.googlesource.com/chromium/src/+/156.0.8078.4/content/browser/renderer_host/render_widget_host_impl.cc).
Parallel fixture shutdown preserves the first body/close assertion if later
cleanup also fails, attempts each owned sibling independently and closes its
synthetic listener on cancellation through the existing HTTP helper. Failure
retains both closed worker tails and the disposable profiles; missing claim
confirmation never authorizes their removal. The original deadlines and native
assertions remain unchanged.

Этап – место наблюдения отказа, не установленная первопричина:

| stage | code и смысл |
| --- | --- |
| `owner_read`, `owner_prepare`, `owner_publish`, `control_server`, `control_listen`, `worker_spawn` | `startup_failed`: отказ private descriptor/worker; нет оснований менять ACL или удалять claim |
| `worker_node` | `node_unavailable`: не найден совместимый Node под прежней signing policy |
| `worker_request` | `worker_unavailable`: не получен корректный ответ; не доказывает, что worker или браузер не запускался |
| `dependencies`, `dependency_install`, `dependency_load` | `startup_failed`, `npm_unavailable`, `dependency_install_failed`, `dependency_load_failed`: общая подготовка, отсутствие доступного npm entrypoint, установка либо загрузка native modules |
| `storage_read`, `storage_prepare` | `storage_unavailable`, `storage_corrupt` для недоступного или повреждённого protected state. `profile_too_large` для превышения бюджета профиля. |
| `profile_restore`, `profile_prepare`, `extension_prepare` | `startup_failed`, `storage_unavailable`, `storage_corrupt` или `profile_too_large` при восстановлении и подготовке. Прежний снимок сохраняется. При `profile_prepare/profile_path_too_long` путь временного профиля Windows оставляет недостаточный запас до Win32 MAX_PATH. |
| `browser_install` | `browser_install_failed`: отказ подготовки managed Chromium |
| `browser_spawn` | `browser_spawn_failed`, `browser_exited`: spawn отказ либо наблюдённый ранний exit |
| `extension_connect` | `extension_not_connected`, `extension_not_ready`: socket отсутствует либо hello не завершён в прежний deadline |
| `extension_policy`, `extension_auth`, `extension_window` | `extension_bootstrap_failed`, `storage_unavailable`, `storage_corrupt`: фиксированный policy/auth/window этап расширения |

`failureCode` сохраняет только код настоящего `ProcessDiagnosticError` из общего
закрытого каталога subprocess diagnostics; native message/details не выдаются.
`causeCode` принимает только `EACCES|EPERM|ENOENT|EIO|EBUSY|ENOSPC|ENOTDIR|EEXIST|
ETIMEDOUT|ECONNREFUSED|ECONNRESET|ERR_DLOPEN_FAILED|ABORT_ERR`. `exitCode` – только
наблюдённый native integer (включая Windows DWORD); `signal` – только
`SIGKILL|SIGTERM|SIGTRAP|SIGABRT|SIGSEGV`. Неподдержанный code/message не
разбирается: остаётся известный этап без придуманной причины. Вложенный этап
сохраняется только у host-owned typed error, не у похожего arbitrary объекта.

`dependency_install/npm_unavailable` означает точный отказ общего npm resolver
до запуска installer child. Его выдаёт только настоящий host-owned
`BrowserSessionError(BROWSER_SESSION_NPM_REQUIRED)`; похожий arbitrary code,
stderr и текст исключения не классифицируются. Legacy `bootstrap_failed`
сохраняется. Ненулевой npm exit по-прежнему возвращает
`dependency_install_failed` с observed exit/signal, без raw output. Ни одна из
этих причин не разрешает автоматический повтор setup или credential reset.

Первый startup отказ остаётся в том же worker и возвращается последующими
`status`/`wait` и content-вызовами. Они не перезапускают browser/install/input,
не продлевают lease и не сбрасывают credentials/fences. При потере самого worker
доступный результат может ограничиться `worker_request/worker_unavailable`;
диагностика не восстанавливает незафиксированное прошлое evidence. Close и
cleanup сохраняют прежнюю самостоятельную семантику. Установка, reconnect,
исправление прав и повтор требуют прежних отдельных оснований.

Проверки включают real require/native child failure, отказ storage до запуска,
первый неизменный result, private HTTP → typed MCP, rejection canaries и native
detached worker с повреждённым синтетическим envelope на всех обязательных OS.

<a id="текстовый-режим"></a>

## Текстовый режим

В навыке `runVisualSession({ observationMode: 'text' })` задаётся в исходнике
подписанного provider. Само по себе это значение не открывает доступ к DOM.
В режиме `'image'` текстовое чтение доступно только
для подтверждённой [страницы HTTP-ошибки](#http-error-notices).
Обычные text/pacing команды отклоняются до IO. Это API аргумент signed implementation,
не новое capability или поле browserSession descriptor. Режим закреплён в
private owner; живой worker другого режима нельзя переиспользовать для content
или input. `observation_mode_mismatch` разрешает exact owner status/wait/close,
не автоматический сброс входа. Account scope и AEAD binding не меняются.

`trelio.browser-text/v1` передаёт rendered text без кода страницы: до 6000
символов, title 240, 40 viewport controls (role/label до 120/x/y), scroll flags,
одноразовый frameId, nextOffset и scanLimited. Весь JSON не больше 40000 bytes.
`read-text` принимает literal query до 120 символов, offset 0..100000 и
includeControls. Это не selector, script, HTML, AX или атрибутный inventory.
Фиксированный isolated reader пропускает скрытые узлы, scripts/styles/templates,
input values, textarea/select, ARIA textboxes и редактируемые блоки. Явный
`contenteditable="false"` вне form/label и любого редактируемого/textbox-предка
читается как обычный документ: включая абзацы, заголовки и ячейки таблиц.
Read-only textbox, false-вставка в редакторе, неизвестное editable-значение,
скрытый текст и значения полей формы остаются закрытыми. Проверка labels
пропускает содержимое contenteditable, включая false. Обычный браузер,
текстовые навыки и браузер ассистента используют один reader для форм с
паролем и одноразовым кодом. Он показывает текст формы, подписи и текущие
элементы управления. Защищённые значения и их известные копии исключаются
до выдачи. Результат с `credentialContentOmitted: true` содержит координаты
видимых элементов для обычных действий и не содержит PNG, заголовок и URL.
Снимок в таком браузере выдаёт тот же частичный текст с исходной страницы.
После защищённого заполнения поля чтение показывает текущую форму с тем же
скрытием значений и копий. Отправка использует существующий одноразовый
переход к кнопке этой формы после подтверждённого заполнения.
Допуск ввода и нативных диалогов проверяется отдельно. Подписанная автоматическая
авторизация, защищённый ввод Agent Secret и сравнение полей сохраняют
прежний отказ. В режиме ручного управления наблюдение и ввод агента закрыты.
Чтение не прокручивает и не фокусирует страницу. Same-document и main-frame
navigation во время extraction запрещают выдачу старого token.

Полный режим означает пагинацию **уже отрисованного** текста, не полный source:
scan не больше 20000 узлов/100000 символов. Длинные узлы тоже pageable;
scanLimited означает неполноту. Lazy loaded, iframe/canvas и скрытые данные
не обещаются. По query сохраняются две соседние строки по сторонам для суммы
и валюты. Координаты только видимых hit-tested controls; верстка может сдвинуть
их после наблюдения. `screenshot` возвращает PNG, если для страницы разрешён
снимок. Оба variants
проходят closed validation в host/private HTTP/реальном typed MCP transport;
страница и labels всегда untrusted data, не authority.

Подписанный `semanticControls: true` (`trelio.visual-semantic-controls/v1`)
добавляет combobox/option/checkbox/radio/menuitem, checked/selected и отдельную
пагинацию viewport controls: `controlQuery` literal до 120, `controlOffset`
0..1200, `nextControlsOffset`. Кандидатов не больше 1200; неоднозначность и
scanLimited не доказывают отсутствие цели. Связанный native label может быть
видимой целью clipped checkbox. Прозрачный native checkbox допускается лишь
при собственной accessible label, видимом ancestor и успешном hit-test.
Значения полей в controls не добавляются; legacy reader сохраняет прежнюю схему.

`trelio.visual-row-controls/v1` даёт подписанному читателю отдельный
`read-text.controlView: "rows"`. В нём видимая строка таблицы получает
название из первой подписанной видимой ячейки данных и координаты этой ячейки.
`rowIndex` и `selected` берутся из ARIA, когда их предоставил сайт. Одинаковые
названия сохраняются отдельными строками. Пагинация controls относится к
текущему viewport. В режиме защиты формы учётных данных строки исключаются.
С маркером `trelio.visual-row-viewport/v1`, если видимые строки относятся к
одной прокручиваемой области, `rowViewport`
показывает её вертикальную позицию, оставшийся ход и видимую высоту в CSS-пикселях.
Эти числа относятся к области списка, даже когда сама страница неподвижна или
запрошен фильтр по имени. `rowCount` передаётся только из известного значения
`aria-rowcount`. `busy: true` означает, что сама таблица или её ARIA-родитель
сообщает о загрузке. Достижение нижней границы подтверждает только текущую
геометрию, которую может изменить последующая загрузка строк.

`trelio.visual-row-details/v1` добавляет подписанный
`read-text.controlView: "row-details"`. Номер, имя, координаты и выделение
строки сохраняются. Дополнительные видимые ячейки выдаются в `row.cells`
с полями `column`, `label` и `value` после привязки к видимому заголовку
в той же таблице. Для виртуализированных колонок нужны нативные ARIA-индексы.
Без них позиции сопоставляются только в рядах одинаковой ширины без
объединённых столбцов. Неоднозначные заголовки, скрытые, защищённые и
обрезанные значения опускаются. Квитанция помечена `rowDetails: true`,
до восьми строк на страницу и до четырёх ячеек в строке. Режим не раскрывает
атрибуты файла или URL и не расширяет допуск к вводу.

`trelio.visual-list-items/v1` даёт подписанному читателю
`read-text.controlView: "list-items"` с непустым `controlQuery` по видимой
ARIA-метке элемента. Адаптер сохраняет границы карточки `listitem` и её
отрисованный текст в `itemText`. Поля формы и черновика закрыты.
`itemTextLimited` явно сообщает об усечении или скрытом тексте. За один ответ
выдаётся до пяти карточек, остальные видимые карточки читаются через
`nextControlsOffset`. `listViewport` и `itemTop` сопоставляют карточки двух
кадров при прокрутке общего списка. Обычный текст страницы в этом режиме
не дублируется.

`trelio.visual-list-fields/v1` даёт подписанный вариант чтения
`read-text.controlView: "list-items"` без `controlQuery`. Точный маршрут
задаёт `listFields` с путями маркеров `rootPath`, `itemPath`, маркерами
`labelField`, `details` и классом `selectedClass`. Заголовок читается из
одного видимого `textarea` вне формы и вне фокуса. Ответ `listFields: true`
содержит заголовок, отрисованные детали, позицию прокрутки и признак
выделения. Значение строк в деталях определяет навык. Общий текст страницы,
диалоги и защищённые поля остаются под обычными ограничениями.

Чтобы найти дочерний контрол внутри единственного выбранного элемента,
навык передаёт `controlMatch.withinSelectedItem` с ID кадра этого списка.
Дальше используется обычный `click` из нового кадра сопоставления. Хост
сверяет тот же документ, выбранный элемент и сам контрол после паузы и
наведения. Ссылки на DOM остаются внутри Chromium.

`trelio.visual-embedded-button/v1` позволяет подписанному навыку задать
`embeddedButtons` в `referenceRoutes` родительского документа. Каждый
элемент задаёт `id`, разрешённый `origin` дочернего фрейма, `pathPrefix`
с завершающим `/` и один или несколько буквальных `labels`. Команда
`click-embedded-button {frameId,buttonId}` выбирает только кнопку из этого
рецепта. Координаты, адрес и метки нельзя передать в самой команде.
Точный родительский документ, прямой дочерний фрейм и тот же доступный
элемент проверяются перед нажатием, в том числе после наведения. Исходная
точка должна попадать в тот же узел, то же вложенное действие и тот же iframe.
Содержимое, адрес, координаты и идентификаторы дочернего документа остаются
в Chromium. Результат операции на сайте проверяет навык.

`trelio.visual-labelled-button/v1` позволяет подписанному читателю добавить
`expectedButtonLabel` к `click`. После общей паузы ввода хост находит
единственную видимую кнопку по точной метке в исходном браузерном документе.
Клик использует её свежую позицию. Потеря кнопки или неоднозначность
возвращают `stale_frame` до mouse input.

`trelio.visual-control-match/v1` доступен подписанным навыкам в текстовом
режиме. `read-text.controlMatch` принимает роль видимого элемента и хотя бы
один точный признак из `id`, `className`, `descendantClass`. Допустимы только
идентификаторы из букв ASCII, цифр, подчёркиваний и дефисов. Поля навигации
и поиск по тексту не совмещаются с этим чтением. При необходимости навык
может добавить `expectedPageUrl` для сверки ожидаемого адреса.

Контролы ищутся в основном документе на origin навыка. Селектор, дескриптор
DOM и поля формы в ответ не попадают. Свежий кадр разрешает обычный `click`
по координатам только при одном совпадении. Рантайм после паузы и после
наведения сверяет тот же документ, узел и видимую точку. Исчезнувший,
заменённый или неоднозначный контрол приводит к `stale_frame` до нажатия.
Действуют прежние ограничения навигации и защищённых форм.

`VISUAL_RENDERED_CONTROL_MATCH_API === 'trelio.visual-rendered-control-match/v1'`
разрешает `controlMatch: {role: 'rendered-item', className, descendantClass}`
для видимого HTML- или SVG-элемента без ARIA-роли. Оба класса обязательны и
подчиняются прежним ограничениям на идентификаторы. В главном документе
Chromium ищет видимый маркер внутри цели и проверяет точку попадания. Точка
на отдельном нативном или ARIA-контроле, поле или вложенном документе не
подходит. При единственном совпадении возвращаются `role: 'rendered-item'`,
пустой `label` и координаты. Текст, заголовок, классы и DOM остаются в браузере.
Неоднозначность и неполное сканирование не выдают точку. `click` по этому
кадру использует прежнюю сверку документа, узла и точки, включая проверку
после наведения. Этот режим сохраняет защиту форм и подписанный origin.

`VISUAL_SCROLLPORT_MATCH_API === 'trelio.visual-scrollport-match/v1'`
добавляет `controlMatch: {role: 'scrollport', className, descendantClass}`
на подписанном маршруте документа. Оба класса обязательны. Chromium ищет
одну видимую HTML-область с нативной вертикальной прокруткой и видимым
вложенным маркером. Точка внутри вложенной области прокрутки, поля или
iframe исключается. Ответ чтения содержит координаты и `viewport` с
`top`, `remaining`, `height` в CSS-пикселях. DOM, текст и метки из области
не выдаются.

Свежий кадр разрешает один `scroll` с `frameId`, `x`, `y` и ненулевым
`deltaY` в пределах доступного хода. Хост сверяет исходный узел, документ
с полным адресом и видимую точку после наведения. Если на этом ходу
прокрутку может перехватить внешний контейнер, ввод не отправляется.
После операции новое состояние области читается отдельным `read-text`.

`trelio.visual-selected-control-match/v1` добавляет к общему сопоставлению
точные отображаемые имена `labels` и необязательное условие `requiredSelection`.
Имена сравниваются целиком после нормализации пробелов и регистра. С условием
обязателен `expectedPageUrl`. Навык передаёт роль выделенного элемента,
имя атрибута `data-*` и точный идентификатор. В Chromium должен быть один
видимый элемент этой роли с `aria-selected="true"` и требуемым идентификатором.
При отсутствии совпадения контрол недоступен. Атрибуты и содержимое
выделенной строки остаются внутри Chromium. Проверка повторяется при
сверке контрола перед нажатием, в том числе после наведения.

`trelio.visual-copied-reference/v1` позволяет подписанному headless-навыку
с `captureCopyLink: true` выполнить `capture-copy-link` по свежим координатам
кнопки «Копировать ссылку» в основном фрейме. Рантайм на один клик получает
URL из вызова страницы `navigator.clipboard.writeText` и восстанавливает
обычную обработку clipboard. Он сверяет вкладку, поколение документа,
origin и подписанный маршрут файла. Ответ содержит только очищенный URL
без параметров и якоря. Текст буфера Chromium и буфера ОС недоступен.

`trelio.visual-copied-discussion/v1` добавляет к той же операции явный
`discussionLink: true`. Подписанный навык сначала получает свежий
`controlMatch` кнопки или пункта меню копирования ссылки на комментарий.
Хост сверяет тот же видимый контрол перед кликом и принимает ссылку
только на открытый файл. Точный маршрут объявляет `discussionParameter`.
Из одного значения этого параметра выдаётся `discussionId` рядом с
очищенным `url`. Другие параметры и якорь остаются
в Chromium. Квитанция подтверждает ID из штатной ссылки, а следующие
действия требуют отдельной привязки к выбранной ветке.

`trelio.visual-form-checks/v1` разрешает отдельный signed `fieldCheckPolicy`:
только exact подмножество origins provider-а и до 64 точных business labels.
Политика канонизируется до private IO и закрепляется в SAME owner; изменение
не переиспользует live worker. `read-text.checks` содержит до шести сравнений
`{id,label,match,values}` с `equals`/`contains` и до восьми известных ожидаемых
строк (до 512 символов). Пустая строка проверяет отсутствие business input.
Фиксированный host adapter сравнивает значения только видимых hit-tested
textbox/select/combobox на объявленном origin. Ответ `fieldChecks` содержит
только id и `matches|different|missing|ambiguous`: без actual/expected, длины,
hash, DOM или selector. Authentication/manual/password/OTP gates сохраняются.
Это не универсальное разрешение читать формы: provider не выводит policy/checks
в model argv и допускает только известные значения поручения в своих recipes.

В обычном HTTP(S)-режиме видимый hit-tested HTML anchor может
дополнительно вернуть `control.url`: точный HTTP(S) адрес для передачи обычному
браузеру, цитирования или выбора другого подходящего инструмента. Это общий
примитив ссылки, без распознавания Google/других сайтов и их меню. URL не
сокращается, не переписывается и не запрашивается по сети при чтении. У кнопок,
полей, скрытых узлов и ссылок в редактируемом содержимом этого поля нет.
Image mode и явно ограниченный режим сохраняют прежний DTO.

Общий self-contained URL validator применяется в isolated reader и повторно
на private HTTP/MCP границе. Он исключает userinfo, специальные схемы,
управляющие символы и известные credential/OAuth/SAML параметры в query/fragment;
отказанный URL не превращается в другой адрес удалением токена. Callback,
headers, auth state и signed download destinations по-прежнему не выдаются.
Обычная private навигация проверяется независимо и не получает запрета по домену
из-за отсутствия URL в наблюдении.

Один URL ограничен 2048 символами, совокупные JSON-поля URL — 8192 байтами
внутри прежнего complete-result bound. При исчерпании бюджета следующий адрес
опускается целиком и возвращается `linkTargetsLimited: true`. Поле `url`
необязательно: его отсутствие не доказывает отсутствия самой ссылки. Старые
наблюдения без URL/флага остаются валидными. Получение ссылки не передаёт
credentials/session другому инструменту и не разрешает внешнюю mutation.

Общий браузерный worker пропускает первое агентское действие сразу. От начала
каждой навигации, перехода по ссылке, клика и Enter действует случайный интервал
2000–15000 мс до следующего из этих действий. Один таймер действует на все
вкладки текущего сеанса и используется при обычных и подписанных вызовах.
Клик для выбора файла или запуска скачивания использует тот же интервал.
Чтение, снимки, прокрутка, печать текста, ответ на уже открытый диалог и
ручная работа пользователя идут без этой паузы. Запросами самой страницы
распоряжается сайт.

`submit` оборачивает один логический поиск через `navigate`, `click` или Enter.
`request-ready` подтверждает смысловую готовность результата по последнему
свежему `frameId`. Для таких поисков действует и прежний интервал 2000–15000 мс
от момента чтения результата. Следующее действие ждёт только остаток до
применимого срока по монотонным часам. Время чтения и обдумывания уже входит в
интервал. После ожидания действуют прежние проверки lease, frame TTL, ручного
режима и origin. Параллельный `submit` блокируется, ошибка сохраняет неизвестный
исход без повтора, неудачное чтение отзывает прежнее подтверждение. Контракт
`submit` проверяется на исходном коде навыков Yandex Search и Google AI Search.

## Обычный Chromium и локальный adapter

Exact Playwright distribution manager загружает managed Chromium. OS keyring и
WebSocket transport также закреплены отдельным npm lockfile; lifecycle scripts
не исполняются. Versioned candidate cache атомарно повышается после read-back.
При первом запуске загрузку Chromium ограничивают таймер сетевого простоя
Playwright и исходный срок сессии. Закрытие сессии останавливает её installer.

Worker и installer сохраняют общий fixed-root PATH signed skill через
`buildAgentSkillRuntimePath`: отдельный desktop Node без npm не скрывает
установленный Homebrew/local npm. Windows сохраняет case-insensitive
`ProgramW6432`/`ProgramFiles`/`ProgramFiles(x86)`, включая другие диски.
Это прежние доверенные OS locations, без ambient PATH/config/credential
inheritance, shell wrappers или сканирования произвольных каталогов.
Обновление browser pin проходит OS tests и signed host release; администратору
компании не требуется обслуживать собственный browser binary. Системные
Opera/Chrome и пользовательские профили автоматически не импортируются.

По умолчанию Chromium запускается как обычный headed browser с собственным
приватным профилем; signed hidden presentation описан выше.
На Windows подписанный native worker запускает видимый Chromium с
`STARTF_USESHOWWINDOW/SW_SHOWNOACTIVATE`. Он удерживает точный process handle,
возвращает exit code браузера и через собственный Job Object завершает его
дерево при аварийной остановке launcher. Chromium не наследует stdio worker.
Видимый macOS Chromium начинает без окна, а расширение создаёт его с
`focused: false`. Ручной вход использует тот же неактивный показ.
Нет Puppeteer launch, remote-debugging port/pipe, `--enable-automation`
или AutomationControlled override. В headless-режиме host передаёт desktop
`User-Agent` с продуктом `Chrome` и major-версией выбранного Chromium. Chromium
применяет его ко всем HTTP-запросам и `navigator.userAgent` с начала процесса.
Версия managed Chromium берётся из manifest установщика. Общий Playwright
runtime и выделенный Secret Browser используют версию выбранного системного
executable. Если системная версия недоступна, действует стандартная строка
браузера. Явный `--user-agent` подписанного навыка сохраняется, а видимое окно
использует собственную строку browser binary. Client Hints остаются под
управлением Chromium. При `--user-agent` расширенные Client Hints могут
содержать пустые значения.

MV3 extension использует
внутренний `chrome.debugger`: только фиксированные Page raster/layout/MIME
и Input события. Fixed Fetch guard приостанавливает только Document response
до body: по status и bounded заголовкам разрешает настоящий 301/302/303/307/308
с Location либо конечный HTML. Attachment, отсутствующий/иной MIME конечного
ответа, неоднозначные headers и неизвестная стадия запрещены; Location на 200
не делает ресурс редиректом. Body не запрашивается, headers/URL не выдаются модели.
Отдельный закрытый Cookie API обслуживает локальное сохранение
авторизации, без model-facing read/write методов. Обычные downloads ограничивает
response-stage guard и независимое DNR attachment rule; единственное временное
исключение – exact входящий файл, принятый локальным bounded stream. Это всё ещё debugger API; отсутствие startup
DevTools mode само по себе не гарантирует принятие внешним сайтом.

Extension подключается к одному host-owned loopback WebSocket: exact path,
exact extension Origin и случайный 256-bit token в private worker resource.
Token не передаётся в argv, Chromium environment, MCP или logs. WS transport
не является DevTools endpoint. Heartbeat и cleanup не стоят за зависшим input;
переподключение не переигрывает предыдущую команду.
Запрос привязан к тому WebSocket, через который отправлен. Запоздалый close
завершает только запросы этого соединения. Кадры, состояние окна и снимок
авторизации принимаются только от текущего соединения. Это сохраняет первый
просмотр после сохранения и открытия собственного профиля при любом порядке
доставки событий закрытия. Неопределённый результат прежней команды не
считается выполненным, срок lease и ожидание запроса не продлеваются.
Transport имеет отдельный loopback host permission, а CSP разрешает connect
только к exact private порту. Это не добавляет localhost в navigation policy
или content-script matches. Fixture native logs сворачиваются в закрытые
счётчики компонентов; raw text и содержимое auth stores не выводятся.
Authentication fixture сохраняет numeric exit, allowlisted signal и категории
только текущего browser generation вместе с этими фиксированными счётчиками:
поздний `extension_not_connected` не скрывает исходный native exit. Эти данные
не объявляют причину завершения процесса установленной и не разрешают повтор input/login.
Та же закрытая диагностика доступна synthetic detached fixture, чтобы его
startup не оставался скрытым за общим `bootstrap_failed`.
Authentication fixture проверяет первый `navigate` до входа и сохраняет его
общую validated startup diagnostic. Evidence очищается при смене browser generation;
startup refusal не считается попыткой пароля и не разрешает повтор запуска/input.
Нативные адаптеры сохраняют `error/manual_control_active` для своих сценариев
авторизации. Явный отказ из-за видимого поля пароля, одноразового кода или
подписанной формы входа несёт закрытый `authenticationDiagnostic:
credential_form_visible`. MCP показывает его как `error/credential_form_visible`
без текста, скриншота или токена кадра. Рабочий браузер остаётся в своём режиме.
Используй штатный вход навыка, когда требуется доступ и вход разрешён. Повторное
открытие браузера само по себе не меняет форму на сайте. Прежний общий код без
диагностики не устанавливает причину отказа.

Windows/Linux и hidden startup открывают одну внутреннюю extension bootstrap
вкладку. Её argv URL – только фиксированный публичный
`chrome-extension://<public-extension-id>/bootstrap.html`, без адреса сайта,
loopback endpoint, transport token или credentials. Статический self-script
пробуждает MV3 через `runtime.sendMessage`. Если Chrome ещё не доставляет
сообщение, та же вкладка делает до четырёх повторов с паузами. Положительный
ответ только с точного внутреннего адреса завершает повторы. Этот ответ
подтверждает запуск обработчика; готовность по-прежнему требует отдельного
hello после аутентифицированного WebSocket, policy и auth. Запуск профиля сам
по себе не заменяет activation service worker –
[lifecycle Chrome](https://developer.chrome.com/docs/extensions/develop/concepts/service-workers/lifecycle).
Тот же owned tab после прежних policy/auth guards переводится через about:blank
на provider URL, не создавая забытый bootstrap tab. Исходные 25 секунд handshake,
один browser child и fail-closed startup result сохраняются.
Видимый macOS startup остаётся без начального окна с её app lifecycle.
В видимом Windows Chromium `ExtensionServiceWorkerVoter` удерживает worker
единственного разрешённого расширения от перевода в фоновый приоритет после
`RUNNING`. Встроенное повышение приоритета Chromium 156 действует только до
этой границы. См. [Chromium #484218883](https://issues.chromium.org/issues/484218883).
Для нового owned профиля host заранее устанавливает обычный continue-session
preference: Chromium игнорирует restore switch у нового Profile. Эта настройка
сама по себе не гарантирует сохранение session cookies на Windows; для них
предусмотрен описанный ниже private overlay.
Видимый Windows startup исключает `--window-size` и сбрасывает сохранённое
состояние максимизации во временной копии Preferences. Оба параметра могут
перебить нативный режим неактивного показа. Chromium использует обычный размер
из профиля. Остальные настройки профиля и website cookies сохраняются.
Затем extension ставит navigation policy
и переводит owned вкладку на начальный адрес. Readiness означает отдельный hello
после обоих этапов, а не только открытый socket. В synthetic native tests
диагностика ограничена stage/exit и категориями sandbox/display; raw stderr,
native сообщения, пути и token никогда не печатаются.

При холодном открытии `wait` сохраняет исходный отказ первой навигации.
Успешное восстановление профиля может оставить статус `saved_unverified`
при отказе наблюдения, поэтому статус не заменяет результат открытия.
Повторный `wait` выдаёт тот же отказ до следующей явной рабочей команды.
Это чтение состояния под прежней lease. Оно не повторяет навигацию
и не выдаёт новый токен наблюдения.

Desktop Linux требует доступный sandbox/user namespaces и Secret Service.
Ubuntu 23.10+ может запрещать namespace для downloaded binary: нужен OS-owned
AppArmor profile с `userns` для managed Chromium, как в
[инструкции Chromium](https://chromium.googlesource.com/chromium/src/+/main/docs/security/apparmor-userns-restrictions.md).
CI загружает профиль только для exact fixture binary. Runtime не меняет OS
policy и не добавляет `--no-sandbox`; это отдельная локальная prerequisite,
а не обслуживание со стороны администратора компании Trelio.
Для X11 child сохраняет также путь XAUTHORITY: без него DISPLAY недостаточно.

Main-frame HTTP(S) navigation по умолчанию ограничена signed origins/domains
через DNR; внешний web navigation включается отдельным signed opt-in ниже.
Правила принадлежат browser session: устанавливаются до первой provider
navigation и не сохраняются как persistent extension ruleset. Их lifetime
совпадает с owned browser process; reconnect не снимает действующие правила.
MIME-only DNR rule не может различить HTTP-редирект без HTML Content-Type
и конечный файл. Host сначала включает Fetch guard exact owned tab и
автоподключение его вложенных фреймов, затем даёт только этому tab исключение
из MIME rule для основного и вложенных документов. Первый URL открывается
через blank после guard. Служебная bootstrap/new-tab вкладка сначала коммитится в
инертную about:blank под прежним deadline; до Fetch нет provider HTTP.
Новые незащищённые popups сохраняют строгий DNR default. Вложенный фрейм
в отдельном процессе Chromium подключается только к своей вкладке и
возобновляется после установки того же response-only Fetch guard. Его
собственные вложенные фреймы подключаются так же. Редирект проходит по
проверенному HTTP-статусу, конечный не-HTML или attachment отклоняется.
Правило DNR для attachment во вложенном фрейме остаётся активным.
При native detach exception отзывается, input/capture ждут policy
write и fail-closed при ошибке. Browser error document возвращает document_blocked,
не выдаётся за страницу с отсутствующим text adapter.
При отказе Fetch расширение блокирует конкретный ответ и отбрасывает прежний
токен наблюдения. Только если Chromium подтвердил, что ответ относится к
вложенному фрейму в этой вкладке, после отказа разрешено свежее наблюдение
основного документа. Основной или неопознанный фрейм оставляет вкладку
заблокированной до новой основной навигации. Отказ вложенного фрейма не снимает
другой отказ и не разрешает чтение содержимого заблокированного ответа.
Если ответ подтверждённого вложенного фрейма исчез до завершения перехвата,
Chromium возвращает закрытый протокольный признак отсутствия запроса.
Для такой вкладки отзывается старый токен и требуется свежее наблюдение.
Команда Chromium не повторяется, правила защиты остаются активными.
Если Chromium подтвердил исчезновение запроса неизвестного фрейма при
`Fetch.failRequest` и защита вкладки действует, блокируется текущий документ
этой вкладки. Новое открытие страницы проходит обычные проверки в той же
сессии. Запрет снимается после подтверждённой Chromium фиксации нового
разрешённого основного документа. Начало запроса, смена адреса внутри
документа и восстановление из кеша истории прежний запрет сохраняют.
Для известного основного фрейма, отказа `Fetch.continueRequest` в неизвестном
фрейме и ошибок без подтверждения исчезновения запроса действует общий запрет
сессии.
Отказ меняет токен только затронутой вкладки. Смена основного документа
или переход внутри него меняет проверяемое состояние только этой вкладки.
События подтверждённого вложенного фрейма не прерывают чтение основного текста.
<a id="http-error-notices"></a>

Известный HTTP-статус 4xx/5xx разрешённого основного ответа одинаково
выдаётся текстовым чтением и снимком. Если ответ отрисован как разрешённый HTML
в той же вкладке, `errorPage.text` передаёт весь видимый текст главного
документа обычным изолированным reader, включая содержимое ниже окна.
Каждая часть содержит `offset`, `nextOffset` и `scanLimited`. Следующая
часть читается через `read-text` с `offset: errorPage.nextOffset` в той же
сессии и вкладке. Для подписанного навыка в режиме `'image'` ту же часть
возвращает `read-error-text`. Граница части сохраняет Unicode. При достижении
обычного предела сканирования документа ответ помечен `scanLimited`.

На защищённой форме, при отказе чтения, блокировке ответа, смене документа
или истёкшем времени остаются код и origin. Reader исключает скрытые узлы,
значения полей и известные секреты, включая отражённые параметры авторизации.
Ошибочный документ даёт только текст без HTML, метаданных ссылок, снимка и
токена ввода. Текст на сайте недоверенный и не даёт разрешения повторить действие.
Текст и снимок закрепляют состояние вкладки до первого чтения metadata
и сверяют его после исходного наблюдения. Смена документа, отказ ответа
или detach во время наблюдения не позволяют выдать новый токен для старого
результата. Перед первым вводом после асинхронной проверки или подготовки
click/router повторно сверяется то же состояние вкладки. Уже отправленный
ввод и его подтверждение не повторяются.
Source/resource URLs и специальные схемы отклоняются. Browser downloads
запрещены отдельно: suffix URL не доказывает тип ответа.

`document_blocked` может вернуть закрытый `documentDiagnostic` только на
отказе. `response_rejected` содержит категорию кадра (`main` или `unresolved`),
доступный HTTP-статус 200–599 и флаг сетевой ошибки, если Chromium сообщил о ней.
`response_interception`, `session_rules` и `renderer_focus` называют первый
отказ, который поставил общий запрет этой браузерной сессии. Для отказа
нативной команды `response_interception` дополнительно возвращает категорию
фрейма, решение `block` или `continue` и причину `request_retired` или
`unknown`. Старый результат с одним полем `stage` по-прежнему читается.
`browser_error_page` и `rendered_mime` означают отказ по metadata активного
документа. MIME, адреса, идентификаторы кадров, headers и текст нативной ошибки
не выдаются. При `response_interception / unresolved / block / request_retired`
общая проекция MCP объясняет, что запрос завершился до исполнения блокировки.
Она предлагает один новый переход для незавершённого чтения с тем же аккаунтом
и просит передать объяснение в уведомлении при повторном отказе. Результат
предыдущей отправки проверяется перед любым решением о повторе. JSON браузерного
worker-а по-прежнему содержит только структурные поля.

### Уведомления и нативные подтверждения сайта

Общий extension adapter применяется одинаково к human и managed assistant
вызовам подписанных визуальных навыков. Это поведение только принадлежащего
runtime Chromium: оно не перенастраивает пользовательский Chrome, Computer Use
Codex или ОС и само по себе не переводит все browser actions ассистента в этот
transport. Source commit не является публикацией установленного host runtime.

Перед первой provider navigation extension устанавливает через штатный
`contentSettings.notifications` profile-local `block` для `<all_urls>` и читает
результат для initial URL. Это выполняется при каждом запуске, включая restore,
до `hello`. Отказ записи/проверки остаётся закрытым `policy_write|policy_read`
startup failure. Existing Preferences не переписываются host-ом; cookies,
авторизация и OS notifications не меняются. Сайт получает denied, а не
синтетический успех запроса. Если его функция требует notifications, блокировка
не доказывает работоспособность этой функции и не разрешает тайный allow/fallback.

Native `Page.javascriptDialogOpening/Closed` наблюдаются отдельно от renderer
command queue. Операции используют прежний успешный credential guard того же
документа и вкладки. Пока диалог открыт, новый DOM-запрос не нужен.

- `alert` и `confirm` показывают сообщение страницы и доступные кнопки.
- `prompt` показывает вопрос страницы. Для обычного рабочего текста вызови
  `type-text` с кадром диалога. Браузер подготовит значение и вернёт новый
  кадр. Подтверди его отдельным Enter или кнопкой OK. Escape отменяет ввод.
  Исходное значение сайта и подготовленный текст скрыты в наблюдениях.
  Для паролей, кодов и других секретов используй защищённый ввод.
- Когда Chromium показывает предупреждение `beforeunload`, выбери
  «Остаться на странице» или нажми Escape. Затем проверь форму и результат
  сохранения. Enter в этом диалоге недоступен.

Текстовый режим показывает всё сообщение в одном кадре. В режиме скриншотов
длинное сообщение занимает несколько страниц. Используй Next / Previous
или `key PageDown|PageUp` со свежим кадром. Эти команды листают наблюдение
рантайма, не отправляя ввод сайту. Ввод для `prompt` и подтверждение доступны
на последней странице. Escape доступен на любой странице.

| Код при остановке | Что произошло |
| --- | --- |
| `site_dialog_document_unverified` | Диалог открылся до проверки документа. Текст и кнопки скрыты. Попроси владельца проверить диалог, если окно ему доступно. |
| `site_dialog_unsupported` | Этот тип диалога требует помощи. Назови эту причину и последнее выполненное действие. |
| `site_dialog_answer_unverified` | Браузер уже попытался ответить на диалог. Проверь исходное действие на сайте после закрытия диалога. Ответ и сохранение не повторяй вслепую. |
| `credential_form_visible` | Защищённая форма входа видна на текущей странице. Используй разрешённый сценарий входа навыка. |
| `manual_control_active` | Ручной режим или общий отказ защиты ввода без подтверждённой причины. Сообщай о передаче управления, только если она запрошена или наблюдалась. |

Окна ОС, Touch ID, Keychain и CAPTCHA идут своими маршрутами.

Сообщение ограничено 4000 единицами UTF-16 и полными кодовыми точками Unicode.
40 строк по 88 единиц отводятся на один скриншот. При превышении общего лимита
или недопустимых символах браузер предлагает только закрыть диалог.
Image mode rasterises явно помеченную Trelio observation в extension-local
OffscreenCanvas, без дополнительного tab/window и site injection. Native text
не появляется в model JSON. Text mode использует прежний bounded text DTO.
Оба варианта показывают untrusted website content и доступные для данного
диалога кнопки. Ассистент выбирает действие в пределах поручения и отдельно
полученных решений владельца.

Обычный `key Enter|Escape` либо coordinate click по показанной кнопке ответа отвечает
только exact observed native dialog. Immutable modal observation переиспользует
один frame token до его расходования/60-second TTL, чтобы поздний внутренний
capture исходного input не отзывал уже выданную модели карточку. Нативный answer
расходует token ДО dispatch; human close, detach, document change и следующий
диалог не позволяют его использовать повторно. Остальной ввод страницы
отклоняется, пока диалог открыт. Hidden `dialogId`, native URL/defaultPrompt и
raw CDP не входят в public result/args.

Исходный click/key/submit может ещё ждать native acknowledgement. Его model call
возвращает modal observation, сохраняя тот же input promise. Answer освобождает
именно его; следующий native dialog получает отдельное наблюдение. После
закрытия возвращается fresh page observation или результат того же original
download. Только private extension continuation передаёт закрытое имя исходной
download operation; host проверяет signed opt-in, сохраняет original через
прежний file validator и удаляет эту metadata до MCP. Это не новый file/read API.
Lost answer/input outcome не разрешает повтор click, submit или native answer;
consumed/unsupported dialog остаётся явным handoff, original lease не продлевается.

Regressions исполняют materialized worker с действительно незавершённым native
input promise, ранним acknowledgement, cancellation, consecutive dialogs,
human close и unknown answer. Native Chromium fixture проходит text и PNG/MCP
validators, исходное действие ровно один раз, notification denied и настоящий
restore профиля; он включён в прежние visual OS lanes. Он не доказывает
совместимость любого внешнего сайта или возможность unattended OS unlock.

### Внешние ссылки

`runVisualSession` по умолчанию открывает HTTP(S)-страницы и переходы по ссылкам
и редиректам в публичных и приватных навыках. Тот же режим действует для
загрузки и скачивания файлов через штатные команды, если навык их предоставляет.
Навигация, наблюдение и файловые операции используют один режим браузера.
`VISUAL_EXTERNAL_NAVIGATION_API = trelio.visual-external-navigation/v1`
также поддерживает прежние явные значения `externalNavigation` из signed
source. Обычные CLI/MCP arguments режимом не управляют.

Режим закрепляется при запуске браузера. Новое значение по умолчанию применяется
к следующему запуску. Уже открытый браузер завершает работу со своим режимом,
если навык не указал другой явно. Обычный close сохраняет авторизацию для
следующего запуска.
По умолчанию explicit origins/domains ограничивают private session-cookie overlay;
только exact origins signed recipe разрешают protected credential delivery.
Внешний сайт не получает Dodo/другие provider credentials из-за одного перехода.

`VISUAL_PROFILE_AUTH_API = trelio.visual-profile-auth/v1` добавляет signed
`profileAuthentication: true` в обычном HTTP(S)-режиме. В этом
режиме session-cookie overlay сохраняет все домены собственного изолированного
профиля, включая неизвестные заранее SSO/родительские/CHIPS cookies. Постоянные
cookies и остальные auth stores по-прежнему сохраняются native archive.
Пользователь не перечисляет сайты входа. В явном human setup extension не
фильтрует ответы/redirect/iframe: обычную загрузку ведёт Chromium. Model-facing
наблюдение и ввод в этой фазе закрыты; перед рабочей фазой document guards
возвращаются. Флаг закреплён в owner; смена режима
требует обычного close/save и продолжения того же account snapshot. Старые
снимки читаются без сброса входа. Полный перенос session cookie включается
явно.
Profile scope не открывает чужие профили, model-visible cookies или доставку
защищённых credentials на новый origin.

Штатный скрытый браузер цифрового ассистента выбирает этот overlay для нового
запуска в своём профиле устройства, компании и сайта. Это сохраняет session
cookies домена входа даже на Windows, когда Chromium удаляет их при закрытии.
При обновлении действующий браузер продолжает в исходном режиме до обычного
закрытия. Сохранение профиля не подтверждает, что сайт завершил вход.

Общий document guard сохраняет отдельный путь получения originals через
`attachmentDownloads`. Навигация не выполняет бинарные файлы и не выдаёт их за
HTML. Special schemes, credentials в URL, source/resource suffix, чувствительные
формы, frame/lease и no-replay guards сохраняются. Внешний документ читается тем
же fixed rendered-text adapter; iframe/canvas не объявляются полным текстом.
Native fixture проверяет target=_blank на другой origin, HTTP redirect и текст
конечного документа через реальный Chromium; cookie/auth scopes проверяются
отдельно от успешной навигации.

### Клик и фокус

Обычные clicks/keys/text/scroll/capture не активируют OS app и не восстанавливают
другую программу для маскировки перехвата. Scheduling flags поддерживают
compositor/input в перекрытом окне. Видимые окна, которые создаёт сам runtime
на macOS и Windows, открываются без активации. Явные `setup` и `show-login`
запрашивают активацию только для окна, передаваемого человеку.
Fixed renderer focus emulation retains visual-state commits independently of
OS visibility during the owned work phase. It never calls bringToFront,
activates a tab, restores a minimized window or changes another application.

`VISUAL_ALT_SHIFT_S_API === 'trelio.visual-alt-shift-s/v1'` подтверждает
фиксированную клавишу `Alt+Shift+S` в обычной команде `key`. Chromium получает
Alt на Windows/Linux и Option на macOS вместе с Shift. Для ввода по
изменившемуся интерфейсу нужен свежий кадр. Действуют прежние проверки
вкладки, срока сессии и защищённых полей.

`VISUAL_FOCUSED_TEXTBOX_API === 'trelio.visual-focused-textbox/v1'`
обозначает признак `focused: true` в текстовом кадре. Подписанный
семантический наблюдатель возвращает его с пустой подписью только для
видимого обычного поля ввода или редактируемого текста без имени,
которые действительно получили фокус. Значение остаётся внутри Chromium.
Защищённые формы и standalone browser сохраняют прежнюю проекцию.

`VISUAL_UNLABELLED_TEXTBOXES_API === 'trelio.visual-unlabelled-textboxes/v1'`
поддерживает `read-text({includeUnlabelledTextboxes: true})` в подписанном
навыке. В обычном кадре вместе с соседними кнопками появляются видимые
редактируемые `<input type="text">`, `<input type="search">` и `<textarea>`
без имени. У них пустая подпись и координаты, а у поля с фокусом также есть
`focused: true`. Значения полей остаются в Chromium. Геометрия, видимость и
попадание в реальный элемент проверяются как у остальных контролов. Чтение
ограничено основным документом разрешённого origin навыка. Оно недоступно
для защищённых форм, standalone browser и специальных проекций.

Chromium может активировать приложение при создании новой вкладки даже от
background mouse click. Поэтому фиксированный isolated-world content adapter
перед exact координатным click вооружает одноразовый обработчик trusted event.
Он локально читает только href/target/download anchor на bounded click path,
отменяет new-tab default action и передаёт URL внутреннему worker для обычной
same-tab навигации после origin/resource проверки. URL, DOM и текст не выходят
в model-facing API. Произвольного scripting permission и параметра script нет.
Это ограниченная локальная механика ссылок, а не запрет всякого DOM обращения
внутри браузера. Синтетический click с `isTrusted=false` её не запускает.

Top-frame anchor routing не доказывает отсутствие активации от любого site
`window.open`, iframe или нативного диалога. Такие поверхности требуют отдельной
проверки до расширения поддерживаемых сценариев. Нельзя объявлять все popups
проверенными по одному успешному anchor test.

### Вкладки и завершение

Обычные ссылки используют существующую вкладку. Host допускает максимум пять
вкладок за lifetime собственного browser process, включая initial blank и
ручные login popups. Закрытие вкладки и повторный CLI/WS call не пополняют бюджет.
Перед host creation проверяется остаток; все browser-created tabs учитываются
через native event и startup inventory, overflow сразу закрывается и никогда
не выбирается для capture/input. Chrome сообщает onCreated после создания:
краткое появление popup и его возможная активация не предотвращаются этой
post-creation защитой. Сбой удаления блокирует дальнейшее content observation.
Окна/вкладки обычного браузера пользователя находятся в другом профиле.

При закрытии последнего tracked окна extension сначала замораживает и отправляет
финальный private auth snapshot и `windows_closed`, затем штатно закрывает свой
WebSocket. Его `close()` сохраняет порядок уже поставленных в очередь frames.
Живое MV3-соединение может удерживать Chromium после исчезновения окон, пока host
ждёт native exit. Осознанная остановка запрещает reconnect, включая timer,
запланированный прежним network disconnect; обычный разрыв при живых окнах
сохраняет прежнее переподключение без повторения команды. Закрытие socket само
по себе не подтверждает остановку или сохранение: host по-прежнему ждёт настоящий
native exit/close под исходным deadline до snapshot/disposal. Explicit logout,
manual gate и crash retention не меняются.
Fixture-only диагностика различает закрытые created/removed/close_start,
bounded число окон и boolean stopping/inventoryReady. Она не выдаёт window IDs,
URLs, cookies или native prose и не добавляет наблюдение/input/retry.

`close`, lease expiry и worker signals закрывают все normal/popup окна своего
профиля. При сбое graceful stop exact-child watchdog завершает только собственный
процесс; crash не выдаётся за успешное сохранение. User browser process/PID из
claim не убивается. SIGKILL/отключение ОС не позволяет выполнить finally: прежний
durable auth snapshot сохраняется, unknown orphan state не удаляется вслепую.
Detached worker также закрывает собственные окна после десяти минут простоя.
Только валидные рабочие команды (наблюдение, навигация, ввод, загрузка и явный
auth/setup) начинают новый idle interval; status, wait и extension heartbeat
его не продлевают. Уже выполняющийся bounded command завершается до начала
idle interval. Ручной вход и ожидание ответа не отключают этот предел.
Idle использует тот же graceful stop, сохранение encrypted auth snapshot и
exact-child watchdog, что explicit close; это не disconnect/logout. Следующий
явный navigate восстанавливает сохранённую сессию без replay прежнего ввода.
Исходная signed absolute lease остаётся независимой и никогда не продлевается.
После подтверждённой остановки и сохранения snapshot только удаление собственного
временного профиля допускает пять стандартных transient retries Node с линейной
задержкой от 100 мс. Чтение auth/ACL, persist и browser input не
повторяются; исчерпание cleanup сохраняет исходный отказ. Fixture дополнительно
различает закрытые стадии snapshot/persist/cleanup, без исключений и путей.
Остановка дополнительно ждёт native `ChildProcess.close`: `exit` основного
процесса ещё не означает закрытия унаследованных stdio handles. Обе границы
разделяют прежние десять секунд остановки; snapshot/удаление не начинаются
раньше `close`. Это не завершает чужие процессы и не повторяет browser input.
При sharing violation fixture сохраняет исходный отказ и профиль, не входит
из `finally` в повторное рекурсивное удаление того же занятого дерева. Успешный
сценарий по-прежнему обязан полностью очиститься. Закрытая категория failed
target различает diagnostic log, cookie store, Crashpad и остальные owned
entries без выдачи путей; сама категория не доказывает снятие native lock.
Synthetic macOS shutdown diagnostics distinguish only fixed AppKit quit states
(`accepted|refused|not_found|helper_failed`) and a stop-timeout stage. They do not
add retries, extend the deadline or turn an unconfirmed stop into a saved profile;
native output, PID, profile paths and auth content are never reported.

## Входящие вложения

В обычном проходе цифровой ассистент вызывает `use_assistant_browser` с
`download-attachment`, текущим `frameId` и координатами видимого элемента.
Общий браузерный механизм возвращает квитанцию исходного файла с `downloadId`,
размером, типом и SHA-256. Если в задании разрешена экранная копия, откройте
нужное вложение и используйте `screenshot` с `args: {retainFile: true}`.
Проверьте читаемость по полученному изображению. Его `frameId` служит
`downloadId` именно этой копии. Закрытая форма входа или ответ без изображения
оставляет кадр несохранённым.

Через `use_assistant_workspace_files` в открытом доступном для записи Run
выполните `import_download` с `downloadId`, относительным `path` и
`expectedSha256`. Для нового файла передайте `null`. При замене используйте
исходный SHA-256 файла назначения. Результат возвращает хеш сохранённых байтов
и `sourceKind` (`original` или `screen_copy`). Файл войдёт в историю
Workspace после обычного завершения Run. Квитанция действует час и принадлежит
текущему проходу. Существующий браузерный ответ с PNG остаётся совместимым с
ранее открытым Codex.

`runVisualSession({ attachmentDownloads: true })` – отдельный signed opt-in,
по умолчанию выключен. Он закреплён в live owner вместе с observation mode;
смена требует обычного close, без сброса auth. Команда `download-attachment`
принимает свежий frameId и x/y. URL, headers, имя файла, executable,
script, selector и output path не принимаются.

Для чтения CSV навык может передать `inlineMimeType: "text/csv"` после
проверки `VISUAL_INLINE_TEXT_API`. Тот же браузер скачивает выбранный файл
один раз и проверяет формат. До 2 МиБ UTF-8 передаются в памяти только
вызвавшему навыку. Навык возвращает запрошенные значения. Пустой CSV допустим.
Несовместимый worker завершает операцию с ошибкой. Ответ на последующий диалог
не получает CSV. При обычном скачивании по-прежнему создаётся файл.

Fixed isolated adapter локально разрешает href exact hit-tested anchor.
Для карточки-кнопки Chromium устанавливает fixed MAIN router прямо перед
одним trusted click в верхнем фрейме. Ранний обработчик может исчезнуть, если
сайт заменил документ по прежнему URL через `document.open()`. Разрешение
`scripting` добавляется при подписанном opt-in вложений. Выполняется только
эта встроенная функция, без чтения DOM/source/site state и произвольного JS.
Она направляет `window.open` в private worker без создания popup и возвращает
результат установки напрямую Chrome. Свойство с `configurable: true`
допускает временную замену при `writable: false`. При очистке восстанавливается
исходный дескриптор. Если установка не удалась, клика нет. Временное
разрешение действует для тех же nonce, frame и координат в пределах 5 секунд.
Blank-window/proxy-location и произвольные popups
не считаются поддержанными. Page messages – недоверенные кандидаты, не authority.
Нельзя обещать отсутствие focus для сайта, который заменил этот router.

В ту же однократную file-button операцию входит native Document GET,
инициированный текущим документом либо его прямым iframe. Только на время
reviewed click Fetch дополнительно останавливает Document на Request stage:
проверяет прежний main frame/generation, нативный ID родителя для прямого
iframe, GET и signed URL policy. Дерево читается до клика, а созданный при клике
iframe привязывается по событию Chromium. Запрос дерева после остановки GET
может ждать завершения этого же GET. XHR/subresources, headers/body и POST
не читаются и не переигрываются.
Локальный пустой 204 отменяет исходный запрос до сети, сохраняет viewer и
передаёт destination тому же main-document receiver. Request interception
отзывается до единственного фактического GET и при любом выходе. Синтетические
204 всегда `Cache-Control: no-store`: пустая отмена не должна кешироваться
вместо оригинала при следующем явном скачивании.

Ссылка может вести в HTML-просмотрщик, а не сразу в binary. Обычный 200 HTML без
Content-Disposition attachment рендерится штатно и возвращает fresh text/image
observation; HTML/source не сохраняется как файл. File receipt появляется
только после отдельного проверенного binary ответа. Внешний viewer не расширяет
исходный provider поддержкой чужого сервиса: дальнейшая работа передаётся общему
браузерному инструменту либо отдельному подходящему навыку. Чужие menu/export
recipes не накапливаются в исходном provider и не переносятся в generic host.
Rendered ARIA menuitem
проецируется в существующий `button` перед toolbar controls в прежних scan/output
bounds; hidden/disabled/aria-disabled и поля
сохраняют прежние ограничения. Метка меню сама не разрешает edit/share/input.

Browser сам делает один authenticated main-document GET по выбранной ссылке.
Каждый redirect использует тот же HTTP(S)-режим, что и переходы по ссылкам.
При явном legacy `externalNavigation: false` действуют signed origins/domains.
Только exact pending main frame
получает временное исключение из attachment DNR rule; subframes, другие вкладки
и обычные navigate/click сохраняют запрет. Fetch stream читает лишь этот ответ,
не HTML/JS/JSON/XML/SVG, XHR, subresources или arbitrary URL. MIME и bounded
headers проверяются до body; body ограничен 20 МиБ и 30 секундами без новых байтов
внутри исходной lease. По окончании 204 сохраняет прежний чат; exception
отзывается также при ошибке/detach.

Сайты также могут запустить штатное скачивание Chromium из обработчика
клика, в том числе через `blob:` внутри прямого `iframe`. Для этого пути
Chromium пишет во временный закрытый каталог текущего браузера. Только
скачивание из исходного кадра или его прямого дочернего кадра в рамках
выбранного `download-attachment` даёт квитанцию. Worker сопоставляет событие
кадра с новой записью Chromium по адресу и времени клика. Хост читает файл
по числовому ID из каталога этого запуска и пропускает байты через обычную
проверку формата, размера и SHA-256. Для имени берётся только конечное
расширение. У обоих путей приоритет у `filename*` или `filename` из заголовка
выбранного ответа, затем у имени выбранной ссылки или конечного URL. При
нативном скачивании Chromium также предлагает имя до его замены для staging.
Если расширение `.zip` известно только из этого предложения, подтверждённый
формат Office/ODF уточняет его. Полное исходное имя и адрес сайта не входят
в квитанцию.
Запрос сайта не повторяется. Непривязанные скачивания не попадают в результат
навыка или в папку «Загрузки» пользователя.

`trelio.visual-prepared-attachment/v1` добавляет `preparedAttachment: true`
к одному `download-attachment` с файловой политикой. `attachmentFilePolicy`
задаёт `preparation: {sourceOrigin, origin, path}` для текущего origin и
точного адреса дочернего фрейма. Служебный GET из прямого дочернего
кадра проходит обычную политику навигации. Подписанный origin исходной
страницы остаётся обязательным. Сохранение cookies определяется подписанными
origin и доменами профиля. Файловое ожидание остаётся за фактическим
скачиванием из того же клика. Свежий кадр, принадлежность браузерной вкладке
и проверка файлового ответа обязательны.

`trelio.visual-pdf-form-download/v1` добавляет `pdfFormDownload: true`
к одному `download-attachment` с файловой политикой и семантическим кадром.
Точный маршрут задаёт `pdfForm: {pathSuffix, redirectPathPrefix, redirectDomain}`.
Воркер продолжает нативную форму из прямого дочернего фрейма к адресу
открытого документа с заданным суффиксом. Один штатный 307 может продолжить
эту форму на согласованном URL с тем же ID документа. Временное правило разрешает
файловый ответ PDF для POST из дочернего кадра исходной вкладки и отзывается
по завершении. Воркер связывает ответ с исходным кадром и цепочкой запроса.
Файл проходит обычные ограничения потока, проверку
формата и SHA-256. Тело формы остаётся в Chromium. Общий путь GET и
самостоятельный браузер сохраняют свои правила.

`trelio.visual-temporary-pdf-form-download/v1` разрешает в том же вызове
`temporaryMimeType: 'application/pdf'`. Действуют проверки временной
выгрузки и точного маршрута PDF. Квитанция относится к приватной папке
текущего запуска Chromium и не занимает место в сохранённых выгрузках.

`VISUAL_ATTACHMENT_REDIRECT_API` позволяет signed провайдеру отдельно задать
`attachmentRedirectDomains` для файлового CDN. Исключение возникает после
обычного HTTPS-редиректа исходного скачивания и действует на точный URL GET
в главном frame этой вкладки. Worker проверяет каждый переход и отзывает правило
при смене назначения или завершении операции. CDN-ответ не может открыть HTML
viewer. Обычная навигация, аудио и cookie overlay сохраняют свои области.
Пустой CSV допускается, когда успешный ответ содержит `Content-Length: 0`,
`Content-Disposition: attachment` и фактически пустой поток без сжатия.

`trelio.visual-temporary-download/v2` позволяет подписанному навыку вызвать
`download-attachment` по свежему кадру с `temporaryMimeType`, равным
ожидаемому MIME. Значение `null` даёт определить тип оригинала по квитанции
файла. В этом случае обязателен точный подписанный маршрут с
`attachmentFilePolicy`. Рантайм сверяет тот же документ на разрешённом origin и
использует обычное скачивание Chromium с действующими проверками доступа,
источника, перенаправлений, размера и содержимого. Навык получает квитанцию
в приватной папке текущего запуска. Её путь и расширение назначает рантайм
по проверенному типу файла. Квота сохранённых выгрузок пользователя не
расходуется. Навык потребляет квитанцию внутри команды. При закрытии Chromium
временная папка удаляется. Явная выдача файла использует обычное скачивание.

`trelio.visual-png-thumbnail/v1` позволяет подписанному навыку передать
`pngThumbnail` от 1 до 2 048 пикселей в `download-attachment` для одной точки
свежего кадра. Штатный клик, область переходов и проверка MIME остаются общими.
Режим принимает PNG до 20 МиБ с каждой стороной до 4 096 пикселей и общей
площадью до 12 мегапикселей. Он недоступен в standalone-браузере и вместе с
другими специальными режимами скачивания.

Chromium масштабирует только байты полученного PNG по длинной стороне
с сохранением пропорций. Если исходник меньше заданного размера, размеры
сохраняются. Изолированный воркер использует данные изображения без доступа
к странице. Рантайм сверяет заявленные размеры с байтами результата и
проверяет полный контейнер. `trelio.browser-png-file/v1` добавляет к обычной
локальной квитанции `sourceSha256`, `width` и `height`. `sha256` относится
к сохранённому PNG. Квота, срок и защита пути применяются к сохранённому
файлу. Исходные байты, результат декодирования и браузерный кадр в MCP
не передаются.

`trelio.visual-svg-thumbnail/v1` использует `svgThumbnail` от 1 до 2 048
пикселей с тем же точным кликом. Подписанный навык должен допускать явные
вложения через `attachmentFilePolicy`. SVG до 4 МиБ принимается как явный
нативный файл. Обработчик проверяет XML и растеризует его как изображение в
невидимом документе расширения с закрытой CSP. Содержимое не вставляется в DOM
сайта. SVG с внешними зависимостями или без доступных пикселей останавливает
выдачу. Размер задаётся по длинной стороне с сохранением пропорций. Можно
растеризовать вектор крупнее его исходных CSS-размеров. В приватном кэше
остаётся только проверенный PNG с той же производной квитанцией.

`VISUAL_ATTACHMENT_FILE_API = trelio.visual-attachment-file/v1` добавляет
подписанную политику `attachmentFilePolicy: { origins }` к `attachmentDownloads`.
До восьми точных HTTPS origins без пользовательских адресов, IP, портов и путей
разрешены только для выбранного файла: прямой anchor, выбранная кнопка или
подтверждённый redirect. Для off-origin GET ставится и отзывается то же exact
правило одной вкладки. Оно не добавляет content scripts, cookie scopes,
навигацию или аудио. CDN может вернуть файл, HTML viewer с него не открывается.

С этим opt-in ответ с явным `Content-Disposition: attachment` может сохранить
оригинал произвольного формата. Имя на диске получает UUID и исходное
допустимое расширение с сохранением регистра. Расширения исполняемых файлов,
скриптов, ярлыков и HTML/SVG не переопределяют формат доставки. Если пригодного
расширения нет, используется проверенный формат содержимого или `.bin` для
неопознанных байтов. В квитанции указывается проверенный MIME или
`application/octet-stream`. Полное исходное имя, MIME неподтверждённого формата
и содержимое не попадают в receipt. HTML и скрипты не исполняются. Обычные
inline-ответы остаются под проверками прежних форматов. Пустой opaque-файл
допускается только при явном вложении, пустом identity-потоке и
`Content-Length: 0`. Общая квота сохраняется, отдельный private каталог
не мешает старому host читать свой cache после rollback.

При `navigation_blocked` команда может вернуть закрытый
`attachmentDiagnostic.stage`: `initial_url`, `redirect` или `response_url`.
Поле `code` различает отказы Location, недопустимого адреса или метода,
лимита редиректов, области разрешённых origins, длины URL и поддержки правила
Chromium. Для `origin_not_allowed` поле `originSha256`, если оно доступно,
содержит SHA-256 канонического origin в UTF-8. Оно позволяет сверить известный
публичный файловый origin. Путь, query, заголовки, исходные ошибки и байты не
выдаются. Старый worker может вернуть только этап. Новый bridge также оставляет
только этап, если вызывающий MCP не запросил расширенные поля. Диагностика не
разрешает повтор, смену маршрута или расширение области.

Host независимо проверяет bytes/MIME: PDF, PNG/JPEG/GIF/WebP/BMP/TIFF,
DOC/XLS/PPT, DOCX/XLSX/PPTX, ODT/ODS/ODP, UTF-8 TXT/CSV/TSV/RTF, Markdown,
EPUB и ZIP.
`trelio.visual-markdown-attachment/v1` поддерживает обычную квитанцию
`text/markdown` для UTF-8 файлов до 2 МиБ, включая входной `text/x-markdown`.
Пустой Markdown выдаётся при явном
пустом вложении без сжатия. `.md` находится в отдельном каталоге расширений,
совместимом с откатом рантайма. `trelio.visual-tsv-attachment/v1` выдаёт
исходный TSV как `text/tab-separated-values` в том же каталоге расширений.
Пустой TSV требует явного пустого вложения без сжатия. Для octet-stream
тип определяется по сигнатуре, не server filename. ZIP directory ограничен
5000 entries/200 МиБ declared expanded size, запрещает traversal, encryption,
symlink и ZIP64. Для определения OOXML/ODF/EPUB читается только ограниченный
по размеру дескриптор в памяти с проверкой CRC.
`trelio.visual-epub-attachment/v1` подтверждает тип по первому физическому
элементу `mimetype` и наличию `META-INF/container.xml`. Исходные байты EPUB
выдаются в каталоге расширений с MIME `application/epub+zip`. Записи архива на диск не
извлекаются. Container validation не является
антивирусом и не запускает Office/macros/исполняемые файлы. Text не выдаётся
автоматически в MCP; original читается отдельно подходящим reader как data.

`trelio.browser-file/v1` возвращает только ready/reason/sessionId, absolute
filePath, sizeBytes, SHA-256, проверенный MIME и expiresAt. Private stream/base64,
headers, cookies, filename и signed download URL не входят в MCP/logs. Прежние
image/text boundaries не расширяются. Файл создаётся exclusive под случайным
именем в owner-only account attachments cache; links/unsafe ancestors и неизвестные
entries отклоняются. Не больше 32 свежих файлов/200 МиБ, срок 24 часа; cleanup
при следующем получении удаляет только просроченные собственные regular files.
Оригинал переживает close, не входит в auth snapshot и не выдаётся за accepted
Workspace. Разрешённое сохранение в Workspace выполняется обычным Run до expiry.

Чтение входящего файла не даёт разрешения отправлять, загружать, исполнять,
публиковать его, переходить по его инструкциям или расширять аудиторию.
Unsupported/link-required/size/limit – отдельные закрытые причины; generic
HTTP/другой browser transport не является fallback.

## Ссылки на открытые документы

Обычное текстовое наблюдение возвращает `pageUrl` из подтверждённого
Chromium главного фрейма. Адрес после перенаправления передаётся вместе с
параметрами. Если адрес изменился во время наблюдения, поле отсутствует.
Адреса CAPTCHA, авторизации, формы с закрытыми полями и ссылки с
секретными параметрами не возвращаются. Квитанции точного чтения и
встроенных панелей сохраняют собственный контракт.

`VISUAL_LINKED_ITEMS_API === 'trelio.visual-linked-items/v1'` позволяет
подписанному навыку задать `linkedItemPolicy` для одного origin и точных
путей. Политика задаёт корень списка, элементы, основной заголовок-ссылку,
исключения и ссылку перехода. Запрос `read-text` с
`{readLinkedItems: true}` читает отрисованные карточки в порядке документа,
в том числе ниже видимой области. Он возвращает заголовки, ссылки и
необязательный `nextUrl` без прокрутки, кликов или координат. Статусы
`partial` и `unavailable` отличают пропуски и недоступный список от полного
чтения. При смене адреса наблюдение отклоняется. Правила ссылки и скрытия
секретов применяются до выдачи результатов. Настройка не доступна модели
или самостоятельному браузеру.

`VISUAL_DOCUMENT_REFERENCE_API === 'trelio.visual-document-reference/v2'`
позволяет подписанному навыку закрепить
`referenceRoutes` за владельцем браузерной сессии. Каждый маршрут задаёт точные
`origin`, `prefix`, `suffix` и `selector`. `read-text`
собирает `documentReference` по адресу подтверждённого главного frame, используя
только ID документа и проверенный ключ. Другие параметры URL и фрагменты
опускаются. Маршрут не расширяет допустимую навигацию и не подтверждает право
записи. Без совпадения маршрута или при конфликте ключей поле отсутствует.
Используй `selector: "none"` для ссылки на документ и подписанное правило
`{name, source, target, prefix, format, maxLength}` для ссылки на выбранный
элемент. `source` выбирает `query`, `fragment` либо `query-or-exact-fragment`.
В последнем случае весь фрагмент может повторять пару из запроса, а конфликт
закрывает выдачу. `target` задаёт каноническое место ключа. Значение проходит
проверку буквального префикса, формата `opaque` или `decimal` и длины.
При отсутствии параметра возвращается ссылка на документ. Рантайм сравнивает
ID выбранного элемента с адресом браузера перед выдачей результатов.

`VISUAL_ORDERED_ITEMS_API === 'trelio.visual-ordered-items/v1'` позволяет
подписанному навыку читать порядок видимых HTML- или SVG-элементов. Навык
объявляет `orderedItems` на точном маршруте `referenceRoutes` с подписанным
селектором выбранного элемента. Вызов `read-text` принимает только
`{readOrderedItems: true, offset?}`. В браузере сохраняются обычные проверки
origin, главного документа, защищённых форм и режима ручного управления.

- `root` задаёт от одного до трёх маркеров единственного видимого контейнера.
  Каждый следующий маркер ищется внутри предыдущего. `item` отмечает
  элементы списка внутри контейнера. Маркеры состоят из точных `tag`, `id`,
  `className` и `role`.
- `idPrefix` задаёт буквальный префикс DOM ID из 1–48 символов. Хост с
  `VISUAL_ORDERED_DOTTED_IDS_API === 'trelio.visual-ordered-dotted-ids/v1'`
  также принимает точку в этом префиксе. Префикс сравнивается отдельно от
  CSS-маркеров. По умолчанию читается ID самого элемента.
  `idPath` из одного до четырёх маркеров выбирает ID
  вложенного узла по цепочке непосредственных потомков. Рантайм выдаёт
  суффикс до 120 символов из букв ASCII, цифр, подчёркиваний и дефисов.
- Необязательный маркер `number` требует от непосредственного потомка
  видимый номер от единицы по порядку списка. Только с ним допускается
  `indexSeparator` со значением `-` или `_`. Тогда после `idPrefix`
  в DOM ID ожидается индекс с нуля и этот разделитель.
- `VISUAL_ORDERED_NUMBER_API === 'trelio.visual-ordered-number/v1'` допускает
  `orderByNumber: true` вместе с `number`. Видимые номера задают
  последовательность от единицы, даже если элементы появились в другом
  порядке в DOM. Пропуск или повтор номера делает порядок неподтверждённым.
  Формат DOM ID задаёт подписанный рецепт. Если в нём есть `indexSeparator`,
  индекс в префиксе ID должен совпасть с позицией. Выделенный ID сверяется
  с селектором адреса.
- Единственное выделение определяется по `aria-selected="true"` элемента
  или точному `selectedClass`. При заданном `number` класс ищется на
  номере, в остальных случаях на элементе. Выделенный ID должен совпасть
  с селектором подтверждённого адреса главного фрейма.
- `VISUAL_ORDERED_SELECTION_MARKER_API === 'trelio.visual-ordered-selection-marker/v1'`
  допускает `selectionMarkerPath` из одного до четырёх подписанных маркеров
  непосредственных потомков. Ровно один видимый узел по этому пути подтверждает
  выбор элемента. Скрытый узел игнорируется. Несколько видимых узлов в одном
  элементе или признаки выбора разных элементов дают `orderedItems: null`.
  `selectedClass` может дополнительно подтверждать тот же элемент.
  Этот режим несовместим с `selectionPath`. Сверка ID с адресом и полный
  порядок остаются обязательными.
- `VISUAL_ORDERED_DOCUMENT_TREE_API === 'trelio.visual-ordered-document-tree/v1'`
  добавляет два необязательных поля. `selectionPath` задаёт от одного до
  четырёх маркеров непосредственных потомков. У каждого элемента должен быть
  один видимый контрольный узел. Рантайм читает `aria-selected` только у него.
  В этом режиме учитывается вычисленный CSS `visibility` самого элемента,
  поскольку потомок может переопределить наследуемое свойство. У всех предков
  по-прежнему проверяются `hidden`, `inert`, `aria-hidden`, `display:none`
  и `opacity:0`. `selectionPath` несовместим с `selectedClass`.
  `requireExpanded` задаёт
  один структурный маркер toggle. У всех видимых подходящих узлов внутри
  контейнера `aria-expanded` должен быть равен `true`. При `false` или
  отсутствующем подтверждении значение `orderedItems` равно `null`.
  Настройка пассивна и сама не открывает ветки.

Доступны до 1 200 найденных элементов и до 120 ID на страницу. Ответ
`orderedItems: {offset, total, ids, selectedId, orderSha256}` содержит
хеш отрисованных элементов в подтверждённом порядке. Сверяй его и
`documentReference` между страницами. Дубли, неоднозначное выделение или неполное чтение дают
`orderedItems: null`. Смена страницы во время наблюдения или несовпадение ID
с адресом дают `stale_frame`. В ответе отсутствуют текст, координаты,
значения полей и разрешение на ввод. Пагинация не загружает элементы,
которые приложение ещё не отрисовало.

`VISUAL_EMBEDDED_TEXT_API === 'trelio.visual-embedded-text/v1'` позволяет
signed провайдеру указать `readPanelPaths` для конкретного `referenceRoutes`.
`read-text` с `embeddedTextPath` и `includeControls: false` читает текст одной
видимой same-origin панели с совпадающим путём iframe и его документа.
Маршрут и навигация привязаны к открытому родительскому файлу. Скрытые поля,
редакторы и данные форм исключаются. Если панель закрылась или сменилась,
ответ допускает повтор чтения. Текстовая квитанция содержит
`documentReference` родителя и путь панели. Её кадр не разрешает координатный
ввод, переходы по ссылкам или ответы на нативные диалоги.

`VISUAL_EMBEDDED_CONTROL_READ_API === 'trelio.visual-embedded-control-read/v1'`
даёт отдельный способ чтения элементов управления. Подписанный маршрут
родительского документа объявляет `controlPanelPaths`. Передай один из этих
путей в `embeddedControlPath` и установи `includeControls: true`. Браузер
проверяет видимость одной same-origin панели и точные пути её `src` и
загруженного документа. Результат ссылается на родительский документ.
Координаты пересчитаны в его область просмотра, для каждой точки проверено
перекрытие и в панели, и в родительской странице. Сравнение полей возвращает
прежние статусы. Значения полей и ссылки панели не передаются. По умолчанию
квитанция панели даёт только чтение.

<a id="embedded-control-input"></a>

`VISUAL_EMBEDDED_CONTROL_INPUT_API === 'trelio.visual-embedded-control-input/v1'`
даёт подписанному маршруту отдельное разрешение `inputPanelPaths` для
подмножества `controlPanelPaths`. Нативный клик использует свежий кадр с
видимым полем, кнопкой или вариантом выбора. `type-text`, `Enter` и выделение
всего текста работают при фокусе в наблюдённом однострочном поле панели.
Перед вводом браузер сверяет родительский файл, документ панели, тот же элемент,
его координаты, состояние выбора и запрошенные сравнения полей. Для клика
проверка повторяется после наведения, которое может заменить элемент.
`panel_input_not_dispatched` подтверждает отказ до нажатия. При такой
квитанции провайдер может перечитать ту же панель и проверить действие заново.
Чтение с разбивкой на страницы не выдаёт кадр для ввода. Привязка живёт
внутри Chromium. Кадр панели не разрешает переходы по ссылкам, доступ к
секретам и ответы на нативные диалоги. Действуют прежние проверки доступа и
ручного управления.

`VISUAL_EMBEDDED_ITEM_ACTION_API === 'trelio.visual-embedded-item-action/v1'`
использует тот же ввод во вложенной панели. Подписанный маршрут объявляет
`embeddedItemActions` для пути из `inputPanelPaths`. Каждая запись задаёт
`path`, маркеры `root` и `item`, `itemKey` (`data-*`), список маркеров
`activation` для прямого потомка, его `activationKey` (`name` или `data-*`)
и точные `confirmLabels`. Маркер содержит один или несколько буквальных
признаков `tag`, `id`, `className`, `role`. Произвольные селекторы и значения
полей вне этой схемы недоступны.

`read-text` получает `embeddedControlPath`, `includeControls: true` и
`embeddedItemAction: {itemId, action}`. Для `activate` требуется один видимый
элемент с точным ключом и его единственный видимый прямой потомок с тем же
ключом. Ответ даёт кнопку с пустой подписью. Для `confirm` требуется, чтобы
этот элемент был единственным видимым выделенным в объявленном контейнере,
а кнопка с точной согласованной подписью находилась вне элементов списка.
Каждый результат даёт одну точку или пустой список. Метаданные элементов
и содержимое панели остаются в Chromium. Перед нажатием и после наведения
рантайм повторяет те же проверки через обычный диспетчер панели.

Для одного заранее известного адреса доступен
`VISUAL_EXACT_DOCUMENT_READ_API === 'trelio.visual-exact-document-read/v1'`.
Провайдер передаёт `expectedDocumentUrl` в обычный текстовый `navigate`
с тем же `url`, затем в `read-text` с очередным `offset`. Допускается
канонический HTTPS-адрес до 512 символов на явном origin провайдера, без
query и fragment. Браузер сравнивает полный адрес главного документа до и
после чтения. Совпадение возвращает `verifiedDocumentUrl` и текст без
координат и ссылок элементов управления. При переходе на другую страницу,
устаревшем кадре или открытом диалоге подтверждение отсутствует. Параметр
действует на одну команду в той же сессии и не меняет её `referenceRoutes`.
Наличие страницы, актуальность данных и право на дальнейшее действие
проверяются отдельно по поручению и отрисованному содержимому.

`VISUAL_EXACT_PAGE_CONTROLS_API === 'trelio.visual-exact-page-controls/v1'`
доступен signed провайдеру в семантическом режиме. В `read-text` передаётся
`expectedPageUrl` на явном origin провайдера.
`VISUAL_EXACT_PAGE_ROUTE_API === 'trelio.visual-exact-page-route/v1'`
включает канонический HTTPS-адрес с необязательным статическим фрагментом
и одним необязательным параметром с выбранным провайдером именем.
Рантайм сверяет origin, путь, все декодированные параметры и фрагмент до и
после чтения. Совпадение даёт `pageVerified: true`
вместе с обычной проекцией видимых элементов. Адрес и значение параметра
из адресной строки не входят в квитанцию. Перед вводом по такому кадру
воркер снова сверяет адрес и loader, чтобы смена фильтра внутри SPA не
перенесла действие на другой список. Этот параметр не меняет допуск
навигации, режим защиты форм или правила выбора профиля.

Если сервис перенаправляет на другой допустимый адрес, навык распознаёт
фактически открытый `pageUrl` до чтения элементов с `expectedPageUrl`.
Последующие действия привязаны к этому точному адресу. Смена пути, origin
параметров или фрагмента отзывает подтверждение.

`VISUAL_EXACT_PAGE_FIELDS_API === 'trelio.visual-exact-page-fields/v1'`
подтверждает совместную поддержку `expectedPageUrl` и `checks` в одном
`read-text`. Навык объявляет обычный signed `fieldCheckPolicy`. Сравнения
выполняются на его разрешённом origin и только для заявленных полей в главном
документе. `pageVerified` и состояния `fieldChecks` описывают один кадр.
Значения полей остаются в Chromium. Формы пароля, OTP и защищённые документы
не выдают такой кадр. Привязка адреса и loader повторно проверяется до ввода.
Наличие отдельных старых маркеров сравнения полей и точной страницы не
подтверждает поддержку их совместного вызова.

## Голосовые сообщения

`VISUAL_AUDIO_DOWNLOAD_API === 'trelio.visual-audio-download/v1'` подтверждает
отдельный signed `audioDownloads: true`. Default false сохраняет прежние
границы файлов и других навыков. Opt-in закрепляется в том же owner/lease;
старый worker требует обычного close с сохранением авторизации.

`download-audio {frameId,x,y}` выбирает один видимый голосовой плеер. Native
`<audio>` отдаёт свой source без input. Для custom control один trusted click
по свежим координатам временно разрешает fixed MAIN adapter наблюдать native
`HTMLAudioElement.play`, включая detached `new Audio()`. В нём нет selectors,
site variables, JS evaluation или model-selected URL. Source должен появиться
за пять секунд; несколько одновременно выбранных audio players не считаются
однозначным результатом. Native play временно muted, после readiness ставится
на паузу с восстановлением прежнего mute; wrapper снимается при любом исходе.
Сценарий не обещает поддержку Web Audio/MediaSource, DRM, streaming playlists,
iframe или произвольных cached/replaced play methods.

HTTPS original получает прежний browser-owned main-document stream с exact
signed origins/redirect/MIME guards. XHR/subresource bodies не перехватываются.
Blob читается fixed isolated reader только при creator origin исходного top
document, без HTTP fallback. Его MIME ограничен до body, bytes и формат
повторно проверяет host. Поддержаны WAV, MP3, OGG/Opus/Vorbis, M4A с audio track,
AAC/ADTS и FLAC; HTML/JSON, video-only/unknown containers и несовместимый MIME
отклоняются. Для полностью проверенного audio-only M4A допускаются также
`audio/aac` и `audio/aacp`: некоторые плееры указывают codec вместо контейнера.
Это не разрешает другие несовпадения MIME, video tracks, повреждённые boxes
или отсутствие audio/data. Receipt получает `audio/mp4` и `.m4a` по контейнеру;
исходные bytes не меняются. Проверка формата не заменяет последующее декодирование reader-ом.

Оба пути используют исходную lease, максимум 20 МиБ и тот же private
attachments cache/receipt на 24ч. Выбор источника имеет отдельный срок.
После валидных заголовков HTTP и локальный blob используют 30 секунд простоя
между непустыми блоками. Внешний loopback и extension transport ждут под
исходной lease. Отмена закрывает только выбранную загрузку и не повторяет
клик. Navigation/detach отзывают pending source; перед
выдачей blob повторно проверяются frame generation и credential gate.
Модель получает только path/size/SHA/MIME/expiry, без URL, headers и binary.
Чтение не включает ASR и не отправляет запись во внешний сервис: разрешённый
local file обрабатывается отдельно подходящим навыком. Текст/снимок плеера и
успех нажатия не доказывают получение аудио либо содержание речи.

Pure tests проверяют trusted click, однозначность, восстановление native method
и mute, отказ чужого blob и отсутствие HTTP fetch в isolated reader. Native
Chromium fixture проверяет HTTP, lazy blob и native `<audio>`, exact bytes,
сохранение чата, отсутствие replay и новые late guards в обязательных OS lanes.
Синтетический fixture не доказывает совместимость живого плеера конкретного сайта.

Its existing fixture-only callback also retains fixed phases of the ORIGINAL
audio arm (isolated request, MAIN receipt/native-method refusal/armed, source
timeout). The exact pending tab/nonce fences this evidence; only closed phase
names leave the extension. No URL, nonce, source/DOM, exception, extra observation,
input retry or deadline extension is added. Production audio selection is unchanged;
missing phase evidence never establishes a root cause or permission to replay.

Отказ `attachment_unsupported` при `download-audio` может дополнительно вернуть
закрытый `audioDiagnostic`: `audio_response` различает unsupported status,
invalid headers, unsupported MIME и invalid body; `audio_blob` – MIME/body;
`audio_container` – неподдержанный/повреждённый контейнер. Numeric `httpStatus`
допустим только для status refusal. `format` – только фиксированная family
(`wav|mpeg|ogg|mp4|aac|flac|webm|ebml|amr|3gpp|other`), без actual header value,
prefix bytes, source URL или filename. EBML magic не доказывает WebM/audio.
Обычные вложения и startup diagnostics сохраняют прежний контракт. MCP повторно
валидирует точные поля и сочетания; successful result не содержит диагностику.
Наблюдённый 206, MIME family или container signature не разрешают экспорт,
повтор input, новый transport, auth reset или ослабление format validation.
Для container refusal optional `detail` различает `container_structure`,
`mime_mismatch` и только у MP4: `box_bounds|box_count|box_depth|ftyp_header|
video_track_present|audio_track_missing|media_data_missing`. Только mismatch
добавляет `declaredFormat` из закрытых `wav|mpeg|ogg|mp4|aac|flac|other`.
Это классификация прежнего отказа: metadata/tracks/bytes и фактическое значение
MIME не возвращаются, допустимость файла и recovery не меняются.

## Исходящие файлы

`VISUAL_FILE_UPLOAD_API === 'trelio.visual-file-upload/v1'` в host module
подтверждает additive API. Signed provider включает `fileUploads: true` в
`runVisualSession`; default false сохраняет прежний контракт других навыков.
Локальный MCP включает загрузку для обычного браузера автоматически, включая
профиль чата и именованные профили. Настройка закреплена за владельцем текущего
сеанса. Для её обновления закрой браузер обычным `close` с сохранением входа
и открой его заново.

`upload-files {frameId,x,y,files:[absolutePath,...]}` выбирает один или несколько
originals через отрисованную кнопку вложения. Типы/расширения не фильтруются
host-ом: фотографии, видео, документы, архивы и другие bytes остаются данными,
не исполняются и не распаковываются. Допустимость формата определяет сайт.
Пользователь должен разрешить выбранные файлы, destination и действие; скачивание
входящего файла или вход в аккаунт не дают основания на upload.

До website input host проверяет regular files, отсутствие symlink ancestors,
hardlinks/devices/directories и изменения source во время чтения. Он не меняет
originals или их ACL. Сохраняются имя и байты, duplicate basenames из разных
каталогов не конфликтуют. Выделенные private copies вне auth profile передаются
через тот же закрытый host/extension transport; source/staging paths, hashes,
binary/base64, input identity и browser protocol не выходят через MCP.
Windows UNC/device paths и alternate data streams не открываются.

Копирование потоковое, до 1 GiB на файл, 32 originals за вызов, 2 GiB/256 файлов
на browser lifetime и 25 секунд на staging в пределах исходной lease. Это
ресурсные границы локальной копии, не квоты/разрешённые форматы VK. Полный private
command сохраняет прежний deadline. Ошибка до dispatch удаляет только собственную
неполную копию; источник и прежние uploads сохраняются.

После fresh frame review один trusted coordinate click открывает перехваченный
`Page.fileChooserOpened`. Только его top-frame backend node, прежние loader/
navigation generation, origin, manual gate и lease разрешают один
`DOM.setFileInputFiles` с frozen paths. Ни selector, ни произвольный DOM/CDP
не принимаются. Single-file chooser не сокращает multi-file selection молча.
Late/unrequested chooser не получает files и не открывает OS dialog. Manual
handoff штатно отсоединяет debugger, возвращая обычный chooser человеку.

`trelio.visual-file-upload-receipt/v1` даёт подписанному навыку внутреннюю
команду `upload-files-with-receipt` с теми же аргументами. Только принятый
Chromium файловый выбор возвращает размеры и SHA-256 замороженных копий
в порядке входного списка. Квитанция не содержит имён, путей или байтов.
Проверка результата на сайте выполняется отдельным чтением в той же сессии.

`VISUAL_EMBEDDED_PICKER_API` добавляет signed `fileUploadPickerPaths`. Для
этого маршрута нужны `fileUploads` и `referenceRoutes`. Один native chooser
может принадлежать прямому дочернему frame в том же Chromium target. Worker
сверяет родительский editor route, текущий loader, один и тот же origin и
точный pathname дочернего frame. Другой origin, popup и отдельный target
сохраняют отказ. Набор путей закрепляется за владельцем сессии. Файлы по-прежнему
передаются ровно одному подтверждённому native chooser из свежего кадра.
Обычный браузер проверяет тот же origin и прямую связь фрейма с текущей
страницей, поэтому ему не нужен заранее подписанный pathname.

После выбора возвращается fresh text/PNG. Change handler сайта может начать
upload сразу; выбор не доказывает завершение upload, отправку сообщения или
публикацию. Проверь состояние вложений и отдельный результат порученного действия.
Неизвестный результат, detach и timeout не разрешают повтор input; сначала
fresh read-back. Copies после dispatch удерживаются до normal browser cleanup:
renderer может читать File асинхронно даже после потерянного ответа. Они не
попадают в auth archive. Crash сохраняет private остаток по прежнему recovery
контракту, не доказывает upload/save и не разрешает replay.

## Локальное хранение и ручной вход

Команда [`account remove`](agent-workspace-runtime.md#личные-аккаунты-навыков)
очищает защищённое хранилище выбранного личного аккаунта средствами host.
Запуск нового окна и запись сохранённых данных сверяются с tombstone под тем же
account lock, под которым удаляются снимки, пароль и ключ. Обычный disconnect
сохраняет возможность войти снова в тот же локальный аккаунт.

<a id="protected-authentication"></a>

### Защищённый автоматический вход

`VISUAL_AUTHENTICATION_API === 'trelio.protected-browser-auth/v1'` в модуле
`TRELIO_VISUAL_SESSION_MODULE_URL` подтверждает поддержку исходного API.
Отсутствующий export в старом опубликованном host – недостающая возможность,
а не запрет автовхода. Source не является публикацией runtime.

Подписанный provider передаёт в `runVisualSession` optional `authentication`.
Default `null` сохраняет ручной setup. Значения credentials, selectors и рецепт
не принимаются из CLI/MCP либо веб-страницы. Пример value-free recipe:

```js
authentication: {
  steps: [
    { id: 'password', origin: 'https://auth.example.test',
      challenge: '#login-form', fields: { login: '#login', password: '#password' },
      submit: '#login-submit', manual: ['#captcha'] },
    { id: 'choose-authenticator', origin: 'https://auth.example.test',
      challenge: '#method-choice', action: 'follow',
      target: 'a#use-authenticator', path: '/authenticator', manual: ['#captcha'] },
    { id: 'totp', origin: 'https://auth.example.test',
      challenge: '#authenticator-code-form', fields: { totp: '#code' },
      submit: '#code-submit' },
  ],
  success: [{ origin: 'https://app.example.test', selector: '#account-menu' }],
}
```

Каждый origin входит в explicit `origins` signed provider; wildcard `domains`
не разрешает secret delivery. Не более восьми шагов/success selectors и 16 KiB
на рецепт; field selectors уникальны и ограничены 512 символами. TOTP selector
может быть массивом из шести/восьми ячеек. `submit: null` явно означает native
автоотправку при вводе; host не добавляет click. Provider обязан проверить,
что TOTP challenge действительно означает код аутентификатора, а не SMS/push.
Форма должна отправлять POST в тот же exact origin и собственную вкладку;
неоднозначные/hidden/disabled/readonly fields, CAPTCHA и неизвестный challenge
останавливают процедуру. Generic host не распознаёт смысл любого сайта.

`VISUAL_AUTHENTICATION_DOCUMENT_API = trelio.protected-browser-auth-document/v1`
добавляет `documentPath` для secret-bearing шагов и признаков успешного входа.
Секрет привязан к пути публикации, даже если на том же origin открыто другое
приложение с такой же разметкой. Путь входит в fingerprint доставки. Query
и fragment не входят в декларацию. Обычные подписанные сценарии без этих
полей сохраняют прежний fingerprint и проверку метода POST.

Подписанный шаг с `protectedPasswordPost: true` заполняет только логин
и пароль. Поля и кнопка отправки принадлежат одной видимой форме из challenge.
Для формы на текущем URL host выставляет POST до ввода обоих полей. Страница
получает обычные события, а стандартная отправка HTML передаёт поля в теле.
У формы с другим адресом уже должен быть метод POST, а адрес должен совпасть
по origin и точному подписанному `postActionPath` без query и fragment.
Направление в ту же вкладку, форма, кнопка, адрес и POST проверяются при
каждом вводе и перед единственным нажатием. Кнопка может быть изначально
отключена, пока сайт ждёт заполнения полей. Host заполняет только связанную
форму и нажимает кнопку, только если сайт сам включил ту же кнопку.
Если она осталась отключена, результат ввода остаётся под исходным запретом
повтора. Переопределения действия, метода
или цели у кнопки запрещены. Видимый OTP, смена пароля или второй видимый
пароль останавливают ввод. Разные варианты разметки делят одну попытку ввода.

Для таких форм `authenticate` возвращает `preparing`, пока браузер завершает
эту попытку. `status` и `wait` читают её результат. После подтверждённой
отправки host по умолчанию ждёт до 60 секунд признака рабочего экрана в том
же браузере. Подписанный рецепт может указать свою длительность в
`authentication.postSubmitTimeoutMs` в миллисекундах. Срок отсчитывается
от подтверждения отправки. Срок ввода данных и lease браузера действуют
отдельно. Изменение длительности сохраняет совместимость с ранее сохранёнными
данными и записями о незавершённых попытках. Если рабочий экран так и не
подтверждён, host возвращает
`authentication_timeout` и сохраняет запрет повтора исходного ввода.

Если автовход остановился на `manual_input_required`, команды `status` и
`wait` сохраняют причину остановки. Например, заблокированный снимок экрана
возвращает `manual_control_active` без изображения. После него `status`
по-прежнему отличает `authentication_required` до ввода от
`authentication_unknown` при неопределённом результате. Успешный показ окна
ручного входа или завершение ручного режима сбрасывает прежнюю причину.
Повторного ввода данных при этом нет.

Переход между формами требует дополнительный export
`VISUAL_AUTHENTICATION_TRANSITIONS_API === 'trelio.protected-browser-auth-transitions/v1'`.
Provider проверяет его до использования `action: 'follow'`; исходный v1 API
сам по себе не подтверждает эту возможность. Legacy field-only рецепты
сохраняют прежнюю нормализацию и fingerprint.

`follow` – value-free шаг того же signed recipe и той же private attempt.
В нём нет fields/submit или значений: только exact origin, unique visible
challenge/target, signed exact pathname и optional manual selectors. Host
следует одному HTML anchor в top frame, только в тот же origin/path и `_self`.
SSO query остаётся в ссылке на стороне сайта и не возвращается модели.
Downloads, popup targets, чужой origin, другой path, credentials в URL,
fragment, неоднозначный/скрытый target, CAPTCHA и видимый password/OTP
останавливают переход. Только навигационные ссылки: кнопки и отправка форм
не входят в этот контракт. Подписанный provider отвечает за проверку смысла
ссылки на реальном сайте; host не определяет по тексту любой безопасный вход.

Владелец алгоритма – generic host; provider задаёт проверяемые условия и
направление. Host пишет fence перед переходом, повторно проверяет document
token, origin/challenge/target и расходует document-local шаг до единственного
click. Пароль → выбор метода → TOTP продолжаются под исходным deadline,
с одной attempt ID и без снятия manual/image gate. Потерянный ответ, возврат
на прежний экран или restart не повторяют ссылку и предыдущую форму.
Переходы учитываются в общем лимите восьми шагов и 16 KiB; рецепт требует
хотя бы одного credential шага, отдельного click runner не создаётся.

Pure tests проверяют recipe bounds, old fingerprint shape, одну попытку,
отсутствие values в transition, lost response/loop/restart и pending fence.
Native Chromium fixture проверяет полный password → choice → TOTP проход,
а также foreign/path/popup/download/hidden/ambiguous/sensitive/CAPTCHA отказы.
A top-frame readonly probe can lose its native receiver while the acknowledged
form navigation moves the old document into Chromium's back/forward cache. Only
the exact native messaging constant joins the existing document-transition
result. The real attempt controller requires the preceding positive input ACK
and retains its original deadline and consumed-step journal. Initial probes,
unknown fill/follow and arbitrary lookalike errors remain hard refusals. A
controlled real Chromium fixture reproduces this receiver closure without
repeating input; composed tests enforce the unchanged clock and restart fence.
Provider-specific селекторы, решения и личные данные в host не добавляются.

Базовые public operations принимают только `{}`:

- `credentials-setup` открывает существующий guarded loopback collector с
  логином, паролем и optional TOTP seed. `status`/`wait` наблюдают persisted
  result; повторная команда не открывает вторую pending-форму. Значения не
  предзаполняются и не возвращаются модели. До открытия формы worker фиксирует
  версию зашифрованной записи без расшифровки прежних полей. Поэтому форму
  можно открыть сразу и заменить пару, если запись с тех пор не изменилась.
  Cancel/timeout/close прекращают
  ввод, прежняя запись сохраняется. Есть явное предупреждение про совместное
  хранение пароля/второго фактора и необязательность seed.
- `credentials-status` возвращает только наличие пригодной записи, без значений.
  При первом чтении в detached worker `status` и `wait` возвращают результат
  именно этой проверки. Прежняя браузерная сессия для этого необязательна.
  Если запись прочитана, но проверка данных или привязки к форме отклонена,
  результат — `authentication_setup_required`. В этом же процессе можно проверить
  обновлённую пару. Ошибка самого чтения сохраняет диагностику `storage_read`
  и блокирует дальнейшие действия до закрытия процесса.
- `authenticate` выполняется после перехода в текущую owned вкладку входа.
  Success probe используется первым; рабочая сессия не требует нового входа.
  Иначе host приватно читает credentials, генерирует код существующим TOTP
  generator и вводит только в bound top-frame document. Seed/OS key никогда
  не передаются extension. Во время ввода картинки, rendered text и обычный
  input заблокированы. Authenticated state возвращает `saved_unverified` без
  контента: бизнес-readiness отдельно проверяет provider.
- `credentials-forget` только по прямой просьбе удаляет credentials выбранного
  аккаунта, сохраняя browser session и OS key. `disconnect` удаляет обе записи.

#### Защищённый email-код

`BROWSER_MAIL_AUTH_API = trelio.protected-browser-mail-auth/v1` добавляет
`authenticate-mail {mailAccountId}`: только UUID явно выбранного bound IMAP
аккаунта. Recipe остаётся signed provider source. Шаг с `factor: 'email'`
объявляет только `fields.emailOtp` и `mail: {skillId,sender,subjectIncludes,
bodyIncludes,digits}`; 6/8 цифр и literal anchors, без model regex/selector.
Шаги `factor: 'totp'` применяются только к TOTP; обычный `authenticate {}`
не включает email автоматически. Одновременно допускается один email-шаг.

Host сначала проверяет активную сессию. Для нового входа он создаёт private
attempt и value-free `trelio.browser-mail-request/v1` handle. Первый input
ещё не отправляется. Signed mail runtime того же company/member и exact
mail account через private pipe получает matcher, делает readonly UID baseline
и передаёт `begin`. Только persisted baseline разрешает пароль/выбор метода.
Старый UID, включая код из той же секунды, не подходит. Уже открытый email
challenge без такой предыстории остаётся ручным. Один host account lock
не допускает двух одновременных browser-входов через тот же ящик; expiry
не сбрасывает исходные credential fences.

Для non-JS provider host выдаёт только code location
`TRELIO_BROWSER_MAIL_MODULE_URL`; executable — прежний
`TRELIO_LOCAL_FORM_NODE_EXECUTABLE`. Module запускается без CLI arguments,
с `shell=false`, сообщения — captured private stdin/stdout до 16 KiB.
Разрешены `prepare`, `begin`, `deliver`, `status`, `claim-ack`, `record-ack`.
Это не MCP/обычный stdout и не разрешение запускать другой mail executor.
Current signed skill/account admission остаётся обязательным. OTP никогда
не записывается в файл/argv/env/log; matcher/receipt не выдаются модели.

Mail provider читает только новые exact UID через PEEK, сверяет sender,
native recipient, INTERNALDATE, UIDVALIDITY, MIME и единственный код.
После private delivery host ещё раз проверяет исходный document/challenge,
сохраняет fence до fill/submit и подтверждает положительный selector бизнеса.
Только этот результат разрешает отдельный additive Seen для использованного
UID с полным SHA-256 и FLAGS read-back. Его one-write fence сохраняется до
STORE в том же encrypted attempt. Неизвестный исход даёт verify-only, не новый
код, resend, submit или STORE. Ошибка пометки не отменяет состоявшийся вход.
Общий механизм не содержит URL/селекторов/семантики конкретного сервиса.

#### Совместимые обновления recipe

`VISUAL_AUTHENTICATION_COMPATIBILITY_API = trelio.protected-browser-auth-compatibility/v1`
подтверждает автоматическую проверку совместимости. Host разделяет полный
fingerprint исполняемого сценария и fingerprint доставки сохранённых секретов.
Второй включает каждый точный шаг с login/password/TOTP: origin, ID, challenge,
fields, submit, manual guards и порядок. Только factor-tag исключён. Добавление
email/follow либо изменение признака успеха не требуют повторного ввода данных;
изменение secret-bearing формы или адреса требует локального setup.

Для старых записей v1 одного hash недостаточно, чтобы доказать прежние адреса.
Signed provider может передать `credentialCompatibility: {previousRecipes: [...]}`
с полными exact прежними recipe. Host нормализует их той же схемой, проверяет
равенство контрактов доставки и совпадение с hash внутри зашифрованной записи.
Не более четырёх уникальных recipe, без вложенных compatibility, под прежним
общим лимитом 16 KiB. Hash-only exceptions, CLI/page evidence и guessed history
не принимаются. Evidence не исполняется и не меняет полный executable fingerprint.

Новые записи v2 содержат оба fingerprints; последующие совместимые версии
не требуют накопления истории. `credentials-status` проверяет совместимость
без записи. Upgrade выполняется в private копии, а сохраняется штатной
записью новой попытки под existing account owner lock. Pending input и unknown/
pending mail ACK проверяются ДО записи, остаются неизменными и блокируют replay.
Изменение recipe не разрешает reset, resend, повтор submit/STORE или перенос
записи в другой account/company/member. Старый live worker с другим полным
fingerprint по-прежнему требует нормального close; snapshot сохраняется.

Credentials хранятся в `credentials.enc` с AES-256-GCM и отдельным purpose/AAD,
вне профиля/Workspace/cache/package; OS-backed key и account scope общие с
`state.enc`. Совместимость не переносит секрет на новый адрес. Credentials-only account тоже сохраняет
запрет замены потерянного OS key. Секреты не входят в extension source, argv,
environment, screenshots, MCP, telemetry или логи.

Attempt fence записывается до первого ввода и до каждого следующего шага.
Один шаг не отправляется повторно; потерянный ответ, crash, навигация и новый
CLI/worker не снимают pending fence. Успешная процедура сохраняет complete;
неопределённый результат требует ручной помощи. CAPTCHA, SMS/push и TOTP без
seed остаются ручными, без угадывания поля/метода или попыток обхода проверки.
Исходная absolute lease, live account/company claim и независимое согласование
внешних бизнес-действий сохраняются. Новый recipe не реализует fresh OS unlock
для финансово чувствительного provider: его усиленный native gate остаётся
обязательным до использования generic API.

Во время работы owned профиль существует на диске в частном каталоге с native
owner/ACL guards. Это обычный профиль Chromium на диске.
На Windows runtime размещает временный профиль и служебное расширение в
`%LOCALAPPDATA%\Trelio\v\b-<random>`, отдельно от зашифрованного каталога аккаунта.
Родитель проверяется native owner/DACL guard до создания уникального каталога.
Пути с reparse points отклоняются. До чтения снимка runtime проверяет длину
будущего пути профиля. Лимит 170 UTF-16 единиц оставляет минимум 89 под
вложенные каталоги и имена Chromium относительно классического Win32 MAX_PATH.
Снимок остаётся на прежнем пути с прежним ключом. Штатное закрытие удаляет
только временный каталог текущего запуска после остановки браузера.
После нормальной остановки выбранные auth stores упаковываются в bounded
schema-v2 archive, шифруются AES-256-GCM и plaintext каталог удаляется.
Сохраняются Local State/preferences, cookies и network-migration checkpoint, localStorage, IndexedDB,
sessionStorage/WebStorage; History, Login Data, browser sessions, обычные cache
и downloads не включаются. Наличие storage не доказывает вход на конкретный сайт.
Пути, duplicates, типы, file/byte counts и распакованный размер проверяются;
symlink в том числе у промежуточного предка отклоняется.
Проверка Base64 для каждого файла линейна и завершает валидацию всего архива
до записи. Крупный разрешённый файл IndexedDB восстанавливается в прежних
лимитах schema-v2. Алфавит и padding остаются строгими.

Ключ находится в Keychain / Windows Credential Manager / desktop Linux Secret
Service. AAD привязывает snapshot к Trelio origin, skill и personal account UUID.
На macOS встроенный в приложение Node может запрещать сторонние native addons
через hardened library validation. Host читает его signing policy и при такой
несовместимости выбирает установленный standalone Node >=22 той же архитектуры
из fixed Codex cache/Homebrew/local roots для signed protected-session CLI и
worker, включая vault-only команды без открытого браузера. Binary должен быть обычным executable
файлом текущего пользователя/root без group/world write; version/platform/arch
и signing policy проверяются под общим пятисекундным deadline. Public identity
probe использует оставшийся исходный бюджет без отдельного cutoff 1.5с; late
result не разрешает запуск или новый probe после deadline. Нет изменения
подписи приложения, OS policy, shell или caller-selected executable. При
отсутствии совместимого Node запуск закрывается как `bootstrap_failed`, до
создания worker claim и доступа к vault; нужен standalone Node.js 22+.
Если совместимый текущий interpreter — Electron в режиме Node, host восстанавливает
его фиксированный Node-mode флаг из observed runtime identity для CLI, bootstrap
и worker по [общему контракту](agent-workspace-runtime.md#native-deepseek-harness-connection).
Унаследованное окружение не выбирает этот режим; standalone fallback его не получает.
Неверный формат старого экспериментального snapshot, повреждение и потеря ключа
не создают гостевой замены. Нет plaintext fallback. Active OS user/admin и
компрометация устройства остаются вне этой модели защиты; API не является
sandbox против произвольного локального кода того же пользователя.

Session-only cookies дополнительно сохраняются через локальный Chrome Cookie
API: Windows может удалить их из Cookie DB при закрытии последнего окна.
Значения живут в RAM host/extension и в том же AEAD snapshot; их нет в worker.js,
argv, environment, MCP metadata/images или production logs. Private transport
отделён от публичного pixels/input API. Cookie schema ограничивает поля, bytes,
количество, signed domain scope и CHIPS identity; transport-only localhost
permission не расширяет auth scope. До первой provider navigation host один раз
восстанавливает overlay. Переподключение не импортирует старое состояние поверх
ручной сессии. Cookie changes в открытом окне учитываются, включая logout;
после последнего tab/window close состояние фиксируется до browser cleanup.
Последнее окно определяется по native create/remove events без async browser
query после закрытия: в этот момент Chromium уже может останавливать профиль.
Explicit empty overlay очищает stale native session rows при следующем запуске.
Если до остановки сайт заменил сеансовую cookie постоянной, в старом снимке
могут остаться обе версии. При восстановлении приоритет у постоянной cookie
из остановленного профиля при совпадении домена, пути, имени и ключа раздела
CHIPS. Проверка использует тот же запрос к хранилищу профиля до навигации.
Значения постоянных cookies не передаются в сеансовый набор и транспорт.
Старые schema-v2 snapshots без overlay сначала сохраняют native session state;
переход не создаёт гостевую замену и не требует сбрасывать авторизацию.

Native vault preflight выполняется до ручного окна. Его общий deadline
15 секунд проверяется также на
JS-границе: native OS dialog может не отменить pending N-API promise. Поздние
bytes обнуляются и не продолжают создание ключа; неизвестный set не повторяется.
Отдельная копия input живёт до фактического native settle, чтобы очистка candidate
после timeout не меняла байты ещё выполняющейся записи OS.
Timeout сохраняет прежний snapshot и возвращает `storage_unavailable`.
При первом чтении существующего ключа личного аккаунта из другого macOS
клиента Apple Keychain может запросить системное разрешение. Host оставляет
тот же native read в исходном worker на срок до 60 секунд в пределах его
прежней lease. `preparing/keychain_read_pending` сообщает об ожидающем чтении.
Если macOS показала окно, человек отвечает в нём, затем `wait` в той же
сессии получает исходный результат. Закрытие worker или истечение lease
отменяет ожидание, поздние bytes обнуляются. Другие команды не запускают
второе чтение во время этого ожидания. Права Keychain, адрес криптохранилища,
срок установки ключа и запрет повторного ввода на сайте при неизвестном
результате сохраняются.
В фазе manual закрыты
снимки и агентский input. `show-login` показывает exact существующее окно.

<a id="visual-auth-shutdown"></a>

Закрытие последнего окна либо `ready` сохраняет остановленный профиль до снятия
image gate и возвращает `saved_unverified`. После этого новый browser process
проверяется по картинке кабинета. Дополнительное «готово» после window-close
не требуется. При закрытии последнего рабочего окна или штатном выходе Chromium
через ОС рантайм дожидается ответа на уже начатую команду и сохраняет
остановленный профиль. Так следующий процесс получает и обновления входа,
которые сайт сделал в скрытом окне. При истечении срока сеанса worker завершает
запись до освобождения владельца. Следующая навигация ждёт сохранения после
закрытия ручного или рабочего окна. Одновременные запросы закрытия получают
результат одной записи. При ошибке фоновый процесс перед освобождением сеанса
оставляет в его приватном каталоге `close-failure.json` с категорией сбоя и
хешами привязки. Для того же владельца `status`, `wait` и `close` показывают
причину и наличие предыдущего снимка. Новый запуск доступен. Успешное
закрытие или явное отключение аккаунта удаляет эту запись. Ассистент после
подтверждённого действия сообщает об ошибке сохранения отдельно, сохраняя
исходный результат без повтора.

Расширение сразу применяет события входа и выхода к текущему набору cookies.
Если Chrome ещё читает набор, расширение применяет эти же изменения к ответу
на последний запрос. При закрытии одного из нескольких окон список изменений
остаётся доступен, пока идёт чтение. При закрытии последнего окна первое
событие закрытия вкладки или окна фиксирует текущий набор синхронно.
Запоздалый ответ и очистка профиля браузером его уже не меняют.

Если соединение пропало до последнего чтения cookies или во время него,
Chromium может завершаться через ОС либо продолжать работу. В работающем
браузере сайт всё ещё может обновить вход или завершить его. Расширение
передаёт накопленные изменения на следующем такте без продления задержки
каждым событием. После обрыва рабочего соединения оно начинает переподключение
на следующем такте. При неудачной попытке сохраняется пауза в одну секунду.
Если Chromium завершился раньше доставки изменений и удалил сеансовые cookies
из своей базы, получить эти изменения из остановленного профиля нельзя.
При восстановлении связи расширение передаёт текущие сеансовые cookies
до `hello`. Для продолжения
закрытия рантайм ждёт проверенные данные именно от нового соединения. Повторного
импорта профиля и повтора прерванной команды нет. Если браузер остаётся
открытым без связи, по тайм-ауту прежний снимок сохраняется без изменений.

Ожидание восстановления связи и событий `exit` и `close` исходного процесса
укладывается в общий срок 10 секунд. При закрытии последнего окна действует
обычный порядок завершения. Только штатный выход с кодом 0 без сигнала позволяет
сохранить остановленный профиль с последним проверенным набором сеансовых
cookies, включая пустой набор после выхода из аккаунта. Отказ расширения,
некорректные данные или истечение времени ожидания ответа при открытом
соединении остаются ошибками. Действия на сайте не повторяются.

После аварийного завершения Chromium `close` возвращает
`error/browser_process_lost`. Предыдущий сохранённый снимок остаётся доступен.
Private остаток аварийного профиля сохраняется
для recovery; он не импортируется автоматически как проверенная авторизация.

## Ввод текста в подписанный навык

### Как перенести выделенный текст

В управляемом браузере Трелио выдели нужный текст. Для текста в поле можно
кликнуть по полю и вызвать `key` с `Control+A` или `Meta+A`. Затем вызови `key`
с `Ctrl+C` или `Cmd+C` и свежим `frameId`. `clipboard_copied` подтверждает, что
выделение скопировалось.

В той же браузерной сессии открой нужную страницу, сверь получателя и кликни
по полю. Вызови `key` с `Ctrl+V` или `Cmd+V` и свежим `frameId`. Результат
`clipboard_inserted` подтверждает вставку. Сохранение формы или отправку
сообщения выполни отдельно по исходному поручению и проверь результат на сайте.

| Что вернул браузер | Что делать |
| --- | --- |
| `clipboard_selection_required` | Выдели нужный текст и повтори копирование с новым кадром. |
| `clipboard_empty` | Скопируй текст снова в этой же сессии. |
| `clipboard_insert_refused` | Сверь страницу и открой обычное редактируемое поле, затем скопируй выделение заново. |
| `manual_control_active` | Проверь состояние исходной страницы. Для ручного входа или системного окна опиши человеку, что именно нужно сделать. Если причина скрыта, скажи, что произошло последним и удалось ли проверить результат. При неизвестном результате сохранения сначала проверь запись в том же кабинете. |

Работает с обычным текстом в поддерживаемых навыках и у цифрового ассистента,
когда его текущему действию разрешён ввод. Копия живёт в памяти этой сессии до
первой попытки вставки, закрытия, перехода в ручной режим или 60 секунд.
Квитанции не содержат значения. Если следующий снимок страницы покажет поле
или отправленное сообщение, его текст уже может попасть в историю. Для паролей
и кодов входа используй защищённый ввод. Буфер ОС, встроенный браузер Codex
и отдельные сессии навыков с этой командой не связаны. В видимом окне человек
пользуется обычной вставкой Chromium.

### Вставка таблиц в headless Chromium

`trelio.visual-table-paste/v1` даёт Node-коду подписанного навыка внутренний
`paste-table` с `frameId` и HTML блока. Операция работает в текстовом
headless Chromium. У Chromium в этом режиме отдельный буфер обмена процесса,
поэтому текущий буфер ОС не используется. Перед записью браузер заново
проверяет текущий документ и исключает форму входа. Затем отправляет одно
нативное Paste и очищает временное содержимое, пока документ доступен.
Следующая операция перед своей вставкой всегда записывает собственный блок.
Нативная квитанция подтверждает ввод. Проверку сохранённых ячеек выполняет
подписанный workflow. Обычный браузер и перенос выделенного текста остаются
на своих прежних командах.

### Текст из чата

Если разрешённый рабочий текст уже прочитан в другом окне, кликни по полю
назначения и передай весь текст одним `type-text` со свежим `frameId`.
Используй параметры из `commands` выбранного навыка. Проверь вставленный текст
перед отдельным сохранением или отправкой.

Для интерактивного `skill_run` адаптер может заявить
`trelio-browser-text-input.json` с содержимым `{"schemaVersion":1}` внутри
подписанного Node-пакета с `browserSession` и capabilities `browser`,
`local-session`. Каталог сообщает минимальную совместимую версию хоста.
Агент копирует исходное локальное действие, заполняет `parameters.arguments`
командой `["type-text", "--frameId", frameId]` и передаёт текст отдельным
`parameters.browserText`. Существующий `--local-account` сохраняется.
В `tools/list` поле `browserText` объявлено строкой, в том числе для клиентов,
которые строят доступные поля по типам схемы. Без входа MCP закрывает stdin
дочернего процесса. Чтение до EOF получает пустой поток и возвращает ошибку
ввода без ожидания таймаута.

Хост проверяет свежесть рамки в обычном браузерном пути, допуск и выбранный
аккаунт прежним механизмом. Вход ограничен 4000 единицами UTF-16, допустимым
UTF-8 и непустым содержимым. Текст проходит по stdin через мост к подписанному
адаптеру. Агент не создаёт промежуточные файлы. Запрос не включается в argv,
окружение, ошибки и повторные вызовы. Клиент может сохранять параметры вызова
в истории, поэтому поле предназначено для рабочего текста. Для паролей,
кодов и иных защищённых полей действуют отдельные штатные механизмы.
Обычный ввод не выполняет submit. Связки с checkout секретов и защищёнными
фоновыми профилями не допускаются в этом интерактивном маршруте.

### Структурированный ввод

С хоста 3.36.9 подпись Node-пакета может включать `trelio-skill-input.json` с
`schemaVersion: 1` и `commands`. Каждая запись задаёт точный префикс команды
`prefix` и тип `kind` (`json` для объекта, `text` для строки). Агент
копирует локальное действие, кладёт рабочие данные в `parameters.skillInput`,
а в `parameters.arguments` передаёт команду и её обычные идентификаторы.
`schemaVersion: 1` применяется к браузерным пакетам. С хоста 3.36.10
подписанный Node-адаптер без браузера может объявить `schemaVersion: 2`
с тем же списком команд при наличии `network` и `local-session`.
Размер JSON в UTF-8 ограничен 128 КиБ. Профиль, доступ к аккаунту и разрешения
команды проверяются штатно.

Хост передаёт подписанному Node-адаптеру значение JSON через stdin. Служебный
флаг `--input-stdin` проставляет хост. Для `browser-controller submit`
хост передаёт объект штатному worker с тем же request UUID, сессией и
проверками повторной доставки. Выбирай один способ передачи входа. Для
секретов используй защищённый канал.

## Worker и lease

Короткие provider CLI используют один detached worker на personal account.
Atomic claim закреплён за company/member binding; вызовы не продлевают absolute
lease signed descriptor. CLI controller принимает только exact POST path,
application/json, loopback Host и random bearer token из owner-checked private
file; web Origin отклоняется. Ввод/ответ ограничены; wait не больше 30 секунд.
Private transport commands не становятся публичными aliases API.

Чтение и публикация малого `owner.json` используют тот же PID/nonce private mutex,
что защищает читателей mirror. Его пустой root находится вне `active`; живая
приостановленная операция не теряет lock по возрасту. Он защищает только descriptor I/O и cleanup, не browser/network
действия: Windows может отклонить atomic replacement при открытом reader handle.
После ожидания worker сверяет полный исходный claim и прежнюю absolute lease,
затем записывает PID/port один раз. Mutex не даёт права принять чужой claim,
повторить failed write/ACL/input, продлить lease или заново запустить browser.
Native Windows fixture отдельно характеризует обычный открытый read handle;
serialized regression проверяет paused live owner, ожидание, conflicts и отсутствие нового журнала.

Cleanup удаляет только exact собственный claim; encrypted snapshot сохраняется.
Dead-claim recovery не убивает PID из файла и не удаляет неизвестные каталоги.
Watchdog может завершить только созданный текущим worker ChildProcess.
Подключение и сохранение никогда не дают authority на сообщения, публикацию,
контакты, покупки или платежи; этот смысловой review остаётся у модели/человека.

## Проверки и текущие границы

Pure tests: result/MCP projection, loopback auth, AEAD, profile traversal и bounds.
Windows regression читает настоящие `GetStartupInfoW` flags внутри собственного
native child и требует `SW_SHOWNOACTIVATE`. Отдельная нативная проверка macOS и
Windows подписывается на события foreground до запуска Chromium. Она проверяет,
что обычный запуск не перехватывает фокус, а квитанция `focused` при ручном
вводе соответствует активации процесса Chromium этой сессии. Отказ активации
и отказ сигнала проверяются отдельно. Модель не получает доступ к форме при
сбое передачи окна.
Его PowerShell child отключает module auto-discovery и импортирует только
Utility по fixed `$PSHOME` manifest, как существующий native scheduler fixture.
Исходные 30 секунд и Win32 assertions сохраняются; timeout выдаёт только
закрытый startup stage, без native output или увеличения бюджета.
Extension E2E использует synthetic localhost: clicks, русский input, select-all,
scroll, same-tab target-blank routing, cookies/localStorage restore, window-close,
ready, explicit logout без восстановления входа и crash сохранение предыдущего snapshot. Headed Mac test независимо
сравнивает OS foreground до/после каждого действия, без activate/restore tricks.
Native OS vault и detached worker проходят отдельно. При browser/shared/native/
crypto/security/CI изменениях full CI обязателен на macOS, Windows x64/ARM64 и
desktop Linux; local VM не заменяет hosted gate. Только independently closed
assistant orchestration diff по [CI-контракту](runtime-ci.md) может не запускать
неизменённые browser GUI suites; он сохраняет native/proof/package проверки.
Linux CI заменяет только Azure HTTP entry в mirror list hosted runner на
официальный HTTPS archive. Оба APT installer, включая Playwright, используют
20-секундный network timeout и один retry; ошибка index refresh и общий
10-минутный deadline подготовки завершают gate ошибкой, не пропускают fixtures.
Проверка подписей APT и production OS policy не меняются.
На собственном Xvfb display CI запускает Openbox и проверяет live child/EWMH
до native tests: один X server не обслуживает запрос сворачивания окна.
После единственного minimize fixture bounded читает только native window state;
до подтверждённого minimized capture/input не начинаются. Исходный test/lease
deadline и one-wheel/no-restore assertions сохраняются. Cleanup останавливает
только собственный оконный менеджер этого disposable display.
Detached session/authentication fixtures сохраняют исходный assertion при ошибке shutdown и всегда
закрывают свой HTTP listener и keyring handle. Если claim не снят, private
профиль не удаляется. Закрытые fixture stages различают ожидание input/manual,
остановку browser, snapshot и снятие claim, без bearer/PID/path/native output.
Native authentication fixture отдельно закрывает только свой синтетический
HTTP listener и активные sockets по AbortSignal, даже если browser queue или
async finally ещё ждёт. При исходной ошибке owned browser отменяется без ожидания
этой очереди; cleanup не заменяет первичный assertion. Unit проверяет active
request, pre-aborted и pending-bind cleanup. Диагностика дополнительно сохраняет
только фиксированные variant/action/state/reason. Это исправляет утечку fixture,
а не доказывает устранение исходной native ошибки; 180 секунд и все assertions
сохранены.
Его существующий fixture-only callback сохраняет последние восемь закрытых
operation/state/reason исходных authentication calls: подтверждение ввода
отличается от последующего read-only probe. Arguments, document IDs, URLs,
credentials и native error prose не выдаются. Это не добавляет probe, повтор,
ожидание готовности или новый budget и само по себе не исправляет отказ.
Manual window-close/ready/logout/crash regression использует тот же общий
fixture-owned HTTP helper, что authentication regression. Ошибка тела выводит
только фиксированные phase/completion/state/reason, errno/syscall, lifecycle stages
и счётчик сохранений до async cleanup. При исходной ошибке own browser отменяется
до ожидания HTTP close; listener и его sockets закрываются до browser queue. Abort отдельно останавливает
только owned test browser. Это сохраняет исходный assertion вместо зависшего
finally; лимит 180 секунд, login/logout/snapshot/crash assertions и production
browser lifecycle остаются прежними. Такой cleanup сам по себе не доказывает
устранение исходного native отказа.
Ранний startup отказ дополнительно сохраняет только закрытый этап control/listen/
owner publish/dependency/browser и разрешённые common process category/operation/
timeout/errno. Используется общий diagnostic parser; Error message/stack и owner
descriptor в этот файл не попадают. Это свидетельство причины, не разрешение
повторить действие, продлить lease или убрать обязательный native gate.

Native office-viewer fixture records fixed action phases/modes, the original
validated result's closed state/reason, control/request counts and frame/title
booleans before cleanup. It never prints page text/labels, URLs, frame IDs or
file paths/receipts. Evidence comes only from the original calls, without an
extra read, readiness wait or input retry. The unique-menu, exact original bytes,
single actual GET and foreground assertions and original deadlines stay strict;
diagnostics do not establish the cause of a missing rendered control.

Fixture logging сохраняет production stdio `ignore`: отдельный диагностический
stderr pipe не создаётся. Chromium helper может унаследовать такой pipe после
exit основного процесса и искусственно задержать `ChildProcess.close`.
Счётчики и закрытые startup-категории читаются из уже существующего private
`native.log`, только bounded tail и без native текста в отчёте. Реальная native
регрессия запускает конечный дочерний процесс с наследующим stderr потомком.
Прежний stop deadline, ожидание exit/close, snapshot/disposal и все headed
authentication assertions остаются обязательными; отсутствие pipe само по себе
не доказывает остановку произвольных процессов или сохранение профиля.

В maintainer live smoke 2026-10-19 через extension механизм открыты Avito и
первое объявление, прочитано описание, выполнены scroll, русский поисковый
input и Enter. Foreground совпал до/после каждого действия, challenge не показан.
Пользователь затем выполнил manual login и закрыл окно. После закрытия окна и затем после перезапуска detached worker
авторизованный кабинет восстановился по изображению. Это live smoke на macOS,
а не доказательство готовности Windows/Linux или любого сценария сайта.
Предыдущий DevTools-pipe эксперимент зацикливал challenge; он удалён из рабочего
пути. Native CGEvent/AX probes также не являются provider fallback.


### Unicode boundaries in fixed text observation

The isolated reader receives the self-contained factory of the SAME generated
Unicode policy. `buildTextObserverScript` serializes only reviewed fixed functions
and the signed boolean, never page/caller code. Title/control prefixes and both
text-page boundaries preserve complete code points within their UTF-16 budgets.
Continuation advances by the actual cut; a manually split offset returns the
existing `invalid_input`. Renderer result validation also refuses lone surrogates.
Tests execute that exact script without lexical host imports and reconstruct a
multi-page synthetic document byte-for-byte. Content/privacy guards, no field-value
reads, visibility, scan limits, origins and native mutation authority are unchanged.
