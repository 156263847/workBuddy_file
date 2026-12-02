import {
    BoundingSphere,
    Cartesian2,
    Cartesian3,
    Cartographic,
    Color,
    ColorGeometryInstanceAttribute,
    CylinderGeometry,
    DistanceDisplayConditionGeometryInstanceAttribute,
    GeometryInstance,
    HeadingPitchRange,
    Math as CesiumMath,
    PerInstanceColorAppearance,
    Primitive,
    ScreenSpaceEventHandler,
    ScreenSpaceEventType,
    ShowGeometryInstanceAttribute,
    Transforms,
    Viewer
} from 'cesium';
import type {
    LightConeCollection,
    LightConeData,
    LightConeDrawOptions,
    LightConeEvent,
    LightConeLayerOptions,
    LightConePatch,
    LightConePosition,
    LightConeStyle
} from './types';

interface ResolvedLightConeStyle {
    color: string;
    opacity: number;
    radius: number;
    height: number;
    slices: number;
    near: number;
    far: number;
    highlight?: { event: 'hover' | 'click'; color: string };
}

interface LightConeEntry {
    data: LightConeData;
    instanceId: string;
}

interface DrawState {
    options: LightConeDrawOptions;
    resolve: (data: LightConeData | undefined) => void;
}

const DEFAULT_STYLE: ResolvedLightConeStyle = {
    color: '#00ffff',
    opacity: 0.9,
    radius: 100,
    height: 1_000,
    slices: 48,
    near: 0,
    far: Number.MAX_VALUE
};

let layerSequence = 0;

/**
 * GPU 批量光锥图层。
 *
 * 每个光锥使用一个 CylinderGeometry + GeometryInstance，所有实例合并到同一个
 * Primitive 中渲染；数据或尺寸变化时批量重建，交互高亮只更新实例颜色属性。
 */
export class LightConeLayer {
    private readonly viewer: Viewer;
    private readonly entries = new Map<string, LightConeEntry>();
    private readonly instanceToDataId = new Map<string, string>();
    private readonly handler: ScreenSpaceEventHandler;
    private readonly removePostRender: () => void;
    private readonly instancePrefix = `wmcs-light-cone-${++layerSequence}-`;
    private readonly onClick?: LightConeLayerOptions['onClick'];
    private readonly onHoverChange?: LightConeLayerOptions['onHoverChange'];
    private readonly onContextMenu?: LightConeLayerOptions['onContextMenu'];
    private defaultStyle: LightConeStyle;
    private primitive?: Primitive;
    private hoveredId?: string;
    private selectedId?: string;
    private drawState?: DrawState;
    private visible: boolean;
    private opacity: number;
    private autoIndex = 0;
    private visualRefreshPending = false;
    private _destroyed = false;

    constructor(viewer: Viewer, options: LightConeLayerOptions = {}) {
        if (viewer.isDestroyed()) throw new Error('[LightConeLayer] Cannot attach to a destroyed Viewer.');
        this.viewer = viewer;
        this.visible = options.show ?? true;
        this.opacity = normalizeOpacity(options.opacity ?? 1, 'opacity');
        this.defaultStyle = cloneStyle(options.style ?? {});
        validateStyle(this.defaultStyle);
        this.onClick = options.onClick;
        this.onHoverChange = options.onHoverChange;
        this.onContextMenu = options.onContextMenu;

        this.handler = new ScreenSpaceEventHandler(viewer.scene.canvas);
        this.handler.setInputAction(
            (event: ScreenSpaceEventHandler.PositionedEvent) => this.handleLeftClick(event.position),
            ScreenSpaceEventType.LEFT_CLICK
        );
        this.handler.setInputAction(
            (event: ScreenSpaceEventHandler.MotionEvent) => this.handleMouseMove(event.endPosition),
            ScreenSpaceEventType.MOUSE_MOVE
        );
        this.handler.setInputAction(
            (event: ScreenSpaceEventHandler.PositionedEvent) => this.handleRightClick(event.position),
            ScreenSpaceEventType.RIGHT_CLICK
        );
        this.removePostRender = viewer.scene.postRender.addEventListener(() => {
            if (!this.visualRefreshPending) return;
            this.visualRefreshPending = !this.applyVisualState();
        });
    }

