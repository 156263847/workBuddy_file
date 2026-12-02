import {
    Cartesian2,
    Cartesian3,
    Cartographic,
    Color,
    ColorGeometryInstanceAttribute,
    Ellipsoid,
    GeometryInstance,
    GroundPolylineGeometry,
    GroundPolylinePrimitive,
    GroundPrimitive,
    HeightReference,
    HorizontalOrigin,
    IntersectionTests,
    LabelCollection,
    Math as CesiumMath,
    PerInstanceColorAppearance,
    PolylineColorAppearance,
    Ray,
    Rectangle,
    RectangleGeometry,
    ScreenSpaceEventHandler,
    ScreenSpaceEventType,
    VerticalOrigin,
    Viewer
} from 'cesium';
import {
    GEOGRAPHIC_GRID_DEFINITIONS,
    GEOGRAPHIC_LEVEL0,
    getGeographicGridCode,
    getGeographicGridDefinition,
    type GeographicGridDisplayLevel,
    type GeographicGridLevel
} from '../grid/grid-code';
import {
    INDEX_EPSILON,
    clampLongitude,
    parseFontPixelSize,
    resolveColor,
    validateGridLevelMode,
    validateNonNegativeInteger,
    validatePositiveInteger,
    validatePositiveNumber
} from '../utils';

/**
 * grid-instance — GPU 实例化九级网格图层（实验目录）。
 *
 * 与影像瓦片方案（GeographicGridImageryProvider 每瓦片一张 canvas 纹理）不同，
 * 本图层把视域内的九级网格单元作为批量 GeometryInstance 送入单个
 * GroundPrimitive：每个单元一个实例、一份 per-instance 颜色属性，
 * 全部单元由 GPU 单次 Draw Call 绘制（Cesium 实例化批处理），不创建任何
 * canvas 纹理，也没有瓦片接缝问题。
 *
 * - 分级规则：完全复用 grid-code 的 0~9 级定义（0 级 6°×4° 仅网格单元，
 *   1 级 30' 起逐级细分，剖分 2/3/5/2/2/3/5/8）；'auto' 模式按视域宽度
 *   与 minCellPixels 从细到粗选级，全部过密时用 0 级兜底。
 * - 编码规则：复用 getGeographicGridCode（一级 001~720 + AA~QZ，子级 Z 序），
 *   0 级不参与编码。
 * - 交互：射线与椭球求交把屏幕坐标换算为经纬度，再按当前级别反查单元，
 *   悬浮高亮、左键选中、右键清除，选中单元显示编码标签。
 */

/** 级别模式：'auto' 按视域自动选级（默认），或固定 0~9。 */
export type GridInstanceLevelMode = GeographicGridDisplayLevel | 'auto';

/** 单个九级网格单元（含编码与经纬度边界，0 级无编码）。 */
export interface GridInstanceCell {
    /** 单元所属级别（0 仅网格单元，不参与编码）。 */
    level: GeographicGridDisplayLevel;
    /** 完整网格编码；0 级不参与编码规范时为 undefined。 */
    code?: string;
    west: number;
    south: number;
    east: number;
    north: number;
    /** 单元中心经度。 */
    longitude: number;
    /** 单元中心纬度。 */
    latitude: number;
    /** 经向单格跨度（度）。 */
    lonResolutionDegrees: number;
    /** 纬向单格跨度（度）。 */
    latResolutionDegrees: number;
}

