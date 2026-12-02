<script setup lang="ts">
import {
    BeidouGrid3DPrimitive,
    DEFAULT_BEIDOU_GRID_LEVEL_RANGES,
    WmcsViewer,
    getGeographicGridCell,
    heightToLevel,
    type BeidouGrid3DCell,
    type GeographicGridLevel
} from '@wmcs/cesium';
import {
    Cartesian2,
    Cartesian3,
    Cartesian4,
    Cartographic,
    Color,
    DistanceDisplayCondition,
    HorizontalOrigin,
    IntersectionTests,
    LabelCollection,
    Math as CesiumMath,
    NearFarScalar,
    Ray,
    ScreenSpaceEventHandler,
    ScreenSpaceEventType,
    VerticalOrigin
} from 'cesium';
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue';

/** 北京市行政范围（矩形包围盒，约 115.42°E~117.50°E，39.43°N~41.05°N）。 */
const BEIJING_BOUNDS = {
    west: 115.4167,
    south: 39.4333,
    east: 117.5,
    north: 41.05
};

const BEIJING_CENTER = {
    longitude: (BEIJING_BOUNDS.west + BEIJING_BOUNDS.east) / 2,
    latitude: (BEIJING_BOUNDS.south + BEIJING_BOUNDS.north) / 2
};

/** 各级别网格边长说明（用于面板展示）。 */
const LEVEL_LABELS: Record<GeographicGridLevel, string> = {
    1: "30′ × 30′",
    2: "15′ × 15′",
    3: "5′ × 5′",
    4: "1′ × 1′",
    5: '30″ × 30″',
    6: '15″ × 15″',
    7: '5″ × 5″',
    8: '1″ × 1″',
    9: '1/8″ × 1/8″'
};

const mapElement = ref<HTMLElement>();

// ── 网格配置 ────────────────────────────────────────────────
const gridLevel = ref<GeographicGridLevel>(1); // 当前级别（自动模式下由相机高度驱动）
const autoLevel = ref(true);       // 自动按相机距离地面高度更新级别（九级）
const baseElevation = ref(0);      // 分层基础抬升（米）；H1 为抬升~抬升+层高
const totalLayers = ref(100);      // 总层数（H1~H100，可选）
const displayLayers = ref<number[]>([1]); // 展示高度层（默认只展示第一层）
const layerFrom = ref(1);          // 展示层范围起点（第 X 层）
const layerTo = ref(1);            // 展示层范围终点（第 Y 层）
const frustumCulling = ref(true);  // 只展示视域内体素（视锥剔除）
/** 垂直分层：层高随级别动态变化，H1=0~层高、H2=层高~2×层高… */
const BASE_ELEVATION_OPTIONS = [0, 100, 200, 300, 500];
/** 可选总层数：H1~H100。 */
const LAYER_COUNT_OPTIONS = Array.from({ length: 100 }, (_, i) => i + 1);
/** 层范围下拉的候选（随总层数变化）。 */
const layerRangeOptions = computed(() =>
    Array.from({ length: totalLayers.value }, (_, i) => i + 1));
/**
 * 每级高度层层高（米）：层高随级别动态变化，H1 区间随级别改变
 * （数值约为该级别相机高度区间宽的 1/10，圆整）。
 */
const LAYER_HEIGHT_BY_LEVEL: Record<GeographicGridLevel, number> = {
    1: 120000, // 120 km
    2: 80000,  // 80 km
    3: 30000,  // 30 km
    4: 7000,   // 7 km
    5: 1000,   // 1 km
    6: 200,    // 200 m
    7: 100,    // 100 m
    8: 25,     // 25 m
    9: 5       // 5 m
};

/** 层高上限（米）：网格尺寸（层高）最大 100m。 */
const MAX_LAYER_HEIGHT = 100;

/** 当前级别的层高（米），不超过 100m 上限。 */
const layerHeight = computed(() =>
    Math.min(LAYER_HEIGHT_BY_LEVEL[gridLevel.value] ?? 100, MAX_LAYER_HEIGHT));

/** 当前层高的显示文案（km/m 自适应）。 */
const layerHeightLabel = computed(() => formatHeightM(layerHeight.value));
const LEVEL_OPTIONS: Array<{ level: GeographicGridLevel; label: string }> = [
    { level: 1, label: "1 级（30′ × 30′）" },
    { level: 2, label: "2 级（15′ × 15′）" },
    { level: 3, label: "3 级（5′ × 5′）" },
    { level: 4, label: "4 级（1′ × 1′）" },
    { level: 5, label: "5 级（30″ × 30″）" },
    { level: 6, label: "6 级（15″ × 15″）" },
    { level: 7, label: "7 级（5″ × 5″）" },
    { level: 8, label: "8 级（1″ × 1″）" },
    { level: 9, label: "9 级（1/8″ × 1/8″）" }
];

/** LOD 级别配置（相机距地面高度 → 九级级别）已内置 SDK：DEFAULT_BEIDOU_GRID_LEVEL_RANGES。 */
function lodConfigOf(level: GeographicGridLevel) {
    return DEFAULT_BEIDOU_GRID_LEVEL_RANGES.find((item) => item.level === level);
}

/** 高度格式化：1000m 以上用 km，以下用 m（保留小数）。 */
function formatHeightM(meters: number): string {
    if (meters >= 1000) {
        const km = meters / 1000;
        return km >= 100 ? `${Math.round(km)} km` : `${km} km`;
    }
    return `${meters} m`;
}

/** 当前级别对应的相机高度区间（如 40 m ~ 300 m；首末级用 ≥ / < 表示）。 */
const levelRangeLabel = computed(() => {
    const config = lodConfigOf(gridLevel.value);
    if (!config) return '—';
    const low = formatHeightM(config.heightMin);
    if (!Number.isFinite(config.heightMax)) return `≥ ${low}`;
    if (config.heightMin <= 0) return `< ${formatHeightM(config.heightMax)}`;
    return `${low} ~ ${formatHeightM(config.heightMax)}`;
});

/**
 * 每级以相机地面投影为中心的生成半径（米）：取该级别高度区间上限的 2 倍，
 * 保证覆盖当前视域；1 级区间上限为无穷，取 800km 上限。
 */
function levelGenerateRadius(level: GeographicGridLevel): number {
    const config = lodConfigOf(level);
    if (!config) return 120000;
    return Number.isFinite(config.heightMax) ? config.heightMax * 2 : 800000;
}

/**
 * 某级别的高度层完整编码：九级网格编码 + 高度层号（如 592EE3717H1）。
 */
function cellLayerCode(code: string, layer: number): string {
    return `${code}H${layer}`;
}

/** 全选所有高度层。 */
function selectAllLayers(): void {
    displayLayers.value = Array.from({ length: totalLayers.value }, (_, i) => i + 1);
}

/** 每级列/行数上限，防止低空细网格体素爆炸。 */
const LEVEL_MAX_COLUMNS = 140;

