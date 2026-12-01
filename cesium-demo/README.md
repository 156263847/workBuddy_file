# 园区车辆监管 · Cesium 三维可视化 Demo

一个**零依赖、免 token、双击即跑**的 Cesium 演示，用于作品集与甲方演示。
覆盖数字孪生项目里最常被问到的三件事：**城市白模、车辆轨迹回放、电子围栏越界报警**。

---

## 一、怎么跑

**方式 A（最简单）**
双击 `index.html`，用 Chrome / Edge 打开即可。需要联网（Cesium 走 CDN）。

**方式 B（推荐，也是交付给客户的方式）**
```bash
cd cesium-demo
python -m http.server 8080
# 浏览器打开 http://localhost:8080
```
用本地服务而不是 `file://`，是为了后续接入本地瓦片 / 3D Tiles 时不踩跨域坑。

**操作**
- 鼠标左键拖拽旋转，滚轮缩放，右键平移
- 底部按钮：暂停 / 重置 / 1x-2x-4x 倍速
- 控制台可用 `__demo.flyTop()`、`__demo.flyNear()` 切换视角（录屏分镜用）

---

## 二、代码结构（对应甲方需求）

| 模块 | 代码位置 | 甲方原话 |
|---|---|---|
| 场景初始化 | `new C.Viewer` + `scene.globe.*` | “要科技感，不要 Google Earth 那种土味” |
| 城市白模 | `buildCity()` | “先做个园区模型看看效果” |
| 电子围栏 | `FENCE_RING` + `fenceEntity` | “车开出范围要报警” |
| 轨迹回放 | `catmullRom()` + `dense2D` | “要能看历史轨迹，不是只有当前点” |
| 车辆实体 | `CallbackProperty` 驱动 | “实时位置要跟着动，不能卡” |
| 越界判定 | `pointInPolygon()` 射线法 | “进出围栏都要有记录” |
| 告警联动 | `setFenceVisual()` + `log()` | “报警要在大屏上看得见” |

**关键设计说明（讲给甲方听的版本）**

1. **白模是程序化生成的，不是模型文件。** 真实项目里这里换成 3D Tiles / 倾斜摄影 / BIM 轻量化模型，接口不变。先用白模跑通业务逻辑，模型晚到不影响开发——这一点能救很多项目的工期。
2. **轨迹用 Catmull-Rom 插值，不是把 GPS 点直接连线。** 原始定位点间隔 3–10 秒，直接连线是折线，客户一眼看出“假”。采样到 32 点/段后是平滑曲线。
3. **车辆位置用 `CallbackProperty` 而不是每帧改 `entity.position`。** 后者每帧触发实体属性重建，实体一多就是灾难。
4. **围栏用射线法判定，不依赖三方库。** 六边形、凹多边形都能算，换成不规则园区不用改代码。
5. **状态机只在“状态翻转”时报警。** 不是每帧判断——否则一秒钟能刷出 60 条报警，日志直接废掉。

---

## 三、换成真实数据的三个开关

### 1. 换底图

当前用 Esri 影像（免 key、WGS84 对齐）。国内若访问慢，换成高德：

```js
viewer.imageryLayers.addImageryProvider(new C.UrlTemplateImageryProvider({
  url: 'https://webrd0{s}.is.autonavi.com/appmaptile?lang=zh_cn&size=1&scale=1&style=8&x={x}&y={y}&z={z}',
  subdomains: ['1', '2', '3', '4'],
  maximumLevel: 18
}));
```

> ⚠️ **高德是 GCJ-02 火星坐标，和 WGS84 差 300–600 米。** 白模和你的业务点位如果是 WGS84，会整体偏移。这不是 bug，是国内 GIS 项目最常见的坑之一——**能主动指出这一点，甲方技术负责人对你的评价会立刻不一样。**
> 正确做法：统一坐标系（建议全链路 CGCS2000 / WGS84），底图拿不到无偏移的卫星影像时，把业务数据做 WGS84→GCJ-02 纠偏后再上图。

### 2. 换 3D Tiles 模型

```js
var tileset = viewer.scene.primitives.add(
  await C.Cesium3DTileset.fromUrl('./data/campus/tileset.json', {
    maximumScreenSpaceError: 16,   // 16 是画质/性能平衡点，调到 8 更清晰但更卡
    skipLevelOfDetail: true,
    preferLeaves: true,
    cullWithChildrenBounds: true
  })
);
viewer.zoomTo(tileset);
```

倾斜摄影数据的常见问题与解法：
- **模型飘在海里** → 检查 `tileset.json` 的 `transform` 与建模时的坐标系，做一次整体位移校正
- **加载慢** → 先看 `tileset.root.geometricError`，通常是 LOD 层级不合理或切片的 `maximumScreenSpaceError` 设太大
- **内存爆** → 开 `skipLevelOfDetail` + `cullWithChildrenBounds`，并在切换视角时 `tileset.trimLoadedTiles()`

### 3. 换真实轨迹数据（接你的 Java 后端）

```js
// 后端走 WebSocket 推 {"lon":116.48,"lat":39.99,"ts":1762...}
var ws = new WebSocket('ws://localhost:8080/ws/track');
ws.onmessage = function (e) {
  var p = JSON.parse(e.data);
  trackBuffer.push([p.lon, p.lat]);
  if (trackBuffer.length > 5000) trackBuffer.shift();  // 内存护栏
};
```

后端侧建议（Java）：
- 轨迹点按 `时间 + 车辆ID` 建联合索引，查询走时间范围扫描，别用 `select *` 全表
- 高频点位做**抽稀**（Douglas-Peucker）再下发，前端渲染压力直接降一个量级
- 推送用 WebSocket + 心跳，别用轮询——甲方演示时最怕“数据延迟 5 秒”

