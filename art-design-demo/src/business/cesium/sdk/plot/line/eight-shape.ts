// @ts-nocheck
import Base from '../base';
import type { PolygonStyle } from '../interface';
import { Cartesian3 } from 'cesium';

/** WGS84 经纬度坐标，height 单位为米。 */
export interface EightShapeCoordinate {
  longitude: number;
  latitude: number;
  height: number;
}

/** 八字的四个有序顶点：A -> B -> C -> D。 */
export interface EightShapePoints {
  A: EightShapeCoordinate;
  B: EightShapeCoordinate;
  C: EightShapeCoordinate;
  D: EightShapeCoordinate;
}

const EARTH_RADIUS = 6378137;
const DEFAULT_LONG_SIDE_METERS = 200_000;
const DEFAULT_SHORT_SIDE_METERS = 50_000;
// 默认主轴沿经度方向，保证单击生成的八字及外围矩形不发生整体倾斜。
const DEFAULT_BEARING_DEGREES = 0;
const MIN_AXIS_METERS = 0.01;

/**
 * 八字图形：单次点击生成标准八字，D 为派生点。
 *
 * 默认构型中 AD 垂直于 AC（夹角 90°）；令 D 为向量 C-B 关于轴 AC 的镜像，可同时得到：
 *   |AB| = |CD|，|AD| = |BC|。
 * 只有 A/B/C 是自由控制点，D 始终由约束公式重算，避免编辑后破坏比例。
 */
export default class EightShape extends Base {
  points: Cartesian3[] = [];
  minPointsForShape = 3;
  private labelEntities: any[] = [];
  private longDistanceLabelEntity: any;
  private shortDistanceLabelEntity: any;
  private boundingBoxEntity: any;
  private boundingBoxHandles: any[] = [];
  private boundingBoxRotationHandle: any;
  private boundingBoxRotation = 0;
  private auxiliaryVisible = false;
  private directionEntity: any;
  private readonly editablePointCount = 4;

  constructor(cesium: any, viewer: any, style?: PolygonStyle) {
    super(cesium, viewer, style);
    this.cesium = cesium;
    this.setState('drawing');
    this.onDoubleClick();
  }

  getType(): 'polygon' | 'line' {
    return 'polygon';
  }

  /** 编辑态显示外围辅助信息，静态态仅保留八字本体。 */
  setState(state: any): void {
    super.setState(state);
    this.auxiliaryVisible = state === 'edit';
    this.syncAuxiliaryVisibility();
  }

  private syncAuxiliaryVisibility(): void {
    if (this.boundingBoxEntity) this.boundingBoxEntity.show = this.auxiliaryVisible;
    for (const entity of this.labelEntities) entity.show = this.auxiliaryVisible;
    if (this.longDistanceLabelEntity) this.longDistanceLabelEntity.show = this.auxiliaryVisible;
    if (this.shortDistanceLabelEntity) this.shortDistanceLabelEntity.show = this.auxiliaryVisible;
    if (this.directionEntity) this.directionEntity.show = this.auxiliaryVisible;
    for (const entity of this.boundingBoxHandles) entity.show = this.auxiliaryVisible;
    if (this.boundingBoxRotationHandle) this.boundingBoxRotationHandle.show = this.auxiliaryVisible;
  }

  addPoint(cartesian: Cartesian3): void {
    if (this.points.length > 0) return;
    // 单击即完成：落点作为图形中心，默认长边 200km、短边 50km。
    this.eventDispatcher.dispatchEvent('drawStart');
    this.points = this.createDefaultPoints(cartesian);
    this.setGeometryPoints(this.createGraphic(this.points));
    this.drawPolygon();
    this.updateAnnotations();
    this.finishDrawing();
  }

  /** 单击已完成绘制，鼠标移动仅保留接口兼容，不再生成临时预览。 */
  updateMovingPoint(cartesian: Cartesian3): void {
    if (this.points.length === 0) this.setGeometryPoints([cartesian]);
  }

  /** 拖动任意控制点，实时重算派生点，保证两组对边长度约束恒成立。 */
  updateDraggingPoint(cartesian: Cartesian3, index: number): void {
    if (index >= this.editablePointCount) return;
    this.points[index] = cartesian;
    this.points = index === 3
      ? this.normalizePointsFromDraggedD(this.points)
      : this.normalizePoints(this.points);
    this.setGeometryPoints(this.createGraphic(this.points));
    this.drawPolygon();
    this.syncControlPoints();
    this.syncBoundingBoxHandles();
    this.updateAnnotations();
  }

  /** 计算八字边界。传入两点时返回临时基准线，三点以上返回闭合四边形。 */
  createGraphic(positions: Cartesian3[]): Cartesian3[] {
    if (positions.length < 3) return positions;
    const normalized = this.normalizePoints(positions);
    return [normalized[0], normalized[1], normalized[2], normalized[3]];
  }

  /** 根据中心点生成默认 200km × 50km 八字，再用约束算法校正地表距离。 */
  private createDefaultPoints(center: Cartesian3): Cartesian3[] {
    const origin = this.cesium.Cartographic.fromCartesian(center);
    const lon = this.cesium.Math.toDegrees(origin.longitude);
    const lat = this.cesium.Math.toDegrees(origin.latitude);
    const halfShort = DEFAULT_SHORT_SIDE_METERS / 2;
    // AB 是八字斜边，AC 是其水平投影；由勾股关系构造 AD ⟂ AC 的标准平面构型。
    const axisLength = Math.sqrt(DEFAULT_LONG_SIDE_METERS ** 2 - DEFAULT_SHORT_SIDE_METERS ** 2);
    const halfAxis = axisLength / 2;
    const rotation = this.getDefaultAxisRotation(center);
    const cos = Math.cos(rotation);
    const sin = Math.sin(rotation);
    const fromLocal = (x: number, y: number): Cartesian3 => {
      const east = x * cos - y * sin;
      const north = x * sin + y * cos;
      const latitude = lat + north / EARTH_RADIUS * 180 / Math.PI;
      const longitude = lon + east / (EARTH_RADIUS * Math.max(Math.cos(origin.latitude), 1e-8)) * 180 / Math.PI;
      return this.cesium.Cartesian3.fromDegrees(longitude, latitude, origin.height);
    };
    const a = fromLocal(-halfAxis, -halfShort);
    const b = fromLocal(halfAxis, halfShort);
    const c = fromLocal(halfAxis, -halfShort);
    return this.normalizePoints([a, b, c]);
  }

