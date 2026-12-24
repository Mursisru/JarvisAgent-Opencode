// Text preparation for TTS (pure JS, shared by the GUI half and its tests).
// Silero reads only Russian: digits are expanded to words and Latin words are transliterated
// to practical Russian transcription before synthesis (captions keep the original spelling).
"use strict"

// Frequent English words, brands and acronyms in spoken answers: Russian practical transcription.
const LATIN_WORDS = {
  jarvis: "джарвис", opencode: "опенкод", openrouter: "опенроутер", openai: "опенэйай",
  github: "гитхаб", gitlab: "гитлаб", readme: "ридми", npm: "энпиэм", npx: "энпиэкс",
  api: "апи", ai: "эйай", llm: "элэлэм", llms: "элэлэм", mcp: "эмсипи",
  stt: "эстити", tts: "титиэс", gui: "гуи", ui: "юай", ux: "юикс",
  url: "юарэл", urls: "юарэл", json: "джейсон", jsonc: "джейсонси", html: "эйчтиэмэл",
  css: "сиэсэс", http: "эйчтитипи", https: "эйчтитипиэс", cpu: "сипию", ram: "рам",
  gpu: "джипию", os: "оэс", id: "айди", ok: "окей", okay: "окей",
  ptt: "питити", vad: "вад", kws: "кейдаблюэс", asr: "эйэсар", tls: "тиэлэс", sha: "ша",
  ffmpeg: "эфэфэмпиг", whisper: "виспер", vosk: "воск", silero: "силеро", edge: "эдж",
  windows: "виндоус", powershell: "пауэршелл", python: "пайтон", node: "ноуд",
  js: "джейэс", ts: "тиэс", deepseek: "дипсик", flash: "флэш", realtime: "риалтайм",
  live: "лайв", wake: "уэйк", word: "уорд", gpt: "джипити", chat: "чат",
  voice: "войс", agent: "эйджент", plugin: "плагин", plugins: "плагины",
  skill: "скилл", skills: "скиллы", model: "модель", models: "модели",
  build: "билд", plan: "план", file: "файл", files: "файлы", test: "тест",
  tests: "тесты", error: "эррор", browser: "браузер", server: "сервер",
  client: "клиент", prompt: "промпт", context: "контекст", session: "сессия",
  token: "токен", tokens: "токены", code: "код", tool: "тул", tools: "тулс",
  hook: "хук", hooks: "хуки", stop: "стоп", start: "старт", yes: "йес",
  no: "ноу", hello: "хеллоу", hi: "хай", max: "макс", high: "хай",
  low: "лоу", medium: "медиум", minimal: "минимал", speech: "спич",
  text: "текст", app: "эпп", auto: "авто", free: "фри", pro: "про",
  audio: "аудио", video: "видео", design: "дизайн", dark: "дарк",
  light: "лайт", power: "пауэр", discord: "дискорд", telegram: "телеграм",
  youtube: "ютуб", google: "гугл", microsoft: "майкрософт", steam: "стим",
  blender: "блендер", android: "андроид", linux: "линукс", macos: "макос",
  chrome: "хром", firefox: "файрфокс", safari: "сафари", gmail: "джимейл",
  review: "ревью", release: "релиз", commit: "коммит", branch: "брэнч",
  merge: "мёрдж", diff: "дифф", repo: "репо", docs: "докс", doc: "док",
  markdown: "маркдаун", english: "инглиш", russian: "рашн", script: "скрипт",
  scripts: "скрипты", setup: "сетап", config: "конфиг", configs: "конфиги",
  log: "лог", logs: "логи", bug: "баг", fix: "фикс", feature: "фича",
  features: "фичи", version: "версия",
  the: "зэ", this: "зис", that: "зэт", then: "зэн", than: "зэн", them: "зэм",
  they: "зей", with: "виз", for: "фор", and: "энд", or: "ор", of: "ов",
  to: "ту", in: "ин", is: "из", it: "ит", on: "он", my: "май",
  you: "ю", we: "ви", be: "би", are: "ар", was: "воз", not: "нот",
  goodbye: "гудбай", weather: "вэзэ", music: "мьюзик", computer: "компьютер",
  window: "виндоу", picture: "пикчер", future: "фьючер", question: "квесчен",
  answer: "ансэр", language: "лэнгвидж", thinking: "синкинг", today: "тудэй",
  tomorrow: "туморроу", welcome: "уэлком", please: "плиз", sorry: "сорри",
  thanks: "сэнкс", thank: "сэнк", beautiful: "бьютифул", friend: "фрэнд",
  happy: "хэппи", simple: "симпл", little: "литл", people: "пипл",
  world: "уорлд", interface: "интэрфейс", keyboard: "киборд", mouse: "маус",
  openapi: "опен апи", graphql: "графкьюэл", sql: "эс кью эл", mysql: "май эс кью эл",
  postgres: "постгрес", postgresql: "постгрес кью эл", redis: "редис",
  docker: "докер", kubernetes: "кубернетес", typescript: "тайпскрипт",
  javascript: "джаваскрипт", react: "реакт", vue: "вью", svelte: "свелт",
  electron: "электрон", tauri: "таури", vite: "вит", webpack: "вебпак",
  bash: "баш", shell: "шелл", cli: "кли", sdk: "эс ди кей", ide: "ай ди",
  vscode: "вэ эс код", git: "гит", gh: "джи эйч", pr: "пи ар",
  png: "пи эн джи", jpg: "джей пег", pdf: "пи ди эф", mp3: "эм пэ три",
  mp4: "эм пэ четыре", wav: "вэйв", htm: "эйч ти эм", xml: "икс эм эл",
  yaml: "ямл", toml: "томл", jsx: "джей эс икс", tsx: "ти эс икс",
  openid: "опен ай ди", jwt: "джей даблю ти", crud: "круд", rest: "рест",
  websocket: "вебсокет", websockets: "вебсокеты", backend: "бэкенд",
  frontend: "фронтенд", devops: "девопс", pipeline: "пайплайн", pipelines: "пайплайны",
}

