import type { CatalogBranch, CatalogItem } from './types'

/** Preserve the frozen display order; non-market entries are always last. */
export function buildCatalogTree(items: readonly CatalogItem[]): CatalogBranch {
  const root: CatalogBranch = { key: '', name: '', path: [], children: [], items: [] }
  for (const item of items) {
    let node = root
    for (const [index, name] of item.path.entries()) {
      let child = node.children.find(child => child.name === name)
      if (!child) {
        const path = [...node.path, name]
        child = { key: JSON.stringify(path), name, ...(item.pathNames ? { names: item.pathNames[index] } : {}), path, children: [], items: [] }
        node.children.push(child)
      }
      node = child
    }
    node.items.push(item)
  }
  const sort = (node: CatalogBranch) => {
    node.children.sort((a, b) => Number(a.name === '未列入市场') - Number(b.name === '未列入市场'))
    node.children.forEach(sort)
  }
  sort(root)
  return root
}
