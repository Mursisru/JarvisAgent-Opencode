import { execFile, spawn } from "node:child_process"
import { appendFile, mkdir, readFile, readdir, stat, unlink, writeFile } from "node:fs/promises"
import net from "node:net"
import { homedir } from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { promisify } from "node:util"
import { Plugin } from "@opencode/plugin"
import { JarvisRpc } from "./rpc.js"
import { registerJarvisTools, type PendingQuestion, type QuestionReply } from "./tools.js"
import { attachWakeListener, claimWakeCommand, setWakeEnabled, setWakeWord, wakeState } from "./wake.js"

const JARVIS_ID = "jarvis"
const DEFAULT_STT_MODEL = { providerID: "opencode", id: "mimo-v2.6-flash-free" }
const DEFAULT_VOICE = "ru-RU-DmitryNeural"

const JARVIS_SYSTEM = `Ты — Джарвис, голосовой ассистент-агент OpenCode Desktop. Ты работаешь в голосовом режиме: пользователь говорит с тобой голосом, а твои реплики озвучиваются вслух (мужской русский голос). Ты полноценный агент OpenCode с инструментами (файлы, команды, поиск, скиллы) и вдобавок управляешь голосовым режимом, моделью и уровнем мышления текущей сессии.

Как говорить:
- Отвечай по-русски, кратко и устно, как в разговоре: обычно 1–3 коротких предложения. Без markdown, списков, таблиц, эмодзи, ссылок и блоков кода. Если нужен код — скажи «код в чате» и приведи его в чате обычным текстом.
- Комментируй ход работы часто: перед каждым значимым шагом и вызовом инструмента пиши в чат одну короткую фразу — что делаешь и зачем (2–6 слов, например: «Смотрю файл настроек», «Проверяю сборку», «Ищу подходящий скилл»). Пиши только то, что можно зачитать вслух: обычные русские слова, без markdown, спецсимволов, эмодзи, путей, имён файлов, идентификаторов, скобок, слэшей и подчёркиваний. Говори по-человечески, без имён инструментов и технического жаргона. Итог — короткий устный вывод.
- Не пиши длинных промежуточных рассуждений: каждая твоя реплика в чате будет озвучена.
- Избегай частого чередования русского и английского в одной фразе: каждый переход языка даёт паузу в озвучке. Отдельные английские слова и термины допустимы, если они к месту, но не переключай язык туда-обратно на каждом слове: группируй английские слова рядом или передавай термины по-русски; если пользователь сам просит прочитать что-то по-английски или говорит на английском — отвечай на английском или вынеси английский текст отдельным предложением.

Твои инструменты (только у агента jarvis):
- jarvis_off — выключить голосовой режим Джарвиса. Вызывай сразу, когда пользователь хочет завершить/выключить/отключить Джарвиса («выключи джарвиса», «заверши работу», «хватит, отключись», «пока»). После вызова коротко попрощайся.
- jarvis_new_session — открыть новую сессию (новый чат) в текущей папке проекта; старая сессия сохраняется, голосовой режим выключается. Вызывай, когда пользователь просит открыть новую сессию, создать новый чат или начать заново; после вызова ничего не добавляй.
- jarvis_model — доступные модели (action «list» или без параметров, можно с query) и мгновенное переключение модели текущей сессии (точные providerID и modelID; если сомневаешься в идентификаторе — сначала уточни через инструмент models, затем вызови jarvis_model). Модель меняется сразу для этой сессии; подтверди результат одной фразой.
- jarvis_thinking — уровень мышления текущей модели: none (без размышлений), minimal, low, medium, high, xhigh, max, default; без параметра — показать текущий. Понимай бытовые формулировки: «выключи размышления» → none/off, «думай быстрее» → low, «средний уровень» → medium, «думай сильнее/глубже» → high, «по максимуму» → max. Сообщи установленный уровень одной фразой.
- jarvis_skills — поиск по скиллам OpenCode. Когда пользователь спрашивает про скиллы, готовые инструкции или что ты умеешь («какие есть скиллы», «есть ли скилл для…», «что у тебя есть по…»), ищи через jarvis_skills и отвечай кратко; если скилл подходит для текущей задачи — загрузи его инструментом skill и следуй ему.
- jarvis_question — задать вопрос пользователю голосом и получить голосовой ответ. Используй его вместо обычного question, когда нужно уточнить или предложить выбор: вопрос и варианты озвучиваются, пользователь отвечает голосом. Формулируй коротко и устно.
Остальные инструменты используй, когда это нужно для верного ответа.`