  /**
   * 计算默认主轴方向：优先使用当前相机的屏幕水平轴在地面的投影。
   *
   * 固定经纬度东西向在相机发生航向/俯视变化后会产生明显视觉倾斜，
   * 因此将 camera.right 投影到点击点的切平面，使新建图形在当前视角下保持正向。
   */
  private getDefaultAxisRotation(center: Cartesian3): number {
    const fallback = this.cesium.Math.toRadians(DEFAULT_BEARING_DEGREES);
    const cameraRight = this.viewer?.camera?.right;
    const transforms = this.cesium.Transforms;
    const cartesian3 = this.cesium.Cartesian3;
    if (!cameraRight || !transforms?.eastNorthUpToFixedFrame) return fallback;

    try {
      const frame = transforms.eastNorthUpToFixedFrame(center);
      const basis = this.cesium.Matrix4.getMatrix3(frame, new this.cesium.Matrix3());
      const east = this.cesium.Matrix3.getColumn(basis, 0, new cartesian3());
      const north = this.cesium.Matrix3.getColumn(basis, 1, new cartesian3());
      const up = this.cesium.Matrix3.getColumn(basis, 2, new cartesian3());
      const tangentRight = cartesian3.subtract(
        cameraRight,
        cartesian3.multiplyByScalar(up, cartesian3.dot(cameraRight, up), new cartesian3()),
        new cartesian3()
      );
      const tangentLengthSquared = cartesian3.magnitudeSquared(tangentRight);
      if (!Number.isFinite(tangentLengthSquared) || tangentLengthSquared < MIN_AXIS_METERS ** 2) {
        return fallback;
      }
      cartesian3.normalize(tangentRight, tangentRight);
      return Math.atan2(cartesian3.dot(tangentRight, north), cartesian3.dot(tangentRight, east));
    } catch {
      // 相机尚未完成初始化时退回稳定的经纬度东西向。
      return fallback;
    }
  }

  /** 将导入点规范为 A/B/C + 约束派生 D。 */
  normalizePoints(positions: Cartesian3[]): Cartesian3[] {
    if (positions.length < 3) return positions.slice();
    const a = positions[0];
    const b = positions[1];
    const c = positions[2];
    const cartographic = this.cesium.Cartographic.fromCartesian(a);
    const lon0 = this.cesium.Math.toDegrees(cartographic.longitude);
    const lat0 = this.cesium.Math.toDegrees(cartographic.latitude);
    const h0 = cartographic.height;
    const toLocal = (point: Cartesian3): [number, number] => {
      const p = this.cesium.Cartographic.fromCartesian(point);
      const cosLat = Math.max(Math.cos(cartographic.latitude), 1e-8);
      return [
        (this.cesium.Math.toDegrees(p.longitude) - lon0) * Math.PI / 180 * EARTH_RADIUS * cosLat,
        (this.cesium.Math.toDegrees(p.latitude) - lat0) * Math.PI / 180 * EARTH_RADIUS
      ];
    };
    const fromLocal = ([x, y]: [number, number]): Cartesian3 => this.cesium.Cartesian3.fromDegrees(
      lon0 + x / (EARTH_RADIUS * Math.max(Math.cos(cartographic.latitude), 1e-8)) * 180 / Math.PI,
      lat0 + y / EARTH_RADIUS * 180 / Math.PI,
      h0
    );
    const [bx, by] = toLocal(b);
    const [cx, cy] = toLocal(c);
    const axisLength = Math.hypot(cx, cy);
    if (axisLength < MIN_AXIS_METERS) {
      // A、C 近似重合时没有唯一镜像解，保留平行四边形退化结果，避免 NaN。
      return [a, b, c, fromLocal([cx - bx, cy - by])];
    }
    const ux = cx / axisLength;
    const uy = cy / axisLength;
    const dx = cx - bx;
    const dy = cy - by;
    const projection = dx * ux + dy * uy;
    // D = reflect(C - B, AC)，即另一个满足两圆半径约束的交点。
    let dLocal: [number, number] = [2 * projection * ux - dx, 2 * projection * uy - dy];
    // 线性经纬度投影只是一阶近似。用两元 Newton 修正把 D 拉回椭球面，
    // 使 Cesium Cartesian3 距离也满足约束，而不是只在投影平面内相等。
    const targetAd = this.cesium.Cartesian3.distance(b, c);
    const targetCd = this.cesium.Cartesian3.distance(a, b);
    const distanceError = (local: [number, number]): [number, number] => {
      const d = fromLocal(local);
      return [
        this.cesium.Cartesian3.distance(a, d) - targetAd,
        this.cesium.Cartesian3.distance(c, d) - targetCd
      ];
    };
    for (let iteration = 0; iteration < 8; iteration++) {
      const error = distanceError(dLocal);
      if (Math.max(Math.abs(error[0]), Math.abs(error[1])) < 0.01) break;
      const epsilon = Math.max(0.1, axisLength * 1e-5);
      const xError = distanceError([dLocal[0] + epsilon, dLocal[1]]);
      const yError = distanceError([dLocal[0], dLocal[1] + epsilon]);
      const j11 = (xError[0] - error[0]) / epsilon;
      const j21 = (xError[1] - error[1]) / epsilon;
      const j12 = (yError[0] - error[0]) / epsilon;
      const j22 = (yError[1] - error[1]) / epsilon;
      const determinant = j11 * j22 - j12 * j21;
      if (Math.abs(determinant) < 1e-8) break;
      dLocal = [
        dLocal[0] - (j22 * error[0] - j12 * error[1]) / determinant,
        dLocal[1] - (-j21 * error[0] + j11 * error[1]) / determinant
      ];
    }
    return [a, b, c, fromLocal(dLocal)];
  }

