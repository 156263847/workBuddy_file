import {
    BoundingSphere,
    CallbackProperty,
    Cartesian2,
    Cartesian3,
    Cartographic,
    Color,
    ColorMaterialProperty,
    CustomDataSource,
    DistanceDisplayCondition,
    Ellipsoid,
    Entity,
    HeadingPitchRange,
    HorizontalOrigin,
    ImageMaterialProperty,
    LabelStyle,
    Math as CesiumMath,
    Matrix4,
    NearFarScalar,
    PolygonHierarchy,
    PolylineGlowMaterialProperty,
    Resource,
    Transforms,
    VerticalOrigin,
    Viewer
} from 'cesium';
import { BasicPanel, BasicPanelLayer } from '../basic-panel';
import type { Property } from 'cesium';
import {
    ElevatedImagerySurface,
    type ElevatedImageryPolygon
} from './elevated-imagery-surface';
import type {
    DistrictShowcaseAssets,
    DistrictShowcaseBounds,
    DistrictShowcaseCenter,
    DistrictShowcaseLayerOptions,
    DistrictShowcaseLoadState,
    DistrictShowcasePart
} from './types';

type GeoJsonPosition = [number, number, ...number[]];

interface GeoJsonGeometry {
    type: string;
    coordinates?: unknown;
    geometries?: GeoJsonGeometry[];
}

interface GeoJsonFeature {
    type?: string;
    properties?: Record<string, unknown> | null;
    geometry?: GeoJsonGeometry | null;
}

interface GeoJsonFeatureCollection {
    type?: string;
    features?: GeoJsonFeature[];
}

interface ResolvedOptions {
    height: number;
    provinceBounds: DistrictShowcaseBounds;
    center: Required<DistrictShowcaseCenter>;
    assets: DistrictShowcaseAssets;
    imageryProvider?: DistrictShowcaseLayerOptions['imageryProvider'];
    imageryLevel: number;
    imageryTileSubdivisions: number;
    elevatedTerrainProvider?: DistrictShowcaseLayerOptions['elevatedTerrainProvider'];
    elevatedTerrainLevel: number;
}

const DEFAULT_BOUNDS: DistrictShowcaseBounds = {
    west: 114.877478595,
    south: 29.395624614,
    east: 119.644266263,
    north: 34.655111865
};

const DEFAULT_CENTER: Required<DistrictShowcaseCenter> = {
    longitude: 117.234218,
    latitude: 31.814155,
    height: 500,
    label: '示范城市'
};

const DEFAULT_ASSETS: DistrictShowcaseAssets = {
    provinceImage: 'https://data.mars3d.cn/img/map/anhui.png',
    provinceGeoJson: 'https://data.mars3d.cn/file/geojson/areas/340000.json',
    cityGeoJson: 'https://data.mars3d.cn/file/geojson/areas/340000_full.json',
    wallTexture: 'https://data.mars3d.cn/img/textures/fence-top.png'
};

const DEFAULT_PART_VISIBILITY: Record<DistrictShowcasePart, boolean> = {
    baseMap: true,
    provinceWall: true,
    cityBoundaries: true,
    cityLabels: true,
    centerMarker: true,
    decorations: true
};

const DATA_SOURCE_NAME = 'wmcs-district-showcase';
const PANEL_STYLE_ID = 'wmcs-district-showcase-styles';
/** 影像顶面与统一基准高度之间的间隙，避免顶面和墙顶发生深度竞争。 */
const SURFACE_OFFSET = 1_200;
const OUTLINE_OFFSET = 260;
/** 侧壁分层线的高度比例，帮助用户从斜视角明确识别抬升高度。 */
const WALL_TIER_RATIOS = [0.28, 0.52, 0.76] as const;
/** 装饰环相对省域抬升高度的垂直偏移，保证环面浮在省界顶面之上。 */
const DECORATION_OFFSET = 420;
/** 装饰环半径相对省界最小外接圆的放大系数。 */
const DECORATION_RADIUS_SCALE = 1.05;
/** 中心扩散波的垂直偏移，需大于 SURFACE_OFFSET 否则会被省域顶面遮挡。 */
const WAVE_OFFSET = 380;
/** 扫描弧旋转一周的毫秒数。 */
const SWEEP_PERIOD = 24_000;
/** 外层虚线环反向旋转一周的毫秒数。 */
const DASH_PERIOD = 96_000;
/** 每度纬度对应的地面距离（米），用于按经纬度范围估算尺寸。 */
const METERS_PER_DEGREE = 111_319.49;

/** 装饰配色，统一使用低饱和青色系，避免装饰抢走行政区主体的视觉重心。 */
const DECORATION_COLORS = {
    base: Color.fromCssColorString('#63e8ff'),
    major: Color.fromCssColorString('#8df6ff'),
    highlight: Color.fromCssColorString('#d6fdff'),
    sweep: Color.fromCssColorString('#7ffaff'),
    label: Color.fromCssColorString('#eafcff')
};

// 刻度颜色预先定好实例，静态折线才能按颜色合并成少量绘制批次。
const TICK_COLORS = [
    DECORATION_COLORS.base.withAlpha(0.3),
    DECORATION_COLORS.major.withAlpha(0.66),
    DECORATION_COLORS.highlight.withAlpha(0.92)
] as const;

// 计算单个环向顶点时的临时对象，避免弧线逐帧刷新时产生大量短命对象。
const scratchPlanePoint = new Cartesian3();
const scratchWorldPoint = new Cartesian3();
const scratchCartographic = new Cartographic();

/**
 * 行政区突出展示图层。
 *
 * 使用 Cesium 原生 Entity/CustomDataSource 实现省域影像、边界墙、市界标签、
 * 中心扩散波与外围刻度装饰。GeoJSON 数据异步加载，DOM 标牌由 BasicPanelLayer
 * 承载；destroy 会完整释放实体、面板和未完成加载的结果。
 */