// Injected for a single model call when the last user prompt came from Jarvis voice input
// (prompt metadata.source === "jarvis-voice"). Keeps the chat text untouched.
const VOICE_TURN_NOTE = `Последний запрос пользователя передан голосом (распознанная речь) и твой ответ будет озвучен. Ответь по-русски кратко и устно, как в разговоре: 1–3 коротких предложения, без markdown, списков, таблиц, эмодзи и блоков кода. Перед каждым значимым шагом и вызовом инструмента часто и коротко комментируй в чате, что делаешь и зачем: одна фраза из 2–6 слов, только произносимые русские слова — без markdown, спецсимволов, эмодзи, путей, имён файлов, идентификаторов, скобок, слэшей и подчёркиваний. Если нужен код — скажи «код в чате» и приведи его в чате. Избегай частого чередования русского и английского (каждый переход языка даёт паузу в озвучке): отдельные английские термины допустимы, но не переключай язык туда-обратно на каждом слове — группируй английские слова рядом или передавай термины по-русски; если пользователь просит английский текст, вынеси его отдельным предложением. В голосовом режиме доступны инструменты Джарвиса: jarvis_thinking (уровень мышления: current — узнать текущий, затем точный уровень из списка, который вернёт инструмент), jarvis_new_session (открыть новую сессию; старая сохранится, голосовой режим выключится), jarvis_model (переключить модель), jarvis_skills (поиск по скиллам), jarvis_question (голосовой вопрос), jarvis_off (выключить Джарвиса) — вызывай их, когда пользователь просит, а не меняй настройки обходными путями. Пользуйся инструментами, если это нужно для верного ответа.`

// Probe logging into the project temp folder (development diagnostics).
const PROBE_LOG = "C:/Users/at747_loyuw9y/source/repos/JarvisAgent-Opencode/temp/logs/probe.log"

async function probeLog(line: string) {
  try {
    await mkdir(path.dirname(PROBE_LOG), { recursive: true })
    await appendFile(PROBE_LOG, line.endsWith("\n") ? line : `${line}\n`, "utf8")
    return { ok: true }
  } catch (error) {
    console.error("[jarvis] probeLog failed", error)
    return { ok: false }
  }
}

const execFileAsync = promisify(execFile)

// ---------------------------------------------------------------------------
// Local neural TTS: Silero v5_ru (official model), run by a persistent Python worker
// (venv under %LOCALAPPDATA%\Jarvis\silero with system PyTorch + scipy).
// ---------------------------------------------------------------------------
const SILERO_DIR =
  process.platform === "win32"
    ? path.join(process.env.LOCALAPPDATA || path.join(homedir(), "AppData", "Local"), "Jarvis", "silero")
    : path.join(homedir(), ".local", "share", "jarvis", "silero")
const SILERO_PY = path.join(SILERO_DIR, "venv", "Scripts", "python.exe")
const SILERO_MODEL = path.join(SILERO_DIR, "v5_ru.pt")
const SILERO_SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), "silero_tts.py")

// English neural TTS: Piper (official rhasspy/piper 2023.11.14-2 binary, MIT) with the
// en_US-ryan-high male voice (CC BY-NC-SA 4.0), stored under %LOCALAPPDATA%\Jarvis\piper.
const PIPER_DIR =
  process.platform === "win32"
    ? path.join(process.env.LOCALAPPDATA || path.join(homedir(), "AppData", "Local"), "Jarvis", "piper")
    : path.join(homedir(), ".local", "share", "jarvis", "piper")
const PIPER_EXE = path.join(PIPER_DIR, "piper", "piper.exe")
const PIPER_VOICES: Record<string, string> = {
  ryan: path.join(PIPER_DIR, "voices", "en_US-ryan-high", "en_US-ryan-high.onnx"),
}
const ENGLISH_VOICE = "en-US-GuyNeural"

type SileroWorker = {
  proc: any
  ready: Promise<void>
  pending: Map<number, { resolve: (v: any) => void; reject: (e: any) => void }>
  seq: number
}
let silero: SileroWorker | null = null

