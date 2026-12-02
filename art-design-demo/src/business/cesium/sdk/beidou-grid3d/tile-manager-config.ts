/**
 * TileManager 集成默认配置与视域/半径/瓦片/LOD 计算工具。
 *
 * 把瓦片调度集成（playground TileManagerIntegrationView）中原本散落在页面的
 * 默认配置与计算公式内置进 SDK：业务方无需复制常量与公式，直接引用即可。
 *
 * 包含：
 * - 默认值：中心点/级别/视域半径/展示层/抬升/层高/编码标签/高亮等；
 * - 视域半径：滑杆范围（对数刻度）、随高度自动半径、各级格密度上限；
 * - 瓦片尺寸：随级别自适应的等分份数/边长与视域瓦片估算（含硬顶）；
 * - 层高：随级别自适应的层高（本级格边长 × 比例）；
 * - LOD：相机距地面高度 → 九级级别（复用 DEFAULT_BEIDOU_GRID_LEVEL_RANGES，
 *   15% 滞回防横跳）；
 * - 视域工具：相机距地面高度、屏幕可见地面足迹、经纬度平面距离等。
 */
import {
    Cartesian2,
    Cartesian3,
    Cartographic,
    Ellipsoid,
    Math as CesiumMath
} from 'cesium';
import { GEOGRAPHIC_GRID_DEFINITIONS, type GeographicGridLevel } from '../grid/grid-code';
import { DEFAULT_BEIDOU_GRID_LEVEL_RANGES } from './primitive-controls';
import type { BeidouGrid3DLevelRange } from './types';

// ── 默认值 ────────────────────────────────────────────────────────────────
/** 默认中心（北京）。 */
export const DEFAULT_TILE_MANAGER_CENTER: Readonly<{ longitude: number; latitude: number }> =
    Object.freeze({ longitude: 116.4, latitude: 39.9 });

/** 默认对齐级别。 */
export const DEFAULT_TILE_MANAGER_LEVEL: GeographicGridLevel = 4;

/** 默认视域半径（km）。 */
export const DEFAULT_TILE_MANAGER_VIEW_RADIUS_KM = 200;

/** 默认自动级别（随视域）：按相机距地面高度切级，默认 true。 */
export const DEFAULT_TILE_MANAGER_AUTO_LEVEL = true;

/** 默认视域半径随相机高度自动变化，默认 true。 */
export const DEFAULT_TILE_MANAGER_RADIUS_AUTO = true;

/** 默认合并渲染：体素按当前级别合并进单个 primitive，默认 true。 */
export const DEFAULT_TILE_MANAGER_MERGED = true;

/** 默认层高自适应（随级别）：每层高 = 本级格边长 × 比例，默认 true。 */
export const DEFAULT_TILE_MANAGER_LAYER_HEIGHT_AUTO = true;

/** 默认展示高度层总数（H1~Hn）。 */
export const DEFAULT_TILE_MANAGER_TOTAL_LAYERS = 5;

/** 初始视角配置。 */
export interface TileManagerInitialView {
    /** 相机高度（米）。 */
    height: number;
    /** 朝向（弧度）。 */
    heading: number;
    /** 俯仰角（度）。 */
    pitchDegrees: number;
    /** 翻滚（弧度）。 */
    roll: number;
}

/** 默认初始视角（相机高度 2200 m、俯仰 -60°、正北）。 */
export const DEFAULT_TILE_MANAGER_INITIAL_VIEW: Readonly<TileManagerInitialView> = Object.freeze({
    height: 2200,
    heading: 0,
    pitchDegrees: -60,
    roll: 0
});

/** 默认展示高度层。 */
export const DEFAULT_TILE_MANAGER_LAYERS: readonly number[] = Object.freeze([1, 2, 3]);

/** 默认底面抬升（米）：0 = 贴地，体素 H1 从地表起算。 */
export const DEFAULT_TILE_MANAGER_BASE_ELEVATION = 0;

/** 默认手动层高（米）。 */
export const DEFAULT_TILE_MANAGER_LAYER_HEIGHT = 100;

/** 默认自适应层高比例（层高 = 本级格边长 × 比例）。 */
export const DEFAULT_TILE_MANAGER_LAYER_HEIGHT_RATIO = 1;

/** 默认编码标签颜色。 */
export const DEFAULT_TILE_MANAGER_CODE_COLOR = '#ffffff';

