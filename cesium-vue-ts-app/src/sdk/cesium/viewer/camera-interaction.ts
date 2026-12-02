/**
 * CameraInteraction — 近地友好的相机交互控制器。
 *
 * Cesium 默认交互在贴近网格/体素时手感很差，本控制器把集成页里验证过的三组
 * 通用优化内置进 SDK，业务方 new 一个即可、destroy 自动恢复 Cesium 默认状态：
 *
 * - 左键拖拽 = 屏幕空间平移：Cesium 默认左拖（spin3D）近地时走 pan3D，绕
 *   “椭球面拾取点”做轨道旋转：角度 = 起止光标在椭球面上的夹角，相机离地面
 *   越近两角越接近 0，导致离 primitive 很近时拖动几乎不动。这里接管左键
 *   拖拽：用起止光标在椭球面的拾取点差平移相机（camera.position += p0 - p1），
 *   地图跟随光标、相机高度与朝向不变，任意距离手感一致、近地也跟手。
 * - 滚轮 = 等比缩放：Cesium 默认滚轮步长 = 5 × 相机到地面交点距离 × 0.1，
 *   近地时该距离只有几米 → 放大一格只后退几米（很慢），穿地后交点计算失效
 *   （放大不了）。改为在容器捕获阶段接管滚轮，按当前高度等比缩放（每格
 *   ×wheelZoomFactor，与 Cesium 高空手感一致），最低 minHeight 米。
 * - 近地钳制：右拖缩放等路径仍可能把相机压到地面以下，postRender 检查
 *   positionCartographic.height < minHeight 时抬回 minHeight。
 *
 * 用法：
 * ```ts
 * const interaction = new CameraInteraction(map.viewer, containerElement);
 * // 页面卸载时：
 * interaction.destroy(); // 移除监听并恢复 Cesium 默认相机控制器状态
 * ```
 *
 * 注意：滚轮在容器（默认 viewer.canvas.parentElement，即地图 div）捕获阶段
 * 接管；面板等 UI 若放在该容器内会连带禁用其滚动，建议面板放在容器外。
 */
import {
    Cartesian2,
    Cartesian3,
    Cartographic,
    ScreenSpaceEventHandler,
    ScreenSpaceEventType,
    type ScreenSpaceCameraController,
    type Viewer
} from 'cesium';

/** CameraInteraction 配置。 */
export interface CameraInteractionOptions {
    /** 左键拖拽 = 屏幕空间平移（近地也跟手），默认 true。 */
    panEnabled?: boolean;
    /** 滚轮等比缩放（每格 ×wheelZoomFactor，最低 minHeight），默认 true。 */
    wheelZoomEnabled?: boolean;
    /** 近地钳制（positionCartographic.height < minHeight 时抬回），默认 true。 */
    groundClampEnabled?: boolean;
    /** 滚轮每格缩放系数（放大 ×、缩小 ÷），默认 1.5。 */
    wheelZoomFactor?: number;
    /** 近地钳制最低高度（米，也是滚轮缩放下限），默认 1。 */
    minHeight?: number;
    /** 接管交互：禁用 Cesium 默认相机控制器（rotate/translate/look），默认 true。 */
    disableDefaultControls?: boolean;
}

/** 默认配置。 */
const DEFAULT_OPTIONS: Required<CameraInteractionOptions> = {
    panEnabled: true,
    wheelZoomEnabled: true,
    groundClampEnabled: true,
    wheelZoomFactor: 1.5,
    minHeight: 1,
    disableDefaultControls: true
};

/** 保存的 Cesium 相机控制器原始状态（destroy 时恢复）。 */
interface SavedControllerState {
    enableCollisionDetection: boolean;
    minimumZoomDistance: number;
    rotateEventTypes: ScreenSpaceCameraController['rotateEventTypes'];
    translateEventTypes: ScreenSpaceCameraController['translateEventTypes'];
    lookEventTypes: ScreenSpaceCameraController['lookEventTypes'];
}

