<template>
  <section class="page" :data-module="meta.key">
    <header class="page-head">
      <div>
        <h2>{{ meta.name }}</h2>
        <p class="page-desc">{{ meta.desc }}</p>
      </div>
      <div class="page-actions">
        <button class="btn primary" data-testid="open-create" type="button" @click="openCreate">
          登记{{ meta.entity }}
        </button>
        <button class="btn" data-testid="export" type="button" @click="exportRows">
          导出{{ meta.name }}清单
        </button>
        <template v-if="meta.key === 'entry'">
          <span class="selection-pill" data-testid="station-selection-label">{{ selectionLabel }}</span>
          <input
            ref="csvInput"
            class="visually-hidden"
            data-testid="select-station-csv"
            type="file"
            accept=".csv,text/csv"
            @change="chooseStationCsv"
          />
          <button class="btn" type="button" data-testid="pick-station-csv" @click="csvInput?.click()">
            选用站台清单
          </button>
          <button v-if="stationSelection" class="btn ghost" type="button" data-testid="clear-station-csv" @click="clearCsv">
            取消选用
          </button>
        </template>
      </div>
    </header>

    <div class="stat-row">
      <article v-for="item in stats" :key="item.label" class="stat-card">
        <span class="stat-label">{{ item.label }}</span>
        <strong class="stat-value">{{ item.value }}</strong>
      </article>
    </div>

    <p class="status-legend">
      <span v-for="item in statusSummary" :key="item.status" class="legend-item">
        {{ item.status }}：{{ item.count }}
      </span>
    </p>
    <p v-if="meta.key === 'entry' && stationSelection" class="scope-note" data-testid="scope-note">
      本班待确认范围来自清单「{{ stationSelection.filename }}」，只按清单圈定，不会自动确认任何记录。
    </p>

    <form class="filter-bar" @submit.prevent="reload">
      <label v-for="field in filterFields" :key="field" class="filter-item">
        <span>{{ field }}</span>
        <input v-model="filters[field]" :data-testid="`filter-${field}`" :placeholder="`按${field}检索`" />
      </label>
      <button class="btn" data-testid="query" type="submit">查询</button>
      <button class="btn ghost" data-testid="reset" type="button" @click="resetFilters">重置条件</button>
    </form>

    <div ref="tableScroll" class="table-scroll" @scroll.passive="onScroll">
      <table class="data-table">
        <thead>
          <tr>
            <th v-for="column in meta.fields" :key="column">{{ column }}</th>
            <th>当前状态</th>
            <th>可执行动作</th>
          </tr>
        </thead>
        <tbody>
          <tr v-if="windowOffset > 0" class="spacer-row" aria-hidden="true">
            <td :colspan="meta.fields.length + 2" :style="{ height: `${windowOffset}px` }"></td>
          </tr>
          <tr v-for="row in windowRows" :key="String(row.id)" :data-testid="`row-${row.id}`" :data-status="String(row.status)" :data-in-scope="inScope(row) ? 'true' : 'false'">
            <td v-for="column in meta.fields" :key="column">{{ row[column] ?? '—' }}</td>
            <td>{{ row.status }}</td>
            <td class="row-actions">
              <button
                v-for="action in meta.actions"
                :key="action"
                class="link"
                type="button"
                :data-testid="`action-${row.id}-${action}`"
                @click="runAction(action, row)"
              >
                {{ action }}
              </button>
            </td>
          </tr>
          <tr v-if="tailOffset > 0" class="spacer-row" aria-hidden="true">
            <td :colspan="meta.fields.length + 2" :style="{ height: `${tailOffset}px` }"></td>
          </tr>
          <tr v-if="!rows.length">
            <td :colspan="meta.fields.length + 2" class="empty-state">
              暂无{{ meta.name }}数据，可先登记{{ meta.entity }}
            </td>
          </tr>
        </tbody>
      </table>
    </div>

    <div v-if="showCreate" class="modal-backdrop" data-testid="create-modal">
      <form class="modal" @submit.prevent="submitCreate">
        <h3>登记{{ meta.entity }}</h3>
        <label v-for="field in meta.fields" :key="field" class="create-field">
          <span>{{ field }}</span>
          <input v-model="createValues[field]" :data-testid="`create-${field}`" :required="meta.fields.slice(0, 3).includes(field)" />
        </label>
        <div class="page-actions">
          <button class="btn" type="button" @click="showCreate = false">取消</button>
          <button class="btn primary" data-testid="submit-create" type="submit" :disabled="creating">
            {{ creating ? '提交中…' : '确认登记' }}
          </button>
        </div>
      </form>
    </div>

    <footer class="page-foot">
      <span>共 {{ total }} 条{{ meta.name }}记录</span>
      <span v-if="errorMessage" class="error-text">{{ errorMessage }}</span>
    </footer>
  </section>
</template>

<script setup lang="ts">
import { computed, nextTick, onMounted, ref } from 'vue'

import {
  createEntry,
  downloadEntries,
  inPendingScope,
  listEntries,
  moduleMeta,
  runAction as applyAction,
} from '@/api/local-service'
import { clearStationSelection, getStationSelection, selectStationCsv } from '@/data/station-selection'
import type { EntryRow } from '@/data/types'

