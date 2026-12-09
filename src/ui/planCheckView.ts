import { escapeHtml } from '../lib/markdown'
import { t } from '../i18n'
import type { PlanCheckItem, PlanCheckStatus } from '../lib/planCheck'

const LABEL: Record<PlanCheckItem['id'], string> = {
  parts: 'planCheck.parts',
  duration: 'planCheck.duration',
  must: 'planCheck.must',
  script: 'planCheck.script',
}

const STATUS: Record<PlanCheckStatus, string> = {
  pass: 'planCheck.pass',
  fail: 'planCheck.fail',
  na: 'planCheck.na',
}

/** The checklist shown after the last batch. Pass, fail, and not-applicable are all visible. */
export function renderPlanCheck(items: PlanCheckItem[]): string {
  const rows = items
    .map(
      (item) => `<li class="plan-check__item is-${item.status}" data-check="${item.id}" data-status="${item.status}">
        <div class="plan-check__row">
          <span class="plan-check__name">${escapeHtml(t(LABEL[item.id]))}</span>
          <b class="plan-check__status">${escapeHtml(t(STATUS[item.status]))}</b>
        </div>
        <p>${escapeHtml(item.detail)}</p>
      </li>`,
    )
    .join('')
  return `<section class="plan-check" data-plan-check aria-live="polite" tabindex="-1">
    <h3>${escapeHtml(t('planCheck.title'))}</h3>
    <p class="plan-check__lead">${escapeHtml(t('planCheck.lead'))}</p>
    <ul>${rows}</ul>
  </section>`
}
