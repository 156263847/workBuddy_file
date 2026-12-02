import {
    ArcType,
    Cartesian2,
    Cartesian3,
    Color,
    ColorGeometryInstanceAttribute,
    GeometryInstance,
    HorizontalOrigin,
    LabelCollection,
    Math as CesiumMath,
    PerInstanceColorAppearance,
    PolylineColorAppearance,
    PolylineGeometry,
    Primitive,
    Rectangle,
    RectangleGeometry,
    ScreenSpaceEventHandler,
    ScreenSpaceEventType,
    VerticalOrigin,
    Viewer
} from 'cesium';
import {
    GEOGRAPHIC_GRID_DEFINITIONS,
    getGeographicGridCode,
    getGeographicGridDefinition,
    type GeographicGridLevel
} from './grid-code';
import type { GeographicGridLevelMode } from './ground-grid';
import {
    INDEX_EPSILON,
    clampLongitude,
    resolveColor,
    validateGridLevelMode,
    validateOpacity,
    validatePositiveInteger,
    validatePositiveNumber
} from '../utils';

/** 3D 网格渲染模式：'solid' 半透明体素体，'wireframe' 只显示多层网格线。 */

/** 3D 网格渲染模式：'solid' 半透明体素体，'wireframe' 只显示多层网格线。 */
export type Grid3DRenderMode = 'solid' | 'wireframe';

/** 被点击体素的信息。 */
export interface Grid3DCellInfo {
    /** 体素唯一标识。 */
    id: string;
    /** 九级网格编码（水平方向）。 */
    code: string;
    /** 垂直层索引（0 起，底层为 0）。 */
    layer: number;
    /** 垂直层字母编码（A、B、C…）。 */
    layerCode: string;
    west: number;
    south: number;
    east: number;
    north: number;
    /** 体素底部高程（米）。 */
    bottom: number;
    /** 体素顶部高程（米）。 */
    top: number;
}

/**
 * 3D 网格体配置。
 *
 * 水平方向沿用九级经纬度网格剖分（与 GroundGridLayer 同一套级别定义）；
 * 垂直方向默认以当前水平级别网格边长为层高做规则划分，体素近似立方体。
 */
export interface Grid3DLayerOptions {
    /** 固定显示 1 到 9 级网格，或随当前视域自动选择；默认 auto。 */
    level?: GeographicGridLevelMode;
    /** 自动模式下视域单方向的目标网格数，默认 24。 */
    maximumAutoCells?: number;
    /** 网格体底部高程（米，椭球高）。 */
    altitude: number;
    /** 网格体总高度（米）。 */
    height: number;
    /**
     * 垂直层高：'cellSize' = 以当前水平级别网格边长（地表米数）为层高，
     * 体素近似立方体；传入数字则为固定层高（米）。默认 'cellSize'。
     */
    verticalSpacing?: 'cellSize' | number;
    /** 网格颜色，支持 CSS 色值或 Cesium Color，默认白色。 */
    color?: string | Color;
    /** 网格整体透明度，取值 0 到 1，默认 0.3。 */
    opacity?: number;
    /** 渲染模式：'solid' 半透明体素体（默认），'wireframe' 只显示多层网格线。 */
    renderMode?: Grid3DRenderMode;
    /** 线框模式下网格线宽（像素），默认 1。 */
    lineWidth?: number;
    /** 初始显隐状态，默认 true。 */
    show?: boolean;
    /**
     * 是否在每个体素几何中心显示编码（九级网格编码 + 垂直层大写字母
     * A、B、C…表示第几层层高），默认 false。
     */
    showCodes?: boolean;
    /**
     * 点击选中体素的高亮颜色，仅 solid 模式生效，默认 '#ff8800'。
     * 点击体素选中高亮，点击空白处或再次点击同一体素取消选中。
     */
    highlightColor?: string | Color;
    /** 点击选中体素时触发。 */
    onCellClick?: (cell: Grid3DCellInfo) => void;
    /** 自动模式下实际级别变化时触发。 */
    onLevelChange?: (level: GeographicGridLevel) => void;
}

interface LongitudeInterval {
    west: number;
    east: number;
}