export interface GridInstanceLayerOptions {
    /** 显示级别：'auto' 按视域自动选择（默认），或固定 0~9。 */
    level?: GridInstanceLevelMode;
    /** auto 模式选级的最小单元屏幕像素，默认 28。 */
    minCellPixels?: number;
    /** 单元填充色，默认全透明（只画线框，不填充）。 */
    fillColor?: string | Color;
    /** 棋盘格交替填充色，默认全透明（只画线框，不填充）。 */
    alternateFillColor?: string | Color;
    /** 单元线框颜色，默认 rgba(255,255,255,1)（不透明白线框）。 */
    outlineColor?: string | Color;
    /** 单元线框宽度（屏幕像素），默认 1.5。 */
    outlineWidth?: number;
    /** 悬浮单元高亮色，默认 rgba(120,220,255,0.5)。 */
    hoverColor?: string | Color;
    /** 选中单元高亮色，默认 rgba(64,224,176,0.6)。 */
    selectedColor?: string | Color;
    /** 视域内最多创建的单元数，超出自动退到更粗级别，默认 20000。 */
    maximumCells?: number;
    /** 是否显示单元编码标签（屏幕可容纳时），默认 true。 */
    showLabels?: boolean;
    /** 编码标签颜色，默认 #eafffa。 */
    labelColor?: string | Color;
    /** 编码标签字体，默认 '11px Consolas, monospace'。 */
    labelFont?: string;
    /** 单次最多显示的编码标签数，默认 300。 */
    maximumLabels?: number;
    /** 初始显隐状态，默认 true。 */
    show?: boolean;
    /** 是否允许点击选中，默认 true。 */
    selectable?: boolean;
    /** 是否显示悬浮高亮，默认 true。 */
    hoverable?: boolean;
    /** 选中单元变化回调（清除选中时传 undefined）。 */
    onSelect?: (cell: GridInstanceCell | undefined) => void;
    /** 悬浮单元变化回调（移出网格时传 undefined）。 */
    onHoverChange?: (cell: GridInstanceCell | undefined) => void;
    /** 当前级别变化回调。 */
    onLevelChange?: (level: GeographicGridDisplayLevel) => void;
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

/** 标签候选（构建单元实例时顺带收集，供标签重建使用）。 */
interface CellLabelCandidate {
    longitude: number;
    latitude: number;
    code: string;
}

const DEFAULT_FILL_COLOR = 'rgba(59, 178, 208, 0)';
const DEFAULT_ALTERNATE_COLOR = 'rgba(59, 178, 208, 0)';
const DEFAULT_OUTLINE_COLOR = 'rgba(255, 255, 255, 1)';
const DEFAULT_OUTLINE_WIDTH = 1.5;
const DEFAULT_HOVER_COLOR = 'rgba(120, 220, 255, 0.5)';
const DEFAULT_SELECTED_COLOR = 'rgba(64, 224, 176, 0.6)';
const DEFAULT_LABEL_COLOR = '#eafffa';
const DEFAULT_LABEL_BACKGROUND = 'rgba(10, 26, 30, 0.85)';

/**
 * GPU 实例化九级网格图层。
 *
 * 视域内全部网格单元批量 GeometryInstance + per-instance 颜色，
 * 单个 GroundPrimitive 单次 Draw Call 渲染；相机停止移动后按当前
 * 视域与级别重建。点击选中/悬浮高亮通过射线拾取（椭球求交）在
 * CPU 侧反查单元，不依赖 GPU picking。
 */
export class GridInstanceLayer {
    private readonly viewer: Viewer;
    private readonly labelCollection: LabelCollection;
    private readonly selectedLabelCollection: LabelCollection;
    private readonly screenSpaceHandler: ScreenSpaceEventHandler;
    private readonly removeCameraMoveEndListener: () => void;
    private readonly onSelect?: GridInstanceLayerOptions['onSelect'];
    private readonly onHoverChange?: GridInstanceLayerOptions['onHoverChange'];
    private readonly onLevelChange?: GridInstanceLayerOptions['onLevelChange'];

    private levelMode: GridInstanceLevelMode;
    private currentLevel: GeographicGridDisplayLevel = 0;
    private readonly minCellPixels: number;
    private readonly fillColor: Color;
    private readonly alternateFillColor: Color;
    private readonly outlineColor: Color;
    private readonly outlineWidth: number;
    private readonly hoverColor: Color;
    private readonly selectedColor: Color;
    private readonly maximumCells: number;
    private showLabels: boolean;
    private readonly labelColor: Color;
    private readonly labelBackgroundColor: Color;
    private readonly labelFont: string;
    private readonly maximumLabels: number;
    private visible: boolean;
    private readonly selectable: boolean;
    private readonly hoverable: boolean;

