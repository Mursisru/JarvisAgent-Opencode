// Unit test for jarvis/gui/speech-text.js (loaded through vm so the package stays ESM).
import { test } from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { dirname, join } from "node:path"

const here = dirname(fileURLToPath(import.meta.url))
const src = readFileSync(join(here, "..", "gui", "speech-text.js"), "utf8")
const mod = { exports: {} }
new Function("module", "exports", src)(mod, mod.exports)
const { cleanForSpeech, normalizeNumbersRu, integerToWords, transliterateLatinRu, speechParts } = mod.exports

test("integers", () => {
  assert.equal(integerToWords(0), "ноль")
  assert.equal(integerToWords(1), "один")
  assert.equal(integerToWords(21), "двадцать один")
  assert.equal(integerToWords(100), "сто")
  assert.equal(integerToWords(1000), "одна тысяча")
  assert.equal(integerToWords(2026), "две тысячи двадцать шесть")
  assert.equal(integerToWords(1000000), "один миллион")
  assert.equal(integerToWords(2500001), "два миллиона пятьсот тысяч один")
  assert.equal(integerToWords(1001, true), "одна тысяча одна")
})

test("normalize numbers", () => {
  assert.equal(normalizeNumbersRu("У меня 5 яблок"), "У меня пять яблок")
  assert.equal(normalizeNumbersRu("2026 год"), "две тысячи двадцать шесть год")
  assert.equal(normalizeNumbersRu("Скидка 50%"), "Скидка пятьдесят процентов")
  assert.equal(normalizeNumbersRu("21%"), "двадцать один процент")
  assert.equal(normalizeNumbersRu("2%"), "два процента")
  assert.equal(normalizeNumbersRu("3.14"), "три целых четырнадцать сотых")
  assert.equal(normalizeNumbersRu("0,5"), "ноль целых пять десятых")
  assert.equal(normalizeNumbersRu("2.01"), "две целых одна сотая")
  assert.equal(normalizeNumbersRu("12,5%"), "двенадцать целых пять десятых процента")
  assert.equal(normalizeNumbersRu("версия 2.6.7"), "версия два точка шесть точка семь")
  assert.equal(normalizeNumbersRu("в 10:30"), "в десять тридцать")
  assert.equal(normalizeNumbersRu("09:05"), "девять ноль пять")
  assert.equal(normalizeNumbersRu("температура -5 градусов"), "температура минус пять градусов")
  assert.equal(normalizeNumbersRu("1,000,000"), "один миллион")
  assert.equal(normalizeNumbersRu("код 007"), "код ноль ноль семь")
  assert.equal(normalizeNumbersRu("100₽"), "сто рублей")
  assert.equal(normalizeNumbersRu("3.14159"), "три точка один четыре один пять девять")
  assert.equal(normalizeNumbersRu("23.12.2026"), "двадцать три декабря две тысячи двадцать шесть года")
})

test("cleanForSpeech", () => {
  assert.equal(cleanForSpeech("**Готово!** Осталось 3 задачи."), "Готово! Осталось три задачи.")
  assert.equal(cleanForSpeech("- пункт 1\n- пункт 2"), "пункт один пункт два")
  assert.equal(cleanForSpeech("```js\nconst x = 1\n```"), "Код в чате.")
  assert.equal(cleanForSpeech("Ссылка https://example.com/a?b=1 тут."), "Ссылка тут.")
  assert.equal(cleanForSpeech("[документ](https://x.y) на 2 страницы"), "документ на два страницы")
  assert.equal(cleanForSpeech("```\ncode\n```"), "Код в чате.")
  assert.equal(cleanForSpeech("№ 5"), "номер пять")
  assert.equal(cleanForSpeech("1-й пункт"), "один пункт")
})

test("latin words become Russian transcription for speech", () => {
  assert.equal(cleanForSpeech("Модель GPT-Live и GitHub README."), "Модель джипити лайв и гитхаб ридми.")
  assert.equal(cleanForSpeech("Фаза M4: wake-слово и realtime."), "Фаза эм четыре: уэйк-слово и риалтайм.")
  assert.equal(cleanForSpeech("API, JSON и OpenCode"), "апи, джейсон и опенкод")
  assert.equal(cleanForSpeech("PDF"), "пи ди эф")
  assert.equal(transliterateLatinRu("qwerty"), "куерти")
  assert.equal(/[A-Za-z]/.test(cleanForSpeech("Hello, Jarvis! Test 123 items of JavaScript.")), false)
  // Captions keep the original spelling.
  assert.match(mod.exports.stripMarkdown("**M4**: GitHub README"), /M4.*GitHub README/)
})

test("speechParts: short terms by Russian voice, long English by English voice", () => {
  assert.deepEqual(speechParts("Открой GitHub и скажи M4."), [{ lang: "ru", say: "Открой гитхаб и скажи эм четыре." }])
  assert.deepEqual(speechParts("Проверь OpenAPI и GUI."), [{ lang: "ru", say: "Проверь опен апи и гуи." }])
  assert.deepEqual(speechParts("Открой OpenAPI и GUI."), [{ lang: "ru", say: "Открой опен апи и гуи." }])
  assert.deepEqual(speechParts("Hello, world."), [{ lang: "ru", say: "хеллоу, уорлд." }])
  assert.deepEqual(speechParts("Hello, world! How are you?"), [{ lang: "en", say: "Hello, world! How are you?" }])
  assert.deepEqual(speechParts("Привет! This is a short English sentence. Пока!"), [
    { lang: "ru", say: "Привет!" },
    { lang: "en", say: "This is a short English sentence." },
    { lang: "ru", say: "Пока!" },
  ])
  assert.deepEqual(speechParts("У меня 5 яблок."), [{ lang: "ru", say: "У меня пять яблок." }])
  assert.deepEqual(speechParts("**Готово!** Осталось 3 задачи."), [{ lang: "ru", say: "Готово! Осталось три задачи." }])
  assert.deepEqual(speechParts("Это wake-слово."), [{ lang: "ru", say: "Это уэйк-слово." }])
  assert.deepEqual(speechParts("M4"), [{ lang: "ru", say: "эм четыре" }])
  assert.deepEqual(speechParts(""), [])
})
