import * as Cesium from 'cesium';

export interface DraggablePointerCoordinate {
    longitude: number;
    latitude: number;
    height: number;
}

export interface DraggablePointerState {
    anchor: DraggablePointerCoordinate;
    point: DraggablePointerCoordinate;
    bearing: number;
    distance: number;
}

export interface DraggablePointerOptions {
    anchor?: DraggablePointerCoordinate;
    bearing?: number;
    /** 标杆长度（米），默认 80000。 */
    length?: number;
    label?: string;
    /** 标杆线颜色；也可使用 color 作为简写。 */
    lineColor?: string | Cesium.Color;
    color?: string | Cesium.Color;
    /** 标杆线宽（像素），默认 1。 */
    lineWidth?: number;
    /** 线条柔化光晕强度（0-1），用于降低细线锯齿，默认 0.08。 */
    lineGlowPower?: number;
    /** 是否显示锚点和端点，默认 false。线条和文字仍可拖动。 */
    showPoint?: boolean;
    pointColor?: string | Cesium.Color;
    /** 标注文字颜色。 */
    labelColor?: string | Cesium.Color;
    /** 标注背景颜色，默认深色（默认透明度为 0，不填充）。 */
    labelBackgroundColor?: string | Cesium.Color;
    /** 标注背景透明度（0-1），默认 0。 */
    labelBackgroundOpacity?: number;
    /** 标注文字描边颜色和宽度。 */
    labelBorderColor?: string | Cesium.Color;
    labelBorderWidth?: number;
    /** 标注相对端点的屏幕偏移（像素），默认向右 16px。 */
    labelOffset?: { x: number; y: number };
    /** 标注垂直对齐方式，默认 TOP，使文本框从端点右侧向下展开。 */
    labelVerticalOrigin?: Cesium.VerticalOrigin;
    /** 标注水平对齐方式，默认 LEFT，使文本框从端点右侧开始展开。 */
    labelHorizontalOrigin?: Cesium.HorizontalOrigin;
}

type ChangeHandler = (state: DraggablePointerState) => void;

/**
 * Cesium 标杆交互图层：固定锚点，拖动线条/端点即可在地球表面 360° 调整方位和长度。
 * 线、端点和标注均由三个实体组成，拖动时只更新 Cartesian3 引用并合并渲染请求。
 */
export class WmcsDraggablePointer {
    private readonly viewer: Cesium.Viewer;
    private readonly handler: Cesium.ScreenSpaceEventHandler;
    private readonly anchor: Cesium.Cartesian3;
    private readonly point = new Cesium.Cartesian3();
    private readonly linePositions: Cesium.Cartesian3[];
    private readonly anchorCoordinate: DraggablePointerCoordinate;
    private length: number;
    private labelPrefix?: string;
    private showPoint: boolean;
    private lineColor: Cesium.Color;
    private pointColor: Cesium.Color;
    private labelColor: Cesium.Color;
    private labelBackgroundColor: Cesium.Color;
    private labelBorderColor: Cesium.Color;
    private lineWidth: number;
    private lineGlowPower: number;
    private labelBorderWidth: number;
    private labelOffset: Cesium.Cartesian2;
    private labelVerticalOrigin: Cesium.VerticalOrigin;
    private labelHorizontalOrigin: Cesium.HorizontalOrigin;
    private readonly onChange?: ChangeHandler;
    private readonly pointEntity: Cesium.Entity;
    private readonly lineEntity: Cesium.Entity;
    private readonly labelBorderEntity: Cesium.Entity;
    private readonly labelEntity: Cesium.Entity;
    private readonly domLabelElement?: HTMLDivElement;
    private readonly postRenderListener?: () => void;
    private bearing: number;
    private dragging = false;
    private renderQueued = false;
    private moveQueued = false;
    private readonly pendingPosition = new Cesium.Cartesian2();
    private cameraState: { rotate: boolean; translate: boolean; zoom: boolean; tilt: boolean; look: boolean } | null = null;