    private cellPrimitive?: GroundPrimitive;
    private outlinePrimitive?: GroundPolylinePrimitive;
    private highlightPrimitive?: GroundPolylinePrimitive;
    private _hoveredCell?: GridInstanceCell;
    private _selectedCell?: GridInstanceCell;
    private labelCandidates: CellLabelCandidate[] = [];
    private destroyed = false;

    constructor(viewer: Viewer, options: GridInstanceLayerOptions = {}) {
        this.viewer = viewer;
        this.levelMode = validateGridLevelMode(
            options.level ?? 'auto',
            'GridInstanceLayer',
            0
        ) as GridInstanceLevelMode;
        this.minCellPixels = validatePositiveNumber(
            options.minCellPixels ?? 28,
            'minCellPixels'
        );
        this.fillColor = resolveColor(options.fillColor ?? DEFAULT_FILL_COLOR, 'fillColor');
        this.alternateFillColor = resolveColor(
            options.alternateFillColor ?? DEFAULT_ALTERNATE_COLOR,
            'alternateFillColor'
        );
        this.outlineColor = resolveColor(
            options.outlineColor ?? DEFAULT_OUTLINE_COLOR,
            'outlineColor'
        );
        this.outlineWidth = validatePositiveNumber(
            options.outlineWidth ?? DEFAULT_OUTLINE_WIDTH,
            'outlineWidth'
        );
        this.hoverColor = resolveColor(options.hoverColor ?? DEFAULT_HOVER_COLOR, 'hoverColor');
        this.selectedColor = resolveColor(
            options.selectedColor ?? DEFAULT_SELECTED_COLOR,
            'selectedColor'
        );
        this.maximumCells = validatePositiveInteger(
            options.maximumCells ?? 20000,
            'maximumCells'
        );
        this.showLabels = options.showLabels ?? true;
        this.labelColor = resolveColor(options.labelColor ?? DEFAULT_LABEL_COLOR, 'labelColor');
        this.labelBackgroundColor = resolveColor(DEFAULT_LABEL_BACKGROUND, 'labelBackgroundColor');
        this.labelFont = options.labelFont ?? '11px Consolas, monospace';
        this.maximumLabels = validateNonNegativeInteger(
            options.maximumLabels ?? 300,
            'maximumLabels'
        );
        this.visible = options.show ?? true;
        this.selectable = options.selectable ?? true;
        this.hoverable = options.hoverable ?? true;
        this.onSelect = options.onSelect;
        this.onHoverChange = options.onHoverChange;
        this.onLevelChange = options.onLevelChange;

        this.labelCollection = this.viewer.scene.primitives.add(
            new LabelCollection({ scene: this.viewer.scene, show: this.visible })
        );
        this.selectedLabelCollection = this.viewer.scene.primitives.add(
            new LabelCollection({ scene: this.viewer.scene, show: this.visible })
        );
        this.screenSpaceHandler = new ScreenSpaceEventHandler(this.viewer.scene.canvas);
        this.screenSpaceHandler.setInputAction(
            (movement: ScreenSpaceEventHandler.MotionEvent) => this.onMouseMove(movement.endPosition),
            ScreenSpaceEventType.MOUSE_MOVE
        );
        this.screenSpaceHandler.setInputAction(
            (click: ScreenSpaceEventHandler.PositionedEvent) => this.onPick(click.position),
            ScreenSpaceEventType.LEFT_CLICK
        );
        this.screenSpaceHandler.setInputAction(
            () => this.clearSelection(),
            ScreenSpaceEventType.RIGHT_CLICK
        );
        this.removeCameraMoveEndListener = this.viewer.camera.moveEnd.addEventListener(() =>
            this.refresh()
        );
        this.refresh();
    }

