import CesiumNavigation from 'cesium-navigation-es6';
import { Color, ImageryLayer, Material, Viewer } from 'cesium';
import type { Cartographic, HeadingPitchRoll, ProviderViewModel, Rectangle } from 'cesium';
import { BasicPanelLayer, type BasicPanelLayerOptions } from '../basic-panel';
import { WmcsContextMenu, type WmcsContextMenuOptions } from '../context-menu';
import { createEarthColorMaterial, resolveEarthColor, type EarthColorOptions } from '../earth-color';
import { EchartsPieLayer, type EchartsPieLayerOptions } from '../echarts-pie';
import { EchartsLinesLayer, type EchartsLinesLayerOptions } from '../echarts-lines';
import { FlightAnimation, type FlightAnimationOptions } from '../flight-animation';
import { GeoJsonMaskLayer, type GeoJsonMaskLayerOptions } from '../geojson-mask';
import { HemisphereRadarLayer, type HemisphereRadarLayerOptions } from '../hemisphere-radar';
import { getGuaranteeImageProvider } from '../imagery';
import { CloudVolumeLayer, type CloudVolumeLayerOptions } from '../cloud-volume';
import { CloudPrimitive, type CloudPrimitiveOptions } from '../cloud-primitive';
import {
    Grid3DLayer,
    GroundGridLayer,
    type Grid3DLayerOptions,
    type GroundGridLayerOptions
} from '../grid';
import { MaskLayer, type MaskLayerOptions } from '../mask';
import { MaskLayerRegion, type MaskLayerRegionOptions } from '../mask-layer-region';
import { LightConeLayer, type LightConeLayerOptions } from '../light-cone';
import { OperationPointLayer, type OperationPointLayerOptions } from '../operation-point';
import { RegionLayer, type RegionLayerOptions } from '../region';
import { StatisticalCylinderLayer, type StatisticalCylinderLayerOptions } from '../statistical-cylinder';
import { WeatherLayer, type WeatherLayerOptions } from '../weather-layer';
import { WindFieldLayer, type WindFieldLayerOptions } from '../wind-field-layer';
import { AutoStationLayer, type AutoStationLayerOptions } from '../auto-station-layer';
import { PostProcessFogLayer, type PostProcessFogLayerOptions } from '../post-process-fog-layer';
import { RainLayer, type RainLayerOptions } from '../rain-layer';
import { ParticleRainLayer, type ParticleRainLayerOptions } from '../particle-rain-layer';
import { ParticleSnowLayer, type ParticleSnowLayerOptions } from '../particle-snow-layer';
import { LightningLayer, type LightningLayerOptions } from '../lightning-layer';
import { CloudLayer, type CloudLayerOptions } from '../cloud-layer';
import { DistrictShowcaseLayer, type DistrictShowcaseLayerOptions } from '../district-showcase';
import { ModelLayer, type ModelLayerOptions } from '../model-layer';
import { createImageryProviderViewModels } from './imageryProviders';
import { createTerrainProviderViewModels } from './terrainProviderViewModels';
import './viewer-toolbar.css';

type CesiumViewerOptions = NonNullable<ConstructorParameters<typeof Viewer>[1]>;

// 供应用层统一挂载调试工具。集合只保存当前存活的 Viewer，destroy 时立即移除。
const activeViewers = new Set<WmcsViewer>();

/** SDK 内置底图列表的服务配置。 */
export interface WmcsImageryProviderOptions {
    /** 天地图服务地址，可包含 `{s}` 子域占位符。 */
    tiandituHost?: string;
    /** 天地图访问密钥；默认读取 `globalThis.appConfig.Map.tiandituAppKey`。 */
    tiandituKey?: string;
    /** 本地 TMS 世界底图地址；不传则不展示该选项。 */
    localWorldUrl?: string;
    /** 自定义全球影像模板；默认读取 `globalThis.appConfig.Map.quanqiuUrl`。 */
    worldImageryUrl?: string;
    /** OpenStreetMap 模板地址。 */
    osmUrl?: string;
    /** 是否展示天地图矢量、影像和地形晕渲，默认 true。 */
    includeTianditu?: boolean;
    /** 是否展示 OpenStreetMap，默认 true。 */
    includeOsm?: boolean;
}

