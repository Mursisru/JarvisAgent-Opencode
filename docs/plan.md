# Jarvis для OpenCode Desktop — полный план

> **Статус: MVP завершён, план закрыт 24.12.2026.** Реализованы M0–M4 (M4 без realtime: GPT Live и встроенные Voice Calls отклонены пользователем). Итоги — `docs/status.md`, репозиторий — https://github.com/Mursisru/JarvisAgent-Opencode (MIT). Дальнейшие идеи (realtime и т.п.) — за рамками этого плана.
>
> Правила проекта — `AGENTS.md`. Статус — `docs/status.md`. Замеры — `docs/benchmark-results.md`.

## 1. Цель

Свой голосовой агент **Jarvis** как плагин OpenCode V2 (Desktop): голосовой ввод, диалог с инструментами OpenCode, голосовой вывод мужским голосом. Приоритеты: **минимальная задержка**, возможность **перебить** агента (речь и работу), озвучиваются **только видимые сообщения ассистента** (промежуточные результаты + итог), вызов из любого приложения по слову «Джарвис», интерфейс в стиле OpenCode (орб вместо кнопки Send + субтитры над композером).

## 2. Зафиксированные решения

| Тема | Решение |
|---|---|
| Голос | Только мужской. Дефолт — Edge neural `ru-RU-DmitryNeural` (онлайн, качество важнее скорости). Офлайн-фолбэк — Piper (мужская ru-модель) или OneCore Pavel (WinRT). SAPI Irina (женский) в дефолтной цепочке нет. |
| TTS-поток | Синтез и проигрывание **по фразам**: первый чанк — короткая первая фраза, дальше полные предложения; префетч следующей фразы, пока звучит текущая. |
| Что озвучивается | Только видимый текст ассистента (`session.text.*` — промежуточные реплики между reasoning/инструментами + итог), запросы разрешений (`permission.asked`), ошибки/прерывание. |
| Что не озвучивается | Reasoning/thinking, события инструментов (`session.tool.*`) и их результаты, код/диффы/пути/таблицы/URL (заменяются на «код в чате»), shell-вывод. |
| Модель Jarvis | Отдельный агент `jarvis` на быстрой модели без «размышлений»; дефолт по бенчмарку M0 (кандидаты: `opencode-go/deepseek-v4.1-flash-fast`, `glm-5.3-flash`, `hy4-flash`, `qwen3.8-flash`, `claude-haiku-5-5`, `gpt-6-luna`, `mimo-v2.6-flash`; избегать `defaultVariant=high/max`). |
| STT | За интерфейсом, дефолт по бенчмарку M0: серверный `generate/transcription` (`opencode/mimo-v2.6-flash-free` бесплатно; `opencode-go/mimo-v2.6-flash` / `gemini-4-argon` для качества) vs локальный `whisper.cpp` (M3). |
| Перебивание | Клик по орбу / хоткей / «стоп» во время речи → `Audio.Stop()` и сразу запись. Стоп-слова во время работы → `session.interrupt`; любая другая фраза → `steer`. |
| Wake-word | «Джарвис» из любого приложения, **пока запущен OpenCode Desktop** (окно может быть свёрнуто/не в фокусе). Плюс глобальный хоткей как фолбэк. |
| Ресурсы | Always-on wake-демон: 2–5% CPU в простое, до ~0.7 ГБ локальных моделей в `%LOCALAPPDATA%` — допустимо. |
| UI (актуально, 23.12.2026) | **Без орба/кнопки**: активация Jarvis — слэш-командой `/jarvis` в композере. Субтитры — стеклянная плашка **над композером** (`composer.before`), динамической ширины, по центру, синхронизация **по фразам**; **двойной клик по субтитрам выключает Jarvis**, также выключение по просьбе агенту («выключи Джарвиса»). |
| Установка | Правка глобального `~/.config/opencode/opencode.jsonc` с бэкапом; плагин грузится Desktop, первая загрузка — подтверждение capabilities по SHA-256. |

## 3. Факты платформы (проверено 23.12.2026)

