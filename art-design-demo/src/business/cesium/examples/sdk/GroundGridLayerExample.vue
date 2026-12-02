<script setup lang="ts">
import {
  GEOGRAPHIC_GRID_DEFINITIONS,
  GroundGridLayer,
  WmcsViewer,
  getGeographicGridCode,
  getGeographicGridDefinition,
  type GroundGridCornerName,
  type GroundGridLayerOptions,
  type GroundGridSelectedCell,
  type GroundGridSelectionMode,
  type GeographicGridLevel,
  type GeographicGridLevelMode
} from '@wmcs/cesium';
import {
  Cartesian2,
  Cartesian3,
  Cartographic,
  Color,
  HeightReference,
  HorizontalOrigin,
  Math as CesiumMath,
  VerticalOrigin
} from 'cesium';
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';

const TAOYUAN_AIRPORT = {
  longitude: 121 + 14 / 60 + 41.334 / 3600,
  latitude: 25 + 4 / 60 + 55.218 / 3600
};

const mapElement = ref<HTMLElement>();
const levelMode = ref<GeographicGridLevelMode>(1);
const lineColor = ref('#ffffff');
const lineWidth = ref(1);
const lineOpacity = ref(0.5);
const showGridLabels = ref(true);
const labelColor = ref('#ffffff');
const labelBackgroundColor = ref('rgba(12, 19, 24, 0.62)');
const labelFont = ref('11px Consolas, monospace');
const maximumAutoCells = ref(24);
const maximumLines = ref(1500);
const maximumLabels = ref(500);
const gridVisible = ref(true);
const antiAlias = ref(true);
// 选中模式：'off' 不点选 / 'single' 单选点选 / 'multiple' 多选点选（单选、多选互斥）。
const selectionMode = ref<GroundGridSelectionMode | 'off'>('single');
const singleSelect = computed({
  get: () => selectionMode.value === 'single',
  set: (enabled: boolean) => {
    selectionMode.value = enabled ? 'single' : 'off';
  }
});
const multiSelect = computed({
  get: () => selectionMode.value === 'multiple',
  set: (enabled: boolean) => {
    selectionMode.value = enabled ? 'multiple' : 'off';
  }
});
const selectionFillColor = ref('#ff9500');
const selectionOpacity = ref(0.2);
const selectionOutlineColor = ref('#ff9500');
const selectionOutlineOpacity = ref(1);
const selectionOutlineWidth = ref(3);
const activeLevel = ref<GeographicGridLevel>(1);
const panelExpanded = ref(true);
const renderStatus = ref('');
const pickedCell = ref<GroundGridSelectedCell>();
// 多选集合（由 SDK onSelectionChange 回推，与图层内部状态保持同源）。
const selectedCells = ref<GroundGridSelectedCell[]>([]);
// 最近一次多选点击的切换结果：true 表示新增选中、false 表示取消选中。
const lastToggleSelected = ref<boolean>();
const clickedPoint = ref<{ longitude: number; latitude: number }>();
const pickDebugText = ref('');
const codeLevel = computed<GeographicGridLevel>(() =>
  levelMode.value === 'auto' ? activeLevel.value : levelMode.value
);
const activeDefinition = computed(() => getGeographicGridDefinition(codeLevel.value));
const gridCode = computed(() => getGeographicGridCode(
  TAOYUAN_AIRPORT.longitude,
  TAOYUAN_AIRPORT.latitude,
  codeLevel.value
));
const CORNER_LABELS: Record<GroundGridCornerName, string> = {
  northwest: '西北',
  northeast: '东北',
  southeast: '东南',
  southwest: '西南'
};

let map: WmcsViewer | undefined;
let gridLayer: GroundGridLayer | undefined;
let rebuildTimer: ReturnType<typeof setTimeout> | undefined;
let removeCanvasListeners: (() => void) | undefined;

// 点选位移容差（像素）：按下与抬起的距离超过该值即视为拖动（平移/旋转），不参与点选。
const CLICK_MOVE_TOLERANCE = 5;