    /** 当前实际显示的级别（0~9）。 */
    get activeLevel(): GeographicGridDisplayLevel {
        return this.currentLevel;
    }

    get level(): GridInstanceLevelMode {
        return this.levelMode;
    }

    /** 当前选中的单元（无选中时为 undefined）。 */
    get selectedCell(): GridInstanceCell | undefined {
        return this._selectedCell;
    }

    /** 当前悬浮的单元（无悬浮时为 undefined）。 */
    get hoveredCell(): GridInstanceCell | undefined {
        return this._hoveredCell;
    }

    get show(): boolean {
        return this.visible;
    }

    /** 属性式显隐控制：layer.show = false 即隐藏。 */
    set show(value: boolean) {
        this.setShow(value);
    }

    /** 当前是否显示单元编码标签。 */
    get labelsVisible(): boolean {
        return this.showLabels;
    }

    /** 固定显示级别（0~9），或切回 'auto' 按视域自动选级。 */
    setLevel(level: GridInstanceLevelMode): void {
        this.assertAlive();
        this.levelMode = validateGridLevelMode(
            level,
            'GridInstanceLayer',
            0
        ) as GridInstanceLevelMode;
        this.refresh();
    }

    /** 运行时开关单元编码标签（重建需重算标签，整体刷新）。 */
    setShowLabels(showLabels: boolean): void {
        this.assertAlive();
        if (this.showLabels === showLabels) return;
        this.showLabels = showLabels;
        this.refresh();
    }

    setShow(show: boolean): void {
        this.assertAlive();
        this.visible = show;
        if (this.cellPrimitive) this.cellPrimitive.show = show;
        if (this.outlinePrimitive) this.outlinePrimitive.show = show;
        if (this.highlightPrimitive) this.highlightPrimitive.show = show;
        this.labelCollection.show = show;
        this.selectedLabelCollection.show = show;
        if (!show) {
            this._hoveredCell = undefined;
            this.viewer.scene.canvas.style.cursor = '';
        }
        this.viewer.scene.requestRender();
    }

    /** 清除当前选中单元。 */
    clearSelection(): void {
        this.setSelectedCell(undefined, true);
    }

    /**
     * 屏幕坐标拾取：射线与 WGS84 椭球求交，按当前级别反查网格单元。
     * 注：仅考虑椭球表面，地形起伏不在拾取范围。
     */
    pick(windowPosition: Cartesian2): GridInstanceCell | undefined {
        if (this.destroyed) return undefined;
        const scene = this.viewer.scene;
        const ray = scene.camera.getPickRay(windowPosition);
        if (!ray) return undefined;
        const intersection = IntersectionTests.rayEllipsoid(ray, Ellipsoid.WGS84);
        if (!intersection) return undefined;
        const point = Ray.getPoint(ray, intersection.start);
        const cartographic = Cartographic.fromCartesian(point);
        return this.cellAt(
            CesiumMath.toDegrees(cartographic.longitude),
            CesiumMath.toDegrees(cartographic.latitude)
        );
    }

    /** 经纬度所在网格单元（默认按当前级别，也可显式指定级别）。 */
    cellAt(
        longitude: number,
        latitude: number,
        level: GridInstanceLevelMode = this.currentLevel
    ): GridInstanceCell {
        if (level === 'auto') {
            level = this.currentLevel;
        }
        const { stepLon, stepLat } = this.levelSteps(level);
        const lon = clampLongitude(longitude);
        const lat = Math.max(-90, Math.min(90, latitude));
        const maximumLonIndex = Math.round(360 / stepLon) - 1;
        const maximumLatIndex = Math.round(180 / stepLat) - 1;
        const lonIndex = Math.min(Math.floor((lon + 180) / stepLon), maximumLonIndex);
        const latIndex = Math.min(Math.floor((90 - lat) / stepLat), maximumLatIndex);
        const west = -180 + lonIndex * stepLon;
        const east = west + stepLon;
        const north = 90 - latIndex * stepLat;
        const south = north - stepLat;

        let code: string | undefined;
        if (level >= 1) {
            code = getGeographicGridCode(
                Math.min(lon, 180 - 1e-9),
                Math.min(Math.max(lat, -90 + 1e-9), 90 - 1e-9),
                level as GeographicGridLevel
            );
        }

        return {
            level,
            code,
            west,
            south,
            east,
            north,
            longitude: (west + east) / 2,
            latitude: (south + north) / 2,
            lonResolutionDegrees: stepLon,
            latResolutionDegrees: stepLat
        };
    }

