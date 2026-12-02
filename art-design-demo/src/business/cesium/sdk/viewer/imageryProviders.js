import * as Cesium from "cesium";
import { getGuaranteeImageProvider } from "../imagery";

const DEFAULT_TIANDITU_HOST = "https://t{s}.tianditu.gov.cn";
const DEFAULT_OSM_URL = "https://tile.openstreetmap.org/{z}/{x}/{y}.png";

/**
 * @typedef {Object} ImageryProviderOptions
 * @property {string} [tiandituHost] 天地图服务地址，可包含 `{s}` 子域占位符。
 * @property {string} [tiandituKey] 天地图访问密钥。
 * @property {string} [localWorldUrl] 本地 TMS 世界底图地址；不传则不展示该选项。
 * @property {string} [worldImageryUrl] 自定义全球影像模板地址；不传则不展示该选项。
 * @property {string} [osmUrl] OpenStreetMap 模板地址。
 * @property {boolean} [includeTianditu=true] 是否提供天地图矢量、影像和地形晕渲。
 * @property {boolean} [includeOsm=true] 是否提供 OpenStreetMap。
 */

/** 兼容业务系统已有的全局 appConfig，同时允许调用方显式覆盖。 */
function getRuntimeMapConfig() {
  const runtimeConfig = globalThis.appConfig;
  return runtimeConfig && typeof runtimeConfig === "object"
    ? runtimeConfig.Map ?? {}
    : {};
}

function trimTrailingSlash(url) {
  return url.replace(/\/$/, "");
}

function appendAccessToken(url, token) {
  if (!token) return url;
  return `${url}${url.includes("?") ? "&" : "?"}tk=${encodeURIComponent(token)}`;
}

function createTiandituProvider(layer, options) {
  const runtimeConfig = getRuntimeMapConfig();
  const host = trimTrailingSlash(
    options.tiandituHost ?? runtimeConfig.tiandituHost ?? DEFAULT_TIANDITU_HOST,
  );
  const token = options.tiandituKey ?? runtimeConfig.tiandituAppKey;
  const url = appendAccessToken(
    `${host}/DataServer?T=${layer}&x={x}&y={y}&l={z}`,
    token,
  );

  return new Cesium.UrlTemplateImageryProvider({
    url,
    subdomains: host.includes("{s}") ? "01234567" : undefined,
    maximumLevel: 18,
  });
}

function createThumbnail(name) {
  return Cesium.buildModuleUrl(`Widgets/Images/ImageryProviders/${name}`);
}

/**
 * 创建底图 Provider 工厂。每次调用工厂都会返回新的实例，避免多个 Viewer
 * 共享同一 Provider 时出现销毁状态和请求队列互相影响。
 *
 * @param {ImageryProviderOptions} [options]
 */
export function createImageryProviders(options = {}) {
  const runtimeConfig = getRuntimeMapConfig();
  const osmUrl = options.osmUrl ?? DEFAULT_OSM_URL;
  const localWorldUrl = options.localWorldUrl;
  const worldImageryUrl = options.worldImageryUrl ?? runtimeConfig.quanqiuUrl;

  return {
    guarantee: () => getGuaranteeImageProvider(),
    osm: () => new Cesium.UrlTemplateImageryProvider({ url: osmUrl, maximumLevel: 19 }),
    tiandituVector: () => [
      createTiandituProvider("vec_w", options),
      createTiandituProvider("cva_w", options),
    ],
    tiandituImagery: () => [
      createTiandituProvider("img_w", options),
      createTiandituProvider("cia_w", options),
    ],
    tiandituTerrain: () => [
      createTiandituProvider("ter_w", options),
      createTiandituProvider("cta_w", options),
    ],
    localWorld: localWorldUrl
      ? () => new Cesium.TileMapServiceImageryProvider({
          url: localWorldUrl,
          maximumLevel: 6,
        })
      : undefined,
    worldImagery: worldImageryUrl
      ? () => new Cesium.UrlTemplateImageryProvider({
          url: worldImageryUrl,
          subdomains: "123",
        })
      : undefined,
  };
}

/**
 * 创建 Cesium BaseLayerPicker 使用的底图列表。
 *
 * @param {ImageryProviderOptions} [options]
 * @returns {Cesium.ProviderViewModel[]}
 */
export function createImageryProviderViewModels(options = {}) {
  const providers = createImageryProviders(options);
  const viewModels = [
    new Cesium.ProviderViewModel({
      name: "保障底图",
      tooltip: "WMCS 默认保障底图",
      iconUrl: createThumbnail("naturalEarthII.png"),
      creationFunction: providers.guarantee,
    }),
  ];

  if (options.includeTianditu !== false) {
    viewModels.push(
      new Cesium.ProviderViewModel({
        name: "矢量",
        tooltip: "天地图矢量底图（含中文注记）",
        iconUrl: createThumbnail("openStreetMap.png"),
        creationFunction: providers.tiandituVector,
      }),
      new Cesium.ProviderViewModel({
        name: "影像",
        tooltip: "天地图影像底图（含中文注记）",
        iconUrl: createThumbnail("bingAerialLabels.png"),
        creationFunction: providers.tiandituImagery,
      }),
      new Cesium.ProviderViewModel({
        name: "地形",
        tooltip: "天地图地形晕渲（含中文注记）",
        iconUrl: createThumbnail("naturalEarthII.png"),
        creationFunction: providers.tiandituTerrain,
      }),
    );
  }

  if (options.includeOsm !== false) {
    viewModels.push(
      new Cesium.ProviderViewModel({
        name: "地图",
        tooltip: "OpenStreetMap",
        iconUrl: createThumbnail("openStreetMap.png"),
        creationFunction: providers.osm,
      }),
    );
  }

  if (providers.worldImagery) {
    viewModels.push(
      new Cesium.ProviderViewModel({
        name: "全球影像",
        tooltip: "业务系统配置的全球影像底图",
        iconUrl: createThumbnail("esriWorldImagery.png"),
        creationFunction: providers.worldImagery,
      }),
    );
  }

  if (providers.localWorld) {
    viewModels.push(
      new Cesium.ProviderViewModel({
        name: "本地底图",
        tooltip: "离线 TMS 世界底图",
        iconUrl: createThumbnail("naturalEarthII.png"),
        creationFunction: providers.localWorld,
      }),
    );
  }

  return viewModels;
}

export default createImageryProviderViewModels;
