import {
  Cartesian2,
  Cartesian3,
  Cartographic,
  Color,
  ColorGeometryInstanceAttribute,
  EllipsoidSurfaceAppearance,
  GeometryInstance,
  GroundPolylineGeometry,
  GroundPolylinePrimitive,
  GroundPrimitive,
  HeightReference,
  HorizontalOrigin,
  LabelCollection,
  Material,
  Math as CesiumMath,
  PerInstanceColorAppearance,
  PolylineColorAppearance,
  Rectangle,
  RectangleGeometry,
  ScreenSpaceEventHandler,
  ScreenSpaceEventType,
  SceneTransforms,
  VerticalOrigin,
  Viewer
} from 'cesium';
import {
  GEOGRAPHIC_GRID_DEFINITIONS,
  getGeographicGridCode,
  getGeographicGridCell,
  getGeographicGridDefinition,
  type GeographicGridCell,
  type GeographicGridLevel
} from './grid-code';
import {
  INDEX_EPSILON,
  clampLongitude,
  parseFontPixelSize,
  resolveColor,
  validateGridLevelMode,
  validateNonNegativeInteger,
  validateOpacity,
  validateSelectionMode,
  validatePositiveInteger,
  validatePositiveNumber
} from '../utils';

/**
 * 九级经纬度贴地网格图层（ground-grid）。
 *
 * 渲染策略：将当前视域的横纵网格线一次合成为透明 Canvas 纹理，
 * 通过 GroundPrimitive 贴合地球与地形，避免半透明折线在交点重复混合
 * 产生刻度亮点；编码标签用 LabelCollection，仅在像素空间可容纳时显示。
 * 相机停止移动后按需重建；固定级别超限时触发 onRenderLimitExceeded。
 */
export type GeographicGridLevelMode = GeographicGridLevel | 'auto';

export interface GroundGridStyle {
  /** 网格线颜色，支持 CSS 色值或 Cesium Color，默认白色。 */
  color?: string | Color;
  /** 网格线屏幕宽度，单位：像素，默认 1。 */
  width?: number;
  /** 网格线透明度，取值 0 到 1，默认 0.5。 */
  opacity?: number;
}

export interface GroundGridRenderLimitEvent {
  level: GeographicGridLevel;
  estimatedLineCount: number;
  maximumLines: number;
}

/** 网格面角点标识。 */
export type GroundGridCornerName = 'northwest' | 'northeast' | 'southeast' | 'southwest';

/** 网格面单个角点数据。 */
export interface GroundGridCornerPoint {
  /** 角点方位。 */
  name: GroundGridCornerName;
  /** 角点经度（度）。 */
  longitude: number;
  /** 角点纬度（度）。 */
  latitude: number;
  /** WGS84 椭球面世界坐标（米，高度 0），可直接用于点/线实体。 */
  position: Cartesian3;
}

/** 点击选中的网格面（当前级别的一个九级网格单元）。 */
export interface GroundGridSelectedCell {
  /** 网格级别，与 activeLevel 一致。 */
  level: GeographicGridLevel;
  /** 当前级别的完整网格编码。 */
  code: string;
  /** 网格面西边界经度（度）。 */
  west: number;
  /** 网格面南边界纬度（度）。 */
  south: number;
  /** 网格面东边界经度（度）。 */
  east: number;
  /** 网格面北边界纬度（度）。 */
  north: number;
  /** 网格面中心经纬度。 */
  center: { longitude: number; latitude: number };
  /** 四个角点：西北、东北、东南、西南。 */
  points: GroundGridCornerPoint[];
  /** 当前级别网格单边跨度（度）。 */
  resolutionDegrees: number;
}

/** 点选选中面的高亮样式（填充面与边框可分别配置）。 */
export interface GroundGridSelectionStyle {
  /** 选中面填充颜色，默认同 selectionColor（#ff9500）。 */
  fillColor?: string | Color;
  /** 选中面填充透明度 0~1，默认 0.2；0 表示不填充、仅显示边框。 */
  fillOpacity?: number;
  /** 选中面边框颜色，默认同 selectionColor（#ff9500）。 */
  outlineColor?: string | Color;
  /** 选中面边框透明度 0~1，默认 1。 */
  outlineOpacity?: number;
  /** 选中面边框屏幕宽度（像素），默认 3。 */
  outlineWidth?: number;
}

/**
 * 选中模式：
 * - `single`（默认）单选：点选新网格面替换旧选中，同一时间只有一个高亮面；
 * - `multiple` 多选：点选已选中面取消、点选未选中面追加，可同时高亮多个网格面。
 */
export type GroundGridSelectionMode = 'single' | 'multiple';

/** 按经纬度切换选中状态的结果。 */
export interface GroundGridCellToggleResult {
  /** 切换命中的网格面。 */
  cell: GroundGridSelectedCell;
  /** 切换后的状态：true 表示本次切换后面被选中，false 表示被取消选中。 */
  selected: boolean;
}

/**
 * 选中面输入：既可传完整 `GroundGridSelectedCell`，也可传
 * `getGeographicGridCell` / `cellAt` 返回的基础格子（缺少 center/points 时自动补齐）。
 */
export type GroundGridSelectedCellInput = GeographicGridCell;

