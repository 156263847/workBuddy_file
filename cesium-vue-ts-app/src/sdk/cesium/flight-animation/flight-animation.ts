/**
 * 飞行动画（flight-animation）。
 *
 * 由起止两个「作业点视角」参数（注视点 + heading/pitch/range）解算出相机位姿，
 * 再沿一条可调曲线率的三次 Hermite 曲线把相机从起始视角飞到结束视角：
 * 曲线在两端与相机当时的视线同向、按弧长等速前进，因此过渡连续、终点不会甩头。
 * 飞行轨迹与每一帧的采样点会同时绘制到地图上，飞行快慢由时长/倍速控制；
 * 开启 editable 后可拖动轨迹上的控制点，曲线与其余标点会自动沿平滑样条重排。
 *
 * 视角参数的语义与业务侧 `sceneBaseSystem` 的作业点配置片段一致：
 * `{"lon":90.382288,"lat":28.968735,"defaultElevation":6772,"heading":355.76,"pitch":-7.09,"range":1918}`
 * 即 heading/pitch 描述**相机自身**的朝向、range 是相机到注视点的直线距离，
 * 因此相机位置不是注视点加一个固定的大地坐标偏移，详见 resolveFlightCameraPosition。
 */
import {
    ArcType,
    Cartesian2,
    Cartesian3,
    Cartographic,
    Color,
    ConstantPositionProperty,
    Ellipsoid,
    Entity,
    IntersectionTests,
    Math as CesiumMath,
    Matrix4,
    Plane,
    PolylineGraphics,
    Ray,
    ScreenSpaceEventHandler,
    ScreenSpaceEventType,
    Transforms,
    Viewer
} from 'cesium';

/** 「作业点视角」参数：注视点 + 相机朝向 + 相机到注视点的距离。 */
export interface FlightView {
    /** 注视点经度（度）。 */
    lon: number;
    /** 注视点纬度（度）。 */
    lat: number;
    /** 注视点地面高程（米），一般由地形求交得到，默认 0。 */
    defaultElevation?: number;
    /** 相机方位角（度），0 为正北、顺时针为正，默认 0。 */
    heading?: number;
    /** 相机俯仰角（度），0 水平、-90 垂直向下，默认 0。 */
    pitch?: number;
    /** 相机翻滚角（度），默认 0。 */
    roll?: number;
    /** 相机到注视点的直线距离（米），默认 1000。 */
    range?: number;
}

/** 飞行过程中每一帧上报的状态。 */
export interface FlightProgressEvent {
    /** 飞行进度，0~1。 */
    progress: number;
    /** 当前帧序号（0 ~ frameCount-1）。 */
    frameIndex: number;
    /** 帧总数。 */
    frameCount: number;
    /** 相机位置（ECEF）。 */
    position: Cartesian3;
    /** 当前注视点（ECEF）。 */
    target: Cartesian3;
    /** 相机经度（度）。 */
    longitude: number;
    /** 相机纬度（度）。 */
    latitude: number;
    /** 相机高程（米）。 */
    height: number;
    /** 相机方位角（度），0~360。 */
    heading: number;
    /** 相机俯仰角（度），-90~90。 */
    pitch: number;
    /** 相机翻滚角（度），0~360。 */
    roll: number;
}

export interface FlightAnimationOptions {
    /** 起始视角。 */
    start: FlightView;
    /** 结束视角。 */
    end: FlightView;
    /**
     * 曲线率：0 为起止相机位置的直线过渡，1 为完全沿起止相机的视线方向飞出/飞入，
     * 中间值在两者之间线性混合，默认 1（最接近真实飞行的过渡）。
     * 只改变轨迹形状，不改变飞行时长与速度分布。
     */
    curvature?: number;
    /** 基准时长（秒，speed 为 1 时飞完全程），默认 12。 */
    duration?: number;
    /** 播放倍速，越大越快，默认 1；运行期可用 setSpeed 调整。 */
    speed?: number;
    /** 曲线采样帧数，同时也是标点数量（至少 2），默认 120。 */
    sampleCount?: number;
    /**
     * 相机朝向模式，默认 'pose'：
     * - 'pose' 按最短角度插值 heading/pitch/roll，起止两端严格等于传入视角，
     *   中段视线与轨迹切线一致，因此过渡连续、不会在终点甩头；
     * - 'target' 始终注视插值后的注视点，适合两个视角本来就盯着同一目标的场景。
     */
    orientation?: 'target' | 'pose';
    /** 飞行过程中额外的滚转圈数（每圈 360°），默认 0。 */
    rollTurns?: number;
    /** 是否绘制飞行轨迹，默认 true。 */
    showPath?: boolean;
    /** 轨迹颜色，默认 #ffd166。 */
    pathColor?: string;
    /** 轨迹线宽（像素），默认 3。 */
    pathWidth?: number;
    /** 是否在每一帧对应的位置绘制标点，默认 true。 */
    showFrameMarkers?: boolean;
    /** 标点显示方式：'all' 一次性全部显示，'trail' 随飞行逐帧点亮，默认 'all'。 */
    frameMarkerMode?: 'all' | 'trail';
    /** 标点颜色，默认 #7fe3ff。 */
    frameMarkerColor?: string;
    /** 标点尺寸（像素），默认 7。 */
    frameMarkerSize?: number;
    /** 是否显示起止相机位置标记，默认 true。 */
    showEndpoints?: boolean;
    /** 是否显示起止注视点标记，默认 false。 */
    showTargetMarkers?: boolean;
    /** 注视点标记颜色，默认 #20d98a。 */
    targetMarkerColor?: string;
    /** 是否允许拖动轨迹上的控制点（默认 false）。 */
    editable?: boolean;
    /** 可拖动控制点的数量（含起止点，端点不可拖动），至少 3，默认 8。 */
    controlNodeCount?: number;
    /** 控制点颜色，默认 #ffd166。 */
    nodeColor?: string;
    /** 控制点尺寸（像素），默认 13。 */
    nodeSize?: number;
    /**
     * 是否在 Viewer 右上角绘制高度剖面图（默认 false）。
     *
     * 剖面图把各控制点的高度连成曲线，直接上下拖动图上的控制点即可调整飞行高度：
     * 曲线会按平滑样条重新拟合，地图上的轨迹与逐帧标点同步重排。
     */
    showProfile?: boolean;
    /** 剖面图宽度（像素），默认 268。 */
    profileWidth?: number;
    /** 剖面图高度（像素），默认 132。 */
    profileHeight?: number;
    /** 剖面图距容器顶部距离（像素），默认 12。 */
    profileTop?: number;
    /** 剖面图距容器右侧距离（像素），默认 68（避开 WmcsViewer 的罗盘与工具组）。 */
    profileRight?: number;
    /** 剖面图曲线颜色，默认 #ffd166。 */
    profileLineColor?: string;
    /** 剖面图背景色，默认 rgba(10, 32, 40, 0.88)。 */
    profileBackground?: string;
    /** 创建后自动播放，默认 false。 */
    autoPlay?: boolean;
    /** 开始播放时回调。 */
    onStart?: () => void;
    /** 每一帧回调，用于外部同步 HUD。 */
    onProgress?: (event: FlightProgressEvent) => void;
    /** 飞完全程时回调。 */
    onComplete?: () => void;
}

