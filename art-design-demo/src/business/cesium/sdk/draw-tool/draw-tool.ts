/**
 * DrawTool — 图上测量工具（点位/线/面绘制与测距/测面，自业务代码移植）。
 *
 * 与 PlotDrawer（军事标绘）互补：DrawTool 面向图上测量与基础点线面标绘，
 * 使用 CustomDataSource 管理实体，绘制过程中右击结束（测距/测面为多段线，
 * 点绘制可连续落点，右击退出）。
 *
 * 集成说明：WmcsContextMenu 会检查 isDrawing，绘制期间右击不再弹出全局菜单。
 */
import * as CesiumNs from 'cesium';
import {
    Cartesian2,
    Cartesian3,
    Cartographic,
    CallbackProperty,
    Color,
    CustomDataSource,
    defined,
    DistanceDisplayCondition,
    Entity,
    HeightReference,
    LabelStyle,
    Math as CesiumMath,
    NearFarScalar,
    PolygonHierarchy,
    ScreenSpaceEventHandler,
    ScreenSpaceEventType,
    SceneTransforms,
    Viewer
} from 'cesium';
import { calculateArea, calculateDistance, calculateLineCenter, calculatePolygonCenter, getDistance } from './calculate';
import { createDashMaterial } from '../utils/dash-material';

/**
 * 世界坐标 → 窗口坐标（兼容 cesium 1.95 与新版）。
 * 新版（1.90+）命名 `SceneTransforms.worldToWindowCoordinates`；
 * cesium 1.95 命名 `SceneTransforms.wgs84ToWindowCoordinates`（旧命名，新版已移除）。
 * 业务侧若用 cesium 1.95，SDK 需按运行环境回退，避免 `is not a function`。
 */
function worldToWindowCoordinates(
    scene: Viewer['scene'],
    position: Cartesian3,
    result?: Cartesian2
): Cartesian2 | undefined {
    const transforms = SceneTransforms as unknown as {
        worldToWindowCoordinates?: (s: unknown, p: unknown, r?: unknown) => Cartesian2 | undefined;
        wgs84ToWindowCoordinates?: (s: unknown, p: unknown, r?: unknown) => Cartesian2 | undefined;
    };
    const fn = transforms.worldToWindowCoordinates ?? transforms.wgs84ToWindowCoordinates;
    return fn ? fn(scene, position, result) : undefined;
}

/** 绘制类型。 */
export type DrawToolType = 'Point' | 'Polyline' | 'PolylineProfile' | 'Polygon';

/** 绘制回调事件类型。 */
export type DrawToolEventType = 'click' | 'left' | 'move' | 'rightClick';

/** 绘制回调。 */
export type DrawToolCallback = (entity: unknown, type: DrawToolEventType, position?: Cartesian2) => void;

/** 一次绘制产生的实体组（点/线/面及标签），支持选中编辑与单独删除。 */
export interface DrawResult {
    /** 结果唯一标识。 */
    id: string;
    /** 结果类型。 */
    type: 'point' | 'polyline' | 'polygon';
    /** 组成该结果的实体（线/面/顶点/标签）。 */
    entities: Entity[];
    /** 顶点对应的点实体（编辑拖动时同步移动）。 */
    vertexEntities?: Entity[];
    /** 可编辑关键点。 */
    keyPositions: Cartesian3[];
    /** 更新第 index 个关键点并刷新图形。 */
    updateVertex(index: number, position: Cartesian3): void;
}

/** 样式配置。 */
export interface DrawToolStyles {
    point?: Record<string, unknown>;
    polyline?: Record<string, unknown>;
    polygon?: Record<string, unknown>;
    label?: Record<string, unknown>;
}

export interface DrawToolOptions {
    /** 各实体样式覆盖。 */
    styles?: DrawToolStyles;
    /** 数据源 zIndex。 */
    dataSourceZIndex?: number;
}

const DEFAULT_POINT_STYLE = {
    color: Color.RED,
    pixelSize: 5,
    disableDepthTestDistance: Number.POSITIVE_INFINITY
};

const DEFAULT_POLYLINE_STYLE = {
    color: Color.RED,
    width: 3,
    // 自定义沿线虚线材质（拐角连续、1.95 兼容），整条线 24 个虚线周期。
    material: createDashMaterial(CesiumNs, { color: Color.YELLOW }),
    depthFailMaterial: createDashMaterial(CesiumNs, { color: Color.YELLOW }),
    disableDepthTestDistance: Number.POSITIVE_INFINITY,
    zIndex: 100
};

const DEFAULT_POLYGON_STYLE = {
    height: 1,
    material: Color.RED.withAlpha(0.4),
    disableDepthTestDistance: Number.POSITIVE_INFINITY,
    zIndex: 100
};

