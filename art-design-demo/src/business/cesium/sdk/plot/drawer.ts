/**
 * PlotDrawer — 军事标绘统一管理器（由 cesium-plot-js 移植的 20 种图形的上层封装）。
 *
 * 提供：
 *   - 图形创建 / 切换 / 清除 / 绘制开关
 *   - 生长动画
 *   - 内置「分步鼠标操作提示」：跟随鼠标的悬浮提示，随绘制进度逐步切换，
 *     可通过 showTooltip 开关、hints 覆盖文案。
 *
 * 示例：
 *   const drawer = new PlotDrawer(Cesium, viewer, {
 *     defaultShape: 'FineArrow',
 *     showTooltip: true,
 *     polygonStyle: { material: new Cesium.Color(0.24, 0.71, 0.83, 0.55) },
 *     onDrawEnd: (shape, points) => { ... },
 *   });
 *   drawer.selectShape('Polygon');
 *   drawer.toggleDraw();
 *   drawer.destroy();
 */

import Base from './base';
import type { GeometryStyle, GrowthAnimationOpts, LineStyle, PolygonStyle } from './interface';
import { createDashMaterial } from '../utils/dash-material';

import AssaultDirection from './arrow/assault-direction';
import AttackArrow from './arrow/attack-arrow';
import Circle from './polygon/circle';
import Curve from './line/curve';
import EightShape from './line/eight-shape';
import CurvedArrow from './arrow/curved-arrow';
import DoubleArrow from './arrow/double-arrow';
import Ellipse from './polygon/ellipse';
import FineArrow from './arrow/fine-arrow';
import FreehandLine from './line/freehand-line';
import FreehandPolygon from './polygon/freehand-polygon';
import GatheringPlace from './polygon/gatheringPlace';
import Lune from './polygon/lune';
import Polygon from './polygon/polygon';
import Reactangle from './polygon/rectangle';
import SquadCombat from './arrow/squad-combat';
import StraightArrow from './arrow/straight-arrow';
import SwallowtailAttackArrow from './arrow/swallowtail-attack-arrow';
import SwallowtailSquadCombat from './arrow/swallowtail-squad-combat';
import Triangle from './polygon/triangle';

/** 20 种标绘图形名。 */
export type PlotShapeName =
    | 'FineArrow'
    | 'AttackArrow'
    | 'SwallowtailAttackArrow'
    | 'SquadCombat'
    | 'SwallowtailSquadCombat'
    | 'StraightArrow'
    | 'CurvedArrow'
    | 'AssaultDirection'
    | 'DoubleArrow'
    | 'FreehandLine'
    | 'FreehandPolygon'
    | 'Curve'
    | 'Ellipse'
    | 'Lune'
    | 'GatheringPlace'
    | 'Reactangle'
    | 'Triangle'
    | 'Polygon'
    | 'Circle'
    | 'EightShape';

type ShapeCtor = new (cesium: any, viewer: any, style?: any) => Base;

const SHAPE_MAP: Record<PlotShapeName, ShapeCtor> = {
    // ── 基础图形（圆形/矩形/三角形/多边形 置顶） ──
    Circle,
    Reactangle,
    Triangle,
    Polygon,
    // ── 箭头 / 线类 ──
    FineArrow,
    AttackArrow,
    SwallowtailAttackArrow,
    SquadCombat,
    SwallowtailSquadCombat,
    StraightArrow,
    CurvedArrow,
    AssaultDirection,
    DoubleArrow,
    // ── 自由线 / 面 ──
    FreehandLine,
    FreehandPolygon,
    Curve,
    // ── 其它图形（椭圆/半月面/聚集地 置底） ──
    Ellipse,
    Lune,
    GatheringPlace,
    EightShape
};

/** 线类图形（使用 LineStyle）。 */
const LINE_SHAPES: ReadonlySet<PlotShapeName> = new Set(['StraightArrow', 'CurvedArrow', 'FreehandLine', 'Curve']);

/** 全部图形名（顺序即展示顺序）。 */
export const PLOT_SHAPE_NAMES = Object.keys(SHAPE_MAP) as PlotShapeName[];