// ── 实时信息面板状态 ─────────────────────────────────────────
const cameraHeightM = ref(0);      // 相机距离地面高度（米，实时）
const fps = ref(0);                // 帧率（实时）
const generateTimeMs = ref(0);     // 最近一次网格生成耗时（毫秒）
const lastGeneratedAt = ref('—');  // 最近一次生成时间
const infoGrid = reactive({
    cols: 0,        // 列数
    rows: 0,        // 行数
    cellSizeM: 0,   // 单格尺寸（米，近似）
    cellHeightM: 0, // 体素高度（米，自动时按级别格尺寸）
    total: 0,       // 实例总数
    visible: 0,     // 当前可见实例数（视锥剔除后）
    centerLon: 0,   // 生成中心经度
    centerLat: 0    // 生成中心纬度
});

const cameraHeightLabel = computed(() => (cameraHeightM.value >= 1000
    ? `${(cameraHeightM.value / 1000).toFixed(1)} km`
    : cameraHeightM.value >= 10
        ? `${Math.round(cameraHeightM.value)} m`
        : `${cameraHeightM.value.toFixed(1)} m`));

const cellSizeLabel = computed(() => (infoGrid.cellSizeM >= 1000
    ? `${(infoGrid.cellSizeM / 1000).toFixed(2)} km`
    : `${infoGrid.cellSizeM} m`));

const cellHeightLabel = computed(() => (infoGrid.cellHeightM >= 1000
    ? `${(infoGrid.cellHeightM / 1000).toFixed(2)} km`
    : `${infoGrid.cellHeightM} m`));

// ── 样式配置 ────────────────────────────────────────────────
const cellColor = ref('#4dd0ff');       // 体素填充颜色
const cellOpacity = ref(0);             // 体素填充透明度（默认 0，只显示线框）
const wireframeEnabled = ref(true);     // 显示边框
const wireframeColor = ref('#2a5f8f');  // 边框颜色
const wireframeWidth = ref(1.5);        // 边框宽度（像素）
const labelVisible = ref(true);         // 显示中心编码
const labelColor = ref('#ffffff');      // 中心编码颜色

const showGrid = ref(true);
const cellCount = ref(0);

// ── 右侧面板分页 ────────────────────────────────────────────
/** 右侧设置面板当前页签：监控 / 网格 / 样式。 */
type PanelTab = 'info' | 'grid' | 'style';
const activeTab = ref<PanelTab>('info');
const PANEL_TABS: Array<{ key: PanelTab; label: string }> = [
    { key: 'info', label: '实时监控' },
    { key: 'grid', label: '网格配置' },
    { key: 'style', label: '样式' }
];

// ── 拾取与高亮 ────────────────────────────────────────────────
/** 左侧按钮面板条目：编码 + 该编码全部层体素的实例索引 + 选中状态。 */
interface PickedCellItem {
    code: string;
    indices: number[];
    selected: boolean;
}
const pickedCells = ref<PickedCellItem[]>([]);
const highlightColor = ref('#ff9500');    // 选中体素高亮颜色

let map: WmcsViewer | undefined;
let primitive: BeidouGrid3DPrimitive | undefined;
let labelCollection: LabelCollection | undefined;
let lastCells: CellWithCode[] = [];
let clickEventHandler: ScreenSpaceEventHandler | undefined;
let codeToIndices = new Map<string, number[]>();
let layerGroups: number[][] = [];
let cellLayers: number[] = []; // 每个实例的高度层号（1 起）
let selectedIndices = new Set<number>();
let cellWorldCenters: Cartesian3[] = []; // 每个实例的世界中心（视锥剔除用）
let lastGridCenter = { longitude: 0, latitude: 0, radius: 0 }; // 上次生成的中心与半径

const selectedCount = computed(
    () => pickedCells.value.filter((item) => item.selected).length
);

const description = computed(() =>
    `第 ${gridLevel.value} 级（${LEVEL_LABELS[gridLevel.value]}）· 视域中心生成 · ${cellCount.value.toLocaleString()} 个网格单元`
);

/** 带九级编码与层号的体素单元。 */
type CellWithCode = BeidouGrid3DCell & { code: string; layer: number };

/** 边框颜色（边框永远显示、透明度恒为 1）。 */
function resolveWireframeColor(): Color {
    return Color.fromCssColorString(wireframeColor.value)
        ?? Color.fromCssColorString('#2a5f8f')
        ?? Color.BLUE;
}

/**
 * 按当前级别、以相机地面投影点为中心枚举体素（只覆盖当前视域范围）：
 * 生成半径按级别缩放，列/行数上限防止低空细网格爆炸；每个位置按总层数垂直展开。
 */
function buildCells(): CellWithCode[] {
    const level = gridLevel.value;
    const height = layerHeight.value;
    const base = baseElevation.value;
    const center = currentGroundProjection();
    const centerCell = getGeographicGridCell(center.longitude, center.latitude, level);
    const dLon = centerCell.east - centerCell.west;
    const dLat = centerCell.north - centerCell.south;
    const cosLat = Math.cos(CesiumMath.toRadians(center.latitude));
    const colWidthM = dLon * 111320 * cosLat;   // 经度方向每格宽度（米）
    const rowHeightM = dLat * 110540;            // 纬度方向每格高度（米）
    const radius = levelGenerateRadius(level);
    let cols = Math.ceil((2 * radius) / Math.max(colWidthM, 1));
    let rows = Math.ceil((2 * radius) / Math.max(rowHeightM, 1));
    cols = Math.min(Math.max(cols, 3), LEVEL_MAX_COLUMNS);
    rows = Math.min(Math.max(rows, 3), LEVEL_MAX_COLUMNS);

    infoGrid.cols = cols;
    infoGrid.rows = rows;
    infoGrid.cellSizeM = Math.round((colWidthM + rowHeightM) / 2);
    infoGrid.cellHeightM = height;
    infoGrid.centerLon = center.longitude;
    infoGrid.centerLat = center.latitude;
    lastGridCenter = { longitude: center.longitude, latitude: center.latitude, radius };

    // 从中心格向西南展开，保证中心格大致位于网格正中。
    const startWest = centerCell.west - Math.floor(cols / 2) * dLon;
    const startSouth = centerCell.south - Math.floor(rows / 2) * dLat;
    // 只生成当前展示的高度层（H1~H100 按需生成，避免无用实例）。
    const layers = [...displayLayers.value]
        .filter((n) => n >= 1 && n <= totalLayers.value)
        .sort((a, b) => a - b);
    const cells: CellWithCode[] = [];
    for (let r = 0; r < rows; r += 1) {
        const south = startSouth + r * dLat;
        // 防御：中心靠近两极时，展开行可能超出纬度范围，跳过非法行。
        if (south < -90 || south + dLat > 90) continue;
        for (let c = 0; c < cols; c += 1) {
            const west = startWest + c * dLon;
            const cell = getGeographicGridCell(west + dLon / 2, south + dLat / 2, level);
            for (const layer of layers) {
                const bottom = base + (layer - 1) * height;
                cells.push({
                    west: cell.west,
                    south: cell.south,
                    east: cell.east,
                    north: cell.north,
                    bottom,
                    top: bottom + height,
                    code: cell.code,
                    layer
                });
            }
        }
    }
    return cells;
}