onMounted(() => {
  if (!mapElement.value) return;

  // 每个 Playground 示例独立创建 Viewer，并在卸载时完整释放。
  map = new WmcsViewer(mapElement.value, {
    navigation: true
    //  earthColor: {
    //   enabled: true,
    //   color: '#1d5f74'
    // }
  });
  focusSelectedLevel(false);
  addAirportMarker();

  gridLayer = map.createGroundGridLayer(groundGridOptions());

  // playground 自己创建点选事件：先取地表经纬度，再交给 SDK selectAt / toggleAt。
  // 不用 DOM click：拖动地图（平移/旋转）后浏览器仍会补发 click，导致松手时误选中，
  // 因此改成 pointerdown / pointerup 自行比较位移，超过容差直接跳过。
  const canvas = map.viewer.canvas;
  let pointerDownPosition: { x: number; y: number } | undefined;
  const onCanvasPointerDown = (event: PointerEvent): void => {
    pointerDownPosition = { x: event.clientX, y: event.clientY };
  };
  const onCanvasPointerUp = (event: PointerEvent): void => {
    const down = pointerDownPosition;
    pointerDownPosition = undefined;
    if (selectionMode.value === 'off' || !down) return;
    const moved = Math.hypot(event.clientX - down.x, event.clientY - down.y);
    if (moved > CLICK_MOVE_TOLERANCE) return; // 拖动地图：不参与点选
    const rect = canvas.getBoundingClientRect();
    const position = new Cartesian2(
      event.clientX - rect.left,
      event.clientY - rect.top
    );
    const point = pickPointOnCanvas(position);
    if (!point) return;
    clickedPoint.value = point;
    if (selectionMode.value === 'multiple') {
      // 多选：已选中则取消、未选中则追加（SDK 内部按级别 + 范围去重）。
      const result = gridLayer?.toggleAt(point.longitude, point.latitude);
      if (!result) return;
      pickedCell.value = result.cell;
      lastToggleSelected.value = result.selected;
      return;
    }
    pickedCell.value = gridLayer?.selectAt(point.longitude, point.latitude);
    lastToggleSelected.value = true;
  };
  canvas.addEventListener('pointerdown', onCanvasPointerDown);
  canvas.addEventListener('pointerup', onCanvasPointerUp);
  removeCanvasListeners = () => {
    canvas.removeEventListener('pointerdown', onCanvasPointerDown);
    canvas.removeEventListener('pointerup', onCanvasPointerUp);
  };
});

// 单选 / 多选互斥：切换时同步到 SDK，关闭点选则清空当前选中高亮。
watch(selectionMode, (mode) => {
  if (mode === 'off') {
    renderStatus.value = '';
    gridLayer?.clearSelection();
    pickedCell.value = undefined;
    lastToggleSelected.value = undefined;
    return;
  }
  gridLayer?.setSelectionMode(mode);
});

watch(levelMode, () => {
  renderStatus.value = '';
  gridLayer?.setLevel(levelMode.value);
  if (levelMode.value !== 'auto') focusSelectedLevel(true);
});

watch([lineColor, lineWidth, lineOpacity], () => {
  gridLayer?.setStyle({
    color: lineColor.value,
    width: lineWidth.value,
    opacity: lineOpacity.value
  });
});

watch(showGridLabels, (showLabels) => {
  gridLayer?.setShowLabels(showLabels);
});

watch(gridVisible, (visible) => {
  gridLayer?.setShow(visible);
  if (!visible) pickedCell.value = undefined;
});

watch([clickedPoint, pickedCell, lastToggleSelected, selectedCells], () => {
  const text = buildPickDebugText();
  pickDebugText.value = text ?? '';
});

watch(
  [
    selectionFillColor,
    selectionOpacity,
    selectionOutlineColor,
    selectionOutlineOpacity,
    selectionOutlineWidth
  ],
  () => {
    gridLayer?.setSelectionStyle({
      fillColor: selectionFillColor.value,
      fillOpacity: selectionOpacity.value,
      outlineColor: selectionOutlineColor.value,
      outlineOpacity: selectionOutlineOpacity.value,
      outlineWidth: selectionOutlineWidth.value
    });
  }
);

watch(
  [
    labelColor,
    labelBackgroundColor,
    labelFont,
    maximumAutoCells,
    maximumLines,
    maximumLabels,
    antiAlias
  ],
  () => scheduleLayerRebuild()
);

onBeforeUnmount(() => {
  if (rebuildTimer !== undefined) clearTimeout(rebuildTimer);
  removeCanvasListeners?.();
  gridLayer = undefined;
  map?.destroy();
  map = undefined;
});