export class DistrictShowcaseLayer {
    private readonly viewer: Viewer;
    private readonly options: ResolvedOptions;
    private readonly dataSource = new CustomDataSource(DATA_SOURCE_NAME);
    private readonly panelLayer: BasicPanelLayer;
    private readonly elevatedImagerySurface?: ElevatedImagerySurface;
    private readonly entitiesByPart = new Map<DistrictShowcasePart, Entity[]>();
    private readonly partVisibility = { ...DEFAULT_PART_VISIBILITY };
    private loadingPromise?: Promise<void>;
    private loadGeneration = 0;
    /** 外围装饰环的半径（米），GeoJSON 加载完成后才能确定。 */
    private decorationRadius?: number;
    private animationEpoch = Date.now();
    private visible: boolean;
    private animationEnabled: boolean;
    private state: DistrictShowcaseLoadState = 'idle';
    private loadError?: Error;

    constructor(viewer: Viewer, options: DistrictShowcaseLayerOptions = {}) {
        if (viewer.isDestroyed()) throw new Error('[DistrictShowcaseLayer] Cannot attach to a destroyed Viewer.');
        this.viewer = viewer;
        this.options = resolveOptions(options);
        this.visible = options.show ?? true;
        this.animationEnabled = options.animationEnabled ?? true;
        this.dataSource.show = this.visible;
        void viewer.dataSources.add(this.dataSource);

        ensurePanelStyles(document);
        this.panelLayer = new BasicPanelLayer(viewer, { show: this.visible, zIndex: 1002 });
        if (this.options.imageryProvider) {
            this.elevatedImagerySurface = new ElevatedImagerySurface(viewer, {
                imageryProvider: this.options.imageryProvider,
                bounds: this.options.provinceBounds,
                height: this.options.height + SURFACE_OFFSET,
                level: this.options.imageryLevel,
                subdivisions: this.options.imageryTileSubdivisions,
                terrainProvider: this.options.elevatedTerrainProvider,
                terrainLevel: this.options.elevatedTerrainLevel,
                show: this.visible && this.partVisibility.baseMap
            });
        }
    }

    get show(): boolean { return this.visible; }
    set show(value: boolean) { this.setShow(value); }
    get loadState(): DistrictShowcaseLoadState { return this.state; }
    get error(): Error | undefined { return this.loadError; }
    get isAnimationEnabled(): boolean { return this.animationEnabled; }

    /**
     * 加载省、市 GeoJSON 并构建全部展示对象。重复调用会复用进行中的任务；
     * force=true 时重新请求数据并重建图层。
     */
    load(force = false): Promise<void> {
        this.assertAlive();
        if (!force && this.state === 'ready') return Promise.resolve();
        if (!force && this.loadingPromise) return this.loadingPromise;

        const generation = ++this.loadGeneration;
        this.state = 'loading';
        this.loadError = undefined;
        this.clearGraphics();
        this.addStaticGraphics();

        const task = this.loadGeoJsonGraphics(generation)
            .then(() => {
                if (generation !== this.loadGeneration || this.state === 'destroyed') return;
                this.state = 'ready';
                this.viewer.scene.requestRender();
            })
            .catch((error: unknown) => {
                if (generation !== this.loadGeneration || this.state === 'destroyed') return;
                this.state = 'error';
                this.loadError = normalizeError(error);
                throw this.loadError;
            })
            .finally(() => {
                if (this.loadingPromise === task) this.loadingPromise = undefined;
            });
        this.loadingPromise = task;
        return task;
    }

    /** 控制整个行政区图层显隐。 */
    setShow(show: boolean): void {
        this.assertAlive();
        this.visible = show;
        this.dataSource.show = show;
        this.elevatedImagerySurface?.setShow(show && this.partVisibility.baseMap);
        this.syncPanelVisibility();
        this.viewer.scene.requestRender();
    }

    /** 单独控制省域底图、边界、标签、中心标记或装饰层。 */
    setPartShow(part: DistrictShowcasePart, show: boolean): void {
        this.assertAlive();
        this.partVisibility[part] = show;
        for (const entity of this.entitiesByPart.get(part) ?? []) entity.show = show;
        if (part === 'baseMap') this.elevatedImagerySurface?.setShow(this.visible && show);
        if (part === 'centerMarker') this.syncPanelVisibility();
        this.viewer.scene.requestRender();
    }

    getPartShow(part: DistrictShowcasePart): boolean {
        return this.partVisibility[part];
    }

    /** 启停中心扩散波和外围半圆旋转。 */
    setAnimationEnabled(enabled: boolean): void {
        this.assertAlive();
        if (this.animationEnabled === enabled) return;
        this.animationEnabled = enabled;
        this.animationEpoch = Date.now();
        this.viewer.scene.requestRender();
    }

    /** 飞到当前行政区范围的观察视角。 */
    flyTo(duration = 1.2): Promise<boolean> {
        this.assertAlive();
        const { west, south, east, north } = this.options.provinceBounds;
        const longitude = (west + east) / 2;
        const latitude = (south + north) / 2;
        const surfaceTopHeight = this.options.height + SURFACE_OFFSET;
        const focus = Cartesian3.fromDegrees(longitude, latitude, surfaceTopHeight * 0.68);
        const boundsSphere = BoundingSphere.fromPoints([
            Cartesian3.fromDegrees(west, south, surfaceTopHeight),
            Cartesian3.fromDegrees(west, north, surfaceTopHeight),
            Cartesian3.fromDegrees(east, south, surfaceTopHeight),
            Cartesian3.fromDegrees(east, north, surfaceTopHeight),
            focus
        ]);
        // 外围装饰环比行政区本体更大，开启装饰时需要同步放大取景范围，
        // 否则罗盘环与方位标签会被裁到视口之外。
        const decorationRadius = this.partVisibility.decorations ? this.decorationRadius ?? 0 : 0;
        const sphereRadius = Math.max(boundsSphere.radius, decorationRadius * 1.08);
        const canvasAspect = this.viewer.canvas.clientWidth / Math.max(1, this.viewer.canvas.clientHeight);
        // 竖屏需要增加观察距离，确保东西向跨度较大的行政区仍能完整入镜。
        const portraitScale = canvasAspect < 1 ? Math.min(2.1, 1 / Math.max(0.48, canvasAspect)) : 1;
        // 以更近的斜视角取景，让百公里级立面在屏幕中保留可辨识的厚度。
        const range = Math.max(260_000, sphereRadius * 1.58 * portraitScale);
        return new Promise((resolve) => {
            // 围绕区域中心定位，斜俯视时行政区不会被推到视口之外。
            this.viewer.camera.flyToBoundingSphere(new BoundingSphere(focus, sphereRadius), {
                offset: new HeadingPitchRange(
                    CesiumMath.toRadians(348),
                    CesiumMath.toRadians(-42),
                    range
                ),
                duration,
                complete: () => resolve(true),
                cancel: () => resolve(false)
            });
        });
    }