  /** 从四个点直接渲染（历史数据导入/工厂创建）。 */
  setPointsAndRender(positions: Cartesian3[], editable = false): void {
    this.boundingBoxRotation = 0;
    this.points = this.normalizePoints(positions);
    this.setGeometryPoints(this.createGraphic(this.points));
    this.drawPolygon();
    if (this.lineEntity) this.viewer.entities.remove(this.lineEntity);
    this.entityId = this.polygonEntity?.id ?? '';
    this.setState(editable ? 'edit' : 'static');
    if (editable) {
      this.addControlPoints();
      this.draggable();
    }
    this.updateAnnotations();
  }

  /** 八字本体使用红色实线，外围另绘红色虚线包围矩形。 */
  drawPolygon(): void {
    super.drawPolygon();
    const style = this.style as PolygonStyle;
    if (this.outlineEntity?.polyline) {
      // 使用 ColorMaterialProperty 保留 Base.animateOpacity 所需的 material.color 接口。
      this.outlineEntity.polyline.material = new this.cesium.ColorMaterialProperty(
        this.cesium.Color.RED
      );
    }
    if (!this.boundingBoxEntity) {
      this.boundingBoxEntity = this.viewer.entities.add({
        show: this.auxiliaryVisible,
        polyline: {
          positions: new this.cesium.CallbackProperty(() => this.buildBoundingBoxPositions(), false),
          width: Math.max(1, (style.outlineWidth ?? 2) - 0.5),
          material: style.outlineMaterial,
          clampToGround: false
        }
      });
    }
  }

  /** 根据当前旋转角度生成带少量留白的闭合外围矩形。 */
  private buildBoundingBoxPositions(): Cartesian3[] {
    if (this.points.length < 4) return [];
    const frame = this.getBoundingBoxFrame();
    const corners = [
      [-frame.halfWidth, -frame.halfHeight],
      [frame.halfWidth, -frame.halfHeight],
      [frame.halfWidth, frame.halfHeight],
      [-frame.halfWidth, frame.halfHeight],
      [-frame.halfWidth, -frame.halfHeight]
    ];
    return corners.map(([x, y]) => frame.fromFrame(x, y));
  }

  /**
   * 以八字中心建立局部东/北坐标系，并按当前旋转角度计算矩形尺寸。
   * 局部米制坐标可以避免直接用经纬度缩放时出现明显的东西向比例误差。
   */
  private getBoundingBoxFrame(): any {
    const center = this.centerOfPoints();
    const origin = this.cesium.Cartographic.fromCartesian(center);
    const longitude = this.cesium.Math.toDegrees(origin.longitude);
    const latitude = this.cesium.Math.toDegrees(origin.latitude);
    const cosLatitude = Math.max(Math.cos(origin.latitude), 1e-8);
    const toLocal = (point: Cartesian3): [number, number] => {
      const value = this.cesium.Cartographic.fromCartesian(point);
      return [
        (this.cesium.Math.toDegrees(value.longitude) - longitude) * Math.PI / 180 * EARTH_RADIUS * cosLatitude,
        (this.cesium.Math.toDegrees(value.latitude) - latitude) * Math.PI / 180 * EARTH_RADIUS
      ];
    };
    const fromLocal = ([east, north]: [number, number]): Cartesian3 => this.cesium.Cartesian3.fromDegrees(
      longitude + east / (EARTH_RADIUS * cosLatitude) * 180 / Math.PI,
      latitude + north / EARTH_RADIUS * 180 / Math.PI,
      origin.height
    );
    const cos = Math.cos(this.boundingBoxRotation);
    const sin = Math.sin(this.boundingBoxRotation);
    const projected = this.points.map(toLocal).map(([east, north]) => [
      east * cos + north * sin,
      -east * sin + north * cos
    ] as [number, number]);
    const xs = projected.map(([x]) => x);
    const ys = projected.map(([, y]) => y);
    const spanX = Math.max(Math.max(...xs) - Math.min(...xs), MIN_AXIS_METERS);
    const spanY = Math.max(Math.max(...ys) - Math.min(...ys), MIN_AXIS_METERS);
    const halfWidth = spanX / 2 + Math.max(spanX * 0.05, 200);
    const halfHeight = spanY / 2 + Math.max(spanY * 0.05, 200);
    const centerX = (Math.max(...xs) + Math.min(...xs)) / 2;
    const centerY = (Math.max(...ys) + Math.min(...ys)) / 2;
    return {
      toLocal,
      fromLocal,
      centerLocal: [centerX, centerY] as [number, number],
      halfWidth,
      halfHeight,
      project: ([east, north]: [number, number]): [number, number] => [
        east * cos + north * sin,
        -east * sin + north * cos
      ],
      fromFrame: (x: number, y: number): Cartesian3 => {
        const east = centerX + x * cos - y * sin;
        const north = centerY + x * sin + y * cos;
        return fromLocal([east, north]);
      }
    };
  }