- Рантайм: OpenCode Desktop, сервер **2.6.7** (`127.0.0.1:28894`). CLI `opencode` в PATH — 1.19.5 (V1), не рантайм GUI-плагина.
- Плагин V2 = пакет: `server` (`@opencode/plugin`), `gui-experimental` (`gui/plugin.toml`, Psychoscript/Rune VM без DOM/Node), `rpc` (`@opencode/plugin/rpc`). Контракт GUI-части фиксируем `1.22`.
- GUI API: `Audio.StartCaptureAsync` (16 кГц mono WAV, `.Level`, `.StopAsync()`), `Audio.PlayBytesAsync` (mp3/wav), `Audio.Stop()`, `Audio.SpeakAsync` (SAPI), `Process`, `Store`, `Server.OnEvent/RequestAsync/RpcAsync`, `Contracts`, слоты (`composer.before`, `composer.toolbar`, `window.overlay` и др.), `ui.canvas` (градиенты, дуги, `onPointerDown`), host-анимации (`enter/exit`, `spring`, `layout`, `loop: spin/blink`), `App.ReducedMotion()`, `Composer.Active/IsEmpty/TextChanged/Submitted`, `App.Announce`.
- Серверные события: `session.text.started/delta/ended` (`delta`: `sessionID, assistantMessageID, ordinal, delta`), `session.execution.started/succeeded/failed/interrupted`, `session.tool.*`, `permission.asked` (`id, sessionID, action, resources, save, message`), `permission.replied`, `session.idle`.
- Серверный контекст: `ctx.agent.transform`, `ctx.session.create/prompt/interrupt/switchAgent/...`, `ctx.permission.reply`, `ctx.experimental.generate.transcription`, `ctx.session.hook("context")`, RPC.
- Речь: SAPI-голоса Irina (ru) / Zira (en); OneCore — Irina + Pavel (мужской); распознавателей System.Speech нет. ffmpeg, Python 3.15, Node есть; GPU AMD RX 580 (без CUDA).
- Модели: аудио-вход у `opencode/mimo-v2.6-flash-free`, `opencode-go/mimo-v2.6-flash|-pro`, `opencode-go/gemini-4-argon`. Realtime-модель `gpt-live-1.1` доступна через `opencode`, но `/api/experimental/voice/session` — прокси к провайдеру без инструментов (M4, опция).
- Ориентиры: `opencode-voice-dictation` (Psychoscript GUI + `Audio` + whisper.cpp + Edge/Piper + fake-host тесты), `opencode-gpt-live` (realtime + мост), `opencode-jarvis` (macOS-only).

## 4. Архитектура

```
GUI window half (gui/): орб (window.overlay при IsEmpty) · субтитры (composer.before) · настройки · команды
  Audio.StartCaptureAsync → WAV → RPC transcribe; Server.OnEvent(session.text.*/execution.*/permission.*)
  санитайзер → фразы → RPC synthesize (Edge/Piper) → PlayBytesAsync
App half (app.js): Process.Spawn → wake-демон (singleton), stdout JSON ↔ Contracts → окно
Server part (src/): агент jarvis · RPC (session.create/ask/interrupt/permission.reply/transcribe/synthesize/engines)
  сайдкары: whisper.cpp server, Edge TTS, Piper (loopback, health)
```

- **Server part** — «мозг и движки»: агент `jarvis`, RPC-контракт, провайдеры STT/TTS, локальные воркеры, ключи/секреты только тут.
- **App half** — wake-демон (один на процесс, живёт при свёрнутом окне), передаёт события в окно через `Contracts`/RPC-события.
- **Window half** — UI/UX, захват микрофона для PTT, воспроизведение, озвучка событий, орб, субтитры, настройки.
- **Хранилище**: `Store.Value("jarvis.settings")`, `Store.Value("jarvis.sessions")` (директория → sessionID), логи/замеры в plugin data dir.

## 5. Голосовой конвейер

### 5.1 Скорость (бюджет и приёмы)