    constructor(viewer: Cesium.Viewer, options: DraggablePointerOptions = {}, onChange?: ChangeHandler) {
        this.viewer = viewer;
        this.onChange = onChange;
        const anchorCoordinate = options.anchor ?? this.resolveViewCenter();
        this.anchorCoordinate = { ...anchorCoordinate };
        this.anchor = Cesium.Cartesian3.fromDegrees(
            anchorCoordinate.longitude,
            anchorCoordinate.latitude,
            anchorCoordinate.height
        );
        this.length = clampLength(options.length ?? 80000);
        this.bearing = normalizeBearing(options.bearing ?? 45);
        this.labelPrefix = options.label?.trim() || undefined;
        this.showPoint = options.showPoint ?? false;
        this.lineColor = resolveColor(options.lineColor ?? options.color, '#ffffff');
        this.pointColor = resolveColor(options.pointColor, '#28d7ff');
        this.labelColor = resolveColor(options.labelColor, '#ffffff');
        this.labelBackgroundColor = resolveColor(options.labelBackgroundColor, '#17212b')
            .withAlpha(clamp01(options.labelBackgroundOpacity ?? 0));
        this.labelBorderColor = resolveColor(options.labelBorderColor, '#ffffff');
        this.lineWidth = Math.max(1, options.lineWidth ?? 1);
        this.lineGlowPower = clamp01(options.lineGlowPower ?? 0.08);
        this.labelBorderWidth = Math.max(0, options.labelBorderWidth ?? 1);
        this.labelOffset = new Cesium.Cartesian2(options.labelOffset?.x ?? 16, options.labelOffset?.y ?? 0);
        this.labelVerticalOrigin = options.labelVerticalOrigin ?? Cesium.VerticalOrigin.TOP;
        this.labelHorizontalOrigin = options.labelHorizontalOrigin ?? Cesium.HorizontalOrigin.LEFT;
        this.updatePoint();
        this.linePositions = [this.anchor, this.point];

        this.pointEntity = viewer.entities.add({
            id: `wmcs-draggable-pointer-point-${Cesium.createGuid()}`,
            position: this.anchor,
            point: {
                pixelSize: 11,
                show: this.showPoint,
                color: this.pointColor,
                outlineColor: Cesium.Color.WHITE,
                outlineWidth: 2,
                disableDepthTestDistance: Number.POSITIVE_INFINITY
            }
        });
        this.lineEntity = viewer.entities.add({
            id: `wmcs-draggable-pointer-line-${Cesium.createGuid()}`,
            polyline: {
                positions: new Cesium.CallbackProperty(() => this.linePositions, false),
                width: this.lineWidth,
                material: this.createLineMaterial(),
                clampToGround: true
            }
        });
        // Cesium 的 Label.outlineColor 只描边文字，不能描边背景框。
        // 外层标签只绘制边框色背景，内层标签再绘制实际文字和背景色。
        this.labelBorderEntity = viewer.entities.add({
            id: `wmcs-draggable-pointer-label-border-${Cesium.createGuid()}`,
            position: new Cesium.CallbackPositionProperty(() => this.point, false),
            label: {
                show: false,
                text: this.formatLabel(),
                font: 'bold 13px sans-serif',
                // 使用边框色填充外层文字，内层标签会覆盖文字本身，只留下四周边框。
                fillColor: this.labelBorderColor,
                outlineColor: Cesium.Color.TRANSPARENT,
                outlineWidth: 0,
                showBackground: true,
                backgroundColor: this.labelBorderColor,
                backgroundPadding: this.getBorderPadding(),
                pixelOffset: this.labelOffset,
                verticalOrigin: this.labelVerticalOrigin,
                horizontalOrigin: this.labelHorizontalOrigin,
                disableDepthTestDistance: Number.POSITIVE_INFINITY
            }
        });
        this.labelEntity = viewer.entities.add({
            id: `wmcs-draggable-pointer-handle-${Cesium.createGuid()}`,
            position: new Cesium.CallbackPositionProperty(
                () => this.point,
                false
            ),
            point: {
                show: this.showPoint,
                pixelSize: 14,
                color: this.lineColor,
                outlineColor: Cesium.Color.WHITE,
                outlineWidth: 2,
                disableDepthTestDistance: Number.POSITIVE_INFINITY
            },
            label: {
                show: false,
                text: this.formatLabel(),
                font: 'bold 13px sans-serif',
                fillColor: this.labelColor,
                outlineColor: this.labelBorderColor,
                outlineWidth: this.labelBorderWidth,
                showBackground: true,
                backgroundColor: this.labelBackgroundColor,
                backgroundPadding: new Cesium.Cartesian2(8, 5),
                pixelOffset: this.labelOffset,
                verticalOrigin: this.labelVerticalOrigin,
                horizontalOrigin: this.labelHorizontalOrigin,
                disableDepthTestDistance: Number.POSITIVE_INFINITY
            }
        });

        // Cesium Label 不支持“背景透明但保留矩形四边框”，使用 DOM 叠加层实现该样式。
        if (typeof document !== 'undefined') {
            const element = document.createElement('div');
            element.className = 'wmcs-draggable-pointer-label';
            element.textContent = this.formatLabel();
            const container = viewer.container as HTMLElement;
            // DOM 标签使用容器坐标定位，避免 viewer 本身未设置定位上下文时漂移。
            if (getComputedStyle(container).position === 'static') container.style.position = 'relative';
            Object.assign(element.style, {
                position: 'absolute',
                zIndex: '1001',
                pointerEvents: 'none',
                whiteSpace: 'pre-line',
                boxSizing: 'border-box',
                transform: this.getDomLabelTransform(),
                color: this.toCssColor(this.labelColor),
                backgroundColor: this.toCssColor(this.labelBackgroundColor),
                border: `${this.labelBorderWidth}px solid ${this.toCssColor(this.labelBorderColor)}`,
                padding: '5px 8px',
                font: 'bold 13px sans-serif',
                lineHeight: '1.35'
            });
            container.appendChild(element);
            this.domLabelElement = element;
            this.postRenderListener = () => this.updateDomLabelPosition();
            viewer.scene.postRender.addEventListener(this.postRenderListener);
            this.updateDomLabelPosition();
        }

        this.handler = new Cesium.ScreenSpaceEventHandler(viewer.scene.canvas);
        this.handler.setInputAction(
            (event: Cesium.ScreenSpaceEventHandler.PositionedEvent) => this.startDrag(event.position),
            Cesium.ScreenSpaceEventType.LEFT_DOWN
        );
        this.handler.setInputAction(
            (event: Cesium.ScreenSpaceEventHandler.MotionEvent) => this.moveDrag(event.endPosition),
            Cesium.ScreenSpaceEventType.MOUSE_MOVE
        );
        this.handler.setInputAction(() => this.endDrag(), Cesium.ScreenSpaceEventType.LEFT_UP);
        this.queueRender();
    }