/** 相机正下方地面投影点（经纬度）；相机异常（地下/超界）时回退北京中心。 */
function currentGroundProjection(): { longitude: number; latitude: number } {
    if (!map) return BEIJING_CENTER;
    const carto = map.viewer.camera.positionCartographic;
    if (!carto || !Number.isFinite(carto.longitude) || !Number.isFinite(carto.latitude)) {
        return BEIJING_CENTER;
    }
    if (carto.height < 0) return BEIJING_CENTER; // 相机在地表以下（穿地异常）
    return {
        longitude: CesiumMath.toDegrees(carto.longitude),
        latitude: CesiumMath.toDegrees(carto.latitude)
    };
}

/** 相机距离地面高度（米）：椭球面高度减去地形高度。 */
function currentCameraHeightM(): number {
    if (!map) return 0;
    const carto = map.viewer.camera.positionCartographic;
    if (!carto) return 0;
    const terrainHeight = map.viewer.scene.globe.getHeight(carto) ?? 0;
    return Math.max(carto.height - terrainHeight, 0);
}

/**
 * 每级中心编码标签的最大显示距离（米）：等于该级别高度区间上限（heightMax），
 * 超过该距离（相机更高）标签不显示；1 级上限无穷时取 2 倍 heightMin。
 */
function levelLabelMaxDistance(level: GeographicGridLevel): number {
    const config = lodConfigOf(level);
    if (!config) return 20000;
    return Number.isFinite(config.heightMax)
        ? config.heightMax
        : config.heightMin * 2;
}

/**
 * 将网格编码绘制在每个体素的正中心（仅当前展示层的标签）。
 * 近大远小直至不显示按级别控制：近处 1.2 倍，随距离渐小，
 * 到达该级别高度区间上限处缩小到 0，更远不显示。
 */
function updateLabels(cells: CellWithCode[]): void {
    labelCollection?.removeAll();
    if (!labelCollection || !labelVisible.value || cells.length === 0) return;

    const fillColor = Color.fromCssColorString(labelColor.value) ?? Color.WHITE;
    const maxDistance = levelLabelMaxDistance(gridLevel.value);
    // 近大远小：10% 距离内 1.2 倍，最大距离处缩到 0；超过最大距离不显示。
    const scaleByDistance = new NearFarScalar(Math.max(maxDistance * 0.1, 1), 1.2, maxDistance, 0);
    const translucencyByDistance = new NearFarScalar(maxDistance * 0.5, 1, maxDistance, 0);
    const distanceDisplayCondition = new DistanceDisplayCondition(0, maxDistance);
    for (let index = 0; index < cells.length; index += 1) {
        const cell = cells[index];
        if (!cell) continue;
        // 只绘制当前展示层（多选）的中心编码标签。
        if (!displayLayers.value.includes(cell.layer)) continue;
        // 只显示选中模式：未选中体素的编码标签不显示。
        if (onlySelected.value && !selectedIndices.has(index)) continue;
        const longitude = (cell.west + cell.east) / 2;
        const latitude = (cell.south + cell.north) / 2;
        const altitude = (cell.bottom + cell.top) / 2;
        labelCollection.add({
            position: Cartographic.toCartesian(
                Cartographic.fromDegrees(longitude, latitude, altitude)
            ),
            text: cellLayerCode(cell.code, cell.layer),
            font: '12px sans-serif',
            fillColor,
            horizontalOrigin: HorizontalOrigin.CENTER,
            verticalOrigin: VerticalOrigin.CENTER,
            disableDepthTestDistance: Number.POSITIVE_INFINITY,
            scaleByDistance,
            translucencyByDistance,
            distanceDisplayCondition
        });
    }
}

function rebuildPrimitive(): void {
    if (!map) return;
    primitive?.destroy();
    map.viewer.scene.primitives.remove(primitive as never);
    primitive = undefined;

    const startedAt = performance.now();
    const cells = buildCells();
    lastCells = cells;
    cellCount.value = cells.length;
    // 重建编码（九级编码+H层号） → 索引映射、层分组与选中状态（索引随重建失效）。
    codeToIndices = new Map<string, number[]>();
    layerGroups = Array.from({ length: totalLayers.value }, () => []);
    cellLayers = new Array<number>(cells.length);
    cells.forEach((cell, index) => {
        const full = cellLayerCode(cell.code, cell.layer);
        const list = codeToIndices.get(full);
        if (list) list.push(index);
        else codeToIndices.set(full, [index]);
        layerGroups[cell.layer - 1]?.push(index);
        cellLayers[index] = cell.layer;
    });
    selectedIndices = new Set<number>();
    // 缓存每个实例的世界中心（视锥剔除用）。
    cellWorldCenters = cells.map((cell) => Cartographic.toCartesian(
        Cartographic.fromDegrees(
            (cell.west + cell.east) / 2,
            (cell.south + cell.north) / 2,
            (cell.bottom + cell.top) / 2
        )
    ));
    primitive = new BeidouGrid3DPrimitive(cells, {
        scene: map.viewer.scene,
        color: cellColor.value,
        opacity: cellOpacity.value,
        wireframe: {
            show: wireframeEnabled.value,
            color: resolveWireframeColor(),
            width: wireframeWidth.value
        },
        show: showGrid.value
    });
    map.viewer.scene.primitives.add(primitive as never);
    // 重建后恢复选中：按编码找回新索引并重新应用高亮。
    for (const item of pickedCells.value) {
        const indices = codeToIndices.get(item.code) ?? [];
        item.indices = indices;
        if (item.selected) {
            for (const index of indices) {
                selectedIndices.add(index);
                primitive.setCellColor(index, highlightColor.value, SELECTED_OPACITY);
            }
        }
    }
    updateLabels(cells);
    applyVisibility();
    infoGrid.total = cells.length;
    generateTimeMs.value = Math.round(performance.now() - startedAt);
    lastGeneratedAt.value = new Date().toLocaleTimeString();
}

/**
 * 点击地图：按射线拾取命中的高度层（最高显示层优先），
 * 生成“九级编码+H层号”完整编码并切换选中。
 */
function onMapClick(event: { position: Cartesian2 }): void {
    if (!map || !primitive) return;
    const layer = pickLayerAtPosition(event.position);
    if (layer === undefined) return;
    const pickedPosition = map.viewer.scene.pickPosition(event.position as never);
    if (!pickedPosition) return;
    const cartographic = Cartographic.fromCartesian(pickedPosition);
    const longitude = CesiumMath.toDegrees(cartographic.longitude);
    const latitude = CesiumMath.toDegrees(cartographic.latitude);
    const cell = getGeographicGridCell(longitude, latitude, gridLevel.value);
    const code = cellLayerCode(cell.code, layer);
    const indices = codeToIndices.get(code);
    if (!indices || indices.length === 0) return;
    toggleSelect(indices, code);
}

/**
 * 射线拾取高度层：二分查找射线与最高显示层中心高度的交点，
 * 取交点所在层；若不在显示层内则回退到显示层中高度最接近的一层。
 */
