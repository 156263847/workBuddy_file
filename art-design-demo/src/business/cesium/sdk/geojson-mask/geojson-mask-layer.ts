/**
 * GeoJSON 反选遮罩图层（geojson-mask）。
 *
 * 以「外框挖孔」的方式实现遮罩：遮罩面覆盖整个地球（或自定义外框），
 * 并把 GeoJSON 区域（Polygon/MultiPolygon，含内环）作为孔洞挖空——
 * 区域内保持原始影像、区域外被半透明深色覆盖，用于突出展示关注区域。
 * 与 mask（整个地球蒙版）相比，本图层按矢量轮廓精确挖孔；
 * 与 region（区域多边形）相比，本图层填充的是区域之外的部分。
 *
 * 实现要点：
 * - 外框矩形与 GeoJSON 各面（含内环，可多级嵌套）组成单个 PolygonHierarchy，
 *   由一个 Entity 多边形绘制，孔洞环方向由 Cesium 自动归一化；
 * - 贴地时使用 HeightReference.CLAMP_TO_GROUND 并指定 classificationType，
 *   默认同时分类地形与 3D Tiles，贴合地形起伏；
 * - 边界线单独用贴地折线绘制（Entity polygon 的 outline 在贴地时不生效）；
 * - 样式（填充/边界颜色、透明度、线宽）运行期实时更新，无需重建几何。
 */
import {
    ArcType,
    Cartesian3,
    ClassificationType,
    Color,
    ColorMaterialProperty,
    ConstantProperty,
    Entity,
    HeightReference,
    PolygonHierarchy,
    Rectangle,
    Resource,
    Viewer
} from 'cesium';
import type {
    GeoJsonMaskBounds,
    GeoJsonMaskClassification,
    GeoJsonMaskData,
    GeoJsonMaskLayerOptions,
    GeoJsonMaskPolygon,
    GeoJsonMaskPosition,
    GeoJsonMaskRing,
    GeoJsonMaskStyle
} from './types';

// 默认样式：深蓝遮罩 + 亮绿边界（与 mars3d geojson/mask 示例观感一致）。
const DEFAULT_COLOR = '#021a4f';
const DEFAULT_OPACITY = 0.9;
const DEFAULT_OUTLINE_COLOR = '#39e09b';
const DEFAULT_OUTLINE_OPACITY = 0.8;
const DEFAULT_OUTLINE_WIDTH = 2;
// 全球外框：全球遮罩时覆盖整个地球可视范围。
// Cesium 的多边形几何在接近 ±90° 极点时会出现数值退化，尤其是把整块
// 全球矩形直接交给 PolygonHierarchy 时可能完全不生成三角形。将南北边
// 放在 ±85° 并按经度拆块，可以稳定覆盖常规 3D 地球视图；极区在相机
// 常规视角下不可见，也不会影响区域蒙版的使用效果。
const WORLD_BOUNDS: ResolvedBounds = {
    west: -179.9999,
    south: -85,
    east: 179.9999,
    north: 85
};
const WORLD_LONGITUDE_SEGMENTS = 12;
const WORLD_LATITUDE_SEGMENTS = 4;
// 全球遮罩的孔洞块与区域边界保留间距，避免孔洞贴住父多边形边缘后形成
// 无效 PolygonHierarchy。度数下限兼顾小区域，上限避免显著扩大中心块。
const REGION_BOUNDS_PADDING_MIN = 0.25;
const REGION_BOUNDS_PADDING_MAX = 2;
// 中国区域外框：global 为 false 时的默认范围（略大于国界包围盒，性能更优）。
const CHINA_BOUNDS: ResolvedBounds = { west: 72, south: 2, east: 138, north: 56 };
// 单个多边形可稳定三角化的安全跨度；超过后必须拆块（见 buildMaskTiles）。
const MAX_SINGLE_LONGITUDE_SPAN = 90;
const MAX_SINGLE_LATITUDE_SPAN = 90;
// 实体 id 前缀，避免与其他业务实体冲突。
const ENTITY_PREFIX = 'wmcs-geojson-mask-';