    getState(): DraggablePointerState {
        return {
            anchor: { ...this.anchorCoordinate },
            point: this.cartesianToCoordinate(this.point),
            bearing: this.bearing,
            distance: this.length
        };
    }

    /**
     * 运行时更新标杆样式。只修改已有实体属性，不销毁/重建实体，适合面板实时调参。
     * anchor 暂不支持运行时修改；需要更换锚点时请重新创建实例。
     */
    updateOptions(options: Partial<DraggablePointerOptions>): void {
        if (typeof options.length === 'number' && Number.isFinite(options.length)) {
            this.length = clampLength(options.length);
            this.updatePoint();
        }
        if (typeof options.bearing === 'number' && Number.isFinite(options.bearing)) {
            this.bearing = normalizeBearing(options.bearing);
            this.updatePoint();
        }
        if (options.label !== undefined) this.labelPrefix = options.label.trim() || undefined;
        if (options.showPoint !== undefined) this.showPoint = options.showPoint;
        if (options.lineColor !== undefined || options.color !== undefined) {
            this.lineColor = resolveColor(options.lineColor ?? options.color, '#ffffff');
        }
        if (options.pointColor !== undefined) this.pointColor = resolveColor(options.pointColor, '#28d7ff');
        if (options.labelColor !== undefined) this.labelColor = resolveColor(options.labelColor, '#ffffff');
        if (options.labelBackgroundColor !== undefined) {
            this.labelBackgroundColor = resolveColor(options.labelBackgroundColor, '#17212b')
                .withAlpha(this.labelBackgroundColor.alpha);
        }
        if (options.labelBackgroundOpacity !== undefined) {
            this.labelBackgroundColor = this.labelBackgroundColor.withAlpha(clamp01(options.labelBackgroundOpacity));
        }
        if (options.labelBorderColor !== undefined) this.labelBorderColor = resolveColor(options.labelBorderColor, '#ffffff');
        if (typeof options.lineWidth === 'number' && Number.isFinite(options.lineWidth)) {
            this.lineWidth = Math.max(1, options.lineWidth);
        }
        if (typeof options.lineGlowPower === 'number' && Number.isFinite(options.lineGlowPower)) {
            this.lineGlowPower = clamp01(options.lineGlowPower);
        }
        if (typeof options.labelBorderWidth === 'number' && Number.isFinite(options.labelBorderWidth)) {
            this.labelBorderWidth = Math.max(0, options.labelBorderWidth);
        }
        if (options.labelOffset) {
            this.labelOffset = new Cesium.Cartesian2(
                Number.isFinite(options.labelOffset.x) ? options.labelOffset.x : this.labelOffset.x,
                Number.isFinite(options.labelOffset.y) ? options.labelOffset.y : this.labelOffset.y
            );
        }
        if (options.labelVerticalOrigin !== undefined) {
            this.labelVerticalOrigin = options.labelVerticalOrigin;
        }
        if (options.labelHorizontalOrigin !== undefined) {
            this.labelHorizontalOrigin = options.labelHorizontalOrigin;
        }
        this.applyStyles();
        this.queueRender();
    }

