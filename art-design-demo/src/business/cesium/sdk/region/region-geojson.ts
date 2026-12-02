import type { RegionPoint, RegionPolygon } from './region-layer';

export interface RegionGeoJsonGeometry {
    type: 'Polygon' | 'MultiPolygon';
    coordinates: number[][][] | number[][][][];
}

export interface RegionGeoJsonFeature {
    type: 'Feature';
    id?: string | number;
    properties?: Record<string, unknown> | null;
    geometry: RegionGeoJsonGeometry | null;
}

export interface RegionGeoJsonFeatureCollection {
    type: 'FeatureCollection';
    features: RegionGeoJsonFeature[];
}

export interface RegionGeoJsonOptions {
    /** 名称属性字段，默认 name。 */
    nameProperty?: string;
    /** 中心点属性字段，默认优先 centroid，其次 center。 */
    centerProperty?: string;
    /** ID 属性字段，默认优先 Feature.id，其次 adcode、id。 */
    idProperty?: string;
}

function toPoints(ring: number[][]): RegionPoint[] {
    const points = ring
        .filter(
            (coordinate) => coordinate.length >= 2 && Number.isFinite(coordinate[0]) && Number.isFinite(coordinate[1])
        )
        .map((coordinate) => ({
            longitude: coordinate[0] as number,
            latitude: coordinate[1] as number
        }));
    const first = points[0];
    const last = points[points.length - 1];
    if (first && last && first.longitude === last.longitude && first.latitude === last.latitude) points.pop();
    return points;
}

function readCenter(properties: Record<string, unknown>, property?: string): RegionPoint | undefined {
    const candidates = property ? [properties[property]] : [properties.centroid, properties.center];
    for (const candidate of candidates) {
        if (!Array.isArray(candidate) || !Number.isFinite(candidate[0]) || !Number.isFinite(candidate[1])) continue;
        return {
            longitude: candidate[0] as number,
            latitude: candidate[1] as number
        };
    }
    return undefined;
}

function signedArea(ring: number[][]): number {
    let area = 0;
    for (let index = 0; index < ring.length; index += 1) {
        const current = ring[index];
        const next = ring[(index + 1) % ring.length];
        if (!current || !next) continue;
        area += (current[0] ?? 0) * (next[1] ?? 0) - (next[0] ?? 0) * (current[1] ?? 0);
    }
    return Math.abs(area / 2);
}

/** 将 GeoJSON 行政区划转换为 RegionLayer 数据，完整保留 MultiPolygon 的所有分片。 */
export function geoJsonToRegions(
    collection: RegionGeoJsonFeatureCollection,
    options: RegionGeoJsonOptions = {}
): RegionPolygon[] {
    if (collection.type !== 'FeatureCollection' || !Array.isArray(collection.features)) {
        throw new TypeError('[RegionLayer] GeoJSON data must be a FeatureCollection.');
    }

    const result: RegionPolygon[] = [];
    collection.features.forEach((feature, featureIndex) => {
        if (!feature.geometry) return;
        const properties = { ...(feature.properties ?? {}) };
        const polygons =
            feature.geometry.type === 'Polygon'
                ? [feature.geometry.coordinates as number[][][]]
                : feature.geometry.type === 'MultiPolygon'
                  ? (feature.geometry.coordinates as number[][][][])
                  : [];
        if (polygons.length === 0) return;

        const idValue = feature.id ?? properties[options.idProperty ?? 'adcode'] ?? properties.id ?? featureIndex;
        const nameValue = properties[options.nameProperty ?? 'name'];
        const name = typeof nameValue === 'string' ? nameValue : undefined;
        const center = readCenter(properties, options.centerProperty);
        let labelPartIndex = 0;
        let largestArea = -1;
        polygons.forEach((polygon, polygonIndex) => {
            const area = signedArea(polygon[0] ?? []);
            if (area > largestArea) {
                largestArea = area;
                labelPartIndex = polygonIndex;
            }
        });

        polygons.forEach((polygon, polygonIndex) => {
            const positions = toPoints(polygon[0] ?? []);
            if (positions.length < 3) return;
            result.push({
                id: polygons.length === 1 ? String(idValue) : `${String(idValue)}-${polygonIndex}`,
                positions,
                holes: polygon
                    .slice(1)
                    .map(toPoints)
                    .filter((ring) => ring.length >= 3),
                properties,
                name: polygonIndex === labelPartIndex ? name : undefined,
                center: polygonIndex === labelPartIndex ? center : undefined
            });
        });
    });
    return result;
}