| Участок | Приём | Цель |
|---|---|---|
| Конец фразы | Push-to-talk (отпустил/клик) — запись сразу; VAD-автостоп опцией (хвост 300–450 мс) | < 150 мс |
| STT | WAV 16k mono в памяти; прогретый постоянный воркер; замер API vs whisper.cpp | ≤ 0.8–1.5 с на фразу 3–5 с |
| LLM | Быстрая модель без thinking, короткий системный промпт, прогретая сессия; при необходимости — урезанный набор инструментов для `jarvis` через `ctx.session.hook("context")` (по замеру) | TTFT ≤ ~1 с |
| TTS | Edge: короткий первый чанк + префетч фраз; локальный фолбэк Piper — персистентный воркер + кэш | первый звук ≤ 0.8–1 с (Edge), ≤ 300–400 мс (Piper) |
| Отклик | Короткий звуковой тик на старт записи/пробуждение (не голосом) | < 50 мс |
| Прогрев | при загрузке: сессия, STT/TTS-воркеры, wake-демон, модель | — |

### 5.2 STT
- Интерфейс провайдера: `api-opencode` (`mimo-v2.6-flash-free`, при плохом качестве — `gemini-4-argon`/`mimo-v2.6-flash`), `whispercpp` (локальный `whisper-server.exe`, `small-q5_1` или `large-v3-turbo-q5_0`, CPU, официальные релизы с проверкой; M3).
- Язык `ru`, глоссарий терминов проекта (опционально). Аудио уходит в облако только при API-провайдере.

### 5.3 LLM
- Агент `jarvis` (mode primary): системный промпт — русский, устные короткие реплики, писать в чат содержательный промежуточный результат, когда он есть, и итог; не описывать вызовы инструментов и не писать «сейчас посмотрю/проверю»; без markdown-простыней и кода в ответе (код — в чат, вслух «код в чате»); опасные действия — переспросить.
- Модель/вариант — из настроек; дефолт по бенчмарку, без thinking. `jarvis` может использовать все инструменты OpenCode; профиль инструментов настраиваемый (полный/урезанный).
- Сессия: выделенная «Джарвис» на проект. Новая реплика во время работы → `steer` (или `queue`); стоп-слова → `interrupt`.

### 5.4 TTS
- Движки за интерфейсом: **Edge** (дефолт, `ru-RU-DmitryNeural`, rate/volume, mp3), **Piper** (локальный, мужские ru-модели `denis`/`ruslan`/`dmitri`), **WinRT Pavel** (OneCore, офлайн-фолбэк). SAPI — только техническая проверка в M0.
- Очередь воспроизведения: фразы; синтез N+1 идёт, пока играет N; ошибка Edge → фолбэк Piper/Pavel; `Audio.Stop()` при перебивании, очередь и ин-флайт синтез сбрасываются.
- Санитайзер: code fences/инлайн-код → «код в чате», ссылки/пути → пропуск/«ссылка в чате», markdown-разметка, эмодзи, таблицы — вырезаются; лимит фразы ~220 символов; длинный итог — первые 2–3 предложения + «остальное в чате».
- Субтитры синхронизированы с фразами: активная фраза подсвечена, будущие появляются приглушёнными.

### 5.5 Перебивание
- **Речь**: клик по орбу / PTT-хоткей / Esc / глобальный стоп-хоткей / «Джарвис, стоп» → `Audio.Stop()`/`StopSpeaking()`, очистка очереди → сразу запись.
- **Работа**: «стоп», «отмена», «хватит», «остановись» → `ctx.session.interrupt` + озвучка «Остановил.»; любая другая фраза → `steer` в ту же сессию.
- **Голосовое «стоп» без PTT** — опция hands-free (наушники/локальный keyword-детектор), по умолчанию выключено.
- Во время речи микрофон не слушаем (эхо-защита); wake-детектор слушает всегда, на пробуждении сначала глушит речь, потом слушает команду.

### 5.6 Голосовое подтверждение permissions (опция, включено)
- `permission.asked` для Jarvis-сессии → озвучить запрос и показать; ждать ответ только через явный PTT; строгие фразы: разрешение («да», «разрешаю», «подтверждаю») / отказ («нет», «отмена», «запрещаю»); только `once`, никогда `always`; таймаут → визуальный ответ; защита от эха (во время TTS не слушаем).

## 6. Интерфейс