export interface GroundGridLayerOptions extends GroundGridStyle {
  /** 固定显示 1 到 9 级网格，或根据当前视域自动选择；默认 auto。 */
  level?: GeographicGridLevelMode;
  /** 是否显示当前级别的完整网格编码，默认 true。 */
  showLabels?: boolean;
  /** 编码文字颜色，默认白色。 */
  labelColor?: string | Color;
  /** 编码背景颜色，默认半透明黑色。 */
  labelBackgroundColor?: string | Color;
  /** 编码字体，使用 CSS font 语法。 */
  labelFont?: string;
  /** 自动模式下视域单方向的目标网格数，默认 24。 */
  maximumAutoCells?: number;
  /** 单次最多生成的网格线数量，默认 1500。 */
  maximumLines?: number;
  /** 单次最多显示的编码数量，超出时仅隐藏编码，默认 120。 */
  maximumLabels?: number;
  /** 初始显隐状态，默认 true。 */
  show?: boolean;
  /** 是否启用 Cesium FXAA 平滑贴地线边缘，默认 true。 */
  antiAlias?: boolean;
  /** 是否允许点击选中网格面，默认 false（不抢占/影响其他图层的点击交互）。 */
  selectable?: boolean;
  /** 快捷配置：选中面填充/边框默认颜色，默认 '#ff9500'。 */
  selectionColor?: string | Color;
  /** 快捷配置：选中面填充透明度 0~1，默认 0.2；0 表示仅显示边框。 */
  selectionOpacity?: number;
  /** 点选高亮样式：可独立配置填充色/透明度与边框色/透明度/宽度。 */
  selectionStyle?: GroundGridSelectionStyle;
  /** 选中模式，默认 'single'；多选模式下点选已选中面取消、未选中面追加。 */
  selectionMode?: GroundGridSelectionMode;
  /**
   * 主选中面回调：单选模式下为唯一选中面；多选模式下为选中集合中的第一个面，
   * 清空选中或点击空白处时传 undefined。
   */
  onSelect?: (cell: GroundGridSelectedCell | undefined) => void;
  /** 选中集合变化回调（单选/多选都会触发，参数为当前全部选中面，清空时为空数组）。 */
  onSelectionChange?: (cells: GroundGridSelectedCell[]) => void;
  onLevelChange?: (level: GeographicGridLevel) => void;
  onRenderLimitExceeded?: (event: GroundGridRenderLimitEvent) => void;
}

interface LongitudeInterval {
  west: number;
  east: number;
}

interface ViewBounds {
  west: number;
  south: number;
  east: number;
  north: number;
  longitudeIntervals: LongitudeInterval[];
  longitudeSpan: number;
  latitudeSpan: number;
}

interface ResolvedGridStyle {
  color: Color;
  width: number;
  opacity: number;
}

const DEFAULT_LINE_COLOR = '#ffffff';
const DEFAULT_LABEL_BACKGROUND = 'rgba(12, 19, 24, 0.62)';
const DEFAULT_SELECTION_COLOR = '#ff9500';
const DEFAULT_SELECTION_FILL_OPACITY = 0.2;
const DEFAULT_SELECTION_OUTLINE_OPACITY = 1;
const DEFAULT_SELECTION_OUTLINE_WIDTH = 3;
// Canvas 纹理单边尺寸上限，超出时分块合成。
const MAX_TEXTURE_DIMENSION = 2048;
// 记录每个 Viewer 的 FXAA 引用计数：图层启用时打开、全部销毁后恢复原设置。
const FXAA_OWNERS = new WeakMap<object, { count: number; originalEnabled: boolean }>();

/**
 * 九级经纬度贴地网格图层。
 *
 * 图层将当前视域网格合成为透明 Canvas 纹理，再通过 GroundPrimitive
 * 贴合地球和地形表面。横纵线一次合成，避免交点重复透明混合产生刻度感；
 * 相机停止移动后重建可见部分，可支持 1/8 角秒网格而不创建全球数量级实体。
 */
export class GroundGridLayer {
  private readonly viewer: Viewer;
  private readonly labelCollection: LabelCollection;
  private readonly removeCameraMoveEndListener: () => void;
  private readonly onLevelChange?: GroundGridLayerOptions['onLevelChange'];
  private readonly onRenderLimitExceeded?: GroundGridLayerOptions['onRenderLimitExceeded'];
  private onSelect?: GroundGridLayerOptions['onSelect'];
  private onSelectionChange?: GroundGridLayerOptions['onSelectionChange'];
  private selectable: boolean;
  private _selectionMode: GroundGridSelectionMode;
  private selectionFillColor: Color = resolveColor(DEFAULT_SELECTION_COLOR, 'selectionColor');
  private selectionFillOpacity: number = DEFAULT_SELECTION_FILL_OPACITY;
  private selectionOutlineColor: Color = resolveColor(DEFAULT_SELECTION_COLOR, 'selectionColor');
  private selectionOutlineOpacity: number = DEFAULT_SELECTION_OUTLINE_OPACITY;
  private selectionOutlineWidth: number = DEFAULT_SELECTION_OUTLINE_WIDTH;
  private screenSpaceHandler?: ScreenSpaceEventHandler;
  private levelMode: GeographicGridLevelMode;
  private currentLevel: GeographicGridLevel = 1;
  private style: ResolvedGridStyle;
  private showLabels: boolean;
  private labelColor: Color;
  private labelBackgroundColor: Color;
  private labelFont: string;
  private maximumAutoCells: number;
  private maximumLines: number;
  private maximumLabels: number;
  private visible: boolean;
  private readonly gridPrimitives: GroundPrimitive[] = [];
  private readonly ownsFxaa: boolean;
  private selectionPrimitives: Array<GroundPrimitive | GroundPolylinePrimitive> = [];
  /** 多选选中集合：单选模式下长度 0/1，多选模式下可含多个（按加入顺序）。 */
  private _selectedCells: GroundGridSelectedCell[] = [];
  private destroyed = false;

  constructor(viewer: Viewer, options: GroundGridLayerOptions = {}) {
    this.viewer = viewer;
    this.levelMode = validateGridLevelMode(
      options.level ?? 'auto',
      'GroundGridLayer'
    ) as GeographicGridLevelMode;
    this.style = {
      color: resolveColor(options.color ?? DEFAULT_LINE_COLOR, 'color'),
      width: validatePositiveNumber(options.width ?? 1, 'width'),
      opacity: validateOpacity(options.opacity ?? 0.5)
    };
    this.showLabels = options.showLabels ?? true;
    this.labelColor = resolveColor(options.labelColor ?? DEFAULT_LINE_COLOR, 'labelColor');
    this.labelBackgroundColor = resolveColor(
      options.labelBackgroundColor ?? DEFAULT_LABEL_BACKGROUND,
      'labelBackgroundColor'
    );
    this.labelFont = options.labelFont ?? '11px Consolas, monospace';
    this.maximumAutoCells = validatePositiveInteger(options.maximumAutoCells ?? 24, 'maximumAutoCells');
    this.maximumLines = validatePositiveInteger(options.maximumLines ?? 1500, 'maximumLines');
    this.maximumLabels = validateNonNegativeInteger(options.maximumLabels ?? 120, 'maximumLabels');
    this.visible = options.show ?? true;
    this.ownsFxaa = options.antiAlias ?? true;
    this.selectable = options.selectable ?? false;
    this._selectionMode = validateSelectionMode(
      options.selectionMode ?? 'single',
      'GroundGridLayer'
    );
    this.applySelectionStyle({
      fillColor: options.selectionStyle?.fillColor ?? options.selectionColor,
      fillOpacity: options.selectionStyle?.fillOpacity ?? options.selectionOpacity,
      outlineColor: options.selectionStyle?.outlineColor ?? options.selectionColor,
      outlineOpacity: options.selectionStyle?.outlineOpacity,
      outlineWidth: options.selectionStyle?.outlineWidth
    });
    this.onSelect = options.onSelect;
    this.onSelectionChange = options.onSelectionChange;
    this.onLevelChange = options.onLevelChange;
    this.onRenderLimitExceeded = options.onRenderLimitExceeded;

    if (this.ownsFxaa) acquireFxaa(this.viewer);

    this.labelCollection = this.viewer.scene.primitives.add(new LabelCollection({
      scene: this.viewer.scene,
      show: this.visible
    }));
    if (this.selectable) this.ensureScreenSpaceHandler();
    this.removeCameraMoveEndListener = this.viewer.camera.moveEnd.addEventListener(() => this.refresh());
    this.refresh();
  }

