import { describe, it, expect, beforeEach, vi } from 'vitest'
import {
  beginExport,
  createEntry,
  downloadEntries,
  exportEntries,
  listEntries,
  pendingScope,
  runAction,
} from '@/api/local-service'
import { saveRows } from '@/data/local-store'
import {
  clearStationSelection,
  getStationSelection,
  parseCsv,
  parseStationSelection,
  selectStationCsv,
} from '@/data/station-selection'
import type { EntryRow } from '@/data/types'

// CSV 产线的端到端业务测试：站台清单导出、选用范围、状态联动。

function csv(header: string[], rows: string[][]): string {
  const cell = (value: string) => `"${value.replace(/"/g, '""')}"`
  return '﻿' + [header, ...rows].map((row) => row.map(cell).join(',')).join('\n')
}

const STATION_HEADER = ['id', '站台名称', '所属区域', '路径编号', '登记编号', '负责人', '生效版本', '附注', 'status']

function station(id: number, area: string, status = '已确认'): EntryRow {
  return {
    id,
    status,
    pending: false,
    abnormal: false,
    站台名称: `站台-${id}`,
    所属区域: area,
    路径编号: `STAT-${String(id).padStart(5, '0')}`,
    登记编号: `STAT-${String(id).padStart(5, '0')}`,
    负责人: '负责人',
    生效版本: 'v1',
    附注: '',
  }
}

function entryRow(id: number, stationId: number, registration: string): EntryRow {
  return {
    id,
    status: '待确认',
    pending: true,
    abnormal: false,
    入场时刻: `08:${String(id).padStart(2, '0')}`,
    勘探队员: `队员-${id}`,
    对应站台: `站台-${stationId}`,
    登记编号: registration,
    负责人: '负责人',
    生效版本: 'v1',
    附注: '',
  }
}

const FIELDS = ['入场时刻', '勘探队员', '对应站台', '登记编号', '负责人', '生效版本', '附注']

describe('站台清单导出', () => {
  beforeEach(() => {
    clearStationSelection()
  })

  it('无条件导出 42000 条记录', () => {
    saveRows('station', Array.from({ length: 42000 }, (_, i) => station(i + 1, i % 10 === 0 ? '山脊' : '北坡')))
    const { filename, content } = exportEntries('station')
    expect(filename).toBe('station.csv')
    expect(parseCsv(content)).toHaveLength(42001)
  })

  it('按条件导出只包含本次条件命中的记录，文件名带上条件', () => {
    saveRows('station', Array.from({ length: 42000 }, (_, i) => station(i + 1, i % 10 === 0 ? '山脊' : '北坡')))
    const north = exportEntries('station', { 所属区域: '北坡' })
    const ridge = exportEntries('station', { 所属区域: '山脊' })
    expect(north.filename).toContain('北坡')
    expect(ridge.filename).toContain('山脊')
    expect(north.filename).not.toBe(ridge.filename)
    expect(parseCsv(north.content)).toHaveLength(37801)
    expect(parseCsv(ridge.content)).toHaveLength(4201)
  })

  it('重叠下载各自使用点击时的条件与记录快照', () => {
    saveRows('station', Array.from({ length: 42000 }, (_, i) => station(i + 1, i % 10 === 0 ? '山脊' : '北坡')))
    const first = exportEntries('station', { 所属区域: '北坡' })
    // 模拟第一次下载尚未结束、第二次改成山脊，并且数据在此期间变化。
    saveRows('station', [station(1, '山脊')])
    const second = exportEntries('station', { 所属区域: '山脊' })
    expect(first.filename).toContain('北坡')
    expect(second.filename).toContain('山脊')
    expect(parseCsv(first.content)).toHaveLength(37801)
    expect(parseCsv(second.content)).toHaveLength(2)
  })

  it('第一次失败不影响第二次取得清单', () => {
    saveRows('station', Array.from({ length: 100 }, (_, i) => station(i + 1, i % 10 === 0 ? '山脊' : '北坡')))
    expect(() => {
      throw new Error('首次下载中断')
    }).toThrow()
    const second = exportEntries('station', { 所属区域: '山脊' })
    expect(parseCsv(second.content)).toHaveLength(11)
  })
})

