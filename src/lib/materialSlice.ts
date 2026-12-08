// Long-material slicing for segmented generation: when the pasted material
// exceeds what a single part/segment prompt should carry, pick only the blocks
// relevant to THAT part's outline — plain lexical overlap (CJK bigrams +
// latin words), no embeddings, deterministic, zero network. Structure
// planning still sees the full material (it must detect an embedded outline);
// only the per-part and per-segment prompts get sliced.

/** Materials longer than this get sliced per part/segment. */
export const SLICE_THRESHOLD = 3000
/** Character budget for one sliced prompt payload. */
export const SLICE_BUDGET = 3000

const MAX_BLOCK = 800

/** Split into paragraph-ish blocks; oversized ones are hard-split. */
function blocks(material: string): string[] {
  const rough = material
    .split(/\n\s*\n/)
    .map((b) => b.trim())
    .filter(Boolean)
  const out: string[] = []
  for (const b of rough) {
    if (b.length <= MAX_BLOCK) {
      out.push(b)
      continue
    }
    // Hard-split long runs at line boundaries where possible.
    let rest = b
    while (rest.length > MAX_BLOCK) {
      const cut = rest.lastIndexOf('\n', MAX_BLOCK)
      const at = cut > MAX_BLOCK / 2 ? cut : MAX_BLOCK
      out.push(rest.slice(0, at).trim())
      rest = rest.slice(at).trim()
    }
    if (rest) out.push(rest)
  }
  return out
}

/** Query text → lexical grams: CJK bigrams + lowercased latin words (len ≥ 2). */
function grams(text: string): Set<string> {
  const out = new Set<string>()
  const cjk = text.match(/[぀-ヿ㐀-鿿豈-﫿가-힯]+/g) ?? []
  for (const run of cjk) {
    for (let i = 0; i < run.length - 1; i++) out.add(run.slice(i, i + 2))
  }
  for (const w of text.toLowerCase().match(/[a-z0-9][a-z0-9-]+/g) ?? []) out.add(w)
  return out
}

export interface SlicePins {
  /** User must-include strings. A block that contains one is kept before lexical fill. */
  mustInclude?: readonly string[]
}

const hasDigit = (text: string): boolean => /\d|[０-９]/.test(text)

function hitsMust(text: string, must: readonly string[]): boolean {
  return must.some((item) => item.length >= 2 && text.includes(item))
}

/**
 * Pick the blocks of `material` most relevant to `query` (a part's outline
 * text), within `budget` chars, preserving original order.
 *
 * Digit-bearing blocks and blocks that contain a must-include string are
 * pinned first. Lexical overlap fills whatever budget remains. A figure that
 * shares no words with the section title still reaches the prose call.
 * Falls back to the leading slice when nothing is pinned and nothing matches.
 */
export function sliceMaterial(
  material: string,
  query: string,
  budget: number = SLICE_BUDGET,
  pins?: SlicePins,
): string {
  const mat = material.trim()
  if (mat.length <= budget) return mat
  const must = (pins?.mustInclude ?? []).filter((item) => item.length >= 2)
  const q = grams(query)
  const scored = blocks(mat).map((text, order) => {
    let score = 0
    const g = grams(text)
    for (const x of q) if (g.has(x)) score++
    return { text, order, score, pin: hasDigit(text) || hitsMust(text, must) }
  })
  const picked: typeof scored = []
  let used = 0
  const take = (list: typeof scored) => {
    for (const b of list) {
      if (picked.includes(b)) continue
      // '\n\n' between kept blocks counts toward the budget.
      const extra = (picked.length ? 2 : 0) + b.text.length
      if (used + extra > budget) continue
      picked.push(b)
      used += extra
    }
  }
  take(scored.filter((b) => b.pin).sort((a, z) => a.order - z.order))
  take(
    scored
      .filter((b) => !b.pin && b.score > 0)
      .sort((a, z) => z.score - a.score || a.order - z.order),
  )
  if (!picked.length) return mat.slice(0, budget)
  return picked
    .sort((a, z) => a.order - z.order)
    .map((b) => b.text)
    .join('\n\n')
}
