import { mdInline } from '../lib/markdown'
import type { Column, Slide } from '../types'

/**
 * Portrait reading view. Built from the slide's text fields only — it never
 * writes font sizes or any other style back onto the slide, the 16:9 player,
 * or the export path.
 */
export function readingHtml(slide: Slide): string {
  const eye = slide.eyebrow ? `<p class="readview__eye">${mdInline(slide.eyebrow)}</p>` : ''
  const title = slide.title ? `<h2>${mdInline(slide.title)}</h2>` : ''
  const sub = slide.subtitle ? `<p class="readview__sub">${mdInline(slide.subtitle)}</p>` : ''
  return `<article class="readview__article">${eye}${title}${sub}${bodyFor(slide)}</article>`
}

function bodyFor(slide: Slide): string {
  switch (slide.layout) {
    case 'two-col':
      return `${column(slide.left)}${column(slide.right)}`
    case 'big-number':
      return `${figure(slide.value)}${para(slide.caption)}`
    case 'stats':
      return (slide.stats ?? []).map((s) => `${figure(s.value)}${para(s.label)}`).join('')
    case 'quote':
      return `${slide.text ? `<blockquote>${mdInline(slide.text)}</blockquote>` : ''}${para(slide.author)}`
    case 'comparison':
      return (slide.items ?? [])
        .map((item) => `<h3>${mdInline(item.heading)}</h3>${list(item.points)}`)
        .join('')
    case 'timeline':
      return (slide.steps ?? [])
        .map((step) => `<h3>${mdInline(step.label)}</h3>${para(step.text)}`)
        .join('')
    case 'code':
      return `${para(slide.body)}${slide.code ? `<pre>${escapeText(slide.code)}</pre>` : ''}`
    case 'image-text':
      return `${para(slide.body)}${list(slide.bullets)}`
    default:
      return `${para(slide.body)}${para(slide.text)}${list(slide.bullets)}`
  }
}

function column(col: Column | undefined): string {
  if (!col) return ''
  return `${col.heading ? `<h3>${mdInline(col.heading)}</h3>` : ''}${para(col.body)}${list(col.bullets)}`
}

function list(items: string[] | undefined): string {
  if (!items?.length) return ''
  return `<ul>${items.map((item) => `<li>${mdInline(item)}</li>`).join('')}</ul>`
}

function para(text: string | undefined): string {
  return text?.trim() ? `<p>${mdInline(text)}</p>` : ''
}

function figure(text: string | undefined): string {
  return text?.trim() ? `<p class="readview__figure">${mdInline(text)}</p>` : ''
}

function escapeText(text: string): string {
  return text.replace(/[&<>]/g, (c) => (c === '&' ? '&amp;' : c === '<' ? '&lt;' : '&gt;'))
}