function focusSelectedLevel(animated: boolean): void {
  if (!map || levelMode.value === 'auto') return;
  const definition = getGeographicGridDefinition(levelMode.value);
  // 保持约 6 个网格跨度，既能辨认贴地线，也能完整显示单元编码。
  const height = Math.max(definition.resolutionDegrees * 111_320 * 6, 20);
  const view = {
    destination: Cartesian3.fromDegrees(
      TAOYUAN_AIRPORT.longitude,
      TAOYUAN_AIRPORT.latitude,
      height
    ),
    orientation: {
      heading: 0,
      pitch: -CesiumMath.PI_OVER_TWO,
      roll: 0
    }
  };

  if (animated) {
    map.viewer.camera.flyTo({
      ...view,
      duration: 0.65,
      complete: () => {
        renderStatus.value = '';
        gridLayer?.refresh();
      }
    });
  } else {
    map.viewer.camera.setView(view);
  }
}

function addAirportMarker(): void {
  map?.viewer.entities.add({
    id: 'taoyuan-airport-grid-reference',
    position: Cartesian3.fromDegrees(TAOYUAN_AIRPORT.longitude, TAOYUAN_AIRPORT.latitude),
    point: {
      pixelSize: 8,
      color: Color.fromCssColorString('#ffd166'),
      heightReference: HeightReference.CLAMP_TO_GROUND,
      disableDepthTestDistance: Number.POSITIVE_INFINITY
    },
    label: {
      text: '桃园机场',
      font: '12px Microsoft YaHei, sans-serif',
      fillColor: Color.WHITE,
      pixelOffset: new Cartesian2(0, -18),
      horizontalOrigin: HorizontalOrigin.CENTER,
      verticalOrigin: VerticalOrigin.BOTTOM,
      heightReference: HeightReference.CLAMP_TO_GROUND,
      disableDepthTestDistance: Number.POSITIVE_INFINITY
    }
  });
}

function groundGridOptions(): GroundGridLayerOptions {
  return {
    level: levelMode.value,
    color: lineColor.value,
    width: lineWidth.value,
    opacity: lineOpacity.value,
    showLabels: showGridLabels.value,
    labelColor: labelColor.value,
    labelBackgroundColor: labelBackgroundColor.value,
    labelFont: labelFont.value,
    maximumAutoCells: maximumAutoCells.value,
    maximumLines: maximumLines.value,
    maximumLabels: maximumLabels.value,
    show: gridVisible.value,
    antiAlias: antiAlias.value,
    selectionMode: selectionMode.value === 'multiple' ? 'multiple' : 'single',
    selectionStyle: {
      fillColor: selectionFillColor.value,
      fillOpacity: selectionOpacity.value,
      outlineColor: selectionOutlineColor.value,
      outlineOpacity: selectionOutlineOpacity.value,
      outlineWidth: selectionOutlineWidth.value
    },
    onLevelChange: (level) => {
      activeLevel.value = level;
    },
    onSelect: (cell) => {
      pickedCell.value = cell;
    },
    onSelectionChange: (cells) => {
      selectedCells.value = cells;
    },
    onRenderLimitExceeded: ({ level, estimatedLineCount }) => {
      renderStatus.value =
        `L${level} 当前视域需绘制 ${estimatedLineCount} 条线，可调高 maximumLines 或放大地图`;
    }
  };
}

/** 构造期固定配置变化后重建图层：销毁旧图层并按当前全部配置重新创建。 */
function rebuildGridLayer(): void {
  if (!map) return;
  renderStatus.value = '';
  pickedCell.value = undefined;
  lastToggleSelected.value = undefined;
  selectedCells.value = [];
  gridLayer?.destroy();
  gridLayer = undefined;
  gridLayer = map.createGroundGridLayer(groundGridOptions());
}

function scheduleLayerRebuild(): void {
  if (!gridLayer) return;
  if (rebuildTimer !== undefined) clearTimeout(rebuildTimer);
  rebuildTimer = setTimeout(() => {
    rebuildTimer = undefined;
    rebuildGridLayer();
  }, 250);
}

function resetConfig(): void {
  levelMode.value = 1;
  lineColor.value = '#ffffff';
  lineWidth.value = 1;
  lineOpacity.value = 0.5;
  showGridLabels.value = true;
  labelColor.value = '#ffffff';
  labelBackgroundColor.value = 'rgba(12, 19, 24, 0.62)';
  labelFont.value = '11px Consolas, monospace';
  maximumAutoCells.value = 24;
  maximumLines.value = 1500;
  maximumLabels.value = 500;
  gridVisible.value = true;
  antiAlias.value = true;
  selectionMode.value = 'single';
  selectionFillColor.value = '#ff9500';
  selectionOpacity.value = 0.2;
  selectionOutlineColor.value = '#ff9500';
  selectionOutlineOpacity.value = 1;
  selectionOutlineWidth.value = 3;
  renderStatus.value = '';
  pickedCell.value = undefined;
  lastToggleSelected.value = undefined;
  selectedCells.value = [];
}