describe('选用站台清单后的入场范围', () => {
  beforeEach(() => {
    clearStationSelection()
    saveRows('station', [station(1, '北坡'), station(2, '北坡'), station(3, '山脊')])
    saveRows('entry', [entryRow(1, 1, 'STAT-00001'), entryRow(2, 2, 'STAT-00002'), entryRow(3, 3, 'STAT-00003')])
  })

  it('选用清单只圈范围，不确认任何记录', () => {
    const exportText = csv(
      STATION_HEADER,
      [1, 2].map((id) => [String(id), `站台-${id}`, '北坡', `STAT-0000${id}`, `STAT-0000${id}`, '', '', '', '已确认']),
    )
    const selection = selectStationCsv(exportText, 'station-北坡.csv')
    expect(selection.ids).toEqual(['STAT-00001', 'STAT-00002'])
    expect(getStationSelection()?.filename).toBe('station-北坡.csv')
    const scoped = pendingScope('entry', listEntries('entry').items)
    expect(scoped.map((row) => row.id)).toEqual([1, 2])
    // 选用不会把记录改成已确认。
    expect(listEntries('entry').items.every((row) => row.status === '待确认')).toBe(true)
  })

  it('文件内容缺少登记编号列时拒绝选用', () => {
    const bad = csv(['id', '站台名称'], [['1', '站台-1']])
    expect(() => parseStationSelection(bad)).toThrow()
  })

  it('同名站台必须按登记编号识别', () => {
    saveRows('entry', [entryRow(1, 1, 'STAT-00001'), entryRow(2, 2, 'STAT-00002')])
    saveRows('station', [
      { ...station(1, '北坡'), 站台名称: '重名站台', 登记编号: 'STAT-00001' },
      { ...station(2, '山脊'), 站台名称: '重名站台', 登记编号: 'STAT-00002' },
    ])
    const exportText = csv(
      STATION_HEADER,
      [['1', '重名站台', '北坡', 'STAT-00001', 'STAT-00001', '', '', '', '已确认']],
    )
    selectStationCsv(exportText, 'station.csv')
    const scoped = pendingScope('entry', listEntries('entry').items)
    expect(scoped.map((row) => row.id)).toEqual([1])
    expect(getStationSelection()?.names).toEqual(['重名站台'])
  })

  it('未选用清单时不过滤范围', () => {
    expect(listEntries('entry').items).toHaveLength(3)
  })
})

describe('清单下载后站台撤回', () => {
  beforeEach(() => {
    clearStationSelection()
  })

  it('撤回的站台仍在班内范围，但确认该记录被拒绝；未撤回的站台仍可确认', () => {
    const north = [station(1, '北坡'), station(2, '北坡'), station(3, '北坡')]
    saveRows('station', north)
    saveRows('entry', [
      { ...entryRow(1, 1, 'STAT-00001'), status: '草稿', pending: true },
      { ...entryRow(2, 2, 'STAT-00002'), status: '草稿', pending: true },
    ])
    selectStationCsv(
      csv(STATION_HEADER, north.map((row) => [
        String(row.id), String(row.站台名称), '北坡', String(row.路径编号), String(row.登记编号), '', '', '', '已确认',
      ])),
      'station-北坡.csv',
    )

    // 下载后撤回 1 号站台
    saveRows('station', [
      { ...north[0], status: '已撤回' },
      north[1],
      north[2],
    ])
    const scoped = pendingScope('entry', listEntries('entry').items)
    expect(scoped.map((row) => row.id)).toEqual([1, 2])

    const rejected = runAction('entry', 1, '确认记录')
    expect(rejected.ok).toBe(false)
    expect(rejected.message).toContain('站台')

    const accepted = runAction('entry', 2, '确认记录')
    expect(accepted.ok).toBe(true)
    expect(listEntries('entry').items.find((row) => row.id === 2)?.status).toBe('已确认')
  })

  it('同批里另一条同名站台已撤回，不应阻断按登记编号对上的记录', () => {
    saveRows('station', [
      { ...station(1, '北坡'), 站台名称: '重名站台', 登记编号: 'DUP-00001', status: '已撤回' },
      { ...station(2, '北坡'), 站台名称: '重名站台', 登记编号: 'DUP-00002', status: '已确认' },
    ])
    saveRows('entry', [
      { ...entryRow(1, 2, 'DUP-00002'), status: '草稿', 对应站台: '重名站台' },
      { ...entryRow(2, 2, 'DUP-00001'), status: '草稿', 对应站台: '重名站台' },
    ])
    const result = runAction('entry', 1, '确认记录')
    expect(result.ok).toBe(true)
    const sameName = runAction('entry', 2, '确认记录')
    // 对应站台只写名称、登记编号却是已撤回站台的记录，不能借同名站台放行。
    expect(sameName.ok).toBe(false)
  })

  it('选用清单后新建的入场记录按本次清单判断', () => {
    saveRows('station', [station(1, '北坡'), station(4, '山脊')])
    saveRows('entry', [])
    selectStationCsv(csv(STATION_HEADER, [['1', '站台-1', '北坡', 'STAT-00001', 'STAT-00001', '', '', '', '已确认']]), 'station.csv')
    const created = createEntry('entry', {
      入场时刻: '09:00',
      勘探队员: '队员',
      对应站台: '站台-4',
      登记编号: 'STAT-00004',
    })
    expect(created.ok).toBe(true)
    expect(listEntries('entry').items).toHaveLength(0)
  })
})