/** SDK 内置地形列表的服务配置。 */
export interface WmcsTerrainProviderOptions {
    /** DEM 服务地址；传 false 可从列表中移除 DEM 地形。 */
    demTerrainUrl?: string | false;
    /** 是否请求水面掩膜，默认 false。 */
    requestWaterMask?: boolean;
    /** 是否请求地形法线，默认 false。 */
    requestVertexNormals?: boolean;
}

/** Cesium 导航控件配置。 */
export interface WmcsNavigationOptions {
    /** 点击重置按钮后的目标视图，默认使用插件内置视图。 */
    defaultResetView?: Cartographic | Rectangle;
    /** 重置视图后的相机朝向。 */
    orientation?: HeadingPitchRoll;
    /** 重置视图的飞行动画时长，单位为秒，插件默认值为 3。 */
    duration?: number;
    /** 是否显示罗盘，默认 true。 */
    enableCompass?: boolean;
    /** 是否显示缩放按钮，默认 true。 */
    enableZoomControls?: boolean;
    /** 是否显示距离图例，默认 true。 */
    enableDistanceLegend?: boolean;
    /** 是否启用罗盘外环交互，默认 true。 */
    enableCompassOuterRing?: boolean;
    /** 是否显示 2D/3D 场景切换按钮，默认 true。 */
    enableSceneModePicker?: boolean;
    /** 是否显示底图与地形切换按钮，默认 true。 */
    enableBaseLayerPicker?: boolean;
    /** 自定义底图列表；优先级高于 imageryProviderOptions。 */
    imageryProviderViewModels?: ProviderViewModel[];
    /** 自定义地形列表；优先级高于 terrainProviderOptions。 */
    terrainProviderViewModels?: ProviderViewModel[];
    /** SDK 内置底图列表的服务配置。 */
    imageryProviderOptions?: WmcsImageryProviderOptions;
    /** SDK 内置地形列表的服务配置。 */
    terrainProviderOptions?: WmcsTerrainProviderOptions;
    /** 重置视图按钮提示文本。 */
    resetTooltip?: string;
    /** 放大按钮提示文本。 */
    zoomInTooltip?: string;
    /** 缩小按钮提示文本。 */
    zoomOutTooltip?: string;
    /** 自定义罗盘外环 SVG。 */
    compassOuterRingSvg?: string;
    /** 自定义罗盘旋转标记 SVG。 */
    compassRotationMarkerSvg?: string;
    /** 自定义罗盘陀螺 SVG。 */
    compassGyroSvg?: string;
    /** 自定义重置视图按钮 SVG。 */
    resetSvg?: string;
    /** 自定义放大按钮 SVG。 */
    zoomInSvg?: string;
    /** 自定义缩小按钮 SVG。 */
    zoomOutSvg?: string;
}

export type WmcsViewerOptions = CesiumViewerOptions & {
    /** 地球表面颜色替换配置。 */
    earthColor?: EarthColorOptions;
    /**
     * 导航工具栏（罗盘、缩放按钮、距离图例、底图与 2D/3D 切换）配置。
     *
     * **默认不创建工具栏**，必须显式传入 `true` 或配置对象才会显示；
     * 传 `false` 与不传等价，仅用于显式声明不创建。
     */
    navigation?: boolean | WmcsNavigationOptions;
};

/** 上游类型声明未包含实际提供的 destroy 方法。 */
type CesiumNavigationInstance = CesiumNavigation & { destroy(): void };

// CesiumJS 1.104 起 Viewer 使用 baseLayer 选项；更早版本（如 1.95）需使用 imageryProvider。
// 1.104 与 baseLayer 同期引入 ImageryLayer.fromProviderAsync，作为能力检测依据。
const SUPPORTS_BASE_LAYER = typeof (ImageryLayer as unknown as { fromProviderAsync?: unknown }).fromProviderAsync === 'function';