// 贴地分类目标映射。
const CLASSIFICATION_TYPES: Record<GeoJsonMaskClassification, ClassificationType> = {
    terrain: ClassificationType.TERRAIN,
    tile3d: ClassificationType.CESIUM_3D_TILE,
    both: ClassificationType.BOTH
};

interface ResolvedBounds {
    west: number;
    south: number;
    east: number;
    north: number;
}

interface MaskTile {
    bounds: ResolvedBounds;
    holes: PolygonHierarchy[];
}

/** 解析颜色为 Cesium Color，非法 CSS 色值时抛出 TypeError。 */
function resolveColor(value: string | Color, fallback: string | Color): Color {
    if (value instanceof Color) return Color.clone(value);
    if (typeof value !== 'string') {
        throw new TypeError('[GeoJsonMaskLayer] Color must be a CSS string or Cesium Color.');
    }
    const parsed = Color.fromCssColorString(value) as Color | undefined;
    if (!parsed) {
        throw new TypeError(`[GeoJsonMaskLayer] Invalid color: "${value}".`);
    }
    return parsed;
}

/** 夹取不透明度到 0~1，非有限数值时回退到 fallback。 */
function clampOpacity(value: number, fallback: number): number {
    if (!Number.isFinite(value)) return fallback;
    return Math.min(Math.max(value, 0), 1);
}

/** 解析遮罩外框；global 为 true 时返回全球范围，bounds 存在时优先生效。 */
function resolveBounds(bounds: GeoJsonMaskBounds | undefined, global: boolean): ResolvedBounds {
    if (bounds === undefined) return { ...(global ? WORLD_BOUNDS : CHINA_BOUNDS) };
    const value = Array.isArray(bounds)
        ? { west: bounds[0], south: bounds[1], east: bounds[2], north: bounds[3] }
        : bounds;
    const { west, south, east, north } = value;
    if (![west, south, east, north].every((item) => typeof item === 'number' && Number.isFinite(item))) {
        throw new TypeError('[GeoJsonMaskLayer] bounds must contain finite numbers.');
    }
    if (west >= east) throw new RangeError('[GeoJsonMaskLayer] bounds requires west < east.');
    if (south >= north) throw new RangeError('[GeoJsonMaskLayer] bounds requires south < north.');
    if (west < -180 || east > 180 || south < -90 || north > 90) {
        throw new RangeError('[GeoJsonMaskLayer] bounds must lie within [-180, 180] / [-90, 90].');
    }
    return { west, south, east, north };
}

/** 外框跨度过大时 Cesium 无法生成三角网，需要拆块绘制。 */
function needsTiling(bounds: ResolvedBounds): boolean {
    return (bounds.east - bounds.west) > MAX_SINGLE_LONGITUDE_SPAN
        || (bounds.north - bounds.south) > MAX_SINGLE_LATITUDE_SPAN;
}

/** 校验并规范化单个面环：去除闭合点、检查坐标取值范围与最少点数。 */
function parseRing(value: unknown, label: string): GeoJsonMaskRing {
    if (!Array.isArray(value)) {
        throw new TypeError(`[GeoJsonMaskLayer] ${label} must be an array of positions.`);
    }
    const positions: GeoJsonMaskPosition[] = [];
    for (const entry of value as unknown[]) {
        if (!Array.isArray(entry) || (entry.length !== 2 && entry.length !== 3)) {
            throw new TypeError(`[GeoJsonMaskLayer] ${label} positions must be [lng, lat] or [lng, lat, alt].`);
        }
        const longitude = entry[0];
        const latitude = entry[1];
        const altitude = entry[2];
        if (typeof longitude !== 'number' || !Number.isFinite(longitude)
            || typeof latitude !== 'number' || !Number.isFinite(latitude)) {
            throw new TypeError(`[GeoJsonMaskLayer] ${label} positions must contain finite numbers.`);
        }
        if (longitude < -180 || longitude > 180 || latitude < -90 || latitude > 90) {
            throw new RangeError(`[GeoJsonMaskLayer] ${label} position [${longitude}, ${latitude}] is out of range.`);
        }
        let position: GeoJsonMaskPosition;
        if (altitude === undefined) {
            position = [longitude, latitude];
        } else if (typeof altitude === 'number' && Number.isFinite(altitude)) {
            position = [longitude, latitude, altitude];
        } else {
            throw new TypeError(`[GeoJsonMaskLayer] ${label} altitude must be a finite number.`);
        }

        // GroundPolyline 无法处理零长度线段，过滤 GeoJSON 中相邻的重复坐标。
        const previous = positions[positions.length - 1];
        if (!previous || previous[0] !== longitude || previous[1] !== latitude) {
            positions.push(position);
        }
    }
    // 首尾重合的闭合点由 Cesium 内部处理，这里去掉以避免重复顶点。
    const first = positions[0];
    const last = positions[positions.length - 1];
    if (positions.length > 1 && first && last && first[0] === last[0] && first[1] === last[1]) {
        positions.pop();
    }
    if (positions.length < 3) {
        throw new RangeError(`[GeoJsonMaskLayer] ${label} requires at least 3 positions.`);
    }
    return positions;
}

