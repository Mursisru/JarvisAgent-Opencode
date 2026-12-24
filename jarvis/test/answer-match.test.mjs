// Unit tests for jarvis/gui/answer-match.js (CommonJS loaded via vm, package stays ESM).
import { test } from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { dirname, join } from "node:path"

const here = dirname(fileURLToPath(import.meta.url))
const src = readFileSync(join(here, "..", "gui", "answer-match.js"), "utf8")
const mod = { exports: {} }
new Function("module", "exports", src)(mod, mod.exports)
const { matchAnswer } = mod.exports

const yesNo = [{ label: "Да" }, { label: "Нет" }]

test("yes/no by words", () => {
  assert.deepEqual(matchAnswer("Да, конечно", yesNo, false).selected, ["Да"])
  assert.deepEqual(matchAnswer("Нет, не надо", yesNo, false).selected, ["Нет"])
})

test("ordinal and numeric choice", () => {
  const options = [{ label: "Пушкин" }, { label: "Лермонтов" }, { label: "Гоголь" }]
  assert.deepEqual(matchAnswer("первый вариант", options, false).selected, ["Пушкин"])
  assert.deepEqual(matchAnswer("давай второй", options, false).selected, ["Лермонтов"])
  assert.deepEqual(matchAnswer("номер 3", options, false).selected, ["Гоголь"])
})

test("label words and stems", () => {
  const options = [{ label: "Тёмная тема" }, { label: "Светлая тема" }]
  assert.deepEqual(matchAnswer("включи тёмную тему", options, false).selected, ["Тёмная тема"])
  assert.deepEqual(matchAnswer("светлая", options, false).selected, ["Светлая тема"])
})

test("multiple selection", () => {
  const options = [{ label: "Тесты" }, { label: "Документация" }, { label: "Сборка" }]
  assert.deepEqual(matchAnswer("тесты и документацию", options, true).selected, ["Тесты", "Документация"])
})

test("free-form answer when nothing matches", () => {
  const result = matchAnswer("наверное, гитхаб", [{ label: "GitLab" }, { label: "Bitbucket" }], false)
  assert.deepEqual(result.selected, [])
  assert.equal(result.answer, "наверное, гитхаб")
  assert.deepEqual(matchAnswer("что-то своё", [], false), { selected: [], answer: "что-то своё" })
})