    /** 立即按当前相机视域与级别重建可见单元。 */
    refresh(): void {
        if (this.destroyed || this.viewer.isDestroyed()) return;
        const bounds = this.getViewBounds();
        let level: GeographicGridDisplayLevel =
            this.levelMode === 'auto' ? this.selectAutomaticLevel(bounds) : this.levelMode;
        level = this.fitCellBudget(bounds, level);
        if (level !== this.currentLevel) {
            this.currentLevel = level;
            this.setSelectedCell(undefined, false);
            // 级别切换后旧级别的悬浮单元失效，清除悬浮高亮并通知。
            if (this._hoveredCell) {
                this._hoveredCell = undefined;
                this.onHoverChange?.(undefined);
                this.rebuildHighlight();
            }
            this.onLevelChange?.(level);
        }
        this.rebuildCells(bounds, level);
        this.rebuildLabels(bounds, level);
        this.viewer.scene.requestRender();
    }

    destroy(): void {
        if (this.destroyed) return;
        this.destroyed = true;
        this.removeCameraMoveEndListener();
        this.screenSpaceHandler.destroy();
        this.viewer.scene.canvas.style.cursor = '';
        if (!this.viewer.isDestroyed()) {
            this.removeCellPrimitive();
            this.removeOutlinePrimitive();
            this.removeHighlightPrimitive();
            this.viewer.scene.primitives.remove(this.labelCollection);
            this.viewer.scene.primitives.remove(this.selectedLabelCollection);
            this.viewer.scene.requestRender();
        }
    }

    // ------------------------------------------------------------------
    // 渲染
    // ------------------------------------------------------------------