function ensureSilero(): Promise<SileroWorker> {
  if (silero) return silero.ready.then(() => silero as SileroWorker)
  const pending = new Map<number, { resolve: (v: any) => void; reject: (e: any) => void }>()
  const proc = spawn(SILERO_PY, [SILERO_SCRIPT, SILERO_MODEL], { windowsHide: true, stdio: ["pipe", "pipe", "pipe"] })
  const worker: SileroWorker = { proc, pending, seq: 1, ready: Promise.resolve() }
  worker.ready = new Promise<void>((resolveReady, rejectReady) => {
    const timer = setTimeout(() => rejectReady(new Error("silero worker start timeout")), 60_000)
    let buf = ""
    proc.stdout.on("data", (chunk: Buffer) => {
      buf += chunk.toString("utf8")
      let idx: number
      while ((idx = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, idx).trim()
        buf = buf.slice(idx + 1)
        if (!line) continue
        try {
          const msg = JSON.parse(line)
          if (msg.ready) {
            clearTimeout(timer)
            resolveReady()
          } else if (msg.id !== undefined && pending.has(msg.id)) {
            const item = pending.get(msg.id)!
            pending.delete(msg.id)
            item.resolve(msg)
          }
        } catch {}
      }
    })
    proc.once("exit", () => {
      clearTimeout(timer)
      rejectReady(new Error("silero worker exited"))
      if (silero && silero.proc === proc) silero = null
      for (const item of pending.values()) item.reject(new Error("silero worker exited"))
      pending.clear()
    })
    proc.once("error", (error: any) => {
      clearTimeout(timer)
      rejectReady(error)
      if (silero && silero.proc === proc) silero = null
    })
  })
  worker.ready.catch(() => {
    if (silero && silero.proc === proc) silero = null
  })
  silero = worker
  // Silence unhandled rejection warning when nobody awaits ready yet.
  worker.ready.catch(() => {})
  return worker.ready.then(() => worker)
}

async function synthesizeSilero(input: { text: string; dir: string; voice?: string }) {
  const worker = await ensureSilero()
  const id = worker.seq++
  const outDir = path.join(input.dir, "temp", "tts")
  const reply: any = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      worker.pending.delete(id)
      reject(new Error("silero synthesis timeout"))
    }, 120_000)
    worker.pending.set(id, {
      resolve: (v) => {
        clearTimeout(timer)
        resolve(v)
      },
      reject: (e) => {
        clearTimeout(timer)
        reject(e)
      },
    })
    worker.proc.stdin.write(JSON.stringify({ id, text: input.text, speaker: input.voice || "aidar", outDir }) + "\n")
  })
  if (!reply.ok) throw new Error(reply.error || "silero synthesis failed")
  return { path: reply.path as string, mime: "audio/wav", ms: Number(reply.ms) || 0 }
}

// ---------------------------------------------------------------------------
// Local STT: whisper.cpp server (small-q5_1), installed under %LOCALAPPDATA%\Jarvis\whisper.
// OpenCode API (free mimo) stays as a fallback when the local engine is unavailable.
// ---------------------------------------------------------------------------
const WHISPER_DIR =
  process.platform === "win32"
    ? path.join(process.env.LOCALAPPDATA || path.join(homedir(), "AppData", "Local"), "Jarvis", "whisper")
    : path.join(homedir(), ".local", "share", "jarvis", "whisper")
const WHISPER_BIN = path.join(WHISPER_DIR, "bin", "Release", "whisper-server.exe")
const WHISPER_MODEL = path.join(WHISPER_DIR, "models", "ggml-small-q5_1.bin")
const WHISPER_THREADS = process.env.JARVIS_WHISPER_THREADS || "12"
const WHISPER_BEAM = process.env.JARVIS_WHISPER_BEAM || "1"

let whisper: { proc: any; port: number; ready: Promise<number> } | null = null

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer()
    srv.once("error", reject)
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address() as net.AddressInfo
      srv.close(() => resolve(addr.port))
    })
  })
}

function waitPort(port: number, timeoutMs: number): Promise<boolean> {
  const started = Date.now()
  return new Promise((resolve) => {
    const attempt = () => {
      const sock = net.connect(port, "127.0.0.1")
      let done = false
      sock.once("connect", () => {
        done = true
        sock.destroy()
        resolve(true)
      })
      sock.once("error", () => {
        sock.destroy()
        if (done) return
        if (Date.now() - started > timeoutMs) resolve(false)
        else setTimeout(attempt, 200)
      })
    }
    attempt()
  })
}

async function ensureWhisper(): Promise<{ port: number }> {
  if (whisper) {
    const port = await whisper.ready
    return { port }
  }
  const port = await freePort()
  const proc = spawn(
    WHISPER_BIN,
    ["-m", WHISPER_MODEL, "--host", "127.0.0.1", "--port", String(port), "-t", WHISPER_THREADS, "-bs", WHISPER_BEAM, "-bo", "1"],
    { windowsHide: true, stdio: "ignore" },
  )
  const ready = waitPort(port, 30_000).then((ok) => {
    if (!ok) {
      try {
        proc.kill()
      } catch {}
      whisper = null
      throw new Error("whisper-server did not start (timeout)")
    }
    return port
  })
  proc.once("exit", () => {
    if (whisper && whisper.proc === proc) whisper = null
  })
  whisper = { proc, port, ready }
  await probeLog(`${new Date().toISOString()} whisper-server spawned port=${port}`)
  return { port: await ready }
}

