import type {
    SafetySector,
    SafetySectorData,
    SafetySectorDataInput,
    SafetySectorInput,
    SafetySectorTracePoint,
    SafetySectorTracePointInput
} from './types';

function toFiniteNumber(value: number | string | undefined, field: string, fallback?: number): number {
    if ((value === undefined || value === '') && fallback !== undefined) return fallback;
    const result = Number(value);
    if (!Number.isFinite(result)) {
        throw new TypeError(`[SafetySectorLayer] ${field} must be a finite number.`);
    }
    return result;
}

function normalizeLongitude(value: number): number {
    return ((value + 180) % 360 + 360) % 360 - 180;
}

function normalizeAzimuth(value: number): number {
    return ((value % 360) + 360) % 360;
}

function normalizeTrace(
    source: SafetySectorTracePointInput[] | undefined,
    field: string
): SafetySectorTracePoint[] {
    const points = (source ?? []).map((item, index) => ({
        distance: toFiniteNumber(item.targetX, `${field}[${index}].targetX`),
        elevation: toFiniteNumber(item.elevationAngle, `${field}[${index}].elevationAngle`)
    }));

    for (const point of points) {
        if (point.distance < 0) {
            throw new RangeError(`[SafetySectorLayer] ${field}.targetX cannot be negative.`);
        }
    }

    // 插值需要仰角有序；同一仰角保留最后一条数据，避免零长度区间。
    const byElevation = new Map<number, SafetySectorTracePoint>();
    points.forEach((point) => byElevation.set(point.elevation, point));
    return Array.from(byElevation.values()).sort((left, right) => left.elevation - right.elevation);
}

function normalizeSector(item: SafetySectorInput, index: number): SafetySector {
    const minElevation = toFiniteNumber(item.minElevation, `sectors[${index}].minElevation`);
    const maxElevation = toFiniteNumber(item.maxElevation, `sectors[${index}].maxElevation`);
    const rawStartAzimuth = toFiniteNumber(item.startAzimuth, `sectors[${index}].startAzimuth`);
    const rawEndAzimuth = toFiniteNumber(item.endAzimuth, `sectors[${index}].endAzimuth`);
    const startAzimuth = normalizeAzimuth(rawStartAzimuth);
    let endAzimuth = normalizeAzimuth(rawEndAzimuth);
    // 0→360、10→370 等输入表示全圆，不能在归一化后误判为零宽区域。
    if (endAzimuth === startAzimuth && rawEndAzimuth !== rawStartAzimuth) {
        endAzimuth = startAzimuth + 360;
    }
    return {
        id: String(item.id ?? item.areaCode ?? `sector-${index}`),
        areaCode: item.areaCode,
        code: item.code,
        tool: item.tool,
        minElevation: Math.min(minElevation, maxElevation),
        maxElevation: Math.max(minElevation, maxElevation),
        startAzimuth,
        endAzimuth
    };
}

/**
 * 将接口返回的字符串/数字混合数据转换为稳定的图层数据模型。
 * 此函数不依赖 Cesium，可单独用于接口适配和单元测试。
 */
export function normalizeSafetySectorData(input: SafetySectorDataInput): SafetySectorData {
    const longitude = toFiniteNumber(input.center.longitude, 'center.longitude');
    const latitude = toFiniteNumber(input.center.latitude, 'center.latitude');
    if (latitude < -90 || latitude > 90) {
        throw new RangeError('[SafetySectorLayer] center.latitude must be between -90 and 90.');
    }

    return {
        center: {
            longitude: normalizeLongitude(longitude),
            latitude,
            altitude: toFiniteNumber(input.center.altitude, 'center.altitude', 0),
            code: input.center.code
        },
        equipmentType: input.equipmentType?.trim() || '',
        sectors: (input.sectors ?? []).map(normalizeSector),
        cannonTrace: normalizeTrace(input.cannonTrace, 'cannonTrace'),
        rocketTrace: normalizeTrace(input.rocketTrace, 'rocketTrace')
    };
}

/** 根据当前装备类型选择对应弹道数据。 */
export function selectSafetySectorTrace(data: SafetySectorData): SafetySectorTracePoint[] {
    return data.equipmentType.includes('火箭') ? data.rocketTrace : data.cannonTrace;
}

/**
 * 按仰角线性插值得到水平射程；超出弹道数据范围时使用最邻近端点。
 * 没有弹道数据时返回 fallbackDistance。
 */
export function interpolateSafetySectorDistance(
    trace: SafetySectorTracePoint[],
    elevation: number,
    fallbackDistance: number
): number {
    if (trace.length === 0) return fallbackDistance;
    if (trace.length === 1) return trace[0]!.distance;
    if (elevation <= trace[0]!.elevation) return trace[0]!.distance;
    if (elevation >= trace[trace.length - 1]!.elevation) return trace[trace.length - 1]!.distance;

    for (let index = 1; index < trace.length; index += 1) {
        const right = trace[index]!;
        if (elevation > right.elevation) continue;
        const left = trace[index - 1]!;
        const ratio = (elevation - left.elevation) / (right.elevation - left.elevation);
        return left.distance + (right.distance - left.distance) * ratio;
    }
    return fallbackDistance;
}