    get count(): number { return this.entries.size; }
    get show(): boolean { return this.visible; }
    set show(value: boolean) { this.setShow(value); }
    get isDrawing(): boolean { return this.drawState !== undefined; }
    get destroyed(): boolean { return this._destroyed; }
    get selected(): LightConeData | undefined { return this.selectedId ? this.get(this.selectedId) : undefined; }

    /** 全量替换光锥数据。 */
    setData(data: LightConeData[]): void {
        this.assertAlive();
        const next = new Map<string, LightConeEntry>();
        for (const item of data) {
            const cloned = cloneData(item);
            validateData(cloned);
            if (next.has(cloned.id)) throw new Error(`[LightConeLayer] Duplicate id "${cloned.id}".`);
            next.set(cloned.id, { data: cloned, instanceId: this.toInstanceId(cloned.id) });
        }
        this.entries.clear();
        for (const [id, entry] of next) this.entries.set(id, entry);
        if (this.selectedId && !this.entries.has(this.selectedId)) this.selectedId = undefined;
        if (this.hoveredId && !this.entries.has(this.hoveredId)) this.hoveredId = undefined;
        this.rebuildPrimitive();
    }

    /** 新增或按 id 完整替换一个光锥。 */
    upsert(data: LightConeData): LightConeData {
        this.assertAlive();
        const cloned = cloneData(data);
        validateData(cloned);
        this.entries.set(cloned.id, { data: cloned, instanceId: this.toInstanceId(cloned.id) });
        this.rebuildPrimitive();
        return cloneData(cloned);
    }

    /** 局部更新位置、样式或业务属性。 */
    update(id: string, patch: LightConePatch): LightConeData | undefined {
        this.assertAlive();
        const entry = this.entries.get(id);
        if (!entry) return undefined;
        const current = entry.data;
        const next: LightConeData = {
            ...current,
            ...patch,
            id,
            position: { ...current.position, ...patch.position },
            style: patch.style ? mergeStyle(current.style ?? {}, patch.style) : cloneStyle(current.style ?? {}),
            properties: patch.properties ? { ...patch.properties } : current.properties ? { ...current.properties } : undefined
        };
        validateData(next);
        entry.data = cloneData(next);
        this.rebuildPrimitive();
        return cloneData(next);
    }

    get(id: string): LightConeData | undefined {
        const data = this.entries.get(id)?.data;
        return data ? cloneData(data) : undefined;
    }

    getData(): LightConeData[] {
        return Array.from(this.entries.values(), (entry) => cloneData(entry.data));
    }

    remove(id: string): boolean {
        this.assertAlive();
        if (!this.entries.delete(id)) return false;
        if (this.selectedId === id) this.selectedId = undefined;
        if (this.hoveredId === id) this.hoveredId = undefined;
        this.rebuildPrimitive();
        return true;
    }

    clear(): void {
        this.assertAlive();
        this.entries.clear();
        this.selectedId = undefined;
        this.hoveredId = undefined;
        this.rebuildPrimitive();
    }

    setShow(show: boolean): void {
        this.assertAlive();
        this.visible = show;
        if (this.primitive) this.primitive.show = show;
        this.viewer.scene.requestRender();
    }

    hide(): void { this.setShow(false); }

    setOpacity(opacity: number): void {
        this.assertAlive();
        this.opacity = normalizeOpacity(opacity, 'opacity');
        this.rebuildPrimitive();
    }

    /** 更新图层默认样式；单个光锥显式配置的字段优先。 */
    setStyle(style: LightConeStyle): void {
        this.assertAlive();
        validateStyle(style);
        this.defaultStyle = mergeStyle(this.defaultStyle, style);
        this.rebuildPrimitive();
    }

    setItemShow(id: string, show: boolean): boolean {
        this.assertAlive();
        const entry = this.entries.get(id);
        if (!entry) return false;
        entry.data.show = show;
        this.rebuildPrimitive();
        return true;
    }

    /** 设置单击选中对象；仅 click 高亮配置会改变颜色。 */
    select(id?: string): boolean {
        this.assertAlive();
        if (id !== undefined && !this.entries.has(id)) return false;
        if (this.selectedId === id) return true;
        this.selectedId = id;
        this.visualRefreshPending = !this.applyVisualState();
        return true;
    }

