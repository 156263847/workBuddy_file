/**
 * utils — 包内共享工具：颜色解析、选项校验与经纬度夹取。
 *
 * 仅供包内模块使用，不通过根 index.ts 对外导出。
 * 各功能目录原先各自维护一份相同实现（grid/grid3d/ground-grid/
 * grid-imagery-provider/grid-instance 各一份），现统一收敛到此处。
 */
import { Color } from 'cesium';

/** 经纬度索引容差（避免浮点误差把 ±180 边界算错格）。 */
export const INDEX_EPSILON = 1e-10;

/** 解析 CSS 色值或 Cesium Color，解析失败抛 TypeError。 */
export function resolveColor(
    value: string | Color,
    propertyName = 'color',
    scope = 'wmcs-cesium'
): Color {
    const resolved =
        typeof value === 'string'
            ? (Color.fromCssColorString(value) as Color | undefined)
            : Color.clone(value);
    if (!resolved) {
        throw new TypeError(
            `[${scope}] Invalid ${propertyName}: "${String(value)}".`
        );
    }
    return resolved;
}

/**
 * 校验九级网格级别模式（'auto' 或 min~9 的整数）。
 * min 默认 1；0 级仅参与编码前展示（grid-instance）时传 0。
 */
export function validateGridLevelMode(
    level: 'auto' | number,
    scope = 'wmcs-cesium',
    min = 1
): 'auto' | number {
    if (level === 'auto') return level;
    if (!Number.isInteger(level) || level < min || level > 9) {
        throw new RangeError(
            `[${scope}] Grid level must be "auto" or an integer from ${min} to 9: ${level}.`
        );
    }
    return level;
}

/**
 * 校验选中模式：'single'（单选，新选中替换旧选中）
 * 或 'multiple'（多选，点选切换、可累加多个元素）。
 */
export function validateSelectionMode(
    mode: 'single' | 'multiple',
    scope = 'wmcs-cesium',
    propertyName = 'selectionMode'
): 'single' | 'multiple' {
    if (mode !== 'single' && mode !== 'multiple') {
        throw new RangeError(
            `[${scope}] Invalid ${propertyName}: "${String(mode)}". Expected "single" or "multiple".`
        );
    }
    return mode;
}

/** 校验大于 0 的有限数值。 */
export function validatePositiveNumber(
    value: number,
    propertyName: string,
    scope = 'wmcs-cesium'
): number {
    if (!Number.isFinite(value) || value <= 0) {
        throw new RangeError(
            `[${scope}] ${propertyName} must be greater than 0: ${value}.`
        );
    }
    return value;
}

/** 校验大于 0 的整数。 */
export function validatePositiveInteger(
    value: number,
    propertyName: string,
    scope = 'wmcs-cesium'
): number {
    if (!Number.isInteger(value) || value <= 0) {
        throw new RangeError(
            `[${scope}] ${propertyName} must be a positive integer: ${value}.`
        );
    }
    return value;
}

/** 校验非负整数。 */
export function validateNonNegativeInteger(
    value: number,
    propertyName: string,
    scope = 'wmcs-cesium'
): number {
    if (!Number.isInteger(value) || value < 0) {
        throw new RangeError(
            `[${scope}] ${propertyName} must be a non-negative integer: ${value}.`
        );
    }
    return value;
}

/** 校验 0~1 的透明度。 */
export function validateOpacity(value: number, scope = 'wmcs-cesium'): number {
    if (!Number.isFinite(value) || value < 0 || value > 1) {
        throw new RangeError(
            `[${scope}] opacity must be between 0 and 1: ${value}.`
        );
    }
    return value;
}

/** 解析 CSS font 中的像素字号，解析失败回退默认 11。 */
export function parseFontPixelSize(font: string, fallback = 11): number {
    const match = font.match(/([\d.]+)px/);
    const size = match?.[1] ? Number(match[1]) : fallback;
    return Number.isFinite(size) && size > 0 ? size : fallback;
}

/** 经度夹取到 [-180, 180]，边界 ±epsilon 修正。 */
export function clampLongitude(
    longitude: number,
    epsilon = INDEX_EPSILON
): number {
    if (Math.abs(longitude - 180) < epsilon) return 180;
    if (Math.abs(longitude + 180) < epsilon) return -180;
    return Math.max(-180, Math.min(180, longitude));
}
