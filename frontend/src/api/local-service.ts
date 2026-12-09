import { MODULE_BY_KEY } from '@/data/modules'
import { allRows, listRows, resetRows, saveRows } from '@/data/local-store'
import { entryBelongsToSelection, getStationSelectionIndex } from '@/data/station-selection'
import type { ActionResult, EntryRow, ModuleMeta, OverviewResult, PageResult } from '@/data/types'
import { domainFor } from '@/domain'

// 会写进数据的「往回走」动作：命中就把这条记录标成异常态，看板上能一眼看出来。
const NEGATIVE_ACTIONS = ['撤回', '撤销', '作废', '拒绝', '驳回', '停用', '忽略', '下线', '回滚']

export function moduleMeta(key: string): ModuleMeta {
  const meta = MODULE_BY_KEY.get(key)
  if (!meta) {
    throw new Error(`没有登记名为 ${key} 的业务模块`)
  }
  return meta
}

export function filterRows(rows: EntryRow[], filters: Record<string, string>): EntryRow[] {
  const pairs = Object.entries(filters).filter(([, value]) => value.trim() !== '')
  if (pairs.length === 0) {
    return rows
  }
  return rows.filter((row) =>
    pairs.every(([field, value]) => String(row[field] ?? '').includes(value.trim())),
  )
}

export function listEntries(key: string, filters: Record<string, string> = {}): PageResult {
  const matched = filterRows(pendingScope(key, listRows(key)), filters)
  return { items: matched, total: matched.length, page: 1, size: matched.length }
}

/**
 * 入场记录的本班待确认范围：本模块为 entry，且已选用站台清单时，
 * 只保留对应站台出现在清单里的记录。选用清单只圈范围，不改任何记录状态。
 */
export function pendingScope(key: string, rows: EntryRow[]): EntryRow[] {
  if (key !== 'entry') return rows
  const index = getStationSelectionIndex()
  if (!index) return rows
  return rows.filter((row) => entryBelongsToSelection(row, index))
}

export function inPendingScope(key: string, row: EntryRow): boolean {
  if (key !== 'entry') return true
  const index = getStationSelectionIndex()
  if (!index) return true
  return entryBelongsToSelection(row, index)
}

export function createEntry(key: string, values: Record<string, string>): ActionResult {
  const meta = moduleMeta(key)
  const missing = domainFor(key).validate(values)
  if (missing.length) {
    return { ok: false, message: `缺少必填字段：${missing.join('、')}` }
  }
  const rows = listRows(key)
  const id = Math.max(0, ...rows.map((row) => Number(row.id) || 0)) + 1
  const entry: EntryRow = {
    id,
    ...Object.fromEntries(meta.fields.map((field) => [field, values[field]?.trim() ?? ''])),
    status: meta.statuses[0],
    pending: true,
    abnormal: false,
  }
  saveRows(key, [...rows, entry])
  return { ok: true, message: `${meta.entity}已登记` }
}

/**
 * 找到当前记录关联的源模块记录。
 * 入场记录的「对应站台」指向站台的「站台名称」，先按登记编号精确匹配，
 * 名称重复时不会把另一条同名站台的撤回状态算到这条记录上。
 */
function relatedSourceRows(
  sourceKey: string,
  matchField: string,
  row: EntryRow,
): EntryRow[] {
  const sourceRows = listRows(sourceKey)
  const link = String(row[matchField] ?? '').trim()
  if (sourceKey === 'station' && matchField === '对应站台') {
    const registration = String(row['登记编号'] ?? '').trim()
    if (registration) {
      const byRegistration = sourceRows.filter(
        (item) => String(item['登记编号'] ?? '').trim() === registration,
      )
      if (byRegistration.length) return byRegistration
    }
    if (link) {
      return sourceRows.filter((item) => String(item['站台名称'] ?? '').trim() === link)
    }
    return []
  }
  if (!link) return []
  return sourceRows.filter((item) => String(item[matchField] ?? '').trim() === link)
}

