import ts from 'typescript'
import { parse } from 'svelte/compiler'

export function inspectKeyedSource(filename, source, keys, legacy = false) {
  const used = new Set()
  const errors = []
  const keyedImports = new Map()
  const svelte = filename.endsWith('.svelte') ? parse(source) : null
  const scripts = svelte ? [...source.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g)].map(match => match[1]) : [source]
  const asts = scripts.map(script => ts.createSourceFile(filename + '.ts', script, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS))
  for (const ast of asts) {
    for (const statement of ast.statements) {
      if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) continue
      const path = statement.moduleSpecifier.text
      if (!/settings\/language\.svelte|i18n\/keyed\/messages|\.\/messages/.test(path)) continue
      const bindings = statement.importClause?.namedBindings
      if (bindings && ts.isNamedImports(bindings)) for (const entry of bindings.elements) {
        if ((entry.propertyName?.text ?? entry.name.text) === 't') keyedImports.set(entry.name.text, path.includes('messages') ? 1 : 0)
      }
    }
  }
  const record = key => {
    if (!keys.has(key)) errors.push(`Unknown semantic key: ${key}`)
    else used.add(key)
  }
  for (const ast of asts) {
    function visit(node) {
      if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && keyedImports.has(node.expression.text)) {
        const arg = node.arguments[keyedImports.get(node.expression.text)]
        if (arg && ts.isStringLiteral(arg)) record(arg.text)
        else if (!legacy && filename.endsWith('.svelte')) errors.push('UI t() must use a literal semantic key; logic may retain typed Message objects')
      }
      // Logic-facing descriptors are validated by the discriminated Message type.
      if (ts.isPropertyAssignment(node) && node.name.getText(ast) === 'key' && ts.isStringLiteral(node.initializer)) {
        const owner = node.parent.parent
        if ((ts.isSatisfiesExpression(owner) && owner.type.getText(ast) === 'Message') ||
          (ts.isVariableDeclaration(owner) && owner.type?.getText(ast) === 'Message')) record(node.initializer.text)
      }
      ts.forEachChild(node, visit)
    }
    visit(ast)
  }
  if (svelte) {
    function renderedExpression(node) {
      if (!node || typeof node !== 'object') return
      // The conditional's test selects UI; it is not rendered copy. Still inspect
      // both rendered branches, so a raw label in either branch remains forbidden.
      if (node.type === 'ConditionalExpression') {
        renderedExpression(node.consequent)
        renderedExpression(node.alternate)
        return
      }
      // Typed keyed calls own their complete message; parameters are opaque data.
      if (node.type === 'CallExpression' && node.callee?.type === 'Identifier' &&
        (keyedImports.has(node.callee.name) || node.callee.name === 'renderMessage')) return
      if (node.type === 'Literal' && typeof node.value === 'string' && /[\p{L}\p{N}]/u.test(node.value)) errors.push('Raw rendered string expression')
      if (node.type === 'TemplateElement' && /[\p{L}\p{N}]/u.test(node.value.raw)) errors.push('Raw rendered template fragment')
      // No concatenation of translated fragments, even if their individual keys are valid.
      if ((node.type === 'BinaryExpression' && node.operator === '+') || node.type === 'TemplateLiteral') {
        if (JSON.stringify(node).includes('"type":"CallExpression"')) errors.push('Do not concatenate message fragments')
      }
      for (const value of Object.values(node)) {
        if (Array.isArray(value)) value.forEach(renderedExpression)
        else if (value && typeof value === 'object') renderedExpression(value)
      }
    }
    function visit(node, inAttribute = false) {
      if (!node || typeof node !== 'object') return
      if (node.type === 'CallExpression' && node.callee?.type === 'Identifier' && keyedImports.has(node.callee.name)) {
        const arg = node.arguments[keyedImports.get(node.callee.name)]
        if (arg?.type === 'Literal' && typeof arg.value === 'string') record(arg.value)
        else if (!legacy) errors.push('UI t() must use a literal semantic key')
      }
      if (!legacy) {
        if (node.type === 'Text' && !inAttribute && node.data.trim() && node.data.trim() !== '×' && /[\p{L}\p{N}]/u.test(node.data)) errors.push(`Raw rendered text: ${node.data.trim()}`)
        if (node.type === 'Attribute' && /^(aria-label|title|placeholder|alt)$/.test(node.name) && node.value?.some(part => part.type === 'Text' && part.data.trim())) errors.push(`Raw user-facing attribute: ${node.name}`)
        if (node.type === 'MustacheTag' && !inAttribute) renderedExpression(node.expression)
        if (node.type === 'Literal' && typeof node.value === 'string' && /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(node.value)) errors.push('CJK literal outside catalog in keyed code')
        if (node.type === 'CallExpression' && node.callee?.type === 'MemberExpression' && node.callee.object?.name === 'language' && ['text', 't', 'name'].includes(node.callee.property?.name)) errors.push('Legacy lookup forbidden in keyed code')
      }
      for (const value of Object.values(node)) {
        if (Array.isArray(value)) value.forEach(child => visit(child, inAttribute || node.type === 'Attribute'))
        else if (value && typeof value === 'object') visit(value, inAttribute || node.type === 'Attribute')
      }
    }
    visit(svelte)
  }
  if (!legacy) {
    for (const ast of asts) {
      function visit(node) {
        if ((ts.isStringLiteralLike(node) || ts.isJsxText(node)) && /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(node.text)) errors.push('CJK literal outside catalog in keyed code')
        if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && node.expression.expression.getText(ast) === 'language' && ['text', 't', 'name'].includes(node.expression.name.text)) errors.push('Legacy lookup forbidden in keyed code')
        ts.forEachChild(node, visit)
      }
      visit(ast)
    }
  }
  return { used: [...used], errors: [...new Set(errors)] }
}
