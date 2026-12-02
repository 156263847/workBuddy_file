/**
 * 区域例外蒙版（mask-layer-region）。
 *
 * 与 mask 模块一样，用自定义 Globe 材质（WmcsMaskRegion）在整个地球上叠加
 * 半透明蒙版；区别是片元着色器会查询「例外区域栅格纹理」，把传入的 GeoJSON
 * 区域挖空——区域内保持原始影像/地形。
 *
 * 为什么不用几何挖孔：Cesium 的多边形几何对跨度接近半球的单个矩形会投影
 * 退化，整块外框连一个三角形都生成不出来（表现为蒙版完全不显示），几何方案
 * 因此必须把外框切成几十块瓦片实体；材质方案逐像素判断，全球覆盖与区域
 * 复杂度都无关，实体数量为 0（只有边界线用贴地折线绘制）。
 *
 * 代价与约束：
 * - 材质只作用于地球表面（影像与地形），不会遮挡 3D Tiles、模型等独立图元；
 * - 同一时间只有一个 Globe 材质，会与 earthColor / MaskLayer 相互覆盖
 *   （后创建者生效）；
 * - 例外区域形状由栅格纹理表达，边缘精度取决于 rasterSize（默认 1024），
 *   需要更锐利的边界可调大该值。
 */
import {
    ArcType,
    Cartesian3,
    Cartesian4,
    Color,
    ColorMaterialProperty,
    ConstantProperty,
    Material,
    Rectangle,
    Resource,
    Viewer
} from 'cesium';
import type { Entity } from 'cesium';
import { parseGeoJsonPolygons } from '../geojson-mask';
import type {
    GeoJsonMaskBounds,
    GeoJsonMaskData,
    GeoJsonMaskPolygon,
    GeoJsonMaskPosition,
    GeoJsonMaskRing,
    GeoJsonMaskStyle
} from '../geojson-mask';

/** 带区域例外的蒙版配置。 */
export interface MaskLayerRegionOptions extends GeoJsonMaskStyle {
    /**
     * 不显示蒙版的区域。支持 GeoJSON Polygon、MultiPolygon、Feature 或
     * FeatureCollection；与 geoJSON、polygons 等价，region 优先。
     */
    region?: GeoJsonMaskData;
    /** 不显示蒙版的区域（等价于 region）。 */
    geoJSON?: GeoJsonMaskData;
    /** 不显示蒙版的区域坐标（面 = [外环, 内环...]，等价于 region 的坐标形式）。 */
    polygons?: GeoJsonMaskPolygon[];
    /** 是否全球蒙版，默认 true；false 时按 bounds（默认中国区域）收窄。 */
    global?: boolean;
    /** 蒙版生效范围，设置后忽略 global。 */
    bounds?: GeoJsonMaskBounds;
    /** 初始整体显隐状态，默认 true。 */
    show?: boolean;
    /** 初始边界线显隐状态，默认 false。 */
    showOutline?: boolean;
    /** 边界线是否贴地，默认 true（蒙版材质本身始终贴合地球表面）。 */
    clampToGround?: boolean;
    /** 非贴地边界线的绘制高度，单位：米，默认 0。 */
    height?: number;
    /** 例外区域栅格纹理长边像素数，默认 1024；越大边界越锐利。 */
    rasterSize?: number;
}

interface ResolvedBounds {
    west: number;
    south: number;
    east: number;
    north: number;
}

const DEFAULT_COLOR = '#000000';
const DEFAULT_OPACITY = 0.6;
const DEFAULT_OUTLINE_COLOR = '#39e09b';
const DEFAULT_OUTLINE_OPACITY = 0.8;
const DEFAULT_OUTLINE_WIDTH = 2;
const DEFAULT_RASTER_SIZE = 1024;
const MIN_RASTER_SIZE = 64;
const MAX_RASTER_SIZE = 4096;
// 材质方案可以精确覆盖 ±180°/±90°，不存在几何方案的极点退化。
const WORLD_BOUNDS: ResolvedBounds = { west: -180, south: -90, east: 180, north: 90 };
// global 为 false 时的兼容外框（与 GeoJsonMaskLayer 保持一致）。
const CHINA_BOUNDS: ResolvedBounds = { west: 72, south: 2, east: 138, north: 56 };
// 区域包围盒外留一点余量，避免区域边界正好压在纹理边缘上。
const RASTER_PADDING_RATIO = 0.02;
const RASTER_PADDING_MIN = 0.002;
const OUTLINE_ENTITY_PREFIX = 'wmcs-mask-region-outline-';
const TEXCOORD_EPSILON = 0.000001;

