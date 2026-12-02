const EARTH_RADIUS_METERS = 6_371_008.8;

export interface PointFeature {
    type: 'Feature';
    properties: Record<string, unknown>;
    geometry: { type: 'Point'; coordinates: [number, number] };
}

/** 使用球面正算计算目标点，方位角以正北为 0°、顺时针递增。 */
export function destinationCoordinate(
    longitude: number,
    latitude: number,
    distanceMeters: number,
    bearingDegrees: number
): [number, number] {
    const angularDistance = distanceMeters / EARTH_RADIUS_METERS;
    const bearing = bearingDegrees * Math.PI / 180;
    const latitudeRadians = latitude * Math.PI / 180;
    const longitudeRadians = longitude * Math.PI / 180;
    const targetLatitude = Math.asin(
        Math.sin(latitudeRadians) * Math.cos(angularDistance)
        + Math.cos(latitudeRadians) * Math.sin(angularDistance) * Math.cos(bearing)
    );
    const targetLongitude = longitudeRadians + Math.atan2(
        Math.sin(bearing) * Math.sin(angularDistance) * Math.cos(latitudeRadians),
        Math.cos(angularDistance) - Math.sin(latitudeRadians) * Math.sin(targetLatitude)
    );
    return [targetLongitude * 180 / Math.PI, targetLatitude * 180 / Math.PI];
}

export function pointFeature(coordinates: [number, number]): PointFeature {
    return {
        type: 'Feature',
        properties: {},
        geometry: { type: 'Point', coordinates }
    };
}

/** 多边形质心；退化多边形回退到顶点平均值。 */
export function polygonCentroid(coordinates: number[][]): [number, number] {
    let twiceArea = 0;
    let longitudeSum = 0;
    let latitudeSum = 0;
    for (let index = 0; index < coordinates.length - 1; index += 1) {
        const current = coordinates[index]!;
        const next = coordinates[index + 1]!;
        const cross = current[0]! * next[1]! - next[0]! * current[1]!;
        twiceArea += cross;
        longitudeSum += (current[0]! + next[0]!) * cross;
        latitudeSum += (current[1]! + next[1]!) * cross;
    }
    if (Math.abs(twiceArea) > Number.EPSILON) {
        return [longitudeSum / (3 * twiceArea), latitudeSum / (3 * twiceArea)];
    }
    const points = coordinates.length > 1 ? coordinates.slice(0, -1) : coordinates;
    return [
        points.reduce((sum, point) => sum + point[0]!, 0) / Math.max(1, points.length),
        points.reduce((sum, point) => sum + point[1]!, 0) / Math.max(1, points.length)
    ];
}