    clear(): void {
        this.endDrag();
        this.viewer.entities.remove(this.pointEntity);
        this.viewer.entities.remove(this.lineEntity);
        this.viewer.entities.remove(this.labelBorderEntity);
        this.viewer.entities.remove(this.labelEntity);
        this.removeDomLabel();
        this.queueRender();
    }

    destroy(): void {
        this.endDrag();
        this.handler.destroy();
        this.viewer.entities.remove(this.pointEntity);
        this.viewer.entities.remove(this.lineEntity);
        this.viewer.entities.remove(this.labelBorderEntity);
        this.viewer.entities.remove(this.labelEntity);
        this.removeDomLabel();
    }

    private resolveViewCenter(): DraggablePointerCoordinate {
        const canvas = this.viewer.scene.canvas;
        const center = new Cesium.Cartesian2(canvas.clientWidth / 2, canvas.clientHeight / 2);
        const cartesian = this.viewer.camera.pickEllipsoid(center, this.viewer.scene.globe?.ellipsoid);
        if (cartesian) return this.cartesianToCoordinate(cartesian);
        const cartographic = this.viewer.camera.positionCartographic;
        return {
            longitude: Cesium.Math.toDegrees(cartographic.longitude),
            latitude: Cesium.Math.toDegrees(cartographic.latitude),
            height: 0
        };
    }

