import {
    CallbackProperty,
    Cartesian2,
    Cartesian3,
    Cartographic,
    Color,
    ConstantProperty,
    CustomDataSource,
    Entity,
    HeadingPitchRoll,
    HorizontalOrigin,
    LabelStyle,
    Math as CesiumMath,
    NearFarScalar,
    ScreenSpaceEventHandler,
    ScreenSpaceEventType,
    Transforms,
    VerticalOrigin,
    Viewer
} from 'cesium';
import { createRadarMaterial } from './radar-material';
import type {
    HemisphereRadarData,
    HemisphereRadarDrawOptions,
    HemisphereRadarGeoJSONFeatureCollection,
    HemisphereRadarLayerOptions,
    HemisphereRadarPosition,
    HemisphereRadarRadii,
    HemisphereRadarScanPlaneOptions,
    HemisphereRadarSelectEvent,
    HemisphereRadarStyle,
    HemisphereRadarUpdate
} from './types';

interface RadarEntry {
    data: HemisphereRadarData;
    shell: Entity;
    scans: Entity[];
}

interface DrawState {
    options: HemisphereRadarDrawOptions;
    resolve: (value: HemisphereRadarData | undefined) => void;
}

const ENTITY_PREFIX = 'wmcs-hemisphere-radar-';
const DEFAULT_STYLE: HemisphereRadarStyle = {
    radii: 2500,
    maximumConeDegree: 90,
    color: '#00e5ff',
    opacity: 0.34,
    materialType: 'solid',
    speed: 1,
    count: 6,
    fill: true,
    outline: true,
    outlineColor: '#6ff7ff',
    outlineOpacity: 0.9,
    subdivisions: 64,
    stackPartitions: 32,
    slicePartitions: 32
};

let generatedId = 0;

function finite(value: number, label: string): number {
    if (!Number.isFinite(value)) throw new TypeError(`[HemisphereRadarLayer] ${label} must be finite.`);
    return value;
}

function unitInterval(value: number, label: string): number {
    finite(value, label);
    if (value < 0 || value > 1) throw new RangeError(`[HemisphereRadarLayer] ${label} must be between 0 and 1.`);
    return value;
}

function parseColor(value: string, opacity: number, label: string): Color {
    const color = Color.fromCssColorString(value) as Color | undefined;
    if (!color) throw new TypeError(`[HemisphereRadarLayer] Invalid ${label}: "${value}".`);
    return Color.fromAlpha(color, unitInterval(opacity, `${label} opacity`));
}

function cloneRadii(value: HemisphereRadarRadii | undefined): HemisphereRadarRadii | undefined {
    return Array.isArray(value) ? [...value] as [number, number, number] : value;
}

function cloneData(data: HemisphereRadarData): HemisphereRadarData {
    return {
        ...data,
        position: { ...data.position },
        style: {
            ...data.style,
            radii: cloneRadii(data.style.radii)!,
            innerRadii: cloneRadii(data.style.innerRadii)
        },
        scanPlanes: data.scanPlanes?.map((scan) => ({ ...scan, innerRadii: cloneRadii(scan.innerRadii) })),
        properties: data.properties ? { ...data.properties } : undefined
    };
}

function toCartesianRadii(value: HemisphereRadarRadii, label: string): Cartesian3 {
    const values = Array.isArray(value) ? value : [value, value, value];
    values.forEach((radius, index) => {
        finite(radius, `${label}[${index}]`);
        if (radius <= 0) throw new RangeError(`[HemisphereRadarLayer] ${label} values must be greater than 0.`);
    });
    return new Cartesian3(values[0], values[1], values[2]);
}

