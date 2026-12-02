/**
 * 地图统计柱图图层。
 * 使用 Cesium Entity 生成可拾取的堆叠圆柱，并维护随锚点移动的统计浮窗。
 */
import {
    BoundingSphere, Cartesian2, Cartesian3, Color, DistanceDisplayCondition, Entity,
    HeadingPitchRange, HorizontalOrigin, LabelStyle, NearFarScalar, SceneTransforms,
    ScreenSpaceEventHandler, ScreenSpaceEventType, VerticalOrigin, Viewer
} from 'cesium';

export interface StatisticalCylinderSegment {
    /** 分段名称，会显示在浮窗图例中。 */
    name: string;
    /** 分段数值，必须为非负有限数。 */
    value: number;
    /** CSS 色值；未设置时按图层调色板循环取色。 */
    color?: string;
}

export interface StatisticalCylinderHistoryItem {
    label: string;
    value: number;
}

export interface StatisticalCylinderDatum {
    id: string;
    name: string;
    longitude: number;
    latitude: number;
    /** 圆柱底部高程，单位：米，默认 0。 */
    altitude?: number;
    segments: StatisticalCylinderSegment[];
    /** 点击浮窗内展示的时序统计。 */
    history?: StatisticalCylinderHistoryItem[];
    properties?: Record<string, unknown>;
}

export interface StatisticalCylinderSelectEvent {
    data: StatisticalCylinderDatum;
    entity: Entity;
}

export interface StatisticalCylinderLayerOptions {
    /** 圆柱半径，单位：米，默认 18,000。 */
    radius?: number;
    /** 每一个数值单位对应的柱高（米），默认 100。 */
    heightScale?: number;
    /** 非零分段的最小可见高度（米），默认 1,000。 */
    minimumSegmentHeight?: number;
    colors?: string[];
    unit?: string;
    valueFormatter?: (value: number, data: StatisticalCylinderDatum) => string;
    /** 点击圆柱时是否显示内置统计浮窗，默认 true。 */
    popup?: boolean;
    show?: boolean;
    onSelect?: (event: StatisticalCylinderSelectEvent | undefined) => void;
}

interface CylinderEntry {
    data: StatisticalCylinderDatum;
    entities: Entity[];
    anchor: Cartesian3;
    total: number;
    totalHeight: number;
}

const ENTITY_PREFIX = 'wmcs-statistical-cylinder-';
const DEFAULT_COLORS = ['#2f8ed8', '#f4b942', '#ff6b5f', '#71d6b1', '#9c7de8'];

function resolveColor(value: string): Color {
    const color = Color.fromCssColorString(value) as Color | undefined;
    if (!color) throw new TypeError(`[StatisticalCylinderLayer] Invalid color: "${value}".`);
    return color;
}

function finiteNonNegative(value: number, label: string): number {
    if (!Number.isFinite(value) || value < 0) {
        throw new RangeError(`[StatisticalCylinderLayer] ${label} must be a non-negative finite number.`);
    }
    return value;
}

/** Cesium 统计柱图图层：堆叠柱体、标签、点击统计窗与定位。 */
export class StatisticalCylinderLayer {
    private readonly viewer: Viewer;
    private readonly options: Required<Omit<StatisticalCylinderLayerOptions, 'onSelect' | 'valueFormatter'>>
        & Pick<StatisticalCylinderLayerOptions, 'onSelect' | 'valueFormatter'>;
    private readonly entries = new Map<string, CylinderEntry>();
    private readonly entityDataIds = new Map<string, string>();
    private readonly handler: ScreenSpaceEventHandler;
    private popupElement?: HTMLDivElement;
    private popupTitle?: HTMLDivElement;
    private popupTotal?: HTMLDivElement;
    private popupChart?: HTMLDivElement;
    private popupLegend?: HTMLDivElement;
    private selectedId?: string;
    private visible: boolean;
    private adjustedContainerPosition = false;
    private originalContainerPosition = '';
    private destroyed = false;