/** 默认编码标签总量上限。 */
export const DEFAULT_TILE_MANAGER_MAX_CODE_LABELS = 1200;

/** 默认选中体素固定填充透明度。 */
export const DEFAULT_TILE_MANAGER_SELECTED_OPACITY = 0.2;

/** TileManager 集成默认样式。 */
export interface TileManagerDefaultStyle {
    /** 体素填充颜色，默认 #4dd0ff。 */
    fillColor: string;
    /** 填充透明度，默认 0（只显示线框）。 */
    fillOpacity: number;
    /** 边框颜色，默认 #00e5ff。 */
    wireframeColor: string;
    /** 边框宽度（px，屏幕空间恒定），默认 2。 */
    wireframeWidth: number;
    /** 边框透明度，默认 0.3。 */
    wireframeOpacity: number;
    /** 编码标签显隐，默认 false。 */
    labelsVisible: boolean;
    /** 点选高亮颜色，默认 #ff9500。 */
    highlightColor: string;
}

/** TileManager 集成默认样式。 */
export const TILE_MANAGER_DEFAULT_STYLE: Readonly<TileManagerDefaultStyle> = Object.freeze({
    fillColor: '#4dd0ff',
    fillOpacity: 0,
    wireframeColor: '#00e5ff',
    wireframeWidth: 2,
    wireframeOpacity: 0.3,
    labelsVisible: false,
    highlightColor: '#ff9500'
});

// ── 视域半径滑杆（对数刻度）──────────────────────────────────────────────
/** 滑杆下限（km）：最低 1 m。 */
export const RADIUS_MIN_KM = 0.001;

/** 滑杆上限（km）：20000 km（不设上限）。 */
export const RADIUS_MAX_KM = 20000;

/** 滑杆对数刻度下界（log10 千米）：1 m ≈ -3。 */
export const RADIUS_MIN_LOG = Math.log10(RADIUS_MIN_KM);

/** 滑杆对数刻度上界（log10 千米）：20000 km ≈ 4.301。 */
export const RADIUS_MAX_LOG = Math.log10(RADIUS_MAX_KM);

// ── 自动半径 ──────────────────────────────────────────────────────────────
/** 自动半径基础因子 = 相机高度 × 3。 */
export const RADIUS_HEIGHT_FACTOR = 3;

/** 覆盖裕量因子：视域半径 = 可见地面足迹半径 × 1.2，保证网格延伸出屏幕边缘。 */
export const RADIUS_LOOK_FACTOR = 1.2;

/** 自动半径更新阈值：相对变化 >8% 才更新，减少调度抖动。 */
export const RADIUS_AUTO_UPDATE_THRESHOLD = 0.08;

/**
 * 各级视域半径上限（km，用户指定）：L7 = 10 km 为锚点，粗级别为缓解
 * 卡顿逐级收紧（L4 由 120 降到 100、L3 600→200、L2 1800→1400、L1 3600→2000）。
 */
export const TILE_LEVEL_RADIUS_CAP_KM: Readonly<Record<GeographicGridLevel, number>> =
    Object.freeze({
        1: 2000,
        2: 1400,
        3: 200,
        4: 100,
        5: 60,
        6: 30,
        7: 10,
        8: 2,
        9: 0.25
    });

// ── 瓦片上限 ──────────────────────────────────────────────────────────────
/** 瓦片上限硬顶：相机近极地/超高视角时视域估算会爆炸（cos 纬度 → 0），兜底保 FPS。 */
export const MAX_TILE_CAP = 26000;

/** 瓦片上限随视域因子：约需瓦片数 × 1.15（含边界相交格裕量）。 */
export const MAX_TILES_ESTIMATE_FACTOR = 1.15;

// ── 层高 ──────────────────────────────────────────────────────────────────
/** 米每度（纬度方向，用于把格边长换算成米）。 */
export const METERS_PER_DEGREE = 111319.49079327358;

// ── LOD ───────────────────────────────────────────────────────────────────
/** 级别过渡比例：边界附近 15% 过渡区间（滞回防横跳）。 */
export const LOD_BLEND_FACTOR = 0.15;

// ── 半径工具 ──────────────────────────────────────────────────────────────
/** 半径 km → 滑杆对数位置（log10，钳到滑杆下限）。 */
export function radiusKmToLog(km: number): number {
    return Math.log10(Math.max(km, RADIUS_MIN_KM));
}