/** 对 Viewer 和气象业务实体提供统一的生命周期管理。 */
export class WmcsViewer {
    /** 底层 Cesium Viewer 实例，可自由扩展原生能力。 */
    readonly viewer: Viewer;
    /** 已创建的作业点图层，destroy 时级联释放。 */
    private readonly operationPointLayers = new Set<OperationPointLayer>();
    /** 已创建的贴地网格图层，destroy 时级联释放。 */
    private readonly groundGridLayers = new Set<GroundGridLayer>();
    /** 已创建的 3D 网格体图层，destroy 时级联释放。 */
    private readonly grid3DLayers = new Set<Grid3DLayer>();
    /** 已创建的蒙版图层，destroy 时级联释放。 */
    private readonly maskLayers = new Set<MaskLayer>();
    /** 已创建的 GeoJSON 反选遮罩图层，destroy 时级联释放。 */
    private readonly geoJsonMaskLayers = new Set<GeoJsonMaskLayer>();
    /** 已创建的区域例外蒙版图层，destroy 时级联释放。 */
    private readonly maskLayerRegionLayers = new Set<MaskLayerRegion>();
    /** 已创建的区域多边形图层，destroy 时级联释放。 */
    private readonly regionLayers = new Set<RegionLayer>();
    /** 已创建的行政区突出展示图层，destroy 时级联释放。 */
    private readonly districtShowcaseLayers = new Set<DistrictShowcaseLayer>();
    /** 已创建的地图统计柱图层，destroy 时级联释放。 */
    private readonly statisticalCylinderLayers = new Set<StatisticalCylinderLayer>();
    /** 已创建的光锥图层，destroy 时级联释放。 */
    private readonly lightConeLayers = new Set<LightConeLayer>();
    /** 已创建的三维云量体图层，destroy 时链式释放。 */
    private readonly cloudVolumeLayers = new Set<CloudVolumeLayer>();
    /** 已创建的单团积云图元，destroy 时级联释放。 */
    private readonly cloudPrimitives = new Set<CloudPrimitive>();
    /** 已创建的高性能气象场图层，destroy 时级联释放。 */
    private readonly weatherLayers = new Set<WeatherLayer>();
    /** 已创建的风场图层，destroy 时级联释放。 */
    private readonly windFieldLayers = new Set<WindFieldLayer>();
    /** 已创建的自动站图层，destroy 时级联释放。 */
    private readonly autoStationLayers = new Set<AutoStationLayer>();
    /** 已创建的后处理高度雾图层，destroy 时级联释放。 */
    private readonly postProcessFogLayers = new Set<PostProcessFogLayer>();
    /** 已创建的全屏降雨图层，destroy 时级联释放。 */
    private readonly rainLayers = new Set<RainLayer>();
    /** 已创建的粒子系统降雨图层，destroy 时级联释放。 */
    private readonly particleRainLayers = new Set<ParticleRainLayer>();
    /** 已创建的粒子系统降雪图层，destroy 时级联释放。 */
    private readonly particleSnowLayers = new Set<ParticleSnowLayer>();
    /** 已创建的闪电图层，destroy 时级联释放。 */
    private readonly lightningLayers = new Set<LightningLayer>();
    /** 已创建的天气云层图层，destroy 时级联释放。 */
    private readonly cloudLayers = new Set<CloudLayer>();
    /** 已创建的右键菜单，destroy 时级联释放。 */
    private readonly contextMenus = new Set<WmcsContextMenu>();
    /** 已创建的地理锚点 HTML 面板图层，destroy 时级联释放。 */
    private readonly basicPanelLayers = new Set<BasicPanelLayer>();
    /** 已创建的 ECharts 地图饼图图层，destroy 时级联释放。 */
    private readonly echartsPieLayers = new Set<EchartsPieLayer>();
    /** 已创建的 ECharts 地理流线图层，destroy 时级联释放。 */
    private readonly echartsLinesLayers = new Set<EchartsLinesLayer>();
    /** 已创建的半球雷达范围图层，destroy 时级联释放。 */
    private readonly hemisphereRadarLayers = new Set<HemisphereRadarLayer>();
    /** 已创建的 glTF/GLB 模型图层，destroy 时级联释放。 */
    private readonly modelLayers = new Set<ModelLayer>();
    /** 已创建的飞行动画，destroy 时级联释放。 */
    private readonly flightAnimations = new Set<FlightAnimation>();
    /** 地球着色器使用的自定义材质（未启用时为 undefined）。 */
    private earthColorMaterial?: Material;
    /** 应用着色器前的原始地球材质，用于销毁时恢复。 */
    private originalGlobeMaterial?: Material;
    /** 罗盘、缩放按钮和距离图例导航控件。 */
    private navigation?: CesiumNavigationInstance;
    /** 挂载导航样式的 Viewer 容器，用于销毁时恢复容器状态。 */
    private navigationContainer?: HTMLElement;
    /** Cesium 原生按钮和缩放控件组成的统一工具组。 */
    private navigationGroup?: HTMLDivElement;
    private navigationToolbar?: HTMLElement;
    private navigationToolbarParent?: Node;
    private navigationControls?: HTMLElement;
    private navigationControlsParent?: Node;