function cornerLabel(name: GroundGridCornerName): string {
  return CORNER_LABELS[name] ?? name;
}

/** 调试：把屏幕坐标按与 SDK 相同的拾取顺序换算成地表经纬度。 */
function pickPointOnCanvas(
  position: Cartesian2
): { longitude: number; latitude: number } | undefined {
  if (!map) return undefined;
  const scene = map.viewer.scene;
  const fromCarto = (cartographic: Cartographic) => ({
    longitude: CesiumMath.toDegrees(cartographic.longitude),
    latitude: CesiumMath.toDegrees(cartographic.latitude)
  });

  if (scene.pickPositionSupported) {
    const depthPoint = scene.pickPosition(position);
    if (depthPoint) return fromCarto(Cartographic.fromCartesian(depthPoint));
  }

  const ray = scene.camera.getPickRay(position);
  if (ray) {
    const globePoint = scene.globe.pick(ray, scene);
    if (globePoint) return fromCarto(Cartographic.fromCartesian(globePoint));
  }

  const ellipsoidPoint = scene.camera.pickEllipsoid(position);
  if (ellipsoidPoint) {
    const carto = Cartographic.fromCartesian(ellipsoidPoint);
    const terrainHeight = scene.globe.getHeight(carto);
    if (terrainHeight !== undefined) {
      const terrainPoint = Cartesian3.fromRadians(
        carto.longitude,
        carto.latitude,
        terrainHeight
      );
      return fromCarto(Cartographic.fromCartesian(terrainPoint));
    }
    return fromCarto(carto);
  }
  return undefined;
}

/** 把点击经纬度、选中网格四角点和包含判断拼成字符串。 */
function buildPickDebugText(): string | undefined {
  const point = clickedPoint.value;
  const cell = pickedCell.value;
  if (!point || !cell) return undefined;
  const fmt = (value: number) => value.toFixed(8);
  const inside =
    point.longitude >= cell.west &&
    point.longitude < cell.east &&
    point.latitude >= cell.south &&
    point.latitude < cell.north;
  const toggleText = selectionMode.value === 'multiple' && lastToggleSelected.value !== undefined
    ? (lastToggleSelected.value ? '本次选中' : '本次取消选中')
    : undefined;
  return [
    `点击经纬度: lon=${fmt(point.longitude)}, lat=${fmt(point.latitude)}`,
    `命中网格: L${cell.level} ${cell.code}${toggleText ? `（${toggleText}）` : ''}`,
    `当前选中 ${selectedCells.value.length} 个: ${selectedCells.value.map((item) => `L${item.level} ${item.code}`).join('、') || '无'}`,
    `点击点是否在命中网格内: ${inside ? '是' : '否'}`,
    '命中网格四个角点:',
    ...cell.points.map(
      (p) => `${cornerLabel(p.name)}: lon=${fmt(p.longitude)}, lat=${fmt(p.latitude)}`
    )
  ].join('\n');
}

function clearPick(): void {
  gridLayer?.clearSelection();
  pickedCell.value = undefined;
  lastToggleSelected.value = undefined;
}

/** 从多选集合中单独取消一个网格面。 */
function removeSelectedCell(cell: GroundGridSelectedCell): void {
  gridLayer?.deselectCells([cell]);
  if (pickedCell.value && pickedCell.value.code === cell.code) {
    pickedCell.value = undefined;
  }
}
</script>

