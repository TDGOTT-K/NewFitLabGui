import type { CatalogClient, CatalogItem } from '../catalog/types'
import { hostFailureMessage } from '../engine/host-contract'

export interface ItemInformation {
  item: CatalogItem | null
  diagnostic: string
  source: 'display-fixture' | 'engine' | 'unavailable'
}

/** Metadata only. Attribute/trait/effect rendering awaits a fixed successful fixture. */
export async function readItemInformation(client: CatalogClient, typeId: number): Promise<ItemInformation> {
  try {
    const result = await client.type(typeId)
    if (result.status === 'unavailable') return { item: null, diagnostic: result.reason, source: 'unavailable' }
    if (result.value.typeId !== typeId) return { item: null, diagnostic: '物品目录响应不匹配，当前数据不可用。', source: 'unavailable' }
    return { item: result.value, source: client.source ?? 'unavailable', diagnostic: client.source === 'display-fixture'
      ? '装配参数暂不可用：尚未连接计算引擎，也不修改存档'
      : '物品元数据已读取；属性、特性与效果显示尚未验收。' }
  } catch (error) {
    return { item: null, diagnostic: hostFailureMessage(error) ?? '物品目录查询失败，当前数据不可用。', source: 'unavailable' }
  }
}
