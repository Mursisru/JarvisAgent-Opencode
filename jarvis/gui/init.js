// Jarvis — OpenCode Desktop GUI half (M2). Psychoscript: no Node/DOM APIs.
// Activation: /jarvis in the composer, or the "Jarvis" agent mode (starts hands-free voice loop).
// Captions: glass pill above the composer (composer.before); double-click turns Jarvis off.
const plugin = require("@opencode/plugin")
const ui = require("@opencode/ui")
const SpeechText = require("./speech-text.js")
const AnswerMatch = require("./answer-match.js")
// Short 880 Hz / 70 ms WAV tick played on wake/PTT (base64, 8 kHz mono PCM16).
const TICK_B64 = "UklGRoQEAABXQVZFZm10IBAAAAABAAEAQB8AAIA+AAACABAAZGF0YWAEAAAAAHcAcAHsARQB3/5L/Or6/vuX/04EzQfzBw0EdP0d90707fZa/nQH7g1MDsMH2Px18rHtVPFM/OEJvxPlFCoMEf1i7ibnQ+ty+YkLLhmqGzgRHv7y6sLgy+TR9WcMKh6IIuAWAAAx6Jfa/N1x8XIMoSJrKRQdtgIs5rrU6tZb7KgL7CXILisi3wXj5mzTa9Rr6cgIHiTgLh4kyAhr6WvUbNPj5t8FKyLILuwlqAsL7JfVmtJz5PECFiCBLpMnfA6/7u3W9dEf4gAA4R0LLhMpQRGE8W3Yf9Hq3w/9jRtmLWkq9RNY9BTaONHV3SH6HRmULJUrlRY49+LbINHi2zj3lRaVK5QsHRkh+tXdONEU2lj09RNpKmYtjRsP/erff9Ft2ITxQRETKQsu4R0AAB/i9dHt1r/ufA6TJ4EuFiDxAnPkmtKX1QvsqAvsJcguKyLfBePmbNNr1GvpyAgeJOAuHiTICGvpa9Rs0+Pm3wUrIsgu7CWoCwvsl9Wa0nPk8QIWIIEukyd8Dr/u7db10R/iAADhHQsuEylBEYTxbdh/0erfD/2NG2YtaSr1E1j0FNo40dXdIfodGZQslSuVFjj34tsg0eLbOPeVFpUrlCwdGSH61d040RTaWPT1E2kqZi2NGw/96t9/0W3YhPFBERMpCy7hHQAAH+L10e3Wv+58DpMngS4WIPECc+Sa0pfVC+yoC+wlyC4rIt8F4+Zs02vUa+nICB4k4C4eJMgIa+lr1GzT4+bfBSsiyC7sJagLC+yX1ZrSc+TxAhYggS6TJ3wOv+7t1vXRH+IAAOEdCy4TKUERhPFt2H/R6t8P/Y0bZi1pKvUTWPQU2jjR1d0h+h0ZlCyVK5UWOPfi2yDR4ts495UWlSuULB0ZIfrV3TjRFNpY9PUTaSpmLY0bD/3q33/RbdiE8UEREykLLuEdAAAf4vXR7da/7nwOkyeBLhYg8QJz5JrSl9UL7KgL7CXILisi3wXj5mzTa9Rr6cgIHiTgLh4kyAhr6WvUbNPj5t8FKyLILuwlqAsL7JfVmtJz5PECFiCBLpMnfA6/7u3W9dEf4gAAgR0uLQwotxAP8ija0tO44T79qBn/KfcmNhJw9d/dMdat4dP6+hW6JpclVhOJ+Ifhvtj74cH4fRJpI/EjFxRX+xjldNud4gr3Nw8TIA0ifRTV/YroSd6O4671LwzAHPEfihQAANXrNuHK5K70agl6GaUdQRTWAfTuMeRK5gf06wZHFjEbpRNXA+DxNOcI6LnzuAQwE5wYvBKABJL0Nur96cLz0wI7EO0VihFRBQX3Lu0j7B/0QAFvDS4TFBDLBTX5FvBz7sz0AADUCmcQYA7uBR375PLj8Mb1Ff9wCJ4NdQy8Bbn8k/Vu8wj3f/5HBt0KWQo4BQf+GvgK9o34P/5gBCsIFAhlBAP/c/qx+FD6VP6+ApEFrAVFA6z/mPxa+0v8vP5mARQDKgPeAQAAgv79/Xb+dv9cAL0AlAAzAAAA"
const DEFAULTS = {
  ttsVersion: 2,
  voiceEngine: "silero", // silero | edge | winrt
  sileroVoice: "aidar",
  englishVoice: "piper", // piper | edge-en | translit
  edgeVoice: "ru-RU-DmitryNeural",
  pavelVoice: "Pavel",
  rate: 0, // Edge rate shift, percent (-40..40)
  volume: 1,
  sttEngine: "auto", // auto | whisper | opencode
  handsFree: true,
  autoResume: true,
  vadSilenceMs: 1500,
  vadThreshold: 0.006,
  captionHideSec: 8,
  showIndicator: true,
  showHistory: false,
  captionsHistoryVersion: 1,
  maxSpeechChars: 0, // 0 = no speech length limit; >0 = after N chars say "Остальное в чате."
  speechLimitVersion: 1,
  wakeEnabled: true,
  wakeWord: "джарвис",
  idleOffSec: 5, // after an answer: keep listening this long, then turn Jarvis off if silent (0 = never)
}