let layerSequence = 0;

/**
 * 自定义 Globe 片元材质：整球叠加 maskColor，并按经纬度查询例外区域纹理挖孔。
 *
 * Globe 材质的 materialInput.st 是瓦片局部坐标（会被 localized 矩形/影像图集
 * 复用），因此这里用 czm_inverseView 反算片元的 ECEF 坐标再取经纬度。
 */
const MASK_REGION_SHADER_SOURCE = `
uniform vec4 maskColor;
uniform vec4 maskBounds;
uniform vec4 regionBounds;
uniform float hasRegions;
uniform sampler2D regionRaster;

czm_material czm_getMaterial(czm_materialInput materialInput)
{
    czm_material material = czm_getDefaultMaterial(materialInput);
    vec4 correctedColor = czm_gammaCorrect(maskColor);

    vec3 ecef = (czm_inverseView * vec4(-materialInput.positionToEyeEC, 1.0)).xyz;
    float lon = degrees(atan(ecef.y, ecef.x));
    // ⚠ 这里的纬度必须是「大地纬度」（geodetic），不能用 asin(z / |ecef|) —— 那是地心纬度
    //   （geocentric）。WGS84 扁率使两者最多相差 0.19°：折算到地面，拉萨一带约 18 km、
    //   西藏北界约 20 km，会让挖孔整体北移、且随纬度变高偏得更多（看起来还被拉长）。
    //   经度用 atan2 反算是精确的，所以误差只出现在南北向。
    //   椭球面（含经纬高）上的精确关系：tan(φ) = z / (sqrt(x²+y²) · (1 - e²))，
    //   e² = 0.0066943799901413165；带上 0~5 km 地形高度后残差 < 20 m。
    float p = max(length(ecef.xy), 1.0);
    float lat = degrees(atan(ecef.z / (p * (1.0 - 0.0066943799901413165))));

    // 蒙版生效范围：global 为 false 时按 bounds 收窄。
    float alpha = correctedColor.a;
    if (lon < maskBounds.x || lon > maskBounds.z || lat < maskBounds.y || lat > maskBounds.w) {
        alpha = 0.0;
    }

    // 例外区域：纹理中白色（r > 0.5）表示区域内，直接不叠加蒙版。
    if (alpha > 0.0 && hasRegions > 0.5) {
        float spanLon = max(regionBounds.z - regionBounds.x, ${TEXCOORD_EPSILON.toFixed(6)});
        float spanLat = max(regionBounds.w - regionBounds.y, ${TEXCOORD_EPSILON.toFixed(6)});
        float u = (lon - regionBounds.x) / spanLon;
        // 栅格画布以「北在上」绘制，而 Cesium 上传 canvas 时默认启用
        // UNPACK_FLIP_Y_WEBGL（flipY = true），因此纹理 v = 0 对应画布底行，
        // 采样时必须从南向北累加，否则挖孔会沿纬度镜像。
        float v = (lat - regionBounds.y) / spanLat;
        if (u >= 0.0 && u <= 1.0 && v >= 0.0 && v <= 1.0) {
            // Cesium 的片元着色器编译为 GLSL 300，使用 texture() 而非 texture2D()。
            if (texture(regionRaster, vec2(u, v)).r > 0.5) {
                alpha = 0.0;
            }
        }
    }

    material.diffuse = correctedColor.rgb;
    material.alpha = alpha;
    return material;
}
`;

/** 解析蒙版颜色为 Cesium Color，非法 CSS 色值时抛出 TypeError。 */
function resolveColor(value: string | Color | undefined, fallback: Color): Color {
    if (value === undefined) return Color.clone(fallback);
    if (value instanceof Color) return Color.clone(value);
    const parsed = Color.fromCssColorString(value) as Color | undefined;
    if (!parsed) throw new TypeError(`[MaskLayerRegion] Invalid color: "${value}".`);
    return parsed;
}

