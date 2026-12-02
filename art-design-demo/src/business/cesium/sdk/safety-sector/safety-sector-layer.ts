import { Cartesian3, Color, Entity, LabelStyle, PolygonHierarchy, Viewer } from 'cesium';
import SafetySectorDrawer from './SafetySectorDrawer';
import { getSectorArea_3D } from './SafetySectorDrawer/FiringAreaDrawer';
import { destinationCoordinate, pointFeature } from './SafetySectorDrawer/geo';
import {
    interpolateSafetySectorDistance,
    normalizeSafetySectorData,
    selectSafetySectorTrace
} from './safety-sector-data';
import type {
    SafetySectorData,
    SafetySectorDataInput,
    SafetySectorLayerOptions,
    SafetySectorStyle
} from './types';

interface ResolvedStyle {
    sectorColor: Color;
    sectorOpacity: number;
    sectorOutlineColor: Color;
    sectorOutlineWidth: number;
    labelColor: Color;
    labelFont: string;
}

const DEFAULT_STYLE = {
    sectorColor: '#00e676',
    sectorOpacity: 0.55,
    sectorOutlineColor: '#00e676',
    sectorOutlineWidth: 2,
    labelColor: '#ffffff',
    labelFont: '17px sans-serif'
} satisfies Required<SafetySectorStyle>;

let layerIndex = 0;

function clamp(value: number, min: number, max: number): number {
    return Math.min(max, Math.max(min, value));
}

function resolveColor(value: string | Color | undefined, fallback: string): Color {
    if (value instanceof Color) return Color.clone(value);
    const result = Color.fromCssColorString(value ?? fallback) as Color | undefined;
    if (!result) throw new TypeError(`[SafetySectorLayer] Invalid color: "${value}".`);
    return result;
}

/**
 * 作业点安全射界图层。
 *
 * SafetySectorDrawer 继续负责原有同心圆、方位线和弹道刻度；本类负责
 * 接口数据归一化、扇形区域、编号标签以及完整生命周期。
 */
export class SafetySectorLayer {
    private readonly viewer: Viewer;
    private readonly entities: Entity[] = [];
    private readonly idPrefix: string;
    private readonly fallbackRadius: number;
    private readonly scaleDistances?: number[];
    private drawer?: SafetySectorDrawer;
    private style: ResolvedStyle;
    private data?: SafetySectorData;
    private visible: boolean;
    private _destroyed = false;

    constructor(viewer: Viewer, options: SafetySectorLayerOptions = {}) {
        this.viewer = viewer;
        this.idPrefix = options.idPrefix ?? `wmcs-safety-sector-${layerIndex++}`;
        this.fallbackRadius = Math.max(1, options.fallbackRadius ?? 10_000);
        this.scaleDistances = options.scaleDistances?.map((value) => Math.max(1, value));
        this.visible = options.show ?? true;
        this.style = this.resolveStyle(options);
    }

    get destroyed(): boolean { return this._destroyed; }
    get show(): boolean { return this.visible; }
    set show(value: boolean) { this.setShow(value); }
    get sectorCount(): number { return this.data?.sectors.length ?? 0; }

    /** 替换图层全部业务数据并重绘。 */
    setData(input: SafetySectorDataInput): void {
        this.assertAlive();
        const data = normalizeSafetySectorData(input);
        this.clearGraphics();
        this.data = data;
        this.drawScale(data);
        this.drawSectors(data);
        this.applyVisibility();
        this.requestRender();
    }

    /** 返回数据副本，防止外部修改图层内部状态。 */
    getData(): SafetySectorData | undefined {
        if (!this.data) return undefined;
        return {
            ...this.data,
            center: { ...this.data.center },
            sectors: this.data.sectors.map((sector) => ({ ...sector })),
            cannonTrace: this.data.cannonTrace.map((point) => ({ ...point })),
            rocketTrace: this.data.rocketTrace.map((point) => ({ ...point }))
        };
    }

    clear(): void {
        this.assertAlive();
        this.clearGraphics();
        this.data = undefined;
        this.requestRender();
    }

    setShow(show: boolean): void {
        this.assertAlive();
        this.visible = show;
        this.applyVisibility();
        this.requestRender();
    }

    setStyle(style: SafetySectorStyle): void {
        this.assertAlive();
        this.style = this.resolveStyle({ ...this.style, ...style });
        if (this.data) {
            const data = this.getData()!;
            this.clearGraphics();
            this.data = data;
            this.drawScale(data);
            this.drawSectors(data);
            this.applyVisibility();
        }
        this.requestRender();
    }

    destroy(): void {
        if (this._destroyed) return;
        this.clearGraphics();
        this.data = undefined;
        this._destroyed = true;
    }

    private drawScale(data: SafetySectorData): void {
        this.drawer = new SafetySectorDrawer(this.viewer, {
            firingArea_tool: data.equipmentType.includes('火箭') ? '火箭' : '高炮',
            scale_km: this.scaleDistances
        });
        this.drawer.drawAll({
            longitude: data.center.longitude,
            latitude: data.center.latitude,
            altitude: data.center.altitude,
            id: `${this.idPrefix}-scale-`,
            code: data.center.code || this.idPrefix,
            safeCannonTraceList: data.cannonTrace.map((point) => ({
                targetX: point.distance,
                elevationAngle: point.elevation
            })),
            safeRocketTraceList: data.rocketTrace.map((point) => ({
                targetX: point.distance,
                elevationAngle: point.elevation
            }))
        });
    }

