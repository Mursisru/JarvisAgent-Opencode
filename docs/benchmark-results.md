# Замеры (M0/M1)

Машина: Windows 11, AMD Ryzen 5 2600 (6C/12T), AMD RX 580 (без CUDA), ffmpeg, Windows PowerShell 5.1.
Все замеры ниже — без траты токенов LLM (локальный синтез Pavel → WAV → локальный whisper.cpp; Edge — сеть).

## STT: whisper.cpp (официальный релиз ggml-org/whisper.cpp b5907, `whisper-blas-bin-x64.zip`)

Модель: `ggml-small-q5_1.bin` (190 085 487 байт), `-l ru`, синтез фраз WinRT Pavel → WAV (3.6–4.6 с аудио).

| Фраза | whisper-cli (модель грузится каждый раз) | whisper-server warm (`-t 8`) | whisper-server (`-t 12 -bs 1 -bo 1`) |
|---|---|---|---|
| «Джарвис, какие файлы в проекте?» | 4 244 мс | 2 725 мс | 2 614 мс |
| «Проверь, пожалуйста, собирается ли проект и запусти тесты.» | 4 310 мс | 2 943 мс | 2 942 мс |
| «Открой файл package json и покажи, какие там указаны зависимости.» | 4 393 мс | 3 187 мс | 3 463 мс |
| «Стоп, отмена, выключи Джарвиса.» | 3 833 мс | 2 915 мс | 3 023 мс |

Точность: короткие/средние фразы — дословно; ошибки на англ. терминах («package.json» → «Пыкетшейсерный»/«Пыкет Шейсон») и окончаниях («Джарвиса» → «жарвисы»). Для команд «стоп/отмена» ключевые слова распознаются.

**Повторный замер с глоссарием-промптом** (`prompt`: «Джарвис, OpenCode, Claude, GitHub, TypeScript, JavaScript, package.json, …», `-t 12 -bs 1 -bo 1`, warm server): small-q5_1 — 2.56–2.67 с, все 4 фразы верно (включая `package.json` и «Джарвиса»); large-v3-turbo-q5_0 — 11.9–12.6 с на фразу, «package.json»/окончания верно, но «Джарвис» → «Джарвиз». turbo в ~4.5 раза медленнее без выигрыша в точности → оставлен **small-q5_1 + глоссарий**, turbo-модель удалена.

Решение: локальный дефолт — **whisper.cpp `small-q5_1`** через постоянный `whisper-server.exe` (тёплый ~2.6–3.4 с); OpenCode API (`opencode/mimo-v2.6-flash-free`) — фолбэк. `large-v3-turbo-q5_0` (574 МБ) не загружали: на этом CPU ожидаемо медленнее small; можно сравнить позже, если качество small окажется недостаточным.

## OpenCode API STT

- `opencode/mimo-v2.6-flash-free`: в логе сервера зафиксирован отказ `Generate.ProviderRequestError: Free usage limit reached. Free models work in OpenCode... subscribe to OpenCode Go` — бесплатный лимит оказался исчерпан; как основной провайдер ненадёжен.

## TTS

| Движок | Результат |
|---|---|
| Edge `msedge-tts@2.1.1`, `ru-RU-DmitryNeural` | **нестабильно в этой сети**: иногда работает (MP3 12–16 КБ за 1–4.8 с, `turn.end` получен: «Проверка голоса.» 3/3, «Проверка голоса Джарвиса.» 4.8 с, «Привет, как дела?» 4.4 с), но часто обрыв на ~4.2–5.5 с: `Stream closed before the synthesis completed (no turn.end received)` — не зависит от длины/опций/текста (падало и «Джарвис.»), похоже на нестабильный WebSocket/прокси. `Sec-MS-GEC` v2 в пакете есть, DNS/TCP до `speech.platform.bing.com:443` ок. Вывод: Edge нельзя делать единственным голосом — цепочка «Авто: Edge → при сбое Pavel» остаётся; принудительный Edge в настройках будет иногда молчать/ошибаться. **После добавления `speech.platform.bing.com` в обход VPN (23.12.2026):** 9/11 успешных синтезов, последние 6/6 подряд OK (1.7–4.1 с, 27 504 байта MP3 для «Проверка голоса Джарвиса. Я на связи.», все соединения через `150.171.28.10:443`); ранние 2 обрыва — вероятно, маршрут ещё «устаканивался». Edge стал пригоден как основной голос в режиме «Авто» |
| WinRT OneCore **Microsoft Pavel** (`ru-RU`, мужской), `jarvis/src/winrt-tts.ps1` | ~1.05 с на фразу, WAV 137 486 байт — рабочий офлайн-фолбэк (и дефолт в этой сети); сервер пробует Edge, при сбое кэширует «Edge недоступен» на 10 мин и сразу отвечает Pavel |