    private updatePoint(): void {
        const lat1 = Cesium.Math.toRadians(this.anchorCoordinate.latitude);
        const lon1 = Cesium.Math.toRadians(this.anchorCoordinate.longitude);
        const bearing = Cesium.Math.toRadians(this.bearing);
        const angularDistance = this.length / 6378137;
        const lat2 = Math.asin(
            Math.sin(lat1) * Math.cos(angularDistance)
            + Math.cos(lat1) * Math.sin(angularDistance) * Math.cos(bearing)
        );
        const lon2 = lon1 + Math.atan2(
            Math.sin(bearing) * Math.sin(angularDistance) * Math.cos(lat1),
            Math.cos(angularDistance) - Math.sin(lat1) * Math.sin(lat2)
        );
        Cesium.Cartesian3.clone(Cesium.Cartesian3.fromRadians(lon2, lat2, this.anchorCoordinate.height), this.point);
    }

    private startDrag(position: Cesium.Cartesian2): void {
        const picked = this.viewer.scene.pick(position) as { id?: unknown } | undefined;
        const pickedPointer = !!picked && (
            picked.id === this.labelEntity
            || picked.id === this.labelBorderEntity
            || picked.id === this.lineEntity
        );
        // 贴地 Polyline 在部分 Cesium/WebGL 组合下不会被 scene.pick 返回，
        // 使用投影后的屏幕线段做兜底命中，保证点击线条仍可调整方向和长度。
        if (!pickedPointer && !this.isNearPointer(position)) return;
        this.dragging = true;
        const controller = this.viewer.scene.screenSpaceCameraController;
        this.cameraState = {
            rotate: controller.enableRotate,
            translate: controller.enableTranslate,
            zoom: controller.enableZoom,
            tilt: controller.enableTilt,
            look: controller.enableLook
        };
        controller.enableRotate = false;
        controller.enableTranslate = false;
        controller.enableZoom = false;
        controller.enableTilt = false;
        controller.enableLook = false;
    }

    private isNearPointer(position: Cesium.Cartesian2): boolean {
        const anchorPosition = this.projectToCanvas(this.anchor);
        const pointPosition = this.projectToCanvas(this.point);
        if (!anchorPosition || !pointPosition) return false;
        return distanceToSegmentSquared(
            position.x,
            position.y,
            anchorPosition.x,
            anchorPosition.y,
            pointPosition.x,
            pointPosition.y
        ) <= 24 * 24;
    }

    private projectToCanvas(position: Cesium.Cartesian3): Cesium.Cartesian2 | undefined {
        const scene = this.viewer.scene as Cesium.Scene & {
            cartesianToCanvasCoordinates?: (
                position: Cesium.Cartesian3,
                result?: Cesium.Cartesian2
            ) => Cesium.Cartesian2 | undefined;
        };
        const canvasPosition = scene.cartesianToCanvasCoordinates?.(position);
        if (canvasPosition) return canvasPosition;
        const transforms = Cesium.SceneTransforms as unknown as {
            worldToWindowCoordinates?: (
                scene: Cesium.Scene,
                position: Cesium.Cartesian3,
                result?: Cesium.Cartesian2
            ) => Cesium.Cartesian2 | undefined;
            wgs84ToWindowCoordinates?: (
                scene: Cesium.Scene,
                position: Cesium.Cartesian3,
                result?: Cesium.Cartesian2
            ) => Cesium.Cartesian2 | undefined;
        };
        return transforms.worldToWindowCoordinates?.(this.viewer.scene, position)
            ?? transforms.wgs84ToWindowCoordinates?.(this.viewer.scene, position);
    }

    private moveDrag(position: Cesium.Cartesian2): void {
        if (!this.dragging) return;
        Cesium.Cartesian2.clone(position, this.pendingPosition);
        if (this.moveQueued) return;
        this.moveQueued = true;
        const update = () => {
            this.moveQueued = false;
            if (this.dragging) this.applyDragPosition(this.pendingPosition);
        };
        if (typeof requestAnimationFrame === 'function') requestAnimationFrame(update);
        else update();
    }