const LATIN_LETTERS = {
  a: "эй", b: "би", c: "си", d: "ди", e: "и", f: "эф", g: "джи", h: "эйч",
  i: "ай", j: "джей", k: "кей", l: "эл", m: "эм", n: "эн", o: "оу", p: "пи",
  q: "кью", r: "ар", s: "эс", t: "ти", u: "ю", v: "ви", w: "даблъю", x: "икс",
  y: "уай", z: "зет",
}

const LATIN_BASE = {
  a: "а", b: "б", c: "к", d: "д", e: "е", f: "ф", g: "г", h: "х", i: "и",
  j: "дж", k: "к", l: "л", m: "м", n: "н", o: "о", p: "п", q: "к", r: "р",
  s: "с", t: "т", u: "у", v: "в", w: "у", x: "кс", y: "и", z: "з",
}

function latinWordToRu(raw) {
  let word = String(raw || "").replace(/['’]s$/i, "").replace(/['’]/g, "").toLowerCase()
  if (!word) return ""
  if (LATIN_WORDS[word]) return LATIN_WORDS[word]
  if (word.length === 1 && /[a-z]/.test(word)) return LATIN_LETTERS[word] || word
  // Unfamiliar all-caps abbreviation (e.g. «PDF»): spell the letter names.
  if (/^[a-z]{2,5}$/.test(word) && raw === raw.toUpperCase()) {
    return word.split("").map((c) => LATIN_LETTERS[c] || c).join(" ")
  }
  // Silent final -e (wake → wak, code → cod); final -le keeps a vowel sound via l.
  if (word.length > 2 && /[^aeiouy]e$/.test(word)) word = word.slice(0, -1)
  let out = ""
  const n = word.length
  let i = 0
  while (i < n) {
    const rest = word.slice(i)
    const two = word.slice(i, i + 2)
    const three = word.slice(i, i + 3)
    const four = word.slice(i, i + 4)
    if (four === "tion") { out += "шн"; i += 4; continue }
    if (four === "sion") { out += "жн"; i += 4; continue }
    if (four === "ture") { out += "чер"; i += 4; continue }
    if (four === "eigh") { out += "эй"; i += 4; continue }
    if (three === "igh") { out += "ай"; i += 3; continue }
    if (three === "tch" || three === "sch") { out += "ч"; i += 3; continue }
    if (three === "dge") { out += "дж"; i += 3; continue }
    if (two === "gh") { i += 2; continue }
    if (two === "ph") { out += "ф"; i += 2; continue }
    if (two === "sh") { out += "ш"; i += 2; continue }
    if (two === "ch") { out += "ч"; i += 2; continue }
    if (two === "th") { out += "с"; i += 2; continue }
    if (two === "ck") { out += "к"; i += 2; continue }
    if (two === "qu") { out += "кв"; i += 2; continue }
    if (two === "wh") { out += "у"; i += 2; continue }
    if (two === "ng") { out += "нг"; i += 2; continue }
    if (two === "oo") { out += "у"; i += 2; continue }
    if (two === "ee" || two === "ea") { out += "и"; i += 2; continue }
    if (two === "ai" || two === "ay" || two === "ey") { out += "эй"; i += 2; continue }
    if (two === "oi" || two === "oy") { out += "ой"; i += 2; continue }
    if (two === "ou" || two === "ow") { out += "ау"; i += 2; continue }
    if (two === "au" || two === "aw") { out += "о"; i += 2; continue }
    if (two === "ew") { out += "ью"; i += 2; continue }
    if (two === "kn" && i === 0) { out += "н"; i += 2; continue }
    if (two === "wr" && i === 0) { out += "р"; i += 2; continue }
    const ch = word[i]
    const next = word[i + 1] || ""
    if (ch === "c") { out += next && "eiy".includes(next) ? "с" : "к"; i++; continue }
    if (ch === "g") { out += next && "eiy".includes(next) ? "дж" : "г"; i++; continue }
    if (ch === "y") { out += i === 0 ? "й" : "и"; i++; continue }
    if (ch === "e") { out += i === 0 ? "э" : "е"; i++; continue }
    out += LATIN_BASE[ch] !== undefined ? LATIN_BASE[ch] : rest[0]
    i++
  }
  return out
}