    private drawSectors(data: SafetySectorData): void {
        const selectedTrace = selectSafetySectorTrace(data);
        const trace = selectedTrace.map((point) => ({
            distance: point.distance,
            degree: point.elevation
        }));
        const center = pointFeature([data.center.longitude, data.center.latitude]);

        data.sectors.forEach((sector, index) => {
            const endBearing = sector.endAzimuth < sector.startAzimuth
                ? sector.endAzimuth + 360
                : sector.endAzimuth;
            // 零宽射界没有有效面积，也会使旧算法出现零步长循环。
            if (endBearing === sector.startAzimuth) return;

            const startDistance = interpolateSafetySectorDistance(
                selectedTrace,
                sector.minElevation,
                this.fallbackRadius
            );
            const endDistance = interpolateSafetySectorDistance(
                selectedTrace,
                sector.maxElevation,
                this.fallbackRadius
            );
            const coordinates = Math.abs(startDistance - endDistance) < 0.01
                ? this.buildRadialSector(
                    data.center.longitude,
                    data.center.latitude,
                    sector.startAzimuth,
                    endBearing,
                    Math.max(startDistance, endDistance, 1)
                )
                : getSectorArea_3D({
                    center,
                    radius: this.fallbackRadius,
                    steps: 30,
                    startElevation: sector.minElevation,
                    endElevation: sector.maxElevation,
                    startBearing: sector.startAzimuth,
                    endBearing
                }, trace);
            if (coordinates.length < 3) return;

            const positions = coordinates.map(([longitude, latitude]) => (
                Cartesian3.fromDegrees(longitude!, latitude!, data.center.altitude + 0.5)
            ));
            const entityKey = `${this.idPrefix}-sector-${this.safeId(sector.id)}-${index}`;
            this.addEntity({
                id: `${entityKey}-fill`,
                properties: { safetySectorId: sector.id, areaCode: sector.areaCode ?? '' },
                polygon: {
                    hierarchy: new PolygonHierarchy(positions),
                    material: Color.fromAlpha(this.style.sectorColor, this.style.sectorOpacity),
                    perPositionHeight: true
                }
            });
            this.addEntity({
                id: `${entityKey}-outline`,
                properties: { safetySectorId: sector.id, areaCode: sector.areaCode ?? '' },
                polyline: {
                    positions,
                    width: this.style.sectorOutlineWidth,
                    material: this.style.sectorOutlineColor
                }
            });

            if (sector.areaCode) {
                const longitude = coordinates.reduce((sum, coordinate) => sum + coordinate[0]!, 0)
                    / coordinates.length;
                const latitude = coordinates.reduce((sum, coordinate) => sum + coordinate[1]!, 0)
                    / coordinates.length;
                this.addEntity({
                    id: `${entityKey}-label`,
                    position: Cartesian3.fromDegrees(longitude, latitude, data.center.altitude + 1),
                    label: {
                        text: sector.areaCode,
                        font: this.style.labelFont,
                        fillColor: this.style.labelColor,
                        style: LabelStyle.FILL_AND_OUTLINE,
                        outlineColor: Color.BLACK,
                        outlineWidth: 2,
                        showBackground: false
                    }
                });
            }
        });
    }

    private addEntity(options: ConstructorParameters<typeof Entity>[0]): Entity {
        const entity = this.viewer.entities.add({ ...options, show: this.visible });
        this.entities.push(entity);
        return entity;
    }

    /** 缺少可用弹道区间时绘制从中心展开的传统扇形。 */
    private buildRadialSector(
        longitude: number,
        latitude: number,
        startBearing: number,
        endBearing: number,
        radius: number
    ): number[][] {
        const coordinates: number[][] = [[longitude, latitude]];
        const steps = 30;
        for (let index = 0; index <= steps; index += 1) {
            const bearing = startBearing + (endBearing - startBearing) * index / steps;
            coordinates.push(destinationCoordinate(longitude, latitude, radius, bearing));
        }
        coordinates.push([longitude, latitude]);
        return coordinates;
    }

    private applyVisibility(): void {
        this.entities.forEach((entity) => { entity.show = this.visible; });
        this.drawer?.firingAreaCircle_List.forEach((entity) => { entity.show = this.visible; });
        this.drawer?.firingAreaCode_List.forEach((entity) => { entity.show = this.visible; });
        if (this.drawer?.layerVector) this.drawer.layerVector.show = this.visible;
    }

    private clearGraphics(): void {
        this.drawer?.removeAll();
        this.drawer = undefined;
        if (!this.viewer.isDestroyed()) {
            this.entities.forEach((entity) => this.viewer.entities.remove(entity));
        }
        this.entities.length = 0;
    }

    private resolveStyle(style: SafetySectorStyle): ResolvedStyle {
        return {
            sectorColor: resolveColor(style.sectorColor, DEFAULT_STYLE.sectorColor),
            sectorOpacity: clamp(style.sectorOpacity ?? DEFAULT_STYLE.sectorOpacity, 0, 1),
            sectorOutlineColor: resolveColor(style.sectorOutlineColor, DEFAULT_STYLE.sectorOutlineColor),
            sectorOutlineWidth: Math.max(1, style.sectorOutlineWidth ?? DEFAULT_STYLE.sectorOutlineWidth),
            labelColor: resolveColor(style.labelColor, DEFAULT_STYLE.labelColor),
            labelFont: style.labelFont ?? DEFAULT_STYLE.labelFont
        };
    }

    private safeId(value: string): string {
        return value.replace(/[^a-zA-Z0-9_-]/g, '_');
    }

    private requestRender(): void {
        if (!this.viewer.isDestroyed()) this.viewer.scene.requestRender();
    }

    private assertAlive(): void {
        if (this._destroyed) throw new Error('[SafetySectorLayer] The layer has been destroyed.');
    }
}
