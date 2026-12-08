/** Resolve `./file` to `./file.ts` so node can load the Vite source tree. */
export async function resolve(specifier, context, nextResolve) {
  if (
    (specifier.startsWith('./') || specifier.startsWith('../')) &&
    !/\.(?:tsx?|jsx?|mjs|cjs|json|css)$/.test(specifier)
  ) {
    try {
      return await nextResolve(`${specifier}.ts`, context)
    } catch {
      /* not a ts module — let node report the original miss */
    }
  }
  return nextResolve(specifier, context)
}