/** 夹取不透明度到 0~1，非有限数值时回退到 fallback。 */
function clampOpacity(value: number | undefined, fallback: number): number {
    if (value === undefined || !Number.isFinite(value)) return fallback;
    return Math.min(Math.max(value, 0), 1);
}

/** 解析蒙版外框；bounds 优先，其次 global，默认全球。 */
function resolveBounds(bounds: GeoJsonMaskBounds | undefined, global: boolean): ResolvedBounds {
    if (bounds === undefined) return { ...(global ? WORLD_BOUNDS : CHINA_BOUNDS) };
    const value = Array.isArray(bounds)
        ? { west: bounds[0], south: bounds[1], east: bounds[2], north: bounds[3] }
        : bounds;
    const { west, south, east, north } = value;
    if (![west, south, east, north].every((item) => typeof item === 'number' && Number.isFinite(item))) {
        throw new TypeError('[MaskLayerRegion] bounds must contain finite numbers.');
    }
    if (west >= east) throw new RangeError('[MaskLayerRegion] bounds requires west < east.');
    if (south >= north) throw new RangeError('[MaskLayerRegion] bounds requires south < north.');
    if (west < -180 || east > 180 || south < -90 || north > 90) {
        throw new RangeError('[MaskLayerRegion] bounds must lie within [-180, 180] / [-90, 90].');
    }
    return { west, south, east, north };
}

/** 归一化栅格纹理尺寸，限制在 64 ~ 4096 之间。 */
function resolveRasterSize(size: number | undefined): number {
    if (size === undefined || !Number.isFinite(size)) return DEFAULT_RASTER_SIZE;
    return Math.min(Math.max(Math.round(size), MIN_RASTER_SIZE), MAX_RASTER_SIZE);
}

/** 外框转 vec4 uniform（west, south, east, north）。 */
function toBoundsUniform(bounds: ResolvedBounds): Cartesian4 {
    return new Cartesian4(bounds.west, bounds.south, bounds.east, bounds.north);
}

/** 深拷贝面数据，避免外部修改影响图层内部状态。 */
function clonePolygons(polygons: GeoJsonMaskPolygon[]): GeoJsonMaskPolygon[] {
    return polygons.map((polygon) => polygon.map((ring) => ring.map((position): GeoJsonMaskPosition => (
        position.length === 3 ? [position[0], position[1], position[2]] : [position[0], position[1]]
    ))));
}

/**
 * 创建 1×1 空白（全黑）栅格画布，用于没有例外区域的场景。
 *
 * 蒙版采样器直接使用 canvas：Cesium 的 Material 采样器更新函数支持
 * HTMLCanvasElement，会在渲染期自行创建（并释放）对应纹理，
 * 因此无需（也无法）在类型层面依赖 Texture/Sampler。
 */
function createEmptyRasterCanvas(): HTMLCanvasElement {
    const canvas = document.createElement('canvas');
    canvas.width = 1;
    canvas.height = 1;
    const context = canvas.getContext('2d');
    if (context) {
        context.fillStyle = '#000000';
        context.fillRect(0, 0, 1, 1);
    }
    return canvas;
}

/** 把例外区域栅格化为「白 = 区域内」的经纬度纹理，并返回其经纬度包围盒。 */
function rasterizeRegions(
    polygons: GeoJsonMaskPolygon[],
    size: number
): { canvas: HTMLCanvasElement; bounds: ResolvedBounds } | undefined {
    const rings = polygons
        .map((polygon) => polygon[0])
        .filter((ring): ring is GeoJsonMaskRing => !!ring && ring.length >= 3);
    if (!rings.length) return undefined;

    let west = Infinity;
    let south = Infinity;
    let east = -Infinity;
    let north = -Infinity;
    for (const ring of rings) {
        for (const [longitude, latitude] of ring) {
            west = Math.min(west, longitude);
            east = Math.max(east, longitude);
            south = Math.min(south, latitude);
            north = Math.max(north, latitude);
        }
    }
    const padLon = Math.max(RASTER_PADDING_MIN, (east - west) * RASTER_PADDING_RATIO);
    const padLat = Math.max(RASTER_PADDING_MIN, (north - south) * RASTER_PADDING_RATIO);
    const bounds: ResolvedBounds = {
        west: Math.max(WORLD_BOUNDS.west, west - padLon),
        south: Math.max(WORLD_BOUNDS.south, south - padLat),
        east: Math.min(WORLD_BOUNDS.east, east + padLon),
        north: Math.min(WORLD_BOUNDS.north, north + padLat)
    };

    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const context = canvas.getContext('2d');
    if (!context) return undefined;

    const spanLon = Math.max(bounds.east - bounds.west, TEXCOORD_EPSILON);
    const spanLat = Math.max(bounds.north - bounds.south, TEXCOORD_EPSILON);
    context.fillStyle = '#000000';
    context.fillRect(0, 0, size, size);
    context.fillStyle = '#ffffff';
    // 外环与内环共用一条路径，用 evenodd 处理 MultiPolygon 与内环孔洞。
    context.beginPath();
    for (const polygon of polygons) {
        for (const ring of polygon) {
            if (ring.length < 3) continue;
            ring.forEach(([longitude, latitude], index) => {
                const x = ((longitude - bounds.west) / spanLon) * size;
                const y = ((bounds.north - latitude) / spanLat) * size;
                if (index === 0) context.moveTo(x, y);
                else context.lineTo(x, y);
            });
            context.closePath();
        }
    }
    context.fill('evenodd');
    return { canvas, bounds };
}