### 6.1 Активация и орб (решение изменено 23.12.2026)

Орб/кнопку в композере **не делаем**. Активация Jarvis — слэш-команда `/jarvis` в композере (плюс `/jarvis-stop`, `/jarvis-new`). Результаты M0, почему орб отложен: кнопка Send захардкожена в ядре (`submit-slot`), слоты плагина не перехватывают клик поверх неё; `window.overlay` перехватывает, но его позиция зависит от состояния сайдбара/раскладки, недоступных плагину (при свёрнутом сайдбаре композер сдвигается на 120 px, в черновике он 880 px по центру, в сессии 720 px внизу). Если вернёмся к орбу позже — только как отдельный элемент рядом с Send (проверено: `composer.toolbar` с `pin right:0` встаёт вплотную слева от Send и кликается).

### 6.1a Орб вместо кнопки Send (архив, не реализуем)
- Место: правый нижний угол строки композера (позиция кнопки отправки). Логика: `Composer.Active() && Composer.IsEmpty()` → орб в `window.overlay` перекрывает Send; иначе оверлей снят и работает родная кнопка.
- Внешний вид: idle — белый полупрозрачный шар с иконкой микрофона (позже фирменная иконка Jarvis); запись — расширяется и пульсирует по `Audio.Level`; thinking/speaking — 3D-стеклянный шар (радиальные градиенты, блик, орбитальные дуги; вращение по кадру через `ui.canvas` + signal; скорость реагирует на голос).
- Клик: активировать Jarvis (слушать) / остановить запись и отправить / во время речи — перебить и слушать / во время работы — «стоп» или новая команда.
- Если пользователь начал печатать, пока Jarvis слушает — запись отменяется, орб уступает Send. Если Jarvis говорит/работает и поле пустое — орб остаётся (сфера); начал печатать — скрывается, голос продолжает.
- Анимации только пока орб активен; `App.ReducedMotion()` → статичный шар/fade; дублирование командой и хоткеем, `App.Announce` для доступности.
- **Риск**: штатного слота «на месте Send» нет (`composer.toolbar` рендерится до спейсера, левее). В M0 проверяем позиционирование оверлея по скриншотам (сайдбар развёрнут/свёрнут, боковая панель, узкое окно, draft, темы/масштаб). Запасные варианты: орб в `composer.toolbar`; орб в `composer.before` справа; орб рядом с Send.

### 6.2 Субтитры
- Слот `composer.before` (над композером, на session и draft маршрутах): стеклянная полупрозрачная плашка по центру, ширина по контенту (динамическая), максимум по ширине композера; токены темы.
- Текст: озвучиваемые фразы ассистента; появляются по мере стриминга (будущие приглушены), активная фраза подсвечена, после окончания речи плашка плавно исчезает; длинный ответ — компактно с «…».
- **Двойной клик по плашке выключает Jarvis** (останавливает TTS/прослушивание, сбрасывает голосовой режим). Также выключение доступно фразой «выключи Джарвиса» (локальный интент + инструмент агента).

### 6.3 Команды, хоткеи, настройки
- Команды: `/jarvis` (слушать/стоп), `/jarvis-stop` (перебить), `/jarvis-new` (новая Jarvis-сессия), `/jarvis-settings`; in-app хоткей по умолчанию `mod+shift+j` (меняется в Keybinds).
- Глобальные хоткеи (через wake-демон, настраиваемые): напр. `Ctrl+Alt+J` — слушать/стоп, `Ctrl+Alt+Space` — стоп (проверить конфликты).
- Страница настроек Jarvis: STT, TTS (голос/скорость/громкость + «Проверить голос»), wake word, модель/вариант Jarvis, профиль инструментов, промежуточные/итог, голосовое подтверждение, hands-free, орб/субтитры, сессия, диагностика.
- Языки интерфейса: русский (основной) + английский; речь Jarvis — русский.
- Отдельный floating HUD не делаем (по выбранному UI: орб + субтитры). При wake из другого приложения — звуковой тик и голосовой ответ; визуальный индикатор — при желании в M4.

## 7. Wake-демон «Джарвис» (из любого приложения)

