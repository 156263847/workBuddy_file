import * as Cesium from "cesium";
import {
    destinationCoordinate,
    pointFeature,
    polygonCentroid,
    type PointFeature
} from "./geo";

// ================================================================
//  类型定义
// ================================================================

/** 弹道数据项：距离 + 仰角 */
interface ScaleDegreeItem {
    distance: number;
    degree: number;
}

/** getSectorArea_3D 参数 */
interface SectorAreaParams {
    center: PointFeature;
    radius: number;
    steps: number;
    startElevation: number;
    endElevation: number;
    startBearing: number;
    endBearing: number;
}

/** 安全射界单项数据 */
interface FiringAreaDataItem {
    startAzimuth: number | string;
    endAzimuth: number | string;
    minElevation: number | string;
    maxElevation: number | string;
    areaCode?: string;
}

/** draw 方法的参数 */
interface DrawOption {
    longitude: number;
    latitude: number;
    code?: string;
    scale_degree: ScaleDegreeItem[];
    data: FiringAreaDataItem[];
}

/** FiringAreaDrawer 构造函数选项 */
interface FiringAreaDrawerOptions {
    VectorTileImageryProvider?: any;
}

interface PolygonFeature {
    type: "Feature";
    properties: { area_code?: string };
    geometry: { type: "Polygon"; coordinates: number[][][] };
}

interface PolygonFeatureCollection {
    type: "FeatureCollection";
    name: string;
    crs: { type: "name"; properties: { name: string } };
    features: PolygonFeature[];
}

/** 全局 CesiumVectorTile（由 script 标签注入） */
declare const CesiumVectorTile:
    | {
        VectorTileImageryProvider: any;
    }
    | undefined;

// ================================================================
//  内联：getSectorArea_3D —— 3D 扇形区域坐标生成
// ================================================================

/**
 * 根据安全射界参数生成扇形多边形坐标
 * @param params   - 扇形参数（中心、步数、起止方位角、起止仰角）
 * @param scaleDegree - 弹道数据表 [{distance, degree}]，用于插值射程
 * @returns GeoJSON 坐标数组 [[lng, lat], ...]
 */
export function getSectorArea_3D(
    params: SectorAreaParams,
    scaleDegree: ScaleDegreeItem[]
): number[][] {
    const coords: number[][] = [];

    /** 根据仰角度数查找/插值射程距离 */
    function interpolateDistance(
        degree: number,
        list: ScaleDegreeItem[]
    ): number {
        if (!list || list.length === 0) return params.radius;

        const match = list.find(function (item) {
            return item.degree === degree;
        });
        if (match) return match.distance;

        const sorted = list.slice().sort(function (a, b) {
            return b.degree - a.degree;
        });

        if (degree >= sorted[0]!.degree) return sorted[0]!.distance;
        if (degree <= sorted[sorted.length - 1]!.degree)
            return sorted[sorted.length - 1]!.distance;

        for (let i = 0; i < sorted.length - 1; i++) {
            const high = sorted[i]!;
            const low = sorted[i + 1]!;
            if (degree <= high.degree && degree >= low.degree) {
                const ratio = (degree - low.degree) / (high.degree - low.degree);
                return low.distance + ratio * (high.distance - low.distance);
            }
        }
        return sorted[sorted.length - 1]!.distance;
    }

    // 内弧（startElevation 对应的距离）
    const innerDist = interpolateDistance(params.startElevation, scaleDegree);
    const stepCount = params.steps;
    const bearingRange = params.endBearing - params.startBearing;
    for (let c = params.startBearing; c <= params.endBearing; c += bearingRange / stepCount) {
        coords.push(destinationCoordinate(
            params.center.geometry.coordinates[0],
            params.center.geometry.coordinates[1],
            innerDist,
            c
        ));
    }

    // 外弧（endElevation 对应的距离）
    const outerDist = interpolateDistance(params.endElevation, scaleDegree);
    for (let c2 = params.endBearing; c2 >= params.startBearing; c2 -= bearingRange / stepCount) {
        coords.push(destinationCoordinate(
            params.center.geometry.coordinates[0],
            params.center.geometry.coordinates[1],
            outerDist,
            c2
        ));
    }

    // 闭合
    coords.push(coords[0]!);
    return coords;
}

// ================================================================
//  FiringAreaDrawer 类
// ================================================================

/**
 * 安全射界扇形区域绘制器
 * 根据传入的安全射界数据，生成 GeoJSON 扇形多边形，
 * 并通过 VectorTileImageryProvider 渲染到 Cesium 地图上。
 */