<template>
  <div class="ground-grid-example">
    <div ref="mapElement" class="ground-grid-example__map" />

    <aside class="grid-config-panel" aria-label="GroundGridLayer 完整 SDK 配置">
      <header class="grid-config-panel__header">
        <strong>SDK 配置</strong>
        <div class="grid-config-panel__actions">
          <button type="button" @click="panelExpanded = !panelExpanded">
            {{ panelExpanded ? '收起' : '全部配置' }}
          </button>
          <button type="button" @click="resetConfig">重置</button>
        </div>
      </header>

      <div v-show="panelExpanded" class="grid-config-panel__body">
        <section class="grid-config-section">
          <h4>级别</h4>
          <div class="grid-config-grid">
            <label class="grid-field">
              <span>级别模式</span>
              <select v-model="levelMode">
                <option value="auto">auto · 视域自动选级</option>
                <option v-for="definition in GEOGRAPHIC_GRID_DEFINITIONS" :key="definition.level"
                  :value="definition.level">
                  L{{ definition.level }} · {{ definition.label }}
                </option>
              </select>
            </label>
            <div class="grid-field">
              <span>当前实际级别</span>
              <output class="grid-field__value">L{{ activeLevel }} · {{ activeDefinition.label }}</output>
            </div>
          </div>
          <div class="grid-code-card" aria-live="polite">
            <span>机场网格编码（L{{ codeLevel }}{{ levelMode === 'auto' ? ' · auto' : '' }}）</span>
            <strong>{{ gridCode }}</strong>
          </div>
        </section>

        <section class="grid-config-section">
          <h4>网格线样式</h4>
          <div class="grid-config-grid">
            <label class="grid-field">
              <span>颜色</span>
              <input v-model="lineColor" type="color" aria-label="网格线颜色">
            </label>
            <label class="grid-field">
              <span>线宽 {{ lineWidth.toFixed(1) }} px</span>
              <input v-model.number="lineWidth" type="range" min="0.5" max="6" step="0.5" aria-label="网格线宽">
            </label>
            <label class="grid-field grid-field--full">
              <span>透明度 {{ lineOpacity.toFixed(1) }}</span>
              <input v-model.number="lineOpacity" type="range" min="0" max="1" step="0.05" aria-label="网格线透明度">
            </label>
          </div>
        </section>

        <section class="grid-config-section">
          <h4>编码标签</h4>
          <div class="grid-config-grid">
            <label class="grid-toggle">
              <span>显示编码</span>
              <input v-model="showGridLabels" type="checkbox" role="switch" aria-label="显示网格编码">
            </label>
            <label class="grid-field">
              <span>最大编码数量</span>
              <input v-model.number="maximumLabels" type="number" min="0" step="50" aria-label="最大编码数量">
            </label>
            <label class="grid-field">
              <span>文字颜色</span>
              <input v-model="labelColor" type="color" aria-label="编码文字颜色">
            </label>

            <label class="grid-field grid-field--text">
              <span>背景颜色（CSS 色值）</span>
              <input v-model="labelBackgroundColor" type="text" aria-label="编码背景颜色">
            </label>

            <label class="grid-field grid-field--text grid-field--full">
              <span>字体（CSS font 语法）</span>
              <input v-model="labelFont" type="text" aria-label="编码字体">
            </label>
          </div>
        </section>

        <section class="grid-config-section">
          <h4>渲染 / 性能</h4>
          <div class="grid-config-grid">
            <label class="grid-toggle">
              <span>显示图层</span>
              <input v-model="gridVisible" type="checkbox" role="switch" aria-label="显示图层">
            </label>

            <label class="grid-toggle">
              <span>FXAA 抗锯齿</span>
              <input v-model="antiAlias" type="checkbox" role="switch" aria-label="FXAA 抗锯齿">
            </label>

            <label class="grid-field">
              <span>自动模式目标格数</span>
              <input v-model.number="maximumAutoCells" type="number" min="1" step="1" aria-label="自动模式目标格数">
            </label>

            <label class="grid-field">
              <span>最大网格线数</span>
              <input v-model.number="maximumLines" type="number" min="1" step="100" aria-label="最大网格线数">
            </label>
          </div>
        </section>

        <section class="grid-config-section">
          <h4>点击选中</h4>
          <div class="grid-config-grid">
            <label class="grid-toggle">
              <span>单选点选（外部经纬度 → selectAt）</span>
              <input v-model="singleSelect" type="checkbox" role="switch" aria-label="单选点选">
            </label>

            <label class="grid-toggle">
              <span>多选点选（点击切换选中 / 取消）</span>
              <input v-model="multiSelect" type="checkbox" role="switch" aria-label="多选点选">
            </label>

            <div class="grid-field grid-field--full">
              <span>当前模式</span>
              <output class="grid-field__value">
                {{ selectionMode === 'multiple' ? '多选 · 点击累加/取消' : selectionMode === 'single' ? '单选 · 点击替换' : '未开启点选' }}
              </output>
            </div>

            <label class="grid-field">
              <span>填充颜色</span>
              <input v-model="selectionFillColor" type="color" aria-label="选中填充颜色">
            </label>

            <label class="grid-field">
              <span>选中填充透明度 {{ selectionOpacity.toFixed(2) }}</span>
              <input v-model.number="selectionOpacity" type="range" min="0" max="1" step="0.05" aria-label="选中填充透明度">
            </label>

            <label class="grid-field">
              <span>边框颜色</span>
              <input v-model="selectionOutlineColor" type="color" aria-label="选中边框颜色">
            </label>

            <label class="grid-field">
              <span>边框透明度 {{ selectionOutlineOpacity.toFixed(2) }}</span>
              <input v-model.number="selectionOutlineOpacity" type="range" min="0" max="1" step="0.05"
                aria-label="选中边框透明度">
            </label>

            <label class="grid-field grid-field--full">
              <span>边框宽度 {{ selectionOutlineWidth.toFixed(1) }} px</span>
              <input v-model.number="selectionOutlineWidth" type="range" min="1" max="8" step="0.5" aria-label="选中边框宽度">
            </label>
          </div>
        </section>

        <section v-if="selectedCells.length" class="grid-config-section grid-selected-section" aria-label="选中网格列表">
          <header class="grid-selected-section__header">
            <h4>已选网格 {{ selectedCells.length }} 个</h4>
            <button type="button" class="grid-pick-panel__clear" @click="clearPick">清空全部</button>
          </header>
          <ol class="grid-pick-points grid-selected-list">
            <li v-for="cell in selectedCells" :key="`${cell.level}-${cell.code}`">
              <span>L{{ cell.level }}</span>
              <code>{{ cell.code }}</code>
              <button type="button" class="grid-selected-list__remove" :aria-label="`取消选中 ${cell.code}`"
                @click="removeSelectedCell(cell)">
                取消
              </button>
            </li>
          </ol>
        </section>

        <section v-if="pickedCell" class="grid-config-section grid-selected-section" aria-label="选中网格数据">
          <header class="grid-selected-section__header">
            <h4>{{ lastToggleSelected === false ? '最近取消选中网格' : '最近命中网格数据' }}</h4>
            <span class="grid-selected-section__code">
              L{{ pickedCell.level }} · {{ pickedCell.code }}
            </span>
            <button v-if="selectedCells.length" type="button" class="grid-pick-panel__clear"
              @click="removeSelectedCell(pickedCell)">
              取消该格
            </button>
            <button v-else type="button" class="grid-pick-panel__clear" @click="clearPick">清除</button>
          </header>
          <dl class="grid-pick-panel__fields">
            <div>
              <dt>范围</dt>
              <dd>西 {{ pickedCell.west.toFixed(6) }}° / 南 {{ pickedCell.south.toFixed(6) }}°<br>
                东 {{ pickedCell.east.toFixed(6) }}° / 北 {{ pickedCell.north.toFixed(6) }}°</dd>
            </div>
            <div>
              <dt>中心</dt>
              <dd>{{ pickedCell.center.longitude.toFixed(6) }}°, {{ pickedCell.center.latitude.toFixed(6) }}°</dd>
            </div>
            <div>
              <dt>当前级别</dt>
              <dd>L{{ pickedCell.level }} · {{ pickedCell.resolutionDegrees }}°</dd>
            </div>
          </dl>
          <h4 class="grid-pick-panel__title">四个角点</h4>
          <ol class="grid-pick-points">
            <li v-for="point in pickedCell.points" :key="point.name">
              <span>{{ cornerLabel(point.name) }}</span>
              <code>{{ point.longitude.toFixed(6) }}, {{ point.latitude.toFixed(6) }}</code>
            </li>
          </ol>
        </section>

        <button type="button" class="grid-config-panel__rebuild" @click="rebuildGridLayer">
          按当前配置立即重建图层
        </button>
      </div>
    </aside>

    <div v-if="pickDebugText" class="grid-debug-output" aria-label="点选调试输出">
      <strong>点选调试输出</strong>
      <pre>{{ pickDebugText }}</pre>
    </div>

    <p v-if="renderStatus" class="grid-status" role="status">{{ renderStatus }}</p>
    <p v-else-if="!selectedCells.length" class="grid-hint" role="status">
      {{ selectionMode === 'multiple'
        ? '多选点选：点击网格面加入选中，再点已选中的网格面即可取消；可连续选中多个格子'
        : '点击地图中的网格面即可选中，SDK 配置面板会显示当前级别、命中面数据与四个角点' }}
    </p>
  </div>