interface ResolvedFlightAnimationOptions extends FlightAnimationOptions {
    curvature: number;
    duration: number;
    speed: number;
    sampleCount: number;
    orientation: 'target' | 'pose';
    rollTurns: number;
    showPath: boolean;
    pathColor: string;
    pathWidth: number;
    showFrameMarkers: boolean;
    frameMarkerMode: 'all' | 'trail';
    frameMarkerColor: string;
    frameMarkerSize: number;
    showEndpoints: boolean;
    showTargetMarkers: boolean;
    targetMarkerColor: string;
    editable: boolean;
    controlNodeCount: number;
    nodeColor: string;
    nodeSize: number;
    showProfile: boolean;
    profileWidth: number;
    profileHeight: number;
    profileTop: number;
    profileRight: number;
    profileLineColor: string;
    profileBackground: string;
    autoPlay: boolean;
}

const DEFAULT_OPTIONS: Omit<ResolvedFlightAnimationOptions, 'start' | 'end'> = {
    curvature: 1,
    duration: 12,
    speed: 1,
    sampleCount: 120,
    orientation: 'pose',
    rollTurns: 0,
    showPath: true,
    pathColor: '#ffd166',
    pathWidth: 3,
    showFrameMarkers: true,
    frameMarkerMode: 'all',
    frameMarkerColor: '#7fe3ff',
    frameMarkerSize: 7,
    showEndpoints: true,
    showTargetMarkers: false,
    targetMarkerColor: '#20d98a',
    editable: false,
    controlNodeCount: 8,
    nodeColor: '#ffd166',
    nodeSize: 13,
    showProfile: false,
    profileWidth: 268,
    profileHeight: 132,
    profileTop: 12,
    profileRight: 68,
    profileLineColor: '#ffd166',
    profileBackground: 'rgba(10, 32, 40, 0.88)',
    autoPlay: false
};

// 剖面图内边距与交互参数。
const PROFILE_PADDING = { left: 40, right: 12, top: 22, bottom: 18 };
const PROFILE_NODE_HIT_RADIUS = 9;
const PROFILE_SAMPLES = 120;
const PROFILE_TEXT_COLOR = '#9db9be';
const PROFILE_GRID_COLOR = 'rgba(157, 185, 190, 0.22)';
const PROFILE_BORDER_COLOR = 'rgba(105, 184, 194, 0.46)';
const PROFILE_NODE_STROKE = 'rgba(11, 26, 32, 0.9)';
const PROFILE_ENDPOINT_COLORS = ['#4ade80', '#ff5f5f'];

// 迭代解算相机位置的收敛阈值（米）与最大迭代次数。
const RESOLVE_TOLERANCE_METERS = 1e-4;
const RESOLVE_MAX_ITERATIONS = 64;
// 单帧最长步进（秒），避免页面切到后台后回来一帧飞完。
const MAX_FRAME_SECONDS = 0.25;

let animationSequence = 0;

/**
 * 由「作业点视角」参数解算相机位置。
 *
 * heading/pitch 是相机自身的朝向、range 是相机与注视点的直线距离，因此相机位置
 * 满足「相机到注视点的方向在相机所在处的局部 ENU 下恰为 heading/pitch」。
 * 距离地球半径可比时（业务数据里 range 可达 2312 km），相机处与注视点处的局部
 * ENU 差异很大，用注视点处的 ENU 直接偏移会明显偏航，故这里用不动点迭代求解。
 */
export function resolveFlightCameraPosition(view: FlightView): Cartesian3 {
    const elevation = view.defaultElevation ?? 0;
    const target = Cartesian3.fromDegrees(view.lon, view.lat, elevation);
    const heading = CesiumMath.toRadians(view.heading ?? 0);
    const pitch = CesiumMath.toRadians(view.pitch ?? 0);
    const range = Math.max(view.range ?? 1000, 0);
    const cosPitch = Math.cos(pitch);
    // 注视方向在相机局部 ENU（东、北、天）下的分量。
    const localDirection = new Cartesian3(
        cosPitch * Math.sin(heading),
        cosPitch * Math.cos(heading),
        Math.sin(pitch)
    );

    // 初值取注视点正上方，随后逐步把偏移方向修正到相机自身的参考系。
    let position = Cartesian3.fromDegrees(view.lon, view.lat, elevation + range);
    for (let iteration = 0; iteration < RESOLVE_MAX_ITERATIONS; iteration += 1) {
        const frame = Transforms.eastNorthUpToFixedFrame(position, Ellipsoid.WGS84, new Matrix4());
        const worldDirection = Cartesian3.normalize(
            Matrix4.multiplyByPointAsVector(frame, localDirection, new Cartesian3()),
            new Cartesian3()
        );
        const next = Cartesian3.subtract(
            target,
            Cartesian3.multiplyByScalar(worldDirection, range, new Cartesian3()),
            new Cartesian3()
        );
        const shift = Cartesian3.distance(position, next);
        position = next;
        if (shift < RESOLVE_TOLERANCE_METERS) break;
    }
    return position;
}

/** 注视点对应的 ECEF 坐标。 */
export function resolveFlightTarget(view: FlightView): Cartesian3 {
    return Cartesian3.fromDegrees(view.lon, view.lat, view.defaultElevation ?? 0);
}

/**
 * 由「作业点视角」参数与相机位置解算相机的视线方向（单位向量，世界坐标）。
 *
 * 与 resolveFlightCameraPosition 同一套约定：heading/pitch 是相机自身朝向，
 * 因此该方向也等于「相机指向注视点」的方向。
 */
export function resolveFlightViewDirection(view: FlightView, position: Cartesian3): Cartesian3 {
    const heading = CesiumMath.toRadians(view.heading ?? 0);
    const pitch = CesiumMath.toRadians(view.pitch ?? 0);
    const cosPitch = Math.cos(pitch);
    const localDirection = new Cartesian3(
        cosPitch * Math.sin(heading),
        cosPitch * Math.cos(heading),
        Math.sin(pitch)
    );
    const frame = Transforms.eastNorthUpToFixedFrame(position, Ellipsoid.WGS84, new Matrix4());
    return Cartesian3.normalize(
        Matrix4.multiplyByPointAsVector(frame, localDirection, new Cartesian3()),
        new Cartesian3()
    );
}

/** 0~360 度区间内的最短角度差，用于 heading/roll 的插值。 */
function shortestAngleDelta(from: number, to: number): number {
    return ((to - from) % 360 + 540) % 360 - 180;
}

/** 把角度收敛到 0~360，便于上报。 */
function normalizeDegrees(degrees: number): number {
    return (degrees % 360 + 360) % 360;
}

/** 三次 Hermite 求值：给定两端点与两端切线。 */
function hermitePoint(
    start: Cartesian3,
    startTangent: Cartesian3,
    end: Cartesian3,
    endTangent: Cartesian3,
    t: number,
    result: Cartesian3
): Cartesian3 {
    const squared = t * t;
    const cubed = squared * t;
    const startWeight = 2 * cubed - 3 * squared + 1;
    const startTangentWeight = cubed - 2 * squared + t;
    const endWeight = -2 * cubed + 3 * squared;
    const endTangentWeight = cubed - squared;
    result.x = startWeight * start.x + startTangentWeight * startTangent.x
        + endWeight * end.x + endTangentWeight * endTangent.x;
    result.y = startWeight * start.y + startTangentWeight * startTangent.y
        + endWeight * end.y + endTangentWeight * endTangent.y;
    result.z = startWeight * start.z + startTangentWeight * startTangent.z
        + endWeight * end.z + endTangentWeight * endTangent.z;
    return result;
}