    constructor(container: string | Element, options: WmcsViewerOptions = {}) {
        const {
            earthColor,
            // 工具栏默认不创建，需显式传入 navigation 才显示。
            navigation = false,
            baseLayerPicker: requestedBaseLayerPicker,
            sceneModePicker: requestedSceneModePicker,
            imageryProviderViewModels: requestedImageryViewModels,
            terrainProviderViewModels: requestedTerrainViewModels,
            ...viewerOptions
        } = options;
        const navigationOptions = navigation !== false && navigation !== true ? navigation : {};
        const {
            enableBaseLayerPicker = true,
            enableSceneModePicker = true,
            imageryProviderOptions,
            terrainProviderOptions,
            imageryProviderViewModels,
            terrainProviderViewModels,
            ...navigationPluginOptions
        } = navigationOptions;
        const resolvedEarthColor = earthColor?.enabled
            ? resolveEarthColor(earthColor.color)
            : undefined;
        // 兼容 1.95（imageryProvider）与 1.104+（baseLayer）两套选项名。
        const legacyViewerOptions = viewerOptions as { baseLayer?: unknown; imageryProvider?: unknown };
        // `baseLayer: false` 只表示不预置影像，不应因此丢失底图选择器。
        // 这样需要自定义场景底色的示例仍可以从统一工具栏切换底图。
        const showBaseLayerPicker = navigation !== false
            && (requestedBaseLayerPicker ?? enableBaseLayerPicker);
        const showSceneModePicker = navigation !== false
            && (requestedSceneModePicker ?? enableSceneModePicker);
        const shouldUseGuaranteeBaseLayer = legacyViewerOptions.baseLayer === undefined
            && legacyViewerOptions.imageryProvider === undefined
            && !showBaseLayerPicker
            && viewerOptions.globe !== false;
        const layerPickerOptions = showBaseLayerPicker
            ? {
                imageryProviderViewModels: requestedImageryViewModels
                    ?? imageryProviderViewModels
                    ?? createImageryProviderViewModels(imageryProviderOptions),
                terrainProviderViewModels: requestedTerrainViewModels
                    ?? terrainProviderViewModels
                    ?? createTerrainProviderViewModels(terrainProviderOptions)
            }
            : {};

        // 统一关闭默认 UI 控件；默认底图按需注入保障 WMTS。
        // 1.104+ 用 baseLayer，更早版本（如 1.95）用 imageryProvider。
        const guaranteeLayerOptions: Record<string, unknown> = shouldUseGuaranteeBaseLayer
            ? SUPPORTS_BASE_LAYER
                ? { baseLayer: new ImageryLayer(getGuaranteeImageProvider()) }
                : { imageryProvider: getGuaranteeImageProvider() }
            : {};
        this.viewer = new Viewer(container, {
            animation: false,
            timeline: false,
            baseLayerPicker: showBaseLayerPicker,
            geocoder: false,
            fullscreenButton: false,
            homeButton: false,
            infoBox: false,
            navigationHelpButton: false,
            sceneModePicker: showSceneModePicker,
            selectionIndicator: false,
            ...guaranteeLayerOptions,
            ...layerPickerOptions,
            ...viewerOptions
        } as CesiumViewerOptions);
        if (navigation !== false) {
            const navigationContainer = this.viewer.container as HTMLElement;
            navigationContainer.classList.add('wmcs-viewer-navigation');
            this.navigationContainer = navigationContainer;
        }
        this.applyEarthColorShader(resolvedEarthColor);
        if (navigation !== false) {
            this.navigation = new CesiumNavigation(
                this.viewer,
                // 上游声明仅列出 Rectangle，实际运行时也支持 Cartographic。
                navigationPluginOptions as ConstructorParameters<typeof CesiumNavigation>[1]
            ) as CesiumNavigationInstance;
            this.createNavigationGroup();
        }
        activeViewers.add(this);
    }