function transliterateLatinRu(text) {
  let t = String(text || "")
  // Hyphenated Latin compounds (GPT-Live, wake-word): translate each part, keep a space.
  t = t.replace(/[A-Za-z]+(?:['’][A-Za-z]+)*(?:-[A-Za-z]+(?:['’][A-Za-z]+)*)*/g, (token) =>
    token.split("-").map(latinWordToRu).filter(Boolean).join(" "),
  )
  // Separate letters from digits so number expansion handles «M4» → «эм 4» → «эм четыре».
  t = t.replace(/([\u0400-\u04FF])(\d)/g, "$1 $2").replace(/(\d)([\u0400-\u04FF])/g, "$1 $2")
  return t
}

const ONES_M = ["ноль", "один", "два", "три", "четыре", "пять", "шесть", "семь", "восемь", "девять", "десять", "одиннадцать", "двенадцать", "тринадцать", "четырнадцать", "пятнадцать", "шестнадцать", "семнадцать", "восемнадцать", "девятнадцать"]
const ONES_F = ["ноль", "одна", "две", "три", "четыре", "пять", "шесть", "семь", "восемь", "девять", "десять", "одиннадцать", "двенадцать", "тринадцать", "четырнадцать", "пятнадцать", "шестнадцать", "семнадцать", "восемнадцать", "девятнадцать"]
const TENS = ["", "", "двадцать", "тридцать", "сорок", "пятьдесят", "шестьдесят", "семьдесят", "восемьдесят", "девяносто"]
const HUNDREDS = ["", "сто", "двести", "триста", "четыреста", "пятьсот", "шестьсот", "семьсот", "восемьсот", "девятьсот"]
const DIGITS = ["ноль", "один", "два", "три", "четыре", "пять", "шесть", "семь", "восемь", "девять"]
const MONTHS_GEN = ["января", "февраля", "марта", "апреля", "мая", "июня", "июля", "августа", "сентября", "октября", "ноября", "декабря"]