const DEFAULT_LABEL_STYLE = {
    font: '18px "Alibaba PuHuiTi", sans-serif',
    fillColor: Color.YELLOW,
    scale: 1.2,
    pixelOffset: new Cartesian2(0, 30),
    disableDepthTestDistance: Number.POSITIVE_INFINITY,
    zIndex: 9999,
    distanceDisplayCondition: new DistanceDisplayCondition(0, Number.POSITIVE_INFINITY),
    showBackground: false,
    backgroundColor: Color.BLACK.withAlpha(0.7),
    backgroundPadding: new Cartesian2(5, 3),
    scaleByDistance: new NearFarScalar(1e3, 1.5, 1e7, 0.2),
    outlineColor: Color.BLACK,
    outlineWidth: 1,
    style: LabelStyle.FILL_AND_OUTLINE
};

/**
 * 图上测量工具。
 */
export class DrawTool {
    private viewer: Viewer;
    private drawHandler: ScreenSpaceEventHandler | null = null;
    private dataSource: CustomDataSource | null = null;
    private tempDataSource: CustomDataSource | null = null;
    private tempPositions: Cartesian3[] = [];
    private mousePos: Cartesian3 | null = null;
    private drawType: DrawToolType | null = null;
    private originalCursor: string | null = null;
    private mousePositionElement: HTMLDivElement | null = null;
    /** 已完成的结果分组（编辑/单独删除）。 */
    private results: DrawResult[] = [];
    /** 当前会话中产生的标签实体（结束绘制时归入结果组）。 */
    private sessionLabels: Entity[] = [];
    private resultCounter = 0;
    private lastResult?: DrawResult;
    /** 编辑模式：当前编辑的结果、控制点与拖动状态。 */
    private editResult?: DrawResult;
    private editControlPoints: Entity[] = [];
    private editHandler: ScreenSpaceEventHandler | null = null;
    private editingIndex = -1;
    private readonly styles: Required<DrawToolStyles>;

    constructor(viewer: Viewer, options: DrawToolOptions = {}) {
        this.viewer = viewer;
        this.styles = {
            point: { ...DEFAULT_POINT_STYLE, ...(options.styles?.point ?? {}) },
            polyline: { ...DEFAULT_POLYLINE_STYLE, ...(options.styles?.polyline ?? {}) },
            polygon: { ...DEFAULT_POLYGON_STYLE, ...(options.styles?.polygon ?? {}) },
            label: { ...DEFAULT_LABEL_STYLE, ...(options.styles?.label ?? {}) }
        };
        this.initMousePositionElement();
    }

    /** 是否处于绘制/测量会话中（绘制期间右键用于结束绘制而非弹出全局菜单）。 */
    get isDrawing(): boolean {
        return this.drawHandler !== null;
    }

    /** 是否处于编辑模式。 */
    get isEditing(): boolean {
        return this.editResult !== undefined;
    }

    /** 通过实体 id 查找结果组（用于右键删除 / 左键选中）。 */
    findResultByEntityId(id: string): DrawResult | undefined {
        return this.results.find((result) =>
            result.entities.some((entity) => entity.id === id)
        );
    }

    /** 是否为编辑模式的控制点实体。 */
    isEditControlPoint(id: string): boolean {
        return this.editControlPoints.some((point) => point.id === id);
    }

    /** 当前编辑中的结果（命中控制点时用于归属到所属结果）。 */
    getEditingResult(): DrawResult | undefined {
        return this.editResult;
    }

    /** 鼠标位置是否靠近某个编辑控制点（拖动命中 / 防止误退）。 */
    isNearEditControlPoint(position: Cartesian2, threshold = 18): boolean {
        return this.findNearestControlPoint(position, threshold) !== undefined;
    }

    /** 全部已完成的结果分组（用于导出 JSON）。 */
    getResults(): DrawResult[] {
        return this.results;
    }

    /** 从坐标数组创建结果分组（用于导入历史标绘 JSON），不进入绘制会话。 */
    addResultFromPositions(
        type: 'point' | 'polyline' | 'polygon',
        positions: { longitude: number; latitude: number; height?: number }[]
    ): void {
        this.initDataSources();
        const cartesians = positions.map((p) => Cartesian3.fromDegrees(p.longitude, p.latitude, p.height ?? 0));
        if (type === 'point') {
            const first = cartesians[0];
            if (!first) return;
            const entity = this.addPoint(this.toLngLatArray(first), true);
            this.createResult('point', entity as Entity, [], [first]);
            return;
        }
        if (type === 'polyline') {
            if (cartesians.length < 2) return;
            const entity = this.dataSource?.entities.add({
                polyline: { positions: cartesians, ...this.styles.polyline }
            });
            const vertexEntities = this.addAllPointsToDataSource(cartesians, true);
            this.createResult('polyline', entity as Entity, vertexEntities, cartesians);
            return;
        }
        if (cartesians.length < 3) return;
        const closed = [...cartesians, cartesians[0]!];
        const entity = this.dataSource?.entities.add({
            polyline: { positions: closed, ...this.styles.polyline },
            polygon: {
                hierarchy: new PolygonHierarchy(cartesians),
                extrudedHeightReference: HeightReference.CLAMP_TO_GROUND,
                ...this.styles.polygon
            }
        });
        const vertexEntities = this.addAllPointsToDataSource(cartesians, true);
        this.createResult('polygon', entity as Entity, vertexEntities, cartesians);
    }

