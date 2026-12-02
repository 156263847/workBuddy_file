/**
 * Cesium 气象雷达图层。
 *
 * 一个文件内完成压缩包解析、气象网格解码、Canvas 可视化和 Cesium 图层生命周期管理。
 * 支持本项目的 ZIP + data.bin 格式，同时兼容真正的 GZIP 和未压缩 data.bin。
 */
import {
  Cartesian2,
  Color,
  GeometryInstance,
  Material,
  MaterialAppearance,
  Primitive,
  Rectangle,
  RectangleGeometry,
} from "cesium";
import { contours as createContours } from "d3-contour";
import { gunzipSync, unzipSync } from "fflate";

export const RadarRenderMode = Object.freeze({
  CONTOUR: "contour",
  GRADIENT: "gradient",
  RASTER: "raster",
});

/** 中国气象雷达反射率常用色阶，低于 5 dBZ 默认透明。 */
export const DEFAULT_RADAR_COLOR_STOPS = Object.freeze([
  Object.freeze({ value: 0, color: Object.freeze([0, 0, 0, 0]) }),
  Object.freeze({ value: 5, color: Object.freeze([0, 236, 236, 220]) }),
  Object.freeze({ value: 10, color: Object.freeze([1, 160, 246, 230]) }),
  Object.freeze({ value: 15, color: Object.freeze([0, 216, 0, 235]) }),
  Object.freeze({ value: 20, color: Object.freeze([1, 144, 0, 235]) }),
  Object.freeze({ value: 25, color: Object.freeze([255, 255, 0, 240]) }),
  Object.freeze({ value: 30, color: Object.freeze([231, 192, 0, 240]) }),
  Object.freeze({ value: 35, color: Object.freeze([255, 144, 0, 245]) }),
  Object.freeze({ value: 40, color: Object.freeze([255, 0, 0, 245]) }),
  Object.freeze({ value: 45, color: Object.freeze([214, 0, 0, 245]) }),
  Object.freeze({ value: 50, color: Object.freeze([176, 0, 0, 245]) }),
  Object.freeze({ value: 55, color: Object.freeze([255, 0, 255, 245]) }),
  Object.freeze({ value: 60, color: Object.freeze([153, 85, 201, 245]) }),
  Object.freeze({ value: 65, color: Object.freeze([255, 255, 255, 250]) }),
  Object.freeze({ value: 75, color: Object.freeze([255, 255, 255, 250]) }),
]);

const DEFAULT_CONTOUR_LEVELS = Object.freeze([
  5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55, 60, 65, 70,
]);
const VALID_RENDER_MODES = new Set(Object.values(RadarRenderMode));
const HEADER_SEARCH_LIMIT = 4096;
const HEADER_MAX_LENGTH = 1024 * 1024;
const DEFAULT_MAX_TEXTURE_SIZE = 1024;
const DEFAULT_MAX_CONTOUR_GRID_SIZE = 640;
const EARTH_RADIUS_METERS = 6371008.8;

/** @typedef {'contour' | 'gradient' | 'raster'} RadarRenderModeValue */

/**
 * @typedef {Object} RadarColorStop
 * @property {number} value
 * @property {string | import('cesium').Color | number[]} color
 */

/**
 * @typedef {Object} RadarDbzFilterRange
 * @property {number} min
 * @property {number} max
 */

/**
 * @typedef {Object} RadarBounds
 * @property {number} west
 * @property {number} south
 * @property {number} east
 * @property {number} north
 */

/**
 * @typedef {Object} RadarLayerOptions
 * @property {RadarRenderModeValue} [renderMode='gradient']
 * @property {number} [opacity=0.72]
 * @property {boolean} [visible=true]
 * @property {number} [height=0]
 * @property {number} [minValue=0]
 * @property {number} [maxValue=75]
 * @property {RadarDbzFilterRange | null} [dbzFilterRange=null]
 * @property {RadarColorStop[]} [colorStops]
 * @property {number[]} [contourLevels]
 * @property {number} [contourWidth=1.4]
 * @property {number} [maxTextureSize=1024]
 * @property {number} [maxContourGridSize=640]
 * @property {string} [id]
 */

/**
 * @typedef {Object} RadarGridData
 * @property {ArrayLike<number>} data 已转换为物理量的行优先网格。
 * @property {number} width
 * @property {number} height
 * @property {RadarBounds} bounds
 * @property {number} [noDataValue]
 * @property {Object} [header]
 * @property {Object} [stats]
 */

/**
 * @typedef {Object} RadarDataStats
 * @property {number} total
 * @property {number} valid
 * @property {number} missing
 * @property {number | null} min
 * @property {number | null} max
 * @property {number | null} average
 */

/**
 * @typedef {RadarGridData & {
 *   noDataValue: number,
 *   stats: RadarDataStats,
 *   normalizedOrientation: boolean,
 *   timeIndex?: number,
 *   levelIndex?: number
 * }} RadarParsedData
 */

/**
 * @typedef {Object} RadarLoadOptions
 * @property {number} [timeIndex=0]
 * @property {number} [levelIndex=0]
 * @property {RequestInit} [requestInit]
 */

/**
 * @typedef {Object} RadarThresholdGeoJSONOptions
 * @property {number} [maxGridSize] 等值面计算使用的最大网格边长；省略时使用原始网格。
 */

/** @typedef {[number, number]} RadarGeoJSONPosition */

/**
 * @typedef {Object} RadarThresholdProperties
 * @property {number} dbzThreshold
 * @property {number} minAreaKm2
 * @property {number} areaKm2
 */

/**
 * @typedef {Object} RadarThresholdFeature
 * @property {'Feature'} type
 * @property {string} id
 * @property {RadarThresholdProperties} properties
 * @property {{type: 'Polygon', coordinates: RadarGeoJSONPosition[][]}} geometry
 */

/**
 * @typedef {Object} RadarThresholdFeatureCollection
 * @property {'FeatureCollection'} type
 * @property {RadarThresholdFeature[]} features
 */

/** @typedef {string | URL | Request | Blob | ArrayBuffer | ArrayBufferView | {arrayBuffer: () => Promise<ArrayBuffer>}} RadarDataSource */