interface ViewBounds {
    west: number;
    south: number;
    east: number;
    north: number;
    longitudeIntervals: LongitudeInterval[];
    longitudeSpan: number;
    latitudeSpan: number;
}

// 编码标签数量上限，避免标签过多拖垮 LabelCollection 渲染。
const MAX_LABEL_COUNT = 2000;
// 纬度方向每度弧长（米，WGS84 平均），用于把级别分辨率换算成地表边长。
const METERS_PER_DEGREE = 111319.49079327358;

/**
 * 3D 网格体图层（北斗 3D 网格）。
 *
 * 水平方向沿用九级经纬度网格剖分（1/8″ 最小分辨率），垂直方向默认
 * 以当前水平级别网格边长为层高做规则划分，体素近似立方体。
 *
 * 性能：全部体素合并为单个 Primitive（一次 draw call），仅相机停止
 * 移动时按视域重建。
 */
export class Grid3DLayer {
    private readonly viewer: Viewer;
    private readonly removeCameraMoveEndListener: () => void;
    private readonly onLevelChange?: Grid3DLayerOptions['onLevelChange'];
    private readonly onCellClick?: Grid3DLayerOptions['onCellClick'];
    private readonly altitude: number;
    private readonly height: number;
    private readonly verticalSpacing: 'cellSize' | number;
    private readonly renderMode: Grid3DRenderMode;
    private readonly lineWidth: number;
    private levelMode: GeographicGridLevelMode;
    private currentLevel: GeographicGridLevel = 1;
    private color: Color;
    private opacity: number;
    private highlightColor: Color;
    private selectedCellId: string | null = null;
    private readonly maximumAutoCells: number;
    private readonly labelCollection: LabelCollection;
    private showCodes: boolean;
    private visible: boolean;
    private readonly primitives: Primitive[] = [];
    private destroyed = false;

    constructor(viewer: Viewer, options: Grid3DLayerOptions) {
        this.viewer = viewer;
        this.levelMode = validateGridLevelMode(
            options.level ?? 'auto',
            'Grid3DLayer'
        ) as GeographicGridLevelMode;
        this.maximumAutoCells = validatePositiveInteger(options.maximumAutoCells ?? 24, 'maximumAutoCells');
        this.altitude = options.altitude;
        this.height = validatePositiveNumber(options.height, 'height');
        this.verticalSpacing = options.verticalSpacing ?? 'cellSize';
        if (this.verticalSpacing !== 'cellSize') {
            validatePositiveNumber(this.verticalSpacing, 'verticalSpacing');
        }
        this.renderMode = validateRenderMode(options.renderMode ?? 'solid');
        this.lineWidth = validatePositiveNumber(options.lineWidth ?? 1, 'lineWidth');
        this.color = resolveColor(options.color ?? '#ffffff');
        this.opacity = validateOpacity(options.opacity ?? 0.3);
        this.visible = options.show ?? true;
        this.showCodes = options.showCodes ?? false;
        this.highlightColor = resolveColor(options.highlightColor ?? '#ff8800');
        this.onLevelChange = options.onLevelChange;
        this.onCellClick = options.onCellClick;

        this.labelCollection = this.viewer.scene.primitives.add(new LabelCollection({
            scene: this.viewer.scene,
            show: this.visible
        }));
        this.removeCameraMoveEndListener = this.viewer.camera.moveEnd.addEventListener(() => this.refresh());
        this.viewer.screenSpaceEventHandler.setInputAction(
            (event: ScreenSpaceEventHandler.PositionedEvent) => this.handleCellClick(event.position),
            ScreenSpaceEventType.LEFT_CLICK
        );
        this.refresh();
    }

    /** 当前实际绘制的水平网格级别。 */
    get activeLevel(): GeographicGridLevel {
        return this.currentLevel;
    }

    get level(): GeographicGridLevelMode {
        return this.levelMode;
    }

    get show(): boolean {
        return this.visible;
    }

    /** 属性式显隐控制：layer.show = false 即隐藏。 */
    set show(value: boolean) {
        this.setShow(value);
    }