function validateAngles(style: HemisphereRadarStyle): void {
    const minimumCone = style.minimumConeDegree ?? 0;
    const maximumCone = style.maximumConeDegree ?? 90;
    const minimumClock = style.minimumClockDegree ?? 0;
    const maximumClock = style.maximumClockDegree ?? 360;
    if (minimumCone < 0 || maximumCone > 180 || minimumCone >= maximumCone) {
        throw new RangeError('[HemisphereRadarLayer] cone degrees must satisfy 0 <= minimum < maximum <= 180.');
    }
    if (minimumClock < 0 || maximumClock > 360 || minimumClock >= maximumClock) {
        throw new RangeError('[HemisphereRadarLayer] clock degrees must satisfy 0 <= minimum < maximum <= 360.');
    }
}

/**
 * 半球雷达覆盖图层。
 *
 * 使用原生 EllipsoidGraphics 完成半球/空心/扇区裁剪；扫描面是独立窄扇区，
 * 通过 CallbackProperty 更新局部姿态，因此无需逐帧重建几何。
 */
export class HemisphereRadarLayer {
    private readonly viewer: Viewer;
    private readonly dataSource = new CustomDataSource('wmcs-hemisphere-radar');
    private readonly entries = new Map<string, RadarEntry>();
    private readonly entityIds = new Map<string, string>();
    private readonly handler: ScreenSpaceEventHandler;
    private readonly options: Required<Pick<HemisphereRadarLayerOptions, 'highlightColor'>>
        & Pick<HemisphereRadarLayerOptions, 'onSelect' | 'onContextMenu'>;
    private visible: boolean;
    private opacity: number;
    private scanEnabled: boolean;
    private selectedId?: string;
    private drawing?: DrawState;
    private destroyed = false;

    constructor(viewer: Viewer, options: HemisphereRadarLayerOptions = {}) {
        this.viewer = viewer;
        this.visible = options.show ?? true;
        this.opacity = unitInterval(options.opacity ?? 1, 'opacity');
        this.scanEnabled = options.scanEnabled ?? true;
        this.options = {
            highlightColor: options.highlightColor ?? '#ffffff',
            onSelect: options.onSelect,
            onContextMenu: options.onContextMenu
        };
        this.dataSource.show = this.visible;
        void viewer.dataSources.add(this.dataSource);

        this.handler = new ScreenSpaceEventHandler(viewer.scene.canvas);
        this.handler.setInputAction(
            (event: ScreenSpaceEventHandler.PositionedEvent) => this.handleLeftClick(event.position),
            ScreenSpaceEventType.LEFT_CLICK
        );
        this.handler.setInputAction(
            (event: ScreenSpaceEventHandler.PositionedEvent) => this.handleContextMenu(event.position),
            ScreenSpaceEventType.RIGHT_CLICK
        );
    }

    get count(): number { return this.entries.size; }
    get show(): boolean { return this.visible; }
    set show(value: boolean) { this.setShow(value); }

    setData(data: HemisphereRadarData[]): void {
        this.assertAlive();
        this.clear();
        data.forEach((item) => this.upsert(item));
    }

    upsert(data: HemisphereRadarData): HemisphereRadarData {
        this.assertAlive();
        this.validateData(data);
        const copy = cloneData(data);
        this.removeEntry(copy.id);
        const entry = this.createEntry(copy);
        this.entries.set(copy.id, entry);
        if (this.selectedId === copy.id) this.applyHighlight(entry, true);
        this.viewer.scene.requestRender();
        return cloneData(copy);
    }

    update(id: string, patch: HemisphereRadarUpdate): boolean {
        this.assertAlive();
        const entry = this.entries.get(id);
        if (!entry) return false;
        this.upsert({
            ...entry.data,
            ...patch,
            id,
            position: { ...entry.data.position, ...patch.position },
            style: { ...entry.data.style, ...patch.style },
            scanPlanes: patch.scanPlanes ?? entry.data.scanPlanes,
            properties: patch.properties ?? entry.data.properties
        });
        return true;
    }

    remove(id: string): boolean {
        this.assertAlive();
        if (this.selectedId === id) this.select(undefined);
        const removed = this.removeEntry(id);
        if (removed) this.viewer.scene.requestRender();
        return removed;
    }