    /**
     * 命中检测：返回鼠标位置命中的结果（基于屏幕投影，绕开 pick 失效/遮挡）。
     * 点：距关键点阈值内；线：距任一线段阈值内；面：在面内或距边阈值内。
     */
    hitTest(position: Cartesian2, threshold = 12): DrawResult | undefined {
        for (const result of this.results) {
            if (this.hitTestResult(result, position, threshold)) {
                return result;
            }
        }
        return undefined;
    }

    /** 单结果命中检测。 */
    private hitTestResult(result: DrawResult, position: Cartesian2, threshold: number): boolean {
        const points: Cartesian2[] = [];
        for (const key of result.keyPositions) {
            const screen = worldToWindowCoordinates(this.viewer.scene, key);
            if (screen) {
                points.push(screen);
            }
        }
        if (points.length === 0) return false;

        if (result.type === 'point') {
            return points.some((point) => Cartesian2.distance(point, position) <= threshold);
        }
        if (result.type === 'polyline') {
            for (let i = 0; i < points.length - 1; i += 1) {
                if (distanceToSegment(position, points[i]!, points[i + 1]!) <= threshold) {
                    return true;
                }
            }
            return false;
        }
        // polygon：面内或距边阈值内。
        if (pointInPolygon(position, points)) {
            return true;
        }
        for (let i = 0; i < points.length; i += 1) {
            const next = points[(i + 1) % points.length]!;
            if (distanceToSegment(position, points[i]!, next) <= threshold) {
                return true;
            }
        }
        return false;
    }

    /** 进入指定结果的编辑模式（控制点拖动修改形状）。 */
    enterEdit(entityId: string): boolean {
        const result = this.findResultByEntityId(entityId);
        if (!result) return false;
        this.exitEdit();
        this.editResult = result;

        // 在关键点处创建红色控制点。
        this.editControlPoints = result.keyPositions.map((position, index) => {
            const controlPoint = this.viewer.entities.add({
                position,
                point: {
                    pixelSize: 10,
                    color: Color.RED,
                    heightReference: HeightReference.CLAMP_TO_GROUND,
                    disableDepthTestDistance: Number.POSITIVE_INFINITY
                }
            });
            (controlPoint as unknown as { _editIndex: number })._editIndex = index;
            return controlPoint;
        });

        // 拖动控制点更新形状。
        this.editHandler = new ScreenSpaceEventHandler(this.viewer.scene.canvas);
        this.editHandler.setInputAction((event: ScreenSpaceEventHandler.PositionedEvent) => {
            // 优先拾取控制点；被上层实体遮挡时依次用 drillPick 与屏幕距离兜底。
            const controlPoint = this.findEditControlPoint(event.position)
                ?? this.findNearestControlPoint(event.position, 20);
            if (controlPoint) {
                this.editingIndex = (controlPoint as unknown as { _editIndex: number })._editIndex;
                this.viewer.scene.screenSpaceCameraController.enableRotate = false;
            }
        }, ScreenSpaceEventType.LEFT_DOWN);

        this.editHandler.setInputAction((event: ScreenSpaceEventHandler.MotionEvent) => {
            if (this.editingIndex < 0) return;
            const ray = this.viewer.camera.getPickRay(event.endPosition);
            if (!ray) return;
            const position = this.viewer.scene.globe.pick(ray, this.viewer.scene);
            if (!position) return;
            const controlPoint = this.editControlPoints[this.editingIndex];
            (controlPoint?.position as unknown as { setValue?: (v: Cartesian3) => void } | undefined)
                ?.setValue?.(position);
            this.editResult?.updateVertex(this.editingIndex, position);
        }, ScreenSpaceEventType.MOUSE_MOVE);

        this.editHandler.setInputAction(() => {
            this.editingIndex = -1;
            this.viewer.scene.screenSpaceCameraController.enableRotate = true;
        }, ScreenSpaceEventType.LEFT_UP);
        return true;
    }

    /** 拾取编辑控制点：先 scene.pick，被遮挡时 drillPick 穿透。 */
    private findEditControlPoint(position: Cartesian2): Entity | undefined {
        const candidates = [this.viewer.scene.pick(position), ...this.viewer.scene.drillPick(position)];
        for (const picked of candidates) {
            if (!defined(picked)) continue;
            const pickedId = (picked as { id?: unknown }).id;
            const id = typeof pickedId === 'string' ? pickedId : (pickedId as { id?: unknown } | undefined)?.id;
            const controlPoint = this.editControlPoints.find((point) => point.id === id);
            if (controlPoint) {
                return controlPoint;
            }
        }
        return undefined;
    }

    /** 按屏幕距离找最近的编辑控制点（绕开拾取遮挡）。 */
    private findNearestControlPoint(position: Cartesian2, threshold: number): Entity | undefined {
        let nearest: Entity | undefined;
        let minDistance = Infinity;
        for (const controlPoint of this.editControlPoints) {
            const worldPosition = controlPoint.position?.getValue?.();
            if (!worldPosition) continue;
            const screenPosition = worldToWindowCoordinates(this.viewer.scene, worldPosition);
            if (!screenPosition) continue;
            const distance = Cartesian2.distance(screenPosition, position);
            if (distance < minDistance && distance <= threshold) {
                minDistance = distance;
                nearest = controlPoint;
            }
        }
        return nearest;
    }