  /** 当前实际绘制的网格级别。 */
  get activeLevel(): GeographicGridLevel {
    return this.currentLevel;
  }

  get level(): GeographicGridLevelMode {
    return this.levelMode;
  }

  get show(): boolean {
    return this.visible;
  }

  /** 属性式显隐控制：layer.show = false 即隐藏。 */
  set show(value: boolean) {
    this.setShow(value);
  }

  /** 当前是否启用网格编码文字。 */
  get labelsVisible(): boolean {
    return this.showLabels;
  }

  /**
   * 主选中面（多选模式下为选中集合中的第一个面；无选中时为 undefined）。
   * 单选模式下等价于「当前选中的网格面」。
   */
  get selectedCell(): GroundGridSelectedCell | undefined {
    return this._selectedCells[0];
  }

  /** 当前全部选中面（按加入顺序；单选模式下长度最多为 1）。返回副本，外部修改不影响图层。 */
  get selectedCells(): GroundGridSelectedCell[] {
    return [...this._selectedCells];
  }

  /** 当前选中面数量。 */
  get selectionCount(): number {
    return this._selectedCells.length;
  }

  /** 当前选中模式：'single' 单选 / 'multiple' 多选。 */
  get selectionMode(): GroundGridSelectionMode {
    return this._selectionMode;
  }

  /** 当前全部选中面的编码集合（便于业务侧做去重/回填）。 */
  get selectedCodes(): string[] {
    return this._selectedCells.map((cell) => cell.code);
  }

  /** 固定网格级别，或切回随相机视域变化的自动模式。 */
  setLevel(level: GeographicGridLevelMode): void {
    this.assertAlive();
    this.levelMode = validateGridLevelMode(
      level,
      'GroundGridLayer'
    ) as GeographicGridLevelMode;
    this.refresh();
  }

  /** 运行时更新网格线颜色、宽度或透明度。 */
  setStyle(style: GroundGridStyle): void {
    this.assertAlive();
    this.style = {
      color: style.color === undefined ? this.style.color : resolveColor(style.color, 'color'),
      width: style.width === undefined ? this.style.width : validatePositiveNumber(style.width, 'width'),
      opacity: style.opacity === undefined ? this.style.opacity : validateOpacity(style.opacity)
    };
    this.refresh();
  }

  /**
   * 运行时控制网格编码文字。
   * 仅更新标签集合，不重建贴地网格纹理，避免线条闪烁和重复计算。
   */
  setShowLabels(showLabels: boolean): void {
    this.assertAlive();
    if (this.showLabels === showLabels) return;

    this.showLabels = showLabels;
    this.labelCollection.removeAll();

    if (showLabels) {
      const bounds = this.getViewBounds();
      const definition = getGeographicGridDefinition(this.currentLevel);
      const estimatedLineCount = this.estimateLineCount(bounds, definition.resolutionDegrees);
      if (estimatedLineCount <= this.maximumLines) {
        this.createLabels(bounds, this.currentLevel, definition.resolutionDegrees);
      }
    }

    this.viewer.scene.requestRender();
  }

  setShow(show: boolean): void {
    this.assertAlive();
    this.visible = show;
    for (const primitive of this.gridPrimitives) primitive.show = show;
    this.labelCollection.show = show;
    if (!show) {
      // 隐藏时清空选中状态，避免再次显示时残留旧高亮。
      this.applySelection([]);
    } else {
      this.rebuildSelectionOverlay();
    }
    this.viewer.scene.requestRender();
  }

  /** 清除全部选中的网格面（多选模式下为清空集合）。 */
  clearSelection(): void {
    this.assertAlive();
    this.applySelection([]);
  }

  /** 运行时启用/停用 SDK 内置点选。停用时会顺带清空当前选中高亮。 */
  setSelectable(selectable: boolean): void {
    this.assertAlive();
    if (this.selectable === selectable) return;
    this.selectable = selectable;
    if (selectable) {
      this.ensureScreenSpaceHandler();
    } else {
      this.removeScreenSpaceHandler();
      this.applySelection([]);
    }
    this.viewer.scene.requestRender();
  }

  /**
   * 运行时切换选中模式：
   * - 切到 `multiple` 时保留现有选中集合，后续点选按「已选中取消、未选中追加」累加；
   * - 切到 `single` 时仅保留第一个选中面，后续点选按替换处理。
   */
  setSelectionMode(mode: GroundGridSelectionMode): void {
    this.assertAlive();
    const next = validateSelectionMode(mode, 'GroundGridLayer');
    if (this._selectionMode === next) return;
    this._selectionMode = next;
    if (next === 'single' && this._selectedCells.length > 1) {
      this.applySelection(this._selectedCells.slice(0, 1));
    }
  }

  /** 运行时替换点选回调（清除选中时回调参数为 undefined）。 */
  setOnSelect(onSelect?: (cell: GroundGridSelectedCell | undefined) => void): void {
    this.assertAlive();
    this.onSelect = onSelect;
  }