/** 图形中文名。 */
export const PLOT_SHAPE_LABELS: Record<PlotShapeName, string> = {
    FineArrow: '直箭头',
    AttackArrow: '进攻方向箭头',
    SwallowtailAttackArrow: '燕尾进攻方向箭头',
    SquadCombat: '分队战斗方向',
    SwallowtailSquadCombat: '燕尾分队战斗方向',
    StraightArrow: '细直箭头',
    CurvedArrow: '曲线箭头',
    AssaultDirection: '突击方向',
    DoubleArrow: '双箭头',
    FreehandLine: '自由线',
    FreehandPolygon: '自由面',
    Curve: '曲线',
    Ellipse: '椭圆',
    Lune: '半月面',
    GatheringPlace: '聚集地',
    Reactangle: '矩形',
    Triangle: '三角形',
    Polygon: '多边形',
    Circle: '圆形',
    EightShape: '八字'
};

/** 各图形的分步鼠标操作提示。 */
export const PLOT_SHAPE_HINTS: Record<PlotShapeName, string[]> = {
    FineArrow: ['单击确定起点', '单击确定终点'],
    AttackArrow: ['单击确定起点', '单击添加控制点', '双击结束绘制'],
    SwallowtailAttackArrow: ['单击确定起点', '单击添加控制点', '双击结束绘制'],
    SquadCombat: ['单击确定起点', '单击添加控制点', '双击结束绘制'],
    SwallowtailSquadCombat: ['单击确定起点', '单击添加控制点', '双击结束绘制'],
    StraightArrow: ['单击确定起点', '单击确定终点'],
    CurvedArrow: ['单击确定起点', '单击添加控制点', '双击结束绘制'],
    AssaultDirection: ['单击确定起点', '单击确定终点'],
    DoubleArrow: ['单击确定起点', '单击确定第二点', '单击确定第三点', '单击确定第四点'],
    FreehandLine: ['单击开始绘制', '单击结束绘制'],
    FreehandPolygon: ['单击开始绘制', '单击添加点', '单击结束绘制'],
    Curve: ['单击确定起点', '单击添加控制点', '双击结束绘制'],
    Ellipse: ['单击确定第一点', '单击确定对角点'],
    Lune: ['单击确定第一点', '单击确定第二点', '单击确定第三点'],
    GatheringPlace: ['单击确定第一点', '单击确定第二点', '单击确定第三点'],
    Reactangle: ['单击确定一个角点', '单击确定对角点'],
    Triangle: ['单击确定第一个顶点', '单击确定第二个顶点', '单击确定第三个顶点'],
    Polygon: ['单击确定起点', '单击添加顶点', '双击结束绘制'],
    Circle: ['单击确定圆心', '单击确定半径'],
    EightShape: ['单击地图立即生成标准八字，随后可拖动 A/B/C 调整']
};

export interface PlotDrawerOptions {
    /** 初始选中图形，默认 `FineArrow`。 */
    defaultShape?: PlotShapeName;
    /** 初始是否可绘制，默认 `true`。 */
    drawEnabled?: boolean;
    /** 是否显示跟随鼠标的悬浮操作提示，默认 `true`。 */
    showTooltip?: boolean;
    /** 面图形样式（多边形、矩形、箭头等）。 */
    polygonStyle?: PolygonStyle;
    /** 线图形样式（细直箭头、曲线、自由线等）。 */
    lineStyle?: LineStyle;
    /** 八字专用样式；未传时使用红色虚线边框。 */
    eightShapeStyle?: PolygonStyle;
    /** 自定义分步提示，覆盖对应图形的默认文案。 */
    hints?: Partial<Record<PlotShapeName, string[]>>;
    /** 绘制开始回调。 */
    onDrawStart?: (shape: PlotShapeName) => void;
    /** 绘制点位更新回调，step 为当前操作步骤下标。 */
    onDrawUpdate?: (shape: PlotShapeName, step: number) => void;
    /** 绘制结束回调，points 为图形关键点位。 */
    onDrawEnd?: (shape: PlotShapeName, points?: any) => void;
    /** 绘制开关变化回调。 */
    onDrawStateChange?: (enabled: boolean) => void;
}

/**
 * 军事标绘统一管理器。
 */
export class PlotDrawer {
    readonly cesium: any;
    readonly viewer: any;
    readonly options: PlotDrawerOptions;

