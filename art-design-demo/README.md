# Art Design 框架基座 + Cesium 示例演示

基于 [art-design-pro](https://www.artd.pro/) 裁剪出的前端框架基座，并以**可插拔业务模块**方式接入 `cesium-vue-ts-app` 的示例中心。框架层保持干净，业务源码全部收敛在 `src/business/cesium/`。

## 保留能力

- **登录页**：`/auth/login`，演示账号与拖拽验证保留；前端权限模式下自动注入演示账号。
- **动态路由**：前端模式由 `src/router/modules` 生成菜单；后端模式由接口返回菜单后动态注册。
- **菜单与布局**：多级菜单、四种菜单布局、工作标签页、面包屑、快捷入口、全局搜索、锁屏、水印。
- **主题系统**：亮色 / 暗色 / 跟随系统，主色与菜单样式配置。
- **图表卡片**：ECharts 折线、柱状、环形等图表组件及统计卡片。
- **基础能力**：Element Plus、i18n、SCSS / Tailwind、权限指令、请求封装、工具类。

## Cesium 示例演示模块

47 个示例、7 个分类，来自 `cesium-vue-ts-app`，统一由一份注册表驱动：

- **平台示例 8 个**：由承载页统一创建 Viewer，支持说明 / 代码 / 参数调试 / 场景快照四个面板。
- **SDK 示例 39 个**：`wmcs-cesium` 能力验证，示例自行创建 Viewer，提供说明与源码面板。
- **能力分类**：快速上手、底图与图层、实体与标注、标绘与测量、网格与瓦片、气象与特效、业务场景。
- **通用能力**：场景保存 / 加载 / JSON 导入导出 / base64url 分享深链、访问热度与健康埋点、代码分步讲解。

## 路由

| 路径 | 说明 |
| --- | --- |
| `/auth/login` | 登录页（静态路由） |
| `/framework/overview` | 框架能力概览（动态路由，默认首页） |
| `/cesium/overview` | 演示概览：统计卡片、分类图表、访问热度 |
| `/cesium/gallery` | 示例中心：分类 / 来源筛选、搜索、47 张卡片 |
| `/cesium/example/:slug` | 示例承载页：Viewer + 代码 / 参数 / 场景面板 |
| `/403`、`/404`、`/500` | 框架异常页 |

## 目录约定

```text
src/
├── router/
│   ├── modules/framework.ts   # 框架基座路由
│   ├── modules/cesium.ts      # Cesium 业务模块路由（唯一接入点）
│   ├── core/                  # 动态路由注册、菜单处理、权限校验、组件加载
│   └── routes/staticRoutes.ts # 登录页与异常页
├── views/
│   ├── auth/login/            # 登录页
│   ├── framework/overview/    # 框架能力概览
│   ├── index/                 # 布局容器
│   └── exception/             # 异常页
├── business/cesium/           # [可插拔] Cesium 业务模块
│   ├── views/                 # 概览 / 示例中心 / 承载页
│   ├── examples/              # 注册表、代码目录、参数台、场景、埋点
│   │   ├── views/             # 8 个平台示例
│   │   └── sdk/               # 39 个 SDK 示例
│   ├── cesium/                # Viewer / 图层 / 坐标封装
│   ├── sdk/                   # wmcs-cesium SDK 源码
│   ├── modules/               # 三维业务模块（城市、围栏、标绘、轨迹、告警）
│   ├── config/ stores/ utils/ types/
│   └── runtime.ts
├── components/core/           # 框架通用组件
├── store/                     # Pinia：菜单、用户、设置、标签页、表格
└── config/                    # 系统、主题、顶部栏、快捷入口配置
```

业务模块内部统一使用 `@demo` 别名，不直接依赖框架的 `views` 目录；路由通过懒加载函数指向模块内部页面。

## 可插拔：接入与移除

接入已在当前工程中完成，涉及的位置只有：

1. `vite.config.ts` / `tsconfig.json` 中的 `@demo`、`@wmcs/cesium` 别名与 `vite-plugin-cesium` 插件。
2. `src/router/modules/cesium.ts` 路由模块。
3. `src/router/modules/index.ts` 中的 `cesiumRoutes` 注册项。
4. `src/locales/langs/{zh,en}.json` 的 `menus.cesium` 节点。
5. `src/business/cesium/` 业务目录。

移除演示模块时，删除第 1～5 项即可，框架基座与登录页不受影响。依赖中的 `cesium`、`cesium-navigation-es6`、`d3-contour`、`fflate` 也可一并移除。

## 启动

```bash
pnpm install
pnpm dev          # 默认 http://localhost:3006
pnpm build        # 类型检查 + 生产构建
```

权限模式在 `.env` 中配置：

```env
VITE_ACCESS_MODE = frontend   # frontend 前端模式 / backend 后端模式
```

## 新增业务页面

推荐沿用可插拔模块的写法：

1. 在 `src/business/<模块名>/views/` 下新建页面。
2. 在 `src/router/modules/` 下新建路由模块，子路由 `component` 使用 `() => import('@<模块名>/views/...')`。
3. 在 `src/router/modules/index.ts` 的 `routeModules` 中注册。
4. 在 `src/locales/langs/zh.json` / `en.json` 的 `menus` 节点补充菜单标题。

框架组件加载器同时支持字符串路径 `'/views/xxx'` 与函数式懒加载组件。