  /** 运行时替换选中集合变化回调（参数为当前全部选中面，清空时为空数组）。 */
  setOnSelectionChange(
    onSelectionChange?: (cells: GroundGridSelectedCell[]) => void
  ): void {
    this.assertAlive();
    this.onSelectionChange = onSelectionChange;
  }

  /**
   * 替换全部选中面：传入的集合即新的选中状态（传空数组等价 clearSelection）。
   * 与选中模式无关，多选/单选均可调用，用于按外部业务数据一次性回填选中。
   */
  setSelectedCells(cells: GroundGridSelectedCellInput[]): void {
    this.assertAlive();
    if (!Array.isArray(cells)) {
      throw new TypeError('[GroundGridLayer] setSelectedCells(cells) expects an array.');
    }
    const next: GroundGridSelectedCell[] = [];
    for (const cell of cells) {
      if (!cell) continue;
      const normalized = this.normalizeSelectedCell(cell);
      if (!next.some((item) => sameSelectedCell(item, normalized))) next.push(normalized);
    }
    this.applySelection(this._selectionMode === 'single' ? next.slice(0, 1) : next);
  }

  /**
   * 追加选中：已选中的面按「级别 + 范围」去重，未选中的面追加到集合末尾。
   * 单选模式下等价于「把入参第一个面作为唯一选中面」。
   * 返回追加后的全部选中面。
   */
  selectCells(cells: GroundGridSelectedCellInput[]): GroundGridSelectedCell[] {
    this.assertAlive();
    const merged = this._selectionMode === 'single'
      ? cells.slice(0, 1)
      : [...this._selectedCells, ...cells];
    this.setSelectedCells(merged);
    return this.selectedCells;
  }

  /** 取消指定网格面的选中（不在集合中的面自动忽略）。 */
  deselectCells(cells: GroundGridSelectedCellInput[]): void {
    this.assertAlive();
    if (cells.length === 0) return;
    const remaining = this._selectedCells.filter(
      (item) => !cells.some((cell) => sameSelectedCell(item, cell))
    );
    if (remaining.length === this._selectedCells.length) return;
    this.applySelection(remaining);
  }

  /** 判断指定网格面是否已在选中集合中。 */
  isSelected(cell: GroundGridSelectedCellInput | undefined): boolean {
    if (!cell) return false;
    return this._selectedCells.some((item) => sameSelectedCell(item, cell));
  }

  /**
   * 根据点选/外部传入的经纬度判断当前级别所在网格面并选中高亮。
   * 等价于：经纬度 → getGeographicGridCell → 按当前级别选中。
   * 单选模式下替换旧选中；多选模式下追加（已选中时保持选中，不取消）。
   * 返回命中的网格面数据（含编码、范围、中心与四个角点）。
   */
  selectAt(
    longitude: number,
    latitude: number,
    level: GeographicGridLevel = this.currentLevel
  ): GroundGridSelectedCell {
    this.assertAlive();
    const cell = this.cellAt(longitude, latitude, level);
    if (this._selectionMode === 'multiple') {
      if (!this.isSelected(cell)) this.applySelection([...this._selectedCells, cell]);
    } else {
      this.applySelection([cell]);
    }
    return cell;
  }

  /**
   * 按经纬度切换选中状态（多选点选的核心：点已选中面取消、点未选中面追加）。
   * 单选模式下始终为「选中该面」；多选模式下命中已选中面则从集合中移除。
   * 返回命中面与切换后的选中状态。
   */
  toggleAt(
    longitude: number,
    latitude: number,
    level: GeographicGridLevel = this.currentLevel
  ): GroundGridCellToggleResult {
    this.assertAlive();
    const cell = this.cellAt(longitude, latitude, level);
    if (this._selectionMode === 'single') {
      this.applySelection([cell]);
      return { cell, selected: true };
    }
    return { cell, selected: this.toggleSelectedCell(cell) };
  }

  /**
   * 按经纬度取消选中（多选集合中移除该格；未选中时不做任何变化）。
   * 返回是否发生了取消操作。
   */
  deselectAt(
    longitude: number,
    latitude: number,
    level: GeographicGridLevel = this.currentLevel
  ): boolean {
    this.assertAlive();
    const cell = this.cellAt(longitude, latitude, level);
    if (!this.isSelected(cell)) return false;
    this.applySelection(
      this._selectedCells.filter((item) => !sameSelectedCell(item, cell))
    );
    return true;
  }

  /** 运行时更新点选高亮样式：填充色/透明度、边框色/透明度/宽度，无需重建网格。 */
  setSelectionStyle(style: GroundGridSelectionStyle = {}): void {
    this.assertAlive();
    this.applySelectionStyle(style);
    this.rebuildSelectionOverlay();
    this.viewer.scene.requestRender();
  }

  /**
   * 屏幕坐标拾取：按实际渲染表面点反查当前级别网格面。
   * 优先取 scene.pickPosition 的屏幕深度交点（即鼠标位置实际渲染的地面点），
   * 再回退 Globe/地形表面交点；地形瓦片未就绪时回退椭球面交点并按已采样
   * 地形高度修正，保证 8/9 级小网格点选时不偏移到相邻面。
   */
  pick(position: Cartesian2): GroundGridSelectedCell | undefined {
    if (this.destroyed) return undefined;
    const scene = this.viewer.scene;

    // 1) 屏幕深度采样：与贴地网格实际渲染到像素的位置完全一致，8/9 级最可靠。
    if (scene.pickPositionSupported) {
      const depthPoint = scene.pickPosition(position);
      if (depthPoint) {
        const cartographic = Cartographic.fromCartesian(depthPoint);
        return this.snapToRenderedCell(this.cellAt(
          CesiumMath.toDegrees(cartographic.longitude),
          CesiumMath.toDegrees(cartographic.latitude)
        ), position);
      }
    }

    // 2) Globe/地形几何求交：深度不可用时的贴地拾取。
    const ray = scene.camera.getPickRay(position);
    if (!ray) return undefined;
    const globePoint = scene.globe.pick(ray, scene);
    if (globePoint) {
      const cartographic = Cartographic.fromCartesian(globePoint);
      return this.snapToRenderedCell(this.cellAt(
        CesiumMath.toDegrees(cartographic.longitude),
        CesiumMath.toDegrees(cartographic.latitude)
      ), position);
    }

    // 3) 回退椭球交点，并按已采样的地形高度修正。
    const ellipsoidPoint = scene.camera.pickEllipsoid(position);
    if (ellipsoidPoint) {
      const cartographic = Cartographic.fromCartesian(ellipsoidPoint);
      const terrainHeight = scene.globe.getHeight(cartographic);
      if (terrainHeight !== undefined) {
        const terrainPoint = Cartesian3.fromRadians(
          cartographic.longitude,
          cartographic.latitude,
          terrainHeight
        );
        const surface = Cartographic.fromCartesian(terrainPoint);
        return this.snapToRenderedCell(this.cellAt(
          CesiumMath.toDegrees(surface.longitude),
          CesiumMath.toDegrees(surface.latitude)
        ), position);
      }
      return this.snapToRenderedCell(this.cellAt(
        CesiumMath.toDegrees(cartographic.longitude),
        CesiumMath.toDegrees(cartographic.latitude)
      ), position);
    }
    return undefined;
  }