    /** 返回当前页面仍存活的 Viewer，应用层可据此为任意示例挂载统一调试面板。 */
    static getActiveViewers(): readonly WmcsViewer[] {
        return Array.from(activeViewers);
    }

    /** 创建作业点业务图层，图层会随 Viewer 一起销毁。 */
    createOperationPointLayer(options: OperationPointLayerOptions = {}): OperationPointLayer {
        const layer = new OperationPointLayer(this.viewer, options);
        this.operationPointLayers.add(layer);
        return layer;
    }

    /** 创建九级经纬度贴地网格，图层会随 Viewer 一起销毁。 */
    createGroundGridLayer(options: GroundGridLayerOptions = {}): GroundGridLayer {
        const layer = new GroundGridLayer(this.viewer, options);
        this.groundGridLayers.add(layer);
        return layer;
    }

    /** 创建 3D 网格体图层，图层会随 Viewer 一起销毁。 */
    createGrid3DLayer(options: Grid3DLayerOptions): Grid3DLayer {
        const layer = new Grid3DLayer(this.viewer, options);
        this.grid3DLayers.add(layer);
        return layer;
    }

    /** 创建蒙版图层，图层会随 Viewer 一起销毁。 */
    createMaskLayer(options: MaskLayerOptions = {}): MaskLayer {
        const layer = new MaskLayer(this.viewer, options);
        this.maskLayers.add(layer);
        return layer;
    }

    /** 创建 GeoJSON 反选遮罩图层（区域外覆盖遮罩、区域内挖孔），图层会随 Viewer 一起销毁。 */
    createGeoJsonMaskLayer(options: GeoJsonMaskLayerOptions = {}): GeoJsonMaskLayer {
        const layer = new GeoJsonMaskLayer(this.viewer, options);
        this.geoJsonMaskLayers.add(layer);
        return layer;
    }

    /** 创建区域例外蒙版（区域内保持原始地图），图层会随 Viewer 一起销毁。 */
    createMaskLayerRegion(options: MaskLayerRegionOptions = {}): MaskLayerRegion {
        const layer = new MaskLayerRegion(this.viewer, options);
        this.maskLayerRegionLayers.add(layer);
        return layer;
    }

    /** 创建区域多边形图层（面填充 + 边界线），图层会随 Viewer 一起销毁。 */
    createRegionLayer(options: RegionLayerOptions = {}): RegionLayer {
        const layer = new RegionLayer(this.viewer, options);
        this.regionLayers.add(layer);
        return layer;
    }

    /** 创建行政区突出展示图层，图层会随 Viewer 一起销毁。 */
    createDistrictShowcaseLayer(options: DistrictShowcaseLayerOptions = {}): DistrictShowcaseLayer {
        const layer = new DistrictShowcaseLayer(this.viewer, options);
        this.districtShowcaseLayers.add(layer);
        return layer;
    }

    /** 创建三维云量体渲染图层，图层会随 Viewer 一起销毁。 */
    createCloudVolumeLayer(options: CloudVolumeLayerOptions = {}): CloudVolumeLayer {
        const layer = new CloudVolumeLayer(this.viewer, options);
        this.cloudVolumeLayers.add(layer);
        return layer;
    }