function ensureFiniteNumber(value, name) {
  const number = Number(value);
  if (!Number.isFinite(number)) {
    throw new TypeError(`[RadarLayer] ${name} 必须是有限数值。`);
  }
  return number;
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function normalizeDbzFilterRange(range) {
  if (range == null) return null;
  const min = ensureFiniteNumber(range.min, "dbzFilterRange.min");
  const max = ensureFiniteNumber(range.max, "dbzFilterRange.max");
  if (min >= max) {
    throw new RangeError(
      "[RadarLayer] dbzFilterRange.min 必须小于 dbzFilterRange.max。",
    );
  }
  return { min, max };
}

function isWithinDbzFilter(value, range) {
  return !range || (value >= range.min && value <= range.max);
}

function normalizeMode(mode) {
  const aliases = {
    isoline: RadarRenderMode.CONTOUR,
    grid: RadarRenderMode.RASTER,
  };
  const normalized = aliases[mode] ?? mode;
  if (!VALID_RENDER_MODES.has(normalized)) {
    throw new RangeError(
      `[RadarLayer] 不支持渲染方式 "${String(mode)}"，可选值为 contour、gradient、raster。`,
    );
  }
  return normalized;
}

function assertViewer(viewer) {
  if (!viewer?.scene?.primitives || !viewer.camera) {
    throw new TypeError(
      "[RadarLayer] viewer 必须是有效的 Cesium.Viewer 实例。",
    );
  }
}

function toUint8Array(value) {
  if (value instanceof Uint8Array) return value;
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (ArrayBuffer.isView(value)) {
    return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  }
  throw new TypeError(
    "[RadarLayer] 数据源必须是 ArrayBuffer、TypedArray、Blob 或 URL。",
  );
}

/** 从 ZIP/GZIP 容器中取得内部 data.bin；未压缩数据会原样返回。 */
function unpackBinary(source) {
  const bytes = toUint8Array(source);
  if (bytes.length < 4)
    throw new Error("[RadarLayer] 雷达文件内容为空或不完整。");

  const isZip = bytes[0] === 0x50 && bytes[1] === 0x4b;
  if (isZip) {
    const files = unzipSync(bytes);
    const entryName =
      Object.keys(files).find((name) => /(^|\/)data\.bin$/i.test(name)) ??
      Object.keys(files).find((name) => !name.endsWith("/"));
    if (!entryName || !files[entryName]) {
      throw new Error("[RadarLayer] ZIP 文件中未找到 data.bin。");
    }
    return files[entryName];
  }

  const isGzip = bytes[0] === 0x1f && bytes[1] === 0x8b;
  return isGzip ? gunzipSync(bytes) : bytes;
}

function findHeader(binary) {
  const maxOffset = Math.min(HEADER_SEARCH_LIMIT, binary.length - 5);
  const decoder = new TextDecoder("utf-8");

  for (let offset = 0; offset <= maxOffset; offset += 1) {
    const view = new DataView(
      binary.buffer,
      binary.byteOffset + offset,
      binary.byteLength - offset,
    );
    const headerLength = view.getUint32(0, true);
    if (
      headerLength <= 1 ||
      headerLength > HEADER_MAX_LENGTH ||
      offset + 4 + headerLength > binary.length
    ) {
      continue;
    }
    if (binary[offset + 4] !== 0x7b) continue;

    try {
      const json = decoder.decode(
        binary.subarray(offset + 4, offset + 4 + headerLength),
      );
      const header = JSON.parse(json);
      if (
        Number(header.xSize) > 0 &&
        Number(header.ySize) > 0 &&
        header.dataType
      ) {
        return { header, dataOffset: offset + 4 + headerLength };
      }
    } catch {
      // 当前偏移不是合法头部，继续搜索。
    }
  }

  throw new Error("[RadarLayer] 无法找到有效的 JSON 网格头部。");
}

function resolveDataType(header) {
  const type = String(header.dataType ?? "Float32").toLowerCase();
  const unsigned = Boolean(header.unsigned) || type.startsWith("uint");
  if (type === "int8" || type === "uint8") {
    return { bytes: 1, read: unsigned ? "getUint8" : "getInt8" };
  }
  if (type === "int16" || type === "uint16") {
    return { bytes: 2, read: unsigned ? "getUint16" : "getInt16" };
  }
  if (type === "int32" || type === "uint32") {
    return { bytes: 4, read: unsigned ? "getUint32" : "getInt32" };
  }
  if (type === "float64" || type === "double")
    return { bytes: 8, read: "getFloat64" };
  return { bytes: 4, read: "getFloat32" };
}

function isMissingRawValue(value, undefinedValue) {
  if (!Number.isFinite(value)) return true;
  if (!Number.isFinite(undefinedValue)) return false;
  if (value === undefinedValue) return true;
  return Math.abs(undefinedValue) > 1e20 && Math.abs(value) > 1e20;
}

function flipGridToNorthWest(data, width, height, reverseX, reverseY) {
  if (!reverseX && !reverseY) return data;
  const output = new Float32Array(data.length);
  for (let y = 0; y < height; y += 1) {
    const sourceY = reverseY ? height - y - 1 : y;
    for (let x = 0; x < width; x += 1) {
      const sourceX = reverseX ? width - x - 1 : x;
      output[y * width + x] = data[sourceY * width + sourceX];
    }
  }
  return output;
}

function calculateStats(data) {
  let min = Number.POSITIVE_INFINITY;
  let max = Number.NEGATIVE_INFINITY;
  let sum = 0;
  let valid = 0;
  for (let index = 0; index < data.length; index += 1) {
    const value = data[index];
    if (!Number.isFinite(value)) continue;
    min = Math.min(min, value);
    max = Math.max(max, value);
    sum += value;
    valid += 1;
  }
  return {
    total: data.length,
    valid,
    missing: data.length - valid,
    min: valid ? min : null,
    max: valid ? max : null,
    average: valid ? sum / valid : null,
  };
}

function normalizeBounds(input) {
  const bounds = input.bounds ?? input.geoBounds;
  const header = input.header ?? {};
  const west = ensureFiniteNumber(
    bounds?.west ?? Math.min(Number(header.xStart), Number(header.xEnd)),
    "bounds.west",
  );
  const east = ensureFiniteNumber(
    bounds?.east ?? Math.max(Number(header.xStart), Number(header.xEnd)),
    "bounds.east",
  );
  const south = ensureFiniteNumber(
    bounds?.south ?? Math.min(Number(header.yStart), Number(header.yEnd)),
    "bounds.south",
  );
  const north = ensureFiniteNumber(
    bounds?.north ?? Math.max(Number(header.yStart), Number(header.yEnd)),
    "bounds.north",
  );
  if (west >= east || south >= north) {
    throw new RangeError(
      "[RadarLayer] 地理范围必须满足 west < east 且 south < north。",
    );
  }
  return { west, south, east, north };
}

/**
 * 解析项目使用的雷达二进制格式，并只抽取指定时次和高度层。
 * 数据体默认按 time -> level -> y -> x 排列。
 */
function parseRadarBinary(source, options = {}) {
  const binary = unpackBinary(source);
  const { header, dataOffset } = findHeader(binary);
  const width = Math.trunc(ensureFiniteNumber(header.xSize, "header.xSize"));
  const height = Math.trunc(ensureFiniteNumber(header.ySize, "header.ySize"));
  const times = Math.max(1, Math.trunc(Number(header.times) || 1));
  const levels = Math.max(1, Math.trunc(Number(header.levels) || 1));
  const timeIndex = Math.trunc(options.timeIndex ?? 0);
  const levelIndex = Math.trunc(options.levelIndex ?? 0);
  if (
    timeIndex < 0 ||
    timeIndex >= times ||
    levelIndex < 0 ||
    levelIndex >= levels
  ) {
    throw new RangeError(
      `[RadarLayer] timeIndex/levelIndex 越界，文件包含 ${times} 个时次和 ${levels} 个高度层。`,
    );
  }

  const type = resolveDataType(header);
  const planeSize = width * height;
  const planeIndex = timeIndex * levels + levelIndex;
  const planeOffset = dataOffset + planeIndex * planeSize * type.bytes;
  const requiredBytes = planeSize * type.bytes;
  if (planeOffset + requiredBytes > binary.byteLength) {
    throw new Error(
      `[RadarLayer] 数据体长度不足：需要 ${requiredBytes} 字节，文件仅剩 ${Math.max(0, binary.byteLength - planeOffset)} 字节。`,
    );
  }

  const view = new DataView(
    binary.buffer,
    binary.byteOffset + planeOffset,
    requiredBytes,
  );
  const littleEndian = header.littleEndian !== false;
  const scale = Number.isFinite(Number(header.dataScale))
    ? Number(header.dataScale)
    : 1;
  const valueOffset = Number.isFinite(Number(header.dataOffset))
    ? Number(header.dataOffset)
    : 0;
  const undefinedValue = Number(header.undef);
  const values = new Float32Array(planeSize);

  for (let index = 0; index < planeSize; index += 1) {
    const byteOffset = index * type.bytes;
    const rawValue =
      type.bytes === 1
        ? view[type.read](byteOffset)
        : view[type.read](byteOffset, littleEndian);
    values[index] = isMissingRawValue(rawValue, undefinedValue)
      ? Number.NaN
      : rawValue * scale + valueOffset;
  }

  const xStart = ensureFiniteNumber(header.xStart, "header.xStart");
  const xEnd = ensureFiniteNumber(header.xEnd, "header.xEnd");
  const yStart = ensureFiniteNumber(header.yStart, "header.yStart");
  const yEnd = ensureFiniteNumber(header.yEnd, "header.yEnd");
  const data = flipGridToNorthWest(
    values,
    width,
    height,
    xStart > xEnd,
    yStart < yEnd,
  );

  return {
    data,
    width,
    height,
    bounds: {
      west: Math.min(xStart, xEnd),
      south: Math.min(yStart, yEnd),
      east: Math.max(xStart, xEnd),
      north: Math.max(yStart, yEnd),
    },
    noDataValue: Number.NaN,
    header: { ...header },
    stats: calculateStats(data),
    timeIndex,
    levelIndex,
    normalizedOrientation: true,
  };
}

function normalizeGridData(input) {
  if (!input || !input.data)
    throw new TypeError("[RadarLayer] setData 缺少 data。");
  const width = Math.trunc(
    ensureFiniteNumber(input.width ?? input.header?.xSize, "width"),
  );
  const height = Math.trunc(
    ensureFiniteNumber(input.height ?? input.header?.ySize, "height"),
  );
  if (width <= 1 || height <= 1)
    throw new RangeError("[RadarLayer] width 和 height 必须大于 1。");
  if (input.data.length < width * height) {
    throw new RangeError(
      `[RadarLayer] 数据点不足：期望 ${width * height}，实际 ${input.data.length}。`,
    );
  }

  const noDataValue = Number(input.noDataValue);
  const scale = Number.isFinite(Number(input.valueScale))
    ? Number(input.valueScale)
    : 1;
  const offset = Number.isFinite(Number(input.valueOffset))
    ? Number(input.valueOffset)
    : 0;
  const canReuseData =
    input.normalizedOrientation &&
    input.data instanceof Float32Array &&
    input.data.length === width * height &&
    scale === 1 &&
    offset === 0;
  let data = canReuseData ? input.data : new Float32Array(width * height);
  if (!canReuseData) {
    for (let index = 0; index < data.length; index += 1) {
      const value = Number(input.data[index]);
      data[index] =
        !Number.isFinite(value) ||
        (Number.isFinite(noDataValue) && value === noDataValue)
          ? Number.NaN
          : value * scale + offset;
    }
  }

  const header = input.header ?? {};
  if (!input.normalizedOrientation) {
    const xStart = Number(header.xStart);
    const xEnd = Number(header.xEnd);
    const yStart = Number(header.yStart);
    const yEnd = Number(header.yEnd);
    data = flipGridToNorthWest(
      data,
      width,
      height,
      Number.isFinite(xStart) && Number.isFinite(xEnd) && xStart > xEnd,
      Number.isFinite(yStart) && Number.isFinite(yEnd) && yStart < yEnd,
    );
  }

  return {
    data,
    width,
    height,
    bounds: normalizeBounds(input),
    noDataValue: Number.NaN,
    header: input.header ? { ...input.header } : undefined,
    stats: input.stats ?? calculateStats(data),
    normalizedOrientation: true,
  };
}

function colorToRgba(color) {
  if (Array.isArray(color)) {
    if (color.length < 3)
      throw new TypeError("[RadarLayer] 数组颜色至少包含 R、G、B。");
    return [
      clamp(Math.round(Number(color[0])), 0, 255),
      clamp(Math.round(Number(color[1])), 0, 255),
      clamp(Math.round(Number(color[2])), 0, 255),
      clamp(Math.round(color.length > 3 ? Number(color[3]) : 255), 0, 255),
    ];
  }
  if (typeof color === "string") {
    const parsed = Color.fromCssColorString(color);
    if (!parsed) throw new TypeError(`[RadarLayer] 无法解析颜色 "${color}"。`);
    return [
      parsed.red * 255,
      parsed.green * 255,
      parsed.blue * 255,
      parsed.alpha * 255,
    ].map(Math.round);
  }
  if (color instanceof Color) {
    return [
      color.red * 255,
      color.green * 255,
      color.blue * 255,
      color.alpha * 255,
    ].map(Math.round);
  }
  throw new TypeError(
    "[RadarLayer] color 必须是 CSS 色值、Cesium.Color 或 RGBA 数组。",
  );
}

function normalizeColorStops(stops) {
  if (!Array.isArray(stops) || stops.length < 2) {
    throw new TypeError("[RadarLayer] colorStops 至少需要两个色标。");
  }
  const normalized = stops
    .map((stop) => {
      const value = Array.isArray(stop) ? stop[0] : stop.value;
      const color = Array.isArray(stop)
        ? stop.length === 2
          ? stop[1]
          : stop.slice(1)
        : stop.color;
      return {
        value: ensureFiniteNumber(value, "colorStops.value"),
        color: colorToRgba(color),
      };
    })
    .sort((left, right) => left.value - right.value);
  for (let index = 1; index < normalized.length; index += 1) {
    if (normalized[index - 1].value === normalized[index].value) {
      throw new RangeError("[RadarLayer] colorStops.value 不能重复。");
    }
  }
  return normalized;
}

function interpolateColor(stops, value) {
  if (value <= stops[0].value) return stops[0].color;
  const last = stops[stops.length - 1];
  if (value >= last.value) return last.color;
  let low = 0;
  let high = stops.length - 1;
  while (low + 1 < high) {
    const middle = (low + high) >> 1;
    if (stops[middle].value <= value) low = middle;
    else high = middle;
  }
  const left = stops[low];
  const right = stops[high];
  const ratio = (value - left.value) / (right.value - left.value);
  return left.color.map((channel, index) =>
    Math.round(channel + (right.color[index] - channel) * ratio),
  );
}

function discreteColor(stops, value) {
  let result = stops[0].color;
  for (let index = 1; index < stops.length; index += 1) {
    if (value < stops[index].value) break;
    result = stops[index].color;
  }
  return result;
}

function createColorLut(stops, minValue, maxValue, discrete, size = 2048) {
  const lut = new Uint8ClampedArray(size * 4);
  const range = maxValue - minValue;
  for (let index = 0; index < size; index += 1) {
    const value = minValue + (index / (size - 1)) * range;
    const color = discrete
      ? discreteColor(stops, value)
      : interpolateColor(stops, value);
    lut.set(color, index * 4);
  }
  return lut;
}

function sampleNearest(data, width, height, x, y) {
  const sourceX = clamp(Math.round(x), 0, width - 1);
  const sourceY = clamp(Math.round(y), 0, height - 1);
  return data[sourceY * width + sourceX];
}

function sampleBilinear(data, width, height, x, y) {
  const x0 = clamp(Math.floor(x), 0, width - 1);
  const y0 = clamp(Math.floor(y), 0, height - 1);
  const x1 = Math.min(width - 1, x0 + 1);
  const y1 = Math.min(height - 1, y0 + 1);
  const xRatio = x - x0;
  const yRatio = y - y0;
  const topLeft = data[y0 * width + x0];
  const topRight = data[y0 * width + x1];
  const bottomLeft = data[y1 * width + x0];
  const bottomRight = data[y1 * width + x1];
  const topWeight = 1 - yRatio;
  const leftWeight = 1 - xRatio;
  let value = 0;
  let weight = 0;
  let sampleWeight = leftWeight * topWeight;
  if (Number.isFinite(topLeft)) {
    value += topLeft * sampleWeight;
    weight += sampleWeight;
  }
  sampleWeight = xRatio * topWeight;
  if (Number.isFinite(topRight)) {
    value += topRight * sampleWeight;
    weight += sampleWeight;
  }
  sampleWeight = leftWeight * yRatio;
  if (Number.isFinite(bottomLeft)) {
    value += bottomLeft * sampleWeight;
    weight += sampleWeight;
  }
  sampleWeight = xRatio * yRatio;
  if (Number.isFinite(bottomRight)) {
    value += bottomRight * sampleWeight;
    weight += sampleWeight;
  }
  return weight > 0 ? value / weight : Number.NaN;
}

function computeCanvasSize(width, height, maxSize) {
  const ratio = Math.min(1, maxSize / Math.max(width, height));
  return {
    width: Math.max(2, Math.round(width * ratio)),
    height: Math.max(2, Math.round(height * ratio)),
  };
}

function createCanvas(width, height) {
  if (typeof document === "undefined") {
    throw new Error(
      "[RadarLayer] 渲染需要浏览器 DOM 环境；Node.js 中可单独调用 RadarLayerFactory.parse。",
    );
  }
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

function renderColorField(grid, options, discrete) {
  const size = computeCanvasSize(
    grid.width,
    grid.height,
    options.maxTextureSize,
  );
  const canvas = createCanvas(size.width, size.height);
  const context = canvas.getContext("2d");
  if (!context) throw new Error("[RadarLayer] 无法创建 Canvas 2D 上下文。");
  const image = context.createImageData(size.width, size.height);
  const lut = createColorLut(
    options.colorStops,
    options.minValue,
    options.maxValue,
    discrete,
  );
  const lutSize = lut.length / 4;
  const valueRange = options.maxValue - options.minValue;
  const xScale = (grid.width - 1) / Math.max(1, size.width - 1);
  const yScale = (grid.height - 1) / Math.max(1, size.height - 1);

  for (let y = 0; y < size.height; y += 1) {
    for (let x = 0; x < size.width; x += 1) {
      const value = discrete
        ? sampleNearest(
            grid.data,
            grid.width,
            grid.height,
            x * xScale,
            y * yScale,
          )
        : sampleBilinear(
            grid.data,
            grid.width,
            grid.height,
            x * xScale,
            y * yScale,
          );
      if (
        !Number.isFinite(value) ||
        value < options.minValue ||
        value > options.maxValue ||
        !isWithinDbzFilter(value, options.dbzFilterRange)
      )
        continue;
      const lutIndex = clamp(
        Math.round(((value - options.minValue) / valueRange) * (lutSize - 1)),
        0,
        lutSize - 1,
      );
      const sourceOffset = lutIndex * 4;
      const targetOffset = (y * size.width + x) * 4;
      image.data[targetOffset] = lut[sourceOffset];
      image.data[targetOffset + 1] = lut[sourceOffset + 1];
      image.data[targetOffset + 2] = lut[sourceOffset + 2];
      image.data[targetOffset + 3] = lut[sourceOffset + 3];
    }
  }
  context.putImageData(image, 0, 0);
  return canvas;
}

function createContourGrid(grid, maxSize) {
  const size = computeCanvasSize(grid.width, grid.height, maxSize);
  const data = new Float32Array(size.width * size.height);
  const xScale = (grid.width - 1) / Math.max(1, size.width - 1);
  const yScale = (grid.height - 1) / Math.max(1, size.height - 1);
  for (let y = 0; y < size.height; y += 1) {
    for (let x = 0; x < size.width; x += 1) {
      data[y * size.width + x] = sampleBilinear(
        grid.data,
        grid.width,
        grid.height,
        x * xScale,
        y * yScale,
      );
    }
  }
  return { data, width: size.width, height: size.height };
}

function contourPointToPosition(point, grid, bounds) {
  // d3-contour 的坐标基于格元边界（范围 0..width/height），与当前 Canvas 贴图映射一致。
  const xRatio = clamp(point[0] / grid.width, 0, 1);
  const yRatio = clamp(point[1] / grid.height, 0, 1);
  return [
    bounds.west + xRatio * (bounds.east - bounds.west),
    bounds.north - yRatio * (bounds.north - bounds.south),
  ];
}

function closeGeoJSONRing(ring) {
  if (ring.length === 0) return ring;
  const first = ring[0];
  const last = ring[ring.length - 1];
  if (first[0] !== last[0] || first[1] !== last[1]) {
    ring.push([...first]);
  }
  return ring;
}

/** 使用 Chamberlain-Duquette 算法计算 WGS84 经纬度环的球面面积。 */
function calculateSphericalRingArea(ring) {
  if (ring.length < 4) return 0;
  let sum = 0;
  for (let index = 0; index < ring.length - 1; index += 1) {
    const current = ring[index];
    const next = ring[index + 1];
    const latitude1 = (current[1] * Math.PI) / 180;
    const latitude2 = (next[1] * Math.PI) / 180;
    let longitudeDelta = ((next[0] - current[0]) * Math.PI) / 180;
    if (longitudeDelta > Math.PI) longitudeDelta -= Math.PI * 2;
    if (longitudeDelta < -Math.PI) longitudeDelta += Math.PI * 2;
    sum += longitudeDelta * (2 + Math.sin(latitude1) + Math.sin(latitude2));
  }
  return Math.abs((sum * EARTH_RADIUS_METERS * EARTH_RADIUS_METERS) / 2);
}

function calculatePolygonArea(coordinates) {
  if (!coordinates.length) return 0;
  const outerArea = calculateSphericalRingArea(coordinates[0]);
  const holeArea = coordinates
    .slice(1)
    .reduce((sum, ring) => sum + calculateSphericalRingArea(ring), 0);
  return Math.max(0, outerArea - holeArea);
}

/**
 * 从雷达物理量网格提取大于等于 dBZ 阈值的连通面，并按实际球面面积过滤。
 * 返回标准 GeoJSON FeatureCollection，每个 Feature 代表一个独立回波区。
 *
 * @param {RadarGridData | RadarParsedData} input
 * @param {number} dbzThreshold
 * @param {number} [minAreaKm2=5]
 * @param {RadarThresholdGeoJSONOptions} [options]
 * @returns {RadarThresholdFeatureCollection}
 */
export function createRadarThresholdGeoJSON(
  input,
  dbzThreshold,
  minAreaKm2 = 5,
  options = {},
) {
  const threshold = ensureFiniteNumber(dbzThreshold, "dbzThreshold");
  const minimumArea = ensureFiniteNumber(minAreaKm2, "minAreaKm2");
  if (minimumArea < 0) {
    throw new RangeError("[RadarLayer] minAreaKm2 不能小于 0。");
  }

  const grid = normalizeGridData(input);
  let contourGrid = grid;
  if (options.maxGridSize != null) {
    const maxGridSize = Math.trunc(
      ensureFiniteNumber(options.maxGridSize, "maxGridSize"),
    );
    if (maxGridSize < 2) {
      throw new RangeError("[RadarLayer] maxGridSize 必须大于等于 2。");
    }
    contourGrid = createContourGrid(grid, maxGridSize);
  }

  const contour = createContours()
    .size([contourGrid.width, contourGrid.height])
    .smooth(true)
    .contour(contourGrid.data, threshold);

  const features = [];
  for (const polygon of contour.coordinates) {
    const coordinates = polygon
      .map((ring) =>
        closeGeoJSONRing(
          ring.map((point) =>
            contourPointToPosition(point, contourGrid, grid.bounds),
          ),
        ),
      )
      .filter((ring) => ring.length >= 4);
    if (!coordinates.length) continue;

    const areaKm2 = calculatePolygonArea(coordinates) / 1_000_000;
    // “大于面积阈值”采用严格大于；传 0 可保留所有有效面。
    if (areaKm2 <= minimumArea) continue;
    features.push({
      type: "Feature",
      id: `radar-area-${features.length + 1}`,
      properties: {
        dbzThreshold: threshold,
        minAreaKm2: minimumArea,
        areaKm2,
      },
      geometry: {
        type: "Polygon",
        coordinates,
      },
    });
  }

  features.sort((left, right) => right.properties.areaKm2 - left.properties.areaKm2);
  features.forEach((feature, index) => {
    feature.id = `radar-area-${index + 1}`;
  });
  return { type: "FeatureCollection", features };
}

function applyDbzFilterMask(canvas, grid, filterRange) {
  if (!filterRange) return canvas;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("[RadarLayer] 无法创建 Canvas 2D 上下文。");
  const maskCanvas = createCanvas(canvas.width, canvas.height);
  const maskContext = maskCanvas.getContext("2d");
  if (!maskContext) throw new Error("[RadarLayer] 无法创建筛选蒙版上下文。");
  const mask = maskContext.createImageData(canvas.width, canvas.height);
  const xScale = (grid.width - 1) / Math.max(1, canvas.width - 1);
  const yScale = (grid.height - 1) / Math.max(1, canvas.height - 1);

  for (let y = 0; y < canvas.height; y += 1) {
    for (let x = 0; x < canvas.width; x += 1) {
      const value = sampleBilinear(
        grid.data,
        grid.width,
        grid.height,
        x * xScale,
        y * yScale,
      );
      if (!Number.isFinite(value) || !isWithinDbzFilter(value, filterRange))
        continue;
      mask.data[(y * canvas.width + x) * 4 + 3] = 255;
    }
  }

  maskContext.putImageData(mask, 0, 0);
  context.save();
  context.globalCompositeOperation = "destination-in";
  context.drawImage(maskCanvas, 0, 0);
  context.restore();
  return canvas;
}

function renderContours(grid, options) {
  const canvasSize = computeCanvasSize(
    grid.width,
    grid.height,
    options.maxTextureSize,
  );
  const canvas = createCanvas(canvasSize.width, canvasSize.height);
  const context = canvas.getContext("2d");
  if (!context) throw new Error("[RadarLayer] 无法创建 Canvas 2D 上下文。");
  const contourGrid = createContourGrid(grid, options.maxContourGridSize);
  const scaleX = canvas.width / contourGrid.width;
  const scaleY = canvas.height / contourGrid.height;
  const contourGenerator = createContours()
    .size([contourGrid.width, contourGrid.height])
    .smooth(true);

  context.lineWidth = options.contourWidth;
  context.lineJoin = "round";
  context.lineCap = "round";
  const filterBoundaryLevels = options.dbzFilterRange
    ? [options.dbzFilterRange.min, options.dbzFilterRange.max]
    : [];
  const contourLevels = [
    ...new Set([...options.contourLevels, ...filterBoundaryLevels]),
  ].sort((left, right) => left - right);
  for (const level of contourLevels) {
    if (level < options.minValue || level > options.maxValue) continue;
    if (!isWithinDbzFilter(level, options.dbzFilterRange)) continue;
    const color = interpolateColor(options.colorStops, level);
    const contourColor = `rgba(${color[0]}, ${color[1]}, ${color[2]}, ${color[3] / 255})`;
    context.fillStyle = contourColor;
    context.strokeStyle = contourColor;
    const contour = contourGenerator.contour(contourGrid.data, level);
    context.beginPath();
    for (const polygon of contour.coordinates) {
      for (const ring of polygon) {
        if (ring.length === 0) continue;
        context.moveTo(ring[0][0] * scaleX, ring[0][1] * scaleY);
        for (let index = 1; index < ring.length; index += 1) {
          context.lineTo(ring[index][0] * scaleX, ring[index][1] * scaleY);
        }
        context.closePath();
      }
    }
    // D3 输出的是闭合等值面；低阈值先填充、高阈值后覆盖，形成离散填色分区。
    context.fill("evenodd");
    context.stroke();
  }
  return applyDbzFilterMask(canvas, grid, options.dbzFilterRange);
}

function renderGridToCanvas(grid, options) {
  if (options.renderMode === RadarRenderMode.CONTOUR)
    return renderContours(grid, options);
  return renderColorField(
    grid,
    options,
    options.renderMode === RadarRenderMode.RASTER,
  );
}

function resolveSourceRequest(source, signal, requestInit) {
  if (
    typeof source === "string" ||
    source instanceof URL ||
    (typeof Request !== "undefined" && source instanceof Request)
  ) {
    return fetch(source, { ...requestInit, signal }).then((response) => {
      if (!response.ok)
        throw new Error(
          `[RadarLayer] 雷达文件加载失败：HTTP ${response.status} ${response.statusText}`,
        );
      return response.arrayBuffer();
    });
  }
  if (typeof Blob !== "undefined" && source instanceof Blob)
    return source.arrayBuffer();
  if (source && typeof source.arrayBuffer === "function")
    return source.arrayBuffer();
  return Promise.resolve(source);
}

/** 可复用的单个 Cesium 雷达图层实例。 */
export class RadarLayer {
  /** @param {import('cesium').Viewer} viewer @param {RadarLayerOptions} [options] */
  constructor(viewer, options = {}) {
    assertViewer(viewer);
    /** @private */
    this._viewer = viewer;
    /** @private */
    this._primitive = null;
    /** @private @type {RadarParsedData | null} */
    this._grid = null;
    /** @private */
    this._canvas = null;
    /** @private */
    this._destroyed = false;
    /** @private */
    this._loadRevision = 0;
    /** @private */
    this._abortController = null;
    /** @private */
    this._onDestroy = null;
    /** @private */
    this._options = {
      renderMode: normalizeMode(options.renderMode ?? RadarRenderMode.GRADIENT),
      opacity: clamp(
        ensureFiniteNumber(options.opacity ?? 0.72, "opacity"),
        0,
        1,
      ),
      visible: options.visible !== false,
      height: ensureFiniteNumber(options.height ?? 0, "height"),
      minValue: ensureFiniteNumber(options.minValue ?? 0, "minValue"),
      maxValue: ensureFiniteNumber(options.maxValue ?? 75, "maxValue"),
      dbzFilterRange: normalizeDbzFilterRange(options.dbzFilterRange),
      colorStops: normalizeColorStops(
        options.colorStops ??
          DEFAULT_RADAR_COLOR_STOPS.map((stop) => ({
            value: stop.value,
            color: [...stop.color],
          })),
      ),
      contourLevels: this._normalizeContourLevels(
        options.contourLevels ?? DEFAULT_CONTOUR_LEVELS,
      ),
      contourWidth: Math.max(
        0.5,
        ensureFiniteNumber(options.contourWidth ?? 1.4, "contourWidth"),
      ),
      maxTextureSize: Math.max(
        64,
        Math.trunc(
          ensureFiniteNumber(
            options.maxTextureSize ?? DEFAULT_MAX_TEXTURE_SIZE,
            "maxTextureSize",
          ),
        ),
      ),
      maxContourGridSize: Math.max(
        32,
        Math.trunc(
          ensureFiniteNumber(
            options.maxContourGridSize ?? DEFAULT_MAX_CONTOUR_GRID_SIZE,
            "maxContourGridSize",
          ),
        ),
      ),
      id:
        options.id ??
        `wmcs-radar-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    };
    this._validateValueRange();
  }

  /** @returns {RadarRenderModeValue} */
  get renderMode() {
    return this._options.renderMode;
  }
  /** @param {RadarRenderModeValue} mode */
  set renderMode(mode) {
    this.setRenderMode(mode);
  }
  /** @returns {number} */
  get opacity() {
    return this._options.opacity;
  }
  /** @param {number} value */
  set opacity(value) {
    this.setOpacity(value);
  }
  /** @returns {boolean} */
  get visible() {
    return this._options.visible;
  }
  /** @param {boolean} value */
  set visible(value) {
    this.setVisible(value);
  }
  /** @returns {boolean} */
  get show() {
    return this._options.visible;
  }
  /** @param {boolean} value 属性式显隐控制：layer.show = false 即隐藏 */
  set show(value) {
    this.setVisible(value);
  }
  /** @returns {RadarDbzFilterRange | null} */
  get dbzFilterRange() {
    return this._options.dbzFilterRange
      ? { ...this._options.dbzFilterRange }
      : null;
  }
  /** @returns {RadarParsedData | null} */
  get data() {
    return this._grid;
  }
  /** @returns {{header?: Object, stats: RadarDataStats, bounds: RadarBounds, width: number, height: number} | null} */
  get metadata() {
    if (!this._grid) return null;
    return {
      header: this._grid.header ? { ...this._grid.header } : undefined,
      stats: { ...this._grid.stats },
      bounds: { ...this._grid.bounds },
      width: this._grid.width,
      height: this._grid.height,
    };
  }

  /**
   * 从 URL、Blob、ArrayBuffer 或 TypedArray 加载并渲染雷达数据。
   * @param {RadarDataSource} source
   * @param {RadarLoadOptions} [options]
   * @returns {Promise<this>}
   */
  async load(source, options = {}) {
    this._assertAlive();
    const revision = ++this._loadRevision;
    this._abortController?.abort();
    this._abortController = new AbortController();
    try {
      const buffer = await resolveSourceRequest(
        source,
        this._abortController.signal,
        options.requestInit,
      );
      if (revision !== this._loadRevision || this._destroyed) return this;
      const parsed = parseRadarBinary(buffer, options);
      if (revision !== this._loadRevision || this._destroyed) return this;
      this.setData(parsed);
      return this;
    } catch (error) {
      if (revision !== this._loadRevision && error?.name === "AbortError")
        return this;
      throw error;
    } finally {
      if (revision === this._loadRevision) this._abortController = null;
    }
  }

  /**
   * 替换为已经解析或业务方自行构造的物理量网格。
   * @param {RadarGridData | RadarParsedData} data
   * @returns {this}
   */
  setData(data) {
    this._assertAlive();
    const normalizedGrid = normalizeGridData(data);
    this._grid = normalizedGrid;
    this.render();
    return this;
  }

  /** @param {RadarGridData | RadarParsedData} data @returns {this} */
  updateData(data) {
    return this.setData(data);
  }

  /** @param {RadarRenderModeValue} mode @returns {this} */
  setRenderMode(mode) {
    this._assertAlive();
    const normalized = normalizeMode(mode);
    if (this._options.renderMode === normalized) return this;
    this._options.renderMode = normalized;
    this.render();
    return this;
  }

  /** @param {number} opacity @returns {this} */
  setOpacity(opacity) {
    this._assertAlive();
    this._options.opacity = clamp(ensureFiniteNumber(opacity, "opacity"), 0, 1);
    const material = this._primitive?.appearance?.material;
    if (material?.uniforms)
      material.uniforms.color = Color.WHITE.withAlpha(this._options.opacity);
    this._requestRender();
    return this;
  }

  /** @param {boolean} visible @returns {this} */
  setVisible(visible) {
    this._assertAlive();
    this._options.visible = Boolean(visible);
    if (this._primitive) this._primitive.show = this._options.visible;
    this._requestRender();
    return this;
  }

  /** @param {number} minValue @param {number} maxValue @returns {this} */
  setValueRange(minValue, maxValue) {
    this._assertAlive();
    this._options.minValue = ensureFiniteNumber(minValue, "minValue");
    this._options.maxValue = ensureFiniteNumber(maxValue, "maxValue");
    this._validateValueRange();
    this.render();
    return this;
  }

  /**
   * 仅显示指定 dBZ 区间，区间外格点保持透明，颜色映射范围不变。
   * @param {number} min
   * @param {number} max
   * @returns {this}
   */
  setDbzFilterRange(min, max) {
    this._assertAlive();
    this._options.dbzFilterRange = normalizeDbzFilterRange({ min, max });
    this.render();
    return this;
  }

  /** 清除 dBZ 区间筛选，恢复显示完整雷达色阶。 @returns {this} */
  clearDbzFilter() {
    this._assertAlive();
    if (!this._options.dbzFilterRange) return this;
    this._options.dbzFilterRange = null;
    this.render();
    return this;
  }

  /** @param {RadarColorStop[]} colorStops @returns {this} */
  setColorStops(colorStops) {
    this._assertAlive();
    this._options.colorStops = normalizeColorStops(colorStops);
    this.render();
    return this;
  }

  /** @param {number[]} levels @returns {this} */
  setContourLevels(levels) {
    this._assertAlive();
    this._options.contourLevels = this._normalizeContourLevels(levels);
    if (this._options.renderMode === RadarRenderMode.CONTOUR) this.render();
    return this;
  }

  /**
   * 获取大于等于 dBZ 阈值，且单个连通面面积严格大于 minAreaKm2 的 GeoJSON。
   * @param {number} dbzThreshold
   * @param {number} [minAreaKm2=5]
   * @param {RadarThresholdGeoJSONOptions} [options]
   * @returns {RadarThresholdFeatureCollection}
   */
  getThresholdGeoJSON(dbzThreshold, minAreaKm2 = 5, options = {}) {
    this._assertAlive();
    if (!this._grid) {
      throw new Error("[RadarLayer] 请先调用 load 或 setData 设置雷达数据。");
    }
    return createRadarThresholdGeoJSON(
      this._grid,
      dbzThreshold,
      minAreaKm2,
      options,
    );
  }

  /** 重新生成当前可视化纹理，并加载到 Cesium 地球。 */
  render() {
    this._assertAlive();
    if (!this._grid) return this;
    this._canvas = renderGridToCanvas(this._grid, this._options);
    this._replacePrimitive(this._canvas);
    return this;
  }

  /** @param {{duration?: number}} [options] @returns {Promise<boolean>} */
  flyTo(options = {}) {
    this._assertAlive();
    if (!this._grid) return Promise.resolve(false);
    const bounds = this._grid.bounds;
    return new Promise((resolve) => {
      this._viewer.camera.flyTo({
        destination: Rectangle.fromDegrees(
          bounds.west,
          bounds.south,
          bounds.east,
          bounds.north,
        ),
        duration: options.duration ?? 0.8,
        complete: () => resolve(true),
        cancel: () => resolve(false),
      });
    });
  }

  /** 清除图层与数据，实例仍可再次 load/setData。 */
  clear() {
    this._assertAlive();
    this._loadRevision += 1;
    this._abortController?.abort();
    this._abortController = null;
    this._removePrimitive();
    this._grid = null;
    this._canvas = null;
    return this;
  }

  destroy() {
    if (this._destroyed) return;
    this._loadRevision += 1;
    this._abortController?.abort();
    this._abortController = null;
    this._removePrimitive();
    this._grid = null;
    this._canvas = null;
    this._destroyed = true;
    this._onDestroy?.(this);
    this._onDestroy = null;
    this._viewer = null;
  }

  isDestroyed() {
    return this._destroyed;
  }

  /** @private @param {HTMLCanvasElement} canvas */
  _replacePrimitive(canvas) {
    this._removePrimitive();
    const bounds = this._grid.bounds;
    const material = Material.fromType("Image");
    material.uniforms.image = canvas;
    material.uniforms.repeat = new Cartesian2(1, 1);
    material.uniforms.color = Color.WHITE.withAlpha(this._options.opacity);
    const rectangle = Rectangle.fromDegrees(
      bounds.west,
      bounds.south,
      bounds.east,
      bounds.north,
    );
    this._primitive = new Primitive({
      geometryInstances: new GeometryInstance({
        id: this._options.id,
        geometry: new RectangleGeometry({
          rectangle,
          height: this._options.height,
          vertexFormat:
            MaterialAppearance.MaterialSupport.TEXTURED.vertexFormat,
        }),
      }),
      appearance: new MaterialAppearance({
        material,
        translucent: true,
        closed: false,
        faceForward: true,
      }),
      asynchronous: false,
      allowPicking: false,
      releaseGeometryInstances: true,
      show: this._options.visible,
    });
    this._viewer.scene.primitives.add(this._primitive);
    this._requestRender();
  }

  /** @private */
  _removePrimitive() {
    if (!this._primitive || !this._viewer) return;
    this._viewer.scene.primitives.remove(this._primitive);
    this._primitive = null;
    this._requestRender();
  }

  /** @private @param {number[]} levels */
  _normalizeContourLevels(levels) {
    if (!Array.isArray(levels) || levels.length === 0) {
      throw new TypeError("[RadarLayer] contourLevels 必须是非空数值数组。");
    }
    return [
      ...new Set(
        levels.map((value) => ensureFiniteNumber(value, "contourLevels")),
      ),
    ].sort((a, b) => a - b);
  }

  /** @private */
  _validateValueRange() {
    if (this._options.minValue >= this._options.maxValue) {
      throw new RangeError("[RadarLayer] minValue 必须小于 maxValue。");
    }
  }

  /** @private */
  _requestRender() {
    this._viewer?.scene?.requestRender?.();
  }

  /** @private */
  _assertAlive() {
    if (this._destroyed)
      throw new Error("[RadarLayer] 图层已销毁，不能继续操作。");
  }
}

/**
 * 雷达图层工厂。工厂创建的图层会被统一管理，调用 destroy() 可批量释放。
 */
export class RadarLayerFactory {
  /** @param {import('cesium').Viewer} viewer */
  constructor(viewer) {
    assertViewer(viewer);
    /** @private */
    this._viewer = viewer;
    /** @private @type {Set<RadarLayer>} */
    this._layers = new Set();
    /** @private */
    this._destroyed = false;
  }

  /** @param {RadarLayerOptions} [options] */
  create(options = {}) {
    if (this._destroyed) throw new Error("[RadarLayerFactory] 工厂已销毁。");
    const layer = new RadarLayer(this._viewer, options);
    layer._onDestroy = () => this._layers.delete(layer);
    this._layers.add(layer);
    return layer;
  }

  clear() {
    if (this._destroyed) return;
    for (const layer of [...this._layers]) layer.clear();
  }

  destroy() {
    if (this._destroyed) return;
    for (const layer of [...this._layers]) layer.destroy();
    this._layers.clear();
    this._viewer = null;
    this._destroyed = true;
  }

  isDestroyed() {
    return this._destroyed;
  }

  /**
   * 无需保留工厂实例时的快捷创建方法。
   * @param {import('cesium').Viewer} viewer
   * @param {RadarLayerOptions} [options]
   * @returns {RadarLayer}
   */
  static create(viewer, options = {}) {
    return new RadarLayer(viewer, options);
  }

  /**
   * Node.js 或浏览器中均可独立调用的数据解析入口。
   * @param {ArrayBuffer | ArrayBufferView} source
   * @param {Pick<RadarLoadOptions, 'timeIndex' | 'levelIndex'>} [options]
   * @returns {RadarParsedData}
   */
  static parse(source, options = {}) {
    return parseRadarBinary(source, options);
  }

  /**
   * 不创建 Cesium 图层，直接从雷达网格生成阈值面 GeoJSON。
   * @param {RadarGridData | RadarParsedData} data
   * @param {number} dbzThreshold
   * @param {number} [minAreaKm2=5]
   * @param {RadarThresholdGeoJSONOptions} [options]
   */
  static createThresholdGeoJSON(
    data,
    dbzThreshold,
    minAreaKm2 = 5,
    options = {},
  ) {
    return createRadarThresholdGeoJSON(
      data,
      dbzThreshold,
      minAreaKm2,
      options,
    );
  }
}

/**
 * 函数式快捷入口。
 * @param {import('cesium').Viewer} viewer
 * @param {RadarLayerOptions} [options]
 * @returns {RadarLayer}
 */
export function createRadarLayer(viewer, options = {}) {
  return RadarLayerFactory.create(viewer, options);
}