/** 校验并规范化单个面（外环 + 可选内环）。 */
function parsePolygon(value: unknown, label: string): GeoJsonMaskPolygon {
    if (!Array.isArray(value) || !value.length) {
        throw new RangeError(`[GeoJsonMaskLayer] ${label} has no rings.`);
    }
    return (value as unknown[]).map((ring, ringIndex) => parseRing(ring, `${label} ring ${ringIndex}`));
}

/** 解析 GeoJSON 面几何（Polygon / MultiPolygon）。 */
function parseGeometry(item: { type?: string; coordinates?: unknown }, label: string): GeoJsonMaskPolygon[] {
    if (item.type === 'Polygon') return [parsePolygon(item.coordinates, label)];
    if (item.type === 'MultiPolygon') {
        if (!Array.isArray(item.coordinates) || !item.coordinates.length) {
            throw new RangeError(`[GeoJsonMaskLayer] ${label} has no polygons.`);
        }
        return (item.coordinates as unknown[]).map((polygon, index) => parsePolygon(polygon, `${label} polygon ${index}`));
    }
    throw new TypeError(`[GeoJsonMaskLayer] ${label} geometry must be Polygon or MultiPolygon.`);
}

/** 解析 GeoJSON 数据（FeatureCollection / Feature / Polygon / MultiPolygon）。 */
function parseGeoJson(data: unknown): GeoJsonMaskPolygon[] {
    if (!data || typeof data !== 'object') {
        throw new TypeError('[GeoJsonMaskLayer] GeoJSON data must be an object.');
    }
    const item = data as { type?: string; geometry?: unknown; features?: unknown; coordinates?: unknown };
    if (item.type === 'FeatureCollection') {
        if (!Array.isArray(item.features) || !item.features.length) {
            throw new RangeError('[GeoJsonMaskLayer] FeatureCollection must contain at least one feature.');
        }
        return (item.features as unknown[]).flatMap((feature, index) => {
            const value = feature as { type?: string; geometry?: unknown };
            if (!value || value.type !== 'Feature' || !value.geometry || typeof value.geometry !== 'object') {
                throw new TypeError(`[GeoJsonMaskLayer] Feature ${index} must be a GeoJSON Feature with geometry.`);
            }
            return parseGeometry(value.geometry as { type?: string; coordinates?: unknown }, `feature ${index}`);
        });
    }
    if (item.type === 'Feature') {
        if (!item.geometry || typeof item.geometry !== 'object') {
            throw new TypeError('[GeoJsonMaskLayer] Feature must contain a geometry.');
        }
        return parseGeometry(item.geometry as { type?: string; coordinates?: unknown }, 'feature');
    }
    return parseGeometry(item, 'geometry');
}

/** 深拷贝面数据，避免外部修改影响图层内部状态。 */
function clonePolygon(polygon: GeoJsonMaskPolygon): GeoJsonMaskPolygon {
    return polygon.map((ring) => ring.map((position): GeoJsonMaskPosition => (
        position.length === 3 ? [position[0], position[1], position[2]] : [position[0], position[1]]
    )));
}

