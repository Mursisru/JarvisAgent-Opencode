// Custom tools for the Jarvis agent (voice mode). Registered for everyone, but every tool
// refuses to work unless the calling agent is `jarvis`, so they are inert in Build/Plan/other agents.
import { Schema } from "effect"
import { carryVariant, isChatModel, pickVariant, resolveModel, searchModels, variantIds } from "./model-pick.js"
import { collectSkills, searchSkills } from "./skills.js"

export const JARVIS_AGENT_ID = "jarvis"
const NOT_JARVIS = "Инструмент доступен только в режиме Джарвиса: агент jarvis или активный голосовой режим."
const MAX_MODEL_LINES = 50
const QUESTION_TIMEOUT_SEC = 60

export type QuestionReply = {
  answer?: string
  selected?: string[]
  cancelled?: boolean
  reason?: string
}

export type PendingQuestion = {
  resolve: (reply: QuestionReply) => void
  sessionID: string
  timer: any
}

export type ToolDeps = {
  ctx: any
  emit: (name: string, data: any) => Promise<void>
  probeLog: (line: string) => Promise<any>
  voice: { active: boolean; sessionID: string }
  pendingQuestions: Map<string, PendingQuestion>
}

function errText(error: any): string {
  return String((error && error.message) || error)
}

function modelLine(model: any): string {
  const vids = variantIds(model.variants)
  return `- ${model.providerID}/${model.id} — ${model.name || model.id}${vids.length ? ` [${vids.join("/")}]` : ""}`
}

function normalizeOptions(input: any): Array<{ label: string; description?: string }> {
  const list = Array.isArray(input) ? input : []
  const out: Array<{ label: string; description?: string }> = []
  for (const item of list) {
    if (typeof item === "string") {
      const label = item.trim()
      if (label) out.push({ label })
      continue
    }
    if (!item || typeof item !== "object") continue
    const label = String(item.label || item.value || item.text || "").trim()
    if (!label) continue
    const description = item.description ? String(item.description).trim() : ""
    out.push(description ? { label, description } : { label })
  }
  return out.slice(0, 8)
}