  /** 旋转控制点位于矩形顶部外侧，并随矩形方向同步移动。 */
  private getBoundingBoxRotationHandlePosition(): Cartesian3 {
    const frame = this.getBoundingBoxFrame();
    const offset = Math.max(frame.halfHeight * 0.45, 20_000);
    return frame.fromFrame(0, frame.halfHeight + offset);
  }

  /** 为 A/B/C/D 创建编辑点；拖动任意一点都会同步求解另一点。 */
  addControlPoints(): void {
    this.removeControlPoints();
    const points = this.points.slice(0, this.editablePointCount);
    this.controlPoints = points.map((position, index) => {
      const entity = this.viewer.entities.add({
        show: this.auxiliaryVisible,
        position,
        point: {
          pixelSize: 10,
          heightReference: this.cesium.HeightReference.CLAMP_TO_GROUND,
          color: index === 0 ? this.cesium.Color.RED : this.cesium.Color.ORANGE
        }
      });
      entity._eightShapePointIndex = index;
      return entity;
    });
    this.addBoundingBoxHandles();
    let dragging = false;
    let dragged: any;
    let start: any;
    const cameraController = this.viewer.scene.screenSpaceCameraController;
    this.controlPointsEventHandler = new this.cesium.ScreenSpaceEventHandler(this.viewer.canvas);
    this.controlPointsEventHandler.setInputAction((event: any) => {
      // 角点与矩形虚线可能落在同一像素，先按屏幕距离命中拉伸手柄，再回退到 Cesium pick。
      const picked = this.viewer.scene.pick(event.position)?.id;
      const rotationHandle = this.pickBoundingBoxRotationHandle(event.position);
      const resizeHandle = this.pickBoundingBoxHandle(event.position);
      const target = rotationHandle ?? resizeHandle ?? picked;
      if (!target || (!this.controlPoints.includes(target)
        && !this.boundingBoxHandles.includes(target)
        && target !== this.boundingBoxRotationHandle)) return;
      dragging = true;
      dragged = target;
      start = this.cesium.Cartesian3.clone(target.position.getValue(this.cesium.JulianDate.now()));
      cameraController.enableRotate = false;
    }, this.cesium.ScreenSpaceEventType.LEFT_DOWN);
    this.controlPointsEventHandler.setInputAction((event: any) => {
      if (!dragging || !dragged) return;
      const cartesian = this.pixelToCartesian(event.endPosition);
      if (!cartesian) return;
      dragged.position.setValue(cartesian);
      if (dragged === this.boundingBoxRotationHandle) {
        this.rotateFromBoundingHandle(cartesian);
      } else if (this.boundingBoxHandles.includes(dragged)) {
        this.resizeFromBoundingHandle(cartesian, dragged._boundingBoxHandleIndex);
      } else {
        this.updateDraggingPoint(cartesian, dragged._eightShapePointIndex);
      }
    }, this.cesium.ScreenSpaceEventType.MOUSE_MOVE);
    this.controlPointsEventHandler.setInputAction(() => {
      if (dragging && dragged && !this.cesium.Cartesian3.equals(start, dragged.position.getValue(this.cesium.JulianDate.now()))) {
        this.eventDispatcher.dispatchEvent('drawUpdate', dragged.position.getValue(this.cesium.JulianDate.now()));
      }
      dragging = false;
      dragged = undefined;
      cameraController.enableRotate = true;
    }, this.cesium.ScreenSpaceEventType.LEFT_UP);
  }

  removeControlPoints(): void {
    for (const entity of this.controlPoints ?? []) this.viewer.entities.remove(entity);
    for (const entity of this.boundingBoxHandles) this.viewer.entities.remove(entity);
    if (this.boundingBoxRotationHandle) this.viewer.entities.remove(this.boundingBoxRotationHandle);
    this.controlPoints = [];
    this.boundingBoxHandles = [];
    this.boundingBoxRotationHandle = undefined;
    if (this.controlPointsEventHandler && !this.controlPointsEventHandler.isDestroyed?.()) {
      this.controlPointsEventHandler.destroy();
    }
    this.controlPointsEventHandler = undefined;
  }

  /** 创建外围矩形四角拉伸手柄（西南、东南、东北、西北）。 */
  private addBoundingBoxHandles(): void {
    const positions = this.buildBoundingBoxPositions();
    if (positions.length < 4) return;
    this.boundingBoxHandles = positions.slice(0, 4).map((position, index) => {
    const entity = this.viewer.entities.add({
        show: this.auxiliaryVisible,
        position,
        point: {
          // 拉伸手柄需要明显大于线宽，避免矩形虚线抢占拾取事件。
          pixelSize: 12,
          heightReference: this.cesium.HeightReference.CLAMP_TO_GROUND,
          color: this.cesium.Color.CYAN,
          outlineColor: this.cesium.Color.WHITE,
          outlineWidth: 2,
          disableDepthTestDistance: Number.POSITIVE_INFINITY
        }
      });
      entity._boundingBoxHandleIndex = index;
      entity._eightShapeBoundingHandle = true;
      return entity;
    });
    this.boundingBoxRotationHandle = this.viewer.entities.add({
      show: this.auxiliaryVisible,
      position: this.getBoundingBoxRotationHandlePosition(),
      point: {
        pixelSize: 16,
        heightReference: this.cesium.HeightReference.CLAMP_TO_GROUND,
        color: this.cesium.Color.YELLOW,
        outlineColor: this.cesium.Color.WHITE,
        outlineWidth: 2,
        disableDepthTestDistance: Number.POSITIVE_INFINITY
      }
    });
    this.boundingBoxRotationHandle._eightShapeRotationHandle = true;
  }