    /** 退出编辑模式（移除控制点与事件）。 */
    exitEdit(): void {
        for (const controlPoint of this.editControlPoints) {
            this.viewer.entities.remove(controlPoint);
        }
        this.editControlPoints = [];
        this.editHandler?.destroy();
        this.editHandler = null;
        this.editResult = undefined;
        this.editingIndex = -1;
        this.viewer.scene.screenSpaceCameraController.enableRotate = true;
    }

    /** 删除指定结果组（含其全部实体），正在编辑时同步退出。 */
    removeResult(result: DrawResult): void {
        for (const entity of result.entities) {
            this.dataSource?.entities.remove(entity);
        }
        if (this.editResult === result) {
            this.exitEdit();
        }
        const index = this.results.indexOf(result);
        if (index >= 0) {
            this.results.splice(index, 1);
        }
    }

    /** 激活点线面绘制。 */
    draw(drawType: DrawToolType, callback?: DrawToolCallback): void {
        this.clearTempData();
        this.sessionLabels = [];
        this.lastResult = undefined;
        this.initDataSources();

        const container = this.viewer.container as HTMLElement;
        this.originalCursor = container.style.cursor;
        container.style.cursor = 'crosshair';

        if (this.mousePositionElement) {
            this.mousePositionElement.style.display = 'block';
        }
        this.drawType = drawType;
        this.registerEvents(callback);
    }

    /** 结束当前绘制会话（清空预览与事件，保留已绘制实体）。 */
    stop(): void {
        this.clearTempData();
        this.removeAllEvents();
    }

    /** 测距：绘制多段线，右击结束并标注总距离。 */
    measureDistance(): void {
        this.draw('Polyline', (entity, type, position) => {
            if (!entity) return;
            if (type === 'move') {
                if (this.tempPositions.length === 0 || !this.mousePos || !position) return;
                const start = this.tempPositions[this.tempPositions.length - 1]!;
                const distance = getDistance(start, this.mousePos);
                const tipText =
                    this.tempPositions.length === 0
                        ? '鼠标左键点击绘制第一个点位'
                        : `鼠标左键点击绘制后续点位，鼠标右键结束，当前距离：${distance.toFixed(2)} 公里`;
                this.updateMousePosition(position, tipText);
            } else if (type === 'left') {
                if (this.tempPositions.length <= 1) return;
                const start = this.tempPositions[this.tempPositions.length - 2]!;
                const end = this.tempPositions[this.tempPositions.length - 1]!;
                const distance = getDistance(start, end);
                const center = calculateLineCenter(start, end);
                this.addText(center, `${distance.toFixed(2)} 公里`, '18px', 'segment');
            } else if (type === 'rightClick') {
                const polyline = (entity as { polyline?: { positions?: { getValue?: () => Cartesian3[] } } }).polyline;
                const positions = polyline?.positions?.getValue?.();
                if (positions && positions.length > 0) {
                    const total = calculateDistance(positions);
                    const last = positions[positions.length - 1]!;
                    this.addText(last, `总距离：${total.toFixed(2)} 公里`, '22px', 'total');
                }
            }
        });
    }

    /** 测面：绘制多边形，右击结束并标注总面积。 */
    measureArea(): void {
        this.draw('Polygon', (entity, type, position) => {
            if (!entity) return;
            const polygon = (entity as { polygon?: { hierarchy?: { getValue?: () => { positions?: Cartesian3[] } } } }).polygon;
            if (type === 'move') {
                const positions = polygon?.hierarchy?.getValue?.()?.positions;
                if (!positions || positions.length === 0 || !position) return;
                const area = calculateArea(positions);
                const tipText =
                    this.tempPositions.length === 0
                        ? '鼠标左键点击绘制第一个点位'
                        : `鼠标左键点击绘制后续点位，鼠标右键结束，当前面积：${area.toFixed(2)} 平方公里`;
                this.updateMousePosition(position, tipText);
            } else if (type === 'rightClick') {
                const positions = polygon?.hierarchy?.getValue?.()?.positions;
                if (!positions || positions.length === 0) return;
                const area = calculateArea(positions);
                const center = calculatePolygonCenter(positions);
                this.addText(center, `总面积：${area.toFixed(2)} 平方公里`, '22px', 'total');
            }
        });
    }

    /** 清除所有绘制内容与会话。 */
    clearAll(): void {
        this.exitEdit();
        this.clearTempData();
        this.resetDataSources();
        this.removeAllEvents();
    }

    /** 销毁工具。 */
    destroy(): void {
        this.clearAll();
        this.drawHandler = null;
        this.originalCursor = null;
        this.drawType = null;
        this.mousePositionElement?.remove();
        this.mousePositionElement = null;
        this.tempPositions = [];
        this.mousePos = null;
    }