/** 在「等弧长采样表」上按 progress（0~1）线性插值取点。 */
function sampleByArcLength(
    positions: Cartesian3[],
    lengths: number[],
    progress: number,
    result: Cartesian3
): Cartesian3 {
    const lastIndex = positions.length - 1;
    const first = positions[0];
    if (!first || lastIndex <= 0) return result;
    const totalLength = lengths[lastIndex] ?? 0;
    if (totalLength <= 0) return Cartesian3.clone(first, result);

    const targetLength = CesiumMath.clamp(progress, 0, 1) * totalLength;
    let low = 0;
    let high = lastIndex;
    while (low < high - 1) {
        const middle = (low + high) >> 1;
        if ((lengths[middle] ?? 0) < targetLength) low = middle;
        else high = middle;
    }
    const lowPosition = positions[low];
    const highPosition = positions[high];
    if (!lowPosition || !highPosition) return Cartesian3.clone(first, result);
    const lowLength = lengths[low] ?? 0;
    const spanLength = (lengths[high] ?? 0) - lowLength;
    const ratio = spanLength > 0 ? (targetLength - lowLength) / spanLength : 0;
    return Cartesian3.lerp(lowPosition, highPosition, ratio, result);
}

/** 由采样点计算累计弧长表。 */
function accumulateLengths(positions: Cartesian3[], lengths: number[]): void {
    lengths.length = 0;
    let total = 0;
    for (let index = 0; index < positions.length; index += 1) {
        const position = positions[index];
        const previous = positions[index - 1];
        if (index > 0 && position && previous) total += Cartesian3.distance(previous, position);
        lengths.push(total);
    }
}

/**
 * 相机曲线飞行图层：沿曲线把相机从起始视角飞到结束视角，并绘制轨迹与逐帧标点。
 *
 * 图层自管理动画帧与 Entity，业务方只需要 play/pause/stop，
 * 并在 onProgress 里同步自己的 HUD。
 */
export class FlightAnimation {
    private readonly viewer: Viewer;
    private readonly options: ResolvedFlightAnimationOptions;
    private readonly entityPrefix: string;
    private startView: FlightView;
    private endView: FlightView;
    private startPosition = new Cartesian3();
    private endPosition = new Cartesian3();
    private startTarget = new Cartesian3();
    private endTarget = new Cartesian3();
    private startDirection = new Cartesian3();
    private endDirection = new Cartesian3();
    // 三次 Hermite 的起止切线（世界坐标，含长度）。
    private startTangent = new Cartesian3();
    private endTangent = new Cartesian3();
    private curvePositions: Cartesian3[] = [];
    /** 曲线采样点的累计弧长，用于把进度换算成「等速」的曲线参数。 */
    private curveLengths: number[] = [];
    /** 可拖动的控制点（端点固定为起止相机位姿）。 */
    private nodes: Cartesian3[] = [];
    /** 控制点处的切线（样条用）。 */
    private nodeTangents: Cartesian3[] = [];
    private nodeEntities: Entity[] = [];
    private editable: boolean;
    private draggingIndex = -1;
    private inputsEnabledBeforeDrag = true;
    private interactionHandler?: ScreenSpaceEventHandler;
    private readonly dragPlane = Plane.clone(Plane.ORIGIN_XY_PLANE);
    private readonly dragRay = new Ray();
    private readonly dragIntersection = new Cartesian3();
    /** 控制点到起点的沿程长度，剖面图的横轴位置。 */
    private nodeLengths: number[] = [];
    private profileCanvas?: HTMLCanvasElement;
    private profileDragIndex = -1;
    private profileAxis: { min: number; max: number } = { min: 0, max: 1 };
    private adjustedContainerPosition = false;
    private originalContainerPosition = '';
    private framePositions: Cartesian3[] = [];
    private targetEntities: Entity[] = [];
    private frameEntities: Entity[] = [];
    private pathEntity?: Entity;
    private startEntity?: Entity;
    private endEntity?: Entity;
    private curvature: number;
    private duration: number;
    private speed: number;
    private frameMarkerMode: 'all' | 'trail';
    private pathEnabled: boolean;
    private frameMarkersEnabled: boolean;
    private endpointsEnabled: boolean;
    private targetMarkersEnabled: boolean;
    private progress = 0;
    private playing = false;
    private frameHandle?: number;
    private lastTimestamp = 0;
    private revealedFrameIndex = -1;
    private visible = true;
    private destroyed = false;

    constructor(viewer: Viewer, options: FlightAnimationOptions) {
        this.viewer = viewer;
        this.options = { ...DEFAULT_OPTIONS, ...options };
        this.startView = { ...options.start };
        this.endView = { ...options.end };
        this.curvature = this.options.curvature;
        this.duration = Math.max(this.options.duration, 1e-3);
        this.speed = Math.max(this.options.speed, 0);
        this.frameMarkerMode = this.options.frameMarkerMode;
        this.pathEnabled = this.options.showPath;
        this.frameMarkersEnabled = this.options.showFrameMarkers;
        this.endpointsEnabled = this.options.showEndpoints;
        this.targetMarkersEnabled = this.options.showTargetMarkers;
        this.editable = this.options.editable;
        this.entityPrefix = `wmcs-flight-${++animationSequence}-`;

        this.rebuild();
        if (this.editable) this.attachInteraction();
        this.syncProfile();
        this.applyProgress(0);
        if (this.options.autoPlay) this.play();    }

    /** 当前飞行进度，0~1。 */
    get currentProgress(): number {
        return this.progress;
    }

    /** 是否正在飞行。 */
    get isPlaying(): boolean {
        return this.playing;
    }

    /** 采样帧总数（即标点数量）。 */
    get frameCount(): number {
        return this.framePositions.length;
    }

    /** 当前曲线率。 */
    get currentCurvature(): number {
        return this.curvature;
    }

    /** 当前倍速。 */
    get currentSpeed(): number {
        return this.speed;
    }

    /** 属性式显隐控制：animation.show = false 隐藏轨迹与标点。 */
    get show(): boolean {
        return this.visible;
    }

    set show(show: boolean) {
        this.setShow(show);
    }

    /** 每一帧对应的相机位置副本（ECEF）。 */
    getFramePositions(): Cartesian3[] {
        return this.framePositions.map((position) => Cartesian3.clone(position));
    }

    /** 开始（或续播）飞行；已飞完时自动从起点重播。 */
    play(): void {
        if (this.destroyed || this.playing) return;
        if (this.progress >= 1) this.applyProgress(0);
        this.playing = true;
        this.lastTimestamp = typeof performance === 'undefined' ? Date.now() : performance.now();
        this.options.onStart?.();
        this.scheduleTick();
    }

    /** 暂停飞行，保留当前进度。 */
    pause(): void {
        if (!this.playing) return;
        this.playing = false;
        this.cancelTick();
    }

    /** 停止飞行并回到起始视角。 */
    stop(): void {
        this.pause();
        this.applyProgress(0);
    }

    /** 跳转到指定进度（0~1）。 */
    seek(progress: number): void {
        this.applyProgress(progress);
    }

    /** 调整倍速（越大越快）。 */
    setSpeed(speed: number): void {
        this.speed = Math.max(speed, 0);
    }

    /** 调整基准时长（秒）。 */
    setDuration(duration: number): void {
        this.duration = Math.max(duration, 1e-3);
    }

