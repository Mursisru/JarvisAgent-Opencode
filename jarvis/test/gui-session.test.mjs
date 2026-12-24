// Fake-host GUI test: Jarvis agent mode is per session; the new-session tool/voice command opens
// a fresh draft without active Jarvis and keeps old sessions untouched.
import { test } from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { dirname, join } from "node:path"

const here = dirname(fileURLToPath(import.meta.url))
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const PROJECT = "C:\\Users\\test\\JarvisProject"

globalThis.task = {
  wait: (sec) =>
    new Promise((resolve) => {
      const timer = setTimeout(resolve, Math.max(1, sec * 1000))
      timer.unref?.()
    }),
  delay: (sec, fn) => {
    const timer = setTimeout(fn, Math.max(1, sec * 1000))
    timer.unref?.()
    return { cancel: () => clearTimeout(timer) }
  },
  defer: (fn) => {
    const timer = setTimeout(fn, 0)
    timer.unref?.()
  },
}

function createSignal() {
  let version = 0
  const conns = new Set()
  return {
    Connect(cb) {
      conns.add(cb)
      return { Connected: true, Disconnect: () => conns.delete(cb) }
    },
    Once() {},
    Wait() {},
    Fire(...args) {
      version++
      for (const cb of [...conns]) cb(...args)
    },
    Version() {
      return version
    },
  }
}

function loadCjs(file, extraRequire) {
  const code = readFileSync(file, "utf8")
  const mod = { exports: {} }
  new Function("require", "module", "exports", code)(extraRequire, mod, mod.exports)
  return mod.exports
}

const guiSource = readFileSync(join(here, "..", "gui", "init.js"), "utf8")
const mod = { exports: {} }
const fakeUi = new Proxy(
  {},
  {
    get: (_, name) => (first, second) => {
      const kind = String(name)
      if (kind === "text") return { kind, content: String(first), props: second || {} }
      return { kind, props: first || {}, children: second }
    },
  },
)
const localRequire = (id) => {
  if (id === "@opencode/plugin") return { defineWindow: (fn) => ({ setup: fn }) }
  if (id === "@opencode/ui") return fakeUi
  if (id.startsWith("./")) return loadCjs(join(here, "..", "gui", id.slice(2)), localRequire)
  throw new Error("unexpected require " + id)
}
new Function("require", "module", "exports", guiSource)(localRequire, mod, mod.exports)
const capturedSetup = mod.exports.setup

const settings = {
  vadSilenceMs: 350,
  vadThreshold: 0.006,
  handsFree: true,
  autoResume: true,
  ttsVersion: 2,
  voiceEngine: "silero",
  sileroVoice: "aidar",
  wakeEnabled: false,
  idleOffSec: 0,
}
const rpcCalls = []
const transcripts = []
const captures = []
const toasts = []
const tabCalls = []
const commands = new Map()
const sessionAgents = { ses_a: "jarvis", ses_b: "build" }
let currentAgent = "build"
let slot = null
const subscriptions = []

function response(output) {
  return { ok: true, status: 200, json: { output } }
}

const services = {
  Composer: {
    Active: () => true,
    Directory: () => PROJECT,
    Agent: () => currentAgent,
    IsEmpty: () => true,
    TextChanged: createSignal(),
    Submitted: createSignal(),
  },
  Audio: {
    StartCaptureAsync: async (opts) => {
      const listeners = new Set()
      const handle = {
        id: captures.length + 1,
        maxSeconds: opts && opts.maxSeconds,
        cancelled: false,
        Level: {
          Connect(cb) {
            listeners.add(cb)
            return { Connected: true, Disconnect: () => listeners.delete(cb) }
          },
        },
        StopAsync: async () => new Uint8Array([1, 2, 3, 4]),
        Cancel() {
          handle.cancelled = true
        },
        fireLevel(level) {
          for (const cb of [...listeners]) cb(level)
        },
      }
      captures.push(handle)
      return handle
    },
    PlayFileAsync: async () => true,
    PlayBytesAsync: async () => true,
    Stop: () => {},
    StopSpeaking: () => {},
  },
  Server: {
    Connected: createSignal(),
    OnEvent: (prefix) => ({
      Connect(cb) {
        const entry = { prefix, cb }
        subscriptions.push(entry)
        return {
          Connected: true,
          Disconnect() {
            const index = subscriptions.indexOf(entry)
            if (index >= 0) subscriptions.splice(index, 1)
          },
        }
      },
      Once() {},
    }),
    RpcAsync: async (rpcId, method, input) => {
      rpcCalls.push({ method, input })
      if (method === "sessionAgent") return response({ agent: sessionAgents[input?.sessionID] || "" })
      if (method === "transcribe") return response({ text: transcripts.shift() ?? "", ms: 10, provider: "mock" })
      if (method === "synthesize") return response({ path: "mock.wav", mime: "audio/wav", ms: 1 })
      if (method === "sessionEnsure") return response({ sessionID: "ses_created" })
      if (method === "ask") return response({ ok: true })
      return response({ ok: true })
    },
  },
  Toast: {
    Info: (a, b) => toasts.push({ kind: "info", a, b }),
    Error: (a, b) => toasts.push({ kind: "error", a, b }),
    Success: (a, b) => toasts.push({ kind: "success", a, b }),
  },
  App: { Version: "test", ReducedMotion: () => false },
  System: { Now: () => Date.now() },
  Console: { Log() {} },
  Store: {
    Value: () => ({
      Get: () => ({ ...settings }),
      Set: (value) => Object.assign(settings, value),
      Version: () => 0,
    }),
  },
  Tabs: {
    Open: (opts) => {
      tabCalls.push(opts)
      return "tab_" + tabCalls.length
    },
  },
}

