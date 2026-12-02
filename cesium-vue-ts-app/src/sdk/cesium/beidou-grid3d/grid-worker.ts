/**
 * 北斗网格瓦片生成 Worker（SDK 内置，步骤 4）。
 *
 * 协议（与 grid-worker-client 的 createWorkerRequestCells 配套）：
 *   接收 { id, request }（request: TileRequest）
 *   回传 { id, cells: BeidouGridLevelCell[] } 或 { id, error: string }
 *
 * 本文件仅依赖纯函数 buildCellsForTile（无 Cesium 运行时依赖），
 * 构建时作为独立入口产出 dist/grid-worker.js（自包含），
 * 经 createGridWorker() 以 module worker 方式加载；
 * 开发态（源码直连）下由 Vite 直接转换本 .ts 文件服务。
 */
import {
    buildCellsForTile,
    buildFilteredCellsForTile,
    type BeidouGridLevelCell
} from './geographic-cells';
import type { TileRequest } from './tile-manager';

const workerScope = globalThis as unknown as {
    onmessage: ((event: MessageEvent) => void) | null;
    postMessage: (message: unknown) => void;
};

workerScope.onmessage = (event: MessageEvent) => {
    const { id, request } = (event.data ?? {}) as { id?: number; request?: TileRequest };
    if (typeof id !== 'number' || !request) return;
    try {
        const options = { ...request.options, tileSizeDegrees: request.tileSizeDegrees };
        const cells: BeidouGridLevelCell[] =
            request.filterPoints && request.filterPoints.length > 0
                ? buildFilteredCellsForTile(
                    request.level,
                    request.col,
                    request.row,
                    request.layers,
                    options,
                    request.filterPoints,
                    request.fullLayers
                )
                : buildCellsForTile(request.level, request.col, request.row, request.layers, options);
        workerScope.postMessage({ id, cells });
    } catch (error) {
        workerScope.postMessage({
            id,
            error: error instanceof Error ? error.message : String(error)
        });
    }
};