    /** 调整曲线率，正数向上拱起、负数向下凹陷；只重建轨迹，不移动相机、不重置进度。 */
    setCurvature(curvature: number): void {
        if (curvature === this.curvature) return;
        this.curvature = curvature;
        this.rebuild();
    }

    /** 更新起止视角；只重建轨迹，不移动相机（需要立刻定位时自行 seek/stop）。 */
    setViews(start: FlightView, end: FlightView): void {
        this.startView = { ...start };
        this.endView = { ...end };
        this.rebuild();
    }

    /** 设置图层显隐（轨迹、标点与起止标记一起切换）。 */
    setShow(show: boolean): void {
        this.visible = show;
        this.syncVisibility();
    }

    /** 隐藏图层。 */
    hide(): void {
        this.setShow(false);
    }

    /** 是否绘制飞行轨迹，可运行期切换。 */
    setShowPath(show: boolean): void {
        if (show === this.pathEnabled) return;
        this.pathEnabled = show;
        this.syncPath();
        this.syncVisibility();
    }

    /** 是否绘制逐帧标点，可运行期切换。 */
    setShowFrameMarkers(show: boolean): void {
        if (show === this.frameMarkersEnabled) return;
        this.frameMarkersEnabled = show;
        this.syncFrameMarkers();
        this.syncVisibility();
    }

    /** 是否显示起止相机位置标记，可运行期切换。 */
    setShowEndpoints(show: boolean): void {
        if (show === this.endpointsEnabled) return;
        this.endpointsEnabled = show;
        this.syncEndpointMarkers();
        this.syncVisibility();
    }

    /** 是否显示起止注视点标记，可运行期切换。 */
    setShowTargetMarkers(show: boolean): void {
        if (show === this.targetMarkersEnabled) return;
        this.targetMarkersEnabled = show;
        this.syncEndpointMarkers();
        this.syncVisibility();
    }

    /** 切换标点显示方式：'all' 一次性全部显示，'trail' 随飞行逐帧点亮。 */
    setFrameMarkerMode(mode: 'all' | 'trail'): void {
        if (mode === this.frameMarkerMode) return;
        this.frameMarkerMode = mode;
        this.syncVisibility();
    }

    /** 是否处于可拖动编辑状态。 */
    get isEditable(): boolean {
        return this.editable;
    }

    /**
     * 开关：是否允许拖动轨迹上的控制点。
     *
     * 开启后轨迹上出现控制点（起止点由视角参数决定，不可拖动），拖动其中一个控制点，
     * 整条曲线按平滑样条重新拟合，其余控制点与逐帧标点都沿新曲线自动重排。
     */
    setEditable(editable: boolean): void {
        if (editable === this.editable) return;
        this.editable = editable;
        if (!editable) {
            this.endDrag();
            this.detachInteraction();
        }
        this.syncNodeMarkers();
        this.syncVisibility();
        if (editable) this.attachInteraction();
    }

    /** 恢复由曲线率与起止视角决定的基准轨迹（放弃手动拖动结果）。 */
    resetPath(): void {
        this.rebuild();
    }

    /** 当前控制点位置副本（ECEF），可用于保存手动调整后的轨迹。 */
    getControlNodes(): Cartesian3[] {
        return this.nodes.map((node) => Cartesian3.clone(node));
    }

    /** 开启拖动编辑时挂载的鼠标交互（左键按住控制点拖动，拖动期间暂停相机操作）。 */
    private attachInteraction(): void {
        if (this.interactionHandler || this.destroyed || this.viewer.isDestroyed()) return;
        const handler = new ScreenSpaceEventHandler(this.viewer.scene.canvas);
        handler.setInputAction(
            (event: ScreenSpaceEventHandler.PositionedEvent) => this.handlePointerDown(event.position),
            ScreenSpaceEventType.LEFT_DOWN
        );
        handler.setInputAction(
            (event: ScreenSpaceEventHandler.MotionEvent) => this.handlePointerMove(event.endPosition),
            ScreenSpaceEventType.MOUSE_MOVE
        );
        handler.setInputAction(() => this.endDrag(), ScreenSpaceEventType.LEFT_UP);
        this.interactionHandler = handler;
    }

    private detachInteraction(): void {
        this.interactionHandler?.destroy();
        this.interactionHandler = undefined;
    }

    private handlePointerDown(position: Cartesian2): void {
        if (!this.editable || this.destroyed || this.draggingIndex >= 0) return;
        const picked = this.viewer.scene.pick(position) as { id?: unknown } | undefined;
        if (!picked) return;
        const index = this.nodeEntities.findIndex((entity) => entity === picked.id);
        // 首尾控制点由起止视角参数决定，不参与拖动。
        if (index <= 0 || index >= this.nodes.length - 1) return;

        this.draggingIndex = index;
        const node = this.nodes[index];
        if (!node) return;
        const controller = this.viewer.scene.screenSpaceCameraController;
        this.inputsEnabledBeforeDrag = controller.enableInputs;
        controller.enableInputs = false;
        // 拖拽平面：过该控制点、法线朝向相机，保证拖动只改变该点的空间位置。
        Plane.fromPointNormal(node, this.viewer.camera.directionWC, this.dragPlane);
        this.viewer.scene.canvas.style.cursor = 'grabbing';
    }

    private handlePointerMove(position: Cartesian2): void {
        if (this.draggingIndex < 0 || this.destroyed) return;
        const ray = this.viewer.camera.getPickRay(position, this.dragRay);
        if (!ray) return;
        const intersection = IntersectionTests.rayPlane(ray, this.dragPlane, this.dragIntersection);
        if (!intersection) return;
        const node = this.nodes[this.draggingIndex];
        if (!node) return;

        Cartesian3.clone(intersection, node);
        this.applyNodeChange();
    }

    private endDrag(): void {
        if (this.draggingIndex < 0) return;
        this.draggingIndex = -1;
        if (!this.viewer.isDestroyed()) {
            this.viewer.scene.screenSpaceCameraController.enableInputs = this.inputsEnabledBeforeDrag;
            this.viewer.scene.canvas.style.cursor = '';
        }
    }

    /** 开关：是否在 Viewer 右上角显示高度剖面图。 */
    setShowProfile(show: boolean): void {
        if (show === this.options.showProfile) return;
        this.options.showProfile = show;
        this.syncProfile();
    }

    /** 高度剖面图是否正在显示。 */
    get isProfileVisible(): boolean {
        return Boolean(this.profileCanvas);
    }

    /**
     * 同步高度剖面图的 DOM：需要显示时创建 canvas（挂在 Viewer 容器右上角），
     * 不需要时移除；随后按当前几何重绘。
     */
    private syncProfile(): void {
        if (!this.options.showProfile) {
            this.destroyProfile();
            return;
        }
        if (this.destroyed || this.viewer.isDestroyed() || typeof document === 'undefined') return;
        if (!this.profileCanvas) this.createProfileElement();
        this.updateProfileAxis();
        this.drawProfile();
    }