    /** 固定水平网格级别，或切回随相机视域变化的自动模式。 */
    setLevel(level: GeographicGridLevelMode): void {
        this.assertAlive();
        this.levelMode = validateGridLevelMode(
            level,
            'Grid3DLayer'
        ) as GeographicGridLevelMode;
        this.refresh();
    }

    /** 运行时更新体素颜色。 */
    setColor(color: string | Color): void {
        this.assertAlive();
        this.color = resolveColor(color);
        this.refresh();
    }

    /** 运行时更新选中体素的高亮颜色。 */
    setHighlightColor(color: string | Color): void {
        this.assertAlive();
        this.highlightColor = resolveColor(color);
        if (this.selectedCellId) this.refresh();
    }

    /** 取消当前选中的体素。 */
    clearSelection(): void {
        this.assertAlive();
        if (!this.selectedCellId) return;
        this.selectedCellId = null;
        this.refresh();
    }

    /** 运行时更新整体透明度（0 到 1）。 */
    setOpacity(opacity: number): void {
        this.assertAlive();
        this.opacity = validateOpacity(opacity);
        this.refresh();
    }

    setShow(show: boolean): void {
        this.assertAlive();
        this.visible = show;
        for (const primitive of this.primitives) primitive.show = show;
        this.labelCollection.show = show;
        this.viewer.scene.requestRender();
    }

    /** 运行时控制体素编码标签（九级网格编码 + 垂直层字母）。 */
    setShowCodes(showCodes: boolean): void {
        this.assertAlive();
        this.showCodes = showCodes;
        this.labelCollection.removeAll();
        if (showCodes) {
            const definition = getGeographicGridDefinition(this.currentLevel);
            this.createLabels(this.getViewBounds(), this.currentLevel, definition.resolutionDegrees);
        }
        this.viewer.scene.requestRender();
    }

    /** 立即按当前相机视域与级别重建 3D 网格体。 */
    refresh(): void {
        if (this.destroyed || this.viewer.isDestroyed()) return;

        const bounds = this.getViewBounds();
        const nextLevel = this.levelMode === 'auto'
            ? this.selectAutomaticLevel(bounds)
            : this.levelMode;
        if (nextLevel !== this.currentLevel) {
            this.currentLevel = nextLevel;
            this.onLevelChange?.(nextLevel);
        }

        this.removePrimitives();
        this.labelCollection.removeAll();
        this.createPrimitives(bounds, nextLevel);
        if (this.showCodes) {
            const definition = getGeographicGridDefinition(nextLevel);
            this.createLabels(bounds, nextLevel, definition.resolutionDegrees);
        }
        this.viewer.scene.requestRender();
    }

    destroy(): void {
        if (this.destroyed) return;
        this.destroyed = true;
        this.removeCameraMoveEndListener();
        this.viewer.screenSpaceEventHandler.removeInputAction(ScreenSpaceEventType.LEFT_CLICK);
        if (!this.viewer.isDestroyed()) {
            this.removePrimitives();
            this.viewer.scene.primitives.remove(this.labelCollection);
            this.viewer.scene.requestRender();
        }
    }

    /** 创建全部体素并合并为单个 Primitive。 */
    private createPrimitives(bounds: ViewBounds, level: GeographicGridLevel): void {
        const definition = getGeographicGridDefinition(level);
        const resolution = definition.resolutionDegrees;
        const { verticalLayers, layerHeight } = this.resolveVerticalLayout(resolution);

        const primitive = this.renderMode === 'wireframe'
            ? this.createWireframePrimitive(bounds, resolution, verticalLayers, layerHeight)
            : this.createSolidPrimitive(bounds, resolution, verticalLayers, layerHeight);
        this.primitives.push(primitive);
        this.viewer.scene.primitives.add(primitive);
    }

    /** 垂直方向布局：层高默认 = 当前级别网格边长（纬度方向米数），体素近似立方。 */
    private resolveVerticalLayout(resolution: number): { verticalLayers: number; layerHeight: number } {
        const cellSizeMeters = resolution * METERS_PER_DEGREE;
        const verticalSpacing = this.verticalSpacing === 'cellSize'
            ? cellSizeMeters
            : validatePositiveNumber(this.verticalSpacing, 'verticalSpacing');

        // 垂直层数 = 总高 / 层高；单层至少 1 层。
        const verticalLayers = Math.max(1, Math.ceil(this.height / verticalSpacing));
        return { verticalLayers, layerHeight: this.height / verticalLayers };
    }