- Живёт, пока запущен OpenCode (спавнится app half через `Process.Spawn`), singleton, автоперезапуск с backoff, лог в plugin data dir.
- Захват: `ffmpeg -f dshow ... -f s16le` 16 кГц mono (ffmpeg установлен) → локальный детектор.
- Кандидаты движка (бенчмарк M0): Vosk small-ru с grammar `["джарвис"]`; локальный streaming ASR (Nemotron/sherpa-onnx) с текстовым триггером; openWakeWord/Porcupine — если точности не хватит.
- Поток: детект «Джарвис» → тик + (если Jarvis говорит — стоп речи) → запись команды с пре-роллом 1–2 с → VAD-эндпоинт (тишина 400–600 мс) или повторное «Джарвис» как стоп → WAV → STT → prompt → ответ голосом.
- «Джарвис, стоп» из любого приложения: wake → стоп речи → команда «стоп» → `interrupt`.
- Глобальный хоткей (Win32 `RegisterHotKey`) как фолбэк.
- Приватность: аудио до триггера не покидает машину и не пишется на диск; тумблер «wake word вкл/выкл»; индикатор микрофона Windows.
- Критерии: false-positive < 1/час, пропуски < 5% на 20–30 произнесениях, wake→тик < 300 мс, CPU в простое ≤ 3–5%, RAM ≤ 300 МБ.

## 8. Структура репозитория

```
JarvisAgent-Opencode/
  AGENTS.md, docs/plan.md, docs/status.md
  jarvis/
    package.json                    # exports: ".", "./rpc", "./gui-experimental"
    tsconfig.json
    gui/
      plugin.toml                   # id jarvis, contract 1.22, capabilities [...]
      init.js, orb.js, captions.js, state.js, settings.js
      speech-text.js, i18n.js, catalogs, icons/mic.svg, locales/ru.json, en.json
    app.js                          # app half: wake-демон, проброс в окно
    src/                            # index.ts, rpc.ts, agent.ts, stt*, tts-edge/piper/winrt
    wake/                           # daemon.js, kws-vosk.js | kws-stream.js
    test/                           # unit + fake-host GUI-тесты
    scripts/bench.mjs               # бенчмарки
  temp/                             # все временные файлы
```

## 9. RPC-контракт (черновик)

- `session.create({directory, title:"Джарвис", agent:"jarvis", model?, variant?}) → {sessionID}`
- `ask({sessionID, text, delivery:"steer"|"queue"}) → {ok}`
- `interrupt({sessionID}) → {}`
- `transcribe({audioBase64, mime:"audio/wav", language:"ru"}) → {text, ms, provider}`
- `synthesize({text, voice, rate}) → {audioBase64, mime, ms, engine}`
- `permission.reply({sessionID, requestID, decision:"once"|"reject"})`
- `engines() → {stt, tts, wake}`
- События — из `Server.OnEvent` в окне; при пропуске событий — добор финального текста через API сессии.

## 10. Этапы

### M0 — Разведка, скелет, бенчмарки (0.5–1 день)
1. Бэкап `~/.config/opencode/opencode.jsonc`; добавить `jarvis/` в `plugins`; загрузка, подтверждение capabilities, `--plugin-index`, логи.
2. GUI-probe: `ui.canvas`-орб в `window.overlay`; замер позиции относительно Send в разных раскладках (скриншоты); `Composer.IsEmpty/TextChanged/Submitted`; слоты `composer.toolbar`/`composer.before`; host-анимации; `App.ReducedMotion`.
3. Audio-probe: `StartCaptureAsync` на Windows (WAV, `Level`, `StopAsync`), `PlayBytesAsync` (mp3), `SpeakAsync` (техпроверка), аудио при неактивном/свёрнутом окне.
4. Server-probe: RPC roundtrip; payload/порядок `session.text.*`, `session.execution.*`, `permission.asked`; поля `session.prompt` (delivery); reasoning не попадает в `session.text.*`.
5. Бенчмарки (p50/p95, `docs/benchmark-results.md`): STT (mimo-free / gemini-4-argon / mimo-v2.6-flash), TTS (Edge Dmitry / Piper / SAPI), LLM TTFT (3–4 модели × инструменты × вариант), wake (Vosk vs streaming ASR).
6. Итог: дефолты STT/TTS/LLM/wake; способ позиционирования орба; go/no-go.

