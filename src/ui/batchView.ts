import { escapeHtml } from '../lib/markdown'
import { t } from '../i18n'
import type { GenerationBatch } from '../lib/batchPlan'

/** Read-only batch plan. Shown before page writing; it has no confirm button. */
export function renderBatchPlan(batches: GenerationBatch[], perBatch: number): string {
  if (!batches.length) return ''
  const items = batches
    .map((b) => {
      const line = t('batch.item')
        .replace('{i}', String(b.index))
        .replace('{part}', b.partTitle || t('batch.untitled'))
        .replace('{from}', String(b.pageFrom))
        .replace('{to}', String(b.pageTo))
        .replace('{main}', b.mainContent)
      return `<li>${escapeHtml(line)}</li>`
    })
    .join('')
  return `<section class="batch-plan" aria-label="${escapeHtml(t('batch.heading'))}">
    <h3>${t('batch.heading')}</h3>
    <p>${escapeHtml(t('batch.sub').replace('{n}', String(batches.length)).replace('{size}', String(perBatch)))}</p>
    <ol>${items}</ol>
    <p class="batch-plan__note">${escapeHtml(t('batch.note'))}</p>
  </section>`
}
