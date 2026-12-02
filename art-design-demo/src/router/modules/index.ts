import type { AppRouteRecord } from '@/types/router'
import { frameworkRoutes } from './framework'
import { cesiumRoutes } from './cesium'

/**
 * 路由模块注册表
 * 框架基座路由 + 可插拔业务模块。
 * 移除 Cesium 演示时只需删除 cesiumRoutes 这一项与 src/business/cesium 目录。
 */
export const routeModules: AppRouteRecord[] = [frameworkRoutes, cesiumRoutes]