    clear(): void {
        this.assertAlive();
        this.select(undefined);
        for (const id of [...this.entries.keys()]) this.removeEntry(id);
        this.viewer.scene.requestRender();
    }

    get(id: string): HemisphereRadarData | undefined {
        const data = this.entries.get(id)?.data;
        return data ? cloneData(data) : undefined;
    }

    getAll(): HemisphereRadarData[] {
        return [...this.entries.values()].map((entry) => cloneData(entry.data));
    }

    setShow(show: boolean): void {
        this.assertAlive();
        this.visible = show;
        this.dataSource.show = show;
        if (!show) this.select(undefined);
        this.viewer.scene.requestRender();
    }

    setOpacity(opacity: number): void {
        this.assertAlive();
        this.opacity = unitInterval(opacity, 'opacity');
        this.rebuildAll();
    }

    setScanEnabled(enabled: boolean): void {
        this.assertAlive();
        this.scanEnabled = enabled;
        for (const entry of this.entries.values()) {
            entry.scans.forEach((scan, index) => {
                scan.show = enabled && (entry.data.scanPlanes?.[index]?.show ?? true);
            });
        }
        this.viewer.scene.requestRender();
    }

    /** 下一次左键单击地表时创建一个雷达范围；调用 cancelDraw 可取消。 */
    startDraw(options: HemisphereRadarDrawOptions = {}): Promise<HemisphereRadarData | undefined> {
        this.assertAlive();
        this.cancelDraw();
        return new Promise((resolve) => { this.drawing = { options, resolve }; });
    }

    cancelDraw(): void {
        const drawing = this.drawing;
        this.drawing = undefined;
        drawing?.resolve(undefined);
    }

    select(id: string | undefined, screenPosition = new Cartesian2()): boolean {
        if (this.selectedId) {
            const previous = this.entries.get(this.selectedId);
            if (previous) this.applyHighlight(previous, false);
        }
        this.selectedId = id && this.entries.has(id) ? id : undefined;
        const selected = this.selectedId ? this.entries.get(this.selectedId) : undefined;
        if (selected) this.applyHighlight(selected, true);
        this.options.onSelect?.(selected ? this.createEvent(selected, screenPosition) : undefined);
        this.viewer.scene.requestRender();
        return Boolean(selected);
    }

    flyTo(id?: string, duration = 1.2): Promise<boolean> {
        this.assertAlive();
        const target = id ? this.entries.get(id)?.shell : this.dataSource;
        if (!target || (id && !this.entries.has(id)) || (!id && !this.entries.size)) return Promise.resolve(false);
        return this.viewer.flyTo(target, { duration });
    }

    toGeoJSON(): HemisphereRadarGeoJSONFeatureCollection {
        return {
            type: 'FeatureCollection',
            features: this.getAll().map((data) => ({
                type: 'Feature',
                id: data.id,
                geometry: {
                    type: 'Point',
                    coordinates: [data.position.longitude, data.position.latitude, data.position.altitude ?? 0]
                },
                properties: {
                    name: data.name,
                    style: data.style,
                    scanPlanes: data.scanPlanes,
                    label: data.label,
                    attributes: data.properties
                }
            }))
        };
    }

    loadGeoJSON(collection: HemisphereRadarGeoJSONFeatureCollection, replace = true): void {
        this.assertAlive();
        if (!collection || collection.type !== 'FeatureCollection' || !Array.isArray(collection.features)) {
            throw new TypeError('[HemisphereRadarLayer] A valid FeatureCollection is required.');
        }
        const data = collection.features.map((feature) => {
            if (feature.geometry?.type !== 'Point' || feature.geometry.coordinates.length < 2) {
                throw new TypeError('[HemisphereRadarLayer] Every feature must contain a Point geometry.');
            }
            const [longitude, latitude, altitude = 0] = feature.geometry.coordinates;
            return {
                id: String(feature.id),
                name: feature.properties.name,
                position: { longitude, latitude, altitude },
                style: feature.properties.style,
                scanPlanes: feature.properties.scanPlanes,
                label: feature.properties.label,
                properties: feature.properties.attributes
            } satisfies HemisphereRadarData;
        });
        if (replace) this.setData(data);
        else data.forEach((item) => this.upsert(item));
    }