const RUBLE = ["рубль", "рубля", "рублей"]
const PERCENT = ["процент", "процента", "процентов"]

function plural(n, forms) {
  const a = Math.abs(n) % 100
  const b = a % 10
  if (a > 10 && a < 20) return forms[2]
  if (b > 1 && b < 5) return forms[1]
  if (b === 1) return forms[0]
  return forms[2]
}

function isOneForm(n) {
  return n % 10 === 1 && n % 100 !== 11
}

function triad(n, fem) {
  const out = []
  const h = Math.floor(n / 100)
  const rest = n % 100
  if (h) out.push(HUNDREDS[h])
  if (rest >= 20) {
    out.push(TENS[Math.floor(rest / 10)])
    const o = rest % 10
    if (o) out.push((fem ? ONES_F : ONES_M)[o])
  } else if (rest > 0) {
    out.push((fem ? ONES_F : ONES_M)[rest])
  }
  return out.join(" ")
}

function digitByDigit(digits) {
  return String(digits).split("").map((d) => DIGITS[Number(d)] || d).join(" ")
}

// Up to 999 999 999 999; femLast makes the trailing 1/2 feminine (одна целая, две целых).
function integerToWords(value, femLast) {
  const n = Math.floor(Math.abs(Number(value)))
  if (!isFinite(n)) return String(value)
  if (n === 0) return "ноль"
  if (n > 999999999999) return digitByDigit(String(n))
  const parts = []
  const billions = Math.floor(n / 1e9)
  const millions = Math.floor((n % 1e9) / 1e6)
  const thousands = Math.floor((n % 1e6) / 1000)
  const rest = n % 1000
  if (billions) parts.push(triad(billions, false), plural(billions, ["миллиард", "миллиарда", "миллиардов"]))
  if (millions) parts.push(triad(millions, false), plural(millions, ["миллион", "миллиона", "миллионов"]))
  if (thousands) parts.push(triad(thousands, true), plural(thousands, ["тысяча", "тысячи", "тысяч"]))
  if (rest) parts.push(triad(rest, Boolean(femLast)))
  return parts.join(" ")
}

const FRACTION_FORMS = {
  1: ["десятая", "десятых"],
  2: ["сотая", "сотых"],
  3: ["тысячная", "тысячных"],
}

function readFractionPart(digits) {
  const n = parseInt(digits, 10)
  const word = n === 0 ? "ноль" : integerToWords(n, true)
  const forms = FRACTION_FORMS[digits.length]
  const form = isOneForm(n) ? forms[0] : forms[1]
  return word + " " + form
}

function suffixFor(suffix, n, decimal) {
  if (suffix === "%") return decimal ? "процента" : plural(n, PERCENT)
  if (suffix === "₽") return decimal ? "рубля" : plural(n, RUBLE)
  return ""
}