/**
 * 解析 GeoJSON 数据为遮罩面数组（校验并规范化 Polygon / MultiPolygon /
 * Feature / FeatureCollection）。供本图层与材质方案的 mask-layer-region 复用，
 * 保证两个组件对同一份数据的校验与坐标处理完全一致。
 */
export function parseGeoJsonPolygons(data: unknown): GeoJsonMaskPolygon[] {
    return parseGeoJson(data);
}

/**
 * GeoJSON 反选遮罩图层：区域外覆盖半透明遮罩，区域内保持原样并高亮边界。
 *
 * 通过 setData / setPolygons / load（远程 GeoJSON）设置遮罩区域；
 * setStyle / setColor / setOpacity / setOutlineColor / setOutlineOpacity /
 * setOutlineWidth 实时更新样式；setGlobal / setBounds / setClampToGround 调整
 * 外框与贴地方式（会重建几何）；setShow / setOutlineShow 控制显隐；
 * flyTo 定位到遮罩区域包围盒。图层由业务方通过 new GeoJsonMaskLayer(viewer)
 * 或 map.createGeoJsonMaskLayer() 创建，随 Viewer 一起销毁。
 */
export class GeoJsonMaskLayer {
    private readonly viewer: Viewer;
    private polygons: GeoJsonMaskPolygon[] = [];
    private color: Color;
    private opacity: number;
    private outlineColor: Color;
    private outlineOpacity: number;
    private outlineWidth: number;
    private globalMask: boolean;
    private bounds?: GeoJsonMaskBounds;
    private clampToGround: boolean;
    private classification: GeoJsonMaskClassification;
    private height: number;
    private zIndex: number;
    private visible: boolean;
    private outlineVisible: boolean;
    private polygonEntities: Entity[] = [];
    private outlineEntities: Entity[] = [];
    private loadGeneration = 0;
    private _destroyed = false;

    constructor(viewer: Viewer, options: GeoJsonMaskLayerOptions = {}) {
        if (viewer.isDestroyed()) throw new Error('[GeoJsonMaskLayer] Cannot attach to a destroyed Viewer.');
        this.viewer = viewer;
        this.color = resolveColor(options.color ?? DEFAULT_COLOR, DEFAULT_COLOR);
        this.opacity = clampOpacity(options.opacity ?? DEFAULT_OPACITY, DEFAULT_OPACITY);
        this.outlineColor = resolveColor(options.outlineColor ?? DEFAULT_OUTLINE_COLOR, DEFAULT_OUTLINE_COLOR);
        this.outlineOpacity = clampOpacity(options.outlineOpacity ?? DEFAULT_OUTLINE_OPACITY, DEFAULT_OUTLINE_OPACITY);
        this.outlineWidth = Number.isFinite(options.outlineWidth)
            ? Math.max(0, options.outlineWidth as number)
            : DEFAULT_OUTLINE_WIDTH;
        this.globalMask = options.global ?? true;
        this.bounds = options.bounds;
        this.clampToGround = options.clampToGround ?? true;
        this.classification = options.classification ?? 'both';
        this.height = Number.isFinite(options.height) ? (options.height as number) : 0;
        this.zIndex = Number.isFinite(options.zIndex) ? (options.zIndex as number) : 0;
        this.visible = options.show ?? true;
        this.outlineVisible = options.showOutline ?? true;
        // 提前校验外框参数，避免非法配置潜伏到重建时才暴露。
        resolveBounds(this.bounds, this.globalMask);

        const initial = options.geoJSON ?? options.polygons;
        if (initial) this.setData(initial as GeoJsonMaskData);
    }

    /** 图层是否已销毁。 */
    get destroyed(): boolean {
        return this._destroyed;
    }

    /** 当前遮罩区域数量（GeoJSON 面数量，含 MultiPolygon）。 */
    get regionCount(): number {
        return this.polygons.length;
    }