/**
 * 区域例外蒙版层：整个地球覆盖半透明蒙版，传入的区域保持原始地图。
 *
 * 蒙版颜色/透明度通过 setColor / setOpacity 实时修改；区域通过 setRegion /
 * setData / load 动态替换；边界线由 setOutlineShow / setOutlineColor 等控制。
 * 图层由业务方通过 new MaskLayerRegion(viewer) 或 map.createMaskLayerRegion()
 * 创建，并随 Viewer 一起销毁。
 */
export class MaskLayerRegion {
    private readonly viewer: Viewer;
    private readonly sequence = ++layerSequence;
    private color: Color;
    private opacity: number;
    private outlineColor: Color;
    private outlineOpacity: number;
    private outlineWidth: number;
    private polygons: GeoJsonMaskPolygon[] = [];
    private globalMask: boolean;
    private bounds?: GeoJsonMaskBounds;
    private clampToGround: boolean;
    private height: number;
    private rasterSize: number;
    private visible: boolean;
    private outlineVisible: boolean;
    private material?: Material;
    private previousGlobeMaterial?: Material;
    private applied = false;
    private regionCanvas?: HTMLCanvasElement;
    private regionBounds: ResolvedBounds = { west: 0, south: 0, east: 1, north: 1 };
    private hasRegions = false;
    private outlineEntities: Entity[] = [];
    private loadGeneration = 0;
    private _destroyed = false;

    constructor(viewer: Viewer, options: MaskLayerRegionOptions = {}) {
        if (viewer.isDestroyed()) throw new Error('[MaskLayerRegion] Cannot attach to a destroyed Viewer.');
        this.viewer = viewer;
        this.color = resolveColor(options.color, Color.fromCssColorString(DEFAULT_COLOR));
        this.opacity = clampOpacity(options.opacity, DEFAULT_OPACITY);
        this.outlineColor = resolveColor(options.outlineColor, Color.fromCssColorString(DEFAULT_OUTLINE_COLOR));
        this.outlineOpacity = clampOpacity(options.outlineOpacity, DEFAULT_OUTLINE_OPACITY);
        this.outlineWidth = options.outlineWidth !== undefined && Number.isFinite(options.outlineWidth)
            ? Math.max(0, options.outlineWidth)
            : DEFAULT_OUTLINE_WIDTH;
        this.globalMask = options.global ?? true;
        this.bounds = options.bounds;
        this.clampToGround = options.clampToGround ?? true;
        this.height = Number.isFinite(options.height) ? (options.height as number) : 0;
        this.rasterSize = resolveRasterSize(options.rasterSize);
        this.visible = options.show ?? true;
        this.outlineVisible = options.showOutline ?? false;
        // 提前校验 bounds，避免非法配置潜伏到首次渲染。
        resolveBounds(this.bounds, this.globalMask);

        const initial = options.region ?? options.geoJSON ?? options.polygons;
        if (initial) this.applyData(initial);
        this.syncMask();
        this.rebuildOutlines();
    }

    /** 图层是否已销毁。 */
    get destroyed(): boolean {
        return this._destroyed;
    }