    constructor(viewer: Viewer, options: StatisticalCylinderLayerOptions = {}) {
        this.viewer = viewer;
        this.visible = options.show ?? true;
        this.options = {
            radius: options.radius ?? 18_000,
            heightScale: options.heightScale ?? 100,
            minimumSegmentHeight: options.minimumSegmentHeight ?? 1_000,
            colors: options.colors?.length ? [...options.colors] : [...DEFAULT_COLORS],
            unit: options.unit ?? '',
            popup: options.popup ?? true,
            show: this.visible,
            valueFormatter: options.valueFormatter,
            onSelect: options.onSelect
        };
        finiteNonNegative(this.options.radius, 'radius');
        finiteNonNegative(this.options.heightScale, 'heightScale');
        finiteNonNegative(this.options.minimumSegmentHeight, 'minimumSegmentHeight');

        this.handler = new ScreenSpaceEventHandler(viewer.scene.canvas);
        this.handler.setInputAction(
            (event: ScreenSpaceEventHandler.PositionedEvent) => this.handleClick(event.position),
            ScreenSpaceEventType.LEFT_CLICK
        );

        if (typeof document !== 'undefined' && this.options.popup) {
            this.prepareContainer();
            this.popupElement = this.createPopup();
            viewer.container.appendChild(this.popupElement);
            viewer.scene.postRender.addEventListener(this.updatePopupPosition);
        }
    }

    get count(): number { return this.entries.size; }
    get show(): boolean { return this.visible; }
    set show(show: boolean) { this.setShow(show); }

    /** 全量替换统计数据。 */
    setData(data: StatisticalCylinderDatum[]): void {
        this.assertAlive();
        this.clear();
        data.forEach((item) => this.upsert(item));
    }

    /** 新增或替换一个统计柱。 */
    upsert(data: StatisticalCylinderDatum): void {
        this.assertAlive();
        this.validateDatum(data);
        this.removeEntry(data.id);
        this.entries.set(data.id, this.createEntry(this.cloneDatum(data)));
        this.viewer.scene.requestRender();
    }

    remove(id: string): boolean {
        this.assertAlive();
        if (this.selectedId === id) this.closePopup();
        return this.removeEntry(id);
    }

    clear(): void {
        this.assertAlive();
        this.closePopup();
        for (const id of [...this.entries.keys()]) this.removeEntry(id);
    }

    setShow(show: boolean): void {
        this.assertAlive();
        this.visible = show;
        for (const entry of this.entries.values()) {
            entry.entities.forEach((entity) => { entity.show = show; });
        }
        if (!show) this.closePopup();
        this.viewer.scene.requestRender();
    }

    /** 主动打开指定统计柱的浮窗。 */
    openPopup(id: string): boolean {
        this.assertAlive();
        const entry = this.entries.get(id);
        if (!entry) return false;
        this.selectedId = id;
        if (this.popupElement) {
            this.renderPopup(entry);
            this.popupElement.style.display = 'block';
            this.updatePopupPosition();
        }
        const entity = entry.entities[0];
        if (entity) this.options.onSelect?.({ data: this.cloneDatum(entry.data), entity });
        return true;
    }

    closePopup(): void {
        const hadSelection = this.selectedId !== undefined;
        this.selectedId = undefined;
        if (this.popupElement) this.popupElement.style.display = 'none';
        if (hadSelection) this.options.onSelect?.(undefined);
    }

    /** 飞向全部统计柱；无数据时返回 false。 */
    flyTo(duration = 1.2): Promise<boolean> {
        this.assertAlive();
        const points = [...this.entries.values()].map((entry) => Cartesian3.fromDegrees(
            entry.data.longitude,
            entry.data.latitude,
            (entry.data.altitude ?? 0) + entry.totalHeight / 2
        ));
        if (!points.length) return Promise.resolve(false);
        const sphere = BoundingSphere.fromPoints(points);
        const range = Math.max(sphere.radius * 3.2, 900_000);
        return new Promise((resolve) => {
            this.viewer.camera.flyToBoundingSphere(sphere, {
                duration,
                offset: new HeadingPitchRange(0, -0.78, range),
                complete: () => resolve(true),
                cancel: () => resolve(false)
            });
        });
    }