    /**
     * 批量构建视域内全部网格单元：填充矩形（完全透明时跳过）+ 线框折线。
     * 填充矩形走 GroundPrimitive（PerInstanceColorAppearance），线框是每个
     * 单元四角闭合的贴地折线，批量送入单个 GroundPolylinePrimitive。
     */
    private rebuildCells(bounds: ViewBounds, level: GeographicGridDisplayLevel): void {
        this.removeCellPrimitive();
        this.removeOutlinePrimitive();
        this.labelCandidates = [];
        const { stepLon, stepLat } = this.levelSteps(level);
        const maximumLonIndex = Math.round(360 / stepLon) - 1;
        const maximumLatIndex = Math.round(180 / stepLat) - 1;
        const collectLabels = this.showLabels && level >= 1;
        // 填充完全透明时只画线框，不创建填充实例。
        const drawFill = this.fillColor.alpha > 0 || this.alternateFillColor.alpha > 0;
        const fillInstances: GeometryInstance[] = [];
        const outlineInstances: GeometryInstance[] = [];

        for (const interval of bounds.longitudeIntervals) {
            const firstLonIndex = Math.max(0, Math.floor((interval.west + 180) / stepLon));
            const lastLonIndex = Math.min(
                maximumLonIndex,
                Math.ceil((interval.east + 180) / stepLon - INDEX_EPSILON) - 1
            );
            const firstLatIndex = Math.max(0, Math.floor((90 - bounds.north) / stepLat));
            const lastLatIndex = Math.min(
                maximumLatIndex,
                Math.ceil((90 - bounds.south) / stepLat - INDEX_EPSILON) - 1
            );
            for (let lonIndex = firstLonIndex; lonIndex <= lastLonIndex; lonIndex += 1) {
                const west = -180 + lonIndex * stepLon;
                const east = west + stepLon;
                for (let latIndex = firstLatIndex; latIndex <= lastLatIndex; latIndex += 1) {
                    const north = 90 - latIndex * stepLat;
                    const south = north - stepLat;
                    const centerLon = (west + east) / 2;
                    const centerLat = (south + north) / 2;
                    if (drawFill) {
                        fillInstances.push(
                            new GeometryInstance({
                                geometry: new RectangleGeometry({
                                    rectangle: Rectangle.fromDegrees(west, south, east, north),
                                    vertexFormat: PerInstanceColorAppearance.VERTEX_FORMAT
                                }),
                                attributes: {
                                    color: ColorGeometryInstanceAttribute.fromColor(
                                        (lonIndex + latIndex) % 2 === 0
                                            ? this.fillColor
                                            : this.alternateFillColor
                                    )
                                }
                            })
                        );
                    }
                    // 线框：单元四角闭合折线（相邻单元共享边，重叠绘制无色差）。
                    outlineInstances.push(
                        new GeometryInstance({
                            geometry: new GroundPolylineGeometry({
                                positions: [
                                    Cartesian3.fromDegrees(west, south),
                                    Cartesian3.fromDegrees(east, south),
                                    Cartesian3.fromDegrees(east, north),
                                    Cartesian3.fromDegrees(west, north)
                                ],
                                width: this.outlineWidth,
                                loop: true
                            }),
                            attributes: {
                                color: ColorGeometryInstanceAttribute.fromColor(
                                    this.outlineColor
                                )
                            }
                        })
                    );
                    if (collectLabels) {
                        this.labelCandidates.push({
                            longitude: centerLon,
                            latitude: centerLat,
                            code: getGeographicGridCode(
                                centerLon,
                                centerLat,
                                level as GeographicGridLevel
                            )
                        });
                    }
                }
            }
        }

        if (fillInstances.length > 0) {
            const primitive = new GroundPrimitive({
                geometryInstances: fillInstances,
                appearance: new PerInstanceColorAppearance({ flat: true, translucent: true }),
                asynchronous: false,
                show: this.visible
            });
            this.cellPrimitive = this.viewer.scene.groundPrimitives.add(primitive);
        }
        if (outlineInstances.length > 0) {
            const primitive = new GroundPolylinePrimitive({
                geometryInstances: outlineInstances,
                appearance: new PolylineColorAppearance(),
                asynchronous: false,
                show: this.visible
            });
            this.outlinePrimitive = this.viewer.scene.groundPrimitives.add(primitive);
        }
    }

    /** 单元编码标签：仅在单元屏幕像素能容纳完整编码且数量未超限时显示。 */
    private rebuildLabels(bounds: ViewBounds, level: GeographicGridDisplayLevel): void {
        this.labelCollection.removeAll();
        if (!this.showLabels || level === 0 || this.labelCandidates.length === 0) return;
        if (this.labelCandidates.length > this.maximumLabels) return;

        const definition = getGeographicGridDefinition(level);
        const { stepLon } = this.levelSteps(level);
        const canvasWidth = this.viewer.scene.canvas.clientWidth;
        if (bounds.longitudeSpan <= 0 || canvasWidth <= 0) return;
        const cellScreenPixels = (stepLon / bounds.longitudeSpan) * canvasWidth;
        const fontSize = parseFontPixelSize(this.labelFont);
        const minCodePixels = definition.codeLength * fontSize * 0.62 + 8;
        if (cellScreenPixels < minCodePixels) return;

        for (const candidate of this.labelCandidates) {
            this.labelCollection.add({
                position: Cartesian3.fromDegrees(candidate.longitude, candidate.latitude),
                text: candidate.code,
                font: this.labelFont,
                fillColor: this.labelColor,
                showBackground: true,
                backgroundColor: this.labelBackgroundColor,
                backgroundPadding: new Cartesian2(3, 2),
                horizontalOrigin: HorizontalOrigin.CENTER,
                verticalOrigin: VerticalOrigin.CENTER,
                heightReference: HeightReference.CLAMP_TO_GROUND,
                disableDepthTestDistance: Number.POSITIVE_INFINITY
            });
        }
    }

