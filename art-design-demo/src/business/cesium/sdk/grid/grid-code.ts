/**
 * 九级经纬度网格编码（grid-code）。
 *
 * 以 1/8 角秒为最小 tick（8 tick/角秒）做整数运算，避免浮点误差。
 * 一级编码：经度 001~720（西→东）+ 纬度 AA~QZ（北→南，24 字母表排除 I/O）；
 * 二至九级在父网格内按 Z 序（从左到右、从上到下）追加子码，
 * 级别编码规则：5 级 A~D，4/8/9 级两位数字，其余一位数字。
 */
export type GeographicGridLevel = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9;

/** 参与显示的网格级别：0 级（仅网格线，不参与编码）+ 1~9 级（网格线 + 编码）。 */
export type GeographicGridDisplayLevel = 0 | GeographicGridLevel;

export interface GeographicGridDefinition {
  level: GeographicGridLevel;
  /** 单个网格边长，单位：角秒。 */
  resolutionArcSeconds: number;
  /** 单个网格边长，单位：度。 */
  resolutionDegrees: number;
  /** 相对于上一级网格，单方向的等分数量。 */
  subdivision: number;
  /** 截止当前级别的完整网格编码长度。 */
  codeLength: number;
  label: string;
}

export interface GeographicGridCell {
  level: GeographicGridLevel;
  code: string;
  west: number;
  south: number;
  east: number;
  north: number;
  resolutionDegrees: number;
}

// 坐标统一换算为 tick 整数：1 角秒 = 8 tick，最小分辨 1/8 角秒。
const TICKS_PER_ARC_SECOND = 8;
const TICKS_PER_DEGREE = 3600 * TICKS_PER_ARC_SECOND;
const LONGITUDE_TICK_COUNT = 360 * TICKS_PER_DEGREE;
const LATITUDE_TICK_COUNT = 180 * TICKS_PER_DEGREE;
// 边界点（±180/±90）向内侧偏移半个 tick，避免越界取到无效索引。
const ENDPOINT_TICK_OFFSET = 0.5;
// 纬度编码字母表：24 字母（排除 I、O），AA~QZ 覆盖 180 度 = 360 行（30' 行距）。
const LATITUDE_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ';

const LEVEL_RESOLUTION_TICKS: Record<GeographicGridLevel, number> = {
  1: 30 * 60 * TICKS_PER_ARC_SECOND,
  2: 15 * 60 * TICKS_PER_ARC_SECOND,
  3: 5 * 60 * TICKS_PER_ARC_SECOND,
  4: 60 * TICKS_PER_ARC_SECOND,
  5: 30 * TICKS_PER_ARC_SECOND,
  6: 15 * TICKS_PER_ARC_SECOND,
  7: 5 * TICKS_PER_ARC_SECOND,
  8: TICKS_PER_ARC_SECOND,
  9: 1
};

/** 0 级参考网格（仅显示网格线，不参与编码）：经向 6° × 纬向 4°。 */
export interface GeographicLevel0Definition {
  level: 0;
  /** 经向单格跨度（度）。 */
  lonResolutionDegrees: number;
  /** 纬向单格跨度（度）。 */
  latResolutionDegrees: number;
  label: string;
}

/**
 * 0 级参考网格：6° × 4°，全球 60 列 × 45 行。
 * 6° 与 1 级 30' 的嵌套关系：经向 12 列、纬向 8 行（12×8），
 * 但 0 级不参与网格编码规范，编码自 1 级（30'）起。
 */
export const GEOGRAPHIC_LEVEL0: Readonly<GeographicLevel0Definition> =
  Object.freeze({
    level: 0,
    lonResolutionDegrees: 6,
    latResolutionDegrees: 4,
    label: '6° x 4°'
  });

export const GEOGRAPHIC_GRID_DEFINITIONS: readonly GeographicGridDefinition[] = [
  createDefinition(1, 30 * 60, 1, 5, "30' x 30'"),
  createDefinition(2, 15 * 60, 2, 6, "15' x 15'"),
  createDefinition(3, 5 * 60, 3, 7, "5' x 5'"),
  createDefinition(4, 60, 5, 9, "1' x 1'"),
  createDefinition(5, 30, 2, 10, '30" x 30"'),
  createDefinition(6, 15, 2, 11, '15" x 15"'),
  createDefinition(7, 5, 3, 12, '5" x 5"'),
  createDefinition(8, 1, 5, 14, '1" x 1"'),
  createDefinition(9, 1 / 8, 8, 16, '1/8" x 1/8"')
];

/**
 * 根据经纬度生成指定级别的完整网格编码。
 *
 * 子网格均从西北角开始，按从左到右、从上到下的 Z 序编号。
 * 一级纬度码使用去除 I、O 的 24 字母表，覆盖 AA 到 QZ 共 360 行。
 */
