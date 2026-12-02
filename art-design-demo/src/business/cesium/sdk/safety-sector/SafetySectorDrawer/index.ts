import * as Cesium from "cesium";
import { destinationCoordinate, pointFeature, type PointFeature } from "./geo";

// ================================================================
//  类型定义
// ================================================================

interface ScaleDegreeItem {
    distance: number;
    degree: number;
}

interface SafetySectorDrawerOptions {
    firingArea_tool?: string;
    scale_degree_rocket?: ScaleDegreeItem[];
    scale_degree_gaopao?: ScaleDegreeItem[];
    scale_km?: number[];
}

interface EllipsePositionOptions {
    slices?: number;
    semiMinorAxis: number;
    semiMajorAxis: number;
    rotation: number;
    center: Cesium.Cartesian3;
    granularity?: number;
}

interface RaiseToHeightOptions {
    ellipsoid: Cesium.Ellipsoid;
    height: number;
    extrudedHeight: number;
}

interface EllipseResult {
    positions: number[];
    positionsdown: number[];
    numPts: number;
    outerPositions?: number[];
}

interface CircleItem {
    color: Cesium.Color;
    kilometer: number;
    width: number;
}

interface DrawFiringCircleOption {
    longitude: number;
    latitude: number;
    altitude: number | string;
    id: string;
    safeCannonTraceList?: Array<{ targetX: number; elevationAngle: number }>;
    safeRocketTraceList?: Array<{ targetX: number; elevationAngle: number }>;
    code?: string;
}

// ================================================================
//  内联：EllipseGeometryLibraryEx —— 椭圆几何计算工具
// ================================================================

interface EllipseGeometryLibraryType {
    raisePositionsToHeight(
        positions: number[],
        options: RaiseToHeightOptions,
        extrude: boolean,
    ): Float64Array;
    computeEllipsePositions(
        options: EllipsePositionOptions,
        addEdgePositions: boolean,
    ): EllipseResult;
}