    /** 当前例外区域数量（含 MultiPolygon 拆分出的面）。 */
    get regionCount(): number {
        return this.polygons.length;
    }

    /** 当前整体显隐状态。 */
    get show(): boolean {
        return this.visible;
    }

    /** 属性式显隐控制：layer.show = false 即隐藏蒙版。 */
    set show(value: boolean) {
        this.setShow(value);
    }

    /** 当前边界线显隐状态。 */
    get outlineShow(): boolean {
        return this.outlineVisible;
    }

    /** 属性式边界显隐控制：layer.outlineShow = false 即隐藏边界线。 */
    set outlineShow(value: boolean) {
        this.setOutlineShow(value);
    }

    /** 设置（替换）例外区域数据。 */
    setData(data: GeoJsonMaskData): void {
        this.assertAlive();
        this.applyData(data);
        this.syncMask();
        this.rebuildOutlines();
    }

    /** 替换不显示蒙版的区域（setData 的语义化别名）。 */
    setRegion(region: GeoJsonMaskData): void {
        this.setData(region);
    }

    /** 直接设置例外区域坐标（面 = [外环, 内环...]）。 */
    setPolygons(polygons: GeoJsonMaskPolygon[]): void {
        this.assertAlive();
        if (!Array.isArray(polygons)) {
            throw new TypeError('[MaskLayerRegion] polygons must be an array of GeoJSON polygons.');
        }
        this.polygons = clonePolygons(parseGeoJsonPolygons({ type: 'MultiPolygon', coordinates: polygons }));
        this.syncMask();
        this.rebuildOutlines();
    }

    /** 获取例外区域坐标的深拷贝副本。 */
    getPolygons(): GeoJsonMaskPolygon[] {
        return clonePolygons(this.polygons);
    }

    /** 加载远程 GeoJSON 作为例外区域；加载期间重复调用只有最后一次生效。 */
    async load(url: string): Promise<void> {
        this.assertAlive();
        if (typeof url !== 'string' || !url.trim()) {
            throw new TypeError('[MaskLayerRegion] url must be a non-empty string.');
        }
        const generation = ++this.loadGeneration;
        const json = await Resource.fetchJson({ url: url.trim() });
        if (this._destroyed || generation !== this.loadGeneration) return;
        this.setData(json as GeoJsonMaskData);
    }

    /** 加载远程 GeoJSON 作为不显示蒙版的区域。 */
    loadRegion(url: string): Promise<void> {
        return this.load(url);
    }

    /** 实时更新填充与边界样式。 */
    setStyle(style: GeoJsonMaskStyle): void {
        this.assertAlive();
        if (style.color !== undefined) this.color = resolveColor(style.color, this.color);
        if (style.opacity !== undefined) this.opacity = clampOpacity(style.opacity, this.opacity);
        if (style.outlineColor !== undefined) this.outlineColor = resolveColor(style.outlineColor, this.outlineColor);
        if (style.outlineOpacity !== undefined) this.outlineOpacity = clampOpacity(style.outlineOpacity, this.outlineOpacity);
        if (style.outlineWidth !== undefined && Number.isFinite(style.outlineWidth)) {
            this.outlineWidth = Math.max(0, style.outlineWidth);
        }
        this.applyMaterialUniforms();
        this.applyOutlineStyle();
        this.viewer.scene.requestRender();
    }

    /** 设置蒙版填充颜色（支持 CSS 色值或 Cesium Color），实时生效。 */
    setColor(color: string | Color): void {
        this.setStyle({ color });
    }

    /** 设置蒙版不透明度（0 到 1），实时生效。 */
    setOpacity(opacity: number): void {
        this.setStyle({ opacity });
    }

    /** 设置边界线颜色（支持 CSS 色值或 Cesium Color），实时生效。 */
    setOutlineColor(color: string | Color): void {
        this.setStyle({ outlineColor: color });
    }

    /** 设置边界线不透明度（0 到 1），实时生效。 */
    setOutlineOpacity(opacity: number): void {
        this.setStyle({ outlineOpacity: opacity });
    }

    /** 设置边界线宽度（单位：像素），实时生效。 */
    setOutlineWidth(width: number): void {
        this.setStyle({ outlineWidth: width });
    }