    // ── 内部：提示元素与数据源 ────────────────────────────────────────
    private initMousePositionElement(): void {
        let element = this.viewer.container.querySelector<HTMLDivElement>('.wmcs-draw-mouse-position');
        if (!element) {
            element = document.createElement('div');
            element.className = 'wmcs-draw-mouse-position';
            Object.assign(element.style, {
                position: 'absolute',
                color: 'white',
                fontSize: '14px',
                pointerEvents: 'none',
                background: 'rgba(0, 0, 0, 0.59)',
                padding: '5px 10px',
                borderRadius: '5px',
                zIndex: '9999',
                display: 'none'
            });
            this.viewer.container.appendChild(element);
        }
        this.mousePositionElement = element;
    }

    private initDataSources(): void {
        if (!this.dataSource) {
            this.dataSource = new CustomDataSource('wmcs-draw-tool');
            this.dataSource.show = true;
            this.viewer.dataSources.add(this.dataSource);
        }
        if (!this.tempDataSource) {
            this.tempDataSource = new CustomDataSource('wmcs-draw-tool-temp');
            this.tempDataSource.show = true;
            this.viewer.dataSources.add(this.tempDataSource);
        }
    }

    private updateMousePosition(position: Cartesian2, text: string): void {
        if (!this.mousePositionElement) return;
        this.mousePositionElement.style.left = `${position.x + 5}px`;
        this.mousePositionElement.style.top = `${position.y + 5}px`;
        this.mousePositionElement.textContent = text;
    }

    // ── 内部：事件注册 ──────────────────────────────────────────────
    private registerEvents(callback?: DrawToolCallback): void {
        if (!this.drawHandler) {
            this.drawHandler = new ScreenSpaceEventHandler(this.viewer.scene.canvas);
        }
        switch (this.drawType) {
            case 'Point':
                this.registerPointEvents(callback);
                break;
            case 'Polyline':
                this.registerPolylineEvents(callback);
                break;
            case 'Polygon':
                this.registerPolygonEvents(callback);
                break;
            default:
                break;
        }
    }

    private registerPointEvents(callback?: DrawToolCallback): void {
        this.drawHandler?.setInputAction((event: ScreenSpaceEventHandler.MotionEvent) => {
            this.updateMousePosition(event.endPosition, '鼠标左键点击绘制点位，右键结束');
        }, ScreenSpaceEventType.MOUSE_MOVE);

        this.drawHandler?.setInputAction((event: ScreenSpaceEventHandler.PositionedEvent) => {
            const point = this.pickPosition(event.position);
            if (!point) return;
            const entity = this.addPoint(this.toLngLatArray(point), true);
            // 每个点独立成组，支持左键选中编辑 / 右键删除。
            this.createResult('point', entity as Entity, [], [point]);
            callback?.(entity, 'click');
        }, ScreenSpaceEventType.LEFT_CLICK);

        // 右键结束标点会话。
        this.drawHandler?.setInputAction(() => {
            this.stop();
        }, ScreenSpaceEventType.RIGHT_CLICK);
    }

    private registerPolylineEvents(callback?: DrawToolCallback): void {
        this.drawHandler?.setInputAction((event: ScreenSpaceEventHandler.PositionedEvent) => {
            const point = this.pickPosition(event.position);
            if (!point) return;
            this.tempPositions.push(point);
            this.updatePolylinePreview();
            callback?.(this.getCurrentPolylineEntity(), 'left');
        }, ScreenSpaceEventType.LEFT_CLICK);

        this.drawHandler?.setInputAction((event: ScreenSpaceEventHandler.MotionEvent) => {
            const point = this.pickPosition(event.endPosition);
            if (!point) return;
            const tipText =
                this.tempPositions.length === 0
                    ? '鼠标左键点击绘制第一个点位'
                    : '鼠标左键点击绘制后续点位，鼠标右键结束绘制线';
            this.updateMousePosition(event.endPosition, tipText);
            this.mousePos = point;
            this.updatePolylinePreview();
            callback?.(this.getCurrentPolylineEntity(), 'move', event.endPosition);
        }, ScreenSpaceEventType.MOUSE_MOVE);

        this.drawHandler?.setInputAction(() => {
            this.finalizePolyline(callback);
        }, ScreenSpaceEventType.RIGHT_CLICK);
    }

    private registerPolygonEvents(callback?: DrawToolCallback): void {
        this.drawHandler?.setInputAction((event: ScreenSpaceEventHandler.PositionedEvent) => {
            const point = this.pickPosition(event.position);
            if (!point) return;
            this.tempPositions.push(point);
            this.updatePolygonPreview();
        }, ScreenSpaceEventType.LEFT_CLICK);

        this.drawHandler?.setInputAction((event: ScreenSpaceEventHandler.MotionEvent) => {
            const point = this.pickPosition(event.endPosition);
            if (!point) return;
            const tipText =
                this.tempPositions.length === 0
                    ? '鼠标左键点击绘制第一个点位'
                    : '鼠标左键点击绘制后续点位，鼠标右键结束绘制面';
            this.updateMousePosition(event.endPosition, tipText);
            this.mousePos = point;
            const entity = this.updatePolygonPreview();
            callback?.(entity, 'move', event.endPosition);
        }, ScreenSpaceEventType.MOUSE_MOVE);

        this.drawHandler?.setInputAction(() => {
            this.finalizePolygon(callback);
        }, ScreenSpaceEventType.RIGHT_CLICK);
    }

