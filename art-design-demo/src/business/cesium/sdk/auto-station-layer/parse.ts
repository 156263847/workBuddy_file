import type { AutoStationPoint } from './types';

/** 接口返回的自动站原始记录（字段名可配置）。 */
export interface AutoStationRecord {
    [field: string]: unknown;
}

/** 解析接口数据时使用的字段与缺测配置。 */
export interface AutoStationParseOptions {
    /** 经度字段名，默认 Lon。 */
    lonField?: string;
    /** 纬度字段名，默认 Lat。 */
    latField?: string;
    /** 站点名字段名，默认 Station_Name。 */
    nameField?: string;
    /** 要素数值字段名，默认 PRE_1h（1 小时降水量，降雨只是其中一个要素）。 */
    valueField?: string;
    /** 视为缺测的原始值，命中即跳过该站点。 */
    noDataValues?: readonly unknown[];
    /** 小于等于该数值视为无有效值（不显示），默认 0。 */
    minValue?: number;
}

/** 接口响应：data 为 JSON 字符串（记录数组）或记录数组本身。 */
export interface AutoStationApiResponse {
    status?: number;
    data?: unknown;
}

const DEFAULT_NO_DATA_VALUES: readonly unknown[] = [
    999999, '999999', 999998, '999998', -9999, '-9999', -9998, '-9998', '', null, undefined
];

function toFinite(value: unknown): number | null {
    if (typeof value === 'number') return Number.isFinite(value) ? value : null;
    if (typeof value === 'string' && value.trim() === '') return null;
    const numeric = Number(value);
    return Number.isFinite(numeric) ? numeric : null;
}

function isNoData(value: unknown, noDataValues: readonly unknown[]): boolean {
    return noDataValues.includes(value);
}

/**
 * 将接口站点记录转换为自动站图层数据。
 *
 * 接口字段为字符串（如 "0.3"、"115.8592"），这里统一转成数字，
 * 并过滤缺测值（999999 等）与小于等于 minValue 的记录。
 */
export function stationsFromRecords(records: AutoStationRecord[], options: AutoStationParseOptions = {}): AutoStationPoint[] {
    const lonField = options.lonField ?? 'Lon';
    const latField = options.latField ?? 'Lat';
    const nameField = options.nameField ?? 'Station_Name';
    const valueField = options.valueField ?? 'PRE_1h';
    const noDataValues = options.noDataValues ?? DEFAULT_NO_DATA_VALUES;
    const minValue = options.minValue ?? 0;
    const points: AutoStationPoint[] = [];

    for (const record of records) {
        if (!record || typeof record !== 'object') continue;

        const rawValue = record[valueField];
        if (isNoData(rawValue, noDataValues)) continue;
        const value = toFinite(rawValue);
        if (value === null || value <= minValue) continue;

        const longitude = toFinite(record[lonField]);
        const latitude = toFinite(record[latField]);
        if (longitude === null || latitude === null) continue;

        const name = record[nameField] == null ? '' : String(record[nameField]);
        points.push({ longitude, latitude, value, name });
    }

    return points;
}

/**
 * 解析接口响应为自动站图层数据。
 *
 * 兼容 data 为 JSON 字符串、记录数组，或嵌套 `{ data: [...] }` 的常见形态。
 */
export function parseAutoStationResponse(response: AutoStationApiResponse, options: AutoStationParseOptions = {}): AutoStationPoint[] {
    const data = response?.data;
    let records: AutoStationRecord[];

    if (typeof data === 'string') {
        try {
            const parsed = JSON.parse(data) as unknown;
            console.log(parsed);
            records = Array.isArray(parsed) ? (parsed as AutoStationRecord[]) : [];
        } catch {
            records = [];
        }
    } else if (Array.isArray(data)) {
        records = data as AutoStationRecord[];
    } else if (data && typeof data === 'object' && Array.isArray((data as AutoStationApiResponse).data)) {
        records = (data as AutoStationApiResponse).data as AutoStationRecord[];
    } else {
        records = [];
    }

    return stationsFromRecords(records, options);
}