    /** 鼠标事件可能远高于刷新率，只在下一帧处理最后一次位置。 */
    private applyDragPosition(position: Cesium.Cartesian2): void {
        const cartesian = this.viewer.camera.pickEllipsoid(position, this.viewer.scene.globe?.ellipsoid);
        if (!cartesian) return;
        const coordinate = this.cartesianToCoordinate(cartesian);
        const anchor = this.anchorCoordinate;
        const lat1 = Cesium.Math.toRadians(anchor.latitude);
        const lat2 = Cesium.Math.toRadians(coordinate.latitude);
        const dLon = normalizeRadians(Cesium.Math.toRadians(coordinate.longitude - anchor.longitude));
        const y = Math.sin(dLon) * Math.cos(lat2);
        const x = Math.cos(lat1) * Math.sin(lat2)
            - Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLon);
        this.bearing = normalizeBearing(Cesium.Math.toDegrees(Math.atan2(y, x)));
        this.length = clampLength(haversineDistanceMeters(lat1, lat2, dLon));
        this.updatePoint();
        const label = this.labelEntity.label;
        if (label) label.text = new Cesium.ConstantProperty(this.formatLabel());
        const borderLabel = this.labelBorderEntity.label;
        if (borderLabel) borderLabel.text = new Cesium.ConstantProperty(this.formatLabel());
        this.updateDomLabelText();
        this.onChange?.(this.getState());
        this.queueRender();
    }

    private endDrag(): void {
        if (!this.dragging) return;
        this.dragging = false;
        if (this.cameraState) {
            const controller = this.viewer.scene.screenSpaceCameraController;
            controller.enableRotate = this.cameraState.rotate;
            controller.enableTranslate = this.cameraState.translate;
            controller.enableZoom = this.cameraState.zoom;
            controller.enableTilt = this.cameraState.tilt;
            controller.enableLook = this.cameraState.look;
            this.cameraState = null;
        }
    }

    private formatLabel(): string {
        const metric = `${this.bearing.toFixed(1)}° / ${(this.length / 1000).toFixed(1)} km`;
        // 保留文案中的换行符，Cesium Label 会按多行文本计算背景框尺寸。
        return this.labelPrefix ? `${this.labelPrefix} ${metric}` : metric;
    }

    private applyStyles(): void {
        if (this.pointEntity.point) {
            this.pointEntity.point.show = new Cesium.ConstantProperty(this.showPoint);
            this.pointEntity.point.color = new Cesium.ConstantProperty(this.pointColor);
        }
        if (this.lineEntity.polyline) {
            this.lineEntity.polyline.width = new Cesium.ConstantProperty(this.lineWidth);
            this.lineEntity.polyline.material = this.createLineMaterial();
        }
        if (this.labelEntity.point) {
            this.labelEntity.point.show = new Cesium.ConstantProperty(this.showPoint);
            this.labelEntity.point.color = new Cesium.ConstantProperty(this.lineColor);
        }
        if (this.labelEntity.label) {
            this.labelEntity.label.show = new Cesium.ConstantProperty(false);
            this.labelEntity.label.text = new Cesium.ConstantProperty(this.formatLabel());
            this.labelEntity.label.fillColor = new Cesium.ConstantProperty(this.labelColor);
            this.labelEntity.label.outlineColor = new Cesium.ConstantProperty(this.labelBorderColor);
            this.labelEntity.label.outlineWidth = new Cesium.ConstantProperty(this.labelBorderWidth);
            this.labelEntity.label.backgroundColor = new Cesium.ConstantProperty(this.labelBackgroundColor);
            this.labelEntity.label.pixelOffset = new Cesium.ConstantProperty(this.labelOffset);
            this.labelEntity.label.verticalOrigin = new Cesium.ConstantProperty(this.labelVerticalOrigin);
            this.labelEntity.label.horizontalOrigin = new Cesium.ConstantProperty(this.labelHorizontalOrigin);
        }
        if (this.labelBorderEntity.label) {
            this.labelBorderEntity.label.show = new Cesium.ConstantProperty(false);
            this.labelBorderEntity.label.text = new Cesium.ConstantProperty(this.formatLabel());
            this.labelBorderEntity.label.fillColor = new Cesium.ConstantProperty(this.labelBorderColor);
            this.labelBorderEntity.label.backgroundColor = new Cesium.ConstantProperty(this.labelBorderColor);
            this.labelBorderEntity.label.backgroundPadding = new Cesium.ConstantProperty(this.getBorderPadding());
            this.labelBorderEntity.label.pixelOffset = new Cesium.ConstantProperty(this.labelOffset);
            this.labelBorderEntity.label.verticalOrigin = new Cesium.ConstantProperty(this.labelVerticalOrigin);
            this.labelBorderEntity.label.horizontalOrigin = new Cesium.ConstantProperty(this.labelHorizontalOrigin);
        }
        this.updateDomLabelStyles();
    }

    private getBorderPadding(): Cesium.Cartesian2 {
        return new Cesium.Cartesian2(8 + this.labelBorderWidth, 5 + this.labelBorderWidth);
    }

    private updateDomLabelText(): void {
        if (this.domLabelElement) this.domLabelElement.textContent = this.formatLabel();
    }

    private updateDomLabelStyles(): void {
        const element = this.domLabelElement;
        if (!element) return;
        element.style.color = this.toCssColor(this.labelColor);
        // alpha=0 必须显式使用 transparent，避免浏览器/Cesium 颜色转换差异造成残留填充。
        element.style.backgroundColor = this.toCssColor(this.labelBackgroundColor);
        element.style.border = `${this.labelBorderWidth}px solid ${this.toCssColor(this.labelBorderColor)}`;
        element.style.transform = this.getDomLabelTransform();
        element.style.display = this.shouldShowDomLabel() ? 'block' : 'none';
        this.updateDomLabelText();
    }

    private updateDomLabelPosition(): void {
        const element = this.domLabelElement;
        if (!element || this.viewer.isDestroyed()) return;
        const sceneTransforms = Cesium.SceneTransforms as unknown as {
            worldToWindowCoordinates?: (scene: Cesium.Scene, position: Cesium.Cartesian3, result?: Cesium.Cartesian2) => Cesium.Cartesian2 | undefined;
            wgs84ToWindowCoordinates?: (scene: Cesium.Scene, position: Cesium.Cartesian3, result?: Cesium.Cartesian2) => Cesium.Cartesian2 | undefined;
        };
        const windowPosition = sceneTransforms.worldToWindowCoordinates?.(this.viewer.scene, this.point)
            ?? sceneTransforms.wgs84ToWindowCoordinates?.(this.viewer.scene, this.point);
        if (!windowPosition) {
            element.style.display = 'none';
            return;
        }
        const canvasRect = this.viewer.scene.canvas.getBoundingClientRect();
        const containerRect = (this.viewer.container as HTMLElement).getBoundingClientRect();
        element.style.left = `${windowPosition.x + canvasRect.left - containerRect.left}px`;
        element.style.top = `${windowPosition.y + canvasRect.top - containerRect.top}px`;
        element.style.display = this.shouldShowDomLabel() ? 'block' : 'none';
    }

    private shouldShowDomLabel(): boolean {
        return this.labelPrefix !== undefined || this.labelBackgroundColor.alpha > 0 || this.labelBorderWidth > 0;
    }

    private toCssColor(color: Cesium.Color): string {
        return color.alpha <= 0 ? 'transparent' : color.toCssColorString();
    }

    private getDomLabelTransform(): string {
        const horizontal = this.labelHorizontalOrigin === Cesium.HorizontalOrigin.RIGHT
            ? '-100%'
            : this.labelHorizontalOrigin === Cesium.HorizontalOrigin.CENTER ? '-50%' : '0';
        const vertical = this.labelVerticalOrigin === Cesium.VerticalOrigin.BOTTOM
            ? '-100%'
            : this.labelVerticalOrigin === Cesium.VerticalOrigin.CENTER ? '-50%' : '0';
        return `translate(${this.labelOffset.x}px, ${this.labelOffset.y}px) translate(${horizontal}, ${vertical})`;
    }

    private removeDomLabel(): void {
        if (this.postRenderListener) {
            this.viewer.scene.postRender.removeEventListener(this.postRenderListener);
        }
        this.domLabelElement?.remove();
    }

    private createLineMaterial(): Cesium.PolylineGlowMaterialProperty {
        return new Cesium.PolylineGlowMaterialProperty({
            color: this.lineColor,
            glowPower: this.lineGlowPower,
            taperPower: 1
        });
    }

    private cartesianToCoordinate(position: Cesium.Cartesian3): DraggablePointerCoordinate {
        const cartographic = Cesium.Cartographic.fromCartesian(position);
        return {
            longitude: Cesium.Math.toDegrees(cartographic.longitude),
            latitude: Cesium.Math.toDegrees(cartographic.latitude),
            height: cartographic.height
        };
    }

    private queueRender(): void {
        if (this.renderQueued) return;
        this.renderQueued = true;
        const flush = () => {
            this.renderQueued = false;
            if (!this.viewer.isDestroyed()) this.viewer.scene.requestRender();
        };
        if (typeof requestAnimationFrame === 'function') requestAnimationFrame(flush);
        else flush();
    }
}