  /**
   * 屏幕空间校正：把基准格及其相邻候选格中心投影到屏幕，
   * 选择离鼠标最近的格子作为最终命中。用于贴地纹理在细粒度级别
   * 下与纯经纬度 cellAt 存在约一格视觉偏移时的兜底对齐。
   */
  private snapToRenderedCell(
    base: GroundGridSelectedCell,
    position: Cartesian2
  ): GroundGridSelectedCell {
    if (!this.visible) return base;
    const scene = this.viewer.scene;
    const resolution = base.resolutionDegrees;
    const offsets = [-1, 0, 1] as const;
    let best = base;
    let bestSquared = Number.POSITIVE_INFINITY;

    for (const dLon of offsets) {
      for (const dLat of offsets) {
        const anchorLon = base.west + dLon * resolution;
        const anchorLat = base.south + dLat * resolution;
        if (
          anchorLon < -180 ||
          anchorLon > 180 ||
          anchorLat < -90 ||
          anchorLat > 90
        ) {
          continue;
        }
        const candidate = this.cellAt(anchorLon, anchorLat, base.level);
        const center = candidate.center;
        const cartographic = Cartographic.fromDegrees(center.longitude, center.latitude);
        const terrainHeight = scene.globe.getHeight(cartographic);
        if (terrainHeight !== undefined) cartographic.height = terrainHeight;
        const world = Cartesian3.fromRadians(
          cartographic.longitude,
          cartographic.latitude,
          cartographic.height
        );
        const screen = worldToWindowCoordinates(scene, world);
        if (!screen) continue;

        const dx = screen.x - position.x;
        const dy = screen.y - position.y;
        const distanceSquared = dx * dx + dy * dy;
        if (distanceSquared < bestSquared) {
          bestSquared = distanceSquared;
          best = candidate;
        }
      }
    }
    return best;
  }

  /** 经纬度反查当前级别所在的网格面（含编码、中心与四个角点）。 */
  cellAt(
    longitude: number,
    latitude: number,
    level: GeographicGridLevel = this.currentLevel
  ): GroundGridSelectedCell {
    // 与共享 grid-code 同一来源：floor 定位所在格，并用格内点生成编码，
    // 保证 cellAt / selectAt / 标签编码 / 纹理边界都按同一套九级规则。
    return createSelectedCell(getGeographicGridCell(longitude, latitude, level));
  }

  /** 立即按当前相机视域重建可见网格。 */
  refresh(): void {
    if (this.destroyed || this.viewer.isDestroyed()) return;

    const bounds = this.getViewBounds();
    const nextLevel = this.levelMode === 'auto'
      ? this.selectAutomaticLevel(bounds)
      : this.levelMode;
    if (nextLevel !== this.currentLevel) {
      this.clearSelection();
      this.currentLevel = nextLevel;
      this.onLevelChange?.(nextLevel);
    }
    const definition = getGeographicGridDefinition(nextLevel);
    const estimatedLineCount = this.estimateLineCount(bounds, definition.resolutionDegrees);
    this.removeGridPrimitives();
    this.labelCollection.removeAll();
    this.removeSelectionOverlay();

    if (estimatedLineCount > this.maximumLines) {
      this.onRenderLimitExceeded?.({
        level: nextLevel,
        estimatedLineCount,
        maximumLines: this.maximumLines
      });
      this.viewer.scene.requestRender();
      return;
    }

    this.createGridPrimitives(bounds, definition.resolutionDegrees);
    this.createLabels(bounds, nextLevel, definition.resolutionDegrees);
    this.rebuildSelectionOverlay();
    this.viewer.scene.requestRender();
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.removeCameraMoveEndListener();
    this.removeScreenSpaceHandler();
    if (!this.viewer.isDestroyed()) {
      this.removeGridPrimitives();
      this.removeSelectionOverlay();
      this.viewer.scene.primitives.remove(this.labelCollection);
      if (this.ownsFxaa) releaseFxaa(this.viewer);
      this.viewer.scene.requestRender();
    }
    this._selectedCells = [];
  }