function pickLayerAtPosition(position: Cartesian2): number | undefined {
    if (!map) return undefined;
    const camera = map.viewer.camera;
    const ellipsoid = map.viewer.scene.globe.ellipsoid;
    const ray = camera.getPickRay(position);
    if (!ray) return undefined;
    const hit = IntersectionTests.rayEllipsoid(ray, ellipsoid);
    if (!hit) return undefined;
    const tGround = hit.start;
    const shown = displayLayers.value;
    if (shown.length === 0 || tGround < 0) return undefined;
    const cameraHeight = camera.positionCartographic.height;
    const topLayer = Math.max(...shown);
    const target = Math.min(
        baseElevation.value + (topLayer - 1) * layerHeight.value + layerHeight.value / 2,
        cameraHeight - 1
    );
    // 射线从相机到地面，高度单调递减 → 二分求高度 = target 的 t。
    let lo = 0;
    let hi = tGround;
    for (let i = 0; i < 40; i += 1) {
        const mid = (lo + hi) / 2;
        const carto = ellipsoid.cartesianToCartographic(Ray.getPoint(ray, mid));
        if (carto.height > target) lo = mid;
        else hi = mid;
    }
    const pointCarto = ellipsoid.cartesianToCartographic(Ray.getPoint(ray, (lo + hi) / 2));
    let layer = Math.floor((pointCarto.height - baseElevation.value) / layerHeight.value) + 1;
    layer = Math.min(Math.max(layer, 1), totalLayers.value);
    if (shown.includes(layer)) return layer;
    // 回退：显示层中中心高度最接近命中点的一层。
    let bestLayer = shown[0] ?? 1;
    let bestDiff = Number.POSITIVE_INFINITY;
    for (const n of shown) {
        const midHeight = baseElevation.value + (n - 1) * layerHeight.value + layerHeight.value / 2;
        const diff = Math.abs(midHeight - pointCarto.height);
        if (diff < bestDiff) {
            bestDiff = diff;
            bestLayer = n;
        }
    }
    return bestLayer;
}

/** 选中体素固定填充透明度（不受填充透明度控制）。 */
const SELECTED_OPACITY = 0.2;

/** 只显示选中体素，其他体素隐藏。 */
const onlySelected = ref(false);

/** 层（多选）+ 只显示选中过滤后的候选索引集合。 */
function computeLayerCandidates(): number[] {
    const shown = displayLayers.value;
    if (shown.length === 0) return [];
    const candidates: number[] = [];
    if (onlySelected.value) {
        const shownSet = new Set(shown);
        for (const index of selectedIndices) {
            if (shownSet.has(cellLayers[index] ?? 0)) candidates.push(index);
        }
        return candidates;
    }
    for (const layer of shown) {
        const group = layerGroups[layer - 1];
        if (group) candidates.push(...group);
    }
    return candidates;
}

/** 相机视锥体六个平面（法向朝内，负距离在锥体外）。 */
function computeFrustumPlanes(): Cartesian4[] | undefined {
    if (!map) return undefined;
    const camera = map.viewer.camera;
    const volume = camera.frustum.computeCullingVolume(
        camera.positionWC,
        camera.directionWC,
        camera.upWC
    );
    return volume?.planes;
}

/** 点是否在视锥内（带体素包围半径容差，避免边缘闪烁）。 */
function isInsideFrustum(point: Cartesian3, planes: Cartesian4[], margin: number): boolean {
    for (let i = 0; i < planes.length; i += 1) {
        const plane = planes[i];
        if (!plane) continue;
        if (plane.x * point.x + plane.y * point.y + plane.z * point.z + plane.w < -margin) {
            return false;
        }
    }
    return true;
}

/**
 * 统一应用可见性过滤：展示层 + 只显示选中 + 视锥剔除（视域外/相机视角外隐藏），
 * 批量一次 GPU 上传。
 */
function applyVisibility(): void {
    if (!primitive) return;
    primitive.setAllCellsVisible(false);
    let targets = computeLayerCandidates();
    if (frustumCulling.value && targets.length > 0) {
        const planes = computeFrustumPlanes();
        if (planes) {
            // 体素包围球半径容差：半对角 + 半层高。
            const margin = Math.sqrt(
                (infoGrid.cellSizeM / 2) ** 2 + (layerHeight.value / 2) ** 2
            );
            targets = targets.filter((index) =>
                isInsideFrustum(cellWorldCenters[index] ?? Cartesian3.ZERO, planes, margin));
        }
    }
    if (targets.length > 0) {
        primitive.setCellsVisible(targets, true);
    }
    infoGrid.visible = targets.length;
}

/** 应用/清除单个编码（其全部层）的高亮颜色，并同步可见性与标签过滤。 */
function applyHighlight(item: PickedCellItem): void {
    if (!primitive) return;
    if (item.selected) {
        for (const index of item.indices) {
            selectedIndices.add(index);
            primitive.setCellColor(index, highlightColor.value, SELECTED_OPACITY);
        }
    } else {
        for (const index of item.indices) {
            selectedIndices.delete(index);
            primitive.setCellColor(index, cellColor.value);
        }
    }
    applyVisibility();
    updateLabels(lastCells);
}

/** 点击地图：拾取体素，添加到左侧按钮列表（选中高亮）或切换选中。 */
function toggleSelect(indices: number[], code: string): void {
    if (!primitive) return;
    const existing = pickedCells.value.find((item) => item.code === code);
    if (existing) {
        existing.selected = !existing.selected;
        applyHighlight(existing);
        return;
    }
    const item: PickedCellItem = { code, indices, selected: true };
    pickedCells.value = [...pickedCells.value, item];
    applyHighlight(item);
}

/** 点击左侧编码按钮：切换选中/未选中（选中高亮、未选中暗灰）。 */
function toggleCellByCode(code: string): void {
    const item = pickedCells.value.find((entry) => entry.code === code);
    if (!item) return;
    item.selected = !item.selected;
    applyHighlight(item);
}

/** 清空全部选中体素（左侧列表一并清空）。 */
function clearSelection(): void {
    if (!primitive) return;
    for (const index of selectedIndices) {
        primitive.setCellColor(index, cellColor.value);
    }
    selectedIndices = new Set<number>();
    pickedCells.value = [];
    applyVisibility();
    updateLabels(lastCells);
}

/** 删除全部网格。 */
function removeGrid(): void {
    if (!map) return;
    primitive?.destroy();
    map.viewer.scene.primitives.remove(primitive as never);
    primitive = undefined;
    lastCells = [];
    cellCount.value = 0;
    cellWorldCenters = [];
    infoGrid.total = 0;
    infoGrid.visible = 0;
    updateLabels([]);
}

/** 回到北京中心初始视角（90km 高、60° 俯角）。 */
function resetCameraView(): void {
    map?.viewer.camera.flyTo({
        destination: Cartesian3.fromDegrees(
            BEIJING_CENTER.longitude,
            BEIJING_CENTER.latitude,
            90000
        ),
        orientation: {
            heading: 0,
            pitch: -CesiumMath.toRadians(60),
            roll: 0
        }
    });
}

// ── 实时监控：FPS / 相机高度 / 自动级别 / 生成中心漂移 ─────────
let lastFrameStamp = 0;
let lastMonitorStamp = 0;
let fpsAccumulator = 0;
let fpsSamples = 0;
let monitorAccumulator = 0;

