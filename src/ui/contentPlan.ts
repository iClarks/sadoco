import { escapeHtml } from '../lib/markdown'
import { getLang, t } from '../i18n'
import type { ContentPlan, ReadinessLevel } from '../types'

function listJoin(items: string[]): string {
  return items.join(getLang() === 'en' ? ', ' : '、')
}

/** The content plan the user confirms before any part list is built. */
export function renderContentPlan(plan: ContentPlan, level: ReadinessLevel, durationMinutes?: number): string {
  const dur = durationMinutes
    ? t('plan.duration').replace('{m}', String(durationMinutes))
    : t('plan.durationAuto')
  return `
    <div class="clarify__head">
      <h2>${t('plan.title')}</h2>
      <p><b>${escapeHtml(t(`ready.${level}`))}</b> ${escapeHtml(t(`ready.${level}.do`))}</p>
      <p class="plan-level">${escapeHtml(dur)}</p>
    </div>
    <div class="plan-form">
      <label class="plan-field"><span>${t('plan.topic')}</span>
        <input class="input" data-plan-title value="${escapeHtml(plan.title)}" placeholder="${escapeHtml(t('plan.topicPh'))}" required>
      </label>
      <label class="plan-field"><span>${t('struct.audienceLabel')}</span>
        <input class="input" data-plan-audience value="${escapeHtml(plan.audience ?? '')}" placeholder="${escapeHtml(t('struct.audiencePh'))}">
      </label>
      <label class="plan-field"><span>${t('struct.outcomeLabel')}</span>
        <input class="input" data-plan-outcome value="${escapeHtml(plan.outcome ?? '')}" placeholder="${escapeHtml(t('struct.outcomePh'))}">
      </label>
      <label class="plan-field"><span>${t('struct.mustLabel')}</span>
        <input class="input" data-plan-must value="${escapeHtml(listJoin(plan.mustInclude))}" placeholder="${escapeHtml(t('struct.mustPh'))}">
      </label>
      <label class="plan-field"><span>${t('struct.avoidLabel')}</span>
        <input class="input" data-plan-avoid value="${escapeHtml(listJoin(plan.avoid))}" placeholder="${escapeHtml(t('struct.avoidPh'))}">
      </label>
      <label class="plan-field"><span>${t('plan.main')}</span>
        <textarea class="input" data-plan-main rows="8" placeholder="${escapeHtml(t('plan.mainPh'))}">${escapeHtml(plan.mainContent)}</textarea>
      </label>
    </div>`
}

export function readContentPlan(root: HTMLElement, base: ContentPlan): ContentPlan {
  const val = (sel: string) => root.querySelector<HTMLInputElement | HTMLTextAreaElement>(sel)?.value.trim() ?? ''
  const split = (raw: string) =>
    raw
      .split(/[、,，;；]/)
      .map((s) => s.trim())
      .filter(Boolean)
  return {
    title: val('[data-plan-title]'),
    audience: val('[data-plan-audience]') || undefined,
    outcome: val('[data-plan-outcome]') || undefined,
    mustInclude: split(val('[data-plan-must]')),
    avoid: split(val('[data-plan-avoid]')),
    mainContent: val('[data-plan-main]'),
    // C/D keep the extracted divisions. Editing the summary does not invent a new catalog.
    parts: base.parts,
  }
}