    /** 创建半透明体素体：全部体素合并为单个 Primitive。 */
    private createSolidPrimitive(
        bounds: ViewBounds,
        resolution: number,
        verticalLayers: number,
        layerHeight: number
    ): Primitive {
        const baseColor = this.color;
        const instances: GeometryInstance[] = [];

        for (const interval of bounds.longitudeIntervals) {
            const longitudeCellIndices = collectLongitudeCellIndices([interval], resolution);
            const latitudeCellIndices = collectLatitudeCellIndices(bounds, resolution);
            for (const latitudeIndex of latitudeCellIndices) {
                const south = 90 - (latitudeIndex + 1) * resolution;
                const north = 90 - latitudeIndex * resolution;
                for (const longitudeIndex of longitudeCellIndices) {
                    const west = -180 + longitudeIndex * resolution;
                    const east = -180 + (longitudeIndex + 1) * resolution;
                    for (let layer = 0; layer < verticalLayers; layer += 1) {
                        const bottom = this.altitude + layer * layerHeight;
                        const top = this.altitude + (layer + 1) * layerHeight;
                        const cellId = createCellId(longitudeIndex, latitudeIndex, layer);
                        const isSelected = cellId === this.selectedCellId;
                        // 底部更透、顶部更实，突出体素层级；选中体素用高亮色。
                        const alpha = this.opacity * (0.2 + 0.8 * ((layer + 1) / verticalLayers));
                        const color = isSelected
                            ? this.highlightColor.withAlpha(Math.min(1, this.opacity + 0.4))
                            : baseColor.withAlpha(alpha);
                        instances.push(new GeometryInstance({
                            id: cellId,
                            geometry: new RectangleGeometry({
                                rectangle: Rectangle.fromDegrees(west, south, east, north),
                                height: bottom,
                                extrudedHeight: top,
                                vertexFormat: PerInstanceColorAppearance.VERTEX_FORMAT
                            }),
                            attributes: {
                                color: ColorGeometryInstanceAttribute.fromColor(color)
                            }
                        }));
                    }
                }
            }
        }

        return new Primitive({
            geometryInstances: instances,
            appearance: new PerInstanceColorAppearance({
                flat: true,
                translucent: true,
                closed: false
            }),
            allowPicking: true,
            asynchronous: true,
            show: this.visible
        });
    }

    /** 创建多层网格线框：每层水平经纬线 + 贯穿各层的格点竖线。 */
    private createWireframePrimitive(
        bounds: ViewBounds,
        resolution: number,
        verticalLayers: number,
        layerHeight: number
    ): Primitive {
        const baseColor = this.color;
        const instances: GeometryInstance[] = [];
        const longitudeLineIndices = collectLongitudeLineIndices(bounds.longitudeIntervals, resolution);
        const latitudeLineIndices = collectLatitudeLineIndices(bounds, resolution);

        // 水平层线：底部到顶部共 verticalLayers + 1 层，底部略透、顶部更实。
        for (let layer = 0; layer <= verticalLayers; layer += 1) {
            const layerAltitude = this.altitude + layer * layerHeight;
            const alpha = this.opacity * (0.6 + 0.4 * (layer / verticalLayers));
            const color = ColorGeometryInstanceAttribute.fromColor(baseColor.withAlpha(alpha));

            // 纬线（沿经度方向）
            for (const interval of bounds.longitudeIntervals) {
                for (const latitudeIndex of latitudeLineIndices) {
                    const latitude = 90 - latitudeIndex * resolution;
                    instances.push(createPolylineInstance([
                        interval.west, latitude, layerAltitude,
                        interval.east, latitude, layerAltitude
                    ], this.lineWidth, color));
                }
            }

            // 经线（沿纬度方向）
            for (const longitudeIndex of longitudeLineIndices) {
                const longitude = -180 + longitudeIndex * resolution;
                instances.push(createPolylineInstance([
                    longitude, bounds.south, layerAltitude,
                    longitude, bounds.north, layerAltitude
                ], this.lineWidth, color));
            }
        }

        // 竖线：每个格点一条，贯穿底部到顶部。
        const top = this.altitude + this.height;
        const verticalColor = ColorGeometryInstanceAttribute.fromColor(baseColor.withAlpha(this.opacity));
        for (const longitudeIndex of longitudeLineIndices) {
            const longitude = -180 + longitudeIndex * resolution;
            for (const latitudeIndex of latitudeLineIndices) {
                const latitude = 90 - latitudeIndex * resolution;
                instances.push(createPolylineInstance([
                    longitude, latitude, this.altitude,
                    longitude, latitude, top
                ], this.lineWidth, verticalColor));
            }
        }

        return new Primitive({
            geometryInstances: instances,
            appearance: new PolylineColorAppearance({
                translucent: true
            }),
            allowPicking: false,
            asynchronous: true,
            show: this.visible
        });
    }