  private createGridPrimitives(bounds: ViewBounds, resolution: number): void {
    const latitudeBoundaryIndices = collectLatitudeBoundaryIndices(bounds, resolution);
    const canvas = this.viewer.scene.canvas;
    const pixelRatio = Math.min(globalThis.devicePixelRatio ?? 1, 2);

    for (const interval of bounds.longitudeIntervals) {
      const intervalSpan = interval.east - interval.west;
      if (intervalSpan <= 0 || bounds.latitudeSpan <= 0) continue;

      const intervalRatio = intervalSpan / Math.max(bounds.longitudeSpan, intervalSpan);
      const textureWidth = clampTextureDimension(canvas.clientWidth * intervalRatio * pixelRatio);
      const textureHeight = clampTextureDimension(canvas.clientHeight * pixelRatio);
      const texture = document.createElement('canvas');
      texture.width = textureWidth;
      texture.height = textureHeight;
      const context = texture.getContext('2d');
      if (!context) continue;

      const longitudeBoundaryIndices = collectLongitudeBoundaryIndices([interval], resolution);
      context.beginPath();
      for (const index of longitudeBoundaryIndices) {
        const longitude = resolveIntervalLongitude(index, resolution, interval);
        const x = (longitude - interval.west) / intervalSpan * textureWidth;
        context.moveTo(x, 0);
        context.lineTo(x, textureHeight);
      }
      for (const index of latitudeBoundaryIndices) {
        const latitude = 90 - index * resolution;
        const y = (bounds.north - latitude) / bounds.latitudeSpan * textureHeight;
        context.moveTo(0, y);
        context.lineTo(textureWidth, y);
      }
      context.globalAlpha = this.style.opacity;
      context.strokeStyle = this.style.color.withAlpha(1).toCssColorString();
      context.lineWidth = Math.max(0.5, this.style.width * pixelRatio);
      context.lineCap = 'butt';
      context.lineJoin = 'miter';
      context.stroke();

      const rectangle = Rectangle.fromDegrees(
        interval.west,
        bounds.south,
        interval.east,
        bounds.north
      );
      const material = Material.fromType(Material.ImageType, { image: texture });
      const primitive = this.viewer.scene.groundPrimitives.add(new GroundPrimitive({
        geometryInstances: new GeometryInstance({
          geometry: new RectangleGeometry({
            rectangle,
            vertexFormat: EllipsoidSurfaceAppearance.VERTEX_FORMAT
          })
        }),
        appearance: new EllipsoidSurfaceAppearance({
          aboveGround: true,
          faceForward: true,
          flat: true,
          translucent: true,
          material
        }),
        allowPicking: false,
        asynchronous: true,
        show: this.visible
      }));
      this.gridPrimitives.push(primitive);
    }
  }

  private createLabels(
    bounds: ViewBounds,
    level: GeographicGridLevel,
    resolution: number
  ): void {
    if (!this.showLabels || this.maximumLabels === 0) return;

    const longitudeCellIndices = collectLongitudeCellIndices(bounds.longitudeIntervals, resolution);
    const latitudeCellIndices = collectLatitudeCellIndices(bounds, resolution);
    if (longitudeCellIndices.length * latitudeCellIndices.length > this.maximumLabels) return;
    if (!this.canFitFullLabels(bounds, level, resolution)) return;

    for (const latitudeIndex of latitudeCellIndices) {
      const latitude = 90 - (latitudeIndex + 0.5) * resolution;
      for (const longitudeIndex of longitudeCellIndices) {
        const longitude = -180 + (longitudeIndex + 0.5) * resolution;
        this.labelCollection.add({
          position: Cartesian3.fromDegrees(longitude, latitude),
          text: getGeographicGridCode(longitude, latitude, level),
          font: this.labelFont,
          fillColor: this.labelColor,
          showBackground: true,
          backgroundColor: this.labelBackgroundColor,
          backgroundPadding: new Cartesian2(3, 2),
          horizontalOrigin: HorizontalOrigin.CENTER,
          verticalOrigin: VerticalOrigin.CENTER,
          heightReference: HeightReference.CLAMP_TO_GROUND,
          disableDepthTestDistance: Number.POSITIVE_INFINITY
        });
      }
    }
  }

  private canFitFullLabels(
    bounds: ViewBounds,
    level: GeographicGridLevel,
    resolution: number
  ): boolean {
    const horizontalCellCount = Math.max(1, bounds.longitudeSpan / resolution);
    const verticalCellCount = Math.max(1, bounds.latitudeSpan / resolution);
    const cellWidth = this.viewer.scene.canvas.clientWidth / horizontalCellCount;
    const cellHeight = this.viewer.scene.canvas.clientHeight / verticalCellCount;
    const fontSize = parseFontPixelSize(this.labelFont);
    const codeLength = getGeographicGridDefinition(level).codeLength;
    const estimatedTextWidth = codeLength * fontSize * 0.62 + 8;
    const estimatedTextHeight = fontSize + 6;
    return cellWidth >= estimatedTextWidth && cellHeight >= estimatedTextHeight;
  }

  private getViewBounds(): ViewBounds {
    const rectangle = this.viewer.camera.computeViewRectangle(this.viewer.scene.globe.ellipsoid)
      ?? Rectangle.MAX_VALUE;
    const west = clampLongitude(CesiumMath.toDegrees(rectangle.west));
    const east = clampLongitude(CesiumMath.toDegrees(rectangle.east));
    const south = Math.max(-90, CesiumMath.toDegrees(rectangle.south));
    const north = Math.min(90, CesiumMath.toDegrees(rectangle.north));
    const wrapsDateLine = east < west;
    const longitudeIntervals = wrapsDateLine
      ? [{ west, east: 180 }, { west: -180, east }]
      : [{ west, east }];
    const longitudeSpan = wrapsDateLine ? 360 - west + east : east - west;

    return {
      west,
      south,
      east,
      north,
      longitudeIntervals,
      longitudeSpan,
      latitudeSpan: north - south
    };
  }

  private selectAutomaticLevel(bounds: ViewBounds): GeographicGridLevel {
    let selectedLevel: GeographicGridLevel = 1;
    for (const definition of GEOGRAPHIC_GRID_DEFINITIONS) {
      const horizontalCellCount = bounds.longitudeSpan / definition.resolutionDegrees;
      const verticalCellCount = bounds.latitudeSpan / definition.resolutionDegrees;
      if (horizontalCellCount > this.maximumAutoCells || verticalCellCount > this.maximumAutoCells) {
        break;
      }
      selectedLevel = definition.level;
    }
    return selectedLevel;
  }

  private estimateLineCount(bounds: ViewBounds, resolution: number): number {
    const longitudeLineCount = bounds.longitudeIntervals.reduce(
      (total, interval) => total + countBoundaries(interval.west + 180, interval.east + 180, resolution),
      0
    );
    const latitudeLineCount = countBoundaries(90 - bounds.north, 90 - bounds.south, resolution);
    return longitudeLineCount + latitudeLineCount * bounds.longitudeIntervals.length;
  }

  private removeGridPrimitives(): void {
    const collection = this.viewer.scene.groundPrimitives;
    for (const primitive of this.gridPrimitives) {
      if (primitive.isDestroyed()) continue;
      if (collection.contains(primitive)) collection.remove(primitive);
      if (!primitive.isDestroyed()) primitive.destroy();
    }
    this.gridPrimitives.length = 0;
  }