    private createProfileElement(): void {
        const container = this.viewer.container as HTMLElement;
        if (typeof window !== 'undefined') {
            const position = window.getComputedStyle(container).position;
            if (position === 'static') {
                this.originalContainerPosition = container.style.position;
                container.style.position = 'relative';
                this.adjustedContainerPosition = true;
            }
        }

        const width = Math.max(160, this.options.profileWidth);
        const height = Math.max(90, this.options.profileHeight);
        const canvas = document.createElement('canvas');
        canvas.style.cssText = [
            'position:absolute',
            `top:${this.options.profileTop}px`,
            `right:${this.options.profileRight}px`,
            'z-index:5',
            'cursor:crosshair',
            'touch-action:none',
            `width:${width}px`,
            `height:${height}px`
        ].join(';');
        const ratio = typeof window === 'undefined' ? 1 : (window.devicePixelRatio || 1);
        canvas.width = Math.round(width * ratio);
        canvas.height = Math.round(height * ratio);

        canvas.addEventListener('pointerdown', this.handleProfilePointerDown);
        canvas.addEventListener('pointermove', this.handleProfilePointerMove);
        canvas.addEventListener('pointerup', this.handleProfilePointerUp);
        canvas.addEventListener('pointercancel', this.handleProfilePointerUp);
        container.appendChild(canvas);
        this.profileCanvas = canvas;
    }

    private destroyProfile(): void {
        const canvas = this.profileCanvas;
        if (canvas) {
            canvas.removeEventListener('pointerdown', this.handleProfilePointerDown);
            canvas.removeEventListener('pointermove', this.handleProfilePointerMove);
            canvas.removeEventListener('pointerup', this.handleProfilePointerUp);
            canvas.removeEventListener('pointercancel', this.handleProfilePointerUp);
            canvas.remove();
        }
        this.profileCanvas = undefined;
        this.profileDragIndex = -1;
        if (this.adjustedContainerPosition && !this.viewer.isDestroyed()) {
            const container = this.viewer.container as HTMLElement;
            if (container.style.position === 'relative') container.style.position = this.originalContainerPosition;
        }
        this.adjustedContainerPosition = false;
    }

    private handleProfilePointerDown = (event: PointerEvent): void => {
        const point = this.toProfilePoint(event);
        const index = this.findProfileNodeIndex(point.x, point.y);
        if (index <= 0 || index >= this.nodes.length - 1) return;
        this.profileDragIndex = index;
        event.preventDefault();
        event.stopPropagation();
        this.profileCanvas?.setPointerCapture(event.pointerId);
        this.drawProfile();
    };

    private handleProfilePointerMove = (event: PointerEvent): void => {
        if (this.profileDragIndex < 0) return;
        const point = this.toProfilePoint(event);
        const node = this.nodes[this.profileDragIndex];
        if (!node) return;
        const cartographic = Cartographic.fromCartesian(node) as Cartographic | undefined;
        if (!cartographic) return;

        event.preventDefault();
        event.stopPropagation();
        // 只改变高度，经纬度保持不变。
        const height = CesiumMath.clamp(
            this.profileHeightToValue(point.y),
            this.profileAxis.min,
            this.profileAxis.max
        );
        this.nodes[this.profileDragIndex] = Cartesian3.fromRadians(
            cartographic.longitude,
            cartographic.latitude,
            height
        );
        this.applyNodeChange();
    };

    private handleProfilePointerUp = (event: PointerEvent): void => {
        if (this.profileDragIndex < 0) return;
        this.profileDragIndex = -1;
        event.preventDefault();
        event.stopPropagation();
        this.profileCanvas?.releasePointerCapture(event.pointerId);
        this.updateProfileAxis();
        this.drawProfile();
    };

    /** 事件坐标 → canvas 逻辑坐标（CSS 像素）。 */
    private toProfilePoint(event: PointerEvent): { x: number; y: number } {
        const canvas = this.profileCanvas;
        if (!canvas) return { x: 0, y: 0 };
        const rect = canvas.getBoundingClientRect();
        return { x: event.clientX - rect.left, y: event.clientY - rect.top };
    }

    private findProfileNodeIndex(x: number, y: number): number {
        const layout = this.profileLayout();
        let nearest = -1;
        let nearestDistance = PROFILE_NODE_HIT_RADIUS;
        this.nodes.forEach((node, index) => {
            const cartographic = Cartographic.fromCartesian(node) as Cartographic | undefined;
            if (!cartographic) return;
            const distance = Math.hypot(
                layout.toX(index) - x,
                layout.toY(cartographic.height) - y
            );
            if (distance <= nearestDistance) {
                nearestDistance = distance;
                nearest = index;
            }
        });
        return nearest;
    }

    private profileLayout(): {
        width: number;
        height: number;
        plotWidth: number;
        plotHeight: number;
        toX: (index: number) => number;
        toY: (value: number) => number;
    } {
        const width = Math.max(160, this.options.profileWidth);
        const height = Math.max(90, this.options.profileHeight);
        const plotWidth = Math.max(1, width - PROFILE_PADDING.left - PROFILE_PADDING.right);
        const plotHeight = Math.max(1, height - PROFILE_PADDING.top - PROFILE_PADDING.bottom);
        const totalLength = this.curveLengths[this.curveLengths.length - 1] ?? 0;
        const span = Math.max(this.profileAxis.max - this.profileAxis.min, 1);
        return {
            width,
            height,
            plotWidth,
            plotHeight,
            toX: (index) => {
                const along = this.nodeLengths[index] ?? 0;
                const fraction = totalLength > 0 ? CesiumMath.clamp(along / totalLength, 0, 1) : 0;
                return PROFILE_PADDING.left + fraction * plotWidth;
            },
            toY: (value) => PROFILE_PADDING.top
                + (1 - CesiumMath.clamp((value - this.profileAxis.min) / span, 0, 1)) * plotHeight
        };
    }

    private profileHeightToValue(y: number): number {
        const layout = this.profileLayout();
        const ratio = CesiumMath.clamp((y - PROFILE_PADDING.top) / layout.plotHeight, 0, 1);
        return this.profileAxis.max - ratio * (this.profileAxis.max - this.profileAxis.min);
    }

    /** 纵轴范围取「控制点高度 + 整条曲线高度」的包络，拖动过程中保持冻结以免坐标轴跳动。 */
    private updateProfileAxis(): void {
        if (this.profileDragIndex >= 0) return;
        let min = Number.POSITIVE_INFINITY;
        let max = Number.NEGATIVE_INFINITY;
        for (const node of this.nodes) {
            const height = (Cartographic.fromCartesian(node) as Cartographic | undefined)?.height;
            if (height === undefined) continue;
            min = Math.min(min, height);
            max = Math.max(max, height);
        }
        const scratch = new Cartesian3();
        for (let index = 0; index <= PROFILE_SAMPLES; index += 1) {
            const position = this.positionAt(index / PROFILE_SAMPLES, scratch);
            const height = (Cartographic.fromCartesian(position) as Cartographic | undefined)?.height;
            if (height === undefined) continue;
            min = Math.min(min, height);
            max = Math.max(max, height);
        }
        if (!Number.isFinite(min) || !Number.isFinite(max)) return;
        const span = Math.max(max - min, 1);
        this.profileAxis = {
            min: Math.max(0, min - span * 0.1),
            max: max + span * 0.1
        };
    }

