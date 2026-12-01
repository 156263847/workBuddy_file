# cesium-vue-ts-app

Vue 3 + TypeScript + Vite + Cesium 三维可视化底座，带一个 Cesium 示例演示管理平台（P0~P3）和 67 个 wmcs-com 示例源码存档。开箱即跑的完整闭环：

```text
白模底图 → 轨迹回放 → 电子围栏 → 越界报警 → HUD 面板 → 建筑拾取弹窗
```

设计思路与扩展路线见 [`docs/项目构思.md`](docs/项目构思.md)，示例平台的构思见 [`docs/示例演示管理.md`](docs/示例演示管理.md)。

---

## 快速开始

```bash
npm install
npm run dev        # http://localhost:5174
npm run typecheck  # vue-tsc --noEmit
npm run build      # 产物在 dist/
```

打开后默认进入 **示例中心**（`/gallery`）：按分组浏览、搜索、点卡片打开示例。`/references` 是 67 个 wmcs-com 示例的源码库，`/graph` 是能力图谱，`/ops` 是运维视图（版本矩阵/健康检查/访问热度）；`/scene` 为原有完整场景入口。示例页右侧还可保存/加载/分享场景。

已验证环境：Node 22.22 / npm 10.9 / Vite 5.4 / Cesium 1.147 / Vue 3.5 / TypeScript 5.6。

---

## 目录结构

```text
src/
├─ main.ts / App.vue        # 入口（装 Pinia + Router）/ 路由出口
├─ router/index.ts          # /gallery · /examples/:slug · /references · /graph · /ops · /scene
├─ runtime.ts               # 非响应式三维句柄（Viewer / 选中记录）
├─ types/                   # 全局共享类型
├─ config/scene.ts          # 唯一可调参数入口
├─ utils/color.ts           # 强调色 → 整套主题令牌
├─ cesium/                  # Viewer 单例、底图、坐标几何
├─ modules/                 # 业务模块：cityBase / fence / track / picker / alarm
├─ stores/                  # Pinia：sim / theme / ui / alarm / building
├─ components/              # MapView / HudPanel / AlarmLog / BuildingPopup
├─ examples/
│  ├─ registry.ts           # 示例注册表（分组 / 元数据 / 搜索）
│  ├─ codeCatalog.ts        # 分步代码片段目录
│  ├─ debug.ts              # 参数调试台 schema 注册
│  ├─ scene.ts              # WmcsSceneData 同构快照 / 存储 / 分享
│  ├─ telemetry.ts          # 访问与健康埋点
│  ├─ components/           # 门户 / 承载页 / 源码库 / 图谱 / 运维 / 完整场景
│  ├─ views/                # 8 个可运行示例（按 slug 动态加载）
│  ├─ legacy/               # 67 个 wmcs-com 示例源码存档（不参与编译）
│  └─ legacyCatalog.ts      # 源码库目录（脚本自动生成）
├─ scripts/                 # generate-legacy-catalog.mjs
└─ styles/global.css        # CSS 变量与通用 HUD 样式
```

---

## 四条约定

1. **Viewer 单例**：全应用只有一个 `Viewer`；组件卸载只销毁自己创建的模块。
2. **模块 = 工厂 + `destroy()`**：`SceneModule` 接口强制每个模块自带清理逻辑，禁止 `entities.removeAll()`。
3. **三维对象不进 Pinia**：`Viewer` / `Entity` / `Cartesian3` 放 `runtime.ts`；Pinia 只存可序列化状态。
4. **高频指标节流**：FPS、进度、实体数 500ms 采样一次写 store。

---

## 交互说明

- 鼠标点击建筑 → 弹出信息卡，弹窗每帧跟随建筑投影位置。
- 左下 HUD：播放 / 暂停、倍速、主题色、图层显隐、面板折叠。
- 右下报警日志：车辆越出围栏时状态边沿触发一次，1.5s 冷却，不会刷屏。
- 主题色切换会同时更新 CSS 变量与 Cesium 材质并持久化；报警红不参与换色。

---

## 下一步

- 接 OSM 真实轮廓 / 3D Tiles（替换 `cityBase.build()`，其他模块零改动）。
- 接 Java WebSocket 实时轨迹（替换本地仿真时钟）。
- 大屏适配：`transform: scale()` 等比缩放，不要混用 rem/vw。
- 离线部署：Cesium 静态资源已由 `vite-plugin-cesium` 处理，影像换本地瓦片服务即可。

完整构思见 [`docs/项目构思.md`](docs/项目构思.md)。