/**
 * 近地友好的相机交互控制器（左键平移 + 滚轮等比缩放 + 近地钳制）。
 */
export class CameraInteraction {
    private readonly viewer: Viewer;
    private readonly container?: HTMLElement;
    private readonly options: Required<CameraInteractionOptions>;
    private readonly savedController?: SavedControllerState;

    private dragHandler?: ScreenSpaceEventHandler;
    private removeWheelCapture?: () => void;
    private removePostRenderListener?: () => void;

    /** 左键拖拽跟踪状态（ScreenSpaceEventType 无 LEFT_DRAG，用 LEFT_DOWN + MOUSE_MOVE）。 */
    private readonly dragState = { active: false };
    /** 平移用的暂存向量（避免逐事件分配）。 */
    private readonly panScratchP0 = new Cartesian3();
    private readonly panScratchP1 = new Cartesian3();
    private readonly panScratchDelta = new Cartesian3();
    /** 滚轮缩放用的暂存向量（避免逐事件分配）。 */
    private readonly wheelScratchUp = new Cartesian3();
    /** 近地钳制用的暂存经纬高（避免逐帧分配）。 */
    private readonly heightClampCarto = new Cartographic();

    private destroyed = false;

    constructor(
        viewer: Viewer,
        container?: HTMLElement,
        options: CameraInteractionOptions = {}
    ) {
        this.viewer = viewer;
        this.container = container ?? viewer.canvas.parentElement ?? undefined;
        this.options = { ...DEFAULT_OPTIONS, ...options };

        if (this.options.disableDefaultControls) {
            const controller = viewer.scene.screenSpaceCameraController;
            this.savedController = {
                enableCollisionDetection: controller.enableCollisionDetection,
                minimumZoomDistance: controller.minimumZoomDistance,
                rotateEventTypes: controller.rotateEventTypes,
                translateEventTypes: controller.translateEventTypes,
                lookEventTypes: controller.lookEventTypes
            };
            // 接管左键拖拽：禁用 Cesium 默认左拖（spin3D）与修饰键的
            // translate/look（否则 LEFT_DRAG 修饰键事件会与自实现平移冲突）。
            controller.enableCollisionDetection = false;
            controller.minimumZoomDistance = this.options.minHeight;
            controller.rotateEventTypes = [];
            controller.translateEventTypes = [];
            controller.lookEventTypes = [];
        }

        if (this.options.panEnabled) this.attachPan();
        if (this.options.wheelZoomEnabled) this.attachWheel();
        if (this.options.groundClampEnabled) this.attachGroundClamp();
    }

    /** 当前是否已销毁。 */
    isDestroyed(): boolean {
        return this.destroyed;
    }

    /**
     * 注销全部监听并恢复 Cesium 默认相机控制器状态。
     * 幂等：重复调用无副作用。
     */
    destroy(): void {
        if (this.destroyed) return;
        this.destroyed = true;
        this.dragHandler?.destroy();
        this.dragHandler = undefined;
        this.removeWheelCapture?.();
        this.removeWheelCapture = undefined;
        this.removePostRenderListener?.();
        this.removePostRenderListener = undefined;

        const saved = this.savedController;
        if (saved) {
            const controller = this.viewer.scene.screenSpaceCameraController;
            controller.enableCollisionDetection = saved.enableCollisionDetection;
            controller.minimumZoomDistance = saved.minimumZoomDistance;
            controller.rotateEventTypes = saved.rotateEventTypes;
            controller.translateEventTypes = saved.translateEventTypes;
            controller.lookEventTypes = saved.lookEventTypes;
        }
    }

    // ── 左键拖拽 = 屏幕空间平移 ────────────────────────────────────────────
    private attachPan(): void {
        const canvas = this.viewer.scene.canvas;
        this.dragHandler = new ScreenSpaceEventHandler(canvas);
        this.dragHandler.setInputAction(
            () => {
                this.dragState.active = true;
            },
            ScreenSpaceEventType.LEFT_DOWN
        );
        this.dragHandler.setInputAction(
            () => {
                this.dragState.active = false;
            },
            ScreenSpaceEventType.LEFT_UP
        );
        this.dragHandler.setInputAction(
            (movement: { startPosition: Cartesian2; endPosition: Cartesian2 }) => {
                if (!this.dragState.active) return;
                this.panByPick(movement);
            },
            ScreenSpaceEventType.MOUSE_MOVE
        );
    }