/** 相机移动/旋转/缩放时实时视锥剔除（只展示视域内体素）。 */
function onCameraChanged(): void {
    try {
        applyVisibility();
    } catch (error) {
        console.error('[BeidouGrid3DExample] 视锥剔除失败：', error);
    }
}

/** 渲染回调：异常必须被捕获，否则 Cesium 渲染循环会停止（相机无法操作）。 */
function onPostRender(): void {
    try {
        postRenderTick();
    } catch (error) {
        console.error('[BeidouGrid3DExample] postRender 处理失败：', error);
    }
}

function postRenderTick(): void {
    const now = performance.now();
    // 自定义近地钳制：相机不得低于地表（椭球面）1m，防止缩放穿入地下。
    if (map) {
        const camera = map.viewer.camera;
        const carto = camera.positionCartographic;
        if (carto && carto.height < 1) {
            camera.position = map.viewer.scene.globe.ellipsoid.cartographicToCartesian(
                new Cartographic(carto.longitude, carto.latitude, 1)
            );
        }
    }
    // FPS 统计（帧间隔倒数累加）。
    if (lastFrameStamp > 0) {
        const delta = now - lastFrameStamp;
        if (delta > 0) {
            fpsAccumulator += 1000 / delta;
            fpsSamples += 1;
        }
    }
    lastFrameStamp = now;

    // 每 500ms 检查一次：相机高度、自动级别、生成中心漂移。
    monitorAccumulator += now - lastMonitorStamp;
    lastMonitorStamp = now;
    if (monitorAccumulator < 500) return;
    monitorAccumulator = 0;

    fps.value = fpsSamples > 0 ? Math.round(fpsAccumulator / fpsSamples) : 0;
    fpsAccumulator = 0;
    fpsSamples = 0;

    const height = currentCameraHeightM();
    cameraHeightM.value = height;
    if (autoLevel.value) {
        // 带 15% 过渡滞回的级别判定，避免边界反复横跳。
        const level = heightToLevel(height, gridLevel.value);
        if (level !== gridLevel.value) {
            gridLevel.value = level;
            return; // watch(gridLevel) 会触发重建
        }
    }
    // 级别不变时，若相机地面投影偏移超过生成半径一半 → 以新中心重建。
    const ground = currentGroundProjection();
    const dLon = (ground.longitude - lastGridCenter.longitude) * 111320
        * Math.cos(CesiumMath.toRadians(ground.latitude));
    const dLat = (ground.latitude - lastGridCenter.latitude) * 110540;
    const drift = Math.sqrt(dLon * dLon + dLat * dLat);
    if (drift > Math.max(lastGridCenter.radius * 0.5, infoGrid.cellSizeM * 2)) {
        rebuildPrimitive();
    }
}

onMounted(() => {
    if (!mapElement.value) return;

    map = new WmcsViewer(mapElement.value, { navigation: true });
    // 贴地缩放：Cesium 的滚轮缩放是相对地心的指数缩放，近地时单步可达数千公里，
    // 一跳就穿过地球，再被碰撞检测弹回“地形高度+1m”（约 328m），形成缩放死锁。
    // 关闭内置碰撞检测，改为在渲染循环里手动钳制最低高度 1m，
    // 从而允许一路缩放到近地面（触发 9 级网格），且不会钻入地下。
    const cameraController = map.viewer.scene.screenSpaceCameraController;
    cameraController.enableCollisionDetection = false;
    cameraController.minimumZoomDistance = 1;
    labelCollection = new LabelCollection();
    map.viewer.scene.primitives.add(labelCollection);
    clickEventHandler = new ScreenSpaceEventHandler(map.viewer.scene.canvas);
    clickEventHandler.setInputAction(onMapClick, ScreenSpaceEventType.LEFT_CLICK);
    // 实时监控：FPS、相机高度、自动级别、生成中心漂移。
    map.viewer.scene.postRender.addEventListener(onPostRender);
    // 相机变化（平移/旋转/缩放）时实时视锥剔除，只展示视域内体素。
    map.viewer.camera.changed.addEventListener(onCameraChanged);
    map.viewer.camera.setView({
        destination: Cartesian3.fromDegrees(
            BEIJING_CENTER.longitude,
            BEIJING_CENTER.latitude,
            90000
        ),
        orientation: {
            heading: 0,
            pitch: -CesiumMath.toRadians(60),
            roll: 0
        }
    });

    rebuildPrimitive();
});

// 自动级别开关：开启时立即按当前相机高度切换级别。
watch(autoLevel, (enabled) => {
    if (enabled) {
        const level = heightToLevel(currentCameraHeightM(), gridLevel.value);
        if (level !== gridLevel.value) {
            gridLevel.value = level;
        }
    }
});

// 视锥剔除开关：重新应用可见性。
watch(frustumCulling, () => {
    applyVisibility();
});

// 网格级别 / 底面抬升变化 → 重建网格体。
watch([gridLevel, baseElevation], () => {
    rebuildPrimitive();
});

// 总层数变化：修正范围/展示层不越界并重建。
watch(totalLayers, (n) => {
    layerFrom.value = Math.min(layerFrom.value, n);
    layerTo.value = Math.min(layerTo.value, n);
    displayLayers.value = displayLayers.value.filter((v) => v <= n);
    rebuildPrimitive();
});

/**
 * 范围下拉显式应用（用户操作才触发）：把展示层设为第 X ~ 第 Y 层的连续区间。
 * 与多选勾选互不干扰：勾选哪个就展示哪个，不会被强制展开为连续区间。
 */
function applyLayerRange(from: number, to: number): void {
    const f = Math.max(Math.min(from, to), 1);
    const t = Math.min(Math.max(from, to), totalLayers.value);
    layerFrom.value = f;
    layerTo.value = t;
    displayLayers.value = Array.from({ length: t - f + 1 }, (_, i) => f + i);
}

// 展示层（多选）切换：仅同步范围下拉的显示（min/max），重建按需生成层。
watch(displayLayers, () => {
    const layers = [...displayLayers.value].sort((a, b) => a - b);
    const f = layers[0] ?? 1;
    const t = layers[layers.length - 1] ?? 1;
    if (layerFrom.value !== f) layerFrom.value = f;
    if (layerTo.value !== t) layerTo.value = t;
    rebuildPrimitive();
}, { deep: true });

// 样式变化 → 运行时更新，无需重建。
watch(cellColor, (color) => {
    primitive?.setColor(color);
    // 重新应用选中高亮（全量改色会覆盖高亮），透明度固定 0.2。
    for (const index of selectedIndices) {
        primitive?.setCellColor(index, highlightColor.value, SELECTED_OPACITY);
    }
});

watch(cellOpacity, (opacity) => {
    primitive?.setOpacity(opacity);
    // 整体透明度变化会覆盖全部实例 alpha，需重放高亮固定透明度。
    for (const index of selectedIndices) {
        primitive?.setCellColor(index, highlightColor.value, SELECTED_OPACITY);
    }
});

watch(wireframeColor, () => {
    primitive?.setWireframe({ color: resolveWireframeColor() });
});

watch(wireframeWidth, (width) => {
    primitive?.setWireframe({ width });
});

watch(wireframeEnabled, (show) => {
    primitive?.setWireframe({ show });
});

watch(showGrid, (show) => {
    primitive?.setShow(show);
});