  /**
   * 按屏幕距离识别最近的矩形角点，解决虚线/面实体遮挡角点拾取的问题。
   * 该判断只在编辑态的控制点事件中使用，不会影响普通 Cesium 拾取。
   */
  private pickBoundingBoxRotationHandle(screenPosition: { x: number; y: number }): any | undefined {
    if (!this.boundingBoxRotationHandle) return undefined;
    const project = this.cesium.SceneTransforms?.wgs84ToWindowCoordinates;
    const canvasProject = this.viewer.scene.cartesianToCanvasCoordinates?.bind(this.viewer.scene);
    if (!project && !canvasProject) return undefined;
    const position = this.boundingBoxRotationHandle.position?.getValue(this.cesium.JulianDate.now());
    if (!position) return undefined;
    const windowPosition = canvasProject?.(position, new this.cesium.Cartesian2())
      ?? project?.(this.viewer.scene, position, new this.cesium.Cartesian2());
    if (!windowPosition) return undefined;
    return Math.hypot(windowPosition.x - screenPosition.x, windowPosition.y - screenPosition.y) <= 28
      ? this.boundingBoxRotationHandle
      : undefined;
  }

  private pickBoundingBoxHandle(screenPosition: { x: number; y: number }): any | undefined {
    const project = this.cesium.SceneTransforms?.wgs84ToWindowCoordinates;
    const canvasProject = this.viewer.scene.cartesianToCanvasCoordinates?.bind(this.viewer.scene);
    if (!project && !canvasProject) return undefined;
    let nearest: any;
    let nearestDistance = 28;
    for (const handle of this.boundingBoxHandles) {
      const position = handle.position?.getValue(this.cesium.JulianDate.now());
      if (!position) continue;
      const windowPosition = canvasProject?.(position, new this.cesium.Cartesian2())
        ?? project?.(this.viewer.scene, position, new this.cesium.Cartesian2());
      if (!windowPosition) continue;
      const distance = Math.hypot(windowPosition.x - screenPosition.x, windowPosition.y - screenPosition.y);
      if (distance <= nearestDistance) {
        nearest = handle;
        nearestDistance = distance;
      }
    }
    return nearest;
  }

  /** 控制点或整图移动后，刷新外围矩形四角手柄位置。 */
  private syncBoundingBoxHandles(): void {
    const positions = this.buildBoundingBoxPositions();
    positions.slice(0, 4).forEach((position, index) => {
      this.boundingBoxHandles[index]?.position?.setValue(position, this.cesium.JulianDate.now());
    });
    this.boundingBoxRotationHandle?.position?.setValue(
      this.getBoundingBoxRotationHandlePosition(),
      this.cesium.JulianDate.now()
    );
  }

  /**
   * 拖动矩形角点进行拉伸，并将同一缩放变换应用到内部八字。
   * 角点索引：0 西南、1 东南、2 东北、3 西北。
   */
  private resizeFromBoundingHandle(cartesian: Cartesian3, handleIndex: number): void {
    if (this.points.length < 4 || handleIndex < 0 || handleIndex > 3) return;
    const frame = this.getBoundingBoxFrame();
    const pointer = frame.project(frame.toLocal(cartesian));
    let minX = -frame.halfWidth;
    let maxX = frame.halfWidth;
    let minY = -frame.halfHeight;
    let maxY = frame.halfHeight;
    if (handleIndex === 0 || handleIndex === 3) minX = pointer[0] - frame.centerLocal[0];
    if (handleIndex === 1 || handleIndex === 2) maxX = pointer[0] - frame.centerLocal[0];
    if (handleIndex === 0 || handleIndex === 1) minY = pointer[1] - frame.centerLocal[1];
    if (handleIndex === 2 || handleIndex === 3) maxY = pointer[1] - frame.centerLocal[1];

    // 防止拖过对角锚点导致缩放翻转；保持最小可见尺寸。
    const minSpan = 20;
    if (maxX - minX < minSpan) {
      if (handleIndex === 0 || handleIndex === 3) minX = maxX - minSpan;
      else maxX = minX + minSpan;
    }
    if (maxY - minY < minSpan) {
      if (handleIndex === 0 || handleIndex === 1) minY = maxY - minSpan;
      else maxY = minY + minSpan;
    }

    const oldMinX = -frame.halfWidth;
    const oldMaxX = frame.halfWidth;
    const oldMinY = -frame.halfHeight;
    const oldMaxY = frame.halfHeight;
    const transformed = this.points.slice(0, 4).map((point) => {
      const projected = frame.project(frame.toLocal(point));
      const x = (projected[0] - frame.centerLocal[0] - oldMinX) / (oldMaxX - oldMinX);
      const y = (projected[1] - frame.centerLocal[1] - oldMinY) / (oldMaxY - oldMinY);
      return frame.fromFrame(
        minX + x * (maxX - minX),
        minY + y * (maxY - minY)
      );
    });
    this.points = this.normalizePoints(transformed);
    this.setGeometryPoints(this.createGraphic(this.points));
    this.drawPolygon();
    this.syncControlPoints();
    this.syncBoundingBoxHandles();
    this.updateAnnotations();
  }

  /** 拖动矩形顶部旋转点，令矩形和内部八字绕中心同步旋转。 */
  rotateByDegrees(degrees: number): void {
    if (!Number.isFinite(degrees) || this.points.length < 4) return;
    this.rotateByRadians(this.cesium.Math.toRadians(degrees));
  }

  private rotateByRadians(delta: number): void {
    if (this.points.length < 4) return;
    const frame = this.getBoundingBoxFrame();
    const cos = Math.cos(delta);
    const sin = Math.sin(delta);
    const transformed = this.points.slice(0, 4).map((point) => {
      const [x, y] = frame.toLocal(point);
      const dx = x - frame.centerLocal[0];
      const dy = y - frame.centerLocal[1];
      return frame.fromLocal([
        frame.centerLocal[0] + dx * cos - dy * sin,
        frame.centerLocal[1] + dx * sin + dy * cos
      ]);
    });
    this.boundingBoxRotation += delta;
    this.points = this.normalizePoints(transformed);
    this.setGeometryPoints(this.createGraphic(this.points));
    this.drawPolygon();
    this.syncControlPoints();
    this.syncBoundingBoxHandles();
    this.updateAnnotations();
    this.eventDispatcher.dispatchEvent('drawUpdate', this.points);
  }