    /**
     * 平移：用起止光标在椭球面的拾取点差平移相机（camera.position += p0 - p1），
     * 地图跟随光标、相机高度与朝向不变。任意距离（含贴近 primitive）都流畅，
     * 不依赖透视视场角换算。
     */
    private panByPick(movement: { startPosition: Cartesian2; endPosition: Cartesian2 }): void {
        const camera = this.viewer.camera;
        const p0 = camera.pickEllipsoid(movement.startPosition, undefined, this.panScratchP0);
        const p1 = camera.pickEllipsoid(movement.endPosition, undefined, this.panScratchP1);
        if (!p0 || !p1) return;
        Cartesian3.subtract(p0, p1, this.panScratchDelta);
        Cartesian3.add(camera.position, this.panScratchDelta, camera.position);
    }

    // ── 滚轮 = 等比缩放 ────────────────────────────────────────────────────
    private attachWheel(): void {
        const container = this.container;
        if (!container) return;
        const listener = (event: WheelEvent) => {
            event.preventDefault();
            event.stopPropagation();
            this.zoomByWheel(event.deltaY);
        };
        // 捕获阶段先于 canvas 目标阶段触发，stopPropagation+preventDefault 后
        // Cesium 收不到事件；passive:false 允许 preventDefault。
        container.addEventListener('wheel', listener, { capture: true, passive: false });
        this.removeWheelCapture = () => container.removeEventListener('wheel', listener, true);
    }

    /**
     * 按当前高度等比缩放（每格 ×wheelZoomFactor，与 Cesium 高空手感一致），
     * 最低 minHeight 米；视线近水平（downComponent≤1e-6）时不缩放。
     */
    private zoomByWheel(deltaY: number): void {
        const viewer = this.viewer;
        const camera = viewer.camera;
        const scene = viewer.scene;
        const carto = camera.positionCartographic;
        if (!carto) return;
        const terrainHeight = scene.globe.getHeight(carto) ?? 0;
        const height = Math.max(carto.height - terrainHeight, 0);
        const zoomOut = deltaY > 0;
        const minHeight = this.options.minHeight;
        const factor = this.options.wheelZoomFactor;
        const base = Math.max(height, minHeight);
        const nextHeight = zoomOut
            ? base * factor
            : Math.max(base / factor, minHeight);
        const deltaHeight = nextHeight - height;
        if (deltaHeight === 0) return;
        const up = scene.globe.ellipsoid.geodeticSurfaceNormal(
            camera.positionWC,
            this.wheelScratchUp
        );
        const downComponent = -Cartesian3.dot(camera.directionWC, up);
        if (downComponent <= 1e-6) return;
        camera.move(camera.directionWC, -deltaHeight / downComponent);
    }

    // ── 近地钳制 ───────────────────────────────────────────────────────────
    private attachGroundClamp(): void {
        this.removePostRenderListener = this.viewer.scene.postRender.addEventListener(() =>
            this.clampToMinHeight()
        );
    }

    /** 近地钳制：右拖缩放等路径仍可能把相机压到地面以下，抬回 minHeight。 */
    private clampToMinHeight(): void {
        if (this.destroyed) return;
        const viewer = this.viewer;
        const carto = viewer.camera.positionCartographic;
        if (!carto || carto.height >= this.options.minHeight) return;
        const scratch = this.heightClampCarto;
        scratch.longitude = carto.longitude;
        scratch.latitude = carto.latitude;
        scratch.height = this.options.minHeight;
        viewer.camera.position = viewer.scene.globe.ellipsoid.cartographicToCartesian(scratch);
    }
}
