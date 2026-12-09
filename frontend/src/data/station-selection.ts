/**
 * 站台清单选用：入场记录可以用一份下载下来的站台 CSV 作为本班核对范围。
 *
 * 清单只负责圈定范围，不写入业务数据。范围在选用清单的那一刻冻结，
 * 之后站台状态再变化也不会把已关联的入场记录从本班范围里挪走；
 * 真正的确认动作仍会在提交时读取站台的实时状态。
 */

export type StationCsvSelection = {
  filename: string
  /** 清单里出现过的站台登记编号，按登记编号而不是站台名称识别。 */
  ids: string[]
  /** 清单里的站台名称，仅在名称唯一时作为登记编号缺失时的补充线索。 */
  names: string[]
  count: number
  selectedAt: number
}

/** 一份清单的判定索引；匹配时逐行复用，避免每行重建集合。 */
export type StationSelectionIndex = {
  selection: StationCsvSelection
  idSet: Set<string>
  nameCounts: Map<string, number>
}

const indexCache = new WeakMap<StationCsvSelection, StationSelectionIndex>()

export function selectionIndex(selection: StationCsvSelection): StationSelectionIndex {
  const cached = indexCache.get(selection)
  if (cached) return cached
  const idSet = new Set(selection.ids)
  const nameCounts = new Map<string, number>()
  for (const name of selection.names) nameCounts.set(name, (nameCounts.get(name) ?? 0) + 1)
  const index = { selection, idSet, nameCounts }
  indexCache.set(selection, index)
  return index
}

const STORAGE_KEY = 'field-atlas:station-selection'

let current: StationCsvSelection | null | undefined

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

function browserStorage(): Storage | null {
  if (typeof window === 'undefined') return null
  try {
    return window.sessionStorage ?? null
  } catch {
    return null
  }
}

function readSelection(): StationCsvSelection | null {
  const storage = browserStorage()
  if (!storage) return null
  const raw = storage.getItem(STORAGE_KEY)
  if (!raw) return null
  try {
    const parsed = JSON.parse(raw) as StationCsvSelection
    if (!parsed || !Array.isArray(parsed.ids)) return null
    return {
      filename: String(parsed.filename ?? ''),
      ids: parsed.ids.map((id) => String(id)),
      names: Array.isArray(parsed.names) ? parsed.names.map((name) => String(name)) : [],
      count: Number(parsed.count) || parsed.ids.length,
      selectedAt: Number(parsed.selectedAt) || 0,
    }
  } catch {
    return null
  }
}

function writeSelection(selection: StationCsvSelection | null): void {
  const storage = browserStorage()
  if (!storage) return
  try {
    if (selection) storage.setItem(STORAGE_KEY, JSON.stringify(selection))
    else storage.removeItem(STORAGE_KEY)
  } catch {
    // 浏览器禁用会话存储时，本次页面内的选择仍然有效，只是无法跨刷新保留。
  }
}

/** 把一个 CSV 文本解析成行和单元格，支持引号、转义、CRLF 与 BOM。 */
export function parseCsv(text: string): string[][] {
  const input = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let quoted = false

  for (let i = 0; i < input.length; i += 1) {
    const char = input[i]
    if (quoted) {
      if (char === '"') {
        if (input[i + 1] === '"') {
          cell += '"'
          i += 1
        } else {
          quoted = false
        }
      } else {
        cell += char
      }
      continue
    }
    if (char === '"' && cell === '') {
      quoted = true
    } else if (char === ',') {
      row.push(cell)
      cell = ''
    } else if (char === '\n') {
      row.push(cell)
      rows.push(row)
      row = []
      cell = ''
    } else if (char === '\r') {
      // CRLF 的 \r 直接跳过，单独出现的 \r 也按换行处理。
      if (input[i + 1] !== '\n') {
        row.push(cell)
        rows.push(row)
        row = []
        cell = ''
      }
    } else {
      cell += char
    }
  }
  if (cell !== '' || row.length > 0) {
    row.push(cell)
    rows.push(row)
  }
  // 去掉文件尾部的空行。
  while (rows.length && rows[rows.length - 1].every((item) => item === '')) {
    rows.pop()
  }
  return rows
}