    destroy(): void {
        if (this.state === 'destroyed') return;
        this.loadGeneration += 1;
        this.loadingPromise = undefined;
        this.panelLayer.destroy();
        this.elevatedImagerySurface?.destroy();
        if (!this.viewer.isDestroyed()) this.viewer.dataSources.remove(this.dataSource, true);
        this.entitiesByPart.clear();
        this.state = 'destroyed';
    }

    private async loadGeoJsonGraphics(generation: number): Promise<void> {
        const [provinceValue, cityValue] = await Promise.all([
            fetchJson(this.options.assets.provinceGeoJson),
            fetchJson(this.options.assets.cityGeoJson)
        ]);
        if (generation !== this.loadGeneration || this.state === 'destroyed') return;
        const provinceBody = this.addProvinceBody(provinceValue);
        // 装饰环尺寸由真实省界顶点推导，行政区切换后刻度环仍能贴合新区范围。
        this.addDecorations(provinceBody.outlineRadius);
        this.addCityBoundaries(cityValue);
        await this.elevatedImagerySurface?.load(provinceBody.polygons);
    }

    private addStaticGraphics(): void {
        this.addCenterMarker();
    }

    /**
     * 用同一份省界数据构建影像顶面、深色基座、青色立壁和双层高亮轮廓。
     * 顶面显式生成纹理坐标，确保矩形卫星影像只在行政区内部显示。
     * 返回省界顶点相对区域中心的最大水平距离，供外围装饰环确定尺寸。
     */
    private addProvinceBody(value: unknown): {
        outlineRadius: number;
        polygons: ElevatedImageryPolygon[];
    } {
        let surfaceIndex = 0;
        let wallIndex = 0;
        const outerRings: GeoJsonPosition[][] = [];
        const imageryPolygons: ElevatedImageryPolygon[] = [];
        for (const feature of toFeatures(value)) {
            for (const polygon of geometryPolygons(feature.geometry)) {
                const outerRing = polygon[0];
                if (!outerRing) continue;
                outerRings.push(outerRing);
                imageryPolygons.push(polygon.map((ring) => ring.map(
                    ([longitude, latitude]): [number, number] => [longitude, latitude]
                )));
                const topHierarchy = polygonHierarchy(polygon, this.options.height + SURFACE_OFFSET);
                const baseHierarchy = polygonHierarchy(polygon, 0);
                const textureCoordinates = polygonTextureCoordinates(polygon, this.options.provinceBounds);

                // 深色底面补足边缘缝隙，同时让抬升主体在浅色外围地图上更有重量感。
                this.addEntity('baseMap', new Entity({
                    id: `${DATA_SOURCE_NAME}-base-${surfaceIndex}`,
                    polygon: {
                        hierarchy: baseHierarchy,
                        perPositionHeight: true,
                        material: Color.fromCssColorString('#052f35').withAlpha(0.92)
                    }
                }));

                // 传入 imageryProvider 时，顶面由真实瓦片网格负责；单图材质仅作为兼容回退。
                if (!this.elevatedImagerySurface) {
                    this.addEntity('baseMap', new Entity({
                        id: `${DATA_SOURCE_NAME}-surface-${surfaceIndex++}`,
                        polygon: {
                            hierarchy: topHierarchy,
                            perPositionHeight: true,
                            textureCoordinates,
                            material: this.options.assets.provinceImage
                                ? imageMaterial(this.options.assets.provinceImage)
                                : Color.fromCssColorString('#244f4a')
                        }
                    }));
                }

                const closedOuterRing = closeRing(outerRing);
                const positions = closedOuterRing.map(([longitude, latitude]) => (
                    Cartesian3.fromDegrees(longitude, latitude)
                ));
                if (positions.length < 4) continue;

                const wallTopHeight = this.options.height + SURFACE_OFFSET;
                // 下段使用低亮度实体色，上段叠加渐变纹理，避免整面墙发光造成塑料感。
                const accentBaseHeight = this.options.height * 0.58;
                this.addEntity('provinceWall', new Entity({
                    id: `${DATA_SOURCE_NAME}-wall-body-${wallIndex}`,
                    wall: {
                        positions,
                        minimumHeights: positions.map(() => 0),
                        maximumHeights: positions.map(() => accentBaseHeight),
                        material: Color.fromCssColorString('#0b6670').withAlpha(0.98)
                    }
                }));
                this.addEntity('provinceWall', new Entity({
                    id: `${DATA_SOURCE_NAME}-wall-accent-${wallIndex}`,
                    wall: {
                        positions,
                        minimumHeights: positions.map(() => accentBaseHeight),
                        maximumHeights: positions.map(() => wallTopHeight),
                        // 上段使用与参考示例一致的 fence-top 青色纹理，形成向下渐隐的侧壁。
                        material: imageMaterial(
                            this.options.assets.wallTexture,
                            0.72,
                            new Cartesian2(Math.max(1, Math.round(positions.length / 8)), 1)
                        )
                    }
                }));

                // 用低宽度水平线标出侧壁高度层，确保影像抬升在远距离斜视时仍然可辨识。
                for (const [tierIndex, ratio] of WALL_TIER_RATIOS.entries()) {
                    const tierHeight = wallTopHeight * ratio;
                    this.addEntity('provinceWall', new Entity({
                        id: `${DATA_SOURCE_NAME}-wall-tier-${wallIndex}-${tierIndex}`,
                        polyline: {
                            positions: closedOuterRing.map(([longitude, latitude]) => (
                                Cartesian3.fromDegrees(longitude, latitude, tierHeight)
                            )),
                            width: tierIndex === WALL_TIER_RATIOS.length - 1 ? 2.2 : 1.4,
                            material: Color.fromCssColorString('#29bfc1').withAlpha(
                                tierIndex === WALL_TIER_RATIOS.length - 1 ? 0.72 : 0.38
                            )
                        }
                    }));
                }
                // 立面肋线连接基准面与影像顶面，让高度在低俯视角下仍有明确参照。
                const ribStep = Math.max(1, Math.floor((closedOuterRing.length - 1) / 12));
                for (let ribIndex = 0; ribIndex < closedOuterRing.length - 1; ribIndex += ribStep) {
                    const [longitude, latitude] = closedOuterRing[ribIndex]!;
                    this.addEntity('provinceWall', new Entity({
                        id: `${DATA_SOURCE_NAME}-wall-rib-${wallIndex}-${ribIndex}`,
                        polyline: {
                            positions: [
                                Cartesian3.fromDegrees(longitude, latitude, this.options.height * 0.04),
                                Cartesian3.fromDegrees(longitude, latitude, wallTopHeight)
                            ],
                            width: 2.2,
                            material: Color.fromCssColorString('#44d8d3').withAlpha(0.72)
                        }
                    }));
                }
                this.addEntity('provinceWall', new Entity({
                    id: `${DATA_SOURCE_NAME}-outline-glow-${wallIndex}`,
                    polyline: {
                        positions: closedOuterRing.map(([longitude, latitude]) => (
                            Cartesian3.fromDegrees(longitude, latitude, wallTopHeight + OUTLINE_OFFSET)
                        )),
                        width: 8,
                        material: Color.fromCssColorString('#00d9dc').withAlpha(0.18)
                    }
                }));
                this.addEntity('provinceWall', new Entity({
                    id: `${DATA_SOURCE_NAME}-outline-${wallIndex++}`,
                    polyline: {
                        positions: closedOuterRing.map(([longitude, latitude]) => (
                            Cartesian3.fromDegrees(longitude, latitude, wallTopHeight + OUTLINE_OFFSET + 20)
                        )),
                        width: 2.4,
                        material: Color.fromCssColorString('#19f0e5').withAlpha(0.96)
                    }
                }));
            }
        }
        const { longitude, latitude } = boundsCenter(this.options.provinceBounds);
        return {
            outlineRadius: Math.max(measureOutlineRadius(outerRings, longitude, latitude), 0),
            polygons: imageryPolygons
        };
    }