    /** 设置图层整体显隐。 */
    setShow(show: boolean): void {
        this.assertAlive();
        this.visible = show;
        if (this.visible) this.applyGlobeMaterial();
        else this.restoreGlobeMaterial();
        this.applyOutlineVisibility();
        this.viewer.scene.requestRender();
    }

    /** 单独设置边界线显隐；受整体 show 约束。 */
    setOutlineShow(show: boolean): void {
        this.assertAlive();
        this.outlineVisible = show;
        this.applyOutlineVisibility();
        this.viewer.scene.requestRender();
    }

    /** 隐藏蒙版。 */
    hide(): void {
        this.setShow(false);
    }

    /** 设置是否全球蒙版；已设置 bounds 时仍以 bounds 为准。 */
    setGlobal(global: boolean): void {
        this.assertAlive();
        this.globalMask = global;
        this.applyMaterialUniforms();
        this.viewer.scene.requestRender();
    }

    /** 设置蒙版生效范围；传入 undefined 恢复 global 对应的默认范围。 */
    setBounds(bounds?: GeoJsonMaskBounds): void {
        this.assertAlive();
        resolveBounds(bounds, this.globalMask);
        this.bounds = bounds;
        this.applyMaterialUniforms();
        this.viewer.scene.requestRender();
    }

    /** 设置边界线是否贴地（蒙版材质本身始终贴合地球表面）。 */
    setClampToGround(clampToGround: boolean): void {
        this.assertAlive();
        this.clampToGround = clampToGround;
        this.rebuildOutlines();
    }

    /** 设置非贴地边界线的绘制高度。 */
    setHeight(height: number): void {
        this.assertAlive();
        this.height = Number.isFinite(height) ? height : 0;
        this.rebuildOutlines();
    }

    /** 飞向例外区域的经纬度包围盒；没有区域时返回 false 不移动相机。 */
    flyTo(duration = 1.2): Promise<boolean> {
        this.assertAlive();
        const bounds = this.computeRegionsBounds();
        if (!bounds) return Promise.resolve(false);
        const destination = Rectangle.fromDegrees(bounds.west, bounds.south, bounds.east, bounds.north);
        return this.viewer.camera.flyTo({ destination, duration }) ?? Promise.resolve(false);
    }

    /** 销毁图层：恢复原始地球材质并移除边界线（栅格纹理由 Cesium 随材质释放）。 */
    destroy(): void {
        if (this._destroyed) return;
        this.loadGeneration++;
        this.removeOutlines();
        this.restoreGlobeMaterial();
        if (this.material && !this.material.isDestroyed()) this.material.destroy();
        this.material = undefined;
        this.regionCanvas = undefined;
        this._destroyed = true;
    }

    // ── 内部实现 ────────────────────────────────────────────────────────────

    private applyData(data: GeoJsonMaskData | GeoJsonMaskPolygon[]): void {
        this.polygons = clonePolygons(parseGeoJsonPolygons(data));
    }

    /** 重建栅格画布与材质 uniforms，把最新区域写入着色器。 */
    private syncMask(): void {
        const raster = rasterizeRegions(this.polygons, this.rasterSize);
        this.regionCanvas = raster?.canvas ?? createEmptyRasterCanvas();
        this.regionBounds = raster?.bounds ?? { west: 0, south: 0, east: 1, north: 1 };
        this.hasRegions = !!raster;
        if (!this.material || this.material.isDestroyed()) {
            this.material = this.createMaterial();
        }
        this.applyMaterialUniforms();
        if (this.visible) this.applyGlobeMaterial();
        else this.restoreGlobeMaterial();
        this.viewer.scene.requestRender();
    }

    /** 创建蒙版 Globe 材质；alpha 与原始影像混合，地球本体保持不透明。 */
    private createMaterial(): Material {
        return new Material({
            strict: true,
            translucent: false,
            fabric: {
                type: 'WmcsMaskRegion',
                uniforms: {
                    maskColor: Color.fromAlpha(this.color, this.opacity),
                    maskBounds: toBoundsUniform(resolveBounds(this.bounds, this.globalMask)),
                    regionBounds: toBoundsUniform(this.regionBounds),
                    hasRegions: this.hasRegions ? 1 : 0,
                    // 采样器直接用 canvas，Cesium 会在渲染期把它上传成纹理
                    // （默认 flipY = true，所以着色器里的 v 必须自南向北累加）。
                    regionRaster: this.regionCanvas ?? createEmptyRasterCanvas()
                },
                source: MASK_REGION_SHADER_SOURCE
            }
        });
    }