    destroy(): void {
        if (this.destroyed) return;
        this.cancelDraw();
        this.handler.destroy();
        this.entries.clear();
        this.entityIds.clear();
        if (!this.viewer.isDestroyed()) this.viewer.dataSources.remove(this.dataSource, true);
        this.destroyed = true;
    }

    private createEntry(data: HemisphereRadarData): RadarEntry {
        const style = { ...DEFAULT_STYLE, ...data.style };
        const position = Cartesian3.fromDegrees(
            data.position.longitude,
            data.position.latitude,
            data.position.altitude ?? 0
        );
        const color = parseColor(style.color!, style.opacity! * this.opacity, 'color');
        const outlineColor = parseColor(style.outlineColor!, style.outlineOpacity!, 'outlineColor');
        const shellId = `${ENTITY_PREFIX}${data.id}-shell`;
        const shell = this.dataSource.entities.add({
            id: shellId,
            name: data.name ?? data.id,
            position,
            ellipsoid: {
                radii: toCartesianRadii(style.radii, 'radii'),
                innerRadii: style.innerRadii ? toCartesianRadii(style.innerRadii, 'innerRadii') : undefined,
                minimumCone: CesiumMath.toRadians(style.minimumConeDegree ?? 0),
                maximumCone: CesiumMath.toRadians(style.maximumConeDegree ?? 90),
                minimumClock: CesiumMath.toRadians(style.minimumClockDegree ?? 0),
                maximumClock: CesiumMath.toRadians(style.maximumClockDegree ?? 360),
                fill: style.fill,
                material: createRadarMaterial(style.materialType!, color, style.speed!, style.count!),
                outline: style.outline,
                outlineColor,
                subdivisions: style.subdivisions,
                stackPartitions: style.stackPartitions,
                slicePartitions: style.slicePartitions
            },
            label: data.label ? {
                text: typeof data.label === 'string' ? data.label : data.name ?? data.id,
                font: '600 13px sans-serif',
                style: LabelStyle.FILL_AND_OUTLINE,
                fillColor: Color.WHITE,
                outlineColor: Color.fromCssColorString('#082a36'),
                outlineWidth: 3,
                showBackground: true,
                backgroundColor: Color.fromCssColorString('#082a36').withAlpha(0.7),
                horizontalOrigin: HorizontalOrigin.CENTER,
                verticalOrigin: VerticalOrigin.BOTTOM,
                pixelOffset: new Cartesian2(0, -12),
                scaleByDistance: new NearFarScalar(10_000, 1, 300_000, 0.55),
                disableDepthTestDistance: Number.POSITIVE_INFINITY
            } : undefined,
            properties: { hemisphereRadarId: data.id, ...data.properties }
        });
        this.entityIds.set(shellId, data.id);

        const scans = (data.scanPlanes ?? []).map((scan, index) => {
            const entity = this.createScanEntity(data, style, position, scan, index);
            this.entityIds.set(entity.id, data.id);
            return entity;
        });
        return { data, shell, scans };
    }