export function runAction(key: string, id: number, action: string): ActionResult {
  const meta = moduleMeta(key)
  const target = domainFor(key).actionTarget(action)
  if (!target) {
    return { ok: false, message: `${meta.entity}没有登记「${action}」这个动作` }
  }
  const rows = listRows(key)
  const index = rows.findIndex((row) => Number(row.id) === id)
  if (index < 0) {
    return { ok: false, message: `没有找到编号为 ${id} 的${meta.entity}` }
  }
  const hold = meta.hold
  if (hold && action === hold.action) {
    const related = relatedSourceRows(hold.source, hold.match_field, rows[index])
    // 源记录处于被阻断状态（例如站台已撤回）时拒绝；没有关联记录不阻断。
    if (related.some((row) => row.status === hold.source_status)) {
      return { ok: false, message: hold.message }
    }
  }
  const lastStatus = meta.statuses[meta.statuses.length - 1]
  const updated: EntryRow = {
    ...rows[index],
    status: target,
    pending: target !== lastStatus && target !== '已确认',
    abnormal: NEGATIVE_ACTIONS.some((verb) => action.startsWith(verb)),
  }
  const next = [...rows]
  next[index] = updated
  saveRows(key, next)
  return { ok: true, message: `${meta.entity}已${action}，当前状态「${target}」` }
}

export function resetModule(key: string): PageResult {
  resetRows(key)
  return listEntries(key)
}

function csvCell(value: unknown): string {
  let text = value === null || value === undefined ? '' : String(value)
  const first = text.charCodeAt(0)
  // 防公式注入：以 = + @ - 开头的单元格前加撇号。
  if (first === 61 || first === 43 || first === 64 || first === 45) text = `'${text}`
  return text.indexOf('"') < 0 ? `"${text}"` : `"${text.replace(/"/g, '""')}"`
}

/** 按模块字段生成单行 CSV 编码器，导出时逐行复用，避免每行重新取字段表。 */
function rowEncoderFor(meta: ModuleMeta): (row: EntryRow) => string {
  const fields = meta.fields
  return (row) => {
    let line = csvCell(row.id)
    for (let index = 0; index < fields.length; index += 1) {
      line += ',' + csvCell(row[fields[index]] ?? '')
    }
    return line + ',' + csvCell(row.status)
  }
}

function csvHeader(meta: ModuleMeta): string {
  return ['id', ...meta.fields, 'status'].map(csvCell).join(',')
}

export function exportEntries(
  key: string,
  filters: Record<string, string> = {},
): { filename: string; content: string } {
  const meta = moduleMeta(key)
  const encode = rowEncoderFor(meta)
  const lines = [`﻿${csvHeader(meta)}`]
  for (const row of filterRows(listRows(key), filters)) lines.push(encode(row))
  return { filename: exportFilename(meta, filters), content: lines.join('\n') }
}