    /** 下一次地图左键单击时在椭球/地形表面创建光锥；右键或 cancelDraw 取消。 */
    startDraw(options: LightConeDrawOptions = {}): Promise<LightConeData | undefined> {
        this.assertAlive();
        this.cancelDraw();
        return new Promise((resolve) => {
            this.drawState = {
                options: {
                    ...options,
                    style: options.style ? cloneStyle(options.style) : undefined,
                    properties: options.properties ? { ...options.properties } : undefined
                },
                resolve
            };
        });
    }

    cancelDraw(): boolean {
        const current = this.drawState;
        if (!current) return false;
        this.drawState = undefined;
        current.resolve(undefined);
        return true;
    }

    /** 飞向全部光锥；无数据时返回 false。 */
    flyTo(duration = 1.2): Promise<boolean> {
        this.assertAlive();
        if (!this.entries.size) return Promise.resolve(false);
        const points: Cartesian3[] = [];
        let maxRadius = 0;
        for (const entry of this.entries.values()) {
            const style = this.resolveStyle(entry.data);
            const { longitude, latitude, height = 0 } = entry.data.position;
            points.push(Cartesian3.fromDegrees(longitude, latitude, height));
            points.push(Cartesian3.fromDegrees(longitude, latitude, height + style.height));
            maxRadius = Math.max(maxRadius, style.radius);
        }
        const sphere = BoundingSphere.fromPoints(points);
        sphere.radius += maxRadius;
        const range = Math.max(sphere.radius * 3.2, 10_000);
        return new Promise((resolve) => {
            this.viewer.camera.flyToBoundingSphere(sphere, {
                duration,
                offset: new HeadingPitchRange(0, CesiumMath.toRadians(-45), range),
                complete: () => resolve(true),
                cancel: () => resolve(false)
            });
        });
    }

    toJSON(): LightConeCollection {
        return { type: 'LightConeCollection', version: 1, data: this.getData() };
    }

    loadJSON(value: LightConeCollection | string): void {
        this.assertAlive();
        const parsed: unknown = typeof value === 'string' ? JSON.parse(value) : value;
        if (!parsed || typeof parsed !== 'object') throw new TypeError('[LightConeLayer] Invalid JSON payload.');
        const collection = parsed as Partial<LightConeCollection>;
        if (collection.type !== 'LightConeCollection' || collection.version !== 1 || !Array.isArray(collection.data)) {
            throw new TypeError('[LightConeLayer] Expected LightConeCollection version 1.');
        }
        this.setData(collection.data);
    }

    destroy(): void {
        if (this._destroyed) return;
        this.cancelDraw();
        this.handler.destroy();
        this.removePostRender();
        this.removePrimitive();
        this.entries.clear();
        this.instanceToDataId.clear();
        this._destroyed = true;
    }

    private rebuildPrimitive(): void {
        this.removePrimitive();
        this.instanceToDataId.clear();
        if (!this.entries.size || this.viewer.isDestroyed()) return;

        const instances: GeometryInstance[] = [];
        for (const entry of this.entries.values()) {
            const style = this.resolveStyle(entry.data);
            const { longitude, latitude, height = 0 } = entry.data.position;
            const center = Cartesian3.fromDegrees(longitude, latitude, height + style.height / 2);
            const color = this.resolveDisplayColor(entry.data, style);
            instances.push(new GeometryInstance({
                id: entry.instanceId,
                geometry: new CylinderGeometry({
                    length: style.height,
                    topRadius: 0,
                    bottomRadius: style.radius,
                    slices: style.slices,
                    vertexFormat: PerInstanceColorAppearance.VERTEX_FORMAT
                }),
                modelMatrix: Transforms.eastNorthUpToFixedFrame(center),
                attributes: {
                    color: ColorGeometryInstanceAttribute.fromColor(color),
                    show: new ShowGeometryInstanceAttribute(entry.data.show ?? true),
                    distanceDisplayCondition: new DistanceDisplayConditionGeometryInstanceAttribute(style.near, style.far)
                }
            }));
            this.instanceToDataId.set(entry.instanceId, entry.data.id);
        }

        this.primitive = this.viewer.scene.primitives.add(new Primitive({
            geometryInstances: instances,
            appearance: new PerInstanceColorAppearance({ flat: true, translucent: true, closed: true }),
            asynchronous: false,
            allowPicking: true,
            show: this.visible
        }));
        this.visualRefreshPending = true;
        this.viewer.scene.requestRender();
    }