    private addCityBoundaries(value: unknown): void {
        let lineIndex = 0;
        let labelIndex = 0;
        for (const feature of toFeatures(value)) {
            const properties = feature.properties ?? {};
            const name = typeof properties.name === 'string' ? properties.name : '';
            const isFocused = name === this.options.center.label;
            const lineColor = isFocused
                ? Color.fromCssColorString('#a8ff45').withAlpha(0.96)
                : Color.WHITE.withAlpha(0.52);
            const rings = geometryRings(feature.geometry, false);
            for (const ring of rings) {
                const positions = closeRing(ring).map(([longitude, latitude]) => (
                    Cartesian3.fromDegrees(longitude, latitude, this.options.height + SURFACE_OFFSET + 100)
                ));
                if (positions.length < 3) continue;
                this.addEntity('cityBoundaries', new Entity({
                    id: `${DATA_SOURCE_NAME}-city-line-${lineIndex++}`,
                    name,
                    polyline: { positions, width: isFocused ? 3.2 : 1.35, material: lineColor }
                }));
            }

            if (!name) continue;
            const center = featureCenter(feature, rings);
            if (!center) continue;
            this.addEntity('cityLabels', new Entity({
                id: `${DATA_SOURCE_NAME}-city-label-${labelIndex++}`,
                name,
                position: Cartesian3.fromDegrees(center[0], center[1], this.options.height + SURFACE_OFFSET + 520),
                label: {
                    text: name,
                    font: '600 15px "Microsoft YaHei", sans-serif',
                    style: LabelStyle.FILL_AND_OUTLINE,
                    fillColor: isFocused ? Color.fromCssColorString('#efffd9') : Color.WHITE.withAlpha(0.88),
                    outlineColor: Color.fromCssColorString('#07191b').withAlpha(0.95),
                    outlineWidth: isFocused ? 4 : 3,
                    horizontalOrigin: HorizontalOrigin.CENTER,
                    verticalOrigin: VerticalOrigin.CENTER,
                    scaleByDistance: new NearFarScalar(350_000, 1, 4_000_000, 0.58),
                    distanceDisplayCondition: new DistanceDisplayCondition(0, 20_000_000),
                    disableDepthTestDistance: Number.POSITIVE_INFINITY
                }
            }));
        }
    }

    private addCenterMarker(): void {
        const { center, height } = this.options;
        const markerHeight = height + center.height;
        this.panelLayer.add(new BasicPanel({
            id: `${DATA_SOURCE_NAME}-center-panel`,
            position: [center.longitude, center.latitude, markerHeight],
            html: `<div class="wmcs-district-showcase__panel"><span>${escapeHtml(center.label)}</span></div>`,
            horizontalOrigin: HorizontalOrigin.LEFT,
            verticalOrigin: VerticalOrigin.CENTER,
            distanceDisplayCondition: { near: 0, far: 3_000_000 },
            scaleByDistance: { near: 20_000, nearValue: 1, far: 2_000_000, farValue: 0.55 }
        }));

        // 扩散波用局部平面圆形顶点绘制，半径沿环向一致，不会像贴图椭圆那样被拉扁。
        const waveFrame = new RingFrame(center.longitude, center.latitude, height + WAVE_OFFSET);
        const waveBaseRadius = Math.max(4_000, height * 0.2);
        for (let index = 0; index < 2; index += 1) {
            const phase = index / 2;
            const positions = new CallbackProperty(
                () => waveFrame.arc(this.waveRadius(waveBaseRadius, phase), 0, 360, 96),
                false
            );
            const color = new CallbackProperty(() => {
                const progress = this.waveProgress(phase);
                return DECORATION_COLORS.sweep.withAlpha(0.52 * (1 - progress));
            }, false);
            this.addEntity('centerMarker', new Entity({
                id: `${DATA_SOURCE_NAME}-center-wave-${index}`,
                polyline: {
                    positions,
                    width: 2.6,
                    material: new ColorMaterialProperty(color)
                }
            }));
        }
    }