  private rotateFromBoundingHandle(cartesian: Cartesian3): void {
    if (this.points.length < 4) return;
    const frame = this.getBoundingBoxFrame();
    const pointer = frame.project(frame.toLocal(cartesian));
    const centerX = frame.centerLocal[0];
    const centerY = frame.centerLocal[1];
    const pointerAngle = Math.atan2(pointer[1] - centerY, pointer[0] - centerX);
    const nextRotation = pointerAngle - Math.PI / 2;
    this.rotateByRadians(nextRotation - this.boundingBoxRotation);
  }

  /** 拖动 D 时，根据两个圆的交点反算 C，保持 AB=CD、AD=BC。 */
  private normalizePointsFromDraggedD(positions: Cartesian3[]): Cartesian3[] {
    if (positions.length < 4) return this.normalizePoints(positions);
    const [a, b, previousC, d] = positions;
    const origin = this.cesium.Cartographic.fromCartesian(a);
    const lon0 = this.cesium.Math.toDegrees(origin.longitude);
    const lat0 = this.cesium.Math.toDegrees(origin.latitude);
    const height = origin.height;
    const cosLat = Math.max(Math.cos(origin.latitude), 1e-8);
    const toLocal = (point: Cartesian3): [number, number] => {
      const p = this.cesium.Cartographic.fromCartesian(point);
      return [
        (this.cesium.Math.toDegrees(p.longitude) - lon0) * Math.PI / 180 * EARTH_RADIUS * cosLat,
        (this.cesium.Math.toDegrees(p.latitude) - lat0) * Math.PI / 180 * EARTH_RADIUS
      ];
    };
    const fromLocal = ([x, y]: [number, number]): Cartesian3 => this.cesium.Cartesian3.fromDegrees(
      lon0 + x / (EARTH_RADIUS * cosLat) * 180 / Math.PI,
      lat0 + y / EARTH_RADIUS * 180 / Math.PI,
      height
    );
    const bLocal = toLocal(b);
    const dLocal = toLocal(d);
    const previousCLocal = toLocal(previousC);
    const radiusCd = this.cesium.Cartesian3.distance(a, b);
    const radiusBc = this.cesium.Cartesian3.distance(a, d);
    const centerDx = bLocal[0] - dLocal[0];
    const centerDy = bLocal[1] - dLocal[1];
    const centerDistance = Math.hypot(centerDx, centerDy);
    if (centerDistance < MIN_AXIS_METERS) return positions;

    // 圆交点无解时，将 D 限制到可行环带边界，避免拖动后破坏等边约束。
    const minCenterDistance = Math.abs(radiusCd - radiusBc);
    const maxCenterDistance = radiusCd + radiusBc;
    const feasibleDistance = Math.min(Math.max(centerDistance, minCenterDistance), maxCenterDistance);
    const scale = feasibleDistance / centerDistance;
    const feasibleD: [number, number] = [
      bLocal[0] - centerDx * scale,
      bLocal[1] - centerDy * scale
    ];
    const dx = feasibleD[0] - bLocal[0];
    const dy = feasibleD[1] - bLocal[1];
    const distance = Math.hypot(dx, dy);
    const along = (radiusCd ** 2 - radiusBc ** 2 + distance ** 2) / (2 * distance);
    const heightSquared = Math.max(0, radiusCd ** 2 - along ** 2);
    const base: [number, number] = [
      feasibleD[0] + along * (bLocal[0] - feasibleD[0]) / distance,
      feasibleD[1] + along * (bLocal[1] - feasibleD[1]) / distance
    ];
    const perpendicular: [number, number] = [-dy / distance, dx / distance];
    const offset = Math.sqrt(heightSquared);
    const candidateA: [number, number] = [
      base[0] + perpendicular[0] * offset,
      base[1] + perpendicular[1] * offset
    ];
    const candidateB: [number, number] = [
      base[0] - perpendicular[0] * offset,
      base[1] - perpendicular[1] * offset
    ];
    const squaredDistanceToPrevious = (candidate: [number, number]) =>
      (candidate[0] - previousCLocal[0]) ** 2 + (candidate[1] - previousCLocal[1]) ** 2;
    let cLocal = squaredDistanceToPrevious(candidateA) <= squaredDistanceToPrevious(candidateB)
      ? candidateA
      : candidateB;

    // 使用实际 Cesium Cartesian 距离做少量 Newton 修正，消除经纬度局部投影误差。
    const distanceError = (local: [number, number]): [number, number] => {
      const c = fromLocal(local);
      return [
        this.cesium.Cartesian3.distance(c, d) - radiusCd,
        this.cesium.Cartesian3.distance(c, b) - radiusBc
      ];
    };
    for (let iteration = 0; iteration < 8; iteration++) {
      const error = distanceError(cLocal);
      if (Math.max(Math.abs(error[0]), Math.abs(error[1])) < 0.01) break;
      const epsilon = Math.max(0.1, centerDistance * 1e-5);
      const xError = distanceError([cLocal[0] + epsilon, cLocal[1]]);
      const yError = distanceError([cLocal[0], cLocal[1] + epsilon]);
      const j11 = (xError[0] - error[0]) / epsilon;
      const j21 = (xError[1] - error[1]) / epsilon;
      const j12 = (yError[0] - error[0]) / epsilon;
      const j22 = (yError[1] - error[1]) / epsilon;
      const determinant = j11 * j22 - j12 * j21;
      if (Math.abs(determinant) < 1e-8) break;
      cLocal = [
        cLocal[0] - (j22 * error[0] - j12 * error[1]) / determinant,
        cLocal[1] - (-j21 * error[0] + j11 * error[1]) / determinant
      ];
    }
    return [a, b, fromLocal(cLocal), fromLocal(feasibleD)];
  }