    /** 当前整体显隐状态。 */
    get show(): boolean {
        return this.visible;
    }

    /** 属性式显隐控制：layer.show = false 即隐藏。 */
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

    /**
     * 加载远程 GeoJSON（FeatureCollection / Feature / Polygon / MultiPolygon）。
     * 加载期间重复调用只有最后一次生效，销毁或再次设置数据后旧结果自动丢弃。
     */
    async load(url: string): Promise<void> {
        this.assertAlive();
        if (typeof url !== 'string' || !url.trim()) {
            throw new TypeError('[GeoJsonMaskLayer] url must be a non-empty string.');
        }
        const generation = ++this.loadGeneration;
        const json = await Resource.fetchJson({ url: url.trim() });
        if (this._destroyed || generation !== this.loadGeneration) return;
        this.setData(json as GeoJsonMaskData);
    }

    /** 设置（替换）遮罩区域数据。 */
    setData(data: GeoJsonMaskData): void {
        this.assertAlive();
        this.applyPolygons(parseGeoJson(data));
    }

    /** 直接设置遮罩区域坐标（面 = [外环, 内环...]，等价于 setData 的坐标形式）。 */
    setPolygons(polygons: GeoJsonMaskPolygon[]): void {
        this.assertAlive();
        if (!Array.isArray(polygons)) {
            throw new TypeError('[GeoJsonMaskLayer] polygons must be an array of GeoJSON polygons.');
        }
        const parsed = polygons.map((polygon, index) => parsePolygon(polygon, `polygon ${index}`));
        this.applyPolygons(parsed);
    }

    /** 获取遮罩区域坐标的深拷贝副本。 */
    getPolygons(): GeoJsonMaskPolygon[] {
        return this.polygons.map(clonePolygon);
    }

    /** 实时更新填充与边界样式，已有几何立即生效。 */
    setStyle(style: GeoJsonMaskStyle): void {
        this.assertAlive();
        if (style.color !== undefined) this.color = resolveColor(style.color, this.color);
        if (style.opacity !== undefined) this.opacity = clampOpacity(style.opacity, this.opacity);
        if (style.outlineColor !== undefined) this.outlineColor = resolveColor(style.outlineColor, this.outlineColor);
        if (style.outlineOpacity !== undefined) this.outlineOpacity = clampOpacity(style.outlineOpacity, this.outlineOpacity);
        if (style.outlineWidth !== undefined && Number.isFinite(style.outlineWidth)) {
            this.outlineWidth = Math.max(0, style.outlineWidth);
        }
        this.applyStyle();
        this.viewer.scene.requestRender();
    }

    /** 设置遮罩填充颜色（支持 CSS 色值或 Cesium Color），实时生效。 */
    setColor(color: string | Color): void {
        this.setStyle({ color });
    }