</template>

<style scoped>
.ground-grid-example,
.ground-grid-example__map {
  width: 100%;
}

.ground-grid-example {
  position: relative;
  height: 100%;
  overflow: hidden;
  background: #101820;
}

.ground-grid-example__map {
  height: 100%;
}

.grid-field select {
  width: 100%;
  height: 28px;
  padding: 0 7px;
  border: 1px solid rgb(255 255 255 / 22%);
  border-radius: 4px;
  color: #f4f8fa;
  background: #17272f;
  font-size: 11px;
}

.grid-field__value {
  display: grid;
  height: 28px;
  align-items: center;
  padding: 0 7px;
  box-sizing: border-box;
  border: 1px solid rgb(255 255 255 / 22%);
  border-radius: 4px;
  color: #ffd166;
  background: #17272f;
  font-family: Consolas, monospace;
  font-size: 11px;
}

.grid-code-card {
  display: grid;
  gap: 3px;
  margin-top: 8px;
  padding: 6px 8px;
  border: 1px solid rgb(255 209 102 / 26%);
  border-radius: 4px;
  background: rgb(255 209 102 / 8%);
}

.grid-code-card span {
  color: #b8c8ce;
  font-size: 10px;
  line-height: 1;
}

.grid-code-card strong {
  overflow-wrap: anywhere;
  color: #ffd166;
  font-family: Consolas, monospace;
  font-size: 13px;
  letter-spacing: 0;
}

