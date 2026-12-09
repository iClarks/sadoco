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
const guided = readFileSync(new URL('../src/ui/guided.ts', import.meta.url), 'utf8')
const generating = readFileSync(new URL('../src/ui/generating.ts', import.meta.url), 'utf8')
const settings = readFileSync(new URL('../src/ui/settings.ts', import.meta.url), 'utf8')
const home = readFileSync(new URL('../src/ui/home.ts', import.meta.url), 'utf8')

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

test('model sheet keeps the continue control outside the scrolling options', () => {
  assert.match(guided, /data-scroll><\/div><div class="clarify__actions" data-dock>/)
  assert.match(css, /\.clarify\s*\{[^}]*display:\s*grid/)
  assert.match(css, /\.clarify\s*\{[^}]*grid-template-rows:\s*minmax\(0,\s*1fr\)\s*auto/)
  assert.match(css, /\.clarify__scroll\s*\{[^}]*overflow-y:\s*auto/)
  assert.match(css, /\.clarify__actions\s*\{[^}]*flex:\s*none/)
  assert.match(css, /body:has\(\.overlay\) \.toast/)
})

test('a missing key returns to the generation that was started', () => {
  assert.match(guided, /savePendingGen\(\{ mode: 'guided'/)
  assert.match(settings, /data-pending-go/)
  assert.match(settings, /startGuidedGeneration\(next\.topic/)
  assert.doesNotMatch(settings, /quickGenerateAndPlay/)
  assert.doesNotMatch(generating, /quickGenerateAndPlay/)
  assert.doesNotMatch(generating, /savePendingGen\(\{ mode: 'quick'/)
  assert.match(home, /loadPendingGen/)
  assert.match(css, /\.form-input\s*\{[^}]*scroll-margin-bottom:\s*calc\(var\(--tab-h\)/)
  assert.match(css, /\.pending-gen\s*\{[^}]*position:\s*sticky/)
})

test('the homepage has one planned generate button and no one-shot shortcut', () => {
  assert.equal((home.match(/<button[^>]*data-generate/g) ?? []).length, 1)
  assert.doesNotMatch(home, /data-quick/)
  assert.doesNotMatch(home, /quickGenerateAndPlay/)
  assert.doesNotMatch(home, /home\.custom/)
  assert.match(home, /startGuidedGeneration/)
  assert.match(home, /metaKey \|\| e\.ctrlKey\)[\s\S]{0,120}startGuidedGeneration|metaKey \|\| e\.ctrlKey\)[\s\S]{0,80}submit\(\)/)
})

test('viewer tools can open without covering the slide as a rotate wall', () => {
  assert.match(viewer, /aria-expanded/)
  assert.match(viewer, /aria-controls="viewer-tools"/)
  assert.match(viewer, /rotate-hint__copy/)
  assert.match(css, /\.viewer__tools\s*\{[^}]*position:\s*fixed/)
})