    /**
     * 外围 HUD 装饰环。
     *
     * 所有元素都在区域中心的局部 ENU 平面上生成后再贴合椭球，因此环、刻度、扫描弧
     * 在任意纬度跨度下都保持正圆与等长刻度，不会出现贴图矩形被拉伸的变形；
     * 静态刻度由 Cesium 批处理合并绘制，逐帧刷新的只有虚线环与三条扫描弧。
     */
    private addDecorations(outlineRadius: number): void {
        const { height, provinceBounds } = this.options;
        const center = boundsCenter(provinceBounds);
        // 省界顶点可能全部落在包装器之外，此时退回按经纬度范围估算的半径。
        const measured = outlineRadius > 0 ? outlineRadius : boundsCircumRadius(provinceBounds);
        const frame = new RingFrame(center.longitude, center.latitude, height + DECORATION_OFFSET);
        const mainRadius = Math.max(measured * DECORATION_RADIUS_SCALE, 1_000);
        this.decorationRadius = mainRadius * 1.18;

        const dashRingRadius = mainRadius * 1.075;
        const labelRadius = mainRadius * 1.15;
        const degreesRingRadius = mainRadius * 1.075 + mainRadius * 0.045;

        // 内圈虚线：与主环构成双层环，提升装饰层次感。
        this.addDecorationLine('ring-inner', frame.dashArc(mainRadius * 0.9, 10, 6, 5), 1.4, DECORATION_COLORS.base.withAlpha(0.22));
        // 主环：刻度、扫描弧都以它作为基准。
        this.addDecorationLine('ring-main', frame.arc(mainRadius, 0, 360, 240), 1.8, DECORATION_COLORS.base.withAlpha(0.5));

        for (let degrees = 0; degrees < 360; degrees += 3) {
            const isCardinal = degrees % 90 === 0;
            const isMajor = degrees % 15 === 0;
            const length = isCardinal
                ? mainRadius * 0.06
                : isMajor ? mainRadius * 0.045 : mainRadius * 0.022;
            const width = isCardinal ? 2.6 : isMajor ? 1.7 : 1.1;
            const color = isCardinal ? TICK_COLORS[2] : isMajor ? TICK_COLORS[1] : TICK_COLORS[0];
            this.addDecorationLine(`tick-${degrees}`, frame.tick(mainRadius, length, degrees), width, color);
        }

        this.addDecorationLine(
            'ring-dash',
            new CallbackProperty(
                () => frame.dashArc(dashRingRadius, 3.2, 3.8, this.dashOffsetDegrees()),
                false
            ),
            2.6,
            DECORATION_COLORS.base.withAlpha(0.78)
        );

        this.addSweep(frame, mainRadius * 0.985);
        this.addCompassLabels(frame, labelRadius, degreesRingRadius);
    }

    /** 装饰线同时兼容静态顶点数组与逐帧刷新的动态顶点（虚线环、扫描弧）。 */
    private addDecorationLine(
        id: string,
        positions: Cartesian3[] | CallbackProperty,
        width: number,
        color: Color
    ): void {
        this.addEntity('decorations', new Entity({
            id: `${DATA_SOURCE_NAME}-${id}`,
            polyline: { positions, width, material: color }
        }));
    }

    /** 扫描弧：由渐弱的三段圆弧拼成“彗尾”效果，旋转方向为顺时针。 */
    private addSweep(frame: RingFrame, radius: number): void {
        const tail = new CallbackProperty(() => this.sweepArc(frame, radius, 108, 54, 27), false);
        const middle = new CallbackProperty(() => this.sweepArc(frame, radius, 54, 18, 18), false);
        const head = new CallbackProperty(() => this.sweepArc(frame, radius, 18, 0, 9), false);

        this.addEntity('decorations', new Entity({
            id: `${DATA_SOURCE_NAME}-sweep-tail`,
            polyline: { positions: tail, width: 2.2, material: DECORATION_COLORS.sweep.withAlpha(0.14) }
        }));
        this.addEntity('decorations', new Entity({
            id: `${DATA_SOURCE_NAME}-sweep-middle`,
            polyline: { positions: middle, width: 2.8, material: DECORATION_COLORS.sweep.withAlpha(0.38) }
        }));
        this.addEntity('decorations', new Entity({
            id: `${DATA_SOURCE_NAME}-sweep-head`,
            polyline: {
                positions: head,
                width: 3.6,
                material: new PolylineGlowMaterialProperty({
                    color: DECORATION_COLORS.sweep.withAlpha(0.95),
                    glowPower: 0.24,
                    taperPower: 0.7
                })
            }
        }));
    }

    /** 罗盘方位字与角度读数，用标签承载以保证任意视角下文字都不变形。 */
    private addCompassLabels(frame: RingFrame, labelRadius: number, degreesRadius: number): void {
        const cardinals = [
            { text: 'N', degrees: 0 },
            { text: 'E', degrees: 90 },
            { text: 'S', degrees: 180 },
            { text: 'W', degrees: 270 }
        ];
        for (const cardinal of cardinals) {
            this.addDecorationLabel(frame, cardinal.text, labelRadius, cardinal.degrees, 1.05);
        }

        for (const degrees of [90, 180, 270]) {
            this.addDecorationLabel(frame, degrees.toString().padStart(3, '0'), degreesRadius, degrees, 0.82);
        }
    }

    private addDecorationLabel(
        frame: RingFrame,
        text: string,
        radius: number,
        degrees: number,
        scale: number
    ): void {
        const radians = CesiumMath.toRadians(degrees);
        this.addEntity('decorations', new Entity({
            id: `${DATA_SOURCE_NAME}-hud-label-${text}`,
            position: frame.point(Math.sin(radians) * radius, Math.cos(radians) * radius),
            label: {
                text,
                font: `700 ${Math.round(17 * scale)}px "Microsoft YaHei", sans-serif`,
                style: LabelStyle.FILL_AND_OUTLINE,
                fillColor: DECORATION_COLORS.label.withAlpha(scale > 0.9 ? 0.95 : 0.72),
                outlineColor: Color.fromCssColorString('#04191f').withAlpha(0.9),
                outlineWidth: 3,
                horizontalOrigin: HorizontalOrigin.CENTER,
                verticalOrigin: VerticalOrigin.CENTER,
                scaleByDistance: new NearFarScalar(400_000, 1, 5_000_000, 0.62),
                distanceDisplayCondition: new DistanceDisplayCondition(0, 16_000_000),
                disableDepthTestDistance: Number.POSITIVE_INFINITY
            }
        }));
    }