.grid-config-panel {
  position: absolute;
  z-index: 5;
  top: 12px;
  right: 12px;
  display: flex;
  width: min(344px, calc(100% - 24px));
  max-height: calc(100% - 24px);
  flex-direction: column;
  overflow: hidden;
  border: 1px solid rgb(255 255 255 / 24%);
  border-radius: 8px;
  color: #f4f8fa;
  background: rgb(14 25 32 / 94%);
  box-shadow: 0 8px 26px rgb(0 0 0 / 32%);
  backdrop-filter: blur(10px);
}

.grid-config-panel__header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 9px 10px;
  border-bottom: 1px solid rgb(255 255 255 / 14%);
  background: rgb(255 255 255 / 5%);
}

.grid-config-panel__header strong {
  font-size: 12px;
}

.grid-config-panel__actions {
  display: flex;
  gap: 6px;
}

.grid-config-panel__actions button,
.grid-config-panel__rebuild {
  border: 1px solid rgb(255 255 255 / 22%);
  border-radius: 4px;
  color: #d8e5e9;
  background: rgb(255 255 255 / 8%);
  font-size: 11px;
  line-height: 22px;
  cursor: pointer;
}

.grid-config-panel__actions button:hover,
.grid-config-panel__rebuild:hover {
  border-color: rgb(255 209 102 / 60%);
  color: #ffe3a0;
  background: rgb(255 209 102 / 12%);
}

.grid-config-panel__body {
  display: grid;
  gap: 12px;
  overflow-y: auto;
  padding: 12px;
}

.grid-config-section {
  display: grid;
  gap: 8px;
}

.grid-config-section h4 {
  margin: 0;
  color: #ffd166;
  font-size: 11px;
  font-weight: 600;
}

.grid-config-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 9px 10px;
}

.grid-field {
  display: grid;
  min-width: 0;
  gap: 4px;
}

.grid-field--full {
  grid-column: 1 / -1;
}

.grid-field>span {
  color: #b8c8ce;
  font-size: 10px;
  line-height: 1;
}

.grid-field input[type='color'] {
  width: 100%;
  height: 28px;
  padding: 2px;
  border: 1px solid rgb(255 255 255 / 22%);
  border-radius: 4px;
  background: #17272f;
  cursor: pointer;
}

.grid-field input[type='number'],
.grid-field input[type='text'] {
  width: 100%;
  height: 28px;
  padding: 0 7px;
  box-sizing: border-box;
  border: 1px solid rgb(255 255 255 / 22%);
  border-radius: 4px;
  color: #f4f8fa;
  background: #17272f;
  font-size: 11px;
}

.grid-field input[type='range'] {
  width: 100%;
  height: 28px;
  margin: 0;
  accent-color: #ffd166;
}

.grid-toggle {
  display: flex;
  min-width: 0;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-height: 28px;
}

.grid-toggle span {
  color: #d8e5e9;
  font-size: 11px;
}

.grid-toggle input[type='checkbox'] {
  position: relative;
  width: 34px;
  height: 18px;
  flex: 0 0 auto;
  margin: 0;
  border: 1px solid rgb(255 255 255 / 30%);
  border-radius: 9px;
  appearance: none;
  background: #52616a;
  cursor: pointer;
  transition: background-color 160ms ease;
}

.grid-toggle input[type='checkbox']::after {
  position: absolute;
  top: 2px;
  left: 2px;
  width: 12px;
  height: 12px;
  border-radius: 50%;
  background: #ffffff;
  box-shadow: 0 1px 3px rgb(0 0 0 / 35%);
  content: '';
  transition: transform 160ms ease;
}

.grid-toggle input[type='checkbox']:checked {
  border-color: #ffd166;
  background: #c3922f;
}