    /** 绘制剖面图：控制点高度连线 + 平滑后的实际飞行高度曲线 + 当前进度。 */
    private drawProfile(): void {
        const canvas = this.profileCanvas;
        if (!canvas) return;
        const context = canvas.getContext('2d');
        if (!context) return;

        const ratio = typeof window === 'undefined' ? 1 : (window.devicePixelRatio || 1);
        const layout = this.profileLayout();
        context.setTransform(ratio, 0, 0, ratio, 0, 0);
        context.clearRect(0, 0, layout.width, layout.height);

        context.fillStyle = this.options.profileBackground;
        context.fillRect(0.5, 0.5, layout.width - 1, layout.height - 1);
        context.strokeStyle = PROFILE_BORDER_COLOR;
        context.lineWidth = 1;
        context.strokeRect(0.5, 0.5, layout.width - 1, layout.height - 1);

        // 横向网格
        context.strokeStyle = PROFILE_GRID_COLOR;
        context.beginPath();
        for (const fraction of [0, 0.5, 1]) {
            const y = PROFILE_PADDING.top + fraction * layout.plotHeight;
            context.moveTo(PROFILE_PADDING.left, y);
            context.lineTo(PROFILE_PADDING.left + layout.plotWidth, y);
        }
        context.stroke();

        // 平滑后的飞行高度曲线
        context.strokeStyle = this.options.profileLineColor;
        context.lineWidth = 1.6;
        context.beginPath();
        const scratch = new Cartesian3();
        for (let index = 0; index <= PROFILE_SAMPLES; index += 1) {
            const progress = index / PROFILE_SAMPLES;
            const height = (Cartographic.fromCartesian(this.positionAt(progress, scratch)) as Cartographic | undefined)?.height ?? 0;
            const x = PROFILE_PADDING.left + progress * layout.plotWidth;
            const y = layout.toY(height);
            if (index === 0) context.moveTo(x, y);
            else context.lineTo(x, y);
        }
        context.stroke();

        // 当前进度
        if (this.progress > 0 && this.progress < 1) {
            const x = PROFILE_PADDING.left + this.progress * layout.plotWidth;
            context.strokeStyle = 'rgba(127, 227, 255, 0.75)';
            context.beginPath();
            context.moveTo(x, PROFILE_PADDING.top);
            context.lineTo(x, PROFILE_PADDING.top + layout.plotHeight);
            context.stroke();
        }

        // 控制点：端点由视角参数决定，不可拖动
        this.nodes.forEach((node, index) => {
            const cartographic = Cartographic.fromCartesian(node) as Cartographic | undefined;
            if (!cartographic) return;
            const isEndpoint = index === 0 || index === this.nodes.length - 1;
            context.beginPath();
            context.arc(
                layout.toX(index),
                layout.toY(cartographic.height),
                isEndpoint ? 3.5 : 4.5,
                0,
                Math.PI * 2
            );
            context.fillStyle = isEndpoint
                ? PROFILE_ENDPOINT_COLORS[index === 0 ? 0 : 1] ?? this.options.nodeColor
                : this.options.nodeColor;
            context.fill();
            context.strokeStyle = index === this.profileDragIndex ? '#ffffff' : PROFILE_NODE_STROKE;
            context.lineWidth = index === this.profileDragIndex ? 2 : 1;
            context.stroke();
        });

        // 文字
        context.fillStyle = PROFILE_TEXT_COLOR;
        context.font = '11px Consolas, monospace';
        context.textBaseline = 'middle';
        context.fillText('高度剖面', PROFILE_PADDING.left - 30, 11);
        context.fillText(`${(this.profileAxis.max / 1000).toFixed(0)} km`, 4, PROFILE_PADDING.top);
        context.fillText(
            `${(this.profileAxis.min / 1000).toFixed(0)} km`,
            4,
            PROFILE_PADDING.top + layout.plotHeight
        );
        const totalLength = this.curveLengths[this.curveLengths.length - 1] ?? 0;
        context.textBaseline = 'bottom';
        context.fillText(
            `航程 ${(totalLength / 1000).toFixed(0)} km`,
            PROFILE_PADDING.left,
            layout.height - 4
        );
    }

    destroy(): void {
        if (this.destroyed) return;
        this.pause();
        this.endDrag();
        this.detachInteraction();
        this.destroyProfile();
        this.destroyed = true;
        if (!this.viewer.isDestroyed()) {
            const entities = [
                this.pathEntity,
                this.startEntity,
                this.endEntity,
                ...this.frameEntities,
                ...this.targetEntities,
                ...this.nodeEntities
            ];
            for (const entity of entities) {
                if (entity) this.viewer.entities.remove(entity);
            }
        }
        this.pathEntity = undefined;
        this.startEntity = undefined;
        this.endEntity = undefined;
        this.frameEntities = [];
        this.targetEntities = [];
        this.nodeEntities = [];
        this.nodes = [];
        this.nodeTangents = [];
        this.nodeLengths = [];
        this.curvePositions = [];
        this.curveLengths = [];
        this.framePositions = [];
    }

    private scheduleTick(): void {
        if (typeof requestAnimationFrame === 'function') {
            this.frameHandle = requestAnimationFrame(this.tick);
        } else {
            this.frameHandle = undefined;
        }
    }

    private cancelTick(): void {
        if (this.frameHandle !== undefined && typeof cancelAnimationFrame === 'function') {
            cancelAnimationFrame(this.frameHandle);
        }
        this.frameHandle = undefined;
    }

    private tick = (timestamp: number): void => {
        if (!this.playing || this.destroyed) return;
        const now = Number.isFinite(timestamp)
            ? timestamp
            : (typeof performance === 'undefined' ? Date.now() : performance.now());
        const elapsed = Math.min(Math.max((now - this.lastTimestamp) / 1000, 0), MAX_FRAME_SECONDS);
        this.lastTimestamp = now;

        this.applyProgress(this.progress + (elapsed * this.speed) / this.duration);

        if (this.progress >= 1) {
            this.playing = false;
            this.cancelTick();
            this.options.onComplete?.();
            return;
        }
        this.scheduleTick();
    };

    /**
     * 重新解算起止位姿与整条曲线，并同步 Entity。
     *
     * 只重建几何与标点，**不移动相机、不改变进度**：调整曲线率/起止视角时
     * 相机保持用户当时的位置，正在飞行时下一帧会自动沿新曲线继续。
     */
    private rebuild(): void {
        this.startPosition = resolveFlightCameraPosition(this.startView);
        this.endPosition = resolveFlightCameraPosition(this.endView);
        this.startTarget = resolveFlightTarget(this.startView);
        this.endTarget = resolveFlightTarget(this.endView);
        this.startDirection = resolveFlightViewDirection(this.startView, this.startPosition);
        this.endDirection = resolveFlightViewDirection(this.endView, this.endPosition);

        // 基准曲线：三次 Hermite，起止切线由「弦方向」与「相机视线方向」按曲线率混合，
        // 因此曲线离开/进入两端时与相机当时的视线同向，终点不会出现姿态甩动。
        const chord = Cartesian3.subtract(this.endPosition, this.startPosition, new Cartesian3());
        const chordLength = Cartesian3.magnitude(chord);
        const ratio = this.curvature;
        this.startTangent = Cartesian3.add(
            Cartesian3.multiplyByScalar(chord, 1 - ratio, new Cartesian3()),
            Cartesian3.multiplyByScalar(this.startDirection, chordLength * ratio, new Cartesian3()),
            new Cartesian3()
        );
        this.endTangent = Cartesian3.add(
            Cartesian3.multiplyByScalar(chord, 1 - ratio, new Cartesian3()),
            Cartesian3.multiplyByScalar(this.endDirection, chordLength * ratio, new Cartesian3()),
            new Cartesian3()
        );

        this.resetNodes();
        this.buildSpline();
        this.refreshFramePositions();
        this.syncEntities();
        this.syncNodeMarkers();
        this.syncVisibility();
        this.updateProfileAxis();
        this.drawProfile();
    }

