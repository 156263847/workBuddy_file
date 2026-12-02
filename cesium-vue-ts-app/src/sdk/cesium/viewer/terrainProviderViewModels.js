import * as Cesium from "cesium";

export const DEFAULT_DEM_TERRAIN_URL =
  "http://192.168.110.157:18185/SHADOWDATA/STATIC/tiles/Level15-terrain";

/**
 * @typedef {Object} TerrainProviderOptions
 * @property {string | false} [demTerrainUrl] DEM 地址；传 false 隐藏 DEM 选项。
 * @property {boolean} [requestWaterMask=false] 是否请求水面掩膜。
 * @property {boolean} [requestVertexNormals=false] 是否请求地形法线。
 */

function createThumbnail(name) {
  return Cesium.buildModuleUrl(`Widgets/Images/TerrainProviders/${name}`);
}

function createDemTerrainProvider(url, options) {
  const providerOptions = {
    requestWaterMask: options.requestWaterMask ?? false,
    requestVertexNormals: options.requestVertexNormals ?? false,
  };

  // Cesium 1.104+ 推荐异步工厂；1.95 使用构造函数，保持 SDK 的版本兼容范围。
  if (typeof Cesium.CesiumTerrainProvider.fromUrl === "function") {
    return Cesium.CesiumTerrainProvider.fromUrl(url, providerOptions);
  }
  return new Cesium.CesiumTerrainProvider({ url, ...providerOptions });
}

/**
 * 创建 Cesium BaseLayerPicker 使用的地形列表。椭球地形位于首项，保持
 * WmcsViewer 原有默认行为；用户选择 DEM 后才会发起地形瓦片请求。
 *
 * @param {TerrainProviderOptions} [options]
 * @returns {Cesium.ProviderViewModel[]}
 */
export function createTerrainProviderViewModels(options = {}) {
  const viewModels = [
    new Cesium.ProviderViewModel({
      name: "椭球地形",
      tooltip: "不加载高程数据，使用 WGS84 椭球表面",
      iconUrl: createThumbnail("Ellipsoid.png"),
      creationFunction: () => new Cesium.EllipsoidTerrainProvider(),
    }),
  ];
  const demTerrainUrl = options.demTerrainUrl ?? DEFAULT_DEM_TERRAIN_URL;

  if (demTerrainUrl !== false) {
    viewModels.push(
      new Cesium.ProviderViewModel({
        name: "DEM 地形",
        tooltip: "WMCS Level15 DEM 地形",
        iconUrl: createThumbnail("CesiumWorldTerrain.png"),
        creationFunction: () => createDemTerrainProvider(demTerrainUrl, options),
      }),
    );
  }

  return viewModels;
}

export default createTerrainProviderViewModels;