.grid-toggle input[type='checkbox']:checked::after {
  transform: translateX(16px);
}

.grid-toggle input[type='checkbox']:focus-visible {
  outline: 2px solid #67d5ff;
  outline-offset: 2px;
}

.grid-config-panel__rebuild {
  width: 100%;
  padding: 0 8px;
}

.grid-status {
  position: absolute;
  z-index: 3;
  right: 12px;
  bottom: 30px;
  left: 12px;
  margin: 0;
  padding: 8px 10px;
  border: 1px solid rgb(255 209 102 / 45%);
  border-radius: 4px;
  color: #ffe3a0;
  background: rgb(42 35 20 / 90%);
  font-size: 11px;
  text-align: center;
}

.grid-hint {
  position: absolute;
  z-index: 3;
  right: 12px;
  bottom: 8px;
  left: 12px;
  margin: 0;
  padding: 7px 10px;
  border-radius: 4px;
  color: #bfd5dc;
  background: rgb(14 25 32 / 78%);
  font-size: 11px;
  text-align: center;
  pointer-events: none;
}

.grid-selected-section {
  padding-top: 10px;
  border-top: 1px solid rgb(255 255 255 / 12%);
}

.grid-selected-section__header {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 10px;
}

.grid-selected-section__header h4 {
  margin: 0;
}

.grid-selected-section__code {
  overflow-wrap: anywhere;
  color: #ffd166;
  font-family: Consolas, monospace;
  font-size: 12px;
}

.grid-pick-panel__clear {
  border: 0;
  border-radius: 3px;
  color: #ffe3a0;
  background: rgb(255 149 0 / 18%);
  font-size: 11px;
  line-height: 22px;
  padding: 0 10px;
  margin-left: auto;
  cursor: pointer;
}

.grid-pick-panel__clear:hover {
  background: rgb(255 149 0 / 32%);
}

.grid-pick-panel__fields {
  display: grid;
  gap: 5px;
  margin: 0;
  padding: 8px 0 0;
}

.grid-pick-panel__fields div {
  display: grid;
  grid-template-columns: 52px 1fr;
  gap: 8px;
  font-size: 11px;
}

.grid-pick-panel__fields dt,
.grid-pick-panel__title {
  color: #9db2bb;
  font-weight: normal;
}

.grid-pick-panel__fields dd {
  min-width: 0;
  margin: 0;
  overflow-wrap: anywhere;
  font-family: Consolas, monospace;
}

.grid-pick-panel__title {
  margin: 0;
  padding: 8px 0 0;
  font-size: 11px;
}

.grid-pick-points {
  display: grid;
  gap: 4px;
  margin: 0;
  padding: 6px 0 0;
  list-style: none;
}

.grid-pick-points li {
  display: grid;
  grid-template-columns: 38px 1fr;
  gap: 8px;
  align-items: baseline;
  font-size: 11px;
}

.grid-pick-points span {
  color: #ffd166;
}

.grid-pick-points code {
  overflow-wrap: anywhere;
  color: #dce9ec;
  font-family: Consolas, monospace;
}

/* 多选集合：一行一个编码，行尾可单独取消该格。 */
.grid-selected-list {
  max-height: 136px;
  overflow: auto;
}

.grid-selected-list li {
  grid-template-columns: 38px 1fr 46px;
}

.grid-selected-list__remove {
  border: 1px solid rgb(255 149 0 / 35%);
  border-radius: 3px;
  color: #ffe3a0;
  background: transparent;
  font-size: 10px;
  line-height: 18px;
  cursor: pointer;
}

.grid-selected-list__remove:hover {
  background: rgb(255 149 0 / 22%);
}

.grid-debug-output {
  position: absolute;
  z-index: 6;
  bottom: 12px;
  left: 12px;
  width: min(430px, calc(100% - 24px));
  max-height: calc(100% - 150px);
  overflow: auto;
  padding: 8px 10px;
  border: 1px solid rgb(103 213 255 / 28%);
  border-radius: 4px;
  color: #bfe9ff;
  background: rgb(8 22 28 / 78%);
  box-shadow: 0 8px 22px rgb(0 0 0 / 28%);
  backdrop-filter: blur(8px);
}

.grid-debug-output strong {
  display: block;
  margin-bottom: 4px;
  color: #ffd166;
  font-size: 11px;
}

.grid-debug-output pre {
  margin: 0;
  font-family: Consolas, monospace;
  font-size: 11px;
  line-height: 1.55;
  white-space: pre-wrap;
  word-break: break-all;
}
</style>