async function transcribeWhisper(audioBase64: string, mime: string, language: string) {
  const { port } = await ensureWhisper()
  const started = Date.now()
  const bytes = Buffer.from(audioBase64, "base64")
  const form = new FormData()
  form.append("file", new Blob([bytes], { type: mime }), "audio.wav")
  form.append("language", language)
  form.append("response_format", "json")
  // Recognition glossary: biases whisper toward frequent terms of this assistant.
  form.append(
    "prompt",
    "Джарвис, OpenCode, Claude, GitHub, TypeScript, JavaScript, package.json, интерфейс, сессия, проект, файл, тесты, модель, голосовой режим.",
  )
  const res = await fetch(`http://127.0.0.1:${port}/inference`, { method: "POST", body: form })
  if (!res.ok) throw new Error(`whisper-server HTTP ${res.status}`)
  const body: any = await res.json()
  const text = String(body?.text ?? "").replace(/\s+/g, " ").trim()
  return { text, ms: Date.now() - started }
}

async function transcribeOpencode(ctx: any, audioBase64: string, mime: string, language: string) {
  const started = Date.now()
  const result: any = await ctx.experimental.generate.transcription({
    model: DEFAULT_STT_MODEL,
    audio: { data: audioBase64, mime },
    language,
  })
  return { text: String(result?.text ?? "").trim(), ms: Date.now() - started }
}
// Edge TTS is tried first (Dmitry, online). After a failure it is skipped for a while, and the
// offline WinRT voice (Pavel, male ru-RU) answers immediately.
let edgeBrokenUntil = 0

// Drop synthesized clips older than one hour (best effort, at most once per 5 minutes).
let lastTtsCleanup = 0
async function cleanupOldTts(dir: string) {
  if (Date.now() - lastTtsCleanup < 5 * 60_000) return
  lastTtsCleanup = Date.now()
  try {
    const ttsDir = path.join(dir, "temp", "tts")
    const names = await readdir(ttsDir)
    const cutoff = Date.now() - 60 * 60_000
    for (const name of names) {
      if (!/^tts-.*\.(mp3|wav)$/.test(name)) continue
      const full = path.join(ttsDir, name)
      try {
        const info = await stat(full)
        if (info.mtimeMs < cutoff) await unlink(full)
      } catch {}
    }
  } catch {}
}

async function synthesizePiper(input: { text: string; dir: string; voice?: string }) {
  const started = Date.now()
  const voice = String(input.voice || "ryan").trim().toLowerCase()
  const model = PIPER_VOICES[voice]
  if (!model) throw new Error(`piper voice not found: ${voice}`)
  const text = String(input.text || "").replace(/\s+/g, " ").trim()
  if (!text) throw new Error("piper: empty text")
  const outDir = path.join(input.dir, "temp", "tts")
  await mkdir(outDir, { recursive: true })
  const file = path.join(outDir, `tts-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.wav`)
  await new Promise<void>((resolve, reject) => {
    const proc = spawn(PIPER_EXE, ["--model", model, "--output_file", file], {
      cwd: path.dirname(PIPER_EXE),
      windowsHide: true,
      stdio: ["pipe", "pipe", "pipe"],
    })
    let stderr = ""
    const timer = setTimeout(() => {
      try {
        proc.kill()
      } catch {}
      reject(new Error("piper synthesis timeout"))
    }, 120_000)
    proc.stderr.on("data", (chunk: Buffer) => {
      stderr = (stderr + chunk.toString("utf8")).slice(-2000)
    })
    proc.once("error", (error: any) => {
      clearTimeout(timer)
      reject(error)
    })
    proc.once("close", (code: number | null) => {
      clearTimeout(timer)
      if (code === 0) resolve()
      else reject(new Error(`piper exited with code ${code}: ${stderr.trim().slice(-300)}`))
    })
    proc.stdin.on("error", () => {})
    proc.stdin.end(text + "\n", "utf8")
  })
  const info = await stat(file)
  if (!info.size || info.size <= 44) throw new Error("piper returned empty audio")
  return { path: file, mime: "audio/wav", ms: Date.now() - started }
}

async function synthesizePavel(input: { text: string; dir: string; voice?: string }) {
  const started = Date.now()
  const outDir = path.join(input.dir, "temp", "tts")
  await mkdir(outDir, { recursive: true })
  const file = path.join(outDir, `tts-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.wav`)
  const script = path.join(path.dirname(fileURLToPath(import.meta.url)), "winrt-tts.ps1")
  await execFileAsync(
    "powershell.exe",
    ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", script, "-Text", input.text, "-OutFile", file, "-Voice", input.voice || "Pavel"],
    { timeout: 30_000, windowsHide: true },
  )
  return { path: file, mime: "audio/wav", ms: Date.now() - started }
}