    private removePrimitive(): void {
        const primitive = this.primitive;
        this.primitive = undefined;
        if (primitive && !this.viewer.isDestroyed() && !primitive.isDestroyed()) {
            this.viewer.scene.primitives.remove(primitive);
        }
    }

    private applyVisualState(): boolean {
        const primitive = this.primitive;
        if (!primitive || !primitive.ready) return primitive === undefined;
        for (const entry of this.entries.values()) {
            const attributes = primitive.getGeometryInstanceAttributes(entry.instanceId);
            if (!attributes) continue;
            const color = this.resolveDisplayColor(entry.data, this.resolveStyle(entry.data));
            attributes.color = ColorGeometryInstanceAttribute.toValue(color, attributes.color);
        }
        this.viewer.scene.requestRender();
        return true;
    }

    private resolveDisplayColor(data: LightConeData, style: ResolvedLightConeStyle): Color {
        let value = style.color;
        if (style.highlight?.event === 'click' && this.selectedId === data.id) value = style.highlight.color;
        if (style.highlight?.event === 'hover' && this.hoveredId === data.id) value = style.highlight.color;
        const color = resolveColor(value);
        color.alpha *= style.opacity * this.opacity;
        return color;
    }

    private resolveStyle(data: LightConeData): ResolvedLightConeStyle {
        const merged = mergeStyle(this.defaultStyle, data.style ?? {});
        const condition = merged.distanceDisplayCondition;
        const highlight = merged.highlight
            ? {
                event: merged.highlight.event ?? 'hover',
                color: merged.highlight.color ?? '#ffff00'
            }
            : undefined;
        return {
            color: merged.color ?? DEFAULT_STYLE.color,
            opacity: merged.opacity ?? DEFAULT_STYLE.opacity,
            radius: merged.radius ?? DEFAULT_STYLE.radius,
            height: merged.height ?? DEFAULT_STYLE.height,
            slices: merged.slices ?? DEFAULT_STYLE.slices,
            near: condition?.near ?? DEFAULT_STYLE.near,
            far: condition?.far ?? DEFAULT_STYLE.far,
            highlight
        };
    }

    private handleLeftClick(position: Cartesian2): void {
        if (this.drawState) {
            const coordinate = this.pickGlobe(position);
            if (!coordinate) return;
            const draw = this.drawState;
            this.drawState = undefined;
            const data = this.upsert({
                id: draw.options.id ?? `light-cone-${Date.now()}-${++this.autoIndex}`,
                name: draw.options.name ?? '新建光锥',
                position: coordinate,
                style: draw.options.style,
                properties: draw.options.properties
            });
            draw.resolve(data);
            return;
        }

        const id = this.pickDataId(position);
        this.select(id);
        this.onClick?.(id ? this.createEvent(id, position) : undefined);
    }

    private handleMouseMove(position: Cartesian2): void {
        if (this.drawState) return;
        const id = this.pickDataId(position);
        if (id === this.hoveredId) return;
        this.hoveredId = id;
        this.visualRefreshPending = !this.applyVisualState();
        this.onHoverChange?.(id ? this.createEvent(id, position) : undefined);
    }

    private handleRightClick(position: Cartesian2): void {
        if (this.cancelDraw()) return;
        const id = this.pickDataId(position);
        this.onContextMenu?.(id ? this.createEvent(id, position) : undefined);
    }

    private pickDataId(position: Cartesian2): string | undefined {
        if (!this.visible) return undefined;
        const picked = this.viewer.scene.pick(position) as { id?: unknown } | undefined;
        return typeof picked?.id === 'string' ? this.instanceToDataId.get(picked.id) : undefined;
    }

    private pickGlobe(position: Cartesian2): LightConePosition | undefined {
        const ray = this.viewer.camera.getPickRay(position);
        if (!ray) return undefined;
        const cartesian = this.viewer.scene.globe.pick(ray, this.viewer.scene);
        if (!cartesian) return undefined;
        const cartographic = Cartographic.fromCartesian(cartesian);
        return {
            longitude: CesiumMath.toDegrees(cartographic.longitude),
            latitude: CesiumMath.toDegrees(cartographic.latitude),
            height: Math.max(0, cartographic.height)
        };
    }