    private createScanEntity(
        data: HemisphereRadarData,
        style: HemisphereRadarStyle,
        position: Cartesian3,
        scan: HemisphereRadarScanPlaneOptions,
        index: number
    ): Entity {
        const axis = scan.axis ?? 'heading';
        const minimum = scan.minimumAngle ?? 0;
        const maximum = scan.maximumAngle ?? (axis === 'heading' ? 360 : 180);
        const width = scan.width ?? 3;
        if (maximum <= minimum) throw new RangeError('[HemisphereRadarLayer] scan maximumAngle must be greater than minimumAngle.');
        if (width <= 0 || width >= 180) throw new RangeError('[HemisphereRadarLayer] scan width must be between 0 and 180.');
        const startedAt = typeof performance === 'undefined' ? Date.now() : performance.now();
        const orientation = new CallbackProperty(() => {
            const now = typeof performance === 'undefined' ? Date.now() : performance.now();
            const elapsed = (now - startedAt) / 1000;
            const angle = this.scanAngle(
                scan.startAngle ?? minimum,
                minimum,
                maximum,
                scan.speed ?? 28,
                elapsed
            );
            const radians = CesiumMath.toRadians(angle);
            const hpr = axis === 'heading'
                ? new HeadingPitchRoll(radians, 0, 0)
                : new HeadingPitchRoll(0, radians, 0);
            return Transforms.headingPitchRollQuaternion(position, hpr);
        }, false);
        const scanColor = parseColor(
            scan.color ?? '#fff200',
            (scan.opacity ?? 0.48) * this.opacity,
            'scan color'
        );
        const scanId = `${ENTITY_PREFIX}${data.id}-scan-${scan.id ?? index}`;
        return this.dataSource.entities.add({
            id: scanId,
            name: `${data.name ?? data.id} 扫描面`,
            show: this.scanEnabled && (scan.show ?? true),
            position,
            orientation,
            ellipsoid: {
                radii: toCartesianRadii(style.radii, 'radii'),
                innerRadii: scan.innerRadii ? toCartesianRadii(scan.innerRadii, 'scan.innerRadii') : undefined,
                minimumClock: 0,
                maximumClock: CesiumMath.toRadians(width),
                minimumCone: CesiumMath.toRadians(scan.minimumConeDegree ?? style.minimumConeDegree ?? 0),
                maximumCone: CesiumMath.toRadians(scan.maximumConeDegree ?? style.maximumConeDegree ?? 90),
                material: createRadarMaterial('solid', scanColor, 1, 1),
                outline: scan.outline ?? true,
                outlineColor: parseColor(scan.outlineColor ?? scan.color ?? '#fff200', 0.9, 'scan outlineColor'),
                subdivisions: style.subdivisions,
                stackPartitions: style.stackPartitions,
                slicePartitions: style.slicePartitions
            },
            properties: { hemisphereRadarId: data.id, hemisphereRadarScan: true }
        });
    }

    private scanAngle(start: number, minimum: number, maximum: number, speed: number, elapsed: number): number {
        const span = maximum - minimum;
        if (span >= 359.999) return minimum + ((start - minimum + elapsed * speed) % span + span) % span;
        const offset = ((start - minimum + elapsed * speed) % (span * 2) + span * 2) % (span * 2);
        return minimum + (offset <= span ? offset : span * 2 - offset);
    }

    private handleLeftClick(screenPosition: Cartesian2): void {
        if (this.drawing) {
            const position = this.pickPosition(screenPosition);
            if (!position) return;
            const drawing = this.drawing;
            this.drawing = undefined;
            const data: HemisphereRadarData = {
                id: drawing.options.id ?? `draw-${Date.now()}-${++generatedId}`,
                name: drawing.options.name ?? '新建雷达范围',
                position,
                style: { ...DEFAULT_STYLE, ...drawing.options.style },
                scanPlanes: drawing.options.scanPlanes ?? [{ color: '#fff200', speed: 32 }],
                label: drawing.options.label,
                properties: drawing.options.properties
            };
            this.upsert(data);
            this.select(data.id, screenPosition);
            drawing.resolve(cloneData(data));
            return;
        }
        const id = this.pickDataId(screenPosition);
        this.select(id, screenPosition);
    }

    private handleContextMenu(screenPosition: Cartesian2): void {
        const id = this.pickDataId(screenPosition);
        if (!id) return;
        this.select(id, screenPosition);
        const entry = this.entries.get(id);
        if (entry) this.options.onContextMenu?.(this.createEvent(entry, screenPosition));
    }