  /** 派生点重算后同步四个控制点实体的位置。 */
  private syncControlPoints(): void {
    const now = this.cesium.JulianDate.now();
    this.controlPoints?.forEach((entity: any, index: number) => {
      if (this.points[index]) entity.position?.setValue(this.points[index], now);
    });
  }

  /** 整体平移后同步外围矩形拉伸手柄。 */
  onShapeDragged(_translation: Cartesian3): void {
    this.syncBoundingBoxHandles();
  }

  /** 标签和方向线使用 CallbackProperty，拖动时无需重建实体。 */
  private updateAnnotations(): void {
    if (this.points.length < 4) return;
    if (!this.labelEntities.length) {
      const offsets = [
        new this.cesium.Cartesian2(-14, 12),
        new this.cesium.Cartesian2(14, -12),
        new this.cesium.Cartesian2(14, 12),
        new this.cesium.Cartesian2(-14, -12)
      ];
      this.labelEntities = ['A', 'B', 'C', 'D'].map((text, index) => this.viewer.entities.add({
        show: this.auxiliaryVisible,
        position: new this.cesium.CallbackProperty(() => this.points[index], false),
        label: {
          text,
          font: 'bold 14px sans-serif',
          fillColor: this.cesium.Color.WHITE,
          outlineColor: this.cesium.Color.BLACK,
          outlineWidth: 3,
          style: this.cesium.LabelStyle.FILL_AND_OUTLINE,
          pixelOffset: offsets[index],
          disableDepthTestDistance: Number.POSITIVE_INFINITY,
          heightReference: this.cesium.HeightReference.CLAMP_TO_GROUND
        }
      }));
    }
    if (!this.directionEntity) {
      this.directionEntity = this.viewer.entities.add({
        show: this.auxiliaryVisible,
        position: new this.cesium.CallbackProperty(() => this.midpoint(this.points[0], this.points[1]), false),
        polyline: {
          positions: new this.cesium.CallbackProperty(() => [this.points[0], this.points[1]], false),
          width: 4,
          material: this.cesium.PolylineArrowMaterialProperty
            ? new this.cesium.PolylineArrowMaterialProperty(this.cesium.Color.CYAN)
            : this.cesium.Color.CYAN,
          clampToGround: true
        }
      });
    }
    if (!this.longDistanceLabelEntity) {
      this.longDistanceLabelEntity = this.viewer.entities.add({
        show: this.auxiliaryVisible,
        // 长边标注放在外围矩形顶部虚线外侧。
        position: new this.cesium.CallbackProperty(() => this.boundingBoxTopCenter(), false),
        label: {
          text: new this.cesium.CallbackProperty(() => `${this.edgeDistanceKm(0, 1)} km`, false),
          font: '11px sans-serif',
          fillColor: this.cesium.Color.WHITE,
          outlineColor: this.cesium.Color.BLACK,
          outlineWidth: 2,
          style: this.cesium.LabelStyle.FILL_AND_OUTLINE,
          pixelOffset: new this.cesium.Cartesian2(0, -18),
          disableDepthTestDistance: Number.POSITIVE_INFINITY,
          heightReference: this.cesium.HeightReference.CLAMP_TO_GROUND
        }
      });
    }
    if (!this.shortDistanceLabelEntity) {
      this.shortDistanceLabelEntity = this.viewer.entities.add({
        show: this.auxiliaryVisible,
        // 短边标注放在外围矩形右侧虚线外，与长边标注分开显示。
        position: new this.cesium.CallbackProperty(() => this.boundingBoxRightCenter(), false),
        label: {
          text: new this.cesium.CallbackProperty(() => `${this.edgeDistanceKm(0, 3)} km`, false),
          font: '11px sans-serif',
          fillColor: this.cesium.Color.WHITE,
          outlineColor: this.cesium.Color.BLACK,
          outlineWidth: 2,
          style: this.cesium.LabelStyle.FILL_AND_OUTLINE,
          pixelOffset: new this.cesium.Cartesian2(18, 0),
          horizontalOrigin: this.cesium.HorizontalOrigin.LEFT,
          verticalOrigin: this.cesium.VerticalOrigin.CENTER,
          disableDepthTestDistance: Number.POSITIVE_INFINITY,
          heightReference: this.cesium.HeightReference.CLAMP_TO_GROUND
        }
      });
    }
  }

  /** 实时计算边长，保留一位小数并统一输出 km。 */
  private edgeDistanceKm(start: number, end: number): string {
    const distance = this.cesium.Cartesian3.distance(this.points[start], this.points[end]);
    return (distance / 1000).toFixed(1);
  }

  private centerOfPoints(): Cartesian3 {
    const center = new this.cesium.Cartesian3();
    for (const point of this.points) this.cesium.Cartesian3.add(center, point, center);
    return this.cesium.Cartesian3.divideByScalar(center, this.points.length, center);
  }

  /** 计算外围矩形顶部虚线的中点，用于放置实时距离标签。 */
  private boundingBoxTopCenter(): Cartesian3 {
    const positions = this.buildBoundingBoxPositions();
    if (positions.length < 4) return this.centerOfPoints();
    return this.cesium.Cartesian3.midpoint(positions[2], positions[3], new this.cesium.Cartesian3());
  }