/** 滑杆对数位置 → 半径 km。 */
export function radiusLogToKm(log: number): number {
    return Math.pow(10, log);
}

/** 半径显示：≥1000 km 取整，≥1 km 三位有效数字，<1 km 用米。 */
export function formatRadiusKm(km: number): string {
    if (km >= 1000) return `${Math.round(km)} km`;
    if (km >= 1) return `${Number(km.toPrecision(3))} km`;
    return `${Math.round(km * 1000)} m`;
}

/** 当前级别视域半径上限（km）。 */
export function radiusCapKmForLevel(level: GeographicGridLevel): number {
    return TILE_LEVEL_RADIUS_CAP_KM[level];
}

/**
 * 自动视域半径（km）：max(3 × 相机高度, 可见地面足迹半径 × 1.2)，并受
 * 格密度上限封顶。足迹半径按屏幕四角/上下边视线落点 + 相机正下方计算，
 * 任意视角可见区域都被覆盖。
 */
export function autoRadiusKmForHeight(
    heightM: number,
    visibleRadiusM: number,
    radiusCapKm: number
): number {
    const baseKm = RADIUS_HEIGHT_FACTOR * (heightM / 1000);
    return Math.min(
        Math.max(baseKm, (visibleRadiusM / 1000) * RADIUS_LOOK_FACTOR),
        radiusCapKm
    );
}

/** 自动半径是否需要更新：相对变化 > RADIUS_AUTO_UPDATE_THRESHOLD（减少调度抖动）。 */
export function autoRadiusUpdateNeeded(currentKm: number, nextKm: number): boolean {
    if (nextKm <= 0) return false;
    return (
        Math.abs(nextKm - currentKm) / Math.max(currentKm, RADIUS_MIN_KM) >
        RADIUS_AUTO_UPDATE_THRESHOLD
    );
}

// ── 层高工具 ──────────────────────────────────────────────────────────────
/**
 * 自适应层高（米）= 当前级格边长（纬度方向米数）× 比例。
 * 默认比例 1（层高 = 格边长，体素接近立方体；若某级过高可调低）。
 */
export function autoLayerHeightForLevel(
    level: GeographicGridLevel,
    ratio: number = DEFAULT_TILE_MANAGER_LAYER_HEIGHT_RATIO
): number {
    const resolution =
        GEOGRAPHIC_GRID_DEFINITIONS.find((item) => item.level === level)?.resolutionDegrees ?? 0.5;
    return resolution * METERS_PER_DEGREE * ratio;
}

// ── 瓦片尺寸工具 ──────────────────────────────────────────────────────────
/**
 * 瓦片尺寸随九级级别：瓦片边长 = max(当前级格尺寸, 1/32°)（避免瓦片小于
 * 格造成整格重复）。
 * 8/9 级格极细（1″/1/8″），1/32° 瓦片会含上万格导致实例爆炸：细级别把瓦片
 * 缩到 8 格见方（L8 8″、L9 1″），控制每瓦片实例数与 Worker 生成耗时。
 * L4 上限半径大（100 km）而格只有 1′：1/32° 瓦片会产生 4300+ 片、4300 次
 * Worker 消息与合并重建，改用 1/16° 瓦片（约 1100 片、实例量相近）缓解
 * 切换/平移时的卡顿。
 * 返回一级格每边等分份数。
 */
export function autoTileDivisions(level: GeographicGridLevel): number {
    const resolution =
        GEOGRAPHIC_GRID_DEFINITIONS.find((item) => item.level === level)?.resolutionDegrees ?? 0.5;
    const tileSize =
        level === 4
            ? 1 / 16
            : level >= 8
                ? resolution * 8
                : Math.max(resolution, 1 / 32);
    return Math.max(1, Math.round(0.5 / tileSize));
}

/** 瓦片边长（度）= 一级格分辨率 0.5° / 等分份数。 */
export function tileSizeDegreesForDivisions(divisions: number): number {
    return 0.5 / Math.max(1, divisions);
}