    private removePrimitives(): void {
        for (const primitive of this.primitives) {
            this.viewer.scene.primitives.remove(primitive);
        }
        this.primitives.length = 0;
    }

    /**
     * 为视域内每个体素创建编码标签：水平九级网格编码 + 垂直层大写字母
     * （A、B、C…，表示第几层层高），锚定在每个体素几何中心
     * （经纬度中心 + 层中心高度）。
     */
    private createLabels(bounds: ViewBounds, level: GeographicGridLevel, resolution: number): void {
        const { verticalLayers, layerHeight } = this.resolveVerticalLayout(resolution);
        const latitudeCellIndices = collectLatitudeCellIndices(bounds, resolution);
        const longitudeCellIndicesList = bounds.longitudeIntervals.map(
            (interval) => collectLongitudeCellIndices([interval], resolution)
        );
        const totalCells = longitudeCellIndicesList.reduce(
            (sum, indices) => sum + indices.length,
            0
        ) * latitudeCellIndices.length;

        // 标签过多会拖垮渲染（LabelCollection 每帧逐个绘制），超过上限时跳过。
        if (totalCells * verticalLayers > MAX_LABEL_COUNT) {
            console.warn(
                `[Grid3DLayer] 体素数量 ${totalCells * verticalLayers} 超过编码标签上限 ${MAX_LABEL_COUNT}，已跳过标签创建。`
            );
            return;
        }

        for (const longitudeCellIndices of longitudeCellIndicesList) {
            for (const latitudeIndex of latitudeCellIndices) {
                const south = 90 - (latitudeIndex + 1) * resolution;
                const north = 90 - latitudeIndex * resolution;
                const centerLatitude = (south + north) / 2;

                for (const longitudeIndex of longitudeCellIndices) {
                    const west = -180 + longitudeIndex * resolution;
                    const east = -180 + (longitudeIndex + 1) * resolution;
                    const centerLongitude = (west + east) / 2;
                    const horizontalCode = getGeographicGridCode(
                        centerLongitude,
                        centerLatitude,
                        level
                    );

                    for (let layer = 0; layer < verticalLayers; layer += 1) {
                        const layerCenterAltitude = this.altitude + (layer + 0.5) * layerHeight;
                        this.labelCollection.add({
                            position: Cartesian3.fromDegrees(
                                centerLongitude,
                                centerLatitude,
                                layerCenterAltitude
                            ),
                            text: `${horizontalCode}-${getLayerCode(layer)}`,
                            font: '11px Consolas, monospace',
                            fillColor: Color.WHITE,
                            showBackground: true,
                            backgroundColor: Color.BLACK.withAlpha(0.45),
                            backgroundPadding: new Cartesian2(3, 1),
                            horizontalOrigin: HorizontalOrigin.CENTER,
                            verticalOrigin: VerticalOrigin.CENTER,
                            disableDepthTestDistance: Number.POSITIVE_INFINITY
                        });
                    }
                }
            }
        }
    }