    private addEntity(part: DistrictShowcasePart, entity: Entity): void {
        entity.show = this.partVisibility[part];
        this.dataSource.entities.add(entity);
        const entities = this.entitiesByPart.get(part) ?? [];
        entities.push(entity);
        this.entitiesByPart.set(part, entities);
    }

    private clearGraphics(): void {
        this.dataSource.entities.removeAll();
        this.entitiesByPart.clear();
        this.decorationRadius = undefined;
        this.elevatedImagerySurface?.clear();
        this.panelLayer.clear();
    }

    private syncPanelVisibility(): void {
        this.panelLayer.setShow(this.visible && this.partVisibility.centerMarker);
    }

    private waveProgress(phase: number): number {
        if (!this.animationEnabled) return phase || 0.5;
        return ((Date.now() - this.animationEpoch) / 1_800 + phase) % 1;
    }

    private waveRadius(baseRadius: number, phase: number): number {
        const progress = this.waveProgress(phase);
        return baseRadius * (0.5 + progress * 3.5);
    }

    /** 扫描弧当前朝向（以正北为 0°、顺时针增加）；暂停动画时停在一个固定方位。 */
    private sweepHeadDegrees(): number {
        if (!this.animationEnabled) return 46;
        return (((Date.now() - this.animationEpoch) % SWEEP_PERIOD) / SWEEP_PERIOD) * 360;
    }

    /** 外层虚线环的相位偏移，取负值实现与扫描弧相反的旋转方向。 */
    private dashOffsetDegrees(): number {
        if (!this.animationEnabled) return 0;
        return -(((Date.now() - this.animationEpoch) % DASH_PERIOD) / DASH_PERIOD) * 360;
    }

    private sweepArc(
        frame: RingFrame,
        radius: number,
        tailDegrees: number,
        leadDegrees: number,
        segments: number
    ): Cartesian3[] {
        const head = this.sweepHeadDegrees();
        return frame.arc(radius, head - tailDegrees, head - leadDegrees, segments);
    }

    private assertAlive(): void {
        if (this.state === 'destroyed') throw new Error('[DistrictShowcaseLayer] The layer has been destroyed.');
    }
}

function resolveOptions(options: DistrictShowcaseLayerOptions): ResolvedOptions {
    const height = options.height ?? 20_000;
    if (!Number.isFinite(height) || height < 0) {
        throw new RangeError('[DistrictShowcaseLayer] height must be a non-negative finite number.');
    }
    const provinceBounds = { ...DEFAULT_BOUNDS, ...options.provinceBounds };
    validateBounds(provinceBounds);
    const center = { ...DEFAULT_CENTER, ...options.center };
    validateCenter(center);
    const assets = { ...DEFAULT_ASSETS, ...options.assets };
    for (const [name, url] of Object.entries(assets)) {
        if (url !== undefined && typeof url !== 'string') {
            throw new TypeError(`[DistrictShowcaseLayer] assets.${name} must be a URL string or undefined.`);
        }
    }
    const imageryLevel = resolveNonNegativeInteger(options.imageryLevel, 6, 'imageryLevel');
    const imageryTileSubdivisions = resolveIntegerInRange(
        options.imageryTileSubdivisions,
        8,
        1,
        64,
        'imageryTileSubdivisions'
    );
    const elevatedTerrainLevel = resolveNonNegativeInteger(
        options.elevatedTerrainLevel,
        11,
        'elevatedTerrainLevel'
    );
    return {
        height,
        provinceBounds,
        center,
        assets,
        imageryProvider: options.imageryProvider,
        imageryLevel,
        imageryTileSubdivisions,
        elevatedTerrainProvider: options.elevatedTerrainProvider,
        elevatedTerrainLevel
    };
}

function resolveNonNegativeInteger(value: number | undefined, fallback: number, name: string): number {
    return resolveIntegerInRange(value, fallback, 0, Number.MAX_SAFE_INTEGER, name);
}

function resolveIntegerInRange(
    value: number | undefined,
    fallback: number,
    minimum: number,
    maximum: number,
    name: string
): number {
    const resolved = value ?? fallback;
    if (!Number.isInteger(resolved) || resolved < minimum || resolved > maximum) {
        throw new RangeError(`[DistrictShowcaseLayer] ${name} must be an integer between ${minimum} and ${maximum}.`);
    }
    return resolved;
}

/**
 * 装饰环使用的局部平面坐标系。
 *
 * 以区域中心为原点建立 ENU 坐标系，先在平面上生成正圆形的环、刻度与圆弧，
 * 再投影回椭球并按统一高度抬高。相比把方形贴图铺到经纬度矩形上的做法，
 * 环向半径处处一致，不会因经度收敛或矩形长宽比不同而被拉成椭圆。
 */
class RingFrame {
    private readonly frame: Matrix4;
    private readonly height: number;

    constructor(longitude: number, latitude: number, height: number) {
        this.height = height;
        this.frame = Transforms.eastNorthUpToFixedFrame(
            Cartesian3.fromDegrees(longitude, latitude, height),
            Ellipsoid.WGS84,
            new Matrix4()
        );
    }

    /** 局部平面坐标（东向、北向，单位米）转换为世界坐标。 */
    point(east: number, north: number): Cartesian3 {
        const world = Matrix4.multiplyByPoint(
            this.frame,
            Cartesian3.fromElements(east, north, 0, scratchPlanePoint),
            scratchWorldPoint
        );
        const cartographic = Cartographic.fromCartesian(world, Ellipsoid.WGS84, scratchCartographic);
        return Cartesian3.fromRadians(
            cartographic.longitude,
            cartographic.latitude,
            this.height,
            Ellipsoid.WGS84
        );
    }