    /** 创建堆叠统计柱图层（含点击统计浮窗），图层会随 Viewer 一起销毁。 */
    createStatisticalCylinderLayer(options: StatisticalCylinderLayerOptions = {}): StatisticalCylinderLayer {
        const layer = new StatisticalCylinderLayer(this.viewer, options);
        this.statisticalCylinderLayers.add(layer);
        return layer;
    }

    /** 创建 GPU 批量光锥图层，图层会随 Viewer 一起销毁。 */
    createLightConeLayer(options: LightConeLayerOptions = {}): LightConeLayer {
        const layer = new LightConeLayer(this.viewer, options);
        this.lightConeLayers.add(layer);
        return layer;
    }

    /** 创建规则网格气象场图层（Worker + GPU 纹理 + 等值线/风羽叠加）。 */
    createWeatherLayer(options: WeatherLayerOptions = {}): WeatherLayer {
        const layer = new WeatherLayer(this.viewer, options);
        this.weatherLayers.add(layer);
        return layer;
    }

    /** 创建风场图层（当前仅做数据获取与抽稀统计，可视化待接入）。 */
    createWindFieldLayer(options: WindFieldLayerOptions = {}): WindFieldLayer {
        const layer = new WindFieldLayer(this.viewer, options);
        this.windFieldLayers.add(layer);
        return layer;
    }

    /** 创建自动站图层（自动气象站点位多级细节标注，按要素图例着色）。 */
    createAutoStationLayer(options: AutoStationLayerOptions = {}): AutoStationLayer {
        const layer = new AutoStationLayer(this.viewer, options);
        this.autoStationLayers.add(layer);
        return layer;
    }

    /** 创建后处理高度雾图层（屏幕空间沿视线对雾浓度做解析积分）。 */
    createPostProcessFogLayer(options: PostProcessFogLayerOptions = {}): PostProcessFogLayer {
        const layer = new PostProcessFogLayer(this.viewer, options);
        this.postProcessFogLayers.add(layer);
        return layer;
    }

    /** 创建全屏降雨图层（Canvas 覆盖层雨丝）。 */
    createRainLayer(options: RainLayerOptions = {}): RainLayer {
        const layer = new RainLayer(this.viewer, options);
        this.rainLayers.add(layer);
        return layer;
    }

    /** 创建粒子系统降雨图层（局部区域雨滴）。 */
    createParticleRainLayer(options: ParticleRainLayerOptions = {}): ParticleRainLayer {
        const layer = new ParticleRainLayer(this.viewer, options);
        this.particleRainLayers.add(layer);
        return layer;
    }

    /** 创建粒子系统降雪图层（局部区域雪花）。 */
    createParticleSnowLayer(options: ParticleSnowLayerOptions = {}): ParticleSnowLayer {
        const layer = new ParticleSnowLayer(this.viewer, options);
        this.particleSnowLayers.add(layer);
        return layer;
    }

    /** 创建闪电图层（程序化几何闪电 + 后处理环境补光）。 */
    createLightningLayer(options: LightningLayerOptions = {}): LightningLayer {
        const layer = new LightningLayer(this.viewer, options);
        this.lightningLayers.add(layer);
        return layer;
    }

    /** 创建天气云层图层（区域内程序化散布积云）。 */
    createCloudLayer(options: CloudLayerOptions = {}): CloudLayer {
        const layer = new CloudLayer(this.viewer, options);
        this.cloudLayers.add(layer);
        return layer;
    }

    /**
     * 创建全局右键菜单（查看标绘点位 / 态势标绘 / 一键清除），
     * 菜单会随 Viewer 一起销毁。
     *
     * 「一键清除」只清除本菜单创建的标绘图形与坐标点位，并关闭标绘绘制
     * 功能，不影响其他业务图层。
     */
    createContextMenu(options: WmcsContextMenuOptions = {}): WmcsContextMenu {
        const menu = new WmcsContextMenu(this.viewer, options);
        this.contextMenus.add(menu);
        return menu;
    }

