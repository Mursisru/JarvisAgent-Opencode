# JarvisAgent-Opencode

Голосовой ассистент **Джарвис** для OpenCode Desktop V2 (плагин `jarvis/`).

- Описание возможностей, установка и архитектура: [`jarvis/README.md`](jarvis/README.md)
- План и принятые решения: [`docs/plan.md`](docs/plan.md)
- Статус и журнал изменений: [`docs/status.md`](docs/status.md)
- Бенчмарки: [`docs/benchmark-results.md`](docs/benchmark-results.md)
- Правила проекта: [`AGENTS.md`](AGENTS.md)

## Быстрый старт

1. Установите внешние компоненты в `%LOCALAPPDATA%\Jarvis\` (whisper.cpp, Silero v5_ru, Piper + en_US-ryan-high, Vosk + small-ru-0.22) — источники и версии в [`jarvis/README.md`](jarvis/README.md).
2. Добавьте путь `jarvis/` в `plugins` глобального `~/.config/opencode/opencode.jsonc`.
3. Включите плагин в окне доверия OpenCode Desktop.
4. Наберите `/jarvis` в композере или скажите «Джарвис» (word wake включён по умолчанию).

## Структура

```
jarvis/   пакет плагина (server + gui + wake + test)
docs/     план, статус, бенчмарки
temp/     временные файлы разработки
```

## Лицензия

Код — [MIT](LICENSE). Модели и бинарники (Silero, Piper, Vosk, whisper.cpp) в репозиторий не входят и распространяются под своими лицензиями — см. [`jarvis/README.md`](jarvis/README.md).