export function getGeographicGridCode(
  longitude: number,
  latitude: number,
  level: GeographicGridLevel = 9
): string {
  validateCoordinate(longitude, latitude);
  validateLevel(level);

  const longitudeTicks = toLongitudeTicks(longitude);
  const latitudeTicks = toLatitudeTicks(latitude);
  // 一级网格：30' x 30'。经度 001~720，纬度两个字母（行 = 高位 x 24 + 低位）。
  const firstResolution = LEVEL_RESOLUTION_TICKS[1];
  const firstLongitudeIndex = Math.floor(longitudeTicks / firstResolution);
  const firstLatitudeIndex = Math.floor(latitudeTicks / firstResolution);
  const latitudeFirst = LATITUDE_CODE_ALPHABET[Math.floor(firstLatitudeIndex / 24)];
  const latitudeSecond = LATITUDE_CODE_ALPHABET[firstLatitudeIndex % 24];

  if (!latitudeFirst || !latitudeSecond) {
    throw new RangeError('[GroundGridLayer] Latitude is outside the supported grid range.');
  }

  let code = `${String(firstLongitudeIndex + 1).padStart(3, '0')}${latitudeFirst}${latitudeSecond}`;
  let parentResolution = firstResolution;

  // 逐级细分：在父网格内求行列（西北角为原点），按 Z 序编号追加子码。
  for (let currentLevel = 2; currentLevel <= level; currentLevel += 1) {
    const typedLevel = currentLevel as GeographicGridLevel;
    const definition = getGeographicGridDefinition(typedLevel);
    const resolution = LEVEL_RESOLUTION_TICKS[typedLevel];
    const column = Math.floor((longitudeTicks % parentResolution) / resolution);
    const row = Math.floor((latitudeTicks % parentResolution) / resolution);
    const ordinal = row * definition.subdivision + column + 1;
    code += formatChildCode(typedLevel, ordinal);
    parentResolution = resolution;
  }

  return code;
}

/** 返回点所在网格的编码和经纬度边界。 */
export function getGeographicGridCell(
  longitude: number,
  latitude: number,
  level: GeographicGridLevel = 9
): GeographicGridCell {
  validateCoordinate(longitude, latitude);
  const definition = getGeographicGridDefinition(level);
  const resolutionTicks = LEVEL_RESOLUTION_TICKS[level];
  const longitudeIndex = Math.floor(toLongitudeTicks(longitude) / resolutionTicks);
  const latitudeIndex = Math.floor(toLatitudeTicks(latitude) / resolutionTicks);
  const west = -180 + longitudeIndex * definition.resolutionDegrees;
  const north = 90 - latitudeIndex * definition.resolutionDegrees;

  return {
    level,
    code: getGeographicGridCode(longitude, latitude, level),
    west,
    south: north - definition.resolutionDegrees,
    east: west + definition.resolutionDegrees,
    north,
    resolutionDegrees: definition.resolutionDegrees
  };
}

/** 返回指定级别的网格定义（分辨率、等分数量、编码长度等）。 */
export function getGeographicGridDefinition(level: GeographicGridLevel): GeographicGridDefinition {
  validateLevel(level);
  const definition = GEOGRAPHIC_GRID_DEFINITIONS[level - 1];
  if (!definition) throw new RangeError(`[GroundGridLayer] Unsupported grid level: ${level}.`);
  return definition;
}

/** 构造网格级别定义（冻结，禁止运行时修改）。 */
function createDefinition(
  level: GeographicGridLevel,
  resolutionArcSeconds: number,
  subdivision: number,
  codeLength: number,
  label: string
): GeographicGridDefinition {
  return Object.freeze({
    level,
    resolutionArcSeconds,
    resolutionDegrees: resolutionArcSeconds / 3600,
    subdivision,
    codeLength,
    label
  });
}

/** 按级别规则格式化子网格序号：5 级 A~D，4/8/9 级两位数字，其余一位。 */
function formatChildCode(level: GeographicGridLevel, ordinal: number): string {
  if (level === 5) return String.fromCharCode(64 + ordinal);
  if (level === 4 || level === 8 || level === 9) return String(ordinal).padStart(2, '0');
  return String(ordinal);
}

/** 经度 → 全局 tick（西经 -180 为 0，东经 180 为上限内）。用向下取整保证取到“点所在格子”，不能 round，否则 9 级会进位到相邻格。 */
function toLongitudeTicks(longitude: number): number {
  return Math.min(
    Math.floor((longitude + 180) * TICKS_PER_DEGREE),
    LONGITUDE_TICK_COUNT - ENDPOINT_TICK_OFFSET
  );
}

/** 纬度 → 全局 tick（北极 90 为 0，南极 -90 为上限内，与编码从北向南一致）。用向下取整保证取到“点所在格子”。 */
function toLatitudeTicks(latitude: number): number {
  return Math.min(
    Math.floor((90 - latitude) * TICKS_PER_DEGREE),
    LATITUDE_TICK_COUNT - ENDPOINT_TICK_OFFSET
  );
}

/** 校验经纬度范围，非法输入抛 RangeError。 */
function validateCoordinate(longitude: number, latitude: number): void {
  if (!Number.isFinite(longitude) || longitude < -180 || longitude > 180) {
    throw new RangeError(`[GroundGridLayer] Longitude must be between -180 and 180: ${longitude}.`);
  }
  if (!Number.isFinite(latitude) || latitude < -90 || latitude > 90) {
    throw new RangeError(`[GroundGridLayer] Latitude must be between -90 and 90: ${latitude}.`);
  }
}

/** 校验网格级别为 1~9 整数（类型守卫）。 */
function validateLevel(level: number): asserts level is GeographicGridLevel {
  if (!Number.isInteger(level) || level < 1 || level > 9) {
    throw new RangeError(`[GroundGridLayer] Grid level must be an integer from 1 to 9: ${level}.`);
  }
}