const EllipseGeometryLibraryEx: EllipseGeometryLibraryType = (function () {
    const EllipseGeometryLibrary: EllipseGeometryLibraryType = {} as EllipseGeometryLibraryType;

    function pointOnEllipsoid(
        theta: number,
        rotation: number,
        northVec: Cesium.Cartesian3,
        eastVec: Cesium.Cartesian3,
        aSqr: number,
        ab: number,
        bSqr: number,
        mag: number,
        unitPos: Cesium.Cartesian3,
        result: Cesium.Cartesian3,
    ): Cesium.Cartesian3 {
        const rotAxis = new Cesium.Cartesian3();
        const tempVec = new Cesium.Cartesian3();
        const unitQuat = new Cesium.Quaternion();
        const rotMtx = new Cesium.Matrix3();

        const azimuth = theta + rotation;

        Cesium.Cartesian3.multiplyByScalar(eastVec, Math.cos(azimuth), rotAxis);
        Cesium.Cartesian3.multiplyByScalar(northVec, Math.sin(azimuth), tempVec);
        Cesium.Cartesian3.add(rotAxis, tempVec, rotAxis);

        const cosThetaSquared = Math.cos(theta);
        const cosThetaSq = cosThetaSquared * cosThetaSquared;

        const sinThetaSquared = Math.sin(theta);
        const sinThetaSq = sinThetaSquared * sinThetaSquared;

        const radius =
            ab / Math.sqrt(bSqr * cosThetaSq + aSqr * sinThetaSq);
        const angle = radius / mag;

        Cesium.Quaternion.fromAxisAngle(rotAxis, angle, unitQuat);
        Cesium.Matrix3.fromQuaternion(unitQuat, rotMtx);

        Cesium.Matrix3.multiplyByVector(rotMtx, unitPos, result);
        Cesium.Cartesian3.normalize(result, result);
        Cesium.Cartesian3.multiplyByScalar(result, mag, result);
        return result;
    }

    EllipseGeometryLibrary.raisePositionsToHeight = function (
        positions: number[],
        options: RaiseToHeightOptions,
        extrude: boolean,
    ): Float64Array {
        const scratchCartesian1 = new Cesium.Cartesian3();
        const scratchCartesian2 = new Cesium.Cartesian3();

        const ellipsoid = options.ellipsoid;
        const height = options.height;
        const extrudedHeight = options.extrudedHeight;
        const size = extrude ? (positions.length / 3) * 2 : positions.length / 3;

        const finalPositions = new Float64Array(size * 3);

        const length = positions.length;
        const bottomOffset = extrude ? length : 0;
        for (let i = 0; i < length; i += 3) {
            const i1 = i + 1;
            const i2 = i + 2;

            const position = Cesium.Cartesian3.fromArray(
                positions,
                i,
                scratchCartesian1,
            );
            ellipsoid.scaleToGeodeticSurface(position, position);

            const extrudedPosition = Cesium.Cartesian3.clone(
                position,
                scratchCartesian2,
            );
            const normal = new Cesium.Cartesian3();
            ellipsoid.geodeticSurfaceNormal(position, normal);
            const scaledNormal = new Cesium.Cartesian3();
            Cesium.Cartesian3.multiplyByScalar(
                normal,
                height,
                scaledNormal,
            );
            Cesium.Cartesian3.add(position, scaledNormal, position);

            if (extrude) {
                Cesium.Cartesian3.multiplyByScalar(
                    normal,
                    extrudedHeight,
                    scaledNormal,
                );
                Cesium.Cartesian3.add(extrudedPosition, scaledNormal, extrudedPosition);

                finalPositions[i + bottomOffset] = extrudedPosition.x;
                finalPositions[i1 + bottomOffset] = extrudedPosition.y;
                finalPositions[i2 + bottomOffset] = extrudedPosition.z;
            }

            finalPositions[i] = position.x;
            finalPositions[i1] = position.y;
            finalPositions[i2] = position.z;
        }

        return finalPositions;
    };

    EllipseGeometryLibrary.computeEllipsePositions = function (
        options: EllipsePositionOptions,
        addEdgePositions: boolean,
    ): EllipseResult {
        const unitPosScratch = new Cesium.Cartesian3();
        const eastVecScratch = new Cesium.Cartesian3();
        const northVecScratch = new Cesium.Cartesian3();

        const scratchCartesian1 = new Cesium.Cartesian3();
        const scratchCartesian2 = new Cesium.Cartesian3();

        const semiMinorAxis = options.semiMinorAxis;
        const semiMajorAxis = options.semiMajorAxis;
        const rotation = options.rotation;
        const center = options.center;

        let granularity =
            options.granularity && typeof options.granularity === "number"
                ? options.granularity
                : Math.PI / 180.0;
        if (granularity > Math.PI / 12.0) {
            granularity = Math.PI / 12.0;
        }
        if (granularity < Math.PI / 1440.0) {
            granularity = Math.PI / 1440.0;
        }
        const aSqr = semiMinorAxis * semiMinorAxis;
        const bSqr = semiMajorAxis * semiMajorAxis;
        const ab = semiMajorAxis * semiMinorAxis;

        const mag = Cesium.Cartesian3.magnitude(center);

        const unitPos = Cesium.Cartesian3.normalize(center, unitPosScratch);
        let eastVec = Cesium.Cartesian3.cross(
            Cesium.Cartesian3.UNIT_Z,
            center,
            eastVecScratch,
        );
        eastVec = Cesium.Cartesian3.normalize(eastVec, eastVec);
        const northVec = Cesium.Cartesian3.cross(unitPos, eastVec, northVecScratch);

        let numPts = 1 + Math.ceil(Cesium.Math.PI_OVER_TWO / granularity);

        const deltaTheta = Cesium.Math.PI_OVER_TWO / (numPts - 1);
        let theta = Cesium.Math.PI_OVER_TWO - numPts * deltaTheta;
        if (theta < 0.0) {
            numPts -= Math.ceil(Math.abs(theta) / deltaTheta);
        }

        const positions: number[] = new Array((numPts + 1) * 3);
        const positionsdown: number[] = new Array((numPts + 1) * 3);

        let positionIndex = 0;
        let positionsdownIndex = 0;
        let position = scratchCartesian1;
        let reflectedPosition = scratchCartesian2;

        const outerPositionsLength = numPts * 4 * 3;
        let outerRightIndex = outerPositionsLength - 1;
        let outerLeftIndex = 0;
        const outerPositions: number[] | undefined = addEdgePositions
            ? new Array(outerPositionsLength)
            : undefined;

        let i: number;

        theta = Cesium.Math.PI_OVER_TWO;
        position = pointOnEllipsoid(
            theta,
            rotation,
            northVec,
            eastVec,
            aSqr,
            ab,
            bSqr,
            mag,
            unitPos,
            position,
        );
        positions[positionIndex++] = position.x;
        positions[positionIndex++] = position.y;
        positions[positionIndex++] = position.z;
        if (addEdgePositions && outerPositions) {
            outerPositions[outerRightIndex--] = position.z;
            outerPositions[outerRightIndex--] = position.y;
            outerPositions[outerRightIndex--] = position.x;
        }

        theta = Cesium.Math.PI_OVER_TWO - deltaTheta;
        for (i = 1; i < numPts + 1; ++i) {
            position = pointOnEllipsoid(
                theta,
                rotation,
                northVec,
                eastVec,
                aSqr,
                ab,
                bSqr,
                mag,
                unitPos,
                position,
            );
            reflectedPosition = pointOnEllipsoid(
                Math.PI - theta,
                rotation,
                northVec,
                eastVec,
                aSqr,
                ab,
                bSqr,
                mag,
                unitPos,
                reflectedPosition,
            );

            positionsdown[positionsdownIndex++] = position.x;
            positionsdown[positionsdownIndex++] = position.y;
            positionsdown[positionsdownIndex++] = position.z;

            positions[positionIndex++] = reflectedPosition.x;
            positions[positionIndex++] = reflectedPosition.y;
            positions[positionIndex++] = reflectedPosition.z;

            if (addEdgePositions && outerPositions) {
                outerPositions[outerRightIndex--] = position.z;
                outerPositions[outerRightIndex--] = position.y;
                outerPositions[outerRightIndex--] = position.x;
                outerPositions[outerLeftIndex++] = reflectedPosition.x;
                outerPositions[outerLeftIndex++] = reflectedPosition.y;
                outerPositions[outerLeftIndex++] = reflectedPosition.z;
            }

            theta = Cesium.Math.PI_OVER_TWO - (i + 1) * deltaTheta;
        }

        for (i = numPts; i > 1; --i) {
            theta = Cesium.Math.PI_OVER_TWO - (i - 1) * deltaTheta;

            position = pointOnEllipsoid(
                -theta,
                rotation,
                northVec,
                eastVec,
                aSqr,
                ab,
                bSqr,
                mag,
                unitPos,
                position,
            );
            reflectedPosition = pointOnEllipsoid(
                theta + Math.PI,
                rotation,
                northVec,
                eastVec,
                aSqr,
                ab,
                bSqr,
                mag,
                unitPos,
                reflectedPosition,
            );

            positionsdown[positionsdownIndex++] = position.x;
            positionsdown[positionsdownIndex++] = position.y;
            positionsdown[positionsdownIndex++] = position.z;

            positions[positionIndex++] = reflectedPosition.x;
            positions[positionIndex++] = reflectedPosition.y;
            positions[positionIndex++] = reflectedPosition.z;

            if (addEdgePositions && outerPositions) {
                outerPositions[outerRightIndex--] = position.z;
                outerPositions[outerRightIndex--] = position.y;
                outerPositions[outerRightIndex--] = position.x;
                outerPositions[outerLeftIndex++] = reflectedPosition.x;
                outerPositions[outerLeftIndex++] = reflectedPosition.y;
                outerPositions[outerLeftIndex++] = reflectedPosition.z;
            }
        }

        theta = Cesium.Math.PI_OVER_TWO;
        position = pointOnEllipsoid(
            -theta,
            rotation,
            northVec,
            eastVec,
            aSqr,
            ab,
            bSqr,
            mag,
            unitPos,
            position,
        );

        const r: EllipseResult = {
            positions,
            positionsdown,
            numPts,
        };
        positionsdown[positionsdownIndex++] = position.x;
        positionsdown[positionsdownIndex++] = position.y;
        positionsdown[positionsdownIndex++] = position.z;

        if (addEdgePositions && outerPositions) {
            outerPositions[outerRightIndex--] = position.z;
            outerPositions[outerRightIndex--] = position.y;
            outerPositions[outerRightIndex--] = position.x;
            r.outerPositions = outerPositions;
        }

        return r;
    };

    return EllipseGeometryLibrary;
})();