    // ── 内部：完成绘制 ──────────────────────────────────────────────
    private finalizePolyline(callback?: DrawToolCallback): void {
        if (this.tempPositions.length < 2) {
            console.warn('[DrawTool] 请至少绘制 2 个点来构成一条线');
            // 点数不足也要结束绘制会话（释放 drawHandler），否则 isDrawing 卡死、
            // 全局右键菜单被永久拦截。
            this.stop();
            return;
        }
        const entity = this.dataSource?.entities.add({
            polyline: {
                positions: [...this.tempPositions],
                ...this.styles.polyline
            }
        });
        const vertexEntities = this.addAllPointsToDataSource(this.tempPositions, true);
        const result = this.createResult('polyline', entity as Entity, vertexEntities, [...this.tempPositions]);
        this.lastResult = result;
        callback?.(entity, 'rightClick');
        // 回调中新增的标签（如总距离）归入结果组，右键删除时一并移除。
        if (this.sessionLabels.length > 0) {
            result.entities.push(...this.sessionLabels);
            this.sessionLabels = [];
        }
        this.lastResult = undefined;
        this.stop();
    }

    private finalizePolygon(callback?: DrawToolCallback): void {
        if (this.tempPositions.length < 3) {
            console.warn('[DrawTool] 请至少绘制 3 个点来构成一个面');
            // 点数不足也要结束绘制会话（释放 drawHandler），否则 isDrawing 卡死、
            // 全局右键菜单被永久拦截。
            this.stop();
            return;
        }
        const closedPositions = [...this.tempPositions, this.tempPositions[0]!];
        const entity = this.dataSource?.entities.add({
            polyline: {
                positions: closedPositions,
                ...this.styles.polyline
            },
            polygon: {
                hierarchy: new PolygonHierarchy([...this.tempPositions]),
                extrudedHeightReference: HeightReference.CLAMP_TO_GROUND,
                ...this.styles.polygon
            }
        });
        const vertexEntities = this.addAllPointsToDataSource(this.tempPositions, true);
        const result = this.createResult('polygon', entity as Entity, vertexEntities, [...this.tempPositions]);
        this.lastResult = result;
        callback?.(entity, 'rightClick');
        // 回调中新增的标签（如总面积）归入结果组，右键删除时一并移除。
        if (this.sessionLabels.length > 0) {
            result.entities.push(...this.sessionLabels);
            this.sessionLabels = [];
        }
        this.lastResult = undefined;
        this.stop();
    }

    /** 创建结果分组并注册。 */
    private createResult(
        type: DrawResult['type'],
        mainEntity: Entity,
        vertexEntities: Entity[],
        keyPositions: Cartesian3[]
    ): DrawResult {
        const result: DrawResult = {
            id: `wmcs-draw-${this.resultCounter++}`,
            type,
            entities: [...vertexEntities, ...this.sessionLabels],
            vertexEntities: [...vertexEntities],
            keyPositions: [...keyPositions],
            updateVertex: (index, position) => {
                result.keyPositions[index] = position;
                // 同步移动结果组内对应的顶点点实体（避免原位置残留红点）。
                const vertexEntity = result.vertexEntities?.[index];
                (vertexEntity?.position as unknown as { setValue?: (v: Cartesian3) => void } | undefined)
                    ?.setValue?.(position);
                this.applyKeyPositions(result);
            }
        };
        if (mainEntity) {
            result.entities.push(mainEntity);
        }
        this.sessionLabels = [];
        this.results.push(result);
        return result;
    }

    /** 将结果关键点应用到主图形（线/面/点），并实时刷新测距/测面文字标注。 */
    private applyKeyPositions(result: DrawResult): void {
        if (result.type === 'polyline') {
            const lineEntity = result.entities.find((entity) => entity.polyline);
            (lineEntity?.polyline?.positions as { setValue?: (v: Cartesian3[]) => void } | undefined)
                ?.setValue?.([...result.keyPositions]);
            this.updatePolylineLabels(result);
        } else if (result.type === 'polygon') {
            const polygonEntity = result.entities.find((entity) => entity.polygon);
            (polygonEntity?.polygon?.hierarchy as { setValue?: (v: PolygonHierarchy) => void } | undefined)
                ?.setValue?.(new PolygonHierarchy([...result.keyPositions]));
            const outlineEntity = result.entities.find((entity) => entity.polyline);
            (outlineEntity?.polyline?.positions as { setValue?: (v: Cartesian3[]) => void } | undefined)
                ?.setValue?.([...result.keyPositions, result.keyPositions[0]!]);
            this.updatePolygonLabels(result);
        } else if (result.type === 'point') {
            const pointEntity = result.entities.find((entity) => entity.point);
            (pointEntity?.position as unknown as { setValue?: (v: Cartesian3) => void } | undefined)
                ?.setValue?.(result.keyPositions[0]!);
        }
    }

