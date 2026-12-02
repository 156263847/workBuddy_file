/**
 * 网格瓦片 Worker 客户端（步骤 4）。
 *
 * 把 TileManager 的 requestCells 桥接到 Web Worker：
 * - 每个请求分配自增 ID，pending Map 按 ID 关联 Promise；
 * - Worker 回传 `{ id, cells }` 或 `{ id, error }`，按 ID 决议对应 Promise；
 * - 请求 ID 并发保证过期结果不会覆盖新结果：即使旧请求超时返回，
 *   也只会 resolve 自己的 Promise（TileManager 内部再按 desiredKeys 快照丢弃）。
 *
 * Worker 侧协议（见 playground `src/workers/grid-worker.ts`）：
 *   onmessage({ id, request: TileRequest })
 *   postMessage({ id, cells: BeidouGridLevelCell[] }) | ({ id, error: string })
 */
import type { BeidouGridLevelCell } from './geographic-cells';
import type { TileRequest } from './tile-manager';

/** Worker 回传消息。 */
export interface GridWorkerResponse {
    id: number;
    cells?: BeidouGridLevelCell[];
    error?: string;
}

/**
 * 创建 SDK 内置的瓦片生成 Worker（module worker）。
 *
 * Worker 源码位于本包 `beidou-grid3d/grid-worker.ts`，构建时作为独立入口
 * 产出 `dist/grid-worker.js`（自包含 ESM，仅依赖纯函数，无 Cesium 运行时）。
 * 业务侧直接调用即可，无需自建 Worker 文件：
 *
 * ```ts
 * const manager = new TileManager({
 *     scene,
 *     requestCells: createWorkerRequestCells(createGridWorker())
 * });
 * ```
 *
 * @param workerUrl 可选：自定义 Worker 地址；缺省时开发态（源码直连）解析
 * grid-worker.ts、发行包解析 dist/grid-worker.js。若业务侧把 SDK 整体打包
 * 进自有 bundle（import.meta.url 指向业务产物目录），请自行复制该文件并传入。
 */
export function createGridWorker(workerUrl?: string | URL): Worker {
    // 不用 new URL('./x', import.meta.url) 字面量形式：Vite 的 worker/asset 插件
    // 会把它改写为 /assets/ 路径甚至内联 data URL（@vite-ignore 对 worker 插件无效）。
    // 改为运行时拼接目录：URL 相对本模块所在目录解析。
    // 开发态（源码直连）下 Worker 文件为 grid-worker.ts（由 Vite 转换服务）；
    // 发行包中为构建产出的 dist/grid-worker.js。经类型断言访问 import.meta.env，
    // 避免构建期 define 替换影响（替换不到时运行时 env 为 undefined → 走 .js）。
    const moduleUrl = import.meta.url;
    const directory = moduleUrl.slice(0, moduleUrl.lastIndexOf('/') + 1);
    const isDevSource = !!(import.meta as unknown as { env?: { DEV?: boolean } }).env?.DEV;
    const url = workerUrl ?? new URL(isDevSource ? 'grid-worker.ts' : 'grid-worker.js', directory);
    return new Worker(url, { type: 'module' });
}

/**
 * 创建基于 Worker 的 requestCells 适配器。
 *
 * ```ts
 * const worker = createGridWorker(); // 或自建 Worker
 * const manager = new TileManager({ scene, requestCells: createWorkerRequestCells(worker) });
 * ```
 */
export function createWorkerRequestCells(
    worker: Worker
): (request: TileRequest) => Promise<BeidouGridLevelCell[]> {
    let nextId = 0;
    const pending = new Map<
        number,
        { resolve: (cells: BeidouGridLevelCell[]) => void; reject: (error: Error) => void }
    >();
    worker.addEventListener('message', (event: MessageEvent) => {
        const message = (event.data ?? {}) as Partial<GridWorkerResponse>;
        if (typeof message.id !== 'number') return;
        const entry = pending.get(message.id);
        if (!entry) return;
        pending.delete(message.id);
        if (message.error !== undefined) {
            entry.reject(new Error(String(message.error)));
        } else {
            entry.resolve(message.cells ?? []);
        }
    });
    return (request) =>
        new Promise<BeidouGridLevelCell[]>((resolve, reject) => {
            nextId += 1;
            pending.set(nextId, { resolve, reject });
            worker.postMessage({ id: nextId, request });
        });
}