    private createEvent(id: string, position: Cartesian2): LightConeEvent {
        return { data: cloneData(this.entries.get(id)!.data), screenPosition: Cartesian2.clone(position) };
    }

    private toInstanceId(id: string): string { return `${this.instancePrefix}${id}`; }

    private assertAlive(): void {
        if (this._destroyed) throw new Error('[LightConeLayer] The layer has been destroyed.');
    }
}

function mergeStyle(base: LightConeStyle, patch: LightConeStyle): LightConeStyle {
    const distanceDisplayCondition = patch.distanceDisplayCondition
        ? { ...base.distanceDisplayCondition, ...patch.distanceDisplayCondition }
        : base.distanceDisplayCondition ? { ...base.distanceDisplayCondition } : undefined;
    const highlight = patch.highlight === false
        ? false
        : patch.highlight
            ? { ...(base.highlight || {}), ...patch.highlight }
            : base.highlight ? { ...base.highlight } : base.highlight;
    return { ...base, ...patch, distanceDisplayCondition, highlight };
}

function cloneStyle(style: LightConeStyle): LightConeStyle {
    return mergeStyle({}, style);
}

function cloneData(data: LightConeData): LightConeData {
    return {
        ...data,
        position: { ...data.position },
        style: data.style ? cloneStyle(data.style) : undefined,
        properties: data.properties ? { ...data.properties } : undefined
    };
}

function resolveColor(value: string): Color {
    const color = Color.fromCssColorString(value) as Color | undefined;
    if (!color) throw new TypeError(`[LightConeLayer] Invalid color "${value}".`);
    return Color.clone(color);
}

function normalizeOpacity(value: number, name: string): number {
    if (!Number.isFinite(value) || value < 0 || value > 1) {
        throw new RangeError(`[LightConeLayer] ${name} must be between 0 and 1.`);
    }
    return value;
}

function validateStyle(style: LightConeStyle): void {
    if (style.color !== undefined) resolveColor(style.color);
    if (style.opacity !== undefined) normalizeOpacity(style.opacity, 'style.opacity');
    if (style.radius !== undefined && (!Number.isFinite(style.radius) || style.radius <= 0)) {
        throw new RangeError('[LightConeLayer] style.radius must be a positive finite number.');
    }
    if (style.height !== undefined && (!Number.isFinite(style.height) || style.height <= 0)) {
        throw new RangeError('[LightConeLayer] style.height must be a positive finite number.');
    }
    if (style.slices !== undefined && (!Number.isInteger(style.slices) || style.slices < 3 || style.slices > 256)) {
        throw new RangeError('[LightConeLayer] style.slices must be an integer between 3 and 256.');
    }
    const near = style.distanceDisplayCondition?.near ?? 0;
    const far = style.distanceDisplayCondition?.far ?? Number.MAX_VALUE;
    if (!Number.isFinite(near) || near < 0 || !Number.isFinite(far) || far <= near) {
        throw new RangeError('[LightConeLayer] distanceDisplayCondition requires 0 <= near < far.');
    }
    if (style.highlight && style.highlight.color !== undefined) {
        resolveColor(style.highlight.color);
    }
}

function validateData(data: LightConeData): void {
    if (!data || typeof data !== 'object') throw new TypeError('[LightConeLayer] Light cone data is required.');
    if (typeof data.id !== 'string' || !data.id.trim()) throw new TypeError('[LightConeLayer] id must be a non-empty string.');
    const position = data.position;
    if (!position || !Number.isFinite(position.longitude) || position.longitude < -180 || position.longitude > 180) {
        throw new RangeError('[LightConeLayer] longitude must be between -180 and 180.');
    }
    if (!Number.isFinite(position.latitude) || position.latitude < -90 || position.latitude > 90) {
        throw new RangeError('[LightConeLayer] latitude must be between -90 and 90.');
    }
    if (position.height !== undefined && !Number.isFinite(position.height)) {
        throw new RangeError('[LightConeLayer] position.height must be finite.');
    }
    validateStyle(data.style ?? {});
}
