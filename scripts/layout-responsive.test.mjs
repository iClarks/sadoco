import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8')
const css = readFileSync(new URL('../src/styles/app.css', import.meta.url), 'utf8')
const tokens = readFileSync(new URL('../src/styles/tokens.css', import.meta.url), 'utf8')
const chrome = `${css}\n${tokens}`
const main = readFileSync(new URL('../src/main.ts', import.meta.url), 'utf8')
const player = readFileSync(new URL('../src/player/player.css', import.meta.url), 'utf8')
const viewer = readFileSync(new URL('../src/ui/viewer.ts', import.meta.url), 'utf8')

test('viewport covers the safe area and lets the keyboard resize the page', () => {
  assert.match(html, /viewport-fit=cover/)
  assert.match(html, /interactive-widget=resizes-content/)
})

test('primary navigation is a labeled tab bar with an icon and a name', () => {
  assert.match(main, /class="nav"/)
  assert.match(main, /aria-label=/)
  assert.match(main, /nav__icon/)
  assert.match(main, /nav__label/)
  assert.match(main, /icons\.home/)
})

test('chrome is phone-first and docks the tab bar on a wide viewport', () => {
  assert.match(chrome, /--tab-h/)
  assert.match(chrome, /safe-area-inset-bottom/)
  assert.match(chrome, /safe-area-inset-top/)
  assert.match(css, /\.nav\s*\{[^}]*position:\s*fixed/)
  assert.match(css, /min-width:\s*760px/)
  assert.match(css, /--tab-h:\s*0px/)
  assert.doesNotMatch(css, /overflow-x:\s*hidden/)
})

test('portrait playback is a banner, not a full-screen gate', () => {
  const at = css.indexOf('orientation: portrait')
  assert.ok(at > 0)
  const block = css.slice(at, at + 900)
  assert.match(block, /rotate-hint/)
  assert.doesNotMatch(block, /inset:\s*0/)
})

test('player controls grow for coarse pointers and clear the safe area', () => {
  assert.match(player, /pointer:\s*coarse/)
  assert.match(player, /safe-area-inset-bottom/)
  assert.match(player, /safe-area-inset-left/)
})

test('viewer tools can open without covering the slide as a rotate wall', () => {
  assert.match(viewer, /aria-expanded/)
  assert.match(viewer, /aria-controls="viewer-tools"/)
  assert.match(viewer, /rotate-hint__copy/)
  assert.match(css, /\.viewer__tools\s*\{[^}]*position:\s*fixed/)
})
