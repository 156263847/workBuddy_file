/**
 * 作业点业务图层（operation-point）。
 *
 * 每个作业点由「点标记 + 默认 20km 虚线范围圈」组成，
 * 右键点位或范围圈打开业务菜单（DOM 定位、防溢出、点击外部关闭）；
 * 图层自管理事件与 DOM 清理，业务方通过 onMenuAction 接收菜单动作。
 */
import * as CesiumNs from 'cesium';
import {
    BoundingSphere,
    Cartesian2,
    Cartesian3,
    Color,
    Entity,
    HeadingPitchRange,
    HeightReference,
    PolylineGraphics,
    ScreenSpaceEventHandler,
    ScreenSpaceEventType,
    Viewer
} from 'cesium';
import { createDashMaterial } from '../utils/dash-material';

export interface OperationPoint {
    id: string;
    name: string;
    longitude: number;
    latitude: number;
    altitude?: number;
    color?: string;
    properties?: Record<string, unknown>;
    /** 范围圈半径，单位：米，默认 20,000。 */
    radiusMeters?: number;
}

export interface OperationPointMenuItem {
    key: string;
    label: string;
}

export interface OperationPointMenuAction {
    item: OperationPointMenuItem;
    point: OperationPoint;
}

export interface OperationPointLayerOptions {
    /** 范围圈半径，单位：米，默认 20,000。 */
    radiusMeters?: number;
    /** 圆周采样点数量，数量越大越平滑，默认 96。 */
    segments?: number;
    /** 范围圈线条颜色，默认 #5b8ec7。 */
    rangeColor?: string;
    /** 虚线间隔颜色，默认透明。 */
    gapColor?: string;
    /** 每段虚线长度，单位：像素，默认 12。 */
    dashLength?: number;
    menuItems?: OperationPointMenuItem[];
    onMenuAction?: (event: OperationPointMenuAction) => void;
    onMenuOpen?: (point: OperationPoint) => void;
}

// 默认右键菜单：未通过 menuItems 定制时使用。
const DEFAULT_OPERATION_POINT_MENU: OperationPointMenuItem[] = [
    { key: 'ground-application', label: '地面作业申请' },
    { key: 'voice-video-consultation', label: '语音视频会商' }
];

// WGS84 长半轴，用于按半径球面近似生成范围圈顶点。
const EARTH_RADIUS_METERS = 6378137;
// 范围圈实体的 id 后缀，右键拾取时据此反推所属作业点。
const OPERATION_POINT_RANGE_SUFFIX = '-operation-range';

interface OperationPointEntities {
    point: Entity;
    range: Entity;
}

/**
 * 作业点业务图层：维护点位、20km 虚线范围圈和右键菜单。
 *
 * 图层自身负责监听 Viewer 输入并清理 DOM/事件，业务方只需要调用
 * upsert/remove，并通过 onMenuAction 接收菜单操作即可。
 */
export class OperationPointLayer {
    private readonly viewer: Viewer;
    private readonly options: Required<Pick<OperationPointLayerOptions, 'radiusMeters' | 'segments' | 'rangeColor' | 'gapColor' | 'dashLength'>> & OperationPointLayerOptions;
    private readonly entities = new Map<string, OperationPointEntities>();
    private readonly points = new Map<string, OperationPoint>();
    private readonly screenSpaceHandler: ScreenSpaceEventHandler;
    private readonly menuElement?: HTMLDivElement;
    private readonly menuDocumentClickHandler?: (event: MouseEvent) => void;
    private originalContainerPosition = '';
    private adjustedContainerPosition = false;
    private visible = true;
    private destroyed = false;

    constructor(viewer: Viewer, options: OperationPointLayerOptions = {}) {
        this.viewer = viewer;
        this.options = {
            radiusMeters: 20000,
            segments: 96,
            rangeColor: '#5b8ec7',
            gapColor: 'transparent',
            dashLength: 12,
            menuItems: [...DEFAULT_OPERATION_POINT_MENU],
            ...options
        };

        this.screenSpaceHandler = new ScreenSpaceEventHandler(this.viewer.scene.canvas);
        this.screenSpaceHandler.setInputAction(
            (event: ScreenSpaceEventHandler.PositionedEvent) => this.handleRightClick(event.position),
            ScreenSpaceEventType.RIGHT_CLICK
        );
        this.screenSpaceHandler.setInputAction(
            () => this.hideContextMenu(),
            ScreenSpaceEventType.LEFT_CLICK
        );

        if (typeof document !== 'undefined') {
            const container = this.viewer.container as HTMLElement;
            if (window.getComputedStyle(container).position === 'static') {
                this.originalContainerPosition = container.style.position;
                container.style.position = 'relative';
                this.adjustedContainerPosition = true;
            }
            this.menuElement = this.createMenuElement();
            this.viewer.container.appendChild(this.menuElement);
            this.menuDocumentClickHandler = () => this.hideContextMenu();
            document.addEventListener('click', this.menuDocumentClickHandler);
        }
    }

