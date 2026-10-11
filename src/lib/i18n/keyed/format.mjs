// Deliberately bounded ICU MessageFormat: arguments, cardinal/ordinal plurals,
// exact selectors, offsets, nested plurals, #, and ICU apostrophe escaping.
// Unsupported ICU formats fail explicitly rather than displaying broken copy.
export function parseMessage(template) {
  let pos = 0
  const fail = reason => { throw new Error(`${reason} at ${pos}: ${template}`) }
  const space = () => { while (/\s/.test(template[pos] ?? '') && pos < template.length) pos++ }
  const word = () => {
    space()
    const match = /^[A-Za-z][\w]*/.exec(template.slice(pos))
    if (!match) fail('Expected argument name')
    pos += match[0].length
    return match[0]
  }
  function sequence(nested = false, inPlural = false) {
    const nodes = []
    let text = ''
    const flush = () => { if (text) { nodes.push({ type: 'text', value: text }); text = '' } }
    while (pos < template.length) {
      const char = template[pos]
      if (char === '}') {
        if (!nested) fail('Unexpected closing brace')
        break
      }
      if (char === "'") {
        if (template[pos + 1] === "'") { text += "'"; pos += 2; continue }
        if (/[{}#]/.test(template[pos + 1] ?? '')) {
          pos++
          let closed = false
          while (pos < template.length) {
            if (template[pos] === "'") {
              if (template[pos + 1] === "'") { text += "'"; pos += 2; continue }
              pos++; closed = true; break
            }
            text += template[pos++]
          }
          if (!closed) fail('Unclosed apostrophe quote')
          continue
        }
      }
      if (char === '#' && inPlural) { flush(); nodes.push({ type: 'pound' }); pos++; continue }
      if (char !== '{') { text += char; pos++; continue }
      flush(); pos++
      const name = word()
      space()
      if (template[pos] === '}') { pos++; nodes.push({ type: 'argument', name }); continue }
      if (template[pos++] !== ',') fail('Expected comma')
      const kind = word()
      if (!['plural', 'selectordinal'].includes(kind)) fail('Unsupported ICU format')
      space()
      if (template[pos++] !== ',') fail('Expected plural options')
      space()
      let offset = 0
      const offsetMatch = /^offset:\s*(\d+)/.exec(template.slice(pos))
      if (offsetMatch) { offset = Number(offsetMatch[1]); pos += offsetMatch[0].length }
      const options = Object.create(null)
      while (pos < template.length) {
        space()
        if (template[pos] === '}') break
        const selector = /^(=-?\d+(?:\.\d+)?|zero|one|two|few|many|other)\b/.exec(template.slice(pos))
        if (!selector) fail('Invalid plural selector')
        // ICU exact selectors compare numeric values, not their written spelling.
        // This also makes =1/=1.0 (and =0/=-0) duplicate selectors fail validation.
        const key = selector[0].startsWith('=') ? `=${Number(selector[0].slice(1))}` : selector[0]
        if (key.startsWith('=') && !Number.isFinite(Number(key.slice(1)))) fail('Non-finite exact selector')
        if (Object.hasOwn(options, key)) fail('Duplicate plural selector')
        pos += selector[0].length; space()
        if (template[pos++] !== '{') fail('Expected plural branch')
        options[key] = sequence(true, true)
        if (template[pos++] !== '}') fail('Unclosed plural branch')
      }
      if (template[pos++] !== '}') fail('Unclosed plural')
      if (!Object.hasOwn(options, 'other')) fail('Plural needs other')
      nodes.push({ type: 'plural', name, kind, offset, options })
    }
    flush()
    return nodes
  }
  return sequence()
}

export function messageSignature(nodes) {
  const signature = Object.create(null)
  function visit(list) {
    for (const node of list) {
      if (node.type === 'argument' || node.type === 'plural') {
        const type = node.type === 'plural' ? 'number' : 'string | number'
        signature[node.name] = signature[node.name] === 'number' ? 'number' : type
      }
      if (node.type === 'plural') Object.values(node.options).forEach(visit)
    }
  }
  visit(nodes)
  return Object.fromEntries(Object.entries(signature).sort(([a], [b]) => a.localeCompare(b)))
}

export function formatMessage(nodes, locale, params) {
  const signature = messageSignature(nodes)
  if (Object.keys(params).some(key => !Object.hasOwn(signature, key))) throw new Error('Unexpected message parameter')
  for (const [name, type] of Object.entries(signature)) {
    const value = Object.hasOwn(params, name) ? params[name] : undefined
    if (!['string', 'number'].includes(typeof value) ||
      (type === 'number' && typeof value !== 'number') ||
      (typeof value === 'number' && !Number.isFinite(value))) throw new Error(`Invalid message parameter: ${name}`)
  }
  const number = value => new Intl.NumberFormat(locale).format(value)
  function render(list, pluralValue) {
    return list.map(node => {
      if (node.type === 'text') return node.value
      if (node.type === 'pound') return number(pluralValue)
      if (node.type === 'argument') return typeof params[node.name] === 'number' ? number(params[node.name]) : params[node.name]
      const count = params[node.name]
      const category = new Intl.PluralRules(locale, { type: node.kind === 'selectordinal' ? 'ordinal' : 'cardinal' }).select(count - node.offset)
      return render(node.options[`=${count}`] ?? node.options[category] ?? node.options.other, count - node.offset)
    }).join('')
  }
  return render(nodes)
}