    private getViewBounds(): ViewBounds {
        const rectangle = this.viewer.camera.computeViewRectangle(this.viewer.scene.globe.ellipsoid)
            ?? Rectangle.MAX_VALUE;
        const west = clampLongitude(CesiumMath.toDegrees(rectangle.west));
        const east = clampLongitude(CesiumMath.toDegrees(rectangle.east));
        const south = Math.max(-90, CesiumMath.toDegrees(rectangle.south));
        const north = Math.min(90, CesiumMath.toDegrees(rectangle.north));
        const wrapsDateLine = east < west;
        const longitudeIntervals = wrapsDateLine
            ? [{ west, east: 180 }, { west: -180, east }]
            : [{ west, east }];
        const longitudeSpan = wrapsDateLine ? 360 - west + east : east - west;

        return {
            west,
            south,
            east,
            north,
            longitudeIntervals,
            longitudeSpan,
            latitudeSpan: north - south
        };
    }

    private selectAutomaticLevel(bounds: ViewBounds): GeographicGridLevel {
        let selectedLevel: GeographicGridLevel = 1;
        for (const definition of GEOGRAPHIC_GRID_DEFINITIONS) {
            const horizontalCellCount = bounds.longitudeSpan / definition.resolutionDegrees;
            const verticalCellCount = bounds.latitudeSpan / definition.resolutionDegrees;
            if (horizontalCellCount > this.maximumAutoCells || verticalCellCount > this.maximumAutoCells) {
                break;
            }
            selectedLevel = definition.level;
        }
        return selectedLevel;
    }

    private assertAlive(): void {
        if (this.destroyed) throw new Error('[Grid3DLayer] The layer has been destroyed.');
    }

    /** 处理体素点击：命中则选中/切换，点空白处或再次点击同一体素则取消选中。 */
    private handleCellClick(position: Cartesian2): void {
        const picked = this.viewer.scene.pick(position);
        const pickedId = typeof picked?.id === 'string' ? picked.id : undefined;
        const cellId = pickedId && pickedId.startsWith(CELL_ID_PREFIX) ? pickedId : null;

        if (cellId === this.selectedCellId) {
            this.selectedCellId = null;
        } else {
            this.selectedCellId = cellId;
        }
        if (this.selectedCellId) {
            const cell = this.describeSelectedCell();
            if (cell) this.onCellClick?.(cell);
        }
        this.refresh();
    }

    /** 由选中的体素 id 反推边界、中心与编码。 */
    private describeSelectedCell(): Grid3DCellInfo | undefined {
        if (!this.selectedCellId) return undefined;
        const parsed = parseCellId(this.selectedCellId);
        if (!parsed) return undefined;

        const resolution = getGeographicGridDefinition(this.currentLevel).resolutionDegrees;
        const { verticalLayers, layerHeight } = this.resolveVerticalLayout(resolution);
        const west = -180 + parsed.longitudeIndex * resolution;
        const east = -180 + (parsed.longitudeIndex + 1) * resolution;
        const south = 90 - (parsed.latitudeIndex + 1) * resolution;
        const north = 90 - parsed.latitudeIndex * resolution;
        const bottom = this.altitude + parsed.layer * layerHeight;
        const top = this.altitude + (parsed.layer + 1) * layerHeight;

        return {
            id: this.selectedCellId,
            code: getGeographicGridCode((west + east) / 2, (south + north) / 2, this.currentLevel),
            layer: parsed.layer,
            layerCode: getLayerCode(parsed.layer),
            west,
            south,
            east,
            north,
            bottom,
            top
        };
    }
}

function collectLongitudeCellIndices(
    intervals: LongitudeInterval[],
    resolution: number
): number[] {
    const maximumIndex = Math.round(360 / resolution) - 1;
    const indices = new Set<number>();
    for (const interval of intervals) {
        const first = Math.max(0, Math.floor((interval.west + 180) / resolution));
        const last = Math.min(
            maximumIndex,
            Math.ceil((interval.east + 180) / resolution - INDEX_EPSILON) - 1
        );
        for (let index = first; index <= last; index += 1) indices.add(index);
    }
    return [...indices];
}

function collectLatitudeCellIndices(bounds: ViewBounds, resolution: number): number[] {
    const maximumIndex = Math.round(180 / resolution) - 1;
    const first = Math.max(0, Math.floor((90 - bounds.north) / resolution));
    const last = Math.min(
        maximumIndex,
        Math.ceil((90 - bounds.south) / resolution - INDEX_EPSILON) - 1
    );
    const indices: number[] = [];
    for (let index = first; index <= last; index += 1) indices.push(index);
    return indices;
}