/**
 * 安全射界绘制器
 * 封装安全射界标尺/辅助线的绘制与清除，包括：
 * - 绘制标尺圆环/角度线 (drawFiringCircle)
 * - 一键绘制全部 (drawAll)
 * - 清除所有图层 (removeAll)
 */
class SafetySectorDrawer {
    viewer!: Cesium.Viewer;

    /** 武器类型，"火箭" 或 "高炮" */
    firingArea_tool!: string;

    /** 火箭弹道数据 */
    scale_degree_rocket!: ScaleDegreeItem[];

    /** 高炮弹道数据 */
    scale_degree_gaopao!: ScaleDegreeItem[];

    /** 公里刻度数组 */
    scale_km!: number[];

    /** 标尺圆环 Entity 列表 */
    firingAreaCircle_List!: Cesium.Entity[];

    /** 区域编号标签 Entity 列表 */
    firingAreaCode_List!: Cesium.Entity[];

    /** 矢量瓦片图层 */
    layerVector!: Cesium.ImageryLayer | null;

    /** 动态位置数据 */
    sportPosition!: unknown[];

    /** 动态位置临时数据 */
    sportPositionTemp!: unknown[];

    /** 动画定时器 */
    timer!: ReturnType<typeof setInterval> | null;

    /**
     * @param viewer - Cesium 视图实例
     * @param options - 配置选项
     */
    constructor(viewer: Cesium.Viewer, options: SafetySectorDrawerOptions = {}) {
        if (!viewer) {
            console.error("SafetySectorDrawer: viewer 不能为空");
            return;
        }

        this.viewer = viewer;

        // --- 武器类型 ---
        this.firingArea_tool = options.firingArea_tool || "火箭";

        // --- 弹道数据 ---
        this.scale_degree_rocket = options.scale_degree_rocket || [];
        this.scale_degree_gaopao = options.scale_degree_gaopao || [];

        // --- 刻度配置 ---
        this.scale_km = options.scale_km || [
            1000, 2000, 3000, 4000, 5000, 6000, 7000, 8000, 9000, 10000,
        ];

        // --- 内部状态 ---
        this.firingAreaCircle_List = [];
        this.firingAreaCode_List = [];
        this.layerVector = null;
        this.sportPosition = [];
        this.sportPositionTemp = [];
        this.timer = null;
    }