    /** 当前显隐状态。 */
    get show(): boolean {
        return this.visible;
    }

    /** 属性式显隐控制：layer.show = false 隐藏全部作业点。 */
    set show(show: boolean) {
        this.setShow(show);
    }

    /** 设置图层显隐（点位与范围圈一起切换）。 */
    setShow(show: boolean): void {
        this.visible = show;
        for (const { point, range } of this.entities.values()) {
            point.show = show;
            range.show = show;
        }
        this.viewer.scene.requestRender();
    }

    /** 隐藏图层。 */
    hide(): void {
        this.setShow(false);
    }

    /** 新增或更新作业点及其范围圈。 */
    upsert(point: OperationPoint): Entity {
        const values = this.createPointValues(point);
        const rangePositions = this.createRangePositions(point);
        const existing = this.entities.get(point.id);

        if (existing) {
            Object.assign(existing.point, values);
            existing.range.polyline = this.createRangePolyline(rangePositions);
            this.points.set(point.id, { ...point });
            return existing.point;
        }

        const pointEntity = this.viewer.entities.add({ id: point.id, show: this.visible, ...values });
        const rangeEntity = this.viewer.entities.add({
            id: `${point.id}${OPERATION_POINT_RANGE_SUFFIX}`,
            show: this.visible,
            polyline: this.createRangePolyline(rangePositions),
            properties: { operationPointId: point.id, entityType: 'operation-point-range' }
        });
        this.entities.set(point.id, { point: pointEntity, range: rangeEntity });
        this.points.set(point.id, { ...point });
        return pointEntity;
    }

    /** 将相机定位到作业点及其范围圈，确保 20km 圆完整进入视野。 */
    flyTo(id: string): Promise<boolean> {
        const point = this.points.get(id);
        if (!point) return Promise.resolve(false);

        const rangePositions = this.createRangePositions(point);
        const boundingSphere = BoundingSphere.fromPoints(rangePositions);
        const requestedRadius = point.radiusMeters ?? this.options.radiusMeters;
        const radius = Number.isFinite(requestedRadius) ? Math.max(0, requestedRadius) : 20000;

        return new Promise((resolve) => {
            this.viewer.camera.flyToBoundingSphere(boundingSphere, {
                duration: 0.8,
                offset: new HeadingPitchRange(0, -Math.PI / 2, Math.max(radius * 3.2, 70_000)),
                complete: () => resolve(true),
                cancel: () => resolve(false)
            });
        });
    }

    /** 移除作业点及其范围圈。 */
    remove(id: string): boolean {
        const entities = this.entities.get(id);
        if (!entities) return false;
        this.hideContextMenu();
        this.entities.delete(id);
        this.points.delete(id);
        this.viewer.entities.remove(entities.range);
        return this.viewer.entities.remove(entities.point);
    }

    /** 移除图层内全部作业点。 */
    clear(): void {
        for (const id of this.entities.keys()) this.remove(id);
    }

    hideContextMenu(): void {
        if (this.menuElement) this.menuElement.style.display = 'none';
    }

    destroy(): void {
        if (this.destroyed) return;
        this.destroyed = true;
        this.clear();
        this.screenSpaceHandler.destroy();
        this.hideContextMenu();
        if (this.menuDocumentClickHandler && typeof document !== 'undefined') {
            document.removeEventListener('click', this.menuDocumentClickHandler);
        }
        this.menuElement?.remove();
        const container = this.viewer.container as HTMLElement;
        if (this.adjustedContainerPosition && container.style.position === 'relative') {
            container.style.position = this.originalContainerPosition;
        }
    }

    private createPointValues(point: OperationPoint): Record<string, unknown> {
        return {
            name: point.name,
            position: Cartesian3.fromDegrees(point.longitude, point.latitude, point.altitude ?? 0),
            properties: { ...point.properties, entityType: 'operation-point' },
            point: {
                pixelSize: 12,
                color: Color.fromCssColorString(point.color ?? '#20a07a'),
                heightReference: HeightReference.CLAMP_TO_GROUND
            },
            label: {
                text: point.name,
                font: '14px sans-serif',
                fillColor: Color.WHITE,
                pixelOffset: new Cartesian3(0, -24, 0)
            }
        };
    }

    private createRangePolyline(positions: Cartesian3[]): PolylineGraphics {
        return new PolylineGraphics({
            positions,
            width: 2,
            // Cesium 1.95 下内置虚线材质 + clampToGround 不兼容（v_polylineAngle 链接失败），
            // 作业点范围圈改用 SDK 自定义沿线虚线材质（拐角连续）且不贴地、普通线渲染。
            clampToGround: false,
            material: createDashMaterial(CesiumNs, {
                color: Color.fromCssColorString(this.options.rangeColor).withAlpha(0.9),
                gapColor: Color.fromCssColorString(this.options.gapColor),
                dashLength: this.options.dashLength,
                dashPattern: 255
            })
        });
    }