    private pickDataId(screenPosition: Cartesian2): string | undefined {
        const picked = this.viewer.scene.pick(screenPosition) as { id?: Entity | string } | undefined;
        const entityId = typeof picked?.id === 'string' ? picked.id : picked?.id?.id;
        return entityId ? this.entityIds.get(entityId) : undefined;
    }

    private pickPosition(screenPosition: Cartesian2): HemisphereRadarPosition | undefined {
        const ray = this.viewer.camera.getPickRay(screenPosition);
        if (!ray) return undefined;
        const cartesian = this.viewer.scene.globe.pick(ray, this.viewer.scene);
        if (!cartesian) return undefined;
        const cartographic = Cartographic.fromCartesian(cartesian);
        return {
            longitude: CesiumMath.toDegrees(cartographic.longitude),
            latitude: CesiumMath.toDegrees(cartographic.latitude),
            altitude: Math.max(0, cartographic.height)
        };
    }

    private createEvent(entry: RadarEntry, screenPosition: Cartesian2): HemisphereRadarSelectEvent {
        return {
            data: cloneData(entry.data),
            screenPosition: { x: screenPosition.x, y: screenPosition.y }
        };
    }

    private applyHighlight(entry: RadarEntry, highlighted: boolean): void {
        const style = { ...DEFAULT_STYLE, ...entry.data.style };
        if (!entry.shell.ellipsoid) return;
        entry.shell.ellipsoid.outline = new ConstantProperty(highlighted ? true : Boolean(style.outline));
        entry.shell.ellipsoid.outlineColor = new ConstantProperty(highlighted
            ? parseColor(this.options.highlightColor, 1, 'highlightColor')
            : parseColor(style.outlineColor!, style.outlineOpacity!, 'outlineColor'));
    }

    private removeEntry(id: string): boolean {
        const entry = this.entries.get(id);
        if (!entry) return false;
        this.entries.delete(id);
        for (const entity of [entry.shell, ...entry.scans]) {
            this.entityIds.delete(entity.id);
            this.dataSource.entities.remove(entity);
        }
        return true;
    }

    private rebuildAll(): void {
        const selectedId = this.selectedId;
        const data = this.getAll();
        for (const id of [...this.entries.keys()]) this.removeEntry(id);
        data.forEach((item) => {
            const entry = this.createEntry(item);
            this.entries.set(item.id, entry);
        });
        this.selectedId = undefined;
        if (selectedId) this.select(selectedId);
        this.viewer.scene.requestRender();
    }

    private validateData(data: HemisphereRadarData): void {
        if (!data.id) throw new TypeError('[HemisphereRadarLayer] data.id is required.');
        finite(data.position.longitude, 'longitude');
        finite(data.position.latitude, 'latitude');
        finite(data.position.altitude ?? 0, 'altitude');
        if (data.position.longitude < -180 || data.position.longitude > 180) {
            throw new RangeError('[HemisphereRadarLayer] longitude must be between -180 and 180.');
        }
        if (data.position.latitude < -90 || data.position.latitude > 90) {
            throw new RangeError('[HemisphereRadarLayer] latitude must be between -90 and 90.');
        }
        validateAngles(data.style);
        const outer = toCartesianRadii(data.style.radii, 'radii');
        if (data.style.innerRadii) {
            const inner = toCartesianRadii(data.style.innerRadii, 'innerRadii');
            if (inner.x >= outer.x || inner.y >= outer.y || inner.z >= outer.z) {
                throw new RangeError('[HemisphereRadarLayer] innerRadii must be smaller than radii on every axis.');
            }
        }
        unitInterval(data.style.opacity ?? DEFAULT_STYLE.opacity!, 'style.opacity');
        unitInterval(data.style.outlineOpacity ?? DEFAULT_STYLE.outlineOpacity!, 'style.outlineOpacity');
    }

    private assertAlive(): void {
        if (this.destroyed) throw new Error('[HemisphereRadarLayer] Layer has been destroyed.');
    }
}