    /** 生成圆弧顶点，角度以正北为 0°、顺时针为正。 */
    arc(radius: number, startDegrees: number, endDegrees: number, segments: number): Cartesian3[] {
        const count = Math.max(2, Math.round(segments));
        const points: Cartesian3[] = [];
        for (let index = 0; index <= count; index += 1) {
            const degrees = startDegrees + ((endDegrees - startDegrees) * index) / count;
            points.push(this.pointAt(radius, degrees));
        }
        return points;
    }

    /** 按虚实角度交替生成虚线圆弧，offsetDegrees 用于整体旋转动画。 */
    dashArc(radius: number, dashDegrees: number, gapDegrees: number, offsetDegrees = 0): Cartesian3[] {
        const step = dashDegrees + gapDegrees;
        const dashSegments = Math.max(2, Math.round(dashDegrees / 1.5));
        const points: Cartesian3[] = [];
        for (let start = 0; start < 360; start += step) {
            const dash = Math.min(dashDegrees, 360 - start);
            for (let index = 0; index <= dashSegments; index += 1) {
                points.push(this.pointAt(radius, offsetDegrees + start + (dash * index) / dashSegments));
            }
        }
        return points;
    }

    /** 从基准环沿径向往外绘制一根刻度线。 */
    tick(radius: number, length: number, degrees: number): Cartesian3[] {
        const points: Cartesian3[] = [];
        for (let index = 0; index <= 2; index += 1) {
            points.push(this.pointAt(radius + (length * index) / 2, degrees));
        }
        return points;
    }

    private pointAt(radius: number, degrees: number): Cartesian3 {
        const radians = CesiumMath.toRadians(degrees);
        return this.point(Math.sin(radians) * radius, Math.cos(radians) * radius);
    }
}

function boundsCenter(bounds: DistrictShowcaseBounds): { longitude: number; latitude: number } {
    return {
        longitude: (bounds.west + bounds.east) / 2,
        latitude: (bounds.south + bounds.north) / 2
    };
}

/** 按经纬度范围估算外接圆半径，作为省界顶点缺失时的兜底尺寸。 */
function boundsCircumRadius(bounds: DistrictShowcaseBounds): number {
    const { latitude } = boundsCenter(bounds);
    const halfWidth = ((bounds.east - bounds.west) / 2) * METERS_PER_DEGREE * Math.cos(CesiumMath.toRadians(latitude));
    const halfHeight = ((bounds.north - bounds.south) / 2) * METERS_PER_DEGREE;
    return Math.hypot(halfWidth, halfHeight);
}

/** 计算包住全部省界顶点的最小外接圆半径，作为外围装饰环的基准尺寸。 */
function measureOutlineRadius(rings: GeoJsonPosition[][], longitude: number, latitude: number): number {
    const origin = Cartesian3.fromDegrees(longitude, latitude);
    let radius = 0;
    for (const ring of rings) {
        for (const position of ring) {
            const distance = Cartesian3.distance(
                origin,
                Cartesian3.fromDegrees(position[0], position[1])
            );
            if (distance > radius) radius = distance;
        }
    }
    return radius;
}

function validateBounds(bounds: DistrictShowcaseBounds): void {
    if (![bounds.west, bounds.south, bounds.east, bounds.north].every(Number.isFinite)) {
        throw new TypeError('[DistrictShowcaseLayer] provinceBounds values must be finite.');
    }
    if (bounds.west < -180 || bounds.east > 180 || bounds.west >= bounds.east
        || bounds.south < -90 || bounds.north > 90 || bounds.south >= bounds.north) {
        throw new RangeError('[DistrictShowcaseLayer] provinceBounds is outside the valid longitude/latitude range.');
    }
}

function validateCenter(center: Required<DistrictShowcaseCenter>): void {
    if (!Number.isFinite(center.longitude) || center.longitude < -180 || center.longitude > 180) {
        throw new RangeError('[DistrictShowcaseLayer] center.longitude must be between -180 and 180.');
    }
    if (!Number.isFinite(center.latitude) || center.latitude < -90 || center.latitude > 90) {
        throw new RangeError('[DistrictShowcaseLayer] center.latitude must be between -90 and 90.');
    }
    if (!Number.isFinite(center.height)) {
        throw new TypeError('[DistrictShowcaseLayer] center.height must be finite.');
    }
    if (typeof center.label !== 'string') {
        throw new TypeError('[DistrictShowcaseLayer] center.label must be a string.');
    }
}

async function fetchJson(url: string): Promise<unknown> {
    const request = Resource.fetchJson({ url });
    if (!request) throw new Error(`[DistrictShowcaseLayer] Request was throttled: ${url}`);
    return request;
}

function toFeatures(value: unknown): GeoJsonFeature[] {
    if (!value || typeof value !== 'object') {
        throw new TypeError('[DistrictShowcaseLayer] Expected a GeoJSON object.');
    }
    const candidate = value as GeoJsonFeatureCollection & GeoJsonFeature;
    if (candidate.type === 'FeatureCollection' && Array.isArray(candidate.features)) return candidate.features;
    if (candidate.type === 'Feature') return [candidate];
    if (typeof candidate.type === 'string' && ('coordinates' in candidate || 'geometries' in candidate)) {
        return [{ type: 'Feature', properties: {}, geometry: candidate as unknown as GeoJsonGeometry }];
    }
    throw new TypeError('[DistrictShowcaseLayer] Unsupported GeoJSON root object.');
}

function geometryRings(geometry: GeoJsonGeometry | null | undefined, outerOnly: boolean): GeoJsonPosition[][] {
    if (!geometry) return [];
    if (geometry.type === 'Polygon') return polygonRings(geometry.coordinates, outerOnly);
    if (geometry.type === 'MultiPolygon' && Array.isArray(geometry.coordinates)) {
        return geometry.coordinates.flatMap((polygon) => polygonRings(polygon, outerOnly));
    }
    if (geometry.type === 'LineString') {
        const ring = normalizeRing(geometry.coordinates);
        return ring ? [ring] : [];
    }
    if (geometry.type === 'MultiLineString' && Array.isArray(geometry.coordinates)) {
        return geometry.coordinates.map(normalizeRing).filter((ring): ring is GeoJsonPosition[] => Boolean(ring));
    }
    if (geometry.type === 'GeometryCollection') {
        return (geometry.geometries ?? []).flatMap((item) => geometryRings(item, outerOnly));
    }
    return [];
}