    /** 编辑拖动时实时更新测距的分段距离标签与总距离标签（文字+位置）。 */
    private updatePolylineLabels(result: DrawResult): void {
        const positions = result.keyPositions;
        if (positions.length < 2) return;
        let total = 0;
        let segmentIndex = 0;
        for (const entity of result.entities) {
            if ((entity as unknown as { _drawLabel?: string })._drawLabel !== 'segment') continue;
            const start = positions[segmentIndex];
            const end = positions[segmentIndex + 1];
            if (start && end) {
                const distance = getDistance(start, end);
                total += distance;
                this.updateLabel(entity, calculateLineCenter(start, end), `${distance.toFixed(2)} 公里`);
            }
            segmentIndex += 1;
        }
        const last = positions[positions.length - 1];
        for (const entity of result.entities) {
            if ((entity as unknown as { _drawLabel?: string })._drawLabel === 'total' && last) {
                this.updateLabel(entity, last, `总距离：${total.toFixed(2)} 公里`);
            }
        }
    }

    /** 编辑拖动时实时更新测面的总面积标签（文字+位置）。 */
    private updatePolygonLabels(result: DrawResult): void {
        const positions = result.keyPositions;
        if (positions.length < 3) return;
        const area = calculateArea(positions);
        const center = calculatePolygonCenter(positions);
        for (const entity of result.entities) {
            if ((entity as unknown as { _drawLabel?: string })._drawLabel === 'total') {
                this.updateLabel(entity, center, `总面积：${area.toFixed(2)} 平方公里`);
            }
        }
    }

    /** 更新标签实体的位置与文字（编辑拖动时实时刷新）。 */
    private updateLabel(entity: Entity, position: Cartesian3, text: string): void {
        (entity.position as unknown as { setValue?: (v: Cartesian3) => void } | undefined)?.setValue?.(position);
        const label = entity.label;
        (label?.text as { setValue?: (v: string) => void } | undefined)?.setValue?.(text);
    }

    // ── 内部：预览与实体 ────────────────────────────────────────────
    private getCurrentPolylineEntity(): unknown {
        if (this.tempPositions.length === 0) return null;
        return this.updatePolylinePreview();
    }

    private updatePolylinePreview(): unknown {
        if (!this.tempDataSource) return null;
        this.tempDataSource.entities.removeAll();

        this.tempPositions.forEach((item) => {
            const cartographic = Cartographic.fromCartesian(item);
            this.addPoint(
                [
                    CesiumMath.toDegrees(cartographic.longitude),
                    CesiumMath.toDegrees(cartographic.latitude),
                    cartographic.height + 10
                ],
                false
            );
        });

        if (this.tempPositions.length === 0) return null;

        return this.tempDataSource.entities.add({
            polyline: {
                positions: new CallbackProperty(() => {
                    const positions = [...this.tempPositions];
                    if (this.mousePos) {
                        positions.push(this.mousePos);
                    }
                    return positions;
                }, false),
                ...this.styles.polyline
            }
        });
    }

    private updatePolygonPreview(): unknown {
        if (!this.tempDataSource) return null;
        this.tempDataSource.entities.removeAll();

        this.tempPositions.forEach((item) => {
            const cartographic = Cartographic.fromCartesian(item);
            this.addPoint(
                [
                    CesiumMath.toDegrees(cartographic.longitude),
                    CesiumMath.toDegrees(cartographic.latitude),
                    cartographic.height + 10
                ],
                false
            );
        });

        if (this.tempPositions.length === 0) return null;

        if (this.tempPositions.length === 1) {
            return this.tempDataSource.entities.add({
                polyline: {
                    positions: new CallbackProperty(() => {
                        const positions = [...this.tempPositions];
                        if (this.mousePos) {
                            positions.push(this.mousePos);
                        }
                        return positions;
                    }, false),
                    ...this.styles.polyline
                }
            });
        }

        return this.tempDataSource.entities.add({
            polygon: {
                hierarchy: new CallbackProperty(() => {
                    const positions = [...this.tempPositions];
                    if (this.mousePos) {
                        positions.push(this.mousePos);
                    }
                    return new PolygonHierarchy(positions);
                }, false),
                ...this.styles.polygon
            },
            polyline: {
                positions: new CallbackProperty(() => {
                    const positions = [...this.tempPositions];
                    if (this.mousePos) {
                        positions.push(this.mousePos);
                        positions.push(positions[0]!);
                    }
                    return positions;
                }, false),
                ...this.styles.polyline
            }
        });
    }