const props = defineProps<{ moduleKey: string }>()
const meta = moduleMeta(props.moduleKey)
const rows = ref<EntryRow[]>([])
// 大列表只在视口附近挂载 DOM 行：42000 行全量渲染会让每次点击的主线程工作
// 长到几百毫秒，虚拟窗口保留完整数据与行操作，但只实例化看得见的部分。
const tableScroll = ref<HTMLElement | null>(null)
const WINDOW_OVERSCAN = 10
const ROW_HEIGHT = 44
const viewportHeight = ref(520)
const scrollTop = ref(0)
const firstVisible = computed(() => Math.floor(scrollTop.value / ROW_HEIGHT))
const visibleCount = computed(() =>
  Math.max(12, Math.ceil(viewportHeight.value / ROW_HEIGHT) + WINDOW_OVERSCAN * 2),
)
const windowStart = computed(() => {
  // 筛选把列表缩短后，旧的滚动位置可能落到末行之后；把起点压回让整窗装得下。
  const furthest = Math.max(0, rows.value.length - visibleCount.value)
  return Math.min(furthest, Math.max(0, firstVisible.value - WINDOW_OVERSCAN))
})
const windowEnd = computed(() => Math.min(rows.value.length, windowStart.value + visibleCount.value))
const windowRows = computed(() => rows.value.slice(windowStart.value, windowEnd.value))
const windowOffset = computed(() => windowStart.value * ROW_HEIGHT)
const tailOffset = computed(() => Math.max(0, (rows.value.length - windowEnd.value) * ROW_HEIGHT))

function measureViewport() {
  const element = tableScroll.value
  if (!element) return
  viewportHeight.value = element.clientHeight || 520
  scrollTop.value = element.scrollTop
}

/** 列表变短后把滚动位置压回新的末端，窗口才能停在看得见的最后几行。 */
function clampScroll() {
  const element = tableScroll.value
  if (!element) return
  const maxScroll = Math.max(0, rows.value.length * ROW_HEIGHT - element.clientHeight)
  const target = Math.min(element.scrollTop, maxScroll)
  if (target !== element.scrollTop) {
    element.scrollTop = target
    scrollTop.value = target
  } else {
    scrollTop.value = element.scrollTop
  }
}

function onScroll() {
  const element = tableScroll.value
  if (element) scrollTop.value = element.scrollTop
}
const total = ref(0)
const errorMessage = ref('')
const filters = ref<Record<string, string>>({})
const filterFields = meta.fields.slice(0, 3)
const showCreate = ref(false)
const creating = ref(false)
const createValues = ref<Record<string, string>>({})
const csvInput = ref<HTMLInputElement | null>(null)
const stationSelection = ref(getStationSelection())
const selectionLabel = computed(() => {
  if (meta.key !== 'entry') return ''
  const selection = stationSelection.value
  return selection ? `选用：${selection.filename}（${selection.count} 个站台）` : '未选用站台清单'
})
const stats = computed(() => [
  { label: meta.metrics[0], value: total.value },
  { label: meta.metrics[1], value: rows.value.filter((row) => row.status === meta.statuses[1]).length },
  {
    label: meta.metrics[2],
    value: rows.value.filter((row) => row.status === (meta.statuses.includes('已确认') ? '已确认' : meta.statuses[meta.statuses.length - 1])).length,
  },
])
const statusSummary = computed(() =>
  meta.statuses.map((status) => ({
    status,
    count: rows.value.filter((row) => String(row.status) === status).length,
  })),
)

function inScope(row: EntryRow): boolean {
  return inPendingScope(meta.key, row)
}

function resetFilters() {
  filters.value = {}
  void reload()
}

async function exportRows() {
  errorMessage.value = ''
  try {
    // beginExport 在点击当下冻结条件与记录，正文随后分块编码；
    // 下载期间可以继续查询，尚未完成的导出也不会阻塞页面。
    await downloadEntries(meta.key, filters.value)
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : '导出失败'
  }
}

async function chooseStationCsv(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (file) {
    errorMessage.value = ''
    try {
      const content = await file.text()
      stationSelection.value = selectStationCsv(content, file.name)
    } catch (error) {
      errorMessage.value = error instanceof Error ? error.message : '站台清单读取失败'
    }
  }
  // 文件选择事件本身也在等待句柄；无论成功与否都重载一次，让范围紧跟当前选择。
  await reload()
}

async function clearCsv() {
  clearStationSelection()
  stationSelection.value = null
  errorMessage.value = ''
  await reload()
}

function openCreate() {
  createValues.value = Object.fromEntries(meta.fields.map((field) => [field, '']))
  errorMessage.value = ''
  showCreate.value = true
}

async function submitCreate() {
  creating.value = true
  errorMessage.value = ''
  try {
    const result = await createEntry(meta.key, createValues.value)
    if (!result.ok) throw new Error(result.message)
    showCreate.value = false
    await reload()
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : '登记失败'
  } finally {
    creating.value = false
  }
}

async function runAction(action: string, row: EntryRow) {
  errorMessage.value = ''
  try {
    const result = await applyAction(meta.key, Number(row.id), action)
    if (!result.ok) throw new Error(result.message)
    await reload()
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : '操作失败'
  }
}

let requestNumber = 0
async function reload() {
  const current = ++requestNumber
  errorMessage.value = ''
  try {
    const payload = await listEntries(meta.key, filters.value)
    if (current !== requestNumber) return
    rows.value = payload.items
    total.value = payload.total
    // 行数可能大幅变化（例如筛选后从 42000 缩到 4200），视口与滚动位置都要重算。
    await nextTick()
    clampScroll()
  } catch (error) {
    if (current === requestNumber) errorMessage.value = error instanceof Error ? error.message : '业务列表读取失败'
  }
}

onMounted(async () => {
  measureViewport()
  window.addEventListener('resize', measureViewport)
  await reload()
})
</script>