/** 保留 Polygon/MultiPolygon 的环分组，避免多岛区域的孔洞与外环发生串联。 */
function geometryPolygons(geometry: GeoJsonGeometry | null | undefined): GeoJsonPosition[][][] {
    if (!geometry) return [];
    if (geometry.type === 'Polygon') {
        const polygon = polygonRings(geometry.coordinates, false);
        return polygon.length ? [polygon] : [];
    }
    if (geometry.type === 'MultiPolygon' && Array.isArray(geometry.coordinates)) {
        return geometry.coordinates
            .map((value) => polygonRings(value, false))
            .filter((polygon) => polygon.length > 0);
    }
    if (geometry.type === 'GeometryCollection') {
        return (geometry.geometries ?? []).flatMap(geometryPolygons);
    }
    return [];
}

function polygonHierarchy(rings: GeoJsonPosition[][], height: number): PolygonHierarchy {
    const [outerRing = [], ...holeRings] = rings;
    const toCartesian = (ring: GeoJsonPosition[]): Cartesian3[] => ring.map(([longitude, latitude]) => (
        Cartesian3.fromDegrees(longitude, latitude, height)
    ));
    return new PolygonHierarchy(
        toCartesian(outerRing),
        holeRings.map((ring) => new PolygonHierarchy(toCartesian(ring)))
    );
}

/** 将区域矩形影像映射到每个行政区顶面顶点，坐标原点位于纹理左下角。 */
function polygonTextureCoordinates(
    rings: GeoJsonPosition[][],
    bounds: DistrictShowcaseBounds
): PolygonHierarchy {
    const longitudeSpan = bounds.east - bounds.west;
    const latitudeSpan = bounds.north - bounds.south;
    const toTexturePosition = (ring: GeoJsonPosition[]): Cartesian2[] => ring.map(([longitude, latitude]) => (
        new Cartesian2(
            clamp01((longitude - bounds.west) / longitudeSpan),
            clamp01((latitude - bounds.south) / latitudeSpan)
        )
    ));
    const [outerRing = [], ...holeRings] = rings;
    return new PolygonHierarchy(
        toTexturePosition(outerRing) as unknown as Cartesian3[],
        holeRings.map((ring) => new PolygonHierarchy(toTexturePosition(ring) as unknown as Cartesian3[]))
    );
}

function clamp01(value: number): number {
    return Math.min(1, Math.max(0, value));
}

function polygonRings(value: unknown, outerOnly: boolean): GeoJsonPosition[][] {
    if (!Array.isArray(value)) return [];
    const values = outerOnly ? value.slice(0, 1) : value;
    return values.map(normalizeRing).filter((ring): ring is GeoJsonPosition[] => Boolean(ring));
}

function normalizeRing(value: unknown): GeoJsonPosition[] | undefined {
    if (!Array.isArray(value)) return undefined;
    const positions = value.filter((item): item is GeoJsonPosition => (
        Array.isArray(item)
        && item.length >= 2
        && Number.isFinite(item[0])
        && Number.isFinite(item[1])
    ));
    return positions.length >= 2 ? positions : undefined;
}

function closeRing(ring: GeoJsonPosition[]): GeoJsonPosition[] {
    if (!ring.length) return [];
    const first = ring[0]!;
    const last = ring[ring.length - 1]!;
    return first[0] === last[0] && first[1] === last[1] ? ring : [...ring, first];
}

function featureCenter(feature: GeoJsonFeature, rings: GeoJsonPosition[][]): [number, number] | undefined {
    const properties = feature.properties ?? {};
    for (const key of ['center', 'centroid']) {
        const value = properties[key];
        if (Array.isArray(value) && Number.isFinite(value[0]) && Number.isFinite(value[1])) {
            return [Number(value[0]), Number(value[1])];
        }
    }
    const positions = rings.flat();
    if (!positions.length) return undefined;
    let west = Infinity;
    let south = Infinity;
    let east = -Infinity;
    let north = -Infinity;
    for (const [longitude, latitude] of positions) {
        west = Math.min(west, longitude);
        south = Math.min(south, latitude);
        east = Math.max(east, longitude);
        north = Math.max(north, latitude);
    }
    return [(west + east) / 2, (south + north) / 2];
}

function imageMaterial(image: string, opacity = 1, repeat = new Cartesian2(1, 1)): ImageMaterialProperty {
    return new ImageMaterialProperty({
        image,
        repeat,
        color: Color.WHITE.withAlpha(opacity),
        transparent: opacity < 1
    });
}

function normalizeError(value: unknown): Error {
    if (value instanceof Error) return value;
    return new Error(`[DistrictShowcaseLayer] Failed to load resources: ${String(value)}`);
}

function escapeHtml(value: string): string {
    return value
        .replaceAll('&', '&amp;')
        .replaceAll('<', '&lt;')
        .replaceAll('>', '&gt;')
        .replaceAll('"', '&quot;')
        .replaceAll("'", '&#39;');
}

function ensurePanelStyles(documentRef: Document): void {
    if (documentRef.getElementById(PANEL_STYLE_ID)) return;
    const style = documentRef.createElement('style');
    style.id = PANEL_STYLE_ID;
    style.textContent = `.wmcs-district-showcase__panel{position:relative;min-width:92px;margin-left:18px;padding:8px 13px 8px 15px;border:1px solid rgb(91 232 242 / 65%);border-left:3px solid #5be8f2;color:#effdff;background:rgb(2 13 19 / 82%);box-shadow:0 0 18px rgb(0 238 255 / 24%);font:600 14px/1.2 "Microsoft YaHei",sans-serif;white-space:nowrap}.wmcs-district-showcase__panel::before{position:absolute;top:50%;right:100%;width:18px;border-top:1px solid #5be8f2;content:""}.wmcs-district-showcase__panel::after{position:absolute;top:50%;right:calc(100% + 18px);width:6px;height:6px;border:1px solid #fff;border-radius:50%;background:#12dce8;box-shadow:0 0 9px #00efff;content:"";transform:translate(50%,-50%)}`;
    documentRef.head.appendChild(style);
}