const ctx = {
  contract: "test",
  CreateSignal: createSignal,
  GetService: (name) => services[name],
  AddSlot: (spec) => {
    if (spec.id === "captions") slot = spec
    return { Withdraw() {}, Refresh() {} }
  },
  AddSettingsPage: () => ({ Withdraw() {}, Refresh() {} }),
  AddCommand: (spec) => {
    commands.set(spec.id, spec)
    return { Withdraw() {}, Refresh() {} }
  },
}
const dispose = capturedSetup(ctx)

function emitServerEvent(type, data) {
  for (const sub of [...subscriptions]) {
    if (type.startsWith(sub.prefix)) sub.cb({ type, data })
  }
}

const view = { dark: true, reducedMotion: false, Memo: (_k, _v, build) => build(), Handler: (fn) => fn }
function renderCaption(sessionId, draft, agent, directory = PROJECT) {
  currentAgent = agent
  return slot ? slot.render(view, { sessionId: sessionId || undefined, directory, draft: Boolean(draft) }) : null
}

async function waitFor(predicate, timeoutMs = 8000, label = "condition") {
  const started = Date.now()
  while (Date.now() - started < timeoutMs) {
    if (predicate()) return true
    await sleep(30)
  }
  throw new Error("timeout waiting for " + label + "; rpc=" + rpcCalls.map((c) => c.method).join(","))
}

function finishAnswer(sessionID, text) {
  emitServerEvent("session.execution.started", { sessionID })
  emitServerEvent("session.text.delta", { sessionID, delta: text })
  emitServerEvent("session.text.ended", { sessionID })
  emitServerEvent("session.execution.succeeded", { sessionID })
}

test("per-session agent mode and new session tool/command", { timeout: 60000 }, async () => {
  try {
    // Session A has the jarvis agent: voice starts in agent mode for A.
    renderCaption("ses_a", false, "jarvis")
    await waitFor(() => captures.length >= 1, 4000, "session A agent-mode listening")

    // Switching to session B (build) stops A's voice and does not carry agent mode over.
    renderCaption("ses_b", false, "build")
    await sleep(150)
    assert.ok(captures[0].cancelled, "A capture cancelled on session switch")
    assert.ok(
      rpcCalls.some((c) => c.method === "voiceState" && c.input.active === false),
      "voiceState false on session switch",
    )
    assert.equal(captures.length, 1, "session B must not auto-start Jarvis")

    // Agent events from another session are ignored.
    emitServerEvent("session.agent.selected", { sessionID: "ses_a", agent: "jarvis" })
    await sleep(120)
    assert.equal(captures.length, 1, "other session agent event ignored")

    // Manual Jarvis activation in B works as normal voice mode (no agent mode => no auto-resume).
    await commands.get("jarvis").run()
    await waitFor(() => captures.length >= 2, 3000, "manual listening in B")
    transcripts.push("вопрос в сессии б")
    await commands.get("jarvis").run()
    await waitFor(() => rpcCalls.some((c) => c.method === "ask" && c.input.sessionID === "ses_b"), 5000, "ask in B")
    finishAnswer("ses_b", "Ответ для Б.")
    await sleep(900)
    assert.equal(captures.length, 2, "no auto-resume in B (not agent mode)")

    // Back to A: its own agent (jarvis) turns agent mode on again.
    renderCaption("ses_a", false, "jarvis")
    await waitFor(() => captures.length >= 3, 4000, "session A agent-mode resumes")

    // Agent tool jarvis_new_session: turns Jarvis off and opens a new draft in the project folder.
    const tabBefore = tabCalls.length
    emitServerEvent("rpc.jarvis.newSession", { sessionID: "ses_a", reason: "agent-tool" })
    await waitFor(() => tabCalls.length === tabBefore + 1, 2000, "Tabs.Open for agent tool")
    assert.deepEqual(tabCalls[tabCalls.length - 1], { directory: PROJECT })
    assert.ok(captures[2].cancelled, "agent-mode capture cancelled by new session")
    assert.ok(toasts.some((t) => t.a === "Jarvis" && /Новая сессия/.test(t.b)), "new session toast")

    // New draft renders: no active Jarvis.
    renderCaption(undefined, true, "build")
    await sleep(150)
    assert.equal(captures.length, 3, "new draft has no active Jarvis")

    // Voice command "открой новую сессию" opens another new session locally (no model prompt).
    await commands.get("jarvis").run()
    await waitFor(() => captures.length >= 4, 3000, "manual listening in draft")
    transcripts.push("открой новую сессию")
    const asksBefore = rpcCalls.filter((c) => c.method === "ask").length
    await commands.get("jarvis").run()
    await waitFor(() => tabCalls.length === tabBefore + 2, 3000, "Tabs.Open for voice command")
    assert.equal(rpcCalls.filter((c) => c.method === "ask").length, asksBefore, "voice new-session command not sent to model")
    assert.ok(rpcCalls.some((c) => c.method === "voiceState" && c.input.active === false), "voice turned off")

    // Even if the fresh draft reports the jarvis agent initially, Jarvis stays off until chosen.
    renderCaption(undefined, true, "jarvis")
    await sleep(150)
    assert.equal(captures.length, 4, "new session must not auto-activate Jarvis")

    assert.ok(!rpcCalls.some((c) => /delete|remove/i.test(c.method)), "old sessions are never deleted")
  } finally {
    dispose()
  }
})
