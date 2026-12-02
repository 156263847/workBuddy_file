/**
 * 影像底图 / 地形管理
 * ------------------------------------------------------------------
 * esri / osm 为 WGS84；gaode 为 GCJ-02，业务数据会整体偏移 300–600 米，
 * 只在已做纠偏的前提下使用。
 */

import * as Cesium from 'cesium'
import type { ImageryLayer, ImageryProvider, Viewer } from 'cesium'
import type { BaseLayerType } from '@demo/types'

function createProvider(type: BaseLayerType): ImageryProvider {
  switch (type) {
    case 'osm':
      return new Cesium.OpenStreetMapImageryProvider({
        url: 'https://tile.openstreetmap.org/'
      })
    case 'gaode':
      return new Cesium.UrlTemplateImageryProvider({
        url: 'https://webrd0{s}.is.autonavi.com/appmaptile?lang=zh_cn&size=1&scale=1&style=8&x={x}&y={y}&z={z}',
        subdomains: ['1', '2', '3', '4'],
        maximumLevel: 18,
        credit: 'Gaode'
      })
    case 'esri':
    default:
      return new Cesium.UrlTemplateImageryProvider({
        url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
        maximumLevel: 18,
        credit: 'Esri'
      })
  }
}

export interface BaseLayerHandle {
  layer: ImageryLayer
  remove(): void
}

export function addBaseLayer(viewer: Viewer, type: BaseLayerType = 'esri'): BaseLayerHandle {
  const layer = viewer.imageryLayers.addImageryProvider(createProvider(type))
  return {
    layer,
    remove: () => viewer.imageryLayers.remove(layer, true)
  }
}

/** 内网部署时由甲方提供地形服务地址 */
export async function addTerrain(viewer: Viewer, url: string): Promise<Cesium.CesiumTerrainProvider> {
  const provider = await Cesium.CesiumTerrainProvider.fromUrl(url)
  viewer.terrainProvider = provider
  return provider
}