// 中心编码标签样式变化 → 更新标签，无需重建。
watch([labelVisible, labelColor], () => {
    updateLabels(lastCells);
});

// 只显示选中体素开关：同步可见性与编码标签（未选中的标签不显示）。
watch(onlySelected, () => {
    applyVisibility();
    updateLabels(lastCells);
});

onBeforeUnmount(() => {
    clickEventHandler?.destroy();
    clickEventHandler = undefined;
    if (map) {
        map.viewer.scene.postRender.removeEventListener(onPostRender);
        map.viewer.camera.changed.removeEventListener(onCameraChanged);
    }
    primitive?.destroy();
    primitive = undefined;
    if (labelCollection && map) {
        map.viewer.scene.primitives.remove(labelCollection);
        labelCollection.destroy();
        labelCollection = undefined;
    }
    map?.destroy();
    map = undefined;
});
</script>

<template>
    <div class="beidou-grid3d-example">
        <div ref="mapElement" class="beidou-grid3d-example__map" />

        <aside class="pick-panel" aria-label="选中体素">
            <header class="pick-panel__head">
                <div>
                    <p class="eyebrow">PICKED CELLS</p>
                    <h2>选中体素</h2>
                </div>
                <span class="pick-panel__count">已选 {{ selectedCount }} 个</span>
            </header>
            <div class="pick-panel__row">
                <label class="pick-panel__color">
                    <span>高亮颜色</span>
                    <input v-model="highlightColor" type="color" aria-label="高亮颜色">
                </label>
                <label class="pick-panel__only">
                    <input v-model="onlySelected" type="checkbox" role="switch" aria-label="只显示选中体素">
                    <span>只显示选中</span>
                </label>
            </div>
            <div class="pick-panel__buttons">
                <button v-for="item in pickedCells" :key="item.code" type="button" class="pick-chip"
                    :class="{ 'pick-chip--active': item.selected }" @click="toggleCellByCode(item.code)">
                    {{ item.code }}
                </button>
                <p v-if="pickedCells.length === 0" class="grid-note">
                    点击地图体素添加；点击按钮切换选中（高亮 / 暗灰）。
                </p>
            </div>
            <p class="grid-note">选中体素填充透明度固定 20%。</p>
            <button type="button" class="grid-btn grid-btn--small" :disabled="pickedCells.length === 0"
                @click="clearSelection">
                清空全部
            </button>
        </aside>

        <aside class="grid-panel" aria-label="GPU 实例化 3D 网格设置">
            <header class="grid-panel__header">
                <div>
                    <p class="eyebrow">GPU INSTANCING · 1 DRAW CALL</p>
                    <h2>3D 网格设置</h2>
                </div>
                <output class="grid-panel__stats" aria-live="polite">
                    <strong>{{ cellCount.toLocaleString() }}</strong>
                    <span>个网格单元</span>
                </output>
            </header>

            <nav class="panel-tabs" aria-label="设置分类">
                <button v-for="tab in PANEL_TABS" :key="tab.key" type="button" class="panel-tab"
                    :class="{ 'panel-tab--active': activeTab === tab.key }" :aria-pressed="activeTab === tab.key"
                    @click="activeTab = tab.key">
                    {{ tab.label }}
                </button>
            </nav>

            <section v-show="activeTab === 'info'" class="grid-group grid-group--info" aria-label="实时监控">
                <dl class="info-list">
                    <div class="info-row">
                        <dt>相机高度</dt>
                        <dd>{{ cameraHeightLabel }}</dd>
                    </div>
                    <div class="info-row">
                        <dt>当前级别</dt>
                        <dd>{{ gridLevel }} 级 · {{ LEVEL_LABELS[gridLevel] }}</dd>
                    </div>
                    <div class="info-row">
                        <dt>级别高度区间</dt>
                        <dd>{{ levelRangeLabel }}</dd>
                    </div>
                    <div class="info-row">
                        <dt>生成时间</dt>
                        <dd>{{ generateTimeMs }} ms · {{ lastGeneratedAt }}</dd>
                    </div>
                    <div class="info-row">
                        <dt>FPS</dt>
                        <dd>{{ fps }}</dd>
                    </div>
                    <div class="info-row">
                        <dt>网格尺寸</dt>
                        <dd>{{ infoGrid.cols }} × {{ infoGrid.rows }} 列 · 格约 {{ cellSizeLabel }} · 高 {{ cellHeightLabel
                            }}</dd>
                    </div>
                    <div class="info-row">
                        <dt>实例/可见</dt>
                        <dd>{{ infoGrid.total.toLocaleString() }} / {{ infoGrid.visible.toLocaleString() }}</dd>
                    </div>
                    <div class="info-row">
                        <dt>生成中心</dt>
                        <dd>{{ infoGrid.centerLon.toFixed(3) }}°E, {{ infoGrid.centerLat.toFixed(3) }}°N</dd>
                    </div>
                </dl>
                <button type="button" class="grid-btn grid-btn--accent grid-btn--block" @click="resetCameraView">
                    回到初始视角
                </button>
            </section>

            <section v-show="activeTab === 'grid'" class="grid-group" aria-label="网格配置">
                <p class="grid-note">
                    九级经纬度网格 · 相机地面投影为中心<br>
                    层高随级别变化 · 编码 = 九级编码+H层号
                </p>
                <label class="grid-field grid-field--row">
                    <span>自动级别（按相机高度）</span>
                    <input v-model="autoLevel" type="checkbox" role="switch" aria-label="自动级别">
                </label>
                <label class="grid-field">
                    <span>网格级别</span>
                    <div class="grid-field__control">
                        <select v-model.number="gridLevel" class="grid-field__select" :disabled="autoLevel">
                            <option v-for="o in LEVEL_OPTIONS" :key="o.level" :value="o.level">
                                {{ o.label }}
                            </option>
                        </select>
                        <small>{{ description }}</small>
                    </div>
                </label>
                <label class="grid-field">
                    <span>底面抬升（米）</span>
                    <div class="grid-field__control">
                        <select v-model.number="baseElevation" class="grid-field__select">
                            <option v-for="b in BASE_ELEVATION_OPTIONS" :key="b" :value="b">{{ b }}</option>
                        </select>
                        <small>H1 为抬升 ~ 抬升+层高（当前 {{ layerHeightLabel }}）</small>
                    </div>
                </label>
                <label class="grid-field">
                    <span>总层数（层高随级别）</span>
                    <div class="grid-field__control">
                        <select v-model.number="totalLayers" class="grid-field__select">
                            <option v-for="n in LAYER_COUNT_OPTIONS" :key="n" :value="n">
                                H1~H{{ n }}（至 {{ formatHeightM(n * layerHeight) }}）
                            </option>
                        </select>
                    </div>
                </label>
                <div class="grid-field">
                    <span>展示层范围（第 X 层 ~ 第 Y 层）</span>
                    <div class="grid-field__range">
                        <select :value="layerFrom" class="grid-field__select"
                            @change="applyLayerRange(Number(($event.target as HTMLSelectElement).value), layerTo)">
                            <option v-for="n in layerRangeOptions" :key="n" :value="n">H{{ n }}</option>
                        </select>
                        <span class="grid-field__range-sep">~</span>
                        <select :value="layerTo" class="grid-field__select"
                            @change="applyLayerRange(layerFrom, Number(($event.target as HTMLSelectElement).value))">
                            <option v-for="n in layerRangeOptions" :key="n" :value="n">H{{ n }}</option>
                        </select>
                    </div>
                    <small>
                        当前展示 H{{ Math.min(layerFrom, layerTo) }} ~ H{{ Math.max(layerFrom, layerTo) }}
                        （{{ formatHeightM((Math.min(layerFrom, layerTo) - 1) * layerHeight) }} ~
                        {{ formatHeightM(Math.max(layerFrom, layerTo) * layerHeight) }}）
                    </small>
                </div>
                <div class="grid-field">
                    <span>展示高度层（多选）</span>
                    <div class="grid-field__layers">
                        <label v-for="n in totalLayers" :key="n" class="grid-field__layer-option">
                            <input v-model="displayLayers" type="checkbox" :value="n">
                            <span>H{{ n }}（{{ formatHeightM((n - 1) * layerHeight) }}~{{ formatHeightM(n * layerHeight)
                            }}）</span>
                        </label>
                    </div>
                    <div class="grid-field__layer-actions">
                        <button type="button" class="grid-btn grid-btn--tiny" @click="selectAllLayers">
                            全选
                        </button>
                        <button type="button" class="grid-btn grid-btn--tiny" @click="displayLayers = [1]">
                            仅第一层
                        </button>
                        <button type="button" class="grid-btn grid-btn--tiny" @click="displayLayers = []">
                            清空
                        </button>
                    </div>
                </div>
                <label class="grid-field grid-field--row">
                    <span>只展示视域内体素</span>
                    <input v-model="frustumCulling" type="checkbox" role="switch" aria-label="只展示视域内体素">
                </label>
            </section>

            <section v-show="activeTab === 'style'" class="grid-group" aria-label="样式配置">
                <label class="grid-field grid-field--row">
                    <span>填充颜色</span>
                    <input v-model="cellColor" type="color" aria-label="体素填充颜色">
                </label>
                <label class="grid-field">
                    <span>填充透明度 {{ Math.round(cellOpacity * 100) }}%</span>
                    <div class="grid-field__control">
                        <input v-model.number="cellOpacity" type="range" min="0" max="1" step="0.05">
                    </div>
                </label>
                <label class="grid-field grid-field--row">
                    <span>显示边框</span>
                    <input v-model="wireframeEnabled" type="checkbox" role="switch" aria-label="显示边框">
                </label>
                <label class="grid-field grid-field--row">
                    <span>边框颜色（永远显示 · 不透明）</span>
                    <input v-model="wireframeColor" type="color" aria-label="边框颜色">
                </label>
                <label class="grid-field">
                    <span>边框宽度 {{ wireframeWidth.toFixed(1) }} px</span>
                    <div class="grid-field__control">
                        <input v-model.number="wireframeWidth" type="range" min="1" max="4" step="0.5">
                    </div>
                </label>
                <label class="grid-field grid-field--row">
                    <span>显示中心编码</span>
                    <input v-model="labelVisible" type="checkbox" role="switch" aria-label="显示中心编码">
                </label>
                <label class="grid-field grid-field--row">
                    <span>编码颜色</span>
                    <input v-model="labelColor" type="color" aria-label="编码颜色">
                </label>
            </section>

            <section class="grid-group grid-group--actions" aria-label="操作">
                <div class="grid-actions">
                    <button type="button" class="grid-btn grid-btn--primary" @click="rebuildPrimitive">
                        生成网格
                    </button>
                    <button type="button" class="grid-btn grid-btn--danger" :disabled="!primitive" @click="removeGrid">
                        删除网格
                    </button>
                </div>
            </section>
        </aside>
    </div>