    // ================================================================
    //  公开方法
    // ================================================================

    /**
     * 一键绘制全部（安全射界标尺）
     * @param option - 站点信息 { longitude, latitude, altitude, code, ... }
     */
    drawAll(option: DrawFiringCircleOption): void {
        this.removeAll();
        if (option && option.code) {
            this.drawFiringCircle(option);
        }
    }

    /**
     * 移除所有绘制图层
     */
    removeAll(): void {
        // 移除标尺圆环/角度线
        if (this.firingAreaCircle_List.length) {
            for (let i = 0; i < this.firingAreaCircle_List.length; i++) {
                this.viewer.entities.remove(this.firingAreaCircle_List[i]!);
            }
            this.firingAreaCircle_List = [];
            this.sportPositionTemp = [];
            this.sportPosition = [];
            if (this.timer) {
                clearInterval(this.timer);
                this.timer = null;
            }
        }

        // 移除矢量瓦片图层
        if (this.layerVector) {
            this.viewer.imageryLayers.remove(this.layerVector);
            this.layerVector.show = false;
            this.layerVector = null;
        }

        // 移除区域编号标签
        if (this.firingAreaCode_List.length) {
            for (let i = 0; i < this.firingAreaCode_List.length; i++) {
                this.viewer.entities.remove(this.firingAreaCode_List[i]!);
            }
            this.firingAreaCode_List = [];
        }
    }

    // ================================================================
    //  绘制标尺圆环/角度线
    // ================================================================