  /**
   * 重建选中网格面高亮：全部选中面合并为「半透明填充 + 加粗贴地边框」两个
   * GroundPrimitive（每个选中面一个 GeometryInstance），多选时也只有 2 个 primitive。
   */
  private rebuildSelectionOverlay(): void {
    this.removeSelectionOverlay();
    if (!this.visible || this._selectedCells.length === 0) return;
    const collection = this.viewer.scene.groundPrimitives;

    const fillColor = this.selectionFillColor.withAlpha(this.selectionFillOpacity);
    if (fillColor.alpha > 0) {
      const instances = this._selectedCells.map(
        (cell) => new GeometryInstance({
          geometry: new RectangleGeometry({
            rectangle: Rectangle.fromDegrees(cell.west, cell.south, cell.east, cell.north),
            vertexFormat: PerInstanceColorAppearance.VERTEX_FORMAT
          }),
          attributes: {
            color: ColorGeometryInstanceAttribute.fromColor(fillColor)
          }
        })
      );
      const fill = new GroundPrimitive({
        geometryInstances: instances,
        appearance: new PerInstanceColorAppearance({ flat: true, translucent: true }),
        asynchronous: false,
        show: this.visible
      });
      this.selectionPrimitives.push(collection.add(fill));
    }

    const outlineColor = this.selectionOutlineColor.withAlpha(this.selectionOutlineOpacity);
    if (outlineColor.alpha > 0 && this.selectionOutlineWidth > 0) {
      const instances = this._selectedCells.map(
        (cell) => new GeometryInstance({
          geometry: new GroundPolylineGeometry({
            positions: [
              Cartesian3.fromDegrees(cell.west, cell.south),
              Cartesian3.fromDegrees(cell.east, cell.south),
              Cartesian3.fromDegrees(cell.east, cell.north),
              Cartesian3.fromDegrees(cell.west, cell.north)
            ],
            width: this.selectionOutlineWidth,
            loop: true
          }),
          attributes: {
            color: ColorGeometryInstanceAttribute.fromColor(outlineColor)
          }
        })
      );
      const outline = new GroundPolylinePrimitive({
        geometryInstances: instances,
        appearance: new PolylineColorAppearance(),
        asynchronous: false,
        show: this.visible
      });
      this.selectionPrimitives.push(collection.add(outline));
    }
  }

  private removeSelectionOverlay(): void {
    const collection = this.viewer.scene.groundPrimitives;
    for (const primitive of this.selectionPrimitives) {
      if (primitive.isDestroyed()) continue;
      // Cesium PrimitiveCollection 默认 destroyPrimitives = true，
      // remove() 已销毁对象；此处按集合配置决定是否需手动 destroy，避免重复销毁。
      if (collection.contains(primitive)) collection.remove(primitive);
      if (!primitive.isDestroyed()) primitive.destroy();
    }
    this.selectionPrimitives.length = 0;
  }

  private ensureScreenSpaceHandler(): void {
    if (this.screenSpaceHandler) return;
    const handler = new ScreenSpaceEventHandler(this.viewer.scene.canvas);
    handler.setInputAction(
      (event: ScreenSpaceEventHandler.PositionedEvent) => this.onLayerClick(event.position),
      ScreenSpaceEventType.LEFT_CLICK
    );
    this.screenSpaceHandler = handler;
  }

  private removeScreenSpaceHandler(): void {
    if (this.screenSpaceHandler) {
      this.screenSpaceHandler.destroy();
      this.screenSpaceHandler = undefined;
    }
  }

  /** 合并并解析点选高亮样式（undefined 字段保留原值，构造期回退默认值）。 */
  private applySelectionStyle(style: GroundGridSelectionStyle): void {
    if (style.fillColor !== undefined) {
      this.selectionFillColor = resolveColor(style.fillColor, 'selectionStyle.fillColor');
    }
    if (style.outlineColor !== undefined) {
      this.selectionOutlineColor = resolveColor(style.outlineColor, 'selectionStyle.outlineColor');
    }
    if (style.fillOpacity !== undefined) {
      this.selectionFillOpacity = validateOpacity(style.fillOpacity);
    }
    if (style.outlineOpacity !== undefined) {
      this.selectionOutlineOpacity = validateOpacity(style.outlineOpacity);
    }
    if (style.outlineWidth !== undefined) {
      this.selectionOutlineWidth = validatePositiveNumber(
        style.outlineWidth,
        'selectionStyle.outlineWidth'
      );
    }
  }

  private onLayerClick(position: Cartesian2): void {
    if (this.destroyed || !this.visible || !this.selectable) return;
    const multiple = this._selectionMode === 'multiple';
    // 视域线数超限时没有可点选的网格：单选按旧行为清空，多选保持现有选中集合。
    if (this.gridPrimitives.length === 0) {
      if (!multiple) this.applySelection([]);
      return;
    }
    const cell = this.pick(position);
    if (!cell) {
      // 点击空白：单选清空选中；多选保留已有选中，避免误点丢失批量选择结果。
      if (!multiple) this.applySelection([]);
      return;
    }
    if (multiple) {
      this.toggleSelectedCell(cell);
      return;
    }
    this.applySelection([cell]);
  }

  /** 多选切换：已选中则移除、未选中则追加；返回切换后是否处于选中态。 */
  private toggleSelectedCell(cell: GroundGridSelectedCell): boolean {
    if (this.isSelected(cell)) {
      this.applySelection(
        this._selectedCells.filter((item) => !sameSelectedCell(item, cell))
      );
      return false;
    }
    this.applySelection([...this._selectedCells, cell]);
    return true;
  }

  /** 统一收敛选中集合变更：高亮重建 + 回调通知 + 重绘请求（内容相同则直接返回）。 */
  private applySelection(next: GroundGridSelectedCell[]): void {
    if (sameSelectedCells(this._selectedCells, next)) return;
    this._selectedCells = next;
    this.rebuildSelectionOverlay();
    this.onSelect?.(this.selectedCell);
    this.onSelectionChange?.(this.selectedCells);
    this.viewer.scene.requestRender();
  }

  /** 把基础格子（getGeographicGridCell / cellAt 结果）补全为完整选中面。 */
  private normalizeSelectedCell(cell: GroundGridSelectedCellInput): GroundGridSelectedCell {
    const candidate = cell as Partial<GroundGridSelectedCell>;
    if (candidate.center && candidate.points && candidate.points.length > 0) {
      return candidate as GroundGridSelectedCell;
    }
    return createSelectedCell(cell);
  }