    /** 当前图形名。 */
    shapeName: PlotShapeName;
    /** 是否可绘制。 */
    drawEnabled: boolean;
    /** 当前操作步骤下标。 */
    step = 0;
    /** 当前图形实例。 */
    shape?: Base;
    /** 已绘制完成的图形实例（clearAll 时统一清除）。 */
    private readonly completedShapes = new Set<Base>();

    private polygonStyle: PolygonStyle;
    private lineStyle: LineStyle;
    private tooltipEl?: HTMLElement;
    private mouseMoveHandler?: (event: MouseEvent) => void;

    constructor(cesium: any, viewer: any, options: PlotDrawerOptions = {}) {
        this.cesium = cesium;
        this.viewer = viewer;
        this.options = options;
        this.shapeName = options.defaultShape ?? 'FineArrow';
        this.drawEnabled = options.drawEnabled ?? true;
        this.polygonStyle = options.polygonStyle ?? {
            material: new cesium.Color(1, 0, 0, 0.4),
            // 自定义沿线虚线材质（拐角连续、1.95 兼容），整条轮廓 24 个虚线周期。
            outlineMaterial: createDashMaterial(this.cesium, {
                color: new cesium.Color(1, 1, 0, 1)
            }),
            outlineWidth: 2
        };
        this.lineStyle = options.lineStyle ?? {
            material: createDashMaterial(this.cesium, {
                color: new cesium.Color(1, 1, 0, 1)
            }),
            lineWidth: 2
        };
        this.createShape();
        if (options.showTooltip ?? true) {
            this.enableTooltip();
        }
    }

    /** 当前图形中文名。 */
    get label(): string {
        return PLOT_SHAPE_LABELS[this.shapeName];
    }

    /** 当前步骤的操作提示。 */
    get hint(): string {
        return this.hintsOf(this.shapeName)[Math.min(this.step, this.hintsOf(this.shapeName).length - 1)] ?? '';
    }

    /** 指定图形的分步提示（优先自定义）。 */
    hintsOf(name: PlotShapeName): string[] {
        return this.options.hints?.[name] ?? PLOT_SHAPE_HINTS[name];
    }

    /** 切换图形（重建绘制会话）。 */
    selectShape(name: PlotShapeName): void {
        this.shapeName = name;
        this.step = 0;
        this.createShape();
    }

    /** 创建当前图形的绘制实例并绑定步骤提示事件。 */
    createShape(): void {
        if (this.shape) {
            // 未完成的绘制会话直接移除；已绘制完成的图形保留（继续跟踪，
            // 供 clearAll/removeShape 统一管理），支持多图形共存与单独删除。
            if (this.shape.getState() === 'drawing') {
                this.shape.remove();
                this.completedShapes.delete(this.shape);
            } else {
                this.completedShapes.add(this.shape);
            }
        }
        this.shape = undefined;
        if (!this.drawEnabled) {
            return;
        }
        const Ctor = SHAPE_MAP[this.shapeName];
        this.shape = new Ctor(this.cesium, this.viewer, this.getShapeStyle());
        this.shape.on('drawStart', () => {
            this.step = 0;
            this.options.onDrawStart?.(this.shapeName);
            this.updateTooltip();
        });
        this.shape.on('drawUpdate', () => {
            const hints = this.hintsOf(this.shapeName);
            this.step = Math.min(this.step + 1, hints.length - 1);
            this.options.onDrawUpdate?.(this.shapeName, this.step);
            this.updateTooltip();
        });
        this.shape.on('drawEnd', (points?: any) => {
            this.step = 0;
            if (this.shape) {
                this.completedShapes.add(this.shape);
            }
            this.options.onDrawEnd?.(this.shapeName, points);
            this.updateTooltip();
        });
    }

    private getShapeStyle(): GeometryStyle {
        if (this.shapeName === 'EightShape') {
            return this.options.eightShapeStyle ?? {
                ...this.polygonStyle,
                outlineMaterial: createDashMaterial(this.cesium, {
                    color: new this.cesium.Color(1, 0, 0, 1)
                })
            };
        }
        return LINE_SHAPES.has(this.shapeName) ? this.lineStyle : this.polygonStyle;
    }