    /** 重建悬浮/选中高亮（线框加粗变色，选中优先于悬浮）。 */
    private rebuildHighlight(): void {
        this.removeHighlightPrimitive();
        const cell = this._selectedCell ?? this._hoveredCell;
        if (!cell || !this.visible) return;
        const color = this._selectedCell ? this.selectedColor : this.hoverColor;
        const primitive = new GroundPolylinePrimitive({
            geometryInstances: new GeometryInstance({
                geometry: new GroundPolylineGeometry({
                    positions: [
                        Cartesian3.fromDegrees(cell.west, cell.south),
                        Cartesian3.fromDegrees(cell.east, cell.south),
                        Cartesian3.fromDegrees(cell.east, cell.north),
                        Cartesian3.fromDegrees(cell.west, cell.north)
                    ],
                    width: this.outlineWidth + 2,
                    loop: true
                }),
                attributes: {
                    color: ColorGeometryInstanceAttribute.fromColor(color)
                }
            }),
            appearance: new PolylineColorAppearance(),
            asynchronous: false,
            show: this.visible
        });
        this.highlightPrimitive = this.viewer.scene.groundPrimitives.add(primitive);
    }

    /** 更新选中单元的编码标签（0 级显示提示文字）。 */
    private updateSelectedLabel(): void {
        this.selectedLabelCollection.removeAll();
        const cell = this._selectedCell;
        if (!cell) return;
        this.selectedLabelCollection.add({
            position: Cartesian3.fromDegrees(cell.longitude, cell.latitude),
            text: cell.code ?? '0 级 · 无编码',
            font: this.labelFont,
            fillColor: this.labelColor,
            showBackground: true,
            backgroundColor: this.labelBackgroundColor,
            backgroundPadding: new Cartesian2(4, 2),
            horizontalOrigin: HorizontalOrigin.CENTER,
            verticalOrigin: VerticalOrigin.CENTER,
            heightReference: HeightReference.CLAMP_TO_GROUND,
            disableDepthTestDistance: Number.POSITIVE_INFINITY
        });
    }

    private setSelectedCell(
        cell: GridInstanceCell | undefined,
        notify: boolean
    ): void {
        if (sameCell(this._selectedCell, cell)) return;
        this._selectedCell = cell;
        this.updateSelectedLabel();
        this.rebuildHighlight();
        if (notify) this.onSelect?.(cell);
        this.viewer.scene.requestRender();
    }

    // ------------------------------------------------------------------
    // 交互
    // ------------------------------------------------------------------

    private onMouseMove(position: Cartesian2): void {
        if (this.destroyed || !this.visible || !this.hoverable) return;
        const cell = this.pick(position);
        if (sameCell(this._hoveredCell, cell)) return;
        this._hoveredCell = cell;
        this.rebuildHighlight();
        this.onHoverChange?.(cell);
        this.viewer.scene.canvas.style.cursor = cell ? 'pointer' : '';
    }

    private onPick(position: Cartesian2): void {
        if (this.destroyed || !this.visible || !this.selectable) return;
        const cell = this.pick(position);
        this.setSelectedCell(cell, true);
    }

    // ------------------------------------------------------------------
    // 级别与视域
    // ------------------------------------------------------------------

    private levelSteps(level: GeographicGridDisplayLevel): {
        stepLon: number;
        stepLat: number;
    } {
        if (level === 0) {
            return {
                stepLon: GEOGRAPHIC_LEVEL0.lonResolutionDegrees,
                stepLat: GEOGRAPHIC_LEVEL0.latResolutionDegrees
            };
        }
        const definition = GEOGRAPHIC_GRID_DEFINITIONS[level - 1]!;
        return {
            stepLon: definition.resolutionDegrees,
            stepLat: definition.resolutionDegrees
        };
    }