module.exports = plugin.defineWindow((ctx) => {
  const Composer = ctx.GetService("Composer")
  const Audio = ctx.GetService("Audio")
  const Server = ctx.GetService("Server")
  const Toast = ctx.GetService("Toast")
  const App = ctx.GetService("App")
  const System = ctx.GetService("System")
  const Console = ctx.GetService("Console")
  const Store = ctx.GetService("Store")
  const Tabs = ctx.GetService("Tabs")
  let Windows = null
  try {
    Windows = ctx.GetService("Windows")
  } catch {}
  let Dialog = null
  try {
    Dialog = ctx.GetService("Dialog")
  } catch {}

  const changed = ctx.CreateSignal()
  const settingsStore = Store.Value("jarvis.settings", DEFAULTS)
  const DOUBLE_CLICK_MS = 450

  async function promptWakeWord() {
    if (!Dialog || typeof Dialog.PromptAsync !== "function") {
      Toast.Info("Jarvis", "Ввод слова пробуждения недоступен в этой версии OpenCode")
      return
    }
    const current = String(getSettings().wakeWord || "джарвис")
    try {
      const input = await Dialog.PromptAsync({
        title: "Слово пробуждения",
        body: "Своё слово или фраза из 1–2 слов. Пусто или «джарвис» — стандартный вариант.",
        initial: current,
        placeholder: "джарвис",
        confirmLabel: "Сохранить",
        cancelLabel: "Отмена",
      })
      if (input === null || input === undefined) return
      const value =
        String(input)
          .trim()
          .replace(/\s+/g, " ")
          .slice(0, 40) || "джарвис"
      setSetting("wakeWord", value)
      syncWake()
      Toast.Info("Jarvis", `Слово пробуждения: ${value}`)
    } catch (error) {
      log("wake word prompt error", String((error && error.message) || error))
    }
  }

  const state = {
    sessionId: undefined,
    isDraft: false,
    directory: undefined,
    active: false,
    jarvisSessionID: null,
    pendingSessionID: null,
    agentEpoch: 0,
    suppressInitialAgent: false,
    capture: null,
    capturePending: false,
    levelConn: null,
    captureSeq: 0,
    level: 0,
    vadPeak: 0,
    vadLastVoiceAt: 0,
    vadFirstVoiceAt: 0,
    vadCalibUntil: 0,
    vadCalibMax: 0,
    vadEnabled: false,
    phase: "idle", // idle | listening | transcribing | thinking | speaking
    captionText: "",
    captionPrev: "",
    hideSeq: 0,
    resumeSeq: 0,
    lastCaptionPress: 0,
    speechQueue: [],
    speaking: false,
    phraseBuf: "",
    streamText: "",
    pending: 0,
    spokenChars: 0,
    speechLimited: false,
    askStartedAt: 0,
    firstAudioLogged: false,
    agentMode: false,
    lastAgent: null,
    focused: true,
    visible: true,
    hudOpen: false,
    eventConns: [],
    lastSttMs: 0,
    lastTtsMs: 0,
    firstAudioMs: 0,
    question: null, // pending voice question: { kind: "jarvis"|"permission", id, sessionID, question, header, options, multiple, attempts, listening }
    qCapture: null,
    qSeq: 0,
    qToken: 0,
    wakeFlow: false, // manual/listen capture uses wake endpointing (short silence)
    waking: false, // wake word heard / PTT pressed; waiting for the daemon's command event
    wakeToken: 0,
    wakeSeen: [],
    wakeStatus: "",
    idleOffToken: 0,
  }

  // ---------------------------------------------------------------------------
  // Settings helpers
  // ---------------------------------------------------------------------------
  function getSettings() {
    const saved = Object.assign({}, settingsStore.Get() || {})
    // Migration: the first M2 build shipped a 900 ms pause, too short for mid-sentence pauses.
    if (saved.vadSilenceMs === 900) saved.vadSilenceMs = 1500
    // Migration v2: Silero v5 (local neural male) becomes the default voice; old "auto"/"edge"
    // choices were made before Silero existed.
    if (!saved.ttsVersion || saved.ttsVersion < 2) {
      saved.ttsVersion = 2
      saved.voiceEngine = "silero"
      if (!saved.sileroVoice) saved.sileroVoice = "aidar"
    }
    // Migration: the old default capped speech at 360 chars ("Остальное в чате."); now 0 = no limit.
    if (!saved.speechLimitVersion) {
      saved.speechLimitVersion = 1
      if (!saved.maxSpeechChars || Number(saved.maxSpeechChars) === 360) saved.maxSpeechChars = 0
    }
    // Migration: the previous caption phrase is now hidden by default (opt-in via the toggle).
    if (!saved.captionsHistoryVersion) {
      saved.captionsHistoryVersion = 1
      saved.showHistory = false
    }
    return Object.assign({}, DEFAULTS, saved)
  }

  function setSetting(key, value) {
    const next = Object.assign({}, getSettings(), { [key]: value })
    settingsStore.Set(next)
    log("setting", { [key]: value })
    if (key === "wakeEnabled") syncWake()
    notifyChanged()
  }

  function rpc(method, input) {
    const dir = state.directory || (Composer.Active() ? Composer.Directory() : undefined)
    const options = dir ? { directory: dir } : undefined
    return Server.RpcAsync("jarvis", method, input || {}, options).then((res) => {
      if (!res) throw new Error("rpc " + method + ": no response")
      if (res.ok === false) throw new Error(res.error || res.text || "rpc " + method + " failed (" + res.status + ")")
      const body = res.json !== undefined ? res.json : res.data
      if (body && typeof body === "object" && body.output !== undefined) return body.output
      return body
    })
  }

  function log(...parts) {
    const line = parts.map((p) => (typeof p === "string" ? p : JSON.stringify(p))).join(" ")
    try {
      Console.Log("[jarvis]", line)
    } catch {}
    rpc("probeLog", { line: new Date().toISOString() + " " + line }).catch(() => {})
  }

  function ttsArgs(text) {
    const s = getSettings()
    const args = { text, dir: state.directory || (Composer.Active() ? Composer.Directory() : ""), engine: s.voiceEngine }
    if (s.voiceEngine === "winrt") args.voice = s.pavelVoice || "Pavel"
    else if (s.voiceEngine === "edge") {
      args.voice = s.edgeVoice || "ru-RU-DmitryNeural"
      const r = Math.round(Number(s.rate) || 0)
      args.rate = (r >= 0 ? "+" : "") + r + "%"
    } else {
      args.engine = "silero"
      args.voice = s.sileroVoice || "aidar"
    }
    return args
  }

  // ---------------------------------------------------------------------------
  // Captions (v2: active phrase + previous dimmed, auto-hide, double-click off)
  // ---------------------------------------------------------------------------
  function setCaption(text, prev) {
    state.captionText = text || ""
    if (prev !== undefined) state.captionPrev = prev || ""
    notifyChanged()
  }

  function clearCaption() {
    state.captionText = ""
    state.captionPrev = ""
    notifyChanged()
  }

  function scheduleCaptionHide(delaySec) {
    const s = getSettings()
    if (!s.captionHideSec || s.captionHideSec <= 0) return
    const token = ++state.hideSeq
    const wait = delaySec !== undefined ? delaySec : s.captionHideSec
    task.delay(wait, () => {
      if (state.hideSeq !== token) return
      if (state.phase !== "idle" || state.capture || state.speaking || state.speechQueue.length) return
      clearCaption()
    })
  }

  function turnOff(reason, opts) {
    const quiet = Boolean(opts && opts.quiet)
    const pendingQuestion = state.question
    state.question = null
    state.qToken = (state.qToken || 0) + 1
    cancelQuestionCapture(true)
    if (pendingQuestion && pendingQuestion.kind !== "permission") {
      rpc("questionReply", { id: pendingQuestion.id, cancelled: true, reason: "jarvis-off" }).catch(() => {})
    }
    rpc("voiceState", { active: false, client: "desktop" }).catch(() => {})
    state.active = false
    state.wakeFlow = false
    state.waking = false
    state.wakeToken = (state.wakeToken || 0) + 1
    state.idleOffToken = (state.idleOffToken || 0) + 1
    state.captureSeq++
    state.hideSeq++
    state.resumeSeq++
    try {
      if (state.capture) state.capture.Cancel()
    } catch {}
    state.capture = null
    state.capturePending = false
    state.vadEnabled = false
    try {
      if (state.levelConn && state.levelConn.Disconnect) state.levelConn.Disconnect()
    } catch {}
    state.levelConn = null
    state.phase = "idle"
    state.speechQueue = []
    state.phraseBuf = ""
    state.streamText = ""
    state.pending = 0
    try {
      Audio.Stop()
      Audio.StopSpeaking()
    } catch {}
    clearCaption()
    log("jarvis off", { reason })
    if (!quiet) Toast.Info("Jarvis", "Джарвис выключен")
  }

  function onCaptionPress() {
    const now = System.Now()
    const delta = now - state.lastCaptionPress
    state.lastCaptionPress = now
    if (delta <= DOUBLE_CLICK_MS) {
      state.lastCaptionPress = 0
      turnOff("captions-double-click")
    }
  }

  // ---------------------------------------------------------------------------
  // Floating status indicator while the main window is unfocused, minimized or hidden.
  // The auxiliary window is transparent, frameless, always-on-top and click-through.
  // ---------------------------------------------------------------------------
  let hudRegistered = false
  if (typeof ctx.AddWindow === "function" && Windows) {
    try {
      ctx.AddWindow({
        id: "hud",
        title: "Jarvis",
        width: 300,
        height: 56,
        resizable: false,
        alwaysOnTop: true,
        frameless: true,
        transparent: true,
        clickThrough: true,
        render: (view) => renderHud(view),
      })
      hudRegistered = true
    } catch (error) {
      log("hud register failed", String((error && error.message) || error))
    }
  }

  function hudVisible() {
    if (!hudRegistered) return false
    if (!getSettings().showIndicator) return false
    if (state.focused && state.visible) return false
    return Boolean(state.active || state.waking || state.phase !== "idle")
  }

  function hudPosition() {
    const width = 300
    const height = 56
    const margin = 16
    try {
      const displays = Windows && typeof Windows.Displays === "function" ? Windows.Displays() : []
      if (displays && displays.length) {
        let target = displays.find((d) => d.primary) || displays[0]
        const bounds = typeof Windows.ParentBounds === "function" ? Windows.ParentBounds() : null
        if (bounds) {
          const cx = bounds.x + bounds.width / 2
          const cy = bounds.y + bounds.height / 2
          const hit = displays.find((d) => cx >= d.x && cx <= d.x + d.width && cy >= d.y && cy <= d.y + d.height)
          if (hit) target = hit
        }
        return {
          x: Math.round(target.workX + target.workWidth - width - margin),
          y: Math.round(target.workY + target.workHeight - height - margin),
          width,
          height,
        }
      }
    } catch {}
    return { width, height }
  }

  function syncHud() {
    if (!hudRegistered || !Windows) return
    const want = hudVisible()
    try {
      if (want && !state.hudOpen) {
        state.hudOpen = true
        Windows.Open("hud", Object.assign({ alwaysOnTop: true, clickThrough: true }, hudPosition()))
      } else if (!want && state.hudOpen) {
        state.hudOpen = false
        Windows.Close("hud")
      }
    } catch (error) {
      log("hud sync failed", String((error && error.message) || error))
    }
  }

  function notifyChanged() {
    changed.Fire()
    syncHud()
  }

  function hudStatus() {
    if (state.waking || state.phase === "listening") return { label: "Слушаю…", tone: "status-info" }
    if (state.phase === "transcribing") return { label: "Распознаю…", tone: "status-info" }
    if (state.phase === "thinking") return { label: "Думаю…", tone: "accent" }
    if (state.phase === "speaking") return { label: "Говорю…", tone: "status-success" }
    return { label: state.active ? "Джарвис на связи" : "Джарвис", tone: "text-strong" }
  }

  function renderHud(view) {
    const st = hudStatus()
    const text = SpeechText.stripMarkdown(state.captionText || "")
    const oneLine = text.length > 60 ? text.slice(0, 59) + "…" : text
    const version = `${changed.Version()}:${state.phase}:${state.waking}:${state.active}:${oneLine.length}:${view.dark}:${view.reducedMotion}`
    return view.Memo("jarvis-hud", version, () =>
      ui.box(
        { key: "jarvis-hud-root", w: "full", h: "full", direction: "row", align: "end", justify: "end", px: 8, pb: 8 },
        [
          ui.box(
            {
              key: "jarvis-hud-pill",
              direction: "row",
              align: "center",
              gap: 8,
              px: 12,
              py: 8,
              radius: 14,
              fill: "surface-1",
              border: "border-weak",
            },
            [
              ui.box({ key: "jarvis-hud-dot", w: 8, h: 8, radius: 4, fill: st.tone }),
              ui.text(st.label, { key: "jarvis-hud-label", size: 12, weight: "semibold", color: "text-strong" }),
              ...(oneLine
                ? [
                    ui.text(oneLine, {
                      key: "jarvis-hud-text",
                      size: 12,
                      color: "text-weak",
                      wrap: false,
                      maxLines: 1,
                      truncate: true,
                      maxW: 140,
                    }),
                  ]
                : []),
            ],
          ),
        ],
      ),
    )
  }

  try {
    if (ctx.FocusChanged && typeof ctx.FocusChanged.Connect === "function") {
      ctx.FocusChanged.Connect((focused) => {
        state.focused = Boolean(focused)
        syncHud()
      })
    }
  } catch {}
  try {
    if (App && App.VisibilityChanged && typeof App.VisibilityChanged.Connect === "function") {
      App.VisibilityChanged.Connect((visible) => {
        state.visible = Boolean(visible)
        syncHud()
      })
    }
  } catch {}

  ctx.AddSlot({
    id: "captions",
    at: "composer.before",
    render(view, props) {
      if (props) {
        // Draft (new chat) routes have no sessionId: clear the previous session so voice
        // prompts never leak into the chat that was open before.
        handleSessionScope(props.sessionId || undefined, Boolean(props.draft), props.directory)
      }
      try {
        if (Composer.Active() && !state.sessionId) checkAgentMode(Composer.Agent(), "render")
      } catch {}
      const text = state.captionText
      if (!text) return null
      const s = getSettings()
      const prev = s.showHistory && state.captionPrev && state.captionPrev !== text ? state.captionPrev : ""
      const version = `${text.length}:${prev.length}:${view.dark}:${view.reducedMotion}:${state.phase}:${s.showHistory}`
      return view.Memo("jarvis-captions", version, () =>
        ui.box(
          { key: "jarvis-caption-row", w: "full", direction: "row", justify: "center", pb: 8 },
          [
            ui.col(
              {
                key: "jarvis-caption-pill",
                px: 14,
                py: 8,
                radius: 14,
                // Never wider than the composer column (the slot's full width): the pill hugs
                // short captions and shrinks to the available width for long ones, wrapping text.
                shrink: true,
                gap: 2,
                align: "center",
                fill: "surface-1",
                border: "border-weak",
                role: "button",
                label: "Субтитры Jarvis. Двойной клик — выключить Джарвиса",
                help: "Двойной клик — выключить Джарвиса",
                cursor: "pointer",
                enter: "fade slide-up",
                exit: "fade blur",
                onPress: view.Handler(() => onCaptionPress()),
              },
              [
                ...(prev
                  ? [
                      ui.text(prev, {
                        key: "prev",
                        size: 11,
                        color: "text-weak",
                        wrap: false,
                        maxLines: 1,
                        truncate: true,
                        maxW: 692,
                        shrink: true,
                        textAlign: "center",
                      }),
                    ]
                  : []),
                ui.text(text, {
                  key: "active",
                  size: 13,
                  color: "text-strong",
                  wrap: true,
                  maxW: 692,
                  shrink: true,
                  textAlign: "center",
                }),
              ],
            ),
          ],
        ),
      )
    },
  })

  // ---------------------------------------------------------------------------
  // Session scope: agent mode and voice state belong to one session at a time.
  // Switching sessions stops voice in the old one; the new session's agent is read
  // from the server (never from another session's composer state).
  // ---------------------------------------------------------------------------
  function scopeKey() {
    return state.sessionId ? "s:" + state.sessionId : "d:" + String(state.directory || "") + ":" + (state.isDraft ? "1" : "0")
  }

  function fallbackSessionAgent(sid, epoch) {
    task.delay(0.05, () => {
      if (state.sessionId !== sid || state.agentEpoch !== epoch) return
      try {
        if (Composer.Active()) checkAgentMode(Composer.Agent(), "agent-fallback")
      } catch {}
    })
  }

  function fetchSessionAgent(sid) {
    const epoch = ++state.agentEpoch
    if (!sid) return
    rpc("sessionAgent", { sessionID: sid })
      .then((res) => {
        if (state.sessionId !== sid || state.agentEpoch !== epoch) return
        const agent = String((res && res.agent) || "").trim()
        if (agent) checkAgentMode(agent, "session-info")
        else fallbackSessionAgent(sid, epoch)
      })
      .catch((error) => {
        log("session agent fetch error", String((error && error.message) || error))
        if (state.sessionId === sid && state.agentEpoch === epoch) fallbackSessionAgent(sid, epoch)
      })
  }

  function handleSessionScope(nextSid, nextDraft, directory) {
    const prevSid = state.sessionId
    const prevDraft = state.isDraft
    if (nextSid === prevSid && Boolean(nextDraft) === Boolean(prevDraft)) {
      if (directory) state.directory = directory
      return
    }
    // Draft -> its freshly created session stays the same conversation: don't cut voice.
    const adopting = !prevSid && Boolean(nextSid) && (state.pendingSessionID === nextSid || state.jarvisSessionID === nextSid)
    const hadVoice =
      state.active ||
      state.capture ||
      state.capturePending ||
      state.speaking ||
      state.speechQueue.length > 0 ||
      state.pending > 0 ||
      Boolean(state.question) ||
      state.phase !== "idle"
    if (!adopting) {
      if (hadVoice) turnOff("session-switch", { quiet: true })
      state.jarvisSessionID = null
      state.pendingSessionID = null
      state.agentMode = false
      state.lastAgent = null
      state.agentEpoch++
      // The one-shot "no auto-start" belongs only to the fresh draft opened by jarvis_new_session.
      if (nextSid) state.suppressInitialAgent = false
    }
    state.sessionId = nextSid
    state.isDraft = Boolean(nextDraft)
    if (directory) state.directory = directory
    state.idleOffToken = (state.idleOffToken || 0) + 1
    log("session scope", { sessionId: nextSid || null, draft: Boolean(nextDraft), dir: directory || null, adopting })
    if (nextSid) {
      if (adopting) state.pendingSessionID = null
      fetchSessionAgent(nextSid)
    } else {
      const draftToken = Boolean(nextDraft)
      task.defer(() => {
        if (state.sessionId || state.isDraft !== draftToken) return
        try {
          if (Composer.Active()) checkAgentMode(Composer.Agent(), "draft-scope")
        } catch {}
      })
    }
    notifyChanged()
  }

  // ---------------------------------------------------------------------------
  // Agent mode: selecting the "jarvis" agent turns voice mode on (starts listening);
  // switching to any other agent turns it off.
  // ---------------------------------------------------------------------------
  function checkAgentMode(agent, source) {
    const name = agent || null
    if (state.suppressInitialAgent && source === "event") {
      state.suppressInitialAgent = false
      state.lastAgent = null
    }
    const token = `${scopeKey()}|${name || ""}`
    if (token === state.lastAgent) return
    state.lastAgent = token
    if (name === "jarvis") {
      if (state.suppressInitialAgent && source !== "event") {
        state.agentMode = false
        log("agent auto-start suppressed", { source, sessionID: state.sessionId || null })
        return
      }
      state.agentMode = true
      log("agent mode on", { source, sessionID: state.sessionId || null })
      if (!state.capture && !state.capturePending && state.active !== true) {
        if (source === "render" || source === "draft-scope" || source === "session-info" || source === "agent-fallback") {
          const tokenScope = scopeKey()
          task.defer(() => {
            if (state.agentMode && scopeKey() === tokenScope && !state.capture && !state.capturePending) void startListening()
          })
        } else void startListening()
      }
    } else if (state.agentMode) {
      state.agentMode = false
      log("agent mode off", { source, agent: name })
      turnOff("agent-changed")
    } else if (state.suppressInitialAgent) {
      state.suppressInitialAgent = false
    }
  }

  // ---------------------------------------------------------------------------
  // Speech sanitizer + phrase splitter (voice the visible assistant text only).
  // speech-text.js: stripMarkdown for captions, normalizeNumbersRu for synthesis (Silero skips digits).
  // ---------------------------------------------------------------------------
  function enqueueSpeech(display, raw) {
    if (!display || !state.active) return
    const s = getSettings()
    const max = Math.max(0, Number(s.maxSpeechChars) || 0)
    if (state.speechLimited) return
    // 0 disables the limit: the whole visible answer is voiced.
    if (max > 0 && state.spokenChars > 0 && state.spokenChars + display.length > max) {
      state.speechLimited = true
      state.speechQueue.push({ display: "Остальное в чате.", parts: [{ lang: "ru", say: "Остальное в чате." }] })
      if (!state.speaking) void speakLoop()
      return
    }
    const parts = SpeechText.speechParts(raw || display)
    if (!parts.length) return
    state.spokenChars += display.length
    state.speechQueue.push({ display, parts })
    if (!state.speaking) void speakLoop()
  }

  // One speech segment: Russian via the configured voice chain, English via Piper/Edge or the
  // transliteration fallback (so English is never silent even without the English model).
  async function synthesizeSpeechPart(part, s) {
    if (part.lang === "en" && part.say) {
      const mode = String(s.englishVoice || "piper")
      if (mode !== "translit") {
        try {
          const engine = mode === "edge-en" ? "edge-en" : "piper"
          const args = {
            text: part.say,
            dir: state.directory || (Composer.Active() ? Composer.Directory() : ""),
            engine,
            voice: engine === "edge-en" ? "en-US-GuyNeural" : "ryan",
          }
          const out = await rpc("synthesize", args)
          if (out && out.path) return out
        } catch (error) {
          log("english tts failed", { mode, error: String((error && error.message) || error) })
        }
      }
      const fallback = SpeechText.cleanForSpeech(part.say)
      if (!fallback) throw new Error("empty english segment")
      return rpc("synthesize", ttsArgs(fallback))
    }
    return rpc("synthesize", ttsArgs(part.say))
  }

  function flushPhrases(force) {
    if (!state.active) {
      state.phraseBuf = ""
      return
    }
    for (;;) {
      const buf = state.phraseBuf
      if (!buf.trim()) break
      let piece = null
      const m = buf.match(/^[\s\S]*?[.!?…]+(?=\s|$)/)
      if (m) piece = m[0]
      else if (buf.length > 180) {
        const cut = buf.lastIndexOf(" ", 160)
        if (cut > 40) piece = buf.slice(0, cut)
      }
      if (!piece && force) piece = buf
      if (!piece) break
      state.phraseBuf = buf.slice(piece.length)
      const display = SpeechText.stripMarkdown(piece)
      if (display) enqueueSpeech(display, piece)
    }
    if (force) state.phraseBuf = ""
  }

  function prepareSpeechItem(item) {
    if (!item.__parts) {
      item.__parts = Array.isArray(item.parts) ? item.parts : SpeechText.speechParts(item.say || item.display)
      item.__synth = []
    }
    return item
  }

  // Start synthesis ahead of playback (parts + the next queued phrase), so switching between the
  // Russian and English voices does not leave audible pauses while Piper loads the model.
  function warmSpeechItem(item) {
    if (!item || !state.active) return
    const prepared = prepareSpeechItem(item)
    const s = getSettings()
    for (let i = 0; i < Math.min(2, prepared.__parts.length); i++) {
      if (!prepared.__synth[i]) {
        const promise = synthesizeSpeechPart(prepared.__parts[i], s)
        promise.catch(() => {})
        prepared.__synth[i] = promise
      }
    }
  }

  async function speakLoop() {
    if (state.speaking) return
    state.speaking = true
    try {
      while (state.active && state.speechQueue.length) {
        const shifted = state.speechQueue.shift()
        const item = prepareSpeechItem(
          typeof shifted === "string" ? { display: shifted, parts: SpeechText.speechParts(shifted) } : shifted,
        )
        const phrase = item.display
        const parts = item.__parts
        state.phase = "speaking"
        state.hideSeq++
        setCaption(phrase, state.captionText && state.captionText !== phrase ? state.captionText : undefined)
        const s = getSettings()
        if (!parts.length) continue
        warmSpeechItem(item)
        if (state.speechQueue.length) warmSpeechItem(state.speechQueue[0])
        for (let i = 0; i < parts.length; i++) {
          if (!state.active) break
          if (!item.__synth[i]) {
            const promise = synthesizeSpeechPart(parts[i], s)
            promise.catch(() => {})
            item.__synth[i] = promise
          }
          if (i + 2 < parts.length && !item.__synth[i + 2]) {
            const ahead = synthesizeSpeechPart(parts[i + 2], s)
            ahead.catch(() => {})
            item.__synth[i + 2] = ahead
          }
          try {
            const out = await item.__synth[i]
            if (!state.active) break
            state.lastTtsMs = (out && out.ms) || 0
            if (!state.firstAudioLogged) {
              state.firstAudioLogged = true
              state.firstAudioMs = state.askStartedAt ? System.Now() - state.askStartedAt : 0
              log("first audio", { ms: state.firstAudioMs, ttsMs: state.lastTtsMs })
            }
            if (out && out.path) await Audio.PlayFileAsync(out.path, { volume: Math.max(0, Math.min(1, Number(s.volume) || 1)) })
          } catch (error) {
            log("speak error", String((error && error.message) || error))
            // Edge forced by the user may be unavailable: tell once via caption.
            if (s.voiceEngine === "edge") setCaption("Edge недоступен. Выберите «Авто» или Pavel в настройках.")
          }
        }
      }
    } finally {
      state.speaking = false
      if (state.active && state.phase === "speaking" && state.pending <= 0 && !state.speechQueue.length) state.phase = "idle"
      notifyChanged()
      if (state.question && !state.question.listening && !state.speaking && !state.speechQueue.length) {
        // The question and its options have been spoken: listen for the voice answer.
        void startQuestionListening()
      } else if (state.pending <= 0 && !state.speaking && !state.speechQueue.length && !state.waking) {
        scheduleCaptionHide()
        scheduleAutoResume()
      }
      deactivateIfIdle()
    }
  }

  // ---------------------------------------------------------------------------
  // Event stream: only visible assistant text (session.text.*) is voiced.
  // ---------------------------------------------------------------------------
  function isJarvisEvent(data) {
    if (!state.jarvisSessionID || !data || data.sessionID !== state.jarvisSessionID || !state.active) return false
    // Only voice the session that is currently visible in the window.
    return !state.sessionId || data.sessionID === state.sessionId
  }

  function bindEvents() {
    const sub = (prefix, fn) => state.eventConns.push(Server.OnEvent(prefix).Connect(fn))
    sub("session.agent.selected", (event) => {
      const d = (event && event.data) || {}
      if (!d.sessionID || d.sessionID !== state.sessionId) return
      state.agentEpoch++
      checkAgentMode(d.agent, "event")
    })
    sub("session.text.delta", (event) => {
      const d = (event && event.data) || {}
      if (!isJarvisEvent(d)) return
      state.streamText += String(d.delta || "")
      state.phraseBuf += String(d.delta || "")
      flushPhrases(false)
    })
    sub("session.text.ended", (event) => {
      const d = (event && event.data) || {}
      if (!isJarvisEvent(d)) return
      flushPhrases(true)
    })
    const finish = (event, kind) => {
      const d = (event && event.data) || {}
      if (!isJarvisEvent(d)) return
      flushPhrases(true)
      state.pending = Math.max(0, state.pending - 1)
      log("execution", { kind, pending: state.pending, queued: state.speechQueue.length })
      if (state.pending === 0) {
        const txt = state.streamText.trim()
        state.streamText = ""
        if (!txt) setCaption("Готово.")
        if (state.phase === "thinking" && !state.speaking && !state.speechQueue.length) state.phase = "idle"
        if (!state.speaking && !state.speechQueue.length) {
          scheduleCaptionHide()
          scheduleAutoResume()
          deactivateIfIdle()
        }
      }
      notifyChanged()
    }
    sub("session.execution.started", (event) => {
      const d = (event && event.data) || {}
      if (state.jarvisSessionID && d.sessionID === state.jarvisSessionID && state.active) {
        state.pending += 1
        if (state.phase !== "speaking") state.phase = "thinking"
      }
    })
    sub("session.execution.succeeded", (event) => finish(event, "succeeded"))
    sub("session.execution.failed", (event) => finish(event, "failed"))
    sub("session.execution.interrupted", (event) => {
      const d = (event && event.data) || {}
      if (!isJarvisEvent(d)) return
      state.pending = 0
      state.speechQueue = []
      state.phraseBuf = ""
      state.streamText = ""
      Audio.Stop()
      setCaption("Остановил.")
      state.phase = "idle"
      scheduleCaptionHide()
      scheduleAutoResume()
      deactivateIfIdle()
    })
    // Jarvis agent tools -> window events (server plugin RPC events, see jarvis/src/rpc.ts).
    sub("rpc.jarvis.", (event) => {
      const type = String((event && event.type) || "")
      const d = (event && event.data) || {}
      if (type === "rpc.jarvis.turnOff") onAgentTurnOff(d)
      else if (type === "rpc.jarvis.newSession") onNewSessionEvent(d)
      else if (type === "rpc.jarvis.question") onQuestionEvent(d)
      else if (type === "rpc.jarvis.wake") onWakeEvent(d)
    })
    sub("permission.asked", (event) => {
      const d = (event && event.data) || {}
      onPermissionAsked(d)
    })
    sub("permission.replied", (event) => {
      const d = (event && event.data) || {}
      onPermissionReplied(d)
    })
  }
  bindEvents()

  // ---------------------------------------------------------------------------
  // Voice loop: /jarvis -> record -> /jarvis -> STT -> ask -> voiced captions
  // In agent mode with hands-free: VAD auto-stop + auto-resume after the answer.
  // ---------------------------------------------------------------------------
  function bytesToBase64(bytes) {
    const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"
    let out = ""
    const len = bytes.length
    for (let i = 0; i < len; i += 3) {
      const b0 = bytes[i]
      const b1 = i + 1 < len ? bytes[i + 1] : 0
      const b2 = i + 2 < len ? bytes[i + 2] : 0
      out += chars[b0 >> 2]
      out += chars[((b0 & 3) << 4) | (b1 >> 4)]
      out += i + 1 < len ? chars[((b1 & 15) << 2) | (b2 >> 6)] : "="
      out += i + 2 < len ? chars[b2 & 63] : "="
    }
    return out
  }

  const STOP_RE = /^(стоп|отмена|отмени|хватит|остановись|останови|остановить|останови работу|прекрати|перестань|замолчи|помолчи|прерви|прервись|тихо|стой|стоп джарвис|джарвис стоп|джарвис остановись)[.!?]*$/i
  const OFF_RE = /(выключи(сь)?|отключи(сь)?|заверши( работу)?)\s*(джарвис[а]?|jarvis)?[.!?]*$|^выключи джарвиса/i
  const NEW_SESSION_RE =
    /^(?:(?:пожалуйста|окей|ок|эй)[\s,!]+)*(?:(?:джарвис|jarvis)[\s,!]+)?(?:(?:открой|открыть|открывай|создай|создать|создавай|запусти|запустить|начни|начать|давай|сделай|нужна|нужен|хочу)[\s,]+)?(?:мне[\s,]+)?(?:новую|новый|новое|свежую|свежий|свежее)[\s,]+(?:сессию|чат|беседу|диалог|разговор)(?:[\s,]+пожалуйста)?[.!?]*$|^(?:новая|новый|свежая|свежий)[\s,]+(?:сессия|чат)[.!?]*$/i

  function openNewSession(reason) {
    const dir = state.directory || (Composer.Active() ? Composer.Directory() : undefined)
    log("new session", { reason, dir: dir || null })
    if (state.active || state.capture || state.capturePending || state.speaking || state.question || state.phase !== "idle") {
      turnOff("new-session", { quiet: true })
    } else {
      rpc("voiceState", { active: false, client: "desktop" }).catch(() => {})
    }
    state.jarvisSessionID = null
    state.pendingSessionID = null
    state.agentMode = false
    state.lastAgent = null
    state.suppressInitialAgent = true
    try {
      const opened = dir ? Tabs.Open({ directory: dir }) : Tabs.Open({})
      log("new session tab", { opened: Boolean(opened), dir: dir || null })
      Toast.Info("Jarvis", "Новая сессия")
    } catch (error) {
      log("new session open failed", String((error && error.message) || error))
      Toast.Error("Jarvis", "Не удалось открыть новую сессию")
    }
  }

  function onNewSessionEvent(d) {
    const sid = String((d && d.sessionID) || "")
    if (sid && state.sessionId && sid !== state.sessionId) return
    if (sid && !state.sessionId && state.jarvisSessionID && sid !== state.jarvisSessionID) return
    log("agent tool newSession", { sessionID: sid || null })
    openNewSession("agent-tool")
  }
  const ANSWER_CANCEL_RE = /^(отмена|отмени|стоп|хватит|не надо|передумал|назад|cancel|остановись|останови|прекрати|перестань)[.!?]*$/i
  const PERMISSION_YES_RE = /^(да|ага|угу|конечно|разрешаю|разреши|подтверждаю|можно|давай|ок|окей|хорошо)[.!?]*$/i
  const PERMISSION_NO_RE = /^(нет|неа|не|нельзя|запрещаю|запрети|отмена|отмени|отклоняю|отклони|не разрешаю|стоп)[.!?]*$/i

  function stripWakeWord(text) {
    let t = String(text || "").trim()
    t = t.replace(/^(эй[\s,]+)?(джарвис|джарвиз|jarvis)[\s,!.:—–-]*/i, "")
    return t.trim()
  }

  function stopLevelTracking() {
    try {
      if (state.levelConn && state.levelConn.Disconnect) state.levelConn.Disconnect()
    } catch {}
    state.levelConn = null
  }

  async function vadLoop(seq) {
    while (state.capture && state.captureSeq === seq && state.vadEnabled) {
      const now = System.Now()
      const s = getSettings()
      if (now < state.vadCalibUntil) {
        if (state.level > state.vadCalibMax) state.vadCalibMax = state.level
        await task.wait(0.08)
        continue
      }
      const threshold = Math.max(Number(s.vadThreshold) || 0.006, state.vadCalibMax * 3.5, 0.0025)
      if (state.level > threshold) {
        if (state.level > state.vadPeak) state.vadPeak = state.level
        if (!state.vadFirstVoiceAt) state.vadFirstVoiceAt = now
        state.vadLastVoiceAt = now
      } else if (state.vadPeak >= threshold && now - state.vadLastVoiceAt >= (state.wakeFlow ? 600 : Math.max(300, Number(s.vadSilenceMs) || 1500))) {
        const voicedMs = state.vadLastVoiceAt - state.vadFirstVoiceAt
        if (voicedMs < 250) {
          // Too short to be speech (a click or a cough): keep listening.
          state.vadPeak = 0
          state.vadFirstVoiceAt = 0
          state.vadLastVoiceAt = 0
        } else {
          log("vad auto-send", {
            peak: Number(state.vadPeak.toFixed(4)),
            noise: Number(state.vadCalibMax.toFixed(4)),
            threshold: Number(threshold.toFixed(4)),
            voicedMs,
          })
          void stopAndSend()
          return
        }
      }
      await task.wait(0.08)
    }
  }

  async function startListening(wake) {
    if (state.capture || state.capturePending) return
    if (state.question) return
    state.capturePending = true
    state.active = true
    state.waking = false
    state.wakeFlow = wake === true
    state.wakeToken = (state.wakeToken || 0) + 1
    state.idleOffToken = (state.idleOffToken || 0) + 1
    rpc("voiceState", { active: true, sessionID: state.sessionId || state.jarvisSessionID || "", client: "desktop" }).then((res) => { if (res && res.ok === false) turnOff("busy", { quiet: true }) }).catch(() => {})
    syncWake()
    state.hideSeq++
    state.resumeSeq++
    state.phase = "listening"
    state.phraseBuf = ""
    state.streamText = ""
    state.speechQueue = []
    state.vadPeak = 0
    state.vadLastVoiceAt = 0
    state.vadFirstVoiceAt = 0
    state.vadCalibMax = 0
    state.level = 0
    state.vadCalibUntil = System.Now() + 350
    try {
      Audio.Stop()
    } catch {}
    setCaption("🎙 Слушаю…", state.captionText && !state.captionText.startsWith("🎙") ? state.captionText : undefined)
    try {
      const handle = await Audio.StartCaptureAsync({ sampleRate: 16000, channels: 1, format: "wav", maxSeconds: state.wakeFlow ? 14 : 30 })
      state.capturePending = false
      if (!handle) {
        state.phase = "idle"
        setCaption("Микрофон недоступен")
        return
      }
      if (!state.active) {
        try {
          handle.Cancel()
        } catch {}
        return
      }
      const seq = ++state.captureSeq
      state.capture = handle
      state.levelConn = handle.Level.Connect((level) => {
        state.level = level
        if (System.Now() < state.vadCalibUntil && level > state.vadCalibMax) state.vadCalibMax = level
        // Any voice-like level cancels the pending "turn off after silence" timer.
        if (level > Math.max(Number(getSettings().vadThreshold) || 0.006, 0.0025)) {
          state.idleOffToken = (state.idleOffToken || 0) + 1
        }
      })
      state.vadEnabled = (state.agentMode && getSettings().handsFree) || state.wakeFlow
      log("listening started", { vad: state.vadEnabled, wake: state.wakeFlow })
      if (state.vadEnabled) void vadLoop(seq)
      else {
        // Safety stop before the host capture limit (manual toggle mode).
        task.delay(state.wakeFlow ? 13 : 28, () => {
          if (state.capture && state.captureSeq === seq) void stopAndSend()
        })
      }
    } catch (error) {
      state.capturePending = false
      state.phase = "idle"
      setCaption("Ошибка микрофона")
      log("capture error", String(error))
    }
  }

  function scheduleAutoResume(delaySec) {
    const s = getSettings()
    if (!state.active || !state.agentMode || !s.autoResume) return
    if (state.waking) return
    if (state.question) return
    if (state.capture || state.capturePending || state.speaking || state.speechQueue.length || state.pending > 0) return
    if (state.phase === "listening" || state.phase === "transcribing" || state.phase === "thinking") return
    const token = ++state.resumeSeq
    task.delay(delaySec !== undefined ? delaySec : 0.4, () => {
      if (state.resumeSeq !== token) return
      if (!state.active || !state.agentMode || !getSettings().autoResume) return
      if (state.waking || state.question) return
      if (state.capture || state.capturePending || state.speaking || state.speechQueue.length || state.pending > 0) return
      log("auto-resume listening")
      void startListening()
      armIdleOff()
    })
  }

  // After an answer Jarvis keeps listening for a few seconds; if the user stays silent, turn off.
  function armIdleOff() {
    const sec = Number(getSettings().idleOffSec)
    const token = (state.idleOffToken = (state.idleOffToken || 0) + 1)
    if (!sec || sec <= 0) return
    task.delay(sec, () => {
      if (state.idleOffToken !== token) return
      if (!state.active || !state.agentMode) return
      if (state.speaking || state.speechQueue.length || state.pending > 0) return
      if (state.question || state.waking) return
      if (!state.capture) return
      log("idle off", { sec })
      turnOff("idle-timeout")
    })
  }

  async function resolveTargetSession() {
    if (state.sessionId) return state.sessionId
    const created = await rpc("sessionEnsure", { title: "Джарвис" })
    const sid = created && created.sessionID
    if (sid) {
      state.pendingSessionID = sid
      try {
        Tabs.Open({ sessionId: sid })
      } catch {}
    }
    return sid
  }

  async function transcribeWithFallback(audioBase64) {
    const s = getSettings()
    const first = await rpc("transcribe", { audioBase64, mime: "audio/wav", language: "ru", engine: s.sttEngine })
    let out = first
    if ((!out || !out.text || !out.text.trim()) && s.sttEngine === "auto") {
      log("stt empty, retry opencode")
      out = await rpc("transcribe", { audioBase64, mime: "audio/wav", language: "ru", engine: "opencode" })
    }
    return out || { text: "", ms: 0 }
  }

  async function stopAndSend() {
    const handle = state.capture
    if (!handle) return
    state.capture = null
    state.wakeFlow = false
    state.captureSeq++
    state.vadEnabled = false
    stopLevelTracking()
    state.phase = "transcribing"
    setCaption("Распознаю…")
    let text = ""
    try {
      const bytes = await handle.StopAsync()
      if (!bytes || !bytes.length) {
        setCaption("Пустая запись. Повторите /jarvis.")
        state.phase = "idle"
        scheduleAutoResume(0.6)
        return
      }
      const audioBase64 = bytesToBase64(bytes)
      log("captured", { bytes: bytes.length, peak: Number(state.vadPeak.toFixed(4)), noise: Number(state.vadCalibMax.toFixed(4)) })
      const out = await transcribeWithFallback(audioBase64)
      state.lastSttMs = out.ms || 0
      text = String(out.text || "").trim()
      log("stt", { ms: out.ms, chars: text.length, provider: out.provider, text })
    } catch (error) {
      log("stt error", String((error && error.message) || error))
      setCaption("Не удалось распознать речь")
      state.phase = "idle"
      scheduleAutoResume(1.0)
      return
    }
    if (!text) {
      setCaption("Не расслышал. Повторите /jarvis.")
      state.phase = "idle"
      scheduleCaptionHide()
      scheduleAutoResume(0.6)
      return
    }
    if (NEW_SESSION_RE.test(text) && text.length < 80) {
      openNewSession("voice-intent")
      return
    }
    if (OFF_RE.test(text) && text.length < 60) {
      if (state.jarvisSessionID) rpc("interrupt", { sessionID: state.jarvisSessionID }).catch(() => {})
      turnOff("voice-intent")
      return
    }
    if (STOP_RE.test(text)) {
      await stopAll()
      return
    }
    await askText(text)
  }

  async function askText(text) {
    state.phase = "thinking"
    setCaption("💭 Думаю…")
    try {
      const sid = await resolveTargetSession()
      if (!sid) throw new Error("no session")
      state.jarvisSessionID = sid
      state.streamText = ""
      state.phraseBuf = ""
      state.spokenChars = 0
      state.speechLimited = false
      state.askStartedAt = System.Now()
      state.firstAudioLogged = false
      if (state.pending < 0) state.pending = 0
      await rpc("ask", { sessionID: sid, text, delivery: "steer", voice: true })
      log("asked", { sessionID: sid, chars: text.length, dir: state.directory || null })
    } catch (error) {
      state.pending = 0
      state.phase = "idle"
      log("ask error", String((error && error.message) || error))
      setCaption("Ошибка отправки: " + String((error && error.message) || error).slice(0, 80))
    }
  }

  async function jarvisToggle() {
    if (state.capture) {
      await stopAndSend()
      return
    }
    await startListening()
  }

  async function stopAll() {
    if (state.question) cancelQuestion("user-stop")
    state.waking = false
    state.wakeFlow = false
    state.wakeToken = (state.wakeToken || 0) + 1
    state.idleOffToken = (state.idleOffToken || 0) + 1
    const hadCapture = Boolean(state.capture)
    if (hadCapture) {
      state.captureSeq++
      state.vadEnabled = false
      try {
        state.capture.Cancel()
      } catch {}
      state.capture = null
      stopLevelTracking()
    }
    try {
      Audio.Stop()
    } catch {}
    state.speechQueue = []
    state.phraseBuf = ""
    state.streamText = ""
    state.pending = 0
    if (!hadCapture && state.jarvisSessionID) {
      try {
        await rpc("interrupt", { sessionID: state.jarvisSessionID })
      } catch {}
    }
    setCaption("Остановил.")
    state.phase = "idle"
    state.hideSeq++
    state.resumeSeq++
    scheduleCaptionHide()
    if (state.agentMode) task.delay(0.9, () => scheduleAutoResume())
    deactivateIfIdle()
  }

  // ---------------------------------------------------------------------------
  // Jarvis agent tools: turn-off event and voice questions (jarvis_question).
  // Server emits rpc.jarvis.turnOff / rpc.jarvis.question; answers go back via questionReply.
  // ---------------------------------------------------------------------------
  function onAgentTurnOff(d) {
    const sid = String((d && d.sessionID) || "")
    if (sid && state.sessionId && sid !== state.sessionId) return
    if (sid && !state.sessionId && state.jarvisSessionID && sid !== state.jarvisSessionID) return
    log("agent tool turnOff", { sessionID: sid || null })
    if (!state.active && !state.question && !state.qCapture) return
    turnOff("agent-tool")
  }

  function cancelQuestionCapture(cancelHandle) {
    const cap = state.qCapture
    if (!cap) return
    state.qCapture = null
    state.qSeq++
    try {
      if (cap.levelConn && cap.levelConn.Disconnect) cap.levelConn.Disconnect()
    } catch {}
    if (cancelHandle) {
      try {
        cap.handle.Cancel()
      } catch {}
    }
  }

  function cancelQuestion(reason) {
    const q = state.question
    if (!q) return
    state.question = null
    state.qToken = (state.qToken || 0) + 1
    cancelQuestionCapture(true)
    // Permission requests are never answered by voice on cancel/timeout: they stay for manual reply.
    if (q.kind !== "permission") {
      rpc("questionReply", { id: q.id, cancelled: true, reason: reason || "cancel" }).catch(() => {})
    }
    log("question cancelled", { id: q.id, kind: q.kind || "jarvis", reason: reason || "cancel" })
    state.phase = "idle"
    if (reason === "timeout") setCaption(q.kind === "permission" ? "Запрос разрешения оставлен в чате." : "Не дождался ответа.")
    else if (q.kind === "permission" && reason === "user-stop") setCaption("Запрос разрешения оставлен в чате.")
    notifyChanged()
    scheduleCaptionHide()
  }

  // Shared voice question pipeline for jarvis_question and permission.asked: speak the question and
  // options, then listen for the answer (startQuestionListening after the speech queue drains).
  function startVoiceQuestion(q) {
    if (state.question) cancelQuestion("superseded")
    state.idleOffToken = (state.idleOffToken || 0) + 1
    state.qToken = (state.qToken || 0) + 1
    const token = state.qToken
    state.question = q
    log(q.kind === "permission" ? "permission ask" : "question asked", {
      id: q.id,
      options: q.options.length,
      multiple: q.multiple,
      sessionID: q.sessionID || null,
    })
    task.delay(q.timeoutSec + 0.3, () => {
      if (state.qToken !== token || !state.question) return
      cancelQuestion("timeout")
    })
    state.spokenChars = 0
    state.speechLimited = false
    const display = SpeechText.stripMarkdown(q.question) || q.question
    enqueueSpeech(display, q.question)
    if (q.options.length) {
      const labels = q.options.map((o) => o.label)
      const rawOptions = "Варианты: " + labels.join(", ") + "."
      enqueueSpeech("Варианты: " + labels.join(", ") + ".", rawOptions)
    }
    notifyChanged()
  }

  function onQuestionEvent(d) {
    if (!d || !d.id) return
    const sid = String(d.sessionID || "")
    // Another client (the paired phone) may own the active call: an inactive or differently
    // scoped desktop window must not cancel its question; only this window's active session answers.
    if (!state.active) return
    if (sid && state.sessionId && sid !== state.sessionId) return
    if (sid && !state.sessionId && state.jarvisSessionID && sid !== state.jarvisSessionID) return
    const options = Array.isArray(d.options)
      ? d.options
          .map((o) =>
            typeof o === "string"
              ? { label: o }
              : { label: String((o && o.label) || ""), description: String((o && o.description) || "") },
          )
          .filter((o) => o.label.trim())
      : []
    const questionText = String(d.question || "").trim()
    if (!questionText) {
      rpc("questionReply", { id: d.id, cancelled: true, reason: "empty-question" }).catch(() => {})
      return
    }
    startVoiceQuestion({
      kind: "jarvis",
      id: String(d.id),
      sessionID: sid,
      question: questionText,
      header: String(d.header || ""),
      options,
      multiple: Boolean(d.multiple),
      attempts: 0,
      listening: false,
      timeoutSec: Math.max(20, Math.min(120, Number(d.timeoutSec) || 60)),
    })
  }

  // ---------------------------------------------------------------------------
  // Voice permission confirmation (permission.asked -> speak -> yes/no -> permissionReply).
  // Guards: only explicit "да/разрешаю" or "нет/запрещаю"; only "once" or "reject", never
  // "always"; timeout/cancel leaves the request for manual reply; TTS finishes before listening.
  // ---------------------------------------------------------------------------
  function onPermissionAsked(d) {
    if (!d || !d.id) return
    if (!state.active) return
    const sid = String(d.sessionID || "")
    if (sid && state.sessionId && sid !== state.sessionId) return
    if (sid && !state.sessionId && state.jarvisSessionID && sid !== state.jarvisSessionID) return
    const action = String(d.action || "действие")
    const resources = Array.isArray(d.resources) ? d.resources.map((r) => String(r)).filter(Boolean) : []
    const brief = resources.slice(0, 2).join(", ").slice(0, 120)
    const questionText = `Запрос разрешения: ${action}${brief ? " — " + brief : ""}. Разрешить?`
    startVoiceQuestion({
      kind: "permission",
      id: String(d.id),
      sessionID: sid,
      question: questionText,
      header: "Разрешение",
      options: [{ label: "Да" }, { label: "Нет" }],
      multiple: false,
      attempts: 0,
      listening: false,
      timeoutSec: 25,
    })
  }

  function onPermissionReplied(d) {
    const q = state.question
    if (!q || q.kind !== "permission" || !d) return
    const id = String(d.requestID || d.id || "")
    if (id && id !== q.id) return
    state.question = null
    state.qToken = (state.qToken || 0) + 1
    cancelQuestionCapture(true)
    log("permission replied elsewhere", { id: q.id })
    state.phase = "idle"
    setCaption("Разрешение обработано в чате.")
    notifyChanged()
    scheduleCaptionHide()
  }

  async function startQuestionListening() {
    const q = state.question
    if (!q || !state.active || state.qCapture) return
    const token = state.qToken
    q.listening = true
    state.phase = "listening"
    setCaption("🎙 Слушаю ответ…", state.captionText && !state.captionText.startsWith("🎙") ? state.captionText : undefined)
    log("question listen", { id: q.id, attempt: q.attempts + 1 })
    try {
      Audio.Stop()
    } catch {}
    try {
      const handle = await Audio.StartCaptureAsync({ sampleRate: 16000, channels: 1, format: "wav", maxSeconds: 20 })
      if (!state.question || state.qToken !== token || state.question.id !== q.id) {
        try {
          if (handle) handle.Cancel()
        } catch {}
        return
      }
      if (!handle) {
        q.listening = false
        cancelQuestion("mic-unavailable")
        return
      }
      const cap = {
        handle,
        seq: ++state.qSeq,
        level: 0,
        peak: 0,
        firstVoiceAt: 0,
        lastVoiceAt: 0,
        calibUntil: System.Now() + 350,
        calibMax: 0,
        levelConn: null,
      }
      state.qCapture = cap
      cap.levelConn = handle.Level.Connect((level) => {
        cap.level = level
        if (System.Now() < cap.calibUntil && level > cap.calibMax) cap.calibMax = level
      })
      void questionVadLoop(q.id, token, cap)
      task.delay(19, () => {
        if (state.qCapture === cap) void finishQuestionCapture(token, cap)
      })
    } catch (error) {
      log("question capture error", String((error && error.message) || error))
      cancelQuestion("mic-error")
    }
  }

  async function questionVadLoop(qid, token, cap) {
    while (state.qCapture === cap && state.question && state.question.id === qid && state.qToken === token) {
      const now = System.Now()
      const s = getSettings()
      if (now < cap.calibUntil) {
        await task.wait(0.08)
        continue
      }
      const threshold = Math.max(Number(s.vadThreshold) || 0.006, cap.calibMax * 3.5, 0.0025)
      if (cap.level > threshold) {
        if (cap.level > cap.peak) cap.peak = cap.level
        if (!cap.firstVoiceAt) cap.firstVoiceAt = now
        cap.lastVoiceAt = now
      } else if (cap.peak >= threshold && now - cap.lastVoiceAt >= Math.max(350, Number(s.vadSilenceMs) || 1500)) {
        const voicedMs = cap.lastVoiceAt - cap.firstVoiceAt
        if (voicedMs < 250) {
          cap.peak = 0
          cap.firstVoiceAt = 0
          cap.lastVoiceAt = 0
        } else {
          log("question vad stop", { voicedMs, peak: Number(cap.peak.toFixed(4)) })
          void finishQuestionCapture(token, cap)
          return
        }
      }
      await task.wait(0.08)
    }
  }

  function retryQuestion(token, q) {
    if (!state.question || state.qToken !== token || state.question.id !== q.id) return
    q.attempts += 1
    if (q.attempts >= 2) {
      cancelQuestion("no-speech")
      return
    }
    q.listening = false
    state.phase = "idle"
    setCaption(q.kind === "permission" ? "Не понял. Скажите да или нет." : "Не расслышал. Повторите ответ.")
    task.delay(0.5, () => {
      if (state.qToken === token && state.question && state.question.id === q.id) void startQuestionListening()
    })
  }

  async function finishQuestionCapture(token, cap) {
    if (state.qCapture !== cap) return
    const q = state.question
    if (!q) {
      cancelQuestionCapture(true)
      return
    }
    state.qCapture = null
    state.qSeq++
    try {
      if (cap.levelConn && cap.levelConn.Disconnect) cap.levelConn.Disconnect()
    } catch {}
    q.listening = false
    state.phase = "transcribing"
    setCaption("Распознаю ответ…")
    let text = ""
    try {
      const bytes = await cap.handle.StopAsync()
      if (!bytes || !bytes.length) {
        retryQuestion(token, q)
        return
      }
      const out = await transcribeWithFallback(bytesToBase64(bytes))
      text = String((out && out.text) || "").trim()
      log("question heard", { id: q.id, ms: (out && out.ms) || 0, chars: text.length, text })
    } catch (error) {
      log("question stt error", String((error && error.message) || error))
      cancelQuestion("stt-error")
      return
    }
    if (!state.question || state.qToken !== token || state.question.id !== q.id) return
    if (!text) {
      retryQuestion(token, q)
      return
    }
    if (OFF_RE.test(text) && text.length < 60) {
      turnOff("voice-intent")
      return
    }
    if (q.kind === "permission") {
      const decision = PERMISSION_YES_RE.test(text) ? "once" : PERMISSION_NO_RE.test(text) ? "reject" : ""
      if (!decision) {
        retryQuestion(token, q)
        return
      }
      state.question = null
      state.qToken = (state.qToken || 0) + 1
      rpc("permissionReply", { requestID: q.id, decision }).catch(() => {})
      log("permission answer", { id: q.id, decision, text })
      state.phase = "idle"
      setCaption("Ответ: " + (decision === "once" ? "Да" : "Нет"), q.question)
      notifyChanged()
      scheduleCaptionHide()
      return
    }
    if (ANSWER_CANCEL_RE.test(text)) {
      setCaption("Хорошо, отменил.")
      cancelQuestion("user-cancel")
      return
    }
    const matched = AnswerMatch.matchAnswer(text, q.options, q.multiple)
    const selected = matched.selected || []
    state.question = null
    state.qToken = (state.qToken || 0) + 1
    const payload = { id: q.id, answer: matched.answer || text, selected, cancelled: false }
    rpc("questionReply", payload).catch(() => {})
    log("question answer", { id: q.id, text, selected })
    state.phase = "idle"
    setCaption("Ответ: " + (selected.length ? selected.join(", ") : text), q.question)
    notifyChanged()
    scheduleCaptionHide()
  }

  // ---------------------------------------------------------------------------
  // Wake-word daemon events (rpc.jarvis.wake): wake / command / stop / status / hotkey.
  // The daemon records commands from its 1.5 s pre-roll; the server transcribes them with whisper
  // and sends a "command" event with the text, so no GUI microphone capture is needed here.
  // ---------------------------------------------------------------------------
  let tickWarned = false
  function playTick() {
    try {
      const volume = Math.max(0, Math.min(1, Number(getSettings().volume) || 1))
      const res = Audio.PlayBytesAsync(TICK_B64, "audio/wav", { volume: Math.min(0.6, volume) })
      if (res && res.catch) {
        res.catch((error) => {
          if (tickWarned) return
          tickWarned = true
          log("tick error", String((error && error.message) || error))
        })
      }
    } catch (error) {
      if (tickWarned) return
      tickWarned = true
      log("tick error", String(error))
    }
  }

  function syncWake() {
    const enabled = Boolean(getSettings().wakeEnabled)
    const s = getSettings()
    rpc("wakeControl", { enabled, wakeWord: String(s.wakeWord || "джарвис") })
      .then((res) => {
        if (res && res.state && state.wakeStatus !== res.state) {
          state.wakeStatus = String(res.state)
          notifyChanged()
        }
      })
      .catch((error) => log("wake control error", String((error && error.message) || error)))
  }

  function deactivateIfIdle() {
    if (state.agentMode) return
    if (state.question || state.waking) return
    if (state.capture || state.capturePending || state.speaking || state.speechQueue.length || state.pending > 0) return
    if (!state.active) return
    state.active = false
    rpc("voiceState", { active: false, client: "desktop" }).catch(() => {})
    notifyChanged()
  }

  function finishWakeIdle() {
    state.phase = "idle"
    notifyChanged()
    scheduleCaptionHide()
    if (state.agentMode) scheduleAutoResume(0.6)
    else deactivateIfIdle()
  }

  function onWakeTrigger(d) {
    if (!getSettings().wakeEnabled) return
    log("wake", { via: (d && d.via) || "", text: (d && d.text) || "" })
    if (state.question) cancelQuestion("wake")
    if (state.capture) {
      state.captureSeq++
      state.vadEnabled = false
      try {
        state.capture.Cancel()
      } catch {}
      state.capture = null
      state.capturePending = false
      stopLevelTracking()
    }
    if (state.speaking || state.speechQueue.length) {
      try {
        Audio.Stop()
      } catch {}
      state.speechQueue = []
      state.phraseBuf = ""
      state.streamText = ""
    }
    state.active = true
    rpc("voiceState", { active: true, sessionID: state.sessionId || state.jarvisSessionID || "", client: "desktop" }).then((res) => { if (res && res.ok === false) turnOff("busy", { quiet: true }) }).catch(() => {})
    state.waking = true
    state.idleOffToken = (state.idleOffToken || 0) + 1
    state.phase = "listening"
    state.hideSeq++
    state.resumeSeq++
    playTick()
    setCaption("🎙 Слушаю…", state.captionText && !state.captionText.startsWith("🎙") ? state.captionText : undefined)
    notifyChanged()
    const token = (state.wakeToken = (state.wakeToken || 0) + 1)
    task.delay(16, () => {
      if (state.wakeToken !== token || !state.waking) return
      state.waking = false
      if (state.phase === "listening") state.phase = "idle"
      setCaption("Не расслышал. Повторите.")
      scheduleCaptionHide()
      if (state.agentMode) scheduleAutoResume(0.6)
      else deactivateIfIdle()
      notifyChanged()
    })
  }

  function onWakeCommand(d) {
    if (!state.active || !state.waking) {
      log("wake command ignored", { active: state.active, waking: state.waking, chars: String((d && d.text) || "").length })
      return
    }
    state.waking = false
    state.wakeToken = (state.wakeToken || 0) + 1
    const raw = String((d && d.text) || "").trim()
    const sttMs = Number((d && d.sttMs) || 0)
    if (d && d.error) {
      log("wake command error", { sttMs, error: String(d.error).slice(0, 120) })
      setCaption("Не расслышал. Повторите.")
      finishWakeIdle()
      return
    }
    const text = stripWakeWord(raw)
    log("wake command", { sttMs, chars: raw.length, text })
    if (!text) {
      setCaption("Не расслышал. Повторите.")
      finishWakeIdle()
      return
    }
    if (NEW_SESSION_RE.test(text) && text.length < 80) {
      openNewSession("voice-intent")
      return
    }
    if (OFF_RE.test(text) && text.length < 60) {
      if (state.jarvisSessionID) rpc("interrupt", { sessionID: state.jarvisSessionID }).catch(() => {})
      turnOff("voice-intent")
      return
    }
    if (STOP_RE.test(text)) {
      void stopAll()
      return
    }
    void askText(text)
  }

  function onStopTrigger(d) {
    if (!state.active && !state.agentMode) return
    if (state.question) {
      if (state.question.kind === "permission") {
        cancelQuestion("user-stop")
        return
      }
      setCaption("Хорошо, отменил.")
      cancelQuestion("user-stop")
      return
    }
    const busy =
      state.speaking ||
      state.speechQueue.length > 0 ||
      state.pending > 0 ||
      Boolean(state.capture) ||
      state.capturePending ||
      Boolean(state.qCapture) ||
      state.waking
    if (!busy) return
    log("stop word", { word: (d && d.word) || "", via: (d && d.via) || "", text: (d && d.text) || "" })
    void stopAll()
  }

  function onHotkeyEvent(d) {
    const action = String((d && d.action) || "")
    if (action === "stop") {
      onStopTrigger({ word: "hotkey", via: "hotkey", text: "" })
      return
    }
    if (action !== "ptt") return
    if (state.capture) {
      void stopAndSend()
      return
    }
    if (state.question) cancelQuestion("ptt")
    if (state.speaking || state.speechQueue.length) {
      try {
        Audio.Stop()
      } catch {}
      state.speechQueue = []
      state.phraseBuf = ""
    }
    void startListening(true)
  }

  function onWakeEvent(d) {
    if (!d || !d.type) return
    const seq = Number(d.seq) || 0
    const key = seq ? String(d.instance || "") + ":" + d.type + ":" + seq : ""
    const seen = state.wakeSeen || (state.wakeSeen = [])
    if (key && seen.indexOf(key) >= 0) return
    if (key) {
      seen.push(key)
      if (seen.length > 80) seen.shift()
    }
    if (d.type === "status") {
      // Server restart resets its voice.active flag; a fresh wake status means the server is
      // back, so re-sync the flag while the voice mode is still active in this window.
      if (state.active) {
        rpc("voiceState", { active: true, sessionID: state.sessionId || state.jarvisSessionID || "", client: "desktop" }).then((res) => { if (res && res.ok === false) turnOff("busy", { quiet: true }) }).catch(() => {})
      }
      state.wakeStatus = String(d.state || "")
      if (d.error) state.wakeStatus += ": " + String(d.error).slice(0, 80)
      log("wake status", {
        state: d.state || "",
        device: d.device || "",
        modelMs: d.modelMs || 0,
        error: String(d.error || "").slice(0, 120),
        hotkey: d.hotkey || "",
        delay: d.delay || 0,
      })
      if (d.state === "command-aborted" && state.waking) {
        state.waking = false
        state.wakeToken = (state.wakeToken || 0) + 1
        state.phase = "idle"
        setCaption("Не расслышал. Повторите.")
        notifyChanged()
        scheduleCaptionHide()
        if (state.agentMode) scheduleAutoResume(0.6)
        else deactivateIfIdle()
        return
      }
      notifyChanged()
      return
    }
    if (d.type === "wake") onWakeTrigger(d)
    else if (d.type === "stop") onStopTrigger(d)
    else if (d.type === "hotkey") onHotkeyEvent(d)
    else if (d.type === "command") onWakeCommand(d)
  }

  // ---------------------------------------------------------------------------
  // Settings actions
  // ---------------------------------------------------------------------------
  async function testVoice() {
    try {
      const sample = "Проверка голоса Джарвиса. Сегодня 23 декабря 2026 года, версия 2.6.7, готовность 100%."
      const say = SpeechText.cleanForSpeech(sample)
      log("test voice", { say })
      const out = await rpc("synthesize", ttsArgs(say))
      state.lastTtsMs = (out && out.ms) || 0
      notifyChanged()
      if (out && out.path) {
        const played = await Audio.PlayFileAsync(out.path, { volume: Math.max(0, Math.min(1, Number(getSettings().volume) || 1)) })
        Toast.Info("Jarvis", `Голос: ${out.ms} мс, воспроизведение: ${played ? "ок" : "нет"}`)
      }
    } catch (error) {
      log("test voice error", String((error && error.message) || error))
      Toast.Error("Jarvis", String((error && error.message) || error).slice(0, 120))
    }
  }

  async function testMic() {
    try {
      const handle = await Audio.StartCaptureAsync({ sampleRate: 16000, channels: 1, format: "wav", maxSeconds: 5 })
      if (!handle) {
        Toast.Error("Jarvis", "Захват микрофона недоступен")
        return
      }
      let peak = 0
      let sum = 0
      let n = 0
      const conn = handle.Level.Connect((level) => {
        if (level > peak) peak = level
        sum += level
        n++
      })
      Toast.Info("Jarvis", "Тест микрофона: говорите 3 секунды…")
      await task.wait(3)
      try {
        conn.Disconnect()
      } catch {}
      const bytes = await handle.StopAsync()
      const avg = n ? sum / n : 0
      const s = getSettings()
      log("mic test", { peak: Number(peak.toFixed(4)), avg: Number(avg.toFixed(4)), bytes: bytes ? bytes.length : 0 })
      Toast.Success(
        "Jarvis",
        `Пик: ${peak.toFixed(4)}, среднее: ${avg.toFixed(4)}, порог VAD: ${Number(s.vadThreshold).toFixed(4)}. Записано ${bytes ? bytes.length : 0} байт`,
      )
      notifyChanged()
    } catch (error) {
      Toast.Error("Jarvis", String((error && error.message) || error).slice(0, 120))
    }
  }

  // ---------------------------------------------------------------------------
  // Settings page (Settings › Jarvis)
  // ---------------------------------------------------------------------------
  ctx.AddSettingsPage({
    id: "jarvis",
    title: "Jarvis",
    description: "Голосовой ассистент: голос, распознавание речи и hands-free режим",
    render(view) {
      const s = getSettings()
      const version = `${changed.Version()}:${settingsStore.Version()}:${state.lastSttMs}:${state.lastTtsMs}:${state.firstAudioMs}:${state.wakeStatus}`
      return view.Memo("jarvis-settings", version, () => {
        const row = (key, title, description, control) =>
          ui.settingsRow({ key: "row-" + key, id: "jarvis-" + key, title, description }, control)
        const seg = (key, value, items) =>
          ui.segmented({
            key,
            value,
            items,
            onChange: view.Handler((ev) => setSetting(key, ev && ev.value ? ev.value : value)),
          })
        const toggle = (key) =>
          ui.switch({
            key,
            checked: Boolean(s[key]),
            onChange: view.Handler((ev) => setSetting(key, ev ? Boolean(ev.checked) : !s[key])),
          })
        const slider = (key, min, max, step, disabled) =>
          ui.slider({
            key,
            w: 180,
            value: Number(s[key]),
            min,
            max,
            step,
            showValue: true,
            disabled: Boolean(disabled),
            onChange: view.Handler((ev) => {
              if (!ev || typeof ev.numberValue !== "number") return
              const snapped = Math.round(ev.numberValue / step) * step
              setSetting(key, Number(snapped.toFixed(4)))
            }),
          })
        const select = (key, value, options, parse) =>
          ui.select({
            key,
            w: 250,
            value: String(value),
            options,
            onChange: view.Handler((ev) => {
              if (!ev || ev.value === undefined) return
              setSetting(key, parse ? parse(ev.value) : ev.value)
            }),
          })
        const diag = `STT: ${state.lastSttMs || "—"} мс · TTS: ${state.lastTtsMs || "—"} мс · до первого звука: ${state.firstAudioMs || "—"} мс · Wake: ${state.wakeStatus || "—"}`
        // Presets for the VAD floor (the effective threshold also adapts to room noise).
        const vadPresets = [
          { value: "0.003", label: "Высокая (0.003)" },
          { value: "0.006", label: "Обычная (0.006)" },
          { value: "0.012", label: "Низкая (0.012)" },
          { value: "0.025", label: "Шумный микрофон (0.025)" },
        ]
        const vadValue = String(Number(s.vadThreshold) || 0.006)
        const vadOptions = vadPresets.some((o) => o.value === vadValue)
          ? vadPresets
          : vadPresets.concat([{ value: vadValue, label: `Текущее (${vadValue})` }])

        return ui.settingsList({ key: "jarvis-settings-list", w: "full" }, [
          row(
            "tts-engine",
            "Голос (TTS)",
            "Мужской голос: Silero — локальный нейроголос (рекомендуется), Edge — нейросетевой онлайн (нестабилен в этой сети), Pavel — офлайн WinRT; при сбое выбранного — откат к следующему",
            seg("voiceEngine", s.voiceEngine, [
              { id: "silero", label: "Silero (нейро)" },
              { id: "edge", label: "Edge (Dmitry)" },
              { id: "winrt", label: "Pavel (офлайн)" },
            ]),
          ),
          row(
            "silero-voice",
            "Голос Silero",
            "Мужские голоса локальной модели Silero v5_ru: aidar (размеренный) или eugene",
            seg("sileroVoice", s.sileroVoice || "aidar", [
              { id: "aidar", label: "aidar" },
              { id: "eugene", label: "eugene" },
            ]),
          ),
          row(
            "english-voice",
            "Английский голос",
            "Только для длинных английских фраз (от 3 слов подряд): Piper — локальная модель en_US-ryan-high (мужской голос), Edge Guy — онлайн, транслитерация — русским голосом. Короткие термины и аббревиатуры (OpenAPI, GUI, M4) читает русский голос по словарю или по буквам",
            seg("englishVoice", s.englishVoice || "piper", [
              { id: "piper", label: "Piper (локально)" },
              { id: "edge-en", label: "Edge Guy (онлайн)" },
              { id: "translit", label: "Транслитерация" },
            ]),
          ),
          row("tts-rate", "Скорость речи", "Сдвиг темпа для Edge, % (для Silero и Pavel не применяется)", slider("rate", -40, 40, 5, s.voiceEngine !== "edge")),
          row("tts-volume", "Громкость", "Громкость воспроизведения ответов", slider("volume", 0.2, 1, 0.05)),
          row(
            "tts-test",
            "Проверить голос",
            "Озвучить тестовую фразу текущим голосом",
            ui.button({
              key: "testVoice",
              text: "Проверить голос",
              size: "small",
              variant: "outline",
              onPress: view.Handler(() => {
                void testVoice()
              }),
            }),
          ),
          row(
            "stt-engine",
            "Распознавание речи (STT)",
            "whisper.cpp — локально и бесплатно; OpenCode API — облако; «Авто» — локально с фолбэком на API",
            seg("sttEngine", s.sttEngine, [
              { id: "auto", label: "Авто" },
              { id: "whisper", label: "whisper.cpp" },
              { id: "opencode", label: "OpenCode API" },
            ]),
          ),
          row("hands-free", "Автоотправка по тишине", "В режиме Jarvis запись сама останавливается после паузы и отправляется", toggle("handsFree")),
          row("auto-resume", "Автопрослушивание после ответа", "После озвучки ответа Jarvis снова начинает слушать (режим Jarvis)", toggle("autoResume")),
          row(
            "idle-off",
            "Выключать после молчания, с",
            "После ответа Джарвис слушает ещё столько секунд; если вы молчите — выключается (0 — не выключать)",
            slider("idleOffSec", 0, 30, 1),
          ),
          row(
            "wake-word",
            "Wake-word и хоткеи",
            "Локально слушать микрофон (Vosk, офлайн): слово пробуждения из любого приложения, стоп-слова («стоп», «хватит», «остановись»…) перебивают речь и работу. Ctrl+Alt+Space — перебить и сказать, Ctrl+Alt+S — стоп. Аудио до срабатывания не покидает компьютер и не пишется на диск",
            toggle("wakeEnabled"),
          ),
          row(
            "wake-phrase",
            "Слово пробуждения",
            `Сейчас: «${String(s.wakeWord || "джарвис")}». Своё слово или фраза из 1–2 слов, например «компьютер» или «слушай джарвис»; пусто или «джарвис» — стандартный вариант`,
            ui.button({
              key: "wakeWordBtn",
              text: "Изменить…",
              size: "small",
              variant: "outline",
              onPress: view.Handler(() => {
                void promptWakeWord()
              }),
            }),
          ),
          row("vad-silence", "Пауза для отправки, мс", "Сколько тишины ждать после речи", slider("vadSilenceMs", 400, 2000, 100)),
          row(
            "vad-threshold",
            "Порог голоса (VAD)",
            "Чувствительность микрофона: меньше — чувствительнее; порог дополнительно адаптируется к шуму в первые 0.35 с",
            select("vadThreshold", vadValue, vadOptions, (v) => Number(v)),
          ),
          row(
            "mic-test",
            "Проверить микрофон",
            "Записать 3 секунды и показать пик/средний уровень сигнала (без отправки)",
            ui.button({
              key: "testMic",
              text: "Проверить микрофон",
              size: "small",
              variant: "outline",
              onPress: view.Handler(() => {
                void testMic()
              }),
            }),
          ),
          row(
            "inactive-indicator",
            "Индикатор при неактивном окне",
            "Плавающая плашка со статусом Джарвиса поверх других окон, когда окно OpenCode не в фокусе или свёрнуто",
            toggle("showIndicator"),
          ),
          row("captions-hide", "Скрывать субтитры через, с", "0 — не скрывать", slider("captionHideSec", 0, 20, 1)),
          row("captions-history", "Предыдущая фраза в субтитрах", "Показывать прошлую фразу приглушённой над текущей (по умолчанию выключено)", toggle("showHistory")),
          row("max-speech", "Лимит длины озвучки, символов", "0 — без лимита, озвучивается весь ответ; иначе после N символов — «Остальное в чате»", slider("maxSpeechChars", 0, 1800, 60)),
          row("diagnostics", "Диагностика", diag, ui.button({ key: "resetDefaults", text: "Сбросить настройки", size: "small", variant: "ghost", onPress: view.Handler(() => { settingsStore.Set(DEFAULTS); notifyChanged(); Toast.Info("Jarvis", "Настройки сброшены") }) })),
        ])
      })
    },
  })

  // ---------------------------------------------------------------------------
  // Commands
  // ---------------------------------------------------------------------------
  ctx.AddCommand({
    id: "jarvis",
    title: "Jarvis: голосовой ввод (старт / отправить)",
    description: "Записать голосовую команду и отправить Джарвису; повторный вызов — остановить запись и отправить",
    group: "Jarvis",
    slash: { name: "jarvis" },
    run: async () => {
      await jarvisToggle()
    },
  })

  ctx.AddCommand({
    id: "jarvis-stop",
    title: "Jarvis: стоп (прервать речь и работу)",
    group: "Jarvis",
    slash: { name: "jarvis-stop" },
    run: async () => {
      await stopAll()
    },
  })

  ctx.AddCommand({
    id: "jarvis-off",
    title: "Jarvis: выключить голосового ассистента",
    group: "Jarvis",
    slash: { name: "jarvis-off" },
    run: () => {
      turnOff("command")
    },
  })

  ctx.AddCommand({
    id: "jarvis-new",
    title: "Jarvis: новый чат",
    description: "Открыть новый черновик чата в текущей папке проекта",
    group: "Jarvis",
    slash: { name: "jarvis-new" },
    run: () => {
      openNewSession("command")
    },
  })

  ctx.AddCommand({
    id: "jarvis-settings",
    title: "Jarvis: настройки",
    group: "Jarvis",
    slash: { name: "jarvis-settings" },
    run: () => {
      try {
        ctx.GetService("Layout").OpenSettings("jarvis")
      } catch (error) {
        log("open settings failed", String(error))
      }
    },
  })

  try {
    state.eventConns.push(
      Server.Connected.Connect((up) => {
        if (up) syncWake()
      }),
    )
  } catch {}
  syncWake()

  log("window half setup", { contract: ctx.contract, app: App.Version, reducedMotion: App.ReducedMotion() })

  Composer.TextChanged.Connect(() => notifyChanged())
  Composer.Submitted.Connect(() => notifyChanged())

  return () => {
    const pendingQuestion = state.question
    state.question = null
    state.qToken = (state.qToken || 0) + 1
    cancelQuestionCapture(true)
    if (pendingQuestion && pendingQuestion.kind !== "permission") {
      rpc("questionReply", { id: pendingQuestion.id, cancelled: true, reason: "dispose" }).catch(() => {})
    }
    rpc("voiceState", { active: false, client: "desktop" }).catch(() => {})
    state.waking = false
    state.wakeToken = (state.wakeToken || 0) + 1
    for (const conn of state.eventConns) conn.Disconnect()
    try {
      if (state.capture) state.capture.Cancel()
      Audio.Stop()
      Audio.StopSpeaking()
    } catch {}
    log("window half disposed")
  }
})
