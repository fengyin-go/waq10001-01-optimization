# 野外路线图册

地质勘探队记录野外路线，沿观察剖面核对点位与区段分布。

界面使用 Vue 3 + Vite + TypeScript。业务数据由
`frontend/src/data/` 下的本地数据层提供：首次打开用示例数据播种，之后的登记、筛选与状态流转
结果都持久化在浏览器 `localStorage` 里，刷新或重开浏览器都还在。dev server 已关掉自动打开页面，
启动后按终端打印的地址手工打开。

## 目录结构

```text
.
├── frontend/                 Vue 3 + Vite + TypeScript 前端（唯一运行单元）
│   ├── src/views/WorkbenchView.vue|tsx  全部模块共享工作台
│   ├── src/domain/           每个模块独立数据计算与状态逻辑
│   ├── src/api/local-service.ts   本地数据服务：列表、筛选、动作流转、导出
│   ├── src/data/             模块元数据 / 示例数据 / localStorage 持久化
│   └── vite.config.ts        dev server 配置（open: false，无 /api 代理）
├── .gitignore
└── docker-compose.yml
```

## 启动

```bash
cd frontend
npm ci
npm run dev
```

前端默认监听 `http://127.0.0.1:5173/`，dev server 不会自动打开浏览器，需要自己访问。

生产构建：

```bash
cd frontend
npm run build
```

## 业务模块

| 模块 | 目录 | 业务对象 | 主要字段 |
| --- | --- | --- | --- |
| 观察站台 | `station` | 观察站台 | 站台名称、所属区域、路径编号 |
| 穿越路线 | `traverse` | 穿越路线 | 起点编号、终点编号、路线长度 |
| 入场记录 | `entry` | 入场记录 | 入场时刻、勘探队员、对应站台 |
| 气候观测 | `climate` | 气候观测 | 温度读数、风速等级、观测时刻 |
| 地形记录 | `terrain` | 地形记录 | 地形类型、起伏程度、记录范围 |
| 标本采集 | `specimen` | 标本采集 | 标本编号、采集深度、采集方法 |
| 工作笔记 | `memo` | 工作笔记 | 记录地点、记述主题、记录人员 |
| 坐标记录 | `coordinate` | 坐标记录 | 记录时刻、经度值、纬度值 |
| 影像索引 | `image` | 影像索引 | 拍摄对象、拍摄时刻、来源设备 |
| 手绘剖面 | `drawing` | 手绘剖面 | 剖面名称、绘制范围、绘制时刻 |
| 化石记录 | `fossil` | 化石记录 | 化石名称、产出层位、保存状态 |
| 险情记录 | `risk` | 险情记录 | 险情类型、影响范围、发现时刻 |
| 随队器材 | `equipment` | 随队器材 | 器材编号、校准时刻、电量记录 |
| 草稿整理 | `draftnote` | 草稿整理 | 草稿标题、修改时刻、关联站台 |
| 日志复核 | `auditlog` | 日志复核 | 记录编号、复核人员、修订说明 |
| 行程汇编 | `itinerary` | 行程汇编 | 行程名称、覆盖日期、汇编人员 |
| 交付记录 | `delivery` | 交付记录 | 交付内容、接收人员、交付时刻 |
| 班次交接 | `relay` | 班次交接 | 出发队员、接替队员、交接地点 |

## 约定

- 所有模块共享 `frontend/src/views/WorkbenchView.vue|tsx`，读写统一走
  `frontend/src/api/local-service.ts`。
- 字段、状态、动作与流转目标集中在 `frontend/src/data/modules.ts`；示例数据在
  `frontend/src/data/seed.ts`。
- 状态流转由 `local-service.ts` 统一落盘，模块级字段校验和动作规则在
  `frontend/src/domain/<模块>.ts`，共享页面不写业务判断。
- 想回到初始数据：清掉浏览器里 `field-atlas:entries` 这一项，或调用 `resetModule(模块)`。