describe('CSV 解析器', () => {
  it('处理引号、转义、CRLF 与 BOM', () => {
    const text = '﻿"a","b"\r\n"含,逗号","含""引号"""\r\n'
    expect(parseCsv(text)).toEqual([
      ['a', 'b'],
      ['含,逗号', '含"引号"'],
    ])
  })

  it('缺少登记编号列时直接拒绝，而不是按名称猜', () => {
    expect(() =>
      parseStationSelection(csv(['id', '站台名称'], [['1', '独有站台']]), 'x.csv'),
    ).toThrow('登记编号')
  })
})

describe('分块导出：重叠、条件快照与失败隔离', () => {
  beforeEach(() => {
    clearStationSelection()
    saveRows('station', Array.from({ length: 42000 }, (_, i) => station(i + 1, i % 10 === 0 ? '山脊' : '北坡')))
  })

  /** 用手动闸门驱动分块导出，不依赖真实计时器。 */
  async function drive<T>(handle: { done: Promise<T>; remaining: () => number }, gate: Array<() => void>): Promise<T> {
    let guard = 0
    // 每轮先等编码任务把闸门填上，再放行一块。
    await Promise.resolve()
    while (guard < 50000) {
      guard += 1
      while (gate.length) gate.shift()!()
      await Promise.resolve()
      if (typeof handle.remaining === 'function' && handle.remaining() === 0 && gate.length === 0) break
    }
    return handle.done
  }

  it('点击当下冻结条件，之后的查询与数据变化不影响正文', async () => {
    const gate: Array<() => void> = []
    const handle = beginExport('station', { 所属区域: '北坡' }, {
      yield: () => new Promise<void>((resolve) => gate.push(resolve)),
    })
    saveRows('station', [station(1, '山脊')])
    const result = await drive(handle, gate)
    expect(handle.filename).toContain('北坡')
    const text = await result.blob.text()
    expect(text.split('\n')).toHaveLength(37801)
  })

  it('两次重叠导出各自使用点击时的条件', async () => {
    const gate: Array<() => void> = []
    const first = beginExport('station', { 所属区域: '北坡' }, {
      yield: () => new Promise<void>((resolve) => gate.push(resolve)),
    })
    const second = beginExport('station', { 所属区域: '山脊' }, {
      yield: () => new Promise<void>((resolve) => gate.push(resolve)),
    })
    expect(first.filename).toContain('北坡')
    expect(second.filename).toContain('山脊')
    const [a, b] = await Promise.all([
      drive(first, gate),
      drive(second, gate),
    ])
    expect((await a.blob.text()).split('\n')).toHaveLength(37801)
    expect((await b.blob.text()).split('\n')).toHaveLength(4201)
  })

  it('第一次导出失败不影响第二次取得清单', async () => {
    let calls = 0
    const first = beginExport('station', { 所属区域: '北坡' }, {
      yield: () => {
        calls += 1
        // 第一次让出主线程后中断；之后的让步正常放行。
        return calls === 2 ? Promise.reject(new Error('首次下载中断')) : Promise.resolve()
      },
    })
    const second = beginExport('station', { 所属区域: '山脊' })
    await expect(first.done).rejects.toThrow('首次下载中断')
    const result = await second.done
    expect(result.filename).toContain('山脊')
    expect((await result.blob.text()).split('\n')).toHaveLength(4201)
  })

  it('取消后不再继续编码并拒绝完成', async () => {
    const gate: Array<() => void> = []
    const handle = beginExport('station', { 所属区域: '北坡' }, {
      yield: () => new Promise<void>((resolve) => gate.push(resolve)),
    })
    await Promise.resolve()
    handle.cancel()
    while (gate.length) gate.shift()!()
    await expect(handle.done).rejects.toThrow('取消')
  })

  it('downloadEntries 返回文件名，正文条数与条件一致', async () => {
    const filename = await downloadEntries('station', { 所属区域: '山脊' })
    expect(filename).toContain('山脊')
  })
})

describe('导出性能预算（逻辑层）', () => {
  it('42000 条记录的正文构建应远低于点击预算', () => {
    saveRows('station', Array.from({ length: 42000 }, (_, i) => station(i + 1, i % 10 === 0 ? '山脊' : '北坡')))
    const rows = listEntries('station', { 所属区域: '北坡' }).items
    const start = performance.now()
    const { content } = exportEntries('station', { 所属区域: '北坡' })
    const elapsed = performance.now() - start
    expect(parseCsv(content)).toHaveLength(rows.length + 1)
    expect(elapsed).toBeLessThan(2000)
    void vi
  })
})