export async function registerJarvisTools(deps: ToolDeps) {
  const { ctx } = deps
  let questionSeq = 1

  const runOff = async (context: any, _input: any) => {
    const sessionID = String(context?.sessionID || "")
    await deps.emit("turnOff", { reason: "agent-tool", sessionID })
    await deps.probeLog(`${new Date().toISOString()} tool jarvis_off session=${sessionID}`)
    return "Голосовой режим Джарвиса выключен. Коротко попрощайся с пользователем — эта реплика уже не будет озвучена."
  }

  const runNewSession = async (context: any, _input: any) => {
    const sessionID = String(context?.sessionID || "")
    await deps.emit("newSession", { reason: "agent-tool", sessionID })
    await deps.probeLog(`${new Date().toISOString()} tool jarvis_new_session session=${sessionID}`)
    return "Новая сессия открыта, старая сессия сохранена; голосовой режим Джарвиса выключен. Эта реплика не будет озвучена — ничего не добавляй."
  }

  const runModel = async (context: any, input: any) => {
    const raw: any = input || {}
    const action = String(raw.action || "").trim().toLowerCase()
    const rawList: any = await ctx.model.list()
    const models: any[] = Array.isArray(rawList?.data) ? rawList.data : Array.isArray(rawList) ? rawList : []
    const list = models.filter(isChatModel)
    const query = String(raw.query || "").trim()
    const wantList = action === "list" || action === "show" || (!raw.providerID && !raw.modelID && !query)
    if (wantList) {
      const found = query
        ? searchModels(list, query)
        : list.slice().sort((a, b) => String(a.name || a.id).localeCompare(String(b.name || b.id)))
      await deps.probeLog(`${new Date().toISOString()} tool jarvis_model list query=${JSON.stringify(query)} found=${found.length} total=${list.length}`)
      if (query && !found.length) return `Модели по запросу «${query}» не найдены. Всего доступно моделей: ${list.length}.`
      const shown = found.slice(0, MAX_MODEL_LINES)
      const head = query ? `Модели по запросу «${query}»: ${found.length} из ${list.length} доступных.` : `Доступные модели (${found.length}):`
      const tail = found.length > shown.length ? `…и ещё ${found.length - shown.length} — уточни запрос.` : ""
      return [head, ...shown.map(modelLine), tail].filter(Boolean).join("\n")
    }
    const resolved = resolveModel(models, { providerID: raw.providerID, modelID: raw.modelID, query })
    if (!resolved.model) {
      if (resolved.candidates.length) {
        return [
          "Уточни модель — подходят несколько:",
          ...resolved.candidates.map(modelLine),
          "Вызови jarvis_model ещё раз с точными providerID и modelID.",
        ].join("\n")
      }
      return `Модель не найдена${query ? ` по запросу «${query}»` : ""}. Вызови jarvis_model с action «list», чтобы посмотреть доступные модели.`
    }
    const model = resolved.model
    const sessRaw: any = await ctx.session.get({ sessionID: context.sessionID })
    const session = sessRaw?.data ?? sessRaw
    const current = session?.model
    const carried = carryVariant(model, current?.variant)
    const ref: any = { providerID: model.providerID, id: model.id }
    if (carried.variant) ref.variant = carried.variant
    await ctx.session.switchModel({ sessionID: context.sessionID, model: ref })
    await deps.probeLog(
      `${new Date().toISOString()} tool jarvis_model set ${model.providerID}/${model.id} variant=${ref.variant || "-"} from=${current ? `${current.providerID}/${current.id}#${current.variant || "-"}` : "-"}`,
    )
    const vids = variantIds(model.variants)
    const levelText = ref.variant
      ? `уровень мышления: ${ref.variant}${carried.carried ? "" : " (по умолчанию для модели)"}`
      : "уровень мышления не задан"
    return `Модель переключена: ${model.name || model.id} (${model.providerID}/${model.id}), ${levelText}.${vids.length ? ` Доступные уровни: ${vids.join(", ")}.` : ""}`
  }

  const runThinking = async (context: any, input: any) => {
    const sessRaw: any = await ctx.session.get({ sessionID: context.sessionID })
    const session = sessRaw?.data ?? sessRaw
    let ref: any = session?.model
    if (!ref) {
      const defRaw: any = await ctx.model.default()
      const def = defRaw?.data ?? defRaw
      if (def) ref = { providerID: def.providerID, id: def.id }
    }
    if (!ref) return "Не удалось определить модель текущей сессии."
    const rawList: any = await ctx.model.list()
    const models: any[] = Array.isArray(rawList?.data) ? rawList.data : Array.isArray(rawList) ? rawList : []
    const model = models.find((item) => item.providerID === ref.providerID && item.id === ref.id)
    const vids = variantIds(model?.variants)
    const modelName = model?.name || ref.id
    const level = String((input && input.level) || "").trim()
    if (!level || ["current", "list", "show"].includes(level.toLowerCase())) {
      return `Текущая модель: ${modelName} (${ref.providerID}/${ref.id}); уровень мышления: ${ref.variant || "по умолчанию"}; доступные уровни: ${vids.length ? vids.join(", ") : "нет"}.`
    }
    if (!vids.length) return `У модели ${modelName} нет настройки уровня мышления.`
    const picked = pickVariant(model.variants, level)
    if (picked.note === "default" || !picked.chosen) {
      if (picked.note === "default") {
        const def = model.experimental?.defaultVariant && vids.includes(model.experimental.defaultVariant) ? model.experimental.defaultVariant : undefined
        const nextRef: any = { providerID: ref.providerID, id: ref.id }
        if (def) nextRef.variant = def
        await ctx.session.switchModel({ sessionID: context.sessionID, model: nextRef })
        await deps.probeLog(`${new Date().toISOString()} tool jarvis_thinking default ${ref.providerID}/${ref.id} variant=${def || "-"}`)
        return `Уровень мышления сброшен на значение по умолчанию${def ? `: ${def}` : ""}. Доступные уровни: ${vids.join(", ")}.`
      }
      return `Не удалось подобрать уровень «${level}». Для модели ${modelName} доступны: ${vids.join(", ")}.`
    }
    const nextRef = { providerID: ref.providerID, id: ref.id, variant: picked.chosen }
    await ctx.session.switchModel({ sessionID: context.sessionID, model: nextRef })
    await deps.probeLog(
      `${new Date().toISOString()} tool jarvis_thinking set ${ref.providerID}/${ref.id} variant=${picked.chosen} requested=${level} exact=${picked.exact}`,
    )
    return `Уровень мышления установлен: ${picked.chosen}${picked.exact ? "" : ` (ближайший к «${level}»)`}. Модель: ${modelName}. Доступные уровни: ${vids.join(", ")}.`
  }

  const runSkills = async (context: any, input: any) => {
    const raw: any = input || {}
    let embedded: any = null
    try {
      embedded = await ctx.skill.list()
    } catch {}
    const projectDir = ctx?.location?.directory || ctx?.location?.project?.directory
    const skills = await collectSkills(embedded, projectDir)
    const query = String(raw.query || "").trim()
    const limit = Math.max(1, Math.min(50, Math.floor(Number(raw.limit)) || 20))
    const { matches, total } = searchSkills(skills, query, limit)
    await deps.probeLog(`${new Date().toISOString()} tool jarvis_skills query=${JSON.stringify(query)} matches=${total} total=${skills.length}`)
    if (!matches.length) {
      return query
        ? `Скиллы по запросу «${query}» не найдены. Всего доступно скиллов: ${skills.length}.`
        : `Скиллы не найдены (всего доступно: ${skills.length}).`
    }
    const lines = matches.map((skill) => `- ${skill.name}${skill.description ? ": " + skill.description.slice(0, 180) : ""}`)
    const head = query
      ? `Скиллы по запросу «${query}»: найдено ${total}, показано ${matches.length} (всего доступно ${skills.length}).`
      : `Доступные скиллы: показано ${matches.length} из ${total}.`
    const tail = total > matches.length ? `…и ещё ${total - matches.length} — уточни запрос.` : ""
    return [head, ...lines, tail, "Чтобы применить скилл, загрузи его инструментом skill (имя скилла — до двоеточия)."]
      .filter(Boolean)
      .join("\n")
  }

  const runQuestion = async (context: any, input: any) => {
    const question = String(input?.question || "").trim()
    if (!question) return "Не указан текст вопроса."
    if (!deps.voice.active) {
      return "Голосовой режим Джарвиса сейчас не активен — задай вопрос пользователю обычным текстом и дождись ответа."
    }
    const id = `q_${Date.now().toString(36)}_${questionSeq++}`
    const options = normalizeOptions(input?.options)
    const payload: any = {
      id,
      sessionID: String(context?.sessionID || ""),
      question,
      options,
      multiple: Boolean(input?.multiple),
      timeoutSec: QUESTION_TIMEOUT_SEC,
    }
    const header = String(input?.header || "").trim()
    if (header) payload.header = header.slice(0, 60)
    const replyPromise = new Promise<QuestionReply>((resolve) => {
      const timer = setTimeout(() => {
        deps.pendingQuestions.delete(id)
        resolve({ cancelled: true, reason: "timeout" })
      }, (QUESTION_TIMEOUT_SEC + 15) * 1000)
      deps.pendingQuestions.set(id, {
        sessionID: payload.sessionID,
        timer,
        resolve: (reply) => {
          clearTimeout(timer)
          resolve(reply)
        },
      })
    })
    await deps.probeLog(
      `${new Date().toISOString()} tool jarvis_question ask id=${id} session=${payload.sessionID} options=${options.length} multiple=${payload.multiple}`,
    )
    await deps.emit("question", payload)
    const reply = await replyPromise
    await deps.probeLog(
      `${new Date().toISOString()} tool jarvis_question reply id=${id} cancelled=${Boolean(reply.cancelled)} reason=${reply.reason || ""} answer=${JSON.stringify(reply.answer || "")} selected=${JSON.stringify(reply.selected || [])}`,
    )
    if (reply.cancelled) {
      const why = reply.reason === "timeout" ? "пользователь не ответил (таймаут)" : `ответ отменён (${reply.reason || "отмена"})`
      return `Голосовой ответ не получен: ${why}. Переспроси или продолжай с разумным допущением.`
    }
    const selected = Array.isArray(reply.selected) && reply.selected.length ? reply.selected : undefined
    const answer = String(reply.answer || "").trim() || (selected ? selected.join(", ") : "")
    if (!answer) return "Пользователь не дал ответа. Переспроси или продолжай с разумным допущением."
    return `Ответ пользователя (голосом): ${answer}${selected ? `\nВыбранные варианты: ${selected.join(", ")}` : ""}`
  }

  // Code Mode (`tools.jarvis_*()`) returns Result.output, while direct calls read content text:
  // both carry the plain text answer, so the same tools work in either calling style.
  // Plain async execute: the runtime awaits the returned Result directly (an Effect object would
  // be treated as the Result itself and fail output validation).
  const wrap = (name: string, fn: (context: any, input: any) => Promise<string>) => async (input: any, context: any) => {
    // Jarvis mode = the jarvis agent itself, or the active voice mode in THIS conversation
    // (voiceState comes from the GUI half; an active voice session elsewhere doesn't count).
    const voiceHere = Boolean(
      deps.voice.active && (!deps.voice.sessionID || deps.voice.sessionID === String(context?.sessionID || "")),
    )
    const jarvisMode = context?.agent === JARVIS_AGENT_ID || voiceHere
    if (!jarvisMode) {
      await deps.probeLog(
        `${new Date().toISOString()} tool ${name} denied agent=${context?.agent || "?"} voice=${Boolean(deps.voice.active)} voiceSession=${deps.voice.sessionID || "-"} session=${context?.sessionID || "?"}`,
      )
      return { output: NOT_JARVIS, content: NOT_JARVIS }
    }
    try {
      const text = await fn(context, input)
      return { output: text, content: text }
    } catch (error) {
      const text = `Ошибка инструмента: ${errText(error)}`
      await deps.probeLog(`${new Date().toISOString()} tool ${name} error ${errText(error)}`)
      return { output: text, content: text }
    }
  }

  const registration = await ctx.tool.transform((editor: any) => {
    editor.add({
      name: "jarvis_off",
      description:
        "Выключает голосовой режим Джарвиса. Вызывай, когда пользователь хочет завершить/выключить/отключить Джарвиса. Работает только у агента jarvis.",
      input: { type: "object", properties: {}, additionalProperties: false },
      output: Schema.String,
      execute: wrap("jarvis_off", runOff),
    })
    editor.add({
      name: "jarvis_model",
      description:
        "Мгновенно переключает модель текущей сессии или показывает доступные модели (только агент jarvis). action=list — список (можно с query); для переключения передай точные providerID и modelID (например, из инструмента models) или query.",
      input: {
        type: "object",
        properties: {
          action: { type: "string", enum: ["list", "set"], description: "list — показать модели; set — переключить модель" },
          providerID: { type: "string", description: "Точный идентификатор провайдера, например opencode-go" },
          modelID: { type: "string", description: "Точный идентификатор модели, например claude-haiku-5-5" },
          query: { type: "string", description: "Поиск модели по названию или идентификатору" },
        },
        additionalProperties: false,
      },
      output: Schema.String,
      execute: wrap("jarvis_model", runModel),
    })
    editor.add({
      name: "jarvis_thinking",
      description:
        "Мгновенно меняет уровень мышления (reasoning effort) текущей модели сессии (только агент jarvis). Уровни: none/off, minimal, low, medium, high, xhigh, max, default; без level — показать текущий и доступные.",
      input: {
        type: "object",
        properties: {
          level: {
            type: "string",
            description: "Уровень мышления: none/off, minimal, low, medium, high, xhigh, max, default; current — показать текущий",
          },
        },
        additionalProperties: false,
      },
      output: Schema.String,
      execute: wrap("jarvis_thinking", runThinking),
    })
    editor.add({
      name: "jarvis_new_session",
      description:
        "Открывает новую сессию (новый чат) в текущей папке проекта; старая сессия сохраняется, голосовой режим Джарвиса выключается. Вызывай, когда пользователь просит открыть новую сессию, новый чат или начать заново (только агент jarvis / голосовой режим).",
      input: { type: "object", properties: {}, additionalProperties: false },
      output: Schema.String,
      execute: wrap("jarvis_new_session", runNewSession),
    })
    editor.add({
      name: "jarvis_skills",
      description:
        "Ищет и показывает доступные скиллы OpenCode (только агент jarvis). Используй, когда пользователь спрашивает про скиллы, готовые инструкции или что ты умеешь. query — слова для поиска по имени и описанию; без query — первые скиллы списка.",
      input: {
        type: "object",
        properties: {
          query: { type: "string", description: "Поисковый запрос по скиллам (например: дизайн, git, android)" },
          limit: { type: "number", description: "Сколько скиллов показать (1–50, по умолчанию 20)" },
        },
        additionalProperties: false,
      },
      output: Schema.String,
      execute: wrap("jarvis_skills", runSkills),
    })
    editor.add({
      name: "jarvis_question",
      description:
        "Задаёт вопрос пользователю голосом и ждёт голосовой ответ (только агент jarvis в голосовом режиме). Используй вместо обычного question: вопрос и варианты будут озвучены, ответ пользователь даст голосом. options можно не указывать для открытого вопроса.",
      input: {
        type: "object",
        properties: {
          question: { type: "string", description: "Полный текст вопроса (по-русски, устно)" },
          header: { type: "string", description: "Короткий заголовок (до 30 символов)" },
          options: {
            type: "array",
            description: "Варианты ответа (необязательно)",
            items: {
              type: "object",
              properties: {
                label: { type: "string", description: "Текст варианта (1–5 слов)" },
                description: { type: "string", description: "Пояснение варианта" },
              },
              required: ["label"],
              additionalProperties: false,
            },
          },
          multiple: { type: "boolean", description: "Можно выбрать несколько вариантов" },
        },
        required: ["question"],
        additionalProperties: false,
      },
      output: Schema.String,
      execute: wrap("jarvis_question", runQuestion),
    })
  })
  await deps.probeLog(
    `${new Date().toISOString()} jarvis tools registered: jarvis_off, jarvis_new_session, jarvis_model, jarvis_thinking, jarvis_skills, jarvis_question`,
  )
  return registration
}