    /** 释放实体、拾取事件和 DOM。 */
    destroy(): void {
        if (this.destroyed) return;
        this.closePopup();
        for (const id of [...this.entries.keys()]) this.removeEntry(id);
        this.handler.destroy();
        this.viewer.scene.postRender.removeEventListener(this.updatePopupPosition);
        this.popupElement?.remove();
        if (this.adjustedContainerPosition) {
            (this.viewer.container as HTMLElement).style.position = this.originalContainerPosition;
        }
        this.destroyed = true;
    }

    private createEntry(data: StatisticalCylinderDatum): CylinderEntry {
        const entities: Entity[] = [];
        const total = data.segments.reduce((sum, segment) => sum + segment.value, 0);
        const baseAltitude = data.altitude ?? 0;
        let accumulatedHeight = 0;

        data.segments.forEach((segment, index) => {
            if (segment.value <= 0) return;
            const segmentHeight = Math.max(segment.value * this.options.heightScale, this.options.minimumSegmentHeight);
            const entityId = `${ENTITY_PREFIX}${data.id}-${index}`;
            const color = segment.color ?? this.options.colors[index % this.options.colors.length] ?? DEFAULT_COLORS[0]!;
            const entity = this.viewer.entities.add({
                id: entityId,
                name: data.name,
                show: this.visible,
                position: Cartesian3.fromDegrees(
                    data.longitude, data.latitude, baseAltitude + accumulatedHeight + segmentHeight / 2
                ),
                cylinder: {
                    length: segmentHeight,
                    topRadius: this.options.radius,
                    bottomRadius: this.options.radius,
                    material: resolveColor(color),
                    outline: false
                },
                properties: {
                    ...data.properties,
                    statisticalCylinderId: data.id,
                    segmentName: segment.name,
                    segmentValue: segment.value
                }
            });
            entities.push(entity);
            this.entityDataIds.set(entityId, data.id);
            accumulatedHeight += segmentHeight;
        });

        const anchor = Cartesian3.fromDegrees(data.longitude, data.latitude, baseAltitude + accumulatedHeight);
        const labelId = `${ENTITY_PREFIX}${data.id}-label`;
        const label = this.viewer.entities.add({
            id: labelId,
            show: this.visible,
            position: anchor,
            label: {
                text: this.formatValue(total, data),
                font: '600 15px Consolas, monospace',
                style: LabelStyle.FILL_AND_OUTLINE,
                fillColor: Color.fromCssColorString('#73ff83'),
                outlineColor: Color.fromCssColorString('#0b3217'),
                outlineWidth: 3,
                horizontalOrigin: HorizontalOrigin.CENTER,
                verticalOrigin: VerticalOrigin.BOTTOM,
                pixelOffset: new Cartesian2(0, -8),
                scaleByDistance: new NearFarScalar(500_000, 1, 8_000_000, 0.55),
                distanceDisplayCondition: new DistanceDisplayCondition(0, 10_000_000),
                disableDepthTestDistance: Number.POSITIVE_INFINITY
            },
            properties: { statisticalCylinderId: data.id }
        });
        entities.push(label);
        this.entityDataIds.set(labelId, data.id);
        return { data, entities, anchor, total, totalHeight: accumulatedHeight };
    }

    private handleClick(position: Cartesian2): void {
        if (!this.visible) return;
        const picked = this.viewer.scene.pick(position);
        const pickedId = picked && typeof picked === 'object' && 'id' in picked
            ? (picked as { id?: Entity | string }).id
            : undefined;
        const entityId = typeof pickedId === 'string' ? pickedId : pickedId?.id;
        const dataId = entityId ? this.entityDataIds.get(entityId) : undefined;
        dataId ? this.openPopup(dataId) : this.closePopup();
    }

    private prepareContainer(): void {
        const container = this.viewer.container as HTMLElement;
        if (window.getComputedStyle(container).position === 'static') {
            this.originalContainerPosition = container.style.position;
            container.style.position = 'relative';
            this.adjustedContainerPosition = true;
        }
    }