function numberTokenToWords(token, suffix) {
  let sign = ""
  let body = token
  if (body.startsWith("-")) {
    sign = "минус "
    body = body.slice(1)
  }
  const parts = body.split(/[.,]/)
  // Version-like: 2.6.7 → «два точка шесть точка семь».
  if (parts.length > 2) {
    const words = parts.map((p) => integerToWords(parseInt(p || "0", 10))).join(" точка ")
    return sign + words
  }
  const digits = parts[0] || "0"
  if (parts.length === 1) {
    const n = parseInt(digits, 10)
    const words = digits.length > 1 && digits.startsWith("0") ? digitByDigit(digits) : digits.length > 12 ? digitByDigit(digits) : integerToWords(n)
    const suf = suffixFor(suffix, n, false)
    return sign + words + (suf ? " " + suf : "")
  }
  const frac = parts[1] || ""
  const intPart = parseInt(digits, 10)
  if (!frac || /^0+$/.test(frac)) {
    const suf = suffixFor(suffix, intPart, false)
    return sign + integerToWords(intPart) + (suf ? " " + suf : "")
  }
  // Long fractions are read digit by digit: 3.14159 → «три точка один четыре один пять девять».
  if (frac.length > 3) {
    return sign + integerToWords(intPart) + " точка " + digitByDigit(frac)
  }
  const whole = integerToWords(intPart, true)
  const wholeWord = isOneForm(intPart) ? "целая" : "целых"
  const suf = suffixFor(suffix, intPart, true)
  return sign + whole + " " + wholeWord + " " + readFractionPart(frac) + (suf ? " " + suf : "")
}

function dateToWords(day, month, year) {
  const m = parseInt(month, 10)
  const y = parseInt(year, 10)
  const d = parseInt(day, 10)
  if (m < 1 || m > 12 || d < 1 || d > 31) return null
  const yearWords = year.length <= 2 ? (y < 50 ? "две тысячи " : "тысяча девятьсот ") + integerToWords(y) : integerToWords(y)
  return integerToWords(d) + " " + MONTHS_GEN[m - 1] + " " + yearWords + " года"
}

function normalizeNumbersRu(text) {
  let t = String(text || "")
  // Time: 10:30 → «десять тридцать», 09:05 → «ноль девять ноль пять».
  t = t.replace(/\b(\d{1,2}):(\d{2})\b/g, (_, h, m) => {
    const hh = parseInt(h, 10)
    const mm = parseInt(m, 10)
    const mWord = mm < 10 ? "ноль " + integerToWords(mm) : integerToWords(mm)
    return integerToWords(hh) + " " + mWord
  })
  // Numeric dates: 23.12.2026 / 23/12/2026 → «двадцать три декабря две тысячи двадцать шесть года».
  t = t.replace(/(^|[^\p{L}\p{N}_])(\d{1,2})[./](\d{1,2})[./](\d{2,4})(?![\p{L}\p{N}_])/gu, (whole, pre, d, m, y) => {
    const w = dateToWords(d, m, y)
    return w ? pre + w : whole
  })
  // English thousands separators: 1,000,000 → 1000000 (decimals like 3,14 are unaffected).
  for (let i = 0; i < 3 && /(^|[^\d])([1-9]\d{0,2}),\d{3}(?!\d)/.test(t); i++) {
    t = t.replace(/(^|[^\d])([1-9]\d{0,2}(?:,\d{3})+)(?!\d)/g, (_, pre, num) => pre + num.replace(/,/g, ""))
  }
  // Signed integers, decimals, versions, percentages, rubles.
  t = t.replace(/(^|[^\p{L}\p{N}_])(-?\d+(?:[.,]\d+)*)(?:\s*(%|₽))?(?![\p{L}\p{N}_])/gu, (whole, pre, token, suffix) => {
    if (!/\d/.test(token)) return whole
    return pre + numberTokenToWords(token, suffix)
  })
  return t
}