### M1 — Базовый голосовой цикл (1–2 дня)
- Сервер: агент `jarvis` + промпт; RPC; Edge TTS + фолбэк.
- Окно: клик по орбу → захват → STT → `ask`; `session.text.*` → санитайзер → фразы → TTS с префетчем → `PlayBytesAsync`; перебивание речью/кликом/хоткеем/Esc; стоп-слова → `interrupt`; steer; ошибки; замеры латентности в лог.
- Приёмка: 6 сценариев (вопрос о проекте, задача с инструментами, перебить речь, стоп работы голосом, steer, длинный ответ); 0 озвученных tool/reasoning из 20; p50 конец фразы → первый звук ≤ ~2.5–3 с.

### M2 — Орб, субтитры, настройки, команды (1–2 дня)
- Орб вместо Send при пустом поле, все состояния и анимации, reduced motion, доступность.
- Субтитры над композером: по центру, динамическая ширина, фразовая синхронизация, плавное появление/исчезновение.
- Настройки, i18n ru/en, `/jarvis*`, хоткеи, сброс сессии, тест голоса/микрофона; тюнинг промпта/очереди; unit- и fake-host тесты.

### M3 — Wake-word, локальный STT, hands-free, permissions (2–3 дня)
- Wake-демон в app half: движок по M0, пре-ролл, VAD-эндпоинт, тик, стоп речи при пробуждении, «Джарвис, стоп», глобальные хоткеи, настройки/тумблер.
- `whisper.cpp` локальный провайдер (загрузка из настроек, проверка, персистентный сервер).
- Hands-free VAD (опция), голосовое подтверждение permissions с гардами, устойчивость, тесты.

### M4 — По желанию
- Кастомная модель wake-слова; индикатор при неактивном окне; realtime GPT-Live (встроенные Voice Calls или мост); публикация GitHub/npm + README.

## 11. Тестирование

- **Unit**: санитайзер/фразы, стоп-слова, state machine, guard-логика permissions.
- **Fake-host GUI**: загрузка `gui/init.js` против мока Psychoscript-хоста (Audio, Process, Store, Server, Composer, Contracts).
- **Server**: тесты RPC-валидации и логики на стабах; бенчмарк-скрипт.
- **E2E вручную** (скриншоты): матрица сценариев M1–M3, орб в разных раскладках, другое приложение, wake, офлайн-фолбэк, permission по голосу.
- Логи: JSONL реплик/таймингов; итоговые p50/p95 — в `docs/benchmark-results.md`.

## 12. Риски и меры

| Риск | Мера |
|---|---|
| GUI API экспериментальный (контракт 1.22) | Пин контракта; минимум площади GUI-части; серверная логика отдельно; smoke после обновлений |
| Орб не встанет пиксель-в-пиксель на место Send | Проверка M0; запасные варианты (toolbar / composer.before / рядом с Send) |
| `Audio.StartCaptureAsync` на Windows ограничен | Проверка M0; фолбэк — `Process` + `ffmpeg dshow` |
| Edge TTS за TLS-инспекцией сети | Проверка M0; фолбэк Piper/Pavel; NODE_EXTRA_CA_CERTS при необходимости |
| Качество/латентность бесплатной STT | Бенчмарк M0; альтернативы gemini/mimo или whisper.cpp |
| Эхо с колонок (нет AEC) | Не слушаем во время речи; hands-free только в наушниках; wake-стоп после тика |
| Голосовое подтверждение permissions | Только явный PTT, строгие фразы, `once`, таймаут, никогда `always` |
| Правка глобального конфига | Бэкап в `temp/backups/`; одна запись в `plugins`; откат — вернуть бэкап |
| Стоимость | Недорогая быстрая модель; локальные STT/TTS; Edge бесплатен; контроль usage в тестах |
| CPU/RAM wake-демона | Лёгкий KWS по умолчанию при плохих цифрах streaming ASR; тумблер выключения |