    private createPopup(): HTMLDivElement {
        const popup = document.createElement('div');
        popup.className = 'wmcs-statistical-cylinder-popup';
        popup.setAttribute('role', 'dialog');
        popup.setAttribute('aria-label', '统计详情');
        Object.assign(popup.style, {
            position: 'absolute', zIndex: '30', display: 'none', width: '360px', maxWidth: 'calc(100% - 24px)',
            padding: '0 14px 14px', border: '1px solid rgba(99, 193, 255, 0.7)', borderRadius: '4px',
            color: '#eef8ff', background: 'rgba(8, 35, 68, 0.9)', boxShadow: '0 10px 30px rgba(0,0,0,.42)',
            backdropFilter: 'blur(8px)', fontFamily: 'Arial, sans-serif', pointerEvents: 'auto'
        });

        const header = document.createElement('div');
        Object.assign(header.style, {
            display: 'flex', alignItems: 'center', minHeight: '40px', margin: '0 -14px 10px', padding: '0 10px 0 14px',
            background: 'linear-gradient(90deg, rgba(24,82,146,.98), rgba(23,73,128,.82))'
        });
        this.popupTitle = document.createElement('div');
        Object.assign(this.popupTitle.style, { flex: '1', fontSize: '16px', fontWeight: '700' });
        const close = document.createElement('button');
        close.type = 'button';
        close.textContent = '\u00d7';
        close.setAttribute('aria-label', '关闭统计详情');
        Object.assign(close.style, {
            width: '30px', height: '30px', border: '0', color: '#fff', background: 'transparent',
            fontSize: '24px', lineHeight: '28px', cursor: 'pointer'
        });
        close.addEventListener('click', (event) => { event.stopPropagation(); this.closePopup(); });
        header.append(this.popupTitle, close);

        this.popupTotal = document.createElement('div');
        Object.assign(this.popupTotal.style, { marginBottom: '8px', color: '#a9c7df', fontSize: '12px' });
        this.popupChart = document.createElement('div');
        Object.assign(this.popupChart.style, {
            display: 'flex', alignItems: 'end', gap: '10px', height: '142px', padding: '18px 10px 0',
            borderLeft: '1px solid rgba(180,218,244,.36)', borderBottom: '1px solid rgba(180,218,244,.36)',
            backgroundImage: 'linear-gradient(rgba(180,218,244,.13) 1px, transparent 1px)', backgroundSize: '100% 35px'
        });
        this.popupLegend = document.createElement('div');
        Object.assign(this.popupLegend.style, { display: 'flex', flexWrap: 'wrap', gap: '6px 14px', marginTop: '12px', fontSize: '11px' });
        popup.append(header, this.popupTotal, this.popupChart, this.popupLegend);
        return popup;
    }