    /**
     * auto 选级：从细到粗找第一个「单元屏幕像素 ≥ minCellPixels」的级别；
     * 最粗的 1 级仍过密时用 0 级（6°×4°）兜底。
     */
    private selectAutomaticLevel(bounds: ViewBounds): GeographicGridDisplayLevel {
        const canvasWidth = this.viewer.scene.canvas.clientWidth;
        if (bounds.longitudeSpan > 0 && canvasWidth > 0) {
            for (let level = 9 as GeographicGridLevel; level >= 1; level -= 1) {
                const step = GEOGRAPHIC_GRID_DEFINITIONS[level - 1]!.resolutionDegrees;
                if ((step / bounds.longitudeSpan) * canvasWidth >= this.minCellPixels) {
                    return level;
                }
            }
        }
        return 0;
    }

    /** 单元数超限时逐级退粗，保证单次构建规模可控（0 级全球仅 60×45）。 */
    private fitCellBudget(
        bounds: ViewBounds,
        level: GeographicGridDisplayLevel
    ): GeographicGridDisplayLevel {
        let current = level;
        while (current > 0) {
            const { stepLon, stepLat } = this.levelSteps(current);
            const cellCount =
                Math.ceil(bounds.longitudeSpan / stepLon) *
                Math.ceil(bounds.latitudeSpan / stepLat);
            if (cellCount <= this.maximumCells) return current;
            current = (current - 1) as GeographicGridDisplayLevel;
        }
        return 0;
    }

    private getViewBounds(): ViewBounds {
        const rectangle =
            this.viewer.camera.computeViewRectangle(this.viewer.scene.globe.ellipsoid) ??
            Rectangle.MAX_VALUE;
        const west = clampLongitude(CesiumMath.toDegrees(rectangle.west));
        const east = clampLongitude(CesiumMath.toDegrees(rectangle.east));
        const south = Math.max(-90, CesiumMath.toDegrees(rectangle.south));
        const north = Math.min(90, CesiumMath.toDegrees(rectangle.north));
        const wrapsDateLine = east < west;
        const longitudeIntervals = wrapsDateLine
            ? [
                { west, east: 180 },
                { west: -180, east }
            ]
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

    // ------------------------------------------------------------------
    // 资源管理
    // ------------------------------------------------------------------

    private removeCellPrimitive(): void {
        if (!this.cellPrimitive) return;
        this.viewer.scene.groundPrimitives.remove(this.cellPrimitive);
        this.cellPrimitive.destroy();
        this.cellPrimitive = undefined;
    }

    private removeOutlinePrimitive(): void {
        if (!this.outlinePrimitive) return;
        this.viewer.scene.groundPrimitives.remove(this.outlinePrimitive);
        this.outlinePrimitive.destroy();
        this.outlinePrimitive = undefined;
    }

    private removeHighlightPrimitive(): void {
        if (!this.highlightPrimitive) return;
        this.viewer.scene.groundPrimitives.remove(this.highlightPrimitive);
        this.highlightPrimitive.destroy();
        this.highlightPrimitive = undefined;
    }

    private assertAlive(): void {
        if (this.destroyed) {
            throw new Error('[GridInstanceLayer] The layer has been destroyed.');
        }
    }
}

// ----------------------------------------------------------------------
// 工具函数
// ----------------------------------------------------------------------

function sameCell(
    a: GridInstanceCell | undefined,
    b: GridInstanceCell | undefined
): boolean {
    if (a === b) return true;
    if (!a || !b) return false;
    return (
        a.level === b.level &&
        a.west === b.west &&
        a.south === b.south &&
        a.east === b.east &&
        a.north === b.north
    );
}