    private pickPosition(position: Cartesian2): Cartesian3 | null {
        const ray = this.viewer.camera.getPickRay(position);
        if (!ray) return null;

        const terrainPoint = this.viewer.scene.globe.pick(ray, this.viewer.scene);
        if (terrainPoint) {
            return terrainPoint;
        }

        const ellipsoidPoint = this.viewer.scene.camera.pickEllipsoid(position);
        if (ellipsoidPoint) {
            const cartographic = Cartographic.fromCartesian(ellipsoidPoint);
            try {
                const terrainHeight = this.viewer.scene.globe.getHeight(cartographic);
                if (terrainHeight) {
                    return Cartesian3.fromRadians(
                        cartographic.longitude,
                        cartographic.latitude,
                        terrainHeight
                    );
                }
            } catch {
                // 忽略错误，使用椭球体点。
            }
            return ellipsoidPoint;
        }
        return null;
    }

    private toLngLatArray(cartesian: Cartesian3): [number, number, number] {
        const cartographic = Cartographic.fromCartesian(cartesian);
        return [
            CesiumMath.toDegrees(cartographic.longitude),
            CesiumMath.toDegrees(cartographic.latitude),
            0
        ];
    }

    private addPoint(lngLatArray: [number, number, number], isFinal: boolean): unknown {
        const target = isFinal ? this.dataSource : this.tempDataSource;
        if (!target) return {};
        return target.entities.add({
            position: Cartesian3.fromDegrees(lngLatArray[0], lngLatArray[1], lngLatArray[2]),
            point: this.styles.point
        });
    }

    private addAllPointsToDataSource(positions: Cartesian3[], isFinal: boolean): Entity[] {
        const entities: Entity[] = [];
        positions.forEach((item) => {
            const cartographic = Cartographic.fromCartesian(item);
            const entity = this.addPoint(
                [
                    CesiumMath.toDegrees(cartographic.longitude),
                    CesiumMath.toDegrees(cartographic.latitude),
                    cartographic.height
                ],
                isFinal
            );
            entities.push(entity as Entity);
        });
        return entities;
    }

    private addText(position: Cartesian3, text: string, fontSize: string, labelType?: 'segment' | 'total'): unknown {
        if (!this.dataSource) return {};
        const entity = this.dataSource.entities.add({
            position,
            label: {
                text,
                font: `${fontSize} "Alibaba PuHuiTi", sans-serif`,
                heightReference: HeightReference.CLAMP_TO_GROUND,
                ...this.styles.label
            }
        });
        // 标注类型：测距分段 / 总距离·总面积，编辑拖动时据此实时更新文字与位置。
        (entity as unknown as { _drawLabel?: string })._drawLabel = labelType;
        // 会话中的标签归入结果组，删除/编辑时一并处理。
        this.sessionLabels.push(entity);
        return entity;
    }

    private clearTempData(): void {
        this.tempDataSource?.entities.removeAll();
        this.tempPositions = [];
        this.mousePos = null;
    }

    private resetDataSources(): void {
        this.results = [];
        this.sessionLabels = [];
        this.lastResult = undefined;
        if (this.dataSource) {
            this.dataSource.entities.removeAll();
            this.viewer.dataSources.remove(this.dataSource, false);
            this.dataSource = null;
        }
        if (this.tempDataSource) {
            this.viewer.dataSources.remove(this.tempDataSource, false);
            this.tempDataSource = null;
        }
    }

    private removeAllEvents(): void {
        if (this.mousePositionElement) {
            this.mousePositionElement.style.display = 'none';
        }
        if (this.drawHandler) {
            this.drawHandler.removeInputAction(ScreenSpaceEventType.LEFT_CLICK);
            this.drawHandler.removeInputAction(ScreenSpaceEventType.MOUSE_MOVE);
            this.drawHandler.removeInputAction(ScreenSpaceEventType.RIGHT_CLICK);
            this.drawHandler.destroy();
            this.drawHandler = null;
        }
        if (this.originalCursor !== null) {
            (this.viewer.container as HTMLElement).style.cursor = this.originalCursor;
            this.originalCursor = null;
        }
        this.drawType = null;
    }
}

/** 点到线段的距离（屏幕像素）。 */
function distanceToSegment(point: Cartesian2, a: Cartesian2, b: Cartesian2): number {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const lengthSquared = dx * dx + dy * dy;
    let t = lengthSquared > 0 ? ((point.x - a.x) * dx + (point.y - a.y) * dy) / lengthSquared : 0;
    t = Math.max(0, Math.min(1, t));
    const closestX = a.x + t * dx;
    const closestY = a.y + t * dy;
    return Math.hypot(point.x - closestX, point.y - closestY);
}

/** 射线法判断屏幕点是否在多边形内。 */
function pointInPolygon(point: Cartesian2, points: Cartesian2[]): boolean {
    let inside = false;
    for (let i = 0, j = points.length - 1; i < points.length; j = i, i += 1) {
        const xi = points[i]!.x;
        const yi = points[i]!.y;
        const xj = points[j]!.x;
        const yj = points[j]!.y;
        const intersects =
            (yi > point.y) !== (yj > point.y) &&
            point.x < ((xj - xi) * (point.y - yi)) / (yj - yi) + xi;
        if (intersects) {
            inside = !inside;
        }
    }
    return inside;
}