    /**
     * 绘制安全射界标尺（圆环、角度线、刻度标签）
     * @param option - { longitude, latitude, altitude, id, safeCannonTraceList, safeRocketTraceList }
     */
    drawFiringCircle(option: DrawFiringCircleOption): void {
        const _firingAreaCircle_List: Cesium.Entity[] = [];
        const {
            longitude,
            latitude,
            altitude,
            id,
            safeCannonTraceList,
            safeRocketTraceList,
        } = option;
        const alt = Number(altitude);
        const color = Cesium.Color.fromBytes(255, 159, 0);
        const _kilometer: number[] = [1000];
        const _scale_km = this.scale_km;
        let _scale_degree: ScaleDegreeItem[] = [];

        // --- 根据武器类型准备弹道数据 ---
        if (this.firingArea_tool === "火箭") {
            this.scale_degree_rocket = [];
            if (safeRocketTraceList && safeRocketTraceList.length > 0) {
                safeRocketTraceList.forEach((ele) => {
                    this.scale_degree_rocket.push({
                        distance: ele.targetX,
                        degree: ele.elevationAngle,
                    });
                });
            }

            this.scale_degree_rocket.forEach((ele) => {
                _kilometer.push(ele.distance);
            });

            // 海拔高度补偿
            this._applyAltitudeCompensation(alt, this.scale_degree_rocket, "火箭");

            _scale_degree = this.scale_degree_rocket;
        } else {
            this.scale_degree_gaopao = [];
            if (safeCannonTraceList && safeCannonTraceList.length > 0) {
                safeCannonTraceList.forEach((ele) => {
                    this.scale_degree_gaopao.push({
                        distance: ele.targetX,
                        degree: ele.elevationAngle,
                    });
                });
            }

            this.scale_degree_gaopao.forEach((ele) => {
                _kilometer.push(ele.distance);
            });

            // 海拔高度补偿
            this._applyAltitudeCompensation(alt, this.scale_degree_gaopao, "高炮");

            _scale_degree = this.scale_degree_gaopao;
        }

        _kilometer.push(10000);

        // --- 宽度数组 ---
        const width: number[] = [2];
        _scale_degree.forEach(() => width.push(1));
        width.push(2);

        try {
            // --- 绘制同心圆 ---
            for (let i = 0; i < _kilometer.length; i++) {
                this._createCircle(
                    {
                        color,
                        kilometer: _kilometer[i]!,
                        width: width[i]!,
                    },
                    longitude,
                    latitude,
                    id + "quan" + i,
                    _firingAreaCircle_List,
                );
            }

        } catch (error) {
            console.log(error);

        }

        // --- 绘制公里刻度标签 ---
        for (let i = 0; i < _scale_km.length; i++) {
            const _k = _scale_km[i]! / 1000;
            const _coordinates = this._generatePoints(longitude, latitude, 90, _k);
            const _p = _coordinates.geometry.coordinates;

            _firingAreaCircle_List.push(
                this.viewer.entities.add({
                    id: id + "scale_km" + i,
                    show: true,
                    position: Cesium.Cartesian3.fromDegrees(_p[0]!, _p[1]!),
                    label: {
                        text: "I\n" + _k + "km",
                        font: "16px sans-serif",
                        showBackground: false,
                        fillColor: color,
                    } as Cesium.LabelGraphics.ConstructorOptions,
                }),
            );
        }

        // --- 绘制仰角度标签 ---
        _scale_degree.forEach((ele, i) => {
            const _k = ele.distance / 1000;
            const _coordinates = this._generatePoints(longitude, latitude, 0, _k);
            const _p = _coordinates.geometry.coordinates;
            _firingAreaCircle_List.push(
                this.viewer.entities.add({
                    id: id + "scale_degree" + i,
                    show: true,
                    position: Cesium.Cartesian3.fromDegrees(_p[0]!, _p[1]!),
                    label: {
                        text: ele.degree + "°",
                        font: "16px sans-serif",
                        showBackground: false,
                        fillColor: color,
                        pixelOffset: new Cesium.Cartesian2(20, 10),
                    } as Cesium.LabelGraphics.ConstructorOptions,
                }),
            );
        });

        // --- 绘制角度线和角度标签 (每5°) ---
        const _interval = 5;
        const anglePoints: PointFeature[] = [];

        for (let i = 0; i < 360 / _interval; i++) {
            const points = this._generatePoints(
                longitude,
                latitude,
                i * _interval,
                10,
            );
            anglePoints.push(points);
        }

        if (anglePoints) {
            for (let i = 0; i < anglePoints.length; i++) {
                const element = anglePoints[i]!.geometry.coordinates;

                _firingAreaCircle_List.push(
                    this.viewer.entities.add({
                        id: id + "xian" + i,
                        show: true,
                        polyline: {
                            positions: Cesium.Cartesian3.fromDegreesArray([
                                element[0]!,
                                element[1]!,
                                longitude,
                                latitude,
                            ]),
                            width: i % 6 === 0 ? 2 : 0.2,
                            material: color,
                        } as Cesium.PolylineGraphics.ConstructorOptions,
                    }),
                );

                _firingAreaCircle_List.push(
                    this.viewer.entities.add({
                        id: id + "du" + i,
                        show: true,
                        position: Cesium.Cartesian3.fromDegrees(element[0]!, element[1]!),
                        label: {
                            text: i * _interval + "°",
                            font: i % 9 === 0 ? "18px sans-serif" : "12px sans-serif",
                            showBackground: false,
                            fillColor: color,
                        } as Cesium.LabelGraphics.ConstructorOptions,
                    }),
                );
            }
        }

        this.firingAreaCircle_List = _firingAreaCircle_List;
    }