class FiringAreaDrawer {
    viewer: Cesium.Viewer;
    VectorTileImageryProvider: any;
    layerVector: Cesium.ImageryLayer | null;
    areaCodeLabels: Cesium.Entity[];

    /**
     * @param viewer  - Cesium 视图实例
     * @param options - 配置选项
     */
    constructor(viewer: Cesium.Viewer, options: FiringAreaDrawerOptions = {}) {
        if (!viewer) {
            console.error("FiringAreaDrawer: viewer 不能为空");
        }

        this.viewer = viewer;

        // --- 外部依赖注入 ---
        this.VectorTileImageryProvider =
            options.VectorTileImageryProvider ??
            (typeof CesiumVectorTile !== "undefined"
                ? CesiumVectorTile!.VectorTileImageryProvider
                : null);

        // --- 内部状态 ---
        this.layerVector = null;
        this.areaCodeLabels = [];
    }

    // ================================================================
    //  公开方法
    // ================================================================

    /**
     * 绘制安全射界扇形区域
     */
    draw(option: DrawOption): void {
        // 先清除旧图层
        this.remove();

        if (!option?.data?.length) return;

        const _center = pointFeature([option.longitude, option.latitude]);
        const radius = 10000;
        const steps = 30;

        const _areaPolygon: PolygonFeatureCollection = {
            type: "FeatureCollection",
            name: "",
            crs: {
                type: "name",
                properties: { name: "urn:ogc:def:crs:OGC:1.3:CRS84" },
            },
            features: [],
        };

        for (let i = 0; i < option.data.length; i++) {
            const element = option.data[i]!;

            let _endBearing: number;
            if (Number(element.endAzimuth) < Number(element.startAzimuth)) {
                _endBearing = Number(element.endAzimuth) + 360;
            } else {
                _endBearing = Number(element.endAzimuth);
            }

            const _obj: SectorAreaParams = {
                center: _center,
                radius,
                steps,
                startElevation: Number(element.minElevation),
                endElevation: Number(element.maxElevation),
                startBearing: Number(element.startAzimuth),
                endBearing: _endBearing,
            };

            const _coordinates = getSectorArea_3D(_obj, option.scale_degree);

            _areaPolygon.features.push({
                type: "Feature",
                properties: {
                    area_code: element.areaCode,
                },
                geometry: {
                    type: "Polygon",
                    coordinates: [_coordinates],
                },
            });
        }

        // --- 渲染矢量瓦片图层 ---
        if (this.VectorTileImageryProvider && this.viewer.imageryLayers) {
            const _config = {
                source: _areaPolygon,
                zIndex: 99999,
                minimumLevel: 1,
                defaultStyle: {
                    lineWidth: 0.5,
                    outlineColor: "rgba(76,175,80,0.9)",
                    fillColor: Cesium.Color.fromBytes(76, 175, 80, 150),
                    fill: true,
                    tileCacheSize: 0,
                },
            };
            const currentLayer = new this.VectorTileImageryProvider(_config);
            this.layerVector =
                this.viewer.imageryLayers.addImageryProvider(currentLayer);
        }

        // --- 绘制区域编号标签 ---
        this.areaCodeLabels = [];
        _areaPolygon.features.forEach((feature, i) => {
            if (feature?.geometry) {
                const center = polygonCentroid(feature.geometry.coordinates[0]!);
                const _position = Cesium.Cartesian3.fromDegrees(
                    center[0],
                    center[1],
                );

                this.areaCodeLabels.push(
                    this.viewer.entities.add({
                        id: (option.code || "area") + "_code_" + i,
                        position: _position,
                        label: {
                            text: feature.properties.area_code,
                            font: "17px sans-serif",
                            style: Cesium.LabelStyle.FILL_AND_OUTLINE,
                            outlineWidth: 0,
                            showBackground: false,
                            fillColor: Cesium.Color.fromBytes(67, 110, 238),
                        } as Cesium.LabelGraphics.ConstructorOptions,
                    }),
                );
            }
        });
    }

    /**
     * 移除扇形区域图层和编号标签
     */
    remove(): void {
        // 移除矢量瓦片图层
        if (this.layerVector) {
            this.viewer.imageryLayers.remove(this.layerVector);
            this.layerVector = null;
        }

        // 移除区域编号标签
        if (this.areaCodeLabels.length) {
            for (let i = 0; i < this.areaCodeLabels.length; i++) {
                this.viewer.entities.remove(this.areaCodeLabels[i]!);
            }
            this.areaCodeLabels = [];
        }
    }
}

export default FiringAreaDrawer;