    /** 设置遮罩填充不透明度（0 到 1），实时生效。 */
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
        this.applyVisibility();
        this.viewer.scene.requestRender();
    }

    /** 单独设置边界线显隐；受整体 show 约束。 */
    setOutlineShow(show: boolean): void {
        this.assertAlive();
        this.outlineVisible = show;
        this.applyVisibility();
        this.viewer.scene.requestRender();
    }

    /** 隐藏图层。 */
    hide(): void {
        this.setShow(false);
    }

    /** 设置是否全球遮罩（重建几何）；已设置 bounds 时外框仍以 bounds 为准。 */
    setGlobal(global: boolean): void {
        this.assertAlive();
        const resolvedBounds = resolveBounds(this.bounds, global);
        this.assertPolygonsInsideBounds(resolvedBounds);
        this.globalMask = global;
        this.rebuild();
    }

    /** 设置自定义遮罩外框（重建几何）；传入 undefined 恢复 global 对应的默认外框。 */
    setBounds(bounds?: GeoJsonMaskBounds): void {
        this.assertAlive();
        const resolvedBounds = resolveBounds(bounds, this.globalMask);
        this.assertPolygonsInsideBounds(resolvedBounds);
        this.bounds = bounds;
        this.rebuild();
    }

    /** 设置遮罩是否贴地（重建几何）。 */
    setClampToGround(clampToGround: boolean): void {
        this.assertAlive();
        this.clampToGround = clampToGround;
        this.rebuild();
    }

    /** 清除全部遮罩区域（保留图层配置）。 */
    clear(): void {
        this.assertAlive();
        this.applyPolygons([]);
    }

    /** 飞向遮罩区域（挖孔面）的经纬度包围盒；无区域时返回 false 不移动相机。 */
    flyTo(duration = 1.2): Promise<boolean> {
        this.assertAlive();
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
        if (!Number.isFinite(west) || !Number.isFinite(north)) return Promise.resolve(false);
        const destination = Rectangle.fromDegrees(west, south, east, north);
        return this.viewer.camera.flyTo({ destination, duration }) ?? Promise.resolve(false);
    }

    /** 销毁图层并移除全部实体；已销毁的实例不可复用。 */
    destroy(): void {
        if (this._destroyed) return;
        this.loadGeneration++;
        this.removeEntities();
        this._destroyed = true;
    }

    // ── 内部实现 ────────────────────────────────────────────────────────────

    private applyPolygons(polygons: GeoJsonMaskPolygon[]): void {
        // 在替换内部数据前校验外框包含关系，避免失败调用留下半更新状态。
        this.assertPolygonsInsideBounds(resolveBounds(this.bounds, this.globalMask), polygons);
        this.polygons = polygons.map(clonePolygon);
        this.rebuild();
    }

    /** 按当前配置与外框重建遮罩多边形与边界线。 */
    private rebuild(): void {
        this.removeEntities();
        if (this._destroyed || !this.polygons.length) return;

        // 孔洞：每个 GeoJSON 面作为外框上的一个孔（内环再作为孔中孔嵌套）。
        const holes = this.polygons.map((polygon) => {
            const exterior = polygon[0] ?? [];
            const interiors = polygon.slice(1);
            return new PolygonHierarchy(
                this.toCartesians(exterior),
                interiors.map((ring) => new PolygonHierarchy(this.toCartesians(ring)))
            );
        });

        const tiles = this.buildMaskTiles(holes);
        this.polygonEntities = tiles.map((tile, index) => this.viewer.entities.add({
            id: `${ENTITY_PREFIX}polygon-${index}`,
            show: this.visible,
            polygon: {
                hierarchy: new PolygonHierarchy(this.boundsCartesians(tile.bounds), tile.holes),
                material: Color.fromAlpha(this.color, this.opacity),
                heightReference: this.clampToGround ? HeightReference.CLAMP_TO_GROUND : HeightReference.NONE,
                // Cesium 要求设置 height 才会处理 heightReference；贴地时
                // 由 CLAMP_TO_GROUND 忽略绝对高度，但不能省略该字段。
                height: this.height,
                ...(this.clampToGround
                    ? { classificationType: CLASSIFICATION_TYPES[this.classification] }
                    : {}),
                zIndex: this.zIndex
            }
        }));

        // 边界线：外环与内环各一条贴地折线（贴地多边形自身的 outline 不生效）。
        this.outlineEntities = [];
        this.polygons.forEach((polygon, polygonIndex) => {
            polygon.forEach((ring, ringIndex) => {
                if (ring.length < 2) return;
                this.outlineEntities.push(this.viewer.entities.add({
                    id: `${ENTITY_PREFIX}outline-${polygonIndex}-${ringIndex}`,
                    show: this.visible && this.outlineVisible,
                    polyline: {
                        positions: this.toCartesians(ring, true),
                        width: this.outlineWidth,
                        material: Color.fromAlpha(this.outlineColor, this.outlineOpacity),
                        clampToGround: this.clampToGround,
                        // GroundPolylineGeometry 仅支持 GEODESIC/RHUMB；NONE 会导致 Worker
                        // 未创建测地线对象，并在读取 surfaceDistance 时中断场景渲染。
                        arcType: ArcType.GEODESIC
                    }
                }));
            });
        });
    }

    /**
     * 构建互不重叠的遮罩分区。
     *
     * 大跨度外框（接近半球/全球）不能作为单个球面多边形三角化：Cesium 的多边形
     * 几何会因超大投影退化而完全不生成三角形（表现为蒙版不显示），实测 160°×150°
     * 仍可渲染、200°×170° 就不出图，因此超过安全跨度时统一拆块。外围拆成小矩形，
     * 所有孔洞放在一个完整包含区域的中心块里：不能按中心点把孔洞塞进固定网格，
     * 因为跨网格的孔洞会落到父多边形之外并产生随机三角碎片。
     */
    private buildMaskTiles(holes: PolygonHierarchy[]): MaskTile[] {
        const outerBounds = resolveBounds(this.bounds, this.globalMask);
        this.assertPolygonsInsideBounds(outerBounds);
        if (!needsTiling(outerBounds)) {
            return [{ bounds: outerBounds, holes }];
        }

        const regionBounds = this.paddedRegionBounds(outerBounds);
        const tiles: MaskTile[] = [{ bounds: regionBounds, holes }];

        // 上下带覆盖完整经度；中间带只补中心块左右两侧，四部分无面积重叠。
        this.appendRectangleTiles(tiles, {
            west: outerBounds.west,
            south: outerBounds.south,
            east: outerBounds.east,
            north: regionBounds.south
        });
        this.appendRectangleTiles(tiles, {
            west: outerBounds.west,
            south: regionBounds.north,
            east: outerBounds.east,
            north: outerBounds.north
        });
        this.appendRectangleTiles(tiles, {
            west: outerBounds.west,
            south: regionBounds.south,
            east: regionBounds.west,
            north: regionBounds.north
        });
        this.appendRectangleTiles(tiles, {
            west: regionBounds.east,
            south: regionBounds.south,
            east: outerBounds.east,
            north: regionBounds.north
        });
        return tiles;
    }

    /** 计算能够完整包住所有区域外环的中心块，并留出稳定的三角剖分间距。 */
    private paddedRegionBounds(outerBounds: ResolvedBounds): ResolvedBounds {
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
        const longitudePadding = Math.min(
            REGION_BOUNDS_PADDING_MAX,
            Math.max(REGION_BOUNDS_PADDING_MIN, (east - west) * 0.05)
        );
        const latitudePadding = Math.min(
            REGION_BOUNDS_PADDING_MAX,
            Math.max(REGION_BOUNDS_PADDING_MIN, (north - south) * 0.05)
        );
        const result = {
            west: Math.max(outerBounds.west, west - longitudePadding),
            south: Math.max(outerBounds.south, south - latitudePadding),
            east: Math.min(outerBounds.east, east + longitudePadding),
            north: Math.min(outerBounds.north, north + latitudePadding)
        };
        this.assertPolygonsInsideBounds(result);
        return result;
    }

    /** 将无孔洞矩形按全球网格的最大步长继续细分，避免大跨度球面退化。 */
    private appendRectangleTiles(tiles: MaskTile[], bounds: ResolvedBounds): void {
        if (bounds.west >= bounds.east || bounds.south >= bounds.north) return;
        const maxLongitudeSpan = (WORLD_BOUNDS.east - WORLD_BOUNDS.west) / WORLD_LONGITUDE_SEGMENTS;
        const maxLatitudeSpan = (WORLD_BOUNDS.north - WORLD_BOUNDS.south) / WORLD_LATITUDE_SEGMENTS;
        const longitudeSegments = Math.max(1, Math.ceil((bounds.east - bounds.west) / maxLongitudeSpan));
        const latitudeSegments = Math.max(1, Math.ceil((bounds.north - bounds.south) / maxLatitudeSpan));
        const longitudeStep = (bounds.east - bounds.west) / longitudeSegments;
        const latitudeStep = (bounds.north - bounds.south) / latitudeSegments;
        for (let latitudeIndex = 0; latitudeIndex < latitudeSegments; latitudeIndex++) {
            for (let longitudeIndex = 0; longitudeIndex < longitudeSegments; longitudeIndex++) {
                tiles.push({
                    bounds: {
                        west: bounds.west + longitudeIndex * longitudeStep,
                        south: bounds.south + latitudeIndex * latitudeStep,
                        east: longitudeIndex === longitudeSegments - 1
                            ? bounds.east
                            : bounds.west + (longitudeIndex + 1) * longitudeStep,
                        north: latitudeIndex === latitudeSegments - 1
                            ? bounds.north
                            : bounds.south + (latitudeIndex + 1) * latitudeStep
                    },
                    holes: []
                });
            }
        }
    }

    /** 自定义外框必须严格包含孔洞，否则 Cesium 会生成未定义的三角剖分结果。 */
    private assertPolygonsInsideBounds(bounds: ResolvedBounds, polygons = this.polygons): void {
        for (const polygon of polygons) {
            for (const ring of polygon) {
                for (const [longitude, latitude] of ring) {
                    if (longitude <= bounds.west || longitude >= bounds.east
                        || latitude <= bounds.south || latitude >= bounds.north) {
                        throw new RangeError(
                            '[GeoJsonMaskLayer] Every polygon position must lie strictly inside the mask bounds.'
                        );
                    }
                }
            }
        }
    }

    /** 外框矩形（逆时针）坐标。 */
    private boundsCartesians({ west, south, east, north }: ResolvedBounds): Cartesian3[] {
        return [
            Cartesian3.fromDegrees(west, south),
            Cartesian3.fromDegrees(east, south),
            Cartesian3.fromDegrees(east, north),
            Cartesian3.fromDegrees(west, north)
        ];
    }

    /** 面环转笛卡尔坐标；close 为 true 时补上首点形成闭合折线。 */
    private toCartesians(ring: GeoJsonMaskRing, close = false): Cartesian3[] {
        const positions = ring.map((position) => (
            Cartesian3.fromDegrees(position[0], position[1], position[2] ?? this.height)
        ));
        const first = positions[0];
        if (close && first) positions.push(Cartesian3.clone(first));
        return positions;
    }

    /** 将填充与边界样式写入已有实体，无需重建几何。 */
    private applyStyle(): void {
        for (const entity of this.polygonEntities) {
            if (!entity.polygon) continue;
            this.updateColorMaterial(
                entity.polygon.material,
                Color.fromAlpha(this.color, this.opacity),
                (material) => { entity.polygon!.material = material; }
            );
        }
        for (const outline of this.outlineEntities) {
            if (!outline.polyline) continue;
            this.updateColorMaterial(
                outline.polyline.material,
                Color.fromAlpha(this.outlineColor, this.outlineOpacity),
                (material) => { outline.polyline!.material = material; }
            );
            outline.polyline.width = new ConstantProperty(this.outlineWidth);
        }
    }

    /** 更新已有颜色材质，避免贴地分类实体因材质对象替换而保留旧颜色。 */
    private updateColorMaterial(
        current: unknown,
        color: Color,
        replace: (material: ColorMaterialProperty) => void
    ): void {
        if (current instanceof ColorMaterialProperty) {
            current.color = new ConstantProperty(color);
            return;
        }
        replace(new ColorMaterialProperty(color));
    }

    /** 按整体显隐 + 边界显隐刷新全部实体。 */
    private applyVisibility(): void {
        for (const polygon of this.polygonEntities) polygon.show = this.visible;
        const outlineShow = this.visible && this.outlineVisible;
        for (const outline of this.outlineEntities) outline.show = outlineShow;
    }

    private removeEntities(): void {
        if (this.viewer.isDestroyed()) {
            this.polygonEntities = [];
            this.outlineEntities = [];
            return;
        }
        for (const polygon of this.polygonEntities) this.viewer.entities.remove(polygon);
        for (const outline of this.outlineEntities) this.viewer.entities.remove(outline);
        this.polygonEntities = [];
        this.outlineEntities = [];
    }

    private assertAlive(): void {
        if (this._destroyed) throw new Error('[GeoJsonMaskLayer] The layer has been destroyed.');
    }
}
