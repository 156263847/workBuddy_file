/**
 * 源码库目录（自动生成，请勿手改）
 * 生成命令：node scripts/generate-legacy-catalog.mjs
 * 数据来源：src/examples/legacy/（wmcs-com playground 示例存档）
 */

export interface LegacyCategory {
  slug: string
  title: string
  description: string
}

export interface LegacyEntry {
  id: string
  name: string
  title: string
  category: string
  file: string
  summary: string
  dependencies: string[]
  localImports: string[]
  portable: boolean
  internalAddress: boolean
  lines: number
  bytes: number
}

export const LEGACY_CATEGORIES: LegacyCategory[] = [
  {
    "slug": "component",
    "title": "基础组件",
    "description": "@wmcs/component 相关示例"
  },
  {
    "slug": "chart",
    "title": "数据图表",
    "description": "@wmcs/chart 相关示例"
  },
  {
    "slug": "cesium",
    "title": "三维地图",
    "description": "@wmcs/cesium 相关示例"
  }
]

export const LEGACY_DEPENDENCIES: string[] = [
  "@wmcs/cesium",
  "@wmcs/chart",
  "@wmcs/component",
  "cesium",
  "vue"
]

export const LEGACY_ENTRIES: LegacyEntry[] = [
  {
    "id": "component:ai-assistant",
    "name": "AiAssistant",
    "title": "Ai Assistant",
    "category": "component",
    "file": "./legacy/component/AiAssistantExample.vue",
    "summary": "自登录：按 wmcs-engine 的方式调业务网关 /auth/sys/auth/login 拿 token。",
    "dependencies": [
      "@wmcs/component",
      "vue"
    ],
    "localImports": [
      "../../composables/useAuthToken",
      "../../config/ai"
    ],
    "portable": false,
    "internalAddress": false,
    "lines": 346,
    "bytes": 11012
  },
  {
    "id": "component:ai-chat",
    "name": "AiChat",
    "title": "Ai Chat",
    "category": "component",
    "file": "./legacy/component/AiChatExample.vue",
    "summary": "完整 AI 聊天窗口示例：直接渲染组件库的 WmcsAiChat。",
    "dependencies": [
      "@wmcs/component",
      "vue"
    ],
    "localImports": [
      "../../config/ai"
    ],
    "portable": false,
    "internalAddress": false,
    "lines": 115,
    "bytes": 3188
  },
  {
    "id": "component:ai-chat-popup",
    "name": "AiChatPopup",
    "title": "Ai Chat Popup",
    "category": "component",
    "file": "./legacy/component/AiChatPopupExample.vue",
    "summary": "AI 对话弹窗示例：右下角挂载 WmcsAiChatPopup，页面下方是「AI 返回数据输出区」。",
    "dependencies": [
      "@wmcs/component",
      "vue"
    ],
    "localImports": [
      "../../config/ai"
    ],
    "portable": false,
    "internalAddress": false,
    "lines": 686,
    "bytes": 26327
  },
  {
    "id": "component:dialog",
    "name": "Dialog",
    "title": "Dialog",
    "category": "component",
    "file": "./legacy/component/DialogExample.vue",
    "summary": "关闭拦截：调用 done() 才真正关闭。",
    "dependencies": [
      "@wmcs/component",
      "vue"
    ],
    "localImports": [],
    "portable": false,
    "internalAddress": false,
    "lines": 303,
    "bytes": 9565
  },
  {
    "id": "component:panel",
    "name": "Panel",
    "title": "Panel",
    "category": "component",
    "file": "./legacy/component/PanelExample.vue",
    "summary": "模拟业务数据刷新，并在组件卸载时保证定时器被释放。",
    "dependencies": [
      "@wmcs/component",
      "vue"
    ],
    "localImports": [],
    "portable": false,
    "internalAddress": false,
    "lines": 95,
    "bytes": 2556
  },
  {
    "id": "chart:cloud-height-chart",
    "name": "CloudHeightChart",
    "title": "Cloud Height Chart",
    "category": "chart",
    "file": "./legacy/chart/CloudHeightChartExample.vue",
    "summary": "",
    "dependencies": [
      "@wmcs/chart"
    ],
    "localImports": [
      "../../../../../../../packages/wmcs-chart/today/云高仪/test.json"
    ],
    "portable": false,
    "internalAddress": false,
    "lines": 27,
    "bytes": 608
  },
  {
    "id": "chart:cloud-radiometer-fusion",
    "name": "CloudRadiometerFusion",
    "title": "Cloud Radiometer Fusion",
    "category": "chart",
    "file": "./legacy/chart/CloudRadiometerFusionExample.vue",
    "summary": "",
    "dependencies": [
      "@wmcs/chart",
      "vue"
    ],
    "localImports": [
      "../../assets/cloudRadarData.json?url",
      "../../assets/radiometerData.json?url",
      "../../utils/cloudRadiometerFusion"
    ],
    "portable": false,
    "internalAddress": false,
    "lines": 292,
    "bytes": 8617
  },
  {
    "id": "chart:dvd2-chart",
    "name": "Dvd2Chart",
    "title": "Dvd2 Chart",
    "category": "chart",
    "file": "./legacy/chart/Dvd2ChartExample.vue",
    "summary": "",
    "dependencies": [
      "@wmcs/chart"
    ],
    "localImports": [
      "../../../../../../../packages/wmcs-chart/today/二维成像降水粒子谱仪（雨滴谱）/test产品数据.json"
    ],
    "portable": false,
    "internalAddress": false,
    "lines": 37,
    "bytes": 1806
  },
  {
    "id": "chart:dvd2-panel-chart",
    "name": "Dvd2PanelChart",
    "title": "Dvd2 Panel Chart",
    "category": "chart",
    "file": "./legacy/chart/Dvd2PanelChartExample.vue",
    "summary": "",
    "dependencies": [
      "@wmcs/chart"
    ],
    "localImports": [],
    "portable": false,
    "internalAddress": false,
    "lines": 23,
    "bytes": 684
  },
  {
    "id": "chart:dvd2-pu-chart",
    "name": "Dvd2PuChart",
    "title": "Dvd2 Pu Chart",
    "category": "chart",
    "file": "./legacy/chart/Dvd2PuChartExample.vue",
    "summary": "",
    "dependencies": [
      "@wmcs/chart"
    ],
    "localImports": [
      "../../../../../../../packages/wmcs-chart/today/二维成像降水粒子谱仪（雨滴谱）/test粒子谱数据.json"
    ],
    "portable": false,
    "internalAddress": false,
    "lines": 30,
    "bytes": 1771
  },
  {
    "id": "chart:gnss-water-vapor-station",
    "name": "GnssWaterVaporStation",
    "title": "Gnss Water Vapor Station",
    "category": "chart",
    "file": "./legacy/chart/GnssWaterVaporStationExample.vue",
    "summary": "",
    "dependencies": [
      "@wmcs/chart"
    ],
    "localImports": [
      "../../../../../../../packages/wmcs-chart/today/GNSS水汽站/test.json"
    ],
    "portable": false,
    "internalAddress": false,
    "lines": 64,
    "bytes": 1689
  },
  {
    "id": "chart:hail-correlation-chart",
    "name": "HailCorrelationChart",
    "title": "Hail Correlation Chart",
    "category": "chart",
    "file": "./legacy/chart/HailCorrelationChartExample.vue",
    "summary": "",
    "dependencies": [
      "@wmcs/chart"
    ],
    "localImports": [
      "../../../../../../../packages/wmcs-chart/today/雹谱仪/test.json"
    ],
    "portable": false,
    "internalAddress": false,
    "lines": 65,
    "bytes": 1618
  },
  {
    "id": "chart:micro-rain-radar-chart",
    "name": "MicroRainRadarChart",
    "title": "Micro Rain Radar Chart",
    "category": "chart",
    "file": "./legacy/chart/MicroRainRadarChartExample.vue",
    "summary": "",
    "dependencies": [
      "@wmcs/chart",
      "vue"
    ],
    "localImports": [
      "../../../../../../../packages/wmcs-chart/today/微雨雷达/标量廓线数据.json?url",
      "../../../../../../../packages/wmcs-chart/today/微雨雷达/谱数据.json?url"
    ],
    "portable": false,
    "internalAddress": false,
    "lines": 25,
    "bytes": 4090
  },
  {
    "id": "chart:mode-profile-charts",
    "name": "ModeProfileCharts",
    "title": "Mode Profile Charts",
    "category": "chart",
    "file": "./legacy/chart/ModeProfileChartsExample.vue",
    "summary": "",
    "dependencies": [
      "@wmcs/chart",
      "vue"
    ],
    "localImports": [],
    "portable": false,
    "internalAddress": false,
    "lines": 193,
    "bytes": 5787
  },
  {
    "id": "chart:profile-charts",
    "name": "ProfileCharts",
    "title": "Profile Charts",
    "category": "chart",
    "file": "./legacy/chart/ProfileChartsExample.vue",
    "summary": "通过门面 update 验证统一更新生命周期。",
    "dependencies": [
      "@wmcs/chart",
      "vue"
    ],
    "localImports": [],
    "portable": false,
    "internalAddress": false,
    "lines": 150,
    "bytes": 4101
  },
  {
    "id": "chart:satellite-space-profile-chart",
    "name": "SatelliteSpaceProfileChart",
    "title": "Satellite Space Profile Chart",
    "category": "chart",
    "file": "./legacy/chart/SatelliteSpaceProfileChartExample.vue",
    "summary": "更新原实例的数据，用于验证组件 update 生命周期。",
    "dependencies": [
      "@wmcs/chart",
      "vue"
    ],
    "localImports": [],
    "portable": false,
    "internalAddress": false,
    "lines": 72,
    "bytes": 2674
  },
  {
    "id": "chart:wind-barb-chart",
    "name": "WindBarbChart",
    "title": "Wind Barb Chart",
    "category": "chart",
    "file": "./legacy/chart/WindBarbChartExample.vue",
    "summary": "<section class=\"wind-barb-page__summary\" aria-label=\"数据摘要\">",
    "dependencies": [
      "@wmcs/chart",
      "vue"
    ],
    "localImports": [
      "../../assets/wind-1203.json"
    ],
    "portable": false,
    "internalAddress": false,
    "lines": 183,
    "bytes": 5812
  },
  {
    "id": "chart:wind-profiler-chart",
    "name": "WindProfilerChart",
    "title": "Wind Profiler Chart",
    "category": "chart",
    "file": "./legacy/chart/WindProfilerChartExample.vue",
    "summary": "",
    "dependencies": [
      "@wmcs/chart",
      "vue"
    ],
    "localImports": [
      "../../../../../../../packages/wmcs-chart/today/风廓线数据/test.json"
    ],
    "portable": false,
    "internalAddress": false,
    "lines": 139,
    "bytes": 4036
  },
  {
    "id": "chart:yun-radar-time-height",
    "name": "YunRadarTimeHeight",
    "title": "Yun Radar Time Height",
    "category": "chart",
    "file": "./legacy/chart/YunRadarTimeHeightExample.vue",
    "summary": "外部控制：当前展示要素。",
    "dependencies": [
      "@wmcs/chart",
      "vue"
    ],
    "localImports": [
      "../../assets/yunRadar.json?url"
    ],
    "portable": false,
    "internalAddress": false,
    "lines": 336,
    "bytes": 11117
  },
  {
    "id": "cesium:auto-station-layer",
    "name": "AutoStationLayer",
    "title": "Auto Station Layer",
    "category": "cesium",
    "file": "./legacy/cesium/AutoStationLayerExample.vue",
    "summary": "直接调用本地 JSON（src/assets/data/json/rainfall-stations.json），数值过滤参数由外部传入。",
    "dependencies": [
      "@wmcs/cesium",
      "cesium",
      "vue"
    ],
    "localImports": [],
    "portable": false,
    "internalAddress": false,
    "lines": 554,
    "bytes": 17410
  },
  {
    "id": "cesium:basic-panel",
    "name": "BasicPanel",
    "title": "Basic Panel",
    "category": "cesium",
    "file": "./legacy/cesium/BasicPanelExample.vue",
    "summary": "",
    "dependencies": [
      "@wmcs/cesium",
      "cesium",
      "vue"
    ],
    "localImports": [],
    "portable": false,
    "internalAddress": false,
    "lines": 248,
    "bytes": 12593
  },
  {
    "id": "cesium:beidou-grid3-d",
    "name": "BeidouGrid3D",
    "title": "Beidou Grid3 D",
    "category": "cesium",
    "file": "./legacy/cesium/BeidouGrid3DExample.vue",
    "summary": "北京市行政范围（矩形包围盒，约 115.42°E~117.50°E，39.43°N~41.05°N）。",
    "dependencies": [
      "@wmcs/cesium",
      "cesium",
      "vue"
    ],
    "localImports": [],
    "portable": false,
    "internalAddress": false,
    "lines": 1643,
    "bytes": 58300
  },
  {
    "id": "cesium:cesium-integration",
    "name": "CesiumIntegration",
    "title": "Cesium Integration",
    "category": "cesium",
    "file": "./legacy/cesium/CesiumIntegrationView.vue",
    "summary": "常用蒙版预设色，快速切换演示。",
    "dependencies": [
      "@wmcs/cesium",
      "vue"
    ],
    "localImports": [
      "../../config/regionTestData"
    ],
    "portable": false,
    "internalAddress": false,
    "lines": 304,
    "bytes": 9951
  },
  {
    "id": "cesium:cloud-layer",
    "name": "CloudLayer",
    "title": "Cloud Layer",
    "category": "cesium",
    "file": "./legacy/cesium/CloudLayerExample.vue",
    "summary": "",
    "dependencies": [
      "@wmcs/cesium",
      "cesium",
      "vue"
    ],
    "localImports": [],
    "portable": false,
    "internalAddress": false,
    "lines": 321,
    "bytes": 9719
  },
  {
    "id": "cesium:cloud-volume",
    "name": "CloudVolume",
    "title": "Cloud Volume",
    "category": "cesium",
    "file": "./legacy/cesium/CloudVolumeExample.vue",
    "summary": "按数据源取景：雷达整区俯瞰可见；合成云较碎，切到贴近云层的平视取景看体积。",
    "dependencies": [
      "@wmcs/cesium",
      "cesium",
      "vue"
    ],
    "localImports": [
      "./cloud-volume-sample.json",
      "./cloud-volume-synthetic.json"
    ],
    "portable": false,
    "internalAddress": false,
    "lines": 425,
    "bytes": 14840
  },
  {
    "id": "cesium:context-menu",
    "name": "ContextMenu",
    "title": "Context Menu",
    "category": "cesium",
    "file": "./legacy/cesium/ContextMenuExample.vue",
    "summary": "/*.{geojson,json}', {",
    "dependencies": [
      "@wmcs/cesium",
      "cesium",
      "vue"
    ],
    "localImports": [],
    "portable": false,
    "internalAddress": false,
    "lines": 232,
    "bytes": 9627
  },
  {
    "id": "cesium:contour-imagery",
    "name": "ContourImagery",
    "title": "Contour Imagery",
    "category": "cesium",
    "file": "./legacy/cesium/ContourImageryExample.vue",
    "summary": "叠加的风羽（影像瓦片）——与等值面同一套金字塔，只是叠在它上面一层",
    "dependencies": [
      "@wmcs/cesium",
      "cesium",
      "vue"
    ],
    "localImports": [],
    "portable": false,
    "internalAddress": false,
    "lines": 438,
    "bytes": 15856
  },
  {
    "id": "cesium:dig-box",
    "name": "DigBox",
    "title": "Dig Box",
    "category": "cesium",
    "file": "./legacy/cesium/DigBoxExample.vue",
    "summary": "",
    "dependencies": [
      "@wmcs/cesium",
      "cesium",
      "vue"
    ],
    "localImports": [],
    "portable": false,
    "internalAddress": false,
    "lines": 94,
    "bytes": 4548
  },
  {
    "id": "cesium:district-showcase",
    "name": "DistrictShowcase",
    "title": "District Showcase",
    "category": "cesium",
    "file": "./legacy/cesium/DistrictShowcaseExample.vue",
    "summary": "内网地形不可达时回退到椭球，保证展示主体和交互仍可正常使用。",
    "dependencies": [
      "@wmcs/cesium",
      "cesium",
      "vue"
    ],
    "localImports": [
      "../../config/cesiumResources"
    ],
    "portable": false,
    "internalAddress": false,
    "lines": 601,
    "bytes": 17300
  },
  {
    "id": "cesium:div-indicator",
    "name": "DivIndicator",
    "title": "Div Indicator",
    "category": "cesium",
    "file": "./legacy/cesium/DivIndicatorExample.vue",
    "summary": "",
    "dependencies": [
      "@wmcs/cesium",
      "cesium",
      "vue"
    ],
    "localImports": [],
    "portable": false,
    "internalAddress": false,
    "lines": 112,
    "bytes": 4803
  },
  {
    "id": "cesium:draggable-pointer",
    "name": "DraggablePointer",
    "title": "Draggable Pointer",
    "category": "cesium",
    "file": "./legacy/cesium/DraggablePointerExample.vue",
    "summary": "",
    "dependencies": [
      "@wmcs/cesium",
      "cesium",
      "vue"
    ],
    "localImports": [],
    "portable": false,
    "internalAddress": false,
    "lines": 231,
    "bytes": 7367
  },
  {
    "id": "cesium:echarts-lines-layer",
    "name": "EchartsLinesLayer",
    "title": "Echarts Lines Layer",
    "category": "cesium",
    "file": "./legacy/cesium/EchartsLinesLayerExample.vue",
    "summary": "",
    "dependencies": [
      "@wmcs/cesium",
      "cesium",
      "vue"
    ],
    "localImports": [],
    "portable": false,
    "internalAddress": false,
    "lines": 111,
    "bytes": 4946
  },
  {
    "id": "cesium:echarts-pie-layer",
    "name": "EchartsPieLayer",
    "title": "Echarts Pie Layer",
    "category": "cesium",
    "file": "./legacy/cesium/EchartsPieLayerExample.vue",
    "summary": "",
    "dependencies": [
      "@wmcs/cesium",
      "cesium",
      "vue"
    ],
    "localImports": [],
    "portable": false,
    "internalAddress": false,
    "lines": 164,
    "bytes": 7032
  },
  {
    "id": "cesium:eight-shape",
    "name": "EightShape",
    "title": "Eight Shape",
    "category": "cesium",
    "file": "./legacy/cesium/EightShapeExample.vue",
    "summary": "",
    "dependencies": [
      "@wmcs/cesium",
      "cesium",
      "vue"
    ],
    "localImports": [],
    "portable": false,
    "internalAddress": false,
    "lines": 331,
    "bytes": 9993
  },
  {
    "id": "cesium:flight-animation",
    "name": "FlightAnimation",
    "title": "Flight Animation",
    "category": "cesium",
    "file": "./legacy/cesium/FlightAnimationExample.vue",
    "summary": "",
    "dependencies": [
      "@wmcs/cesium",
      "cesium",
      "vue"
    ],
    "localImports": [],
    "portable": false,
    "internalAddress": false,
    "lines": 423,
    "bytes": 10290
  },
  {
    "id": "cesium:geo-json-mask",
    "name": "GeoJsonMask",
    "title": "Geo Json Mask",
    "category": "cesium",
    "file": "./legacy/cesium/GeoJsonMaskExample.vue",
    "summary": "",
    "dependencies": [
      "@wmcs/cesium",
      "vue"
    ],
    "localImports": [
      "../../config/regionTestData"
    ],
    "portable": false,
    "internalAddress": false,
    "lines": 178,
    "bytes": 5649
  },
  {
    "id": "cesium:geographic-grid-imagery-provider",
    "name": "GeographicGridImageryProvider",
    "title": "Geographic Grid Imagery Provider",
    "category": "cesium",
    "file": "./legacy/cesium/GeographicGridImageryProviderExample.vue",
    "summary": "按相机高度选择当前九级级别（目标屏幕线间距 ~24px）：",
    "dependencies": [
      "@wmcs/cesium",
      "cesium",
      "vue"
    ],
    "localImports": [],
    "portable": false,
    "internalAddress": false,
    "lines": 166,
    "bytes": 5834
  },
  {
    "id": "cesium:grid3-d-layer",
    "name": "Grid3DLayer",
    "title": "Grid3 D Layer",
    "category": "cesium",
    "file": "./legacy/cesium/Grid3DLayerExample.vue",
    "summary": "",
    "dependencies": [
      "@wmcs/cesium",
      "cesium",
      "vue"
    ],
    "localImports": [],
    "portable": false,
    "internalAddress": false,
    "lines": 358,
    "bytes": 10602
  },
  {
    "id": "cesium:grid-instance",
    "name": "GridInstance",
    "title": "Grid Instance",
    "category": "cesium",
    "file": "./legacy/cesium/GridInstanceExample.vue",
    "summary": "LOD 级别配置（相机距地面高度 → 九级级别）已内置 SDK：DEFAULT_BEIDOU_GRID_LEVEL_RANGES。",
    "dependencies": [
      "@wmcs/cesium",
      "cesium",
      "vue"
    ],
    "localImports": [],
    "portable": false,
    "internalAddress": false,
    "lines": 373,
    "bytes": 11477
  },
  {
    "id": "cesium:grid-integration",
    "name": "GridIntegration",
    "title": "Grid Integration",
    "category": "cesium",
    "file": "./legacy/cesium/GridIntegrationView.vue",
    "summary": "网格图层集成测试：GroundGridLayer（九级贴地网格）与",
    "dependencies": [
      "@wmcs/cesium",
      "cesium",
      "vue"
    ],
    "localImports": [],
    "portable": false,
    "internalAddress": false,
    "lines": 1323,
    "bytes": 51353
  },
  {
    "id": "cesium:grid-query",
    "name": "GridQuery",
    "title": "Grid Query",
    "category": "cesium",
    "file": "./legacy/cesium/GridQueryView.vue",
    "summary": "GridQuery 集成测试：生成多条模拟飞行轨迹，按“轨迹 + 相机高度九级级别”只渲染轨迹经过的",
    "dependencies": [
      "@wmcs/cesium",
      "cesium",
      "vue"
    ],
    "localImports": [],
    "portable": false,
    "internalAddress": false,
    "lines": 2179,
    "bytes": 81192
  },
  {
    "id": "cesium:ground-grid-layer",
    "name": "GroundGridLayer",
    "title": "Ground Grid Layer",
    "category": "cesium",
    "file": "./legacy/cesium/GroundGridLayerExample.vue",
    "summary": "构造期固定配置变化后重建图层：销毁旧图层并按当前全部配置重新创建。",
    "dependencies": [
      "@wmcs/cesium",
      "cesium",
      "vue"
    ],
    "localImports": [],
    "portable": false,
    "internalAddress": false,
    "lines": 1132,
    "bytes": 34504
  },
  {
    "id": "cesium:ground-work",
    "name": "GroundWork",
    "title": "Ground Work",
    "category": "cesium",
    "file": "./legacy/cesium/GroundWorkExample.vue",
    "summary": "",
    "dependencies": [
      "@wmcs/cesium",
      "cesium",
      "vue"
    ],
    "localImports": [],
    "portable": false,
    "internalAddress": false,
    "lines": 641,
    "bytes": 17999
  },
  {
    "id": "cesium:hemisphere-radar",
    "name": "HemisphereRadar",
    "title": "Hemisphere Radar",
    "category": "cesium",
    "file": "./legacy/cesium/HemisphereRadarExample.vue",
    "summary": "",
    "dependencies": [
      "@wmcs/cesium",
      "cesium",
      "vue"
    ],
    "localImports": [],
    "portable": false,
    "internalAddress": false,
    "lines": 509,
    "bytes": 15315
  },
  {
    "id": "cesium:light-cone",
    "name": "LightCone",
    "title": "Light Cone",
    "category": "cesium",
    "file": "./legacy/cesium/LightConeExample.vue",
    "summary": "",
    "dependencies": [
      "@wmcs/cesium",
      "cesium",
      "vue"
    ],
    "localImports": [],
    "portable": false,
    "internalAddress": false,
    "lines": 658,
    "bytes": 22313
  },
  {
    "id": "cesium:lightning-layer",
    "name": "LightningLayer",
    "title": "Lightning Layer",
    "category": "cesium",
    "file": "./legacy/cesium/LightningLayerExample.vue",
    "summary": "",
    "dependencies": [
      "@wmcs/cesium",
      "cesium",
      "vue"
    ],
    "localImports": [],
    "portable": false,
    "internalAddress": false,
    "lines": 350,
    "bytes": 16310
  },
  {
    "id": "cesium:mask-layer",
    "name": "MaskLayer",
    "title": "Mask Layer",
    "category": "cesium",
    "file": "./legacy/cesium/MaskLayerExample.vue",
    "summary": "",
    "dependencies": [
      "@wmcs/cesium",
      "vue"
    ],
    "localImports": [],
    "portable": false,
    "internalAddress": false,
    "lines": 111,
    "bytes": 2740
  },
  {
    "id": "cesium:mask-layer-region",
    "name": "MaskLayerRegion",
    "title": "Mask Layer Region",
    "category": "cesium",
    "file": "./legacy/cesium/MaskLayerRegionExample.vue",
    "summary": "当前选中的例外区域数据。",
    "dependencies": [
      "@wmcs/cesium",
      "vue"
    ],
    "localImports": [],
    "portable": false,
    "internalAddress": false,
    "lines": 231,
    "bytes": 7194
  },
  {
    "id": "cesium:model-layer",
    "name": "ModelLayer",
    "title": "Model Layer",
    "category": "cesium",
    "file": "./legacy/cesium/ModelLayerExample.vue",
    "summary": "快速开始中的三维模型示例。",
    "dependencies": [],
    "localImports": [
      "../../../integration/ModelLayer.vue"
    ],
    "portable": false,
    "internalAddress": false,
    "lines": 14,
    "bytes": 409
  },
  {
    "id": "cesium:operation-point-layer",
    "name": "OperationPointLayer",
    "title": "Operation Point Layer",
    "category": "cesium",
    "file": "./legacy/cesium/OperationPointLayerExample.vue",
    "summary": "",
    "dependencies": [
      "@wmcs/cesium",
      "cesium",
      "vue"
    ],
    "localImports": [],
    "portable": false,
    "internalAddress": false,
    "lines": 63,
    "bytes": 1651
  },
  {
    "id": "cesium:particle-rain-layer",
    "name": "ParticleRainLayer",
    "title": "Particle Rain Layer",
    "category": "cesium",
    "file": "./legacy/cesium/ParticleRainLayerExample.vue",
    "summary": "",
    "dependencies": [
      "@wmcs/cesium",
      "cesium",
      "vue"
    ],
    "localImports": [],
    "portable": false,
    "internalAddress": false,
    "lines": 312,
    "bytes": 14183
  },
  {
    "id": "cesium:particle-snow-layer",
    "name": "ParticleSnowLayer",
    "title": "Particle Snow Layer",
    "category": "cesium",
    "file": "./legacy/cesium/ParticleSnowLayerExample.vue",
    "summary": "",
    "dependencies": [
      "@wmcs/cesium",
      "cesium",
      "vue"
    ],
    "localImports": [],
    "portable": false,
    "internalAddress": false,
    "lines": 329,
    "bytes": 15207
  },
  {
    "id": "cesium:plot",
    "name": "Plot",
    "title": "Plot",
    "category": "cesium",
    "file": "./legacy/cesium/PlotExample.vue",
    "summary": "",
    "dependencies": [
      "@wmcs/cesium",
      "cesium",
      "vue"
    ],
    "localImports": [],
    "portable": false,
    "internalAddress": false,
    "lines": 172,
    "bytes": 4792
  },
  {
    "id": "cesium:post-process-fog-layer",
    "name": "PostProcessFogLayer",
    "title": "Post Process Fog Layer",
    "category": "cesium",
    "file": "./legacy/cesium/PostProcessFogLayerExample.vue",
    "summary": "",
    "dependencies": [
      "@wmcs/cesium",
      "cesium",
      "vue"
    ],
    "localImports": [],
    "portable": false,
    "internalAddress": false,
    "lines": 170,
    "bytes": 7733
  },
  {
    "id": "cesium:quadtree-primitive",
    "name": "QuadtreePrimitive",
    "title": "Quadtree Primitive",
    "category": "cesium",
    "file": "./legacy/cesium/QuadtreePrimitiveExample.vue",
    "summary": "不同层级瓦片的边框颜色，直观展示 LOD 细分效果。",
    "dependencies": [
      "@wmcs/cesium",
      "cesium",
      "vue"
    ],
    "localImports": [],
    "portable": false,
    "internalAddress": false,
    "lines": 128,
    "bytes": 4453
  },
  {
    "id": "cesium:radar-layer",
    "name": "RadarLayer",
    "title": "Radar Layer",
    "category": "cesium",
    "file": "./legacy/cesium/RadarLayerExample.vue",
    "summary": "",
    "dependencies": [
      "@wmcs/cesium",
      "cesium",
      "vue"
    ],
    "localImports": [
      "./RMAPS_000000_Cr_0.5_20260802203900.bin?url",
      "./SATE_L1.bin?url",
      "./SATE_L2.bin?url",
      "./VIL.bin?url",
      "./Z_RADA_C_BABJ_20261017000016_P_DOR_ACHN_QREF_20261016_235400.bin?url"
    ],
    "portable": false,
    "internalAddress": false,
    "lines": 905,
    "bytes": 25998
  },
  {
    "id": "cesium:rain-layer",
    "name": "RainLayer",
    "title": "Rain Layer",
    "category": "cesium",
    "file": "./legacy/cesium/RainLayerExample.vue",
    "summary": "",
    "dependencies": [
      "@wmcs/cesium",
      "cesium",
      "vue"
    ],
    "localImports": [],
    "portable": false,
    "internalAddress": false,
    "lines": 139,
    "bytes": 5588
  },
  {
    "id": "cesium:region-layer",
    "name": "RegionLayer",
    "title": "Region Layer",
    "category": "cesium",
    "file": "./legacy/cesium/RegionLayerExample.vue",
    "summary": "",
    "dependencies": [
      "@wmcs/cesium",
      "vue"
    ],
    "localImports": [],
    "portable": false,
    "internalAddress": false,
    "lines": 281,
    "bytes": 9119
  },
  {
    "id": "cesium:safety-sector",
    "name": "SafetySector",
    "title": "Safety Sector",
    "category": "cesium",
    "file": "./legacy/cesium/SafetySectorExample.vue",
    "summary": "",
    "dependencies": [
      "@wmcs/cesium",
      "cesium",
      "vue"
    ],
    "localImports": [
      "./safetySectorDemoData"
    ],
    "portable": false,
    "internalAddress": false,
    "lines": 349,
    "bytes": 10822
  },
  {
    "id": "cesium:statistical-cylinder",
    "name": "StatisticalCylinder",
    "title": "Statistical Cylinder",
    "category": "cesium",
    "file": "./legacy/cesium/StatisticalCylinderExample.vue",
    "summary": "",
    "dependencies": [
      "@wmcs/cesium",
      "cesium",
      "vue"
    ],
    "localImports": [
      "../../../../../../../packages/wmcs-cesium/src/globe-layer/省界.json"
    ],
    "portable": false,
    "internalAddress": false,
    "lines": 169,
    "bytes": 6020
  },
  {
    "id": "cesium:tile-manager-integration",
    "name": "TileManagerIntegration",
    "title": "Tile Manager Integration",
    "category": "cesium",
    "file": "./legacy/cesium/TileManagerIntegrationView.vue",
    "summary": "TileManager 集成测试：瓦片调度 + Web Worker 异步生成 + 拾取/标签/高亮。",
    "dependencies": [
      "@wmcs/cesium",
      "cesium",
      "vue"
    ],
    "localImports": [],
    "portable": false,
    "internalAddress": false,
    "lines": 1206,
    "bytes": 44434
  },
  {
    "id": "cesium:warning-area-marker",
    "name": "WarningAreaMarker",
    "title": "Warning Area Marker",
    "category": "cesium",
    "file": "./legacy/cesium/WarningAreaMarkerExample.vue",
    "summary": "",
    "dependencies": [
      "@wmcs/cesium",
      "cesium",
      "vue"
    ],
    "localImports": [],
    "portable": false,
    "internalAddress": false,
    "lines": 213,
    "bytes": 7653
  },
  {
    "id": "cesium:weather-layer",
    "name": "WeatherLayer",
    "title": "Weather Layer",
    "category": "cesium",
    "file": "./legacy/cesium/WeatherLayerExample.vue",
    "summary": "",
    "dependencies": [
      "@wmcs/cesium",
      "cesium",
      "vue"
    ],
    "localImports": [],
    "portable": false,
    "internalAddress": false,
    "lines": 104,
    "bytes": 5430
  },
  {
    "id": "cesium:wind-barb",
    "name": "WindBarb",
    "title": "Wind Barb",
    "category": "cesium",
    "file": "./legacy/cesium/WindBarbExample.vue",
    "summary": "风羽密集程度：1 = 默认屏幕间距（size × 1.8），越大越密",
    "dependencies": [
      "@wmcs/cesium",
      "cesium",
      "vue"
    ],
    "localImports": [],
    "portable": false,
    "internalAddress": false,
    "lines": 394,
    "bytes": 14990
  },
  {
    "id": "cesium:wind-barb-imagery",
    "name": "WindBarbImagery",
    "title": "Wind Barb Imagery",
    "category": "cesium",
    "file": "./legacy/cesium/WindBarbImageryExample.vue",
    "summary": "",
    "dependencies": [
      "@wmcs/cesium",
      "cesium",
      "vue"
    ],
    "localImports": [],
    "portable": false,
    "internalAddress": false,
    "lines": 256,
    "bytes": 8521
  },
  {
    "id": "cesium:wind-field",
    "name": "WindField",
    "title": "Wind Field",
    "category": "cesium",
    "file": "./legacy/cesium/WindFieldExample.vue",
    "summary": "",
    "dependencies": [
      "@wmcs/cesium",
      "cesium",
      "vue"
    ],
    "localImports": [],
    "portable": false,
    "internalAddress": false,
    "lines": 176,
    "bytes": 7447
  },
  {
    "id": "cesium:wmcs-viewer",
    "name": "WmcsViewer",
    "title": "Wmcs Viewer",
    "category": "cesium",
    "file": "./legacy/cesium/WmcsViewerExample.vue",
    "summary": "<span class=\"viewer-example__label\">WmcsViewer 默认保障底图</span>",
    "dependencies": [
      "@wmcs/cesium",
      "cesium",
      "vue"
    ],
    "localImports": [],
    "portable": false,
    "internalAddress": false,
    "lines": 62,
    "bytes": 1298
  }
]

export function findLegacyEntry(id: string): LegacyEntry | undefined {
  return LEGACY_ENTRIES.find((entry) => entry.id === id)
}

/** 按关键词 / 分类 / 依赖筛选，关键词匹配名称、标题、摘要和依赖 */
export function searchLegacyEntries(
  query: string,
  category = 'all',
  dependency = 'all'
): LegacyEntry[] {
  const q = query.trim().toLowerCase()
  return LEGACY_ENTRIES.filter((entry) => {
    if (category !== 'all' && entry.category !== category) return false
    if (dependency !== 'all' && !entry.dependencies.includes(dependency)) return false
    if (!q) return true
    return [entry.name, entry.title, entry.summary, ...entry.dependencies]
      .join(' ')
      .toLowerCase()
      .includes(q)
  })
}
