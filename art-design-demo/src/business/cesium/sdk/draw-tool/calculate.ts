/**
 * draw-tool 几何计算工具。
 *
 * 提供距离（Haversine）、线中心、球面多边形面积与质心计算，
 * 供 DrawTool 的测距/测面使用。
 */
import { Cartesian3, Cartographic, Math as CesiumMath } from 'cesium';

/** 计算两点间的球面距离，单位：公里。 */
export function getDistance(start: Cartesian3, end: Cartesian3): number {
    const startCartographic = Cartographic.fromCartesian(start);
    const endCartographic = Cartographic.fromCartesian(end);

    const startLon = CesiumMath.toDegrees(startCartographic.longitude);
    const startLat = CesiumMath.toDegrees(startCartographic.latitude);
    const endLon = CesiumMath.toDegrees(endCartographic.longitude);
    const endLat = CesiumMath.toDegrees(endCartographic.latitude);

    // Haversine 公式。
    const earthRadiusKm = 6371;
    const dLat = ((endLat - startLat) * Math.PI) / 180;
    const dLon = ((endLon - startLon) * Math.PI) / 180;
    const a =
        Math.sin(dLat / 2) * Math.sin(dLat / 2) +
        Math.cos((startLat * Math.PI) / 180) *
        Math.cos((endLat * Math.PI) / 180) *
        Math.sin(dLon / 2) *
        Math.sin(dLon / 2);
    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    return earthRadiusKm * c;
}

/** 计算折线总长度，单位：公里。 */
export function calculateDistance(positions: Cartesian3[]): number {
    let totalDistance = 0;
    for (let i = 0; i < positions.length - 1; i += 1) {
        totalDistance += getDistance(positions[i]!, positions[i + 1]!);
    }
    return totalDistance;
}

/** 计算线段中点（笛卡尔坐标线性中点）。 */
export function calculateLineCenter(start: Cartesian3, end: Cartesian3): Cartesian3 {
    return new Cartesian3(
        (start.x + end.x) / 2,
        (start.y + end.y) / 2,
        (start.z + end.z) / 2
    );
}

/** 计算球面多边形面积（近似），单位：平方公里。 */
export function calculateArea(positions: Cartesian3[]): number {
    const points = positions.map((pos) => {
        const cartographic = Cartographic.fromCartesian(pos);
        return {
            longitude: CesiumMath.toDegrees(cartographic.longitude),
            latitude: CesiumMath.toDegrees(cartographic.latitude)
        };
    });

    let area = 0;
    for (let i = 0; i < points.length; i += 1) {
        const j = (i + 1) % points.length;
        area += points[i]!.longitude * points[j]!.latitude;
        area -= points[j]!.longitude * points[i]!.latitude;
    }

    const first = points[0]!;
    return (
        (Math.abs(area) *
            111.32 *
            111.32 *
            Math.cos((first.latitude * Math.PI) / 180)) /
        2
    );
}

/** 计算多边形质心并投影回地球表面。 */
export function calculatePolygonCenter(positions: Cartesian3[]): Cartesian3 {
    let sumX = 0;
    let sumY = 0;
    let sumZ = 0;
    positions.forEach((pos) => {
        sumX += pos.x;
        sumY += pos.y;
        sumZ += pos.z;
    });

    const center = new Cartesian3(
        sumX / positions.length,
        sumY / positions.length,
        sumZ / positions.length
    );
    const cartographic = Cartographic.fromCartesian(center);
    return Cartesian3.fromRadians(
        cartographic.longitude,
        cartographic.latitude,
        cartographic.height
    );
}