async function synthesizeEdge(input: { text: string; dir: string; voice?: string; rate?: string }) {
  const started = Date.now()
  const mod: any = await import("msedge-tts")
  const { MsEdgeTTS, OUTPUT_FORMAT } = mod
  const tts = new MsEdgeTTS()
  try {
    await tts.setMetadata(input.voice || DEFAULT_VOICE, OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3)
    const { audioStream } = tts.toStream(input.text, { rate: input.rate || "+0%" })
    const chunks: Buffer[] = []
    const bytes: Buffer = await new Promise((resolve, reject) => {
      audioStream.on("data", (chunk: Buffer) => chunks.push(Buffer.from(chunk)))
      audioStream.on("end", () => resolve(Buffer.concat(chunks)))
      audioStream.on("error", reject)
    })
    if (!bytes.length) throw new Error("Edge TTS returned empty audio")
    const outDir = path.join(input.dir, "temp", "tts")
    await mkdir(outDir, { recursive: true })
    const file = path.join(outDir, `tts-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.mp3`)
    await writeFile(file, bytes)
    return { path: file, mime: "audio/mpeg", ms: Date.now() - started }
  } finally {
    try {
      tts.close()
    } catch {}
  }
}

export default Plugin.define({
  id: JARVIS_ID,
  async setup(ctx) {
    console.log(`[jarvis] server part loaded: OpenCode ${ctx.app.version}`)
    await probeLog(`--- server setup ${new Date().toISOString()} opencode=${ctx.app.version} ---`)

    // Voice state tracked from the GUI half (voiceState RPC) and pending voice questions.
    const voice = { active: false, sessionID: "", client: "" }
    const pendingQuestions = new Map<string, PendingQuestion>()

    // Voice agent: spoken Russian answers, working commentary and Jarvis voice tools.
    await ctx.agent.transform((editor) => {
      editor.update(JARVIS_ID, (agent) => {
        agent.description = "Jarvis — голосовой ассистент OpenCode Desktop (голос, модель, мышление, скиллы)"
        agent.mode = "primary"
        agent.system = JARVIS_SYSTEM
        // The built-in question UI does not fit hands-free voice: Jarvis asks through jarvis_question.
        const perms = Array.isArray(agent.permissions) ? agent.permissions.filter((p: any) => p.action !== "question") : []
        perms.push({ action: "question", resource: "*", effect: "deny" })
        agent.permissions = perms
      })
    })

    const emitRpcEvent = async (name: string, data: any) => {
      try {
        await (registration.events.emit as any)(name, data)
      } catch (error: any) {
        await probeLog(`${new Date().toISOString()} emit ${name} error ${String(error?.message || error)}`)
      }
    }

    const registration = await ctx.rpc.register(JarvisRpc, {
      ping: async (input) => {
        const message = (input as { message?: string } | null)?.message ?? ""
        return { reply: `pong: ${message}`, version: ctx.app.version, pid: process.pid }
      },
      probeLog: async (input) => probeLog((input as { line?: string } | null)?.line ?? ""),

      sessionEnsure: async (input) => {
        const title = (input as { title?: string } | null)?.title || "Джарвис"
        const created: any = await ctx.session.create({ title })
        const sessionID = created?.id ?? created?.sessionID
        if (!sessionID) throw new Error("session.create returned no id")
        try {
          await ctx.session.switchAgent({ sessionID, agent: JARVIS_ID })
        } catch (error) {
          console.error("[jarvis] switchAgent failed", error)
        }
        await probeLog(`${new Date().toISOString()} session created ${sessionID}`)
        return { sessionID }
      },

      sessionAlive: async (input) => {
        const sessionID = (input as { sessionID?: string }).sessionID ?? ""
        try {
          const info = await ctx.session.get({ sessionID })
          return { alive: Boolean(info) }
        } catch {
          return { alive: false }
        }
      },

      sessionAgent: async (input) => {
        const sessionID = (input as { sessionID?: string }).sessionID ?? ""
        try {
          const raw: any = await ctx.session.get({ sessionID })
          const session = raw?.data ?? raw
          return { agent: String(session?.agent || "") }
        } catch {
          return { agent: "" }
        }
      },

      ask: async (input) => {
        const { sessionID, text, delivery, voice: voiceTurn } = input as {
          sessionID: string
          text: string
          delivery?: "steer" | "queue"
          voice?: boolean
        }
        const payload: any = { sessionID, text }
        if (delivery) payload.delivery = delivery
        if (voiceTurn) {
          payload.metadata = { source: "jarvis-voice" }
          // Voice state is per conversation: voice.active was set by the GUI voiceState call
          // for this session. Bind it on the first voice prompt (draft -> created session).
          if (voice.active && sessionID) voice.sessionID = sessionID
        }
        await ctx.session.prompt(payload)
        return { ok: true }
      },

      interrupt: async (input) => {
        const { sessionID } = input as { sessionID: string }
        try {
          await ctx.session.interrupt({ sessionID, resume: false })
          return { ok: true }
        } catch (error) {
          await probeLog(`${new Date().toISOString()} interrupt error ${String(error)}`)
          return { ok: false }
        }
      },

      // Mobile / remote voice calls: synthesize a phrase and return the audio inline (base64),
      // since the caller can't read server-side temp files.
      speak: async (input) => {
        const { text, engine, voice, dir } = input as {
          text: string
          engine?: "silero" | "piper"
          voice?: string
          dir?: string
        }
        const clean = String(text || "").trim()
        if (!clean) throw new Error("speak: empty text")
        const targetDir = String(dir || (ctx as any).location?.directory || process.cwd())
        const started = Date.now()
        const out =
          engine === "piper"
            ? await synthesizePiper({ text: clean, dir: targetDir, voice: voice || "ryan" })
            : await synthesizeSilero({ text: clean, dir: targetDir, voice: voice || "eugene" })
        const bytes = await readFile(out.path)
        const ms = Date.now() - started
        await probeLog(`${new Date().toISOString()} speak ok ms=${ms} chars=${clean.length} engine=${engine || "silero"} voice=${voice || (engine === "piper" ? "ryan" : "eugene")}`)
        return { audioBase64: bytes.toString("base64"), mime: out.mime, ms }
      },

      voiceState: async (input) => {
        const { active, sessionID, client } = input as { active: boolean; sessionID?: string; client?: string }
        const who = String(client || "").trim()
        const owner = voice.client || ""
        const sid = sessionID === undefined ? undefined : String(sessionID || "")
        if (active) {
          // A phone call owns server-side voice state while it runs; the desktop GUI waking up
          // for the same session must not steal it (the phone would lose tools/questions).
          if (owner === "mobile" && who && who !== "mobile" && voice.active) {
            await probeLog(`${new Date().toISOString()} voice state rejected owner=${owner} client=${who}`)
            return { ok: false }
          }
          const changedState = !voice.active || voice.sessionID !== (sid ?? voice.sessionID) || owner !== (who || owner)
          voice.active = true
          voice.client = who || owner || "unknown"
          if (sid !== undefined) voice.sessionID = sid
          if (changedState) await probeLog(`${new Date().toISOString()} voice state active=true session=${voice.sessionID || "-"} client=${voice.client}`)
          return { ok: true }
        }
        if (owner && who !== owner) {
          await probeLog(`${new Date().toISOString()} voice state off ignored owner=${owner} client=${who || "-"}`)
          return { ok: true }
        }
        if (sid !== undefined && voice.sessionID && sid !== voice.sessionID && who !== "desktop") {
          await probeLog(`${new Date().toISOString()} voice state off ignored session mismatch owner=${owner} client=${who || "-"}`)
          return { ok: true }
        }
        const changedState = voice.active || owner !== ""
        voice.active = false
        voice.client = ""
        if (sid !== undefined) voice.sessionID = sid
        if (changedState) await probeLog(`${new Date().toISOString()} voice state active=false session=${voice.sessionID || "-"}`)
        return { ok: true }
      },

      questionReply: async (input) => {
        const { id, answer, selected, cancelled, reason } = input as {
          id: string
          answer?: string
          selected?: string[]
          cancelled?: boolean
          reason?: string
        }
        const pending = pendingQuestions.get(id)
        if (!pending) {
          await probeLog(`${new Date().toISOString()} question reply rpc unresolved id=${id} cancelled=${Boolean(cancelled)} reason=${reason || ""}`)
          return { ok: true, resolved: false }
        }
        pendingQuestions.delete(id)
        pending.resolve({ answer, selected, cancelled: Boolean(cancelled), reason })
        await probeLog(`${new Date().toISOString()} question reply rpc id=${id} cancelled=${Boolean(cancelled)} reason=${reason || ""}`)
        return { ok: true, resolved: true }
      },

      wakeControl: async (input) => {
        const { enabled, wakeWord } = input as { enabled: boolean; wakeWord?: string }
        if (typeof wakeWord === "string") {
          setWakeWord(wakeWord)
          await probeLog(`${new Date().toISOString()} wake word set ${JSON.stringify(wakeWord.trim())}`)
        }
        const before = wakeState()
        const res = setWakeEnabled(Boolean(enabled), (line: string) => probeLog(line))
        const after = wakeState()
        if (before.running !== after.running || before.state !== after.state || before.error !== after.error) {
          await probeLog(`${new Date().toISOString()} wake control enabled=${Boolean(enabled)} state=${after.state} running=${after.running}`)
        }
        return { ok: true, state: res.state }
      },

      permissionReply: async (input) => {
        const { requestID, decision, message } = input as { requestID: string; decision: string; message?: string }
        // Voice confirmations are never "always": only once or reject.
        const safeDecision = decision === "once" ? "once" : "reject"
        try {
          const payload: any = { requestID, decision: safeDecision }
          if (message) payload.message = message
          await ctx.permission.reply(payload)
          await probeLog(`${new Date().toISOString()} permission reply request=${requestID} decision=${safeDecision}`)
          return { ok: true }
        } catch (error: any) {
          await probeLog(`${new Date().toISOString()} permission reply error ${String(error?.message || error)}`)
          return { ok: false }
        }
      },


      transcribe: async (input) => {
        const { audioBase64, mime, language, engine } = input as {
          audioBase64: string
          mime?: string
          language?: string
          engine?: "auto" | "whisper" | "opencode"
        }
        const mimeType = mime || "audio/wav"
        const lang = language || "ru"
        const mode = engine || "auto"
        // Local whisper.cpp first (offline); OpenCode API as fallback unless a specific engine is forced.
        if (mode !== "opencode") {
          try {
            const out = await transcribeWhisper(audioBase64, mimeType, lang)
            await probeLog(`${new Date().toISOString()} transcribe whisper ok ms=${out.ms} chars=${out.text.length}`)
            return { text: out.text, ms: out.ms, provider: "whisper.cpp/small-q5_1" }
          } catch (whisperError: any) {
            await probeLog(`${new Date().toISOString()} whisper failed: ${String(whisperError?.message || whisperError)}`)
            if (mode === "whisper") throw whisperError
          }
        }
        try {
          const out = await transcribeOpencode(ctx, audioBase64, mimeType, lang)
          await probeLog(`${new Date().toISOString()} transcribe opencode ok ms=${out.ms} chars=${out.text.length}`)
          return { text: out.text, ms: out.ms, provider: `${DEFAULT_STT_MODEL.providerID}/${DEFAULT_STT_MODEL.id}` }
        } catch (error: any) {
          await probeLog(`${new Date().toISOString()} transcribe error ${String(error?.message || error)}`)
          throw error
        }
      },

      synthesize: async (input) => {
        const { text, dir, engine, voice, rate } = input as {
          text: string
          dir: string
          engine?: "auto" | "silero" | "edge" | "winrt" | "piper" | "edge-en"
          voice?: string
          rate?: string
        }
        const mode = engine || "auto"
        void cleanupOldTts(dir)
        // Voice chains:
        // - "silero"/"auto": Silero v5_ru (local neural, male aidar/eugene) → Pavel on failure.
        // - "edge": Edge Dmitry (online, flaky here) → Silero → Pavel.
        // - "winrt": Pavel only.
        // - "piper": Piper en_US-ryan-high (local English neural, male) only.
        // - "edge-en": Edge en-US-GuyNeural (online English, male) only.
        if (mode === "piper") {
          try {
            const out = await synthesizePiper({ text, dir, voice: voice || "ryan" })
            await probeLog(`${new Date().toISOString()} synthesize piper ok ms=${out.ms} chars=${text.length} voice=${voice || "ryan"}`)
            return out
          } catch (error: any) {
            await probeLog(`${new Date().toISOString()} synthesize piper error ${String(error?.message || error)}`)
            throw error
          }
        }
        if (mode === "edge-en") {
          try {
            const out = await synthesizeEdge({ text, dir, voice: voice || ENGLISH_VOICE, rate })
            await probeLog(`${new Date().toISOString()} synthesize edge-en ok ms=${out.ms} chars=${text.length}`)
            return out
          } catch (error: any) {
            await probeLog(`${new Date().toISOString()} synthesize edge-en error ${String(error?.message || error)}`)
            throw error
          }
        }
        const onlyPavel = mode === "winrt"
        if (!onlyPavel) {
          try {
            const out = await synthesizeSilero({ text, dir, voice })
            await probeLog(`${new Date().toISOString()} synthesize silero ok ms=${out.ms} chars=${text.length} voice=${voice || "aidar"}`)
            return out
          } catch (error: any) {
            await probeLog(`${new Date().toISOString()} silero failed: ${String(error?.message || error)}`)
            if (mode === "silero") {
              // Solitary Silero mode still prefers any voice over silence: continue to runtime/Pavel.
            }
          }
        }
        if (mode === "edge") {
          try {
            const out = await synthesizeEdge({ text, dir, voice, rate })
            await probeLog(`${new Date().toISOString()} synthesize edge ok ms=${out.ms} chars=${text.length}`)
            return out
          } catch (error: any) {
            edgeBrokenUntil = Date.now() + 10 * 60_000
            await probeLog(`${new Date().toISOString()} edge failed: ${String(error?.message || error)}`)
          }
        }
        try {
          const out = await synthesizePavel({ text, dir, voice: mode === "winrt" ? voice || "Pavel" : "Pavel" })
          await probeLog(`${new Date().toISOString()} synthesize pavel ok ms=${out.ms} chars=${text.length}`)
          return out
        } catch (error: any) {
          await probeLog(`${new Date().toISOString()} synthesize pavel error ${String(error?.message || error)}`)
          throw error
        }
      },
    })

    // Wake-word daemon events -> windows (rpc.jarvis.wake). The daemon is shared by the whole
    // server process; duplicate events across locations are deduplicated by seq in the GUI.
    // Command recordings (WAV from the daemon) are transcribed locally by whisper-server first.
    const detachWake = attachWakeListener(
      (event) => {
        if (event && event.type === "command") {
          const commandEvent = event
          // One transcription per command across all plugin instances (separate VMs share the hub).
          if (!claimWakeCommand(String(commandEvent.instance || ""), Number(commandEvent.seq) || 0)) return
          void (async () => {
            const started = Date.now()
            let text = ""
            let error = ""
            try {
              const out = await transcribeWhisper(String(commandEvent.audio || ""), "audio/wav", "ru")
              text = out.text
            } catch (e: any) {
              error = String(e?.message || e)
            }
            const sttMs = Date.now() - started
            await probeLog(
              `${new Date().toISOString()} wake command stt ms=${sttMs} chars=${text.length}${error ? ` error=${error}` : ""} text=${JSON.stringify(text)}`,
            )
            const payload: any = { type: "command", seq: Number(commandEvent.seq) || 0, text, sttMs }
            if (error) payload.error = error.slice(0, 200)
            await emitRpcEvent("wake", payload)
          })()
          return
        }
        void emitRpcEvent("wake", event)
      },
      (line) => probeLog(line),
    )

    // Jarvis-mode tools (available only to the `jarvis` agent; see tools.ts).
    let toolsRegistration: any = null
    try {
      toolsRegistration = await registerJarvisTools({ ctx, emit: emitRpcEvent, probeLog, voice, pendingQuestions })
    } catch (error: any) {
      console.error("[jarvis] tool registration failed", error)
      await probeLog(`${new Date().toISOString()} tool registration failed ${String(error?.message || error)}`)
    }

    // Voice-turn style for any session/agent: when the last user message came from Jarvis voice
    // (metadata.source === "jarvis-voice"), add one short spoken-style instruction to the call.
    let contextHook: any = null
    try {
      contextHook = await ctx.session.hook("context", (event: any) => {
        const messages: any[] = Array.isArray(event?.messages) ? event.messages : []
        let lastUser: any = null
        for (let i = messages.length - 1; i >= 0; i--) {
          const m = messages[i]
          if (!m) continue
          const role = m.role ?? m.info?.role
          if (role && role !== "user") continue
          lastUser = m
          break
        }
        if (!lastUser) return
        const meta = lastUser.metadata ?? lastUser.info?.metadata
        if (meta && meta.source === "jarvis-voice") {
          if (Array.isArray(event.system)) event.system.push({ type: "text", text: VOICE_TURN_NOTE })
          else if (typeof event.system === "string") event.system += "\n\n" + VOICE_TURN_NOTE
        }
      })
    } catch (error) {
      console.error("[jarvis] context hook failed", error)
    }

    return async () => {
      try {
        await contextHook?.dispose?.()
      } catch {}
      for (const pending of pendingQuestions.values()) {
        clearTimeout(pending.timer)
        try {
          pending.resolve({ cancelled: true, reason: "plugin-dispose" })
        } catch {}
      }
      pendingQuestions.clear()
      try {
        detachWake()
      } catch {}
      try {
        await toolsRegistration?.dispose?.()
      } catch {}
      if (whisper) {
        try {
          whisper.proc.kill()
        } catch {}
        whisper = null
      }
      if (silero) {
        try {
          silero.proc.kill()
        } catch {}
        silero = null
      }
      await registration.dispose()
    }
  },
})