function exportFilename(meta: ModuleMeta, filters: Record<string, string>): string {
  const pairs = Object.entries(filters).filter(([, value]) => value.trim() !== '')
  if (pairs.length === 0) return `${meta.key}.csv`
  const parts = pairs.map(([field, value]) => {
    const cleaned = value.trim().replace(/[\\/:*?"<>|]/g, '_').replace(/\s+/g, '_')
    return `${field}-${cleaned}`
  })
  return `${meta.key}-${parts.join('_')}.csv`
}

const utf8 = new TextEncoder()
// 每块的行数：块越大单块编码越省，但点击后的首段同步工作也越长。
const CHUNK_ROWS = 200

export type ExportResult = { filename: string; blob: Blob }

export type ExportHandle = {
  filename: string
  /** 还没编码的行数。 */
  remaining: () => number
  /** 编码完成时给出正文 Blob；中途失败或取消会 reject。 */
  done: Promise<ExportResult>
  /** 放弃本次导出；已经排队的块不再编码。 */
  cancel: () => void
}

type Yield = () => Promise<void>

const defaultYield: Yield = () =>
  new Promise<void>((resolve) => {
    if (typeof setTimeout === 'function') setTimeout(resolve, 0)
    else resolve()
  })

/**
 * 点击当下只取记录快照，正文分块在后续任务里编码。
 *
 * 一次性把 42000 行拼成整串再转 Blob 会独占主线程，点击后排队的计时器要等
 * 好几百毫秒才能跑；这里每编码一小块就让出主线程一次，点击到下一次计时器
 * 可运行的延迟降到一次分块的成本。快照在调用时就固定，之后的数据或查询
 * 变化都只会影响新的导出。
 */
export function beginExport(
  key: string,
  filters: Record<string, string> = {},
  options: { yield?: Yield } = {},
): ExportHandle {
  const meta = moduleMeta(key)
  // 条件与记录都在点击这一刻冻结：下载期间再查询、再改数据都不影响这份清单。
  const snapshot = { ...filters }
  const rows = filterRows(listRows(key), snapshot)
  const filename = exportFilename(meta, snapshot)
  const encode = rowEncoderFor(meta)
  const header = `﻿${csvHeader(meta)}`

  let index = 0
  let buffer = header
  let buffered = 0
  let cancelled = false
  const parts: BlobPart[] = []
  let settle:
    | { resolve: (value: ExportResult) => void; reject: (error: unknown) => void }
    | null = null

  const result = new Promise<ExportResult>((resolve, reject) => {
    settle = { resolve, reject }
  })

  const flush = () => {
    if (buffered === 0) return
    parts.push(utf8.encode(buffer))
    buffer = ''
    buffered = 0
  }

  const yieldToHost = options.yield ?? defaultYield

  const fail = (error: unknown) => settle?.reject(error)

  const pump = async (): Promise<void> => {
    if (cancelled) {
      fail(new Error('导出已取消'))
      return
    }
    try {
      // 每轮最多编码一小块，然后立刻把主线程还给页面，让点击后排队的事件先跑。
      while (buffered < CHUNK_ROWS && index < rows.length) {
        buffer += '\n' + encode(rows[index])
        buffered += 1
        index += 1
      }
      flush()
      if (index < rows.length) {
        await yieldToHost()
        await pump()
        return
      }
      const blob = new Blob(parts, { type: 'text/csv;charset=utf-8' })
      settle?.resolve({ filename, blob })
    } catch (error) {
      fail(error)
    }
  }

  // 首块不在这里同步编码：先让出主线程，点击的同步开销只保留快照与文件名。
  void (async () => {
    await yieldToHost()
    await pump()
  })()

  return {
    filename,
    remaining: () => Math.max(0, rows.length - index),
    done: result,
    cancel: () => {
      cancelled = true
    },
  }
}

function triggerDownload({ filename, blob }: ExportResult): void {
  if (typeof document === 'undefined' || !document.body) return
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  document.body.appendChild(anchor)
  anchor.click()
  document.body.removeChild(anchor)
  // 立刻 revoke 会让部分浏览器拿到空文件；等这次任务结束再回收。
  if (typeof setTimeout === 'function') setTimeout(() => URL.revokeObjectURL(url), 0)
  else URL.revokeObjectURL(url)
}

/** 触发一次下载，返回使用的文件名。 */
export function downloadEntries(
  key: string,
  filters: Record<string, string> = {},
  options: { yield?: Yield; onReady?: () => void } = {},
): Promise<string> {
  const handle = beginExport(key, filters, { yield: options.yield })
  options.onReady?.()
  return handle.done.then((result) => {
    triggerDownload(result)
    return result.filename
  })
}
export function loadOverview(): OverviewResult {
  const rows = allRows()
  const modules = [...MODULE_BY_KEY.values()].map((meta) => {
    const entries = rows[meta.key] ?? []
    return {
      name: meta.name,
      created: entries.length,
      pending: entries.filter((row) => row.pending).length,
      abnormal: entries.filter((row) => row.abnormal).length,
    }
  })
  const cards = [
    { label: '业务模块', value: modules.length },
    { label: '登记总量', value: modules.reduce((sum, item) => sum + item.created, 0) },
    { label: '待处理', value: modules.reduce((sum, item) => sum + item.pending, 0) },
    { label: '异常量', value: modules.reduce((sum, item) => sum + item.abnormal, 0) },
  ]
  return { cards, modules }
}


export function getOverview() {
  const all = allRows()
  const stations = all['station'] || []
  const traverses = all['traverse'] || []
  const entries = all['entry'] || []
  const risks = all['risk'] || []
  const areaStations: Record<string, number> = {}
  stations.forEach(s => {
    const area = String(s['所属区域'] || '未知')
    areaStations[area] = (areaStations[area] || 0) + 1
  })
  const riskStations = risks.filter(r => r.status === '已确认').map(r => r['影响范围'])
  const confirmedTraverses = traverses.filter(t => t.status === '已确认').length
  const pendingEntries = entries.filter(e => e.pending).length
  return {
    areaStations,
    confirmedTraverses,
    pendingEntries,
    riskStationList: [...new Set(riskStations)],
    totalModules: 18,
  }
}