    /** 切换绘制开关：关闭时移除未完成的当前图形并停止绘制。 */
    toggleDraw(): void {
        this.drawEnabled = !this.drawEnabled;
        if (this.drawEnabled) {
            this.createShape();
        } else if (this.shape) {
            // 仅移除未完成的绘制会话（drawing 态）；已完成图形保留在 completedShapes，
            // 否则关闭绘制会把刚完成的态势标绘误删（如切换到图上测量时）。
            if (this.shape.getState() === 'drawing') {
                this.shape.remove();
                this.completedShapes.delete(this.shape);
            }
            this.shape = undefined;
            this.step = 0;
        }
        this.options.onDrawStateChange?.(this.drawEnabled);
        this.updateTooltip();
    }

    /** 清除当前图形并重建绘制会话。 */
    clear(): void {
        this.step = 0;
        if (this.shape) {
            this.shape.remove();
            this.completedShapes.delete(this.shape);
        }
        this.shape = undefined;
        this.createShape();
    }

    /** 清除全部已绘制的图形与当前绘制会话。 */
    clearAll(): void {
        for (const shape of this.completedShapes) {
            shape.remove();
        }
        this.completedShapes.clear();
        this.clear();
    }

    /** 查找包含指定实体的图形实例（当前会话或已完成图形）。 */
    findShapeByEntityId(id: string): Base | undefined {
        if (this.shape?.containsEntity(id)) {
            return this.shape;
        }
        for (const shape of this.completedShapes) {
            if (shape.containsEntity(id)) {
                return shape;
            }
        }
        return undefined;
    }

    /** 删除指定图形实例（仅限本管理器创建的图形）。 */
    removeShape(shape: Base): void {
        this.completedShapes.delete(shape);
        if (this.shape === shape) {
            this.shape = undefined;
        }
        shape.remove();
    }

    /** 全部已完成图形信息（图形名 + 关键点经纬度），用于导出 JSON。 */
    getCompletedShapesInfo(): { shapeName: PlotShapeName; points: { longitude: number; latitude: number; height: number }[] }[] {
        const info: { shapeName: PlotShapeName; points: { longitude: number; latitude: number; height: number }[] }[] = [];
        for (const shape of this.completedShapes) {
            const shapeName = this.getShapeNameOf(shape);
            if (!shapeName) continue;
            const points = (shape.points ?? []).map((point) => {
                const cartographic = this.viewer.scene.globe.ellipsoid.cartesianToCartographic(point);
                return {
                    longitude: this.cesium.Math.toDegrees(cartographic.longitude),
                    latitude: this.cesium.Math.toDegrees(cartographic.latitude),
                    height: cartographic.height
                };
            });
            info.push({ shapeName, points });
        }
        return info;
    }

    /** 导出已完成八字的四个有序点位，便于业务侧直接保存/回放。 */
    getCompletedEightShapesInfo(): { A: { longitude: number; latitude: number; height: number }; B: { longitude: number; latitude: number; height: number }; C: { longitude: number; latitude: number; height: number }; D: { longitude: number; latitude: number; height: number } }[] {
        return this.getCompletedShapesInfo()
            .filter((item) => item.shapeName === 'EightShape' && item.points.length >= 4)
            .map((item) => ({ A: item.points[0]!, B: item.points[1]!, C: item.points[2]!, D: item.points[3]! }));
    }

    /** 根据图形实例反查图形名（构造器可能被压缩或与键名不一致，用 SHAPE_MAP 反查）。 */
    private getShapeNameOf(shape: Base): PlotShapeName | undefined {
        for (const name of PLOT_SHAPE_NAMES) {
            if (SHAPE_MAP[name] === shape.constructor) {
                return name;
            }
        }
        return undefined;
    }