    /** 创建 HTML 基础面板图层，图层会随 Viewer 一起销毁。 */
    createBasicPanelLayer(options: BasicPanelLayerOptions = {}): BasicPanelLayer {
        const layer = new BasicPanelLayer(this.viewer, options);
        this.basicPanelLayers.add(layer);
        return layer;
    }

    /** 创建 ECharts 地图饼图图层，图层会随 Viewer 一起销毁。 */
    createEchartsPieLayer(options: EchartsPieLayerOptions = {}): EchartsPieLayer {
        const layer = new EchartsPieLayer(this.viewer, options);
        this.echartsPieLayers.add(layer);
        return layer;
    }

    /** 创建 Mars3D CloudPrimitive 风格的单团积云，图元随 Viewer 一起销毁。 */
    createCloudPrimitive(options: CloudPrimitiveOptions): CloudPrimitive {
        const primitive = new CloudPrimitive(this.viewer, options);
        this.cloudPrimitives.add(primitive);
        return primitive;
    }

    /** 创建 ECharts 地理流线图层，图层会随 Viewer 一起销毁。 */
    createEchartsLinesLayer(options: EchartsLinesLayerOptions = {}): EchartsLinesLayer {
        const layer = new EchartsLinesLayer(this.viewer, options);
        this.echartsLinesLayers.add(layer);
        return layer;
    }

    /** 创建半球雷达范围图层，图层会随 Viewer 一起销毁。 */
    createHemisphereRadarLayer(options: HemisphereRadarLayerOptions = {}): HemisphereRadarLayer {
        const layer = new HemisphereRadarLayer(this.viewer, options);
        this.hemisphereRadarLayers.add(layer);
        return layer;
    }

    /** 创建可复用 glTF/GLB 模型实例图层，图层会随 Viewer 一起销毁。 */
    createModelLayer(options: ModelLayerOptions = {}): ModelLayer {
        const layer = new ModelLayer(this.viewer.scene, options);
        this.modelLayers.add(layer);
        return layer;
    }

    /** 创建飞行动画（相机沿曲线从起始视角飞到结束视角，并绘制轨迹与逐帧标点），动画会随 Viewer 一起销毁。 */
    createFlightAnimation(options: FlightAnimationOptions): FlightAnimation {
        const animation = new FlightAnimation(this.viewer, options);
        this.flightAnimations.add(animation);
        return animation;
    }

    destroy(): void {
        activeViewers.delete(this);
        for (const layer of this.operationPointLayers) layer.destroy();
        this.operationPointLayers.clear();
        for (const layer of this.groundGridLayers) layer.destroy();
        this.groundGridLayers.clear();
        for (const layer of this.grid3DLayers) layer.destroy();
        this.grid3DLayers.clear();
        for (const layer of this.maskLayers) layer.destroy();
        this.maskLayers.clear();
        for (const layer of this.geoJsonMaskLayers) layer.destroy();
        this.geoJsonMaskLayers.clear();
        for (const layer of this.maskLayerRegionLayers) layer.destroy();
        this.maskLayerRegionLayers.clear();
        for (const layer of this.regionLayers) layer.destroy();
        this.regionLayers.clear();
        for (const layer of this.districtShowcaseLayers) layer.destroy();
        this.districtShowcaseLayers.clear();
        for (const layer of this.statisticalCylinderLayers) layer.destroy();
        this.statisticalCylinderLayers.clear();
        for (const layer of this.lightConeLayers) layer.destroy();
        this.lightConeLayers.clear();
        for (const layer of this.cloudVolumeLayers) layer.destroy();
        this.cloudVolumeLayers.clear();
        for (const primitive of this.cloudPrimitives) primitive.destroy();
        this.cloudPrimitives.clear();
        for (const layer of this.weatherLayers) layer.destroy();
        this.weatherLayers.clear();
        for (const layer of this.windFieldLayers) layer.destroy();
        this.windFieldLayers.clear();
        for (const layer of this.autoStationLayers) layer.destroy();
        this.autoStationLayers.clear();
        for (const layer of this.postProcessFogLayers) layer.destroy();
        this.postProcessFogLayers.clear();
        for (const layer of this.rainLayers) layer.destroy();
        this.rainLayers.clear();
        for (const layer of this.particleRainLayers) layer.destroy();
        this.particleRainLayers.clear();
        for (const layer of this.particleSnowLayers) layer.destroy();
        this.particleSnowLayers.clear();
        for (const layer of this.lightningLayers) layer.destroy();
        this.lightningLayers.clear();
        for (const layer of this.cloudLayers) layer.destroy();
        this.cloudLayers.clear();
        for (const menu of this.contextMenus) menu.destroy();
        this.contextMenus.clear();
        for (const layer of this.basicPanelLayers) layer.destroy();
        this.basicPanelLayers.clear();
        for (const layer of this.echartsPieLayers) layer.destroy();
        this.echartsPieLayers.clear();
        for (const layer of this.echartsLinesLayers) layer.destroy();
        this.echartsLinesLayers.clear();
        for (const layer of this.hemisphereRadarLayers) layer.destroy();
        this.hemisphereRadarLayers.clear();
        for (const layer of this.modelLayers) layer.destroy();
        this.modelLayers.clear();
        for (const animation of this.flightAnimations) animation.destroy();
        this.flightAnimations.clear();
        this.destroyNavigationGroup();
        this.navigation?.destroy();
        this.navigation = undefined;
        this.navigationContainer?.classList.remove('wmcs-viewer-navigation');
        this.navigationContainer = undefined;
        this.destroyEarthColorShader();
        if (!this.viewer.isDestroyed()) this.viewer.destroy();
    }