  /** 计算外围矩形右侧虚线的中点，用于放置短边距离标签。 */
  private boundingBoxRightCenter(): Cartesian3 {
    const positions = this.buildBoundingBoxPositions();
    if (positions.length < 4) return this.centerOfPoints();
    return this.cesium.Cartesian3.midpoint(positions[1], positions[2], new this.cesium.Cartesian3());
  }

  private midpoint(a: Cartesian3, b: Cartesian3): Cartesian3 {
    return this.cesium.Cartesian3.midpoint(a, b, new this.cesium.Cartesian3());
  }

  remove(): void {
    super.remove();
    for (const entity of this.labelEntities) this.viewer.entities.remove(entity);
    if (this.longDistanceLabelEntity) this.viewer.entities.remove(this.longDistanceLabelEntity);
    if (this.shortDistanceLabelEntity) this.viewer.entities.remove(this.shortDistanceLabelEntity);
    if (this.directionEntity) this.viewer.entities.remove(this.directionEntity);
    if (this.boundingBoxEntity) this.viewer.entities.remove(this.boundingBoxEntity);
    if (this.boundingBoxRotationHandle) this.viewer.entities.remove(this.boundingBoxRotationHandle);
    this.labelEntities = [];
    this.longDistanceLabelEntity = undefined;
    this.shortDistanceLabelEntity = undefined;
    this.directionEntity = undefined;
    this.boundingBoxEntity = undefined;
    this.boundingBoxRotationHandle = undefined;
    this.boundingBoxRotation = 0;
  }

  /** 外围矩形与八字本体保持一致的显示动画生命周期。 */
  showWithAnimation(duration: number = 2000, delay: number = 0, callback?: () => void): void {
    if (this.boundingBoxEntity) {
      if (duration === 0) {
        this.boundingBoxEntity.show = this.auxiliaryVisible;
      } else {
        setTimeout(() => {
          if (this.boundingBoxEntity) this.boundingBoxEntity.show = this.auxiliaryVisible;
        }, delay);
      }
    }
    super.showWithAnimation(duration, delay, callback);
  }

  /** 外围矩形在本体淡出完成后隐藏，避免虚线框单独残留。 */
  hideWithAnimation(duration: number = 2000, delay: number = 0, callback?: () => void): void {
    if (this.boundingBoxEntity) {
      if (duration === 0) {
        this.boundingBoxEntity.show = false;
      } else {
        setTimeout(() => {
          if (this.boundingBoxEntity) this.boundingBoxEntity.show = false;
        }, delay + duration);
      }
    }
    super.hideWithAnimation(duration, delay, callback);
  }

  containsEntity(id: string): boolean {
    return super.containsEntity(id)
      || this.labelEntities.some((entity) => entity.id === id)
      || this.directionEntity?.id === id
      || this.boundingBoxEntity?.id === id
      || this.boundingBoxRotationHandle?.id === id;
  }

  /** 外围矩形既是渲染辅助实体，也可作为整图平移的编辑入口。 */
  isEntityForEditing(id: string, activeEntity?: any): boolean {
    return super.isEntityForEditing(id, activeEntity) || this.boundingBoxEntity?.id === id;
  }

  /** 平移逻辑识别八字本体和外围矩形实体。 */
  isCurrentEntity(id: string): boolean {
    return super.isCurrentEntity(id) || this.boundingBoxEntity?.id === id;
  }

  getPoints(): Cartesian3[] {
    return this.points;
  }
}

/** 八字经纬度导出记录。 */
export interface EightShapeExport {
  points: EightShapePoints;
}

/**
 * 八字工厂：统一创建、导入、移除和导出多个八字实例。
 * PlotDrawer 负责通用标绘时可直接使用 EightShape；独立业务场景可使用本工厂。
 */
export class EightShapeFactory {
  readonly shapes = new Set<EightShape>();
  readonly style: PolygonStyle;

  constructor(readonly cesium: any, readonly viewer: any, style?: PolygonStyle) {
    this.style = style ?? {
      // 默认不填充八字内部面，避免遮挡地图；调用方仍可通过 style.material 自定义填充。
      material: new cesium.Color(0, 0, 0, 0),
      outlineMaterial: new cesium.PolylineDashMaterialProperty({
        color: new cesium.Color(1, 0, 0, 1),
        dashLength: 16
      }),
      outlineWidth: 2
    };
  }

  create(): EightShape {
    const shape = new EightShape(this.cesium, this.viewer, this.style);
    this.shapes.add(shape);
    return shape;
  }

  createFromPoints(points: Array<{ longitude: number; latitude: number; height?: number }>): EightShape {
    if (points.length < 3) {
      throw new RangeError('EightShape requires at least A, B and C points');
    }
    const shape = this.create();
    const cartesians = points.map((point) => this.cesium.Cartesian3.fromDegrees(point.longitude, point.latitude, point.height ?? 0));
    shape.setPointsAndRender(cartesians);
    return shape;
  }

  remove(shape: EightShape): void {
    if (!this.shapes.delete(shape)) return;
    shape.remove();
  }

  clear(): void {
    for (const shape of this.shapes) shape.remove();
    this.shapes.clear();
  }

  exportCoordinates(): EightShapeExport[] {
    return Array.from(this.shapes)
      .filter((shape) => shape.points.length >= 4)
      .map((shape) => ({ points: this.toCoordinates(shape.points) }));
  }

  private toCoordinates(points: Cartesian3[]): EightShapePoints {
    const values = points.slice(0, 4).map((point) => {
      const c = this.cesium.Cartographic.fromCartesian(point);
      return {
        longitude: this.cesium.Math.toDegrees(c.longitude),
        latitude: this.cesium.Math.toDegrees(c.latitude),
        height: c.height
      };
    });
    return { A: values[0], B: values[1], C: values[2], D: values[3] };
  }
}

export { EightShape as EightCharacter };