// ── 视域瓦片估算 ──────────────────────────────────────────────────────────
/** 当前视域约需瓦片数（随视域半径、瓦片尺寸与相机纬度估算）。 */
export function viewTilesEstimate(
    latitudeDeg: number,
    radiusKm: number,
    tileSizeDegrees: number
): number {
    const lat = Math.max(Math.min(latitudeDeg, 89.9), -89.9);
    const dLat = (radiusKm * 1000) / 111320;
    const dLon =
        (radiusKm * 1000) / (111320 * Math.max(Math.cos((lat * Math.PI) / 180), 1e-3));
    const cols = Math.ceil((dLon * 2) / tileSizeDegrees);
    const rows = Math.ceil((dLat * 2) / tileSizeDegrees);
    return cols * rows;
}

/**
 * 瓦片上限随视域：约需瓦片数 × MAX_TILES_ESTIMATE_FACTOR（含边界相交格
 * 裕量），并受 MAX_TILE_CAP 硬顶限制（兜底保 FPS）。
 */
export function estimateMaxTiles(
    latitudeDeg: number,
    radiusKm: number,
    tileSizeDegrees: number
): number {
    return Math.min(
        Math.ceil(
            viewTilesEstimate(latitudeDeg, radiusKm, tileSizeDegrees) * MAX_TILES_ESTIMATE_FACTOR
        ),
        MAX_TILE_CAP
    );
}

/**
 * 预估网格体素总数：覆盖矩形（由视域半径确定）面积 ÷ 单格面积 × 展示层数。
 * 格边长取当前级别分辨率（经向按 cos 纬度修正）；未计瓦片边界相交格的少量
 * 冗余（合并渲染时共享边会去重），实际生成数接近该值（略偏高）。
 */
export function estimateGridCells(
    latitudeDeg: number,
    radiusKm: number,
    level: GeographicGridLevel,
    layers: number = 1
): number {
    const resolution =
        GEOGRAPHIC_GRID_DEFINITIONS.find((item) => item.level === level)?.resolutionDegrees ?? 0.5;
    const lat = Math.max(Math.min(latitudeDeg, 89.9), -89.9);
    const dLat = (radiusKm * 1000) / 111320;
    const dLon =
        (radiusKm * 1000) / (111320 * Math.max(Math.cos((lat * Math.PI) / 180), 1e-3));
    const cols = (dLon * 2) / resolution;
    const rows = (dLat * 2) / resolution;
    return Math.ceil(Math.max(cols * rows, 0) * Math.max(layers, 1));
}

// ── LOD：相机高度 → 九级级别 ─────────────────────────────────────────────
/** 高度 → 精确级别（不含滞回）。 */
export function exactLevelForHeight(
    heightM: number,
    ranges: readonly BeidouGrid3DLevelRange[] = DEFAULT_BEIDOU_GRID_LEVEL_RANGES
): GeographicGridLevel {
    return ranges.find((item) => heightM >= item.heightMin && heightM < item.heightMax)?.level ?? 1;
}

/** 高度 → 九级级别（15% 滞回防横跳）。 */
export function heightToLevel(
    heightM: number,
    currentLevel: GeographicGridLevel,
    ranges: readonly BeidouGrid3DLevelRange[] = DEFAULT_BEIDOU_GRID_LEVEL_RANGES
): GeographicGridLevel {
    const exact = exactLevelForHeight(heightM, ranges);
    if (exact === currentLevel) return exact;
    const currentConfig = ranges.find((item) => item.level === currentLevel);
    if (!currentConfig) return exact;
    const boundary = exact > currentLevel ? currentConfig.heightMax : currentConfig.heightMin;
    if (!Number.isFinite(boundary)) return exact;
    const range = currentConfig.heightMax - currentConfig.heightMin;
    const blend = Number.isFinite(range) ? range * LOD_BLEND_FACTOR : 0;
    return Math.abs(heightM - boundary) <= blend ? currentLevel : exact;
}

// ── 视域工具（Cesium Scene 子集）──────────────────────────────────────────
/** 相机视图最小接口（Cesium Scene 天然满足）。 */
export interface TileManagerViewScene {
    canvas?: { clientWidth: number; clientHeight: number };
    globe?: {
        ellipsoid?: Ellipsoid;
        getHeight?(cartographic: Cartographic): number | undefined;
    };
    camera?: {
        positionCartographic?: Cartographic;
        pickEllipsoid?(
            windowPosition: Cartesian2,
            ellipsoid?: Ellipsoid,
            result?: Cartesian3
        ): Cartesian3 | undefined;
    };
}