    /** 将罗盘独立展示，并把原生 Viewer 按钮与缩放控件合并为可自动收缩的工具栏。 */
    private createNavigationGroup(): void {
        const container = this.navigationContainer;
        if (!container) return;

        const toolbar = container.querySelector<HTMLElement>('.cesium-viewer-toolbar');
        const pluginContainer = container.querySelector<HTMLElement>('.cesium-widget-cesiumNavigationContainer');
        const navigationControls = pluginContainer?.querySelector<HTMLElement>('.navigation-controls');
        if (!toolbar && !navigationControls) return;

        const group = document.createElement('div');
        group.className = 'wmcs-navigation-group';
        group.setAttribute('role', 'toolbar');
        group.setAttribute('aria-label', '地图工具栏');

        if (toolbar) {
            this.navigationToolbar = toolbar;
            this.navigationToolbarParent = toolbar.parentNode ?? undefined;
            group.appendChild(toolbar);
        }
        if (navigationControls) {
            this.navigationControls = navigationControls;
            this.navigationControlsParent = navigationControls.parentNode ?? undefined;
            group.appendChild(navigationControls);
        }
        container.appendChild(group);
        this.navigationGroup = group;
    }

    /** 销毁前恢复第三方组件原有 DOM 层级，保证各自的 destroy 流程正常执行。 */
    private destroyNavigationGroup(): void {
        if (this.navigationToolbar && this.navigationToolbarParent) {
            this.navigationToolbarParent.appendChild(this.navigationToolbar);
        }
        if (this.navigationControls && this.navigationControlsParent) {
            this.navigationControlsParent.appendChild(this.navigationControls);
        }
        this.navigationGroup?.remove();
        this.navigationGroup = undefined;
        this.navigationToolbar = undefined;
        this.navigationToolbarParent = undefined;
        this.navigationControls = undefined;
        this.navigationControlsParent = undefined;
    }

    private applyEarthColorShader(color?: Color): void {
        if (!color) return;

        const globe = this.viewer.scene.globe;
        if (!globe) return;

        this.originalGlobeMaterial = globe.material;
        this.earthColorMaterial = createEarthColorMaterial(color);
        globe.material = this.earthColorMaterial;
        this.viewer.scene.requestRender();
    }

    private destroyEarthColorShader(): void {
        const material = this.earthColorMaterial;
        if (!material) return;

        const globe = this.viewer.scene.globe;
        if (globe?.material === material) globe.material = this.originalGlobeMaterial;
        if (!material.isDestroyed()) material.destroy();
        this.earthColorMaterial = undefined;
        this.originalGlobeMaterial = undefined;
    }
}