    /** 把颜色、透明度、外框与栅格画布写入材质 uniforms，不重建材质。 */
    private applyMaterialUniforms(): void {
        const material = this.material;
        if (!material || material.isDestroyed()) return;
        material.uniforms.maskColor = Color.fromAlpha(this.color, this.opacity);
        material.uniforms.maskBounds = toBoundsUniform(resolveBounds(this.bounds, this.globalMask));
        material.uniforms.regionBounds = toBoundsUniform(this.regionBounds);
        material.uniforms.hasRegions = this.hasRegions ? 1 : 0;
        material.uniforms.regionRaster = this.regionCanvas ?? createEmptyRasterCanvas();
    }

    /** 按当前显隐状态应用/恢复 Globe 材质。 */
    private applyGlobeMaterial(): void {
        const globe = this.viewer.scene.globe;
        if (!globe) return;
        if (!this.applied) {
            this.previousGlobeMaterial = globe.material;
            this.applied = true;
        }
        if (!this.material || this.material.isDestroyed()) return;
        globe.material = this.material;
        this.viewer.scene.requestRender();
    }

    /** 恢复应用蒙版前的原始 Globe 材质（材质已被外部替换时跳过）。 */
    private restoreGlobeMaterial(): void {
        const globe = this.viewer.scene.globe;
        if (globe && this.applied && globe.material === this.material) {
            globe.material = this.previousGlobeMaterial;
        }
        this.applied = false;
    }

    /** 重建例外区域边界线（贴地折线；Entity polygon 的 outline 贴地时不生效）。 */
    private rebuildOutlines(): void {
        this.removeOutlines();
        this.polygons.forEach((polygon, polygonIndex) => {
            polygon.forEach((ring, ringIndex) => {
                if (ring.length < 2) return;
                this.outlineEntities.push(this.viewer.entities.add({
                    id: `${OUTLINE_ENTITY_PREFIX}${this.sequence}-${polygonIndex}-${ringIndex}`,
                    show: this.visible && this.outlineVisible,
                    polyline: {
                        positions: ring.map((position) => Cartesian3.fromDegrees(
                            position[0],
                            position[1],
                            position[2] ?? this.height
                        )),
                        width: this.outlineWidth,
                        material: Color.fromAlpha(this.outlineColor, this.outlineOpacity),
                        clampToGround: this.clampToGround,
                        // GroundPolylineGeometry 仅支持 GEODESIC/RHUMB；NONE 会让 Worker
                        // 未创建测地线对象并在读取 surfaceDistance 时中断渲染。
                        arcType: ArcType.GEODESIC
                    }
                }));
            });
        });
    }

    private applyOutlineStyle(): void {
        for (const entity of this.outlineEntities) {
            const polyline = entity.polyline;
            if (!polyline) continue;
            polyline.material = new ColorMaterialProperty(Color.fromAlpha(this.outlineColor, this.outlineOpacity));
            polyline.width = new ConstantProperty(this.outlineWidth);
        }
    }

    private applyOutlineVisibility(): void {
        for (const entity of this.outlineEntities) {
            entity.show = this.visible && this.outlineVisible;
        }
    }

    private removeOutlines(): void {
        for (const entity of this.outlineEntities) this.viewer.entities.remove(entity);
        this.outlineEntities = [];
    }

    /** 计算所有例外区域的经纬度包围盒。 */
    private computeRegionsBounds(): ResolvedBounds | undefined {
        let west = Infinity;
        let south = Infinity;
        let east = -Infinity;
        let north = -Infinity;
        for (const polygon of this.polygons) {
            for (const position of polygon[0] ?? []) {
                west = Math.min(west, position[0]);
                south = Math.min(south, position[1]);
                east = Math.max(east, position[0]);
                north = Math.max(north, position[1]);
            }
        }
        return Number.isFinite(west) && Number.isFinite(north) ? { west, south, east, north } : undefined;
    }

    private assertAlive(): void {
        if (this._destroyed) throw new Error('[MaskLayerRegion] Layer has been destroyed.');
    }
}