    // ================================================================
    //  内部工具方法
    // ================================================================

    /**
     * 生成围绕中心点的经纬度点
     * @private
     */
    _generatePoints(
        longitude: number,
        latitude: number,
        angle: number,
        distance: number,
    ): PointFeature {
        return pointFeature(destinationCoordinate(longitude, latitude, distance * 1000, angle));
    }

    /**
     * 绘制单个圆环（使用简化的球面几何，替代复杂的椭圆库）
     * @private
     */
    _createCircle(
        item: CircleItem,
        longitude: number,
        latitude: number,
        id: string,
        list: Cesium.Entity[],
    ): void {
        const { width, color, kilometer } = item;

        // 自适应分段：大圆用更多段，小圆用更少段
        const radiusKm = kilometer / 1000;
        const segments = Math.max(32, Math.min(120, Math.round(radiusKm * 12)));
        const positions: number[] = [];

        const lonRad = Cesium.Math.toRadians(longitude);
        const latRad = Cesium.Math.toRadians(latitude);
        const R = 6371; // 地球半径（km）
        const d = radiusKm;

        for (let i = 0; i <= segments; i++) {
            const bearing = Cesium.Math.toRadians((i / segments) * 360);
            const sinD = Math.sin(d / R);
            const cosD = Math.cos(d / R);
            const sinLat = Math.sin(latRad);
            const cosLat = Math.cos(latRad);
            const lat2 = Math.asin(
                sinLat * cosD + cosLat * sinD * Math.cos(bearing),
            );
            const lon2 =
                lonRad +
                Math.atan2(
                    Math.sin(bearing) * sinD * cosLat,
                    cosD - sinLat * Math.sin(lat2),
                );
            positions.push(Cesium.Math.toDegrees(lon2), Cesium.Math.toDegrees(lat2));
        }

        list.push(
            this.viewer.entities.add({
                id,
                show: true,
                polyline: {
                    positions: Cesium.Cartesian3.fromDegreesArray(positions),
                    width,
                    material: color,
                    clampToGround: false,
                } as Cesium.PolylineGraphics.ConstructorOptions,
            }),
        );
    }

    /**
     * 根据海拔高度对射程进行补偿
     * @private
     */
    _applyAltitudeCompensation(
        altitude: number,
        scaleList: ScaleDegreeItem[],
        type: string,
    ): void {
        let factor = 1.0;
        if (type === "火箭") {
            if (altitude > 2500) factor = 1.25;
            else if (altitude > 2000) factor = 1.2;
            else if (altitude > 1500) factor = 1.15;
            else if (altitude > 1000) factor = 1.1;
            else if (altitude > 500) factor = 1.05;
        } else {
            // 高炮
            if (altitude > 4000) factor = 1.4;
            else if (altitude > 3500) factor = 1.33;
            else if (altitude > 3000) factor = 1.28;
            else if (altitude > 2500) factor = 1.22;
            else if (altitude > 2000) factor = 1.17;
            else if (altitude > 1500) factor = 1.13;
            else if (altitude > 1000) factor = 1.08;
            else if (altitude > 500) factor = 1.04;
        }

        if (factor !== 1.0) {
            scaleList.forEach((ele) => {
                ele.distance = ele.distance * factor;
            });
        }
    }
}

export default SafetySectorDrawer;