// Markdown → plain readable text (digits stay as they are; used for captions).
function stripMarkdown(text) {
  let t = String(text || "")
  t = t.replace(/```[\s\S]*?```/g, " Код в чате. ")
  t = t.replace(/`[^`]*`/g, " ")
  t = t.replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
  t = t.replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
  t = t.replace(/https?:\/\/\S+/g, " ")
  t = t.replace(/^\s*[-*+•]\s+/gm, " ")
  // Ordinal suffixes without the ending: 1-й, 2-го, 5-е → читаем как количество.
  t = t.replace(/(\d+)-(?:й|я|е|го|му|м|х|ю|ым|ом|ый|ий|ой)(?![\p{L}])/g, "$1")
  t = t.replace(/№\s*/g, " номер ")
  t = t.replace(/[*_#>|~]+/g, " ")
  t = t.replace(/\s+/g, " ").trim()
  if (!/[\p{L}\p{N}]/u.test(t)) return ""
  return t
}

// Short Latin terms and abbreviations are read by the Russian voice (dictionary word or
// letter-by-letter); only a real English phrase switches to the English voice.
const ENGLISH_MIN_WORDS = 3

function countLatinWords(text) {
  const found = String(text || "").match(/[A-Za-z]+(?:['’-][A-Za-z]+)*/g)
  return found ? found.length : 0
}

// Split readable text into language segments:
// - Cyrillic → Russian TTS with number expansion;
// - Latin runs of 1..ENGLISH_MIN_WORDS-1 words (OpenAPI, GUI, M4, hello world) → Russian TTS
//   using the dictionary / letter spelling (transliterateLatinRu);
// - Latin runs of ENGLISH_MIN_WORDS+ words → English TTS (Piper reads English natively).
function speechParts(text) {
  const t = stripMarkdown(text)
  if (!t) return []
  const re = /[A-Za-z]+(?:['’-][A-Za-z]+)*|[А-Яа-яЁё]+/g
  const raw = []
  let last = 0
  let match
  while ((match = re.exec(t))) {
    const between = t.slice(last, match.index)
    const lang = /[A-Za-z]/.test(match[0]) ? "en" : "ru"
    if (raw.length) {
      raw[raw.length - 1].text += between
    } else if (between.trim()) {
      raw.push({ lang, text: between })
    }
    raw.push({ lang, text: match[0] })
    last = match.index + match[0].length
  }
  if (last < t.length) {
    const tail = t.slice(last)
    if (raw.length) raw[raw.length - 1].text += tail
    else if (tail.trim()) raw.push({ lang: "ru", text: tail })
  }
  // Merge same-language runs first (so a Latin run is counted as a whole).
  const runs = []
  for (const part of raw) {
    const prev = runs[runs.length - 1]
    if (prev && prev.lang === part.lang) prev.text += part.text
    else runs.push({ lang: part.lang, text: part.text })
  }
  // Short Latin runs become Russian speech and merge with neighbouring Russian runs.
  const converted = []
  for (const run of runs) {
    let lang = run.lang
    let text = run.text
    if (lang === "en" && countLatinWords(text) < ENGLISH_MIN_WORDS) {
      lang = "ru"
      text = transliterateLatinRu(text)
    }
    const prev = converted[converted.length - 1]
    if (prev && prev.lang === lang) prev.text += text
    else converted.push({ lang, text })
  }
  const out = []
  for (const group of converted) {
    const clean = group.text.replace(/\s+/g, " ").trim()
    if (!clean) continue
    if (group.lang === "ru") out.push({ lang: "ru", say: normalizeNumbersRu(clean) })
    else out.push({ lang: "en", say: clean })
  }
  return out
}

// Text for synthesis: readable text with numbers expanded to Russian words and Latin words
// transliterated to Russian (Silero reads Cyrillic only; fallback when no English voice is used).
function cleanForSpeech(text) {
  const t = stripMarkdown(text)
  if (!t) return ""
  return normalizeNumbersRu(transliterateLatinRu(t)).replace(/\s+/g, " ").trim()
}

module.exports = {
  cleanForSpeech,
  normalizeNumbersRu,
  integerToWords,
  stripMarkdown,
  transliterateLatinRu,
  speechParts,
}