    /** 从关键点经纬度创建态势标绘图形（用于导入历史标绘 JSON），以静态态呈现。 */
    addShapeFromPoints(
        name: PlotShapeName,
        points: { longitude: number; latitude: number; height?: number }[]
    ): void {
        const Ctor = SHAPE_MAP[name];
        if (!Ctor || points.length < 1) return;
        // 历史标绘按目标图形类型选样式（多边形用 polygonStyle、线用 lineStyle），
        // 与实时绘制一致——不能按当前选中的 shapeName，否则线/面样式会错配
        // （线类拿到红色填充、面类拿到虚线填充等）。
        const style = name === 'EightShape'
            ? this.options.eightShapeStyle ?? {
                ...this.polygonStyle,
                outlineMaterial: createDashMaterial(this.cesium, {
                    color: new this.cesium.Color(1, 0, 0, 1)
                })
            }
            : LINE_SHAPES.has(name) ? this.lineStyle : this.polygonStyle;
        const cartesians = points.map((p) =>
            this.cesium.Cartesian3.fromDegrees(p.longitude, p.latitude, p.height ?? 0)
        );
        const shape = new Ctor(this.cesium, this.viewer, style);
        shape.points = cartesians;
        // 约束型图形可在导入时规范派生点，避免历史数据破坏几何约束。
        const normalizePoints = (shape as any).normalizePoints;
        if (typeof normalizePoints === 'function') {
            shape.points = normalizePoints.call(shape, shape.points);
        }
        const setPointsAndRender = (shape as any).setPointsAndRender;
        if (typeof setPointsAndRender === 'function') {
            setPointsAndRender.call(shape, shape.points, false);
        } else {
            const geometryPoints = shape.createGraphic(shape.points);
            shape.setGeometryPoints(geometryPoints);
            if (shape.type === 'polygon') {
                shape.drawPolygon();
                if (shape.lineEntity) {
                    this.viewer.entities.remove(shape.lineEntity);
                }
            } else {
                shape.drawLine();
            }
            shape.entityId = (shape.polygonEntity || shape.lineEntity)?.id ?? '';
            shape.setState('static');
        }
        this.completedShapes.add(shape);
    }

    /**
     * 播放生长动画（默认当前图形，也可指定已绘制的图形实例）。
     * 播放前自动退出编辑态（移除控制点），满足生长动画的 static 前置条件。
     */
    startGrowthAnimation(opts?: GrowthAnimationOpts, shape?: Base): void {
        const target = shape ?? this.shape;
        if (!target) {
            return;
        }
        if (target.getState() === 'edit') {
            target.setState('static');
            target.removeControlPoints();
            target.disableDrag();
        }
        target.startGrowthAnimation(opts as never);
    }

    /** 播放全部已绘制图形的生长动画（动画模拟态势标绘的所有内容）。 */
    startGrowthAnimationAll(opts?: GrowthAnimationOpts): void {
        for (const shape of this.completedShapes) {
            this.startGrowthAnimation(opts, shape);
        }
    }

    /** 释放资源：移除图形、事件与悬浮提示。 */
    destroy(): void {
        for (const shape of this.completedShapes) {
            shape.remove();
        }
        this.completedShapes.clear();
        this.shape?.remove();
        this.shape = undefined;
        this.disableTooltip();
    }

    // ── 内置悬浮提示 ──────────────────────────────────────────────
    private enableTooltip(): void {
        if (this.tooltipEl) {
            return;
        }
        const el = document.createElement('div');
        el.style.cssText = [
            'position:fixed;',
            'z-index:9999;',
            'padding:5px 9px;',
            'border:1px solid rgba(255,255,255,0.3);',
            'border-radius:4px;',
            'color:#f4f8fa;',
            'font-size:11px;',
            'white-space:nowrap;',
            'pointer-events:none;',
            'background:rgba(17,27,35,0.92);',
            'transform:translateY(-100%);',
            'display:none;'
        ].join('');
        document.body.appendChild(el);
        this.tooltipEl = el;

        this.mouseMoveHandler = (event: MouseEvent) => {
            if (!this.tooltipEl) {
                return;
            }
            this.tooltipEl.style.left = `${event.clientX + 14}px`;
            this.tooltipEl.style.top = `${event.clientY + 16}px`;
            this.updateTooltip();
        };
        this.viewer.canvas.addEventListener('mousemove', this.mouseMoveHandler);
    }

    private updateTooltip(): void {
        if (!this.tooltipEl) {
            return;
        }
        if (this.drawEnabled && this.shape && this.shape.getState() === 'drawing') {
            this.tooltipEl.style.display = 'block';
            this.tooltipEl.textContent = `${this.label} · ${this.hint}`;
        } else {
            this.tooltipEl.style.display = 'none';
        }
    }

    private disableTooltip(): void {
        if (this.mouseMoveHandler) {
            this.viewer.canvas.removeEventListener('mousemove', this.mouseMoveHandler);
            this.mouseMoveHandler = undefined;
        }
        this.tooltipEl?.remove();
        this.tooltipEl = undefined;
    }
}