    private createRangePositions(point: OperationPoint): Cartesian3[] {
        const requestedRadius = point.radiusMeters ?? this.options.radiusMeters;
        const radius = Number.isFinite(requestedRadius) ? Math.max(0, requestedRadius) : 20000;
        const segments = Number.isFinite(this.options.segments)
            ? Math.max(24, Math.floor(this.options.segments))
            : 96;
        const centerLatitude = toRadians(point.latitude);
        const centerLongitude = toRadians(point.longitude);
        const angularDistance = radius / EARTH_RADIUS_METERS;
        const positions: Cartesian3[] = [];

        for (let index = 0; index <= segments; index += 1) {
            const bearing = (index / segments) * Math.PI * 2;
            const latitude = Math.asin(
                Math.sin(centerLatitude) * Math.cos(angularDistance)
                + Math.cos(centerLatitude) * Math.sin(angularDistance) * Math.cos(bearing)
            );
            const longitude = centerLongitude + Math.atan2(
                Math.sin(bearing) * Math.sin(angularDistance) * Math.cos(centerLatitude),
                Math.cos(angularDistance) - Math.sin(centerLatitude) * Math.sin(latitude)
            );
            positions.push(Cartesian3.fromRadians(longitude, latitude));
        }
        return positions;
    }

    private handleRightClick(position: Cartesian2): void {
        const picked = this.viewer.scene.pick(position);
        const pickedId = picked && typeof picked === 'object' && 'id' in picked ? picked.id : undefined;
        const entityId = typeof pickedId === 'string' ? pickedId : pickedId?.id;
        const pointId = entityId?.endsWith(OPERATION_POINT_RANGE_SUFFIX)
            ? entityId.slice(0, -OPERATION_POINT_RANGE_SUFFIX.length)
            : entityId;
        const pointEntities = pointId ? this.entities.get(pointId) : undefined;
        if (!pointEntities) {
            this.hideContextMenu();
            return;
        }

        const pointData = this.points.get(pointEntities.point.id);
        if (!pointData) return;
        this.showContextMenu(pointData, position);
        this.options.onMenuOpen?.(pointData);
    }

    private createMenuElement(): HTMLDivElement {
        const menu = document.createElement('div');
        menu.className = 'wmcs-operation-point-menu';
        menu.setAttribute('role', 'menu');
        menu.style.display = 'none';
        Object.assign(menu.style, {
            position: 'absolute',
            zIndex: '1000',
            minWidth: '126px',
            overflow: 'hidden',
            border: '1px solid rgba(255, 255, 255, 0.28)',
            borderRadius: '6px',
            background: 'rgba(31, 39, 50, 0.94)',
            backdropFilter: 'blur(8px)'
        });
        for (const item of this.options.menuItems ?? []) {
            const button = document.createElement('button');
            button.type = 'button';
            button.textContent = item.label;
            button.setAttribute('role', 'menuitem');
            Object.assign(button.style, {
                display: 'block',
                width: '100%',
                padding: '8px 12px',
                border: '0',
                color: '#f3f7fb',
                background: 'transparent',
                font: '12px sans-serif',
                textAlign: 'left',
                cursor: 'pointer'
            });
            button.addEventListener('mouseenter', () => { button.style.background = 'rgba(86, 154, 210, 0.45)'; });
            button.addEventListener('mouseleave', () => { button.style.background = 'transparent'; });
            button.addEventListener('click', (event) => {
                event.stopPropagation();
                const pointId = menu.dataset.pointId;
                const point = pointId ? this.points.get(pointId) : undefined;
                if (point) {
                    this.options.onMenuAction?.({ item, point });
                }
                this.hideContextMenu();
            });
            menu.appendChild(button);
        }
        return menu;
    }

    private showContextMenu(point: OperationPoint, position: Cartesian2): void {
        if (!this.menuElement) return;
        this.menuElement.dataset.pointId = point.id;
        this.menuElement.style.display = 'grid';
        const canvasRect = this.viewer.scene.canvas.getBoundingClientRect();
        const containerRect = this.viewer.container.getBoundingClientRect();
        const left = position.x + canvasRect.left - containerRect.left + 8;
        const top = position.y + canvasRect.top - containerRect.top + 8;
        this.menuElement.style.left = `${Math.max(4, Math.min(left, this.viewer.container.clientWidth - this.menuElement.offsetWidth - 4))}px`;
        this.menuElement.style.top = `${Math.max(4, Math.min(top, this.viewer.container.clientHeight - this.menuElement.offsetHeight - 4))}px`;
    }
}

function toRadians(degrees: number): number { return degrees * Math.PI / 180; }
