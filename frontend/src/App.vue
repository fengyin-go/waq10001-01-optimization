<template>
  <div class="app-shell">
    <aside class="app-side">
      <h1 class="app-title">野外路线图册</h1>
      <nav class="nav-list">
        <RouterLink v-for="item in navItems" :key="item.path" :to="item.path" class="nav-item">
          {{ item.label }}
        </RouterLink>
      </nav>
    </aside>
    <main class="app-main">
      <header class="app-head">
        <span class="head-desc">地质勘探队记录野外路线，沿观察剖面核对点位与区段分布。</span>
      </header>
      <RouterView :key="$route.path" />
    </main>
  </div>
</template>

<script setup lang="ts">
const navItems = [{ label: "运营概览", path: "/" }, { label: "观察站台", path: "/station" }, { label: "穿越路线", path: "/traverse" }, { label: "入场记录", path: "/entry" }, { label: "气候观测", path: "/climate" }, { label: "地形记录", path: "/terrain" }, { label: "标本采集", path: "/specimen" }, { label: "工作笔记", path: "/memo" }, { label: "坐标记录", path: "/coordinate" }, { label: "影像索引", path: "/image" }, { label: "手绘剖面", path: "/drawing" }, { label: "化石记录", path: "/fossil" }, { label: "险情记录", path: "/risk" }, { label: "随队器材", path: "/equipment" }, { label: "草稿整理", path: "/draftnote" }, { label: "日志复核", path: "/auditlog" }, { label: "行程汇编", path: "/itinerary" }, { label: "交付记录", path: "/delivery" }, { label: "班次交接", path: "/relay" }]
</script>