</template>

<style scoped>
.beidou-grid3d-example {
    position: relative;
    height: 100%;
    overflow: hidden;
    background: #101820;
}

.beidou-grid3d-example__map {
    height: 100%;
}

.pick-panel {
    position: absolute;
    z-index: 3;
    top: 12px;
    left: 12px;
    bottom: 12px;
    display: flex;
    width: 232px;
    flex-direction: column;
    gap: 8px;
    padding: 14px;
    border: 1px solid rgb(255 255 255 / 22%);
    border-radius: 8px;
    color: #f4f8fa;
    background: rgb(14 25 32 / 92%);
    box-shadow: 0 7px 20px rgb(0 0 0 / 24%);
    backdrop-filter: blur(8px);
}

.pick-panel__head {
    display: flex;
    align-items: flex-end;
    justify-content: space-between;
    gap: 10px;
}

.pick-panel__head .eyebrow {
    margin: 0 0 4px;
    color: #7ea7b8;
    font-size: 10px;
    letter-spacing: 0.08em;
}

.pick-panel__head h2 {
    margin: 0;
    font-size: 16px;
    font-weight: 600;
}

.pick-panel__count {
    color: #67d5ff;
    font-size: 12px;
    white-space: nowrap;
}

.pick-panel__row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
}

.pick-panel__color {
    display: flex;
    align-items: center;
    gap: 8px;
    color: #b8c8ce;
    font-size: 11px;
}

.pick-panel__only {
    display: flex;
    align-items: center;
    gap: 8px;
    color: #b8c8ce;
    font-size: 11px;
    cursor: pointer;
}

.pick-panel__only input[type='checkbox'] {
    accent-color: #ff9500;
}

.pick-panel__color input[type='color'] {
    width: 42px;
    height: 24px;
    padding: 2px;
    border: 1px solid rgb(255 255 255 / 22%);
    border-radius: 4px;
    background: #17272f;
}

.pick-panel__buttons {
    display: flex;
    flex: 1;
    align-content: flex-start;
    flex-wrap: wrap;
    gap: 6px;
    min-height: 0;
    overflow-y: auto;
    padding: 4px 2px;
}

.pick-chip {
    height: 24px;
    padding: 0 10px;
    border: 1px solid rgb(255 255 255 / 20%);
    border-radius: 12px;
    color: #9aa7ae;
    background: #1c2b33;
    font-size: 11px;
    font-family: ui-monospace, Consolas, monospace;
    cursor: pointer;
    transition: color 0.12s, background 0.12s, border-color 0.12s;
}

.pick-chip--active {
    border-color: #ff9500;
    color: #fff;
    background: #ff9500;
}

.pick-chip--active:hover {
    background: #ffab33;
}

.pick-chip:not(.pick-chip--active):hover {
    color: #d7e2e8;
    border-color: rgb(255 255 255 / 42%);
}

.grid-panel {
    position: absolute;
    z-index: 3;
    top: 12px;
    right: 12px;
    bottom: 12px;
    display: flex;
    width: 252px;
    flex-direction: column;
    overflow-y: auto;
    padding: 14px;
    border: 1px solid rgb(255 255 255 / 22%);
    border-radius: 8px;
    color: #f4f8fa;
    background: rgb(14 25 32 / 92%);
    box-shadow: 0 7px 20px rgb(0 0 0 / 24%);
    backdrop-filter: blur(8px);
}