---

## 四、性能优化清单（这是你真正能卖钱的部分）

按收益排序，也是客户卡顿时的排查顺序：

| # | 手段 | 收益 | 说明 |
|---|---|---|---|
| 1 | 实体改 Primitive | **10–50x** | 实体超过 2000 个必须换。`viewer.entities` 每帧都要走属性系统，`Primitive` 直接进批次 |
| 2 | `maximumScreenSpaceError` 调大 | 2–5x | 默认 2 太保守，16–32 肉眼几乎无差别 |
| 3 | 关闭 `depthTestAgainstTerrain` | 20–40% | 不需要贴地遮挡时必关 |
| 4 | `requestRenderMode: true` | 静态场景省 60%+ GPU | 画面不动就不渲染，大屏常驻场景必开 |
| 5 | 关闭不需要的 `shadows` / `fxaa` | 15–30% | 展厅机器性能够就留着，客户笔记本必关 |
| 6 | 瓦片 LOD 与裁剪参数 | 视数据而定 | `skipLevelOfDetail` + `preferLeaves` |
| 7 | 点位聚合 / 抽稀 | 视数据而定 | 5000 点以上先聚类再上图 |
| 8 | Web Worker 处理坐标转换 | 减少主线程掉帧 | 大批量 WGS84→屏幕坐标时用 |

**万级实体参考写法：**

```js
var instances = positions.map(function (pos, i) {
  return new C.GeometryInstance({
    geometry: new C.PointGeometry({
      position: pos,
      pixelSize: 8
    }),
    attributes: { color: C.ColorGeometryInstanceAttribute.fromColor(color) }
  });
});
scene.primitives.add(new C.PointPrimitive({
  geometryInstances: instances,
  appearance: new C.PerInstanceColorAppearance({ flat: true })
}));
```

---

## 五、升级成 Vue3 + Vite 工程（正式交付形态）

```bash
npm create vite@latest cesium-app -- --template vue
cd cesium-app
npm i cesium vite-plugin-cesium
```

```js
// vite.config.js
import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';
import cesium from 'vite-plugin-cesium';
export default defineConfig({ plugins: [vue(), cesium()] });
```

建议目录（按业务切，不按技术切）：

```
src/
├── cesium/
│   ├── viewer.js          # Viewer 单例，全局唯一
│   ├── layers.js          # 底图 / 影像 / 地形 管理
│   └── utils/coordinate.js # 坐标转换、纠偏
├── modules/
│   ├── city/              # 白模 / 3D Tiles
│   ├── track/             # 轨迹回放
│   ├── fence/             # 电子围栏
│   └── alarm/             # 报警
├── components/
│   └── Dashboard.vue      # 大屏 UI
└── stores/                # Pinia：车辆状态、报警队列
```

**三条工程红线：**
1. **Viewer 必须单例**，组件里 `inject` 拿，不要每个组件 `new Viewer`——内存泄漏的头号原因
2. **组件卸载必须 `viewer.entities.removeAll()` + 移除事件监听**，否则切路由三次就卡死
3. **大屏放 `transform: scale()` 适配，不要用 rem/vw**——1920×1080 设计稿在 4K 屏上最稳

---

## 六、90 秒录屏脚本（直接照着录）

| 时间 | 画面 | 旁白 / 字幕 |
|---|---|---|
| 0–8s | 相机斜俯冲入园区，白模逐渐显现 | “园区三维底座，程序化生成的建筑白模，可替换为 3D Tiles / 倾斜摄影” |
| 8–25s | 车辆沿轨迹行驶，标签跟随，地面垂线 | “车辆实时定位，Catmull-Rom 插值后的平滑轨迹，支持历史回放与倍速” |
| 25–40s | 车辆驶出围栏 → 围栏变红、顶部弹窗、右侧日志新增 | “电子围栏越界，500ms 内触发报警，围栏高亮、日志留痕” |
| 40–55s | 车辆返回，围栏恢复青色 | “回栏自动解除，全过程可追溯” |
| 55–70s | 切俯视全景 + 帧率显示 | “一万级实体保持 55 帧以上，Primitive 批次渲染” |
| 70–90s | 切近景，展示斜视效果 | “支持视角漫游、大屏适配、私有化离线部署” |

**录屏要点：**
- 用 OBS 录 1920×1080、60fps，别用手机拍屏
- 鼠标动线要慢，一次只做一个动作
- 片头 3 秒加一行标题字，比什么都不加专业一个档
- **视频控制在 90 秒内**，甲方没耐心看 5 分钟

---

## 七、拿去谈单时怎么说

见客户别讲技术栈，讲这四句：

1. “你现在这套系统卡，大概率是实体数量超过 2000 还在用 Entity，我能给你降到 1/10。”
2. “模型飘、对不上底图，是坐标系没统一，这个坑我踩过，三天能修。”
3. “内网部署、不能连外网的，我也能给你跑起来（离线瓦片 + 本地服务）。”
4. “先做 7 天 POC，只做你最难的那一块，跑通了再谈整包。”

报价锚点（2026 年行业人天单价）：**初级 800–1500 / 中级 1500–2800 / 高级 2800–5500**。
你按中级起步，**不要按初级报**——报低了甲方反而怀疑你搞不定。

---

## 八、免责与合规

- Demo 中的建筑为程序化生成的示意体块，不含任何真实测绘数据
- 商业项目涉及地理信息数据的，需甲方具备相应测绘资质，你作为软件技术分包方，合同措辞避免出现“测绘服务”
- 涉密 / 军工项目的数据不得带出内网，演示用脱敏数据
- 接单前确认主业劳动合同无竞业或禁止兼职条款