/**
 * 把站台清单 CSV 变成冻结的本班范围。
 * 站台身份以「登记编号」为准；清单缺这一列就无法按登记编号区分同名站台，直接拒绝。
 */
export function parseStationSelection(
  content: string,
  filename = '站台清单.csv',
): StationCsvSelection {
  const rows = parseCsv(content)
  if (rows.length === 0) {
    throw new Error('清单为空，无法选用')
  }
  const header = rows[0].map((item) => item.trim())
  const regIndex = header.indexOf('登记编号')
  const nameIndex = header.indexOf('站台名称')
  if (regIndex < 0) {
    throw new Error('清单缺少「登记编号」列，无法按登记编号识别站台')
  }

  const ids = new Set<string>()
  const names = new Set<string>()
  for (let index = 1; index < rows.length; index += 1) {
    const row = rows[index]
    if (row.every((cell) => cell === '')) continue
    const registration = String(row[regIndex] ?? '').trim()
    if (registration) ids.add(registration)
    const name = nameIndex >= 0 ? String(row[nameIndex] ?? '').trim() : ''
    if (name) names.add(name)
  }

  if (ids.size === 0) {
    throw new Error('清单里没有可识别的站台记录')
  }

  return {
    filename,
    ids: [...ids],
    names: [...names],
    count: ids.size,
    selectedAt: Date.now(),
  }
}

let currentIndex: StationSelectionIndex | null | undefined

/** 当前标签页选用的站台清单；未选用时返回 null。 */
export function getStationSelection(): StationCsvSelection | null {
  if (current === undefined) {
    current = readSelection()
    currentIndex = current ? selectionIndex(current) : null
  }
  return current ? clone(current) : null
}

/** 当前选用的清单及其判定索引（不克隆，供列表逐行匹配复用）。 */
export function getStationSelectionIndex(): StationSelectionIndex | null {
  if (current === undefined) {
    current = readSelection()
    currentIndex = current ? selectionIndex(current) : null
  }
  return currentIndex ?? null
}

/** 选用一份清单，只冻结范围，不改动任何入场记录的状态。 */
export function selectStationCsv(content: string, filename?: string): StationCsvSelection {
  const selection = parseStationSelection(content, filename)
  current = selection
  currentIndex = selectionIndex(selection)
  writeSelection(selection)
  return clone(selection)
}

export function clearStationSelection(): void {
  current = null
  currentIndex = null
  writeSelection(null)
}

/**
 * 判断一条入场记录是否属于这份清单。
 *
 * 入场记录的「对应站台」写的是站台名称（也兼容直接写登记编号）。
 * 清单先按「站台名称」定位到站台，站台身份再以「登记编号」核对：
 * 两份清单都有同名站台时，entry 的登记编号必须与清单里该站台一致，不能仅凭名称入范围。
 */
export function entryBelongsToSelection(
  entry: Record<string, unknown>,
  index: StationSelectionIndex,
  idSet = index.idSet,
  nameCounts = index.nameCounts,
): boolean {
  const link = String(entry['对应站台'] ?? '').trim()
  const registration = String(entry['登记编号'] ?? '').trim()

  if (link && idSet.has(link)) return true
  if (link && (nameCounts.get(link) ?? 0) === 0) {
    // 名称不在清单里：只要 entry 自己的登记编号能对上，也算命中（旧数据可能只存编号）。
    return registration ? idSet.has(registration) : false
  }
  if (link && registration) {
    return idSet.has(registration)
  }
  if (link && (nameCounts.get(link) ?? 0) === 1 && !registration) {
    // 旧记录没登记编号时，清单里名称唯一才允许回退。
    return true
  }
  if (!link && registration) return idSet.has(registration)
  return false
}