  private assertAlive(): void {
    if (this.destroyed) throw new Error('[GroundGridLayer] The layer has been destroyed.');
  }
}

function createSelectedCell(
  cell: Pick<
    GroundGridSelectedCell,
    'level' | 'code' | 'west' | 'south' | 'east' | 'north' | 'resolutionDegrees'
  >
): GroundGridSelectedCell {
  const { west, south, east, north } = cell;
  const points: GroundGridCornerPoint[] = [
    {
      name: 'northwest',
      longitude: west,
      latitude: north,
      position: Cartesian3.fromDegrees(west, north)
    },
    {
      name: 'northeast',
      longitude: east,
      latitude: north,
      position: Cartesian3.fromDegrees(east, north)
    },
    {
      name: 'southeast',
      longitude: east,
      latitude: south,
      position: Cartesian3.fromDegrees(east, south)
    },
    {
      name: 'southwest',
      longitude: west,
      latitude: south,
      position: Cartesian3.fromDegrees(west, south)
    }
  ];
  return {
    ...cell,
    center: {
      longitude: (west + east) / 2,
      latitude: (south + north) / 2
    },
    points
  };
}

function sameSelectedCell(
  a: GroundGridSelectedCellInput | undefined,
  b: GroundGridSelectedCellInput | undefined
): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return (
    a.level === b.level &&
    a.west === b.west &&
    a.south === b.south &&
    a.east === b.east &&
    a.north === b.north
  );
}

/** 选中集合是否完全相同（含顺序）。 */
function sameSelectedCells(
  a: GroundGridSelectedCell[],
  b: GroundGridSelectedCell[]
): boolean {
  if (a.length !== b.length) return false;
  return a.every((cell, index) => sameSelectedCell(cell, b[index]));
}

/** 世界坐标 → 窗口坐标（兼容 cesium 1.95 与新版）。 */
function worldToWindowCoordinates(
  scene: Viewer['scene'],
  position: Cartesian3
): Cartesian2 | undefined {
  const transforms = SceneTransforms as unknown as {
    worldToWindowCoordinates?: (
      s: unknown,
      p: unknown,
      r?: unknown
    ) => Cartesian2 | undefined;
    wgs84ToWindowCoordinates?: (
      s: unknown,
      p: unknown,
      r?: unknown
    ) => Cartesian2 | undefined;
  };
  const fn = transforms.worldToWindowCoordinates ?? transforms.wgs84ToWindowCoordinates;
  return fn ? fn(scene, position) : undefined;
}

function collectLongitudeBoundaryIndices(
  intervals: LongitudeInterval[],
  resolution: number
): number[] {
  const maximumIndex = Math.round(360 / resolution);
  const indices = new Set<number>();
  for (const interval of intervals) {
    const first = Math.max(0, Math.ceil((interval.west + 180) / resolution - INDEX_EPSILON));
    const last = Math.min(
      maximumIndex,
      Math.floor((interval.east + 180) / resolution + INDEX_EPSILON)
    );
    for (let index = first; index <= last; index += 1) {
      indices.add(index === maximumIndex ? 0 : index);
    }
  }
  return [...indices];
}

function collectLatitudeBoundaryIndices(bounds: ViewBounds, resolution: number): number[] {
  const maximumIndex = Math.round(180 / resolution);
  const first = Math.max(1, Math.ceil((90 - bounds.north) / resolution - INDEX_EPSILON));
  const last = Math.min(
    maximumIndex - 1,
    Math.floor((90 - bounds.south) / resolution + INDEX_EPSILON)
  );
  const indices: number[] = [];
  for (let index = first; index <= last; index += 1) indices.push(index);
  return indices;
}

function collectLongitudeCellIndices(
  intervals: LongitudeInterval[],
  resolution: number
): number[] {
  const maximumIndex = Math.round(360 / resolution) - 1;
  const indices = new Set<number>();
  for (const interval of intervals) {
    const first = Math.max(0, Math.floor((interval.west + 180) / resolution));
    const last = Math.min(
      maximumIndex,
      Math.ceil((interval.east + 180) / resolution - INDEX_EPSILON) - 1
    );
    for (let index = first; index <= last; index += 1) indices.add(index);
  }
  return [...indices];
}

function collectLatitudeCellIndices(bounds: ViewBounds, resolution: number): number[] {
  const maximumIndex = Math.round(180 / resolution) - 1;
  const first = Math.max(0, Math.floor((90 - bounds.north) / resolution));
  const last = Math.min(
    maximumIndex,
    Math.ceil((90 - bounds.south) / resolution - INDEX_EPSILON) - 1
  );
  const indices: number[] = [];
  for (let index = first; index <= last; index += 1) indices.push(index);
  return indices;
}

function countBoundaries(minimum: number, maximum: number, resolution: number): number {
  const first = Math.ceil(minimum / resolution - INDEX_EPSILON);
  const last = Math.floor(maximum / resolution + INDEX_EPSILON);
  return Math.max(0, last - first + 1);
}

function resolveIntervalLongitude(
  index: number,
  resolution: number,
  interval: LongitudeInterval
): number {
  if (index === 0 && interval.west > 0) return 180;
  return -180 + index * resolution;
}

function clampTextureDimension(value: number): number {
  return Math.max(1, Math.min(MAX_TEXTURE_DIMENSION, Math.ceil(value)));
}

function acquireFxaa(viewer: Viewer): void {
  const scene = viewer.scene;
  const existing = FXAA_OWNERS.get(scene);
  if (existing) {
    existing.count += 1;
    return;
  }

  FXAA_OWNERS.set(scene, {
    count: 1,
    originalEnabled: scene.postProcessStages.fxaa.enabled
  });
  scene.postProcessStages.fxaa.enabled = true;
}

function releaseFxaa(viewer: Viewer): void {
  const scene = viewer.scene;
  const state = FXAA_OWNERS.get(scene);
  if (!state) return;

  state.count -= 1;
  if (state.count > 0) return;
  scene.postProcessStages.fxaa.enabled = state.originalEnabled;
  FXAA_OWNERS.delete(scene);
}