    private renderPopup(entry: CylinderEntry): void {
        if (!this.popupTitle || !this.popupTotal || !this.popupChart || !this.popupLegend) return;
        this.popupTitle.textContent = `${entry.data.name} 统计`;
        this.popupTotal.textContent = `合计 ${this.formatValue(entry.total, entry.data)}${this.options.unit}`;
        this.popupChart.replaceChildren();
        this.popupLegend.replaceChildren();

        const history = entry.data.history?.filter((item) => Number.isFinite(item.value) && item.value >= 0) ?? [];
        const chartData = history.length
            ? history
            : entry.data.segments.map((segment) => ({ label: segment.name, value: segment.value }));
        const maxValue = Math.max(1, ...chartData.map((item) => item.value));
        chartData.forEach((item, index) => {
            const group = document.createElement('div');
            Object.assign(group.style, {
                position: 'relative', display: 'flex', flex: '1 1 0', alignItems: 'center', justifyContent: 'end',
                flexDirection: 'column', minWidth: '0', height: '100%'
            });
            const value = document.createElement('span');
            value.textContent = this.formatNumber(item.value);
            Object.assign(value.style, { marginBottom: '4px', color: '#dff4ff', fontSize: '10px', whiteSpace: 'nowrap' });
            const bar = document.createElement('div');
            const color = this.options.colors[index % this.options.colors.length] ?? DEFAULT_COLORS[0]!;
            Object.assign(bar.style, {
                width: '72%', minWidth: '14px', maxWidth: '38px', height: `${Math.max(5, item.value / maxValue * 96)}px`,
                border: '1px solid rgba(255,255,255,.28)', background: color, opacity: '.9'
            });
            const label = document.createElement('span');
            label.textContent = item.label;
            Object.assign(label.style, {
                position: 'absolute', top: 'calc(100% + 5px)', maxWidth: '100%', overflow: 'hidden',
                color: '#c4d7e5', fontSize: '10px', textOverflow: 'ellipsis', whiteSpace: 'nowrap'
            });
            group.append(value, bar, label);
            this.popupChart!.appendChild(group);
        });

        entry.data.segments.forEach((segment, index) => {
            const item = document.createElement('span');
            const swatch = document.createElement('i');
            Object.assign(swatch.style, {
                display: 'inline-block', width: '8px', height: '8px', marginRight: '5px', borderRadius: '50%',
                background: segment.color ?? this.options.colors[index % this.options.colors.length] ?? DEFAULT_COLORS[0]!
            });
            item.append(swatch, document.createTextNode(`${segment.name} ${this.formatNumber(segment.value)}`));
            this.popupLegend!.appendChild(item);
        });
    }

    private readonly updatePopupPosition = (): void => {
        if (!this.popupElement || !this.selectedId || this.popupElement.style.display === 'none') return;
        const entry = this.entries.get(this.selectedId);
        if (!entry) return;
        const screen = SceneTransforms.worldToWindowCoordinates(this.viewer.scene, entry.anchor, new Cartesian2());
        if (!screen) {
            this.popupElement.style.visibility = 'hidden';
            return;
        }
        const container = this.viewer.container;
        const width = this.popupElement.offsetWidth || 360;
        const height = this.popupElement.offsetHeight || 240;
        const left = Math.max(8, Math.min(screen.x - width / 2, container.clientWidth - width - 8));
        const top = Math.max(8, Math.min(screen.y - height - 34, container.clientHeight - height - 8));
        this.popupElement.style.left = `${left}px`;
        this.popupElement.style.top = `${top}px`;
        this.popupElement.style.visibility = 'visible';
    };

    private removeEntry(id: string): boolean {
        const entry = this.entries.get(id);
        if (!entry) return false;
        this.entries.delete(id);
        for (const entity of entry.entities) {
            this.entityDataIds.delete(entity.id);
            if (!this.viewer.isDestroyed()) this.viewer.entities.remove(entity);
        }
        return true;
    }

    private validateDatum(data: StatisticalCylinderDatum): void {
        if (!data.id) throw new TypeError('[StatisticalCylinderLayer] data.id is required.');
        if (!Number.isFinite(data.longitude) || !Number.isFinite(data.latitude)) {
            throw new TypeError('[StatisticalCylinderLayer] longitude and latitude must be finite numbers.');
        }
        if (!data.segments?.length) {
            throw new RangeError('[StatisticalCylinderLayer] data.segments requires at least one item.');
        }
        data.segments.forEach((segment, index) => finiteNonNegative(segment.value, `segments[${index}].value`));
    }

    private formatValue(value: number, data: StatisticalCylinderDatum): string {
        return this.options.valueFormatter?.(value, data) ?? this.formatNumber(value);
    }

    private formatNumber(value: number): string {
        return new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 2 }).format(value);
    }

    private cloneDatum(data: StatisticalCylinderDatum): StatisticalCylinderDatum {
        return {
            ...data,
            segments: data.segments.map((segment) => ({ ...segment })),
            history: data.history?.map((item) => ({ ...item })),
            properties: data.properties ? { ...data.properties } : undefined
        };
    }

    private assertAlive(): void {
        if (this.destroyed) throw new Error('[StatisticalCylinderLayer] The layer has been destroyed.');
    }
}