    /**
     * 按基准曲线等弧长重排控制点：端点严格落在起止相机位姿上，
     * 中间点取自基准曲线，因此「未拖动」时样条与曲线率决定的轨迹一致。
     */
    private resetNodes(): void {
        const nodeCount = Math.max(3, Math.floor(this.options.controlNodeCount));
        const positions: Cartesian3[] = [];
        const lengths: number[] = [];
        const baseSegments = 512;
        for (let index = 0; index <= baseSegments; index += 1) {
            positions.push(hermitePoint(
                this.startPosition,
                this.startTangent,
                this.endPosition,
                this.endTangent,
                index / baseSegments,
                new Cartesian3()
            ));
        }
        accumulateLengths(positions, lengths);

        this.nodes = [];
        for (let index = 0; index < nodeCount; index += 1) {
            this.nodes.push(sampleByArcLength(positions, lengths, index / (nodeCount - 1), new Cartesian3()));
        }
    }

    /**
     * 由当前控制点重建样条曲线与弧长表。
     *
     * 内部切线取中心差分（Catmull-Rom 形式）、两端切线取基准曲线端点切线，
     * 于是整条曲线 C1 连续：任意拖动一个控制点，其余标点都沿这条平滑曲线重排，
     * 不会在拖动处出现折角。
     */
    private buildSpline(): void {
        const count = this.nodes.length;
        const span = Math.max(count - 1, 1);
        this.nodeTangents = [];
        for (let index = 0; index < count; index += 1) {
            if (index === 0) {
                this.nodeTangents.push(Cartesian3.multiplyByScalar(this.startTangent, 1 / span, new Cartesian3()));
            } else if (index === count - 1) {
                this.nodeTangents.push(Cartesian3.multiplyByScalar(this.endTangent, 1 / span, new Cartesian3()));
            } else {
                const next = this.nodes[index + 1];
                const previous = this.nodes[index - 1];
                this.nodeTangents.push(next && previous
                    ? Cartesian3.multiplyByScalar(
                        Cartesian3.subtract(next, previous, new Cartesian3()),
                        0.5,
                        new Cartesian3()
                    )
                    : new Cartesian3());
            }
        }

        const sampleCount = Math.max(2, Math.floor(this.options.sampleCount));
        // 每段等分采样，使「整数控制点参数」正好落在某个采样点上，便于取沿程长度。
        const perSegment = Math.max(32, Math.ceil(Math.max(256, sampleCount * 2) / span));
        const segmentCount = perSegment * span;
        this.curvePositions = [];
        for (let index = 0; index <= segmentCount; index += 1) {
            this.curvePositions.push(this.splineAt((index / segmentCount) * span, new Cartesian3()));
        }
        accumulateLengths(this.curvePositions, this.curveLengths);
        this.nodeLengths = [];
        for (let index = 0; index < count; index += 1) {
            this.nodeLengths.push(this.curveLengths[Math.min(index * perSegment, segmentCount)] ?? 0);
        }
    }

    /** 样条在参数 s（0 ~ 控制点数-1）处的点。 */
    private splineAt(s: number, result: Cartesian3): Cartesian3 {
        const count = this.nodes.length;
        const maxIndex = count - 1;
        if (maxIndex <= 0) return Cartesian3.clone(this.startPosition, result);

        const clamped = CesiumMath.clamp(s, 0, maxIndex);
        const index = Math.min(Math.floor(clamped), maxIndex - 1);
        const start = this.nodes[index];
        const end = this.nodes[index + 1];
        const startTangent = this.nodeTangents[index];
        const endTangent = this.nodeTangents[index + 1];
        if (!start || !end || !startTangent || !endTangent) return Cartesian3.clone(this.startPosition, result);
        return hermitePoint(start, startTangent, end, endTangent, clamped - index, result);
    }

    /** 按弧长等速重算每一帧的相机位置。 */
    private refreshFramePositions(): void {
        const sampleCount = Math.max(2, Math.floor(this.options.sampleCount));
        this.framePositions = [];
        for (let index = 0; index < sampleCount; index += 1) {
            this.framePositions.push(this.positionAt(index / (sampleCount - 1), new Cartesian3()));
        }
    }

    /** 进度对应的采样帧序号。 */
    private resolveFrameIndex(progress: number): number {
        return Math.floor(CesiumMath.clamp(progress, 0, 1) * (this.framePositions.length - 1));
    }

    /**
     * 按进度取轨迹上的点：先把进度映射成等弧长，再在采样表上线性插值。
     * 等弧长保证相机匀速飞行，不会出现「先悬停、最后一段急冲」的突兀感。
     */
    private positionAt(progress: number, result: Cartesian3): Cartesian3 {
        return sampleByArcLength(this.curvePositions, this.curveLengths, progress, result);
    }

    /** 控制点被拖动后：重算样条、标点与控制点位置（就地更新，不重建实体、不动相机）。 */
    private applyNodeChange(): void {
        if (this.destroyed) return;
        this.buildSpline();
        this.refreshFramePositions();
        this.syncPath();
        if (this.frameEntities.length === this.framePositions.length) {
            this.updateFrameMarkerPositions();
        } else {
            this.syncFrameMarkers();
        }
        this.updateNodePositions();
        this.revealedFrameIndex = this.resolveFrameIndex(this.progress);
        this.syncVisibility();
        this.updateProfileAxis();
        this.drawProfile();
    }

    private syncEntities(): void {
        if (this.destroyed || this.viewer.isDestroyed()) return;
        this.syncPath();
        this.syncFrameMarkers();
        this.syncEndpointMarkers();
        this.viewer.scene.requestRender();
    }

    private syncPath(): void {
        if (!this.pathEnabled) {
            if (this.pathEntity) {
                this.viewer.entities.remove(this.pathEntity);
                this.pathEntity = undefined;
            }
            return;
        }
        if (this.pathEntity) {
            // 拖动控制点时只换几何，复用同一个 Entity，避免每帧增删实体。
            this.pathEntity.polyline = this.createPathGraphics();
            return;
        }
        this.pathEntity = this.viewer.entities.add({
            id: `${this.entityPrefix}path`,
            polyline: this.createPathGraphics()
        });
    }

    private createPathGraphics(): PolylineGraphics {
        return new PolylineGraphics({
            positions: this.curvePositions,
            width: this.options.pathWidth,
            // 轨迹已经按曲线采样，逐段直线连接即可，无需再做大地线细分。
            arcType: ArcType.NONE,
            material: Color.fromCssColorString(this.options.pathColor)
        });
    }

    private updateFrameMarkerPositions(): void {
        this.frameEntities.forEach((entity, index) => {
            const position = this.framePositions[index];
            if (position) entity.position = new ConstantPositionProperty(position);
        });
    }