/** 收集经度格线（含左右边界）索引，用于线框模式的经线/竖线。 */
function collectLongitudeLineIndices(
    intervals: LongitudeInterval[],
    resolution: number
): number[] {
    const maximumIndex = Math.round(360 / resolution);
    const indices = new Set<number>();
    for (const interval of intervals) {
        const first = Math.max(0, Math.floor((interval.west + 180) / resolution));
        const last = Math.min(
            maximumIndex,
            Math.ceil((interval.east + 180) / resolution - INDEX_EPSILON)
        );
        for (let index = first; index <= last; index += 1) indices.add(index);
    }
    return [...indices];
}

/** 收集纬度格线（含上下边界）索引，用于线框模式的纬线/竖线。 */
function collectLatitudeLineIndices(bounds: ViewBounds, resolution: number): number[] {
    const maximumIndex = Math.round(180 / resolution);
    const first = Math.max(0, Math.floor((90 - bounds.north) / resolution));
    const last = Math.min(
        maximumIndex,
        Math.ceil((90 - bounds.south) / resolution - INDEX_EPSILON)
    );
    const indices: number[] = [];
    for (let index = first; index <= last; index += 1) indices.push(index);
    return indices;
}

/** 创建单条直线（ArcType.NONE 保持空中直线，避免大地线弯曲下垂）。 */
function createPolylineInstance(
    degreesHeights: number[],
    width: number,
    color: ColorGeometryInstanceAttribute
): GeometryInstance {
    return new GeometryInstance({
        geometry: new PolylineGeometry({
            positions: Cartesian3.fromDegreesArrayHeights(degreesHeights),
            width,
            arcType: ArcType.NONE,
            vertexFormat: PolylineColorAppearance.VERTEX_FORMAT
        }),
        attributes: { color }
    });
}

function validateRenderMode(mode: Grid3DRenderMode): Grid3DRenderMode {
    if (mode !== 'solid' && mode !== 'wireframe') {
        throw new TypeError(`[Grid3DLayer] renderMode must be "solid" or "wireframe": ${String(mode)}.`);
    }
    return mode;
}

// 大写字母编码表（24 字母，排除 I/O 与九级网格纬度字母表一致）。
const LAYER_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ';

/** 层索引转大写字母编码：0→A，1→B，…，超过字母表后用两位组合（AA、AB…）。 */
function getLayerCode(layer: number): string {
    if (layer < LAYER_CODE_ALPHABET.length) return LAYER_CODE_ALPHABET.charAt(layer);
    const high = Math.floor(layer / LAYER_CODE_ALPHABET.length) - 1;
    const low = layer % LAYER_CODE_ALPHABET.length;
    return LAYER_CODE_ALPHABET.charAt(high) + LAYER_CODE_ALPHABET.charAt(low);
}

// 体素实例 id 前缀，pick 时用于识别本图层的体素。
const CELL_ID_PREFIX = 'grid3d-cell:';

/** 由网格行列与层索引生成体素实例 id。 */
function createCellId(longitudeIndex: number, latitudeIndex: number, layer: number): string {
    return `${CELL_ID_PREFIX}${longitudeIndex}:${latitudeIndex}:${layer}`;
}

/** 解析体素实例 id，非本图层体素返回 undefined。 */
function parseCellId(id: string): { longitudeIndex: number; latitudeIndex: number; layer: number } | undefined {
    if (!id.startsWith(CELL_ID_PREFIX)) return undefined;
    const parts = id.slice(CELL_ID_PREFIX.length).split(':');
    if (parts.length !== 3) return undefined;
    const longitudeIndex = Number(parts[0]);
    const latitudeIndex = Number(parts[1]);
    const layer = Number(parts[2]);
    if (!Number.isInteger(longitudeIndex) || !Number.isInteger(latitudeIndex) || !Number.isInteger(layer)) {
        return undefined;
    }
    return { longitudeIndex, latitudeIndex, layer };
}