.grid-panel__header {
    display: flex;
    align-items: flex-end;
    justify-content: space-between;
    gap: 10px;
    margin-bottom: 4px;
}

.grid-panel__header .eyebrow {
    margin: 0 0 4px;
    color: #7ea7b8;
    font-size: 10px;
    letter-spacing: 0.08em;
}

.grid-panel__header h2 {
    margin: 0;
    font-size: 16px;
    font-weight: 600;
}

.grid-panel__stats {
    display: flex;
    flex-direction: column;
    align-items: flex-end;
    color: #67d5ff;
    white-space: nowrap;
}

.grid-panel__stats strong {
    font-size: 20px;
    line-height: 1.1;
}

.grid-panel__stats span {
    color: #b8c8ce;
    font-size: 10px;
}

/* 右侧面板分页 */
.panel-tabs {
    display: flex;
    gap: 4px;
    margin-bottom: 4px;
    padding: 3px;
    border: 1px solid rgb(255 255 255 / 12%);
    border-radius: 6px;
    background: rgb(8 17 22 / 55%);
}

.panel-tab {
    flex: 1;
    padding: 5px 0;
    border: 0;
    border-radius: 4px;
    color: #7ea7b8;
    background: transparent;
    font-size: 11px;
    cursor: pointer;
    transition: color 0.12s, background 0.12s;
}

.panel-tab:hover {
    color: #d7e2e8;
}

.panel-tab--active {
    color: #0b1419;
    background: #67d5ff;
    font-weight: 600;
}

.grid-group--info {
    border-color: rgb(103 213 255 / 38%);
}

.info-list {
    display: grid;
    gap: 5px;
    margin: 0;
}

.info-row {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 8px;
}

.info-row dt {
    color: #7ea7b8;
    font-size: 10px;
    white-space: nowrap;
}

.info-row dd {
    margin: 0;
    color: #67d5ff;
    font-family: ui-monospace, Consolas, monospace;
    font-size: 11px;
    text-align: right;
}

.grid-group {
    padding: 10px 0;
    border-top: 1px solid rgb(255 255 255 / 12%);
}

.grid-group h3 {
    margin: 0 0 10px;
    color: #9db8c2;
    font-size: 11px;
    font-weight: 600;
    letter-spacing: 0.06em;
}

.grid-field {
    display: grid;
    gap: 6px;
    margin-bottom: 10px;
}

.grid-note {
    margin: 0 0 12px;
    color: #8fb2c0;
    font-size: 11px;
    line-height: 1.6;
}

.grid-btn--small {
    height: 22px;
    padding: 0 10px;
    border: 1px solid rgb(255 255 255 / 22%);
    border-radius: 4px;
    color: #f4f8fa;
    background: #23404c;
    font-size: 11px;
    cursor: pointer;
}

.grid-btn--small:disabled {
    opacity: 0.4;
    cursor: not-allowed;
}

.grid-field__select {
    width: 100%;
    height: 28px;
    padding: 0 8px;
    border: 1px solid rgb(255 255 255 / 22%);
    border-radius: 4px;
    color: #f4f8fa;
    background: #17272f;
    font-size: 12px;
}

.grid-field__layers {
    display: flex;
    align-content: flex-start;
    flex-wrap: wrap;
    gap: 6px 10px;
    max-height: 200px;
    overflow-y: auto;
    padding: 6px 8px;
    border: 1px solid rgb(255 255 255 / 14%);
    border-radius: 4px;
    background: #17272f;
}

.grid-field__range {
    display: flex;
    align-items: center;
    gap: 8px;
}

.grid-field__range .grid-field__select {
    flex: 1;
}

.grid-field__range-sep {
    color: #7ea7b8;
    font-size: 12px;
}

.grid-field__layer-option {
    display: flex;
    align-items: center;
    gap: 4px;
    color: #b8c8ce;
    font-size: 11px;
    cursor: pointer;
}

.grid-field__layer-option input[type='radio'] {
    accent-color: #67d5ff;
}

.grid-field__layer-option input[type='checkbox'] {
    accent-color: #67d5ff;
}

.grid-field__layer-actions {
    display: flex;
    gap: 8px;
    margin-top: 6px;
}

.grid-btn--tiny {
    padding: 2px 10px;
    border: 1px solid rgb(255 255 255 / 22%);
    border-radius: 10px;
    color: #b8c8ce;
    background: #1c2b33;
    font-size: 10px;
    cursor: pointer;
}

.grid-btn--tiny:hover {
    color: #fff;
    border-color: rgb(255 255 255 / 45%);
}

.grid-field>span {
    color: #b8c8ce;
    font-size: 11px;
    line-height: 1;
}

.grid-field__control {
    display: grid;
    gap: 3px;
}

.grid-field__control small {
    color: #78909a;
    font-size: 10px;
}

.grid-field input[type='number'] {
    width: 100%;
    height: 28px;
    padding: 0 8px;
    border: 1px solid rgb(255 255 255 / 22%);
    border-radius: 4px;
    color: #f4f8fa;
    background: #17272f;
    font-size: 12px;
}

.grid-field input[type='range'] {
    width: 100%;
    height: 22px;
    margin: 0;
    accent-color: #67d5ff;
}

.grid-field input[type='color'] {
    width: 46px;
    height: 26px;
    padding: 2px;
    border: 1px solid rgb(255 255 255 / 22%);
    border-radius: 4px;
    background: #17272f;
    cursor: pointer;
}

.grid-field--row {
    grid-template-columns: 1fr auto;
    align-items: center;
    gap: 8px;
}

.grid-field input[type='checkbox'] {
    position: relative;
    width: 38px;
    height: 20px;
    margin: 0;
    border: 1px solid rgb(255 255 255 / 30%);
    border-radius: 10px;
    appearance: none;
    background: #52616a;
    cursor: pointer;
    transition: background-color 160ms ease;
}

.grid-field input[type='checkbox']::after {
    position: absolute;
    top: 2px;
    left: 2px;
    width: 14px;
    height: 14px;
    border-radius: 50%;
    background: #ffffff;
    box-shadow: 0 1px 3px rgb(0 0 0 / 35%);
    content: '';
    transition: transform 160ms ease;
}

.grid-field input[type='checkbox']:checked {
    border-color: #67d5ff;
    background: #2c6e8f;
}

.grid-field input[type='checkbox']:checked::after {
    transform: translateX(18px);
}

.grid-actions {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 8px;
}

.grid-btn {
    height: 32px;
    border: 1px solid transparent;
    border-radius: 4px;
    color: #ffffff;
    font-size: 12px;
    cursor: pointer;
    transition: filter 120ms ease;
}

.grid-btn:hover {
    filter: brightness(1.1);
}

.grid-btn--primary {
    background: #2e7d43;
}

.grid-btn--accent {
    background: #1f5c37;
}

.grid-btn--block {
    width: 100%;
    margin-top: 10px;
}

.grid-btn--danger {
    background: #b33a3a;
}

.grid-group--actions {
    margin-top: auto;
    padding-top: 10px;
    border-top: 1px solid rgb(255 255 255 / 12%);
}

.grid-btn:disabled {
    opacity: 0.45;
    cursor: not-allowed;
    filter: none;
}
</style>