/** 相机距地面高度（米）：椭球面高度减去地形高度。 */
export function currentCameraHeightM(scene: TileManagerViewScene): number {
    const carto = scene.camera?.positionCartographic;
    if (!carto) return 0;
    const terrainHeight = scene.globe?.getHeight?.(carto) ?? 0;
    return Math.max(carto.height - terrainHeight, 0);
}

/** 两经纬度点的水平距离（米，平面近似；覆盖计算用足够）。 */
export function groundDistanceM(lon1: number, lat1: number, lon2: number, lat2: number): number {
    const dLatM = (lat2 - lat1) * 111320;
    const dLonM =
        (lon2 - lon1) * 111320 * Math.max(Math.cos(CesiumMath.toRadians(lat1)), 1e-3);
    return Math.hypot(dLatM, dLonM);
}

/** 屏幕可见地面足迹计算结果。 */
export interface VisibleFootprint {
    longitude: number;
    latitude: number;
    radiusM: number;
}

/** 视线落点拾取与换算的暂存对象（避免逐帧分配）。 */
const lookAtScratch = new Cartesian3();
const lookAtCarto = new Cartographic();

/**
 * 屏幕可见地面足迹：以屏幕中心视线落点为圆心，半径 = 能覆盖屏幕四角/上
 * 下边中点视线落点 + 相机正下方 的最小圆（调用方再乘 RADIUS_LOOK_FACTOR
 * 留屏幕外裕量）。任意视角（含斜视、高低空）下，屏幕里能看到的地面区域
 * 都会被网格覆盖，不会出现“前方/近处/边角没画方格”。
 * 拾取失败（看天空等）回退 fallback 中心、半径 0。
 */
export function visibleFootprint(
    scene: TileManagerViewScene,
    fallback: { longitude: number; latitude: number }
): VisibleFootprint {
    const camera = scene.camera;
    const canvas = scene.canvas;
    if (!camera || !canvas) {
        return { longitude: fallback.longitude, latitude: fallback.latitude, radiusM: 0 };
    }
    const ellipsoid = scene.globe?.ellipsoid;
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;

    const cameraCarto = camera.positionCartographic;
    if (!cameraCarto) {
        return { longitude: fallback.longitude, latitude: fallback.latitude, radiusM: 0 };
    }
    const cameraLonDeg = CesiumMath.toDegrees(cameraCarto.longitude);
    const cameraLatDegNow = CesiumMath.toDegrees(cameraCarto.latitude);

    // 圆心 = 屏幕中心视线落点。
    const centerPick = camera.pickEllipsoid?.(
        new Cartesian2(w / 2, h / 2),
        ellipsoid,
        lookAtScratch
    );
    if (!centerPick) {
        return { longitude: cameraLonDeg, latitude: cameraLatDegNow, radiusM: 0 };
    }
    const centerCarto = Cartographic.fromCartesian(centerPick, ellipsoid, lookAtCarto);
    const centerLonDeg = CesiumMath.toDegrees(centerCarto.longitude);
    const centerLatDeg = CesiumMath.toDegrees(centerCarto.latitude);

    // 探测点：屏幕四角 + 上/下边中点；取距圆心最远者作为覆盖半径。
    let maxDistM = 0;
    const probes: ReadonlyArray<readonly [number, number]> = [
        [0, 0],
        [w, 0],
        [0, h],
        [w, h],
        [w / 2, 0],
        [w / 2, h]
    ];
    for (const [x, y] of probes) {
        const picked = camera.pickEllipsoid?.(new Cartesian2(x, y), ellipsoid, lookAtScratch);
        if (!picked) continue;
        const carto = Cartographic.fromCartesian(picked, ellipsoid, lookAtCarto);
        maxDistM = Math.max(
            maxDistM,
            groundDistanceM(
                centerLonDeg,
                centerLatDeg,
                CesiumMath.toDegrees(carto.longitude),
                CesiumMath.toDegrees(carto.latitude)
            )
        );
    }
    // 相机正下方（近处）必须覆盖，避免斜视时近处没网格。
    maxDistM = Math.max(
        maxDistM,
        groundDistanceM(centerLonDeg, centerLatDeg, cameraLonDeg, cameraLatDegNow)
    );
    return { longitude: centerLonDeg, latitude: centerLatDeg, radiusM: maxDistM };
}