| **Silero TTS v5_ru** (официальная модель `models.silero.ai/models/tts/ru/v5_ru.pt`, 138.6 МБ; локально, PyTorch 2.15 CPU в venv `%LOCALAPPDATA%\Jarvis\silero\venv` + scipy) | **выбран основным голосом**: загрузка модели 6.75 с (один раз, постоянный Python-воркер `jarvis/src/silero_tts.py`), синтез `aidar`: 2093 мс на 6.4 с аудио (первый), `eugene`: 436 мс на 5.0 с аудио; через плагин: `synthesize silero ok ms=1219 chars=37 voice=aidar`, `test voice` с числами: `synthesize silero ok ms=634 chars=147 voice=eugene`. Silero сам не читает цифры — перед синтезом текст проходит нормализацию чисел в слова (`jarvis/gui/speech-text.js`), юнит-тесты 3/3. Мужские голоса `aidar`, `eugene`. Лицензия моделей Silero — CC-BY-NC (некоммерческая; для личного использования ок) |

| **Wake-word: Vosk small-ru 0.22** (официальная модель `alphacep/vosk-unity-asr`, пакет `vosk==0.3.45`, `%LOCALAPPDATA%\Jarvis\vosk\venv`, ffmpeg dshow) | **выбран**: загрузка модели 0.93–1.0 с; распознавание free-режимом 4.8% одного ядра в потоке (грамматика 2.3%, но 3/8 ложных «джарвис» на негативах → отклонена); 0 ложных на 15 негативных Silero-фразах; «джарвис» в partial через ~500 мс после начала речи, стоп-слова 250–500 мс; RAM демона ~225 МБ; singleton; тик/«Слушаю…» по PTT-хоткею в live-тесте |

## Audio (host GUI, Windows)

- `Audio.StartCaptureAsync({sampleRate:16000,channels:1,format:"wav"})`: запись 3 с → 95 982 байта, заголовок `RIFF`; `maxLevel 0.0009` (микрофон по умолчанию USB PnP Audio Device даёт очень тихий сигнал — проверить/усилить).
- `Audio.PlayBytesAsync(wav)` → `played: true`; устройства ввода: USB PnP Audio Device (default), GENERAL WEBCAM.
- Голоса хоста (SAPI): только `Microsoft Irina Desktop` (ru-RU), `Microsoft Zira Desktop` (en-US) — мужского нет, поэтому Pavel через WinRT.

## GUI-платформа (OpenCode Desktop 2.6.7, GUI contract 1.23)

- Кнопка Send захардкожена (`submit-slot` 28×28), слоты плагина клик поверх неё не перехватывают; `window.overlay` перехватывает, но позиция зависит от сайдбара (248 px expanded / 0 collapsed, сдвиг 120 px) и маршрута (draft 880 px по центру, session 720 px внизу) → орб отменён, активация `/jarvis`.
- `composer.before` подходит для субтитров (колонка `max_w(dock_w)` над композером); `onPress` на `ui.box` работает; двойной клик ловится через `System.Now()` (2 нажатия ≤ 450 мс; `temp/scripts/dblclick.ps1` для теста).