    /** 控制点实体：仅在 editable 时存在，端点（起止相机位姿）不可拖动。 */
    private syncNodeMarkers(): void {
        for (const entity of this.nodeEntities) this.viewer.entities.remove(entity);
        this.nodeEntities = [];
        if (!this.editable || this.destroyed || this.viewer.isDestroyed()) return;

        this.nodes.forEach((position, index) => {
            const isEndpoint = index === 0 || index === this.nodes.length - 1;
            this.nodeEntities.push(this.viewer.entities.add({
                id: `${this.entityPrefix}node-${index}`,
                position,
                point: {
                    pixelSize: isEndpoint ? this.options.nodeSize - 3 : this.options.nodeSize,
                    color: Color.fromCssColorString(this.options.nodeColor),
                    outlineColor: Color.WHITE,
                    outlineWidth: 2,
                    disableDepthTestDistance: Number.POSITIVE_INFINITY
                }
            }));
        });
    }

    private updateNodePositions(): void {
        this.nodeEntities.forEach((entity, index) => {
            const position = this.nodes[index];
            if (position) entity.position = new ConstantPositionProperty(position);
        });
    }

    private syncFrameMarkers(): void {
        for (const entity of this.frameEntities) this.viewer.entities.remove(entity);
        this.frameEntities = [];
        if (!this.frameMarkersEnabled) return;

        this.framePositions.forEach((position, index) => {
            this.frameEntities.push(this.viewer.entities.add({
                id: `${this.entityPrefix}frame-${index}`,
                position,
                point: {
                    pixelSize: this.options.frameMarkerSize,
                    color: Color.fromCssColorString(this.options.frameMarkerColor),
                    outlineColor: Color.fromCssColorString('#0b1a20'),
                    outlineWidth: 1
                }
            }));
        });
    }

    private syncEndpointMarkers(): void {
        for (const entity of [this.startEntity, this.endEntity]) {
            if (entity) this.viewer.entities.remove(entity);
        }
        this.startEntity = undefined;
        this.endEntity = undefined;
        for (const entity of this.targetEntities) this.viewer.entities.remove(entity);
        this.targetEntities = [];

        if (this.endpointsEnabled) {
            this.startEntity = this.viewer.entities.add({
                id: `${this.entityPrefix}start`,
                position: this.startPosition,
                point: {
                    pixelSize: 14,
                    color: Color.fromCssColorString('#4ade80'),
                    outlineColor: Color.WHITE,
                    outlineWidth: 2
                }
            });
            this.endEntity = this.viewer.entities.add({
                id: `${this.entityPrefix}end`,
                position: this.endPosition,
                point: {
                    pixelSize: 14,
                    color: Color.fromCssColorString('#ff5f5f'),
                    outlineColor: Color.WHITE,
                    outlineWidth: 2
                }
            });
        }

        if (this.targetMarkersEnabled) {
            [this.startTarget, this.endTarget].forEach((target, index) => {
                this.targetEntities.push(this.viewer.entities.add({
                    id: `${this.entityPrefix}target-${index}`,
                    position: target,
                    point: {
                        pixelSize: 10,
                        color: Color.fromCssColorString(this.options.targetMarkerColor),
                        outlineColor: Color.WHITE,
                        outlineWidth: 1
                    }
                }));
            });
        }
    }

    private syncVisibility(): void {
        if (this.destroyed) return;
        if (this.pathEntity) this.pathEntity.show = this.visible;
        if (this.startEntity) this.startEntity.show = this.visible;
        if (this.endEntity) this.endEntity.show = this.visible;
        for (const entity of this.targetEntities) entity.show = this.visible;
        for (const entity of this.nodeEntities) entity.show = this.visible;
        for (const [index, entity] of this.frameEntities.entries()) {
            entity.show = this.visible && this.isFrameRevealed(index);
        }
        if (!this.viewer.isDestroyed()) this.viewer.scene.requestRender();
    }

    private isFrameRevealed(index: number): boolean {
        if (this.frameMarkerMode === 'all') return true;
        return index <= this.revealedFrameIndex;
    }

    /** 应用进度：更新相机、逐帧点亮的标点，并向外上报当前帧状态。 */
    private applyProgress(value: number): void {
        if (this.destroyed) return;
        const progress = CesiumMath.clamp(value, 0, 1);
        this.progress = progress;

        const frameCount = this.framePositions.length;
        const frameIndex = this.resolveFrameIndex(progress);
        const revealChanged = frameIndex !== this.revealedFrameIndex;
        this.revealedFrameIndex = frameIndex;

        const position = this.positionAt(progress, new Cartesian3());
        const target = Cartesian3.lerp(this.startTarget, this.endTarget, progress, new Cartesian3());
        const orientation = this.resolveOrientation(position, target, progress);

        if (!this.viewer.isDestroyed()) {
            this.viewer.camera.setView({
                destination: position,
                orientation,
                // 显式指定世界坐标系，避免上一处 lookAt 参考系残留影响 destination 的解释。
                endTransform: Matrix4.IDENTITY
            });
            this.viewer.scene.requestRender();
        }

        if (revealChanged && this.frameMarkerMode === 'trail') {
            for (const [index, entity] of this.frameEntities.entries()) {
                entity.show = this.visible && this.isFrameRevealed(index);
            }
        }
        this.drawProfile();

        if (this.options.onProgress) {
            const cartographic = Cartographic.fromCartesian(position) as Cartographic;
            this.options.onProgress({
                progress,
                frameIndex,
                frameCount,
                position,
                target,
                longitude: CesiumMath.toDegrees(cartographic.longitude),
                latitude: CesiumMath.toDegrees(cartographic.latitude),
                height: cartographic.height,
                heading: normalizeDegrees(CesiumMath.toDegrees(orientation.heading)),
                pitch: CesiumMath.toDegrees(orientation.pitch),
                roll: normalizeDegrees(CesiumMath.toDegrees(orientation.roll))
            });
        }
    }

    /** 相机朝向：默认始终注视插值后的注视点，或按最短角度插值相机姿态。 */
    private resolveOrientation(
        position: Cartesian3,
        target: Cartesian3,
        progress: number
    ): { heading: number; pitch: number; roll: number } {
        const startRoll = this.startView.roll ?? 0;
        const rollDelta = shortestAngleDelta(startRoll, this.endView.roll ?? 0) + this.options.rollTurns * 360;
        const roll = CesiumMath.toRadians(startRoll + rollDelta * progress);
        const startHeading = this.startView.heading ?? 0;
        const startPitch = this.startView.pitch ?? 0;
        const endPitch = this.endView.pitch ?? 0;
        const interpolatedHeading = CesiumMath.toRadians(
            startHeading + shortestAngleDelta(startHeading, this.endView.heading ?? 0) * progress
        );
        const interpolatedPitch = CesiumMath.toRadians(startPitch + (endPitch - startPitch) * progress);

        if (this.options.orientation === 'pose') {
            return { heading: interpolatedHeading, pitch: interpolatedPitch, roll };
        }

        if (Cartesian3.distance(position, target) < 1) {
            // 相机与注视点重合时方向无定义，退化为插值姿态，避免 NaN 污染相机。
            return { heading: interpolatedHeading, pitch: interpolatedPitch, roll };
        }

        const frame = Transforms.eastNorthUpToFixedFrame(position, Ellipsoid.WGS84, new Matrix4());
        const inverse = Matrix4.inverseTransformation(frame, new Matrix4());
        const direction = Cartesian3.normalize(
            Cartesian3.subtract(target, position, new Cartesian3()),
            new Cartesian3()
        );
        const local = Matrix4.multiplyByPointAsVector(inverse, direction, new Cartesian3());
        return {
            heading: Math.atan2(local.x, local.y),
            pitch: Math.asin(CesiumMath.clamp(local.z, -1, 1)),
            roll
        };
    }
}