function normalizeBearing(value: number): number {
    const normalized = value % 360;
    return normalized < 0 ? normalized + 360 : normalized;
}

function normalizeRadians(value: number): number {
    const normalized = (value + Math.PI) % (Math.PI * 2);
    return (normalized < 0 ? normalized + Math.PI * 2 : normalized) - Math.PI;
}

function resolveColor(value: string | Cesium.Color | undefined, fallback: string): Cesium.Color {
    if (value instanceof Cesium.Color) {
        return Cesium.Color.clone(value, new Cesium.Color());
    }
    if (typeof value === 'string') {
        if (value.trim().toLowerCase() === 'transparent') {
            return Cesium.Color.TRANSPARENT.clone();
        }
        try {
            return Cesium.Color.fromCssColorString(value);
        } catch {
            // 非法颜色回退到默认值，避免初始化阶段中断整个 Viewer。
        }
    }
    return Cesium.Color.fromCssColorString(fallback);
}

function clamp01(value: number): number {
    return Math.min(1, Math.max(0, Number.isFinite(value) ? value : 0.9));
}

function clampLength(value: number): number {
    return Math.min(20_000_000, Math.max(1, Number.isFinite(value) ? value : 1));
}

function haversineDistanceMeters(latitude1: number, latitude2: number, deltaLongitude: number): number {
    const deltaLatitude = latitude2 - latitude1;
    const sinLatitude = Math.sin(deltaLatitude / 2);
    const sinLongitude = Math.sin(deltaLongitude / 2);
    const a = sinLatitude * sinLatitude
        + Math.cos(latitude1) * Math.cos(latitude2) * sinLongitude * sinLongitude;
    return 2 * 6_378_137 * Math.atan2(Math.sqrt(a), Math.sqrt(Math.max(0, 1 - a)));
}

function distanceToSegmentSquared(
    pointX: number,
    pointY: number,
    startX: number,
    startY: number,
    endX: number,
    endY: number
): number {
    const segmentX = endX - startX;
    const segmentY = endY - startY;
    const pointOffsetX = pointX - startX;
    const pointOffsetY = pointY - startY;
    const lengthSquared = segmentX * segmentX + segmentY * segmentY;
    const ratio = lengthSquared > 0
        ? Math.min(1, Math.max(0, (pointOffsetX * segmentX + pointOffsetY * segmentY) / lengthSquared))
        : 0;
    const closestX = startX + segmentX * ratio;
    const closestY = startY + segmentY * ratio;
    const deltaX = pointX - closestX;
    const deltaY = pointY - closestY;
    return deltaX * deltaX + deltaY * deltaY;
}
