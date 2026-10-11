import { parseMessage, messageSignature } from '../src/lib/i18n/keyed/format.mjs'

export function validateCatalogs(catalogs) {
  const source = catalogs['zh-CN']
  const keys = Object.keys(source).sort()
  const signatures = {}
  for (const [locale, catalog] of Object.entries(catalogs)) {
    if (JSON.stringify(Object.keys(catalog).sort()) !== JSON.stringify(keys)) throw new Error(`${locale}: catalog key set differs`)
    for (const key of keys) {
      if (!/^[a-z][\w]*(?:\.[a-z][\w]*)+$/.test(key)) throw new Error(`Invalid semantic key: ${key}`)
      const value = catalog[key]
      if (typeof value !== 'string' || !value.trim()) throw new Error(`${locale}:${key}: empty/non-string translation`)
      const nodes = parseMessage(value)
      const signature = messageSignature(nodes)
      const expected = messageSignature(parseMessage(source[key]))
      if (JSON.stringify(signature) !== JSON.stringify(expected)) throw new Error(`${locale}:${key}: parameters differ`)
      const pluralKinds = list => list.flatMap(node => node.type === 'plural'
        ? [`${node.name}:${node.kind}:${node.offset}`, ...Object.values(node.options).flatMap(pluralKinds)] : [])
      // Branch counts/categories differ across locales; the plural arguments/kinds/offsets must not.
      const kinds = list => [...new Set(pluralKinds(list))].sort()
      if (JSON.stringify(kinds(nodes)) !== JSON.stringify(kinds(parseMessage(source[key])))) throw new Error(`${locale}:${key}: plural structure differs`)
      function validateBranches(list) {
        for (const node of list) {
          if (node.type !== 'plural') continue
          const categories = new Intl.PluralRules(locale, { type: node.kind === 'selectordinal' ? 'ordinal' : 'cardinal' }).resolvedOptions().pluralCategories
          for (const category of categories) if (!Object.hasOwn(node.options, category)) throw new Error(`${locale}:${key}: missing plural ${category}`)
          for (const [category, branch] of Object.entries(node.options)) {
            if (!category.startsWith('=') && !categories.includes(category)) throw new Error(`${locale}:${key}: invalid plural ${category}`)
            if (!branch.some(child => child.type !== 'text' || child.value.trim())) throw new Error(`${locale}:${key}: empty plural branch`)
            validateBranches(branch)
          }
          const branches = Object.values(node.options).map(branch => JSON.stringify(messageSignature(branch)))
          if (new Set(branches).size !== 1) throw new Error(`${locale}:${key}: plural branch parameters differ`)
        }
      }
      validateBranches(nodes)
      signatures[key] = expected
    }
  }
  return signatures
}
