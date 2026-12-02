// @ts-ignore - d3-contour 4.x does not ship declarations in this workspace.
import { contours } from 'd3-contour';

interface WorkerGrid { width: number; height: number; bounds: { west: number; south: number; east: number; north: number }; values: ArrayLike<number>; u?: ArrayLike<number>; v?: ArrayLike<number>; noDataValue?: number; }
interface ColorStop { value: number; color: [number, number, number, number]; }
interface WorkerRequest { id: number; grid: WorkerGrid; minValue: number; maxValue: number; colorStops: ColorStop[]; contourLevels: number[]; maxTextureSize: number; maxContourGridSize: number; maxWindSamples: number; }
interface WorkerResponse { id: number; width?: number; height?: number; contourWidth?: number; contourHeight?: number; texture?: ArrayBuffer; contours?: number[][][][][]; wind?: Array<{ longitude: number; latitude: number; direction: number; speed: number }>; error?: string; }
const scope = globalThis as unknown as { onmessage: ((event: MessageEvent<WorkerRequest>) => void) | null; postMessage: (message: WorkerResponse, transfer?: Transferable[]) => void; };
const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
function sample(values: ArrayLike<number>, width: number, height: number, x: number, y: number): number {
    const ix = Math.max(0, Math.min(width - 1, Math.round(x))); const iy = Math.max(0, Math.min(height - 1, Math.round(y)));
    const value = Number(values[iy * width + ix]); return finite(value) ? value : Number.NaN;
}
function bilinear(values: ArrayLike<number>, width: number, height: number, x: number, y: number): number {
    const x0 = Math.floor(x); const y0 = Math.floor(y); const x1 = Math.min(width - 1, x0 + 1); const y1 = Math.min(height - 1, y0 + 1); const tx = x - x0; const ty = y - y0;
    const pairs: Array<[number, number]> = [[(1 - tx) * (1 - ty), sample(values, width, height, x0, y0)], [tx * (1 - ty), sample(values, width, height, x1, y0)], [(1 - tx) * ty, sample(values, width, height, x0, y1)], [tx * ty, sample(values, width, height, x1, y1)]];
    let total = 0; let weight = 0; for (const [w, value] of pairs) if (finite(value)) { total += value * w; weight += w; }
    return weight > 0 ? total / weight : Number.NaN;
}
function colorAt(stops: ColorStop[], value: number): [number, number, number, number] {
    const first = stops[0]!; if (value <= first.value) return first.color; const last = stops[stops.length - 1]!; if (value >= last.value) return last.color;
    let index = 1; while (index < stops.length && value > stops[index]!.value) index += 1; const left = stops[index - 1]!; const right = stops[index]!; const ratio = (value - left.value) / (right.value - left.value);
    return left.color.map((channel, i) => Math.round(channel + (right.color[i]! - channel) * ratio)) as [number, number, number, number];
}
function buildTexture(request: WorkerRequest): { width: number; height: number; data: Uint8Array } {
    const { grid, maxTextureSize, minValue, maxValue, colorStops } = request; const ratio = Math.min(1, maxTextureSize / Math.max(grid.width, grid.height)); const width = Math.max(2, Math.round(grid.width * ratio)); const height = Math.max(2, Math.round(grid.height * ratio)); const data = new Uint8Array(width * height * 4); const noData = Number(grid.noDataValue); const range = Math.max(1e-12, maxValue - minValue);
    for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) { const value = bilinear(grid.values, grid.width, grid.height, x * (grid.width - 1) / Math.max(1, width - 1), y * (grid.height - 1) / Math.max(1, height - 1)); const offset = (y * width + x) * 4; if (!finite(value) || (finite(noData) && value === noData) || value < minValue || value > maxValue) continue; const color = colorAt(colorStops, value); data[offset] = color[0]; data[offset + 1] = color[1]; data[offset + 2] = color[2]; data[offset + 3] = Math.round(color[3] * Math.max(0, Math.min(1, (value - minValue) / range))); }
    return { width, height, data };
}
function buildContours(request: WorkerRequest): { width: number; height: number; coordinates: number[][][][][] } {
    const { grid, maxContourGridSize, contourLevels } = request; const ratio = Math.min(1, maxContourGridSize / Math.max(grid.width, grid.height)); const width = Math.max(2, Math.round(grid.width * ratio)); const height = Math.max(2, Math.round(grid.height * ratio)); const values = new Float32Array(width * height);
    for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) values[y * width + x] = bilinear(grid.values, grid.width, grid.height, x * (grid.width - 1) / Math.max(1, width - 1), y * (grid.height - 1) / Math.max(1, height - 1));
    return { width, height, coordinates: contourLevels.map((level) => contours().size([width, height]).smooth(true).contour(values, level).coordinates) as number[][][][][] };
}
function buildWind(request: WorkerRequest): WorkerResponse['wind'] {
    const { grid, maxWindSamples } = request; if (!grid.u || !grid.v) return []; const stride = Math.max(1, Math.ceil(Math.sqrt((grid.width * grid.height) / Math.max(1, maxWindSamples)))); const result: NonNullable<WorkerResponse['wind']> = [];
    for (let y = 0; y < grid.height; y += stride) for (let x = 0; x < grid.width; x += stride) { const u = Number(grid.u[y * grid.width + x]); const v = Number(grid.v[y * grid.width + x]); if (!finite(u) || !finite(v)) continue; const speed = Math.sqrt(u * u + v * v); if (speed < 1e-6) continue; result.push({ longitude: grid.bounds.west + x / Math.max(1, grid.width - 1) * (grid.bounds.east - grid.bounds.west), latitude: grid.bounds.north - y / Math.max(1, grid.height - 1) * (grid.bounds.north - grid.bounds.south), direction: Math.atan2(u, v), speed }); }
    return result;
}
scope.onmessage = (event) => { const request = event.data; try { const texture = buildTexture(request); const contourResult = buildContours(request); const transferable = texture.data.buffer as ArrayBuffer; scope.postMessage({ id: request.id, width: texture.width, height: texture.height, contourWidth: contourResult.width, contourHeight: contourResult.height, texture: transferable, contours: contourResult.coordinates, wind: buildWind(request) }, [transferable]); } catch (error) { scope.postMessage({ id: request.id, error: error instanceof Error ? error.message : String(error) }); } };
