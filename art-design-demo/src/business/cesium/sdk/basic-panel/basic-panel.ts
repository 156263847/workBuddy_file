import {
    Cartesian2,
    Cartesian3,
    Cartographic,
    DistanceDisplayCondition,
    HorizontalOrigin,
    NearFarScalar,
    SceneTransforms,
    VerticalOrigin,
    Viewer,
    createGuid
} from 'cesium';

/** 面板绑定的 WGS84 坐标。 */
export interface BasicPanelCoordinate {
    longitude: number;
    latitude: number;
    height?: number;
}

export type BasicPanelPosition = BasicPanelCoordinate | readonly [number, number, number?];
export interface BasicPanelOffset { x: number; y: number; }
export interface BasicPanelDistanceRange { near: number; far: number; }
export interface BasicPanelScaleRange { near: number; nearValue: number; far: number; farValue: number; }
export type BasicPanelHighlightEvent = 'hover' | 'click';
export interface BasicPanelHighlightOptions { className: string; event?: BasicPanelHighlightEvent; }
export type BasicPanelConnectorAttach =
    | 'auto'
    | 'top-left'
    | 'top'
    | 'top-right'
    | 'right'
    | 'bottom-right'
    | 'bottom'
    | 'bottom-left'
    | 'left';
export type BasicPanelConnectorLineStyle = 'solid' | 'dashed' | 'dotted';

export interface BasicPanelAnchorPointOptions {
    show?: boolean;
    size?: number;
    color?: string;
    outlineColor?: string;
    outlineWidth?: number;
}

export interface BasicPanelConnectorOptions {
    show?: boolean;
    color?: string;
    width?: number;
    lineStyle?: BasicPanelConnectorLineStyle;
    /** auto 连接到面板最近边界，其余值固定连接到指定边或角。 */
    attach?: BasicPanelConnectorAttach;
    anchorPoint?: BasicPanelAnchorPointOptions;
}

export type BasicPanelEventType = 'click' | 'pointerenter' | 'pointerleave' | 'render';

export interface BasicPanelEvent {
    type: BasicPanelEventType;
    panel: BasicPanel;
    layer: BasicPanelLayer;
    originalEvent?: MouseEvent | PointerEvent;
}

export type BasicPanelEventHandler = (event: BasicPanelEvent) => void;

export interface BasicPanelOptions {
    id?: string;
    position: BasicPanelPosition;
    /** 仅应传入可信 HTML；SDK 不对业务模板做清洗或改写。 */
    html: string;
    className?: string;
    attributes?: Record<string, unknown>;
    show?: boolean;
    offset?: Partial<BasicPanelOffset>;
    horizontalOrigin?: HorizontalOrigin;
    verticalOrigin?: VerticalOrigin;
    distanceDisplayCondition?: DistanceDisplayCondition | BasicPanelDistanceRange;
    scaleByDistance?: NearFarScalar | BasicPanelScaleRange;
    clampToGround?: boolean;
    hideBehindGlobe?: boolean;
    pointerEvents?: boolean;
    zIndex?: number;
    highlight?: BasicPanelHighlightOptions;
    /** 从地理锚点连接到 HTML 面板边界的屏幕空间连接线。 */
    connector?: boolean | BasicPanelConnectorOptions;
    onClick?: BasicPanelEventHandler;
    onPointerEnter?: BasicPanelEventHandler;
    onPointerLeave?: BasicPanelEventHandler;
    /** 面板可见时在 Cesium postRender 阶段调用，适合小范围更新内部 DOM。 */
    onRender?: BasicPanelEventHandler;
}

export interface BasicPanelLayerOptions {
    show?: boolean;
    className?: string;
    zIndex?: number;
    onClick?: BasicPanelEventHandler;
    onPointerEnter?: BasicPanelEventHandler;
    onPointerLeave?: BasicPanelEventHandler;
    onRender?: BasicPanelEventHandler;
}

export interface BasicPanelState {
    id: string;
    position: Required<BasicPanelCoordinate>;
    show: boolean;
    rendered: boolean;
    distance: number;
    scale: number;
    attributes: Record<string, unknown>;
}

const DEFAULT_OFFSET: BasicPanelOffset = { x: 0, y: 0 };
const HIDDEN_TRANSFORM = 'translate3d(-100000px,-100000px,0)';

interface NormalizedConnectorOptions {
    show: boolean;
    color: string;
    width: number;
    lineStyle: BasicPanelConnectorLineStyle;
    attach: BasicPanelConnectorAttach;
    anchorPoint: Required<BasicPanelAnchorPointOptions>;
}

/**
 * 单个地理锚点 HTML 面板。
 * 面板只保存数据与 DOM 状态，屏幕投影由 BasicPanelLayer 统一调度。
 */
export class BasicPanel {
    readonly id: string;
    readonly attributes: Record<string, unknown>;

    private coordinate: Required<BasicPanelCoordinate>;
    private cartographic: Cartographic;
    private cartesian: Cartesian3;
    private readonly clampedCartesian = new Cartesian3();
    private html: string;
    private className: string;
    private visible: boolean;
    private offset: BasicPanelOffset;
    private horizontalOrigin: HorizontalOrigin;
    private verticalOrigin: VerticalOrigin;
    private distanceCondition?: DistanceDisplayCondition;
    private scaleCondition?: NearFarScalar;
    private clampToGround: boolean;
    private hideBehindGlobe: boolean;
    private pointerEvents: boolean;
    private zIndex: number;
    private highlight?: BasicPanelHighlightOptions;
    private connector?: NormalizedConnectorOptions;
    private onClick?: BasicPanelEventHandler;
    private onPointerEnter?: BasicPanelEventHandler;
    private onPointerLeave?: BasicPanelEventHandler;
    private onRender?: BasicPanelEventHandler;
    private element?: HTMLDivElement;
    private contentElement?: HTMLDivElement;
    private connectorElement?: HTMLSpanElement;
    private anchorPointElement?: HTMLSpanElement;
    private owner?: BasicPanelLayer;
    private rendered = false;
    private distance = Number.POSITIVE_INFINITY;
    private scale = 1;
    private destroyed = false;
    private clickHighlighted = false;

    constructor(options: BasicPanelOptions) {
        validateOptions(options);
        this.id = options.id?.trim() || `basic-panel-${createGuid()}`;
        this.coordinate = normalizePosition(options.position);
        this.cartographic = Cartographic.fromDegrees(this.coordinate.longitude, this.coordinate.latitude, this.coordinate.height);
        this.cartesian = Cartesian3.fromRadians(this.cartographic.longitude, this.cartographic.latitude, this.cartographic.height);
        this.html = options.html;
        this.className = options.className?.trim() ?? '';
        this.attributes = { ...options.attributes };
        this.visible = options.show ?? true;
        this.offset = normalizeOffset(options.offset);
        this.horizontalOrigin = options.horizontalOrigin ?? HorizontalOrigin.CENTER;
        this.verticalOrigin = options.verticalOrigin ?? VerticalOrigin.BOTTOM;
        this.distanceCondition = normalizeDistanceCondition(options.distanceDisplayCondition);
        this.scaleCondition = normalizeScaleCondition(options.scaleByDistance);
        this.clampToGround = options.clampToGround ?? false;
        this.hideBehindGlobe = options.hideBehindGlobe ?? true;
        this.pointerEvents = options.pointerEvents ?? true;
        this.zIndex = normalizeZIndex(options.zIndex);
        this.highlight = normalizeHighlight(options.highlight);
        this.connector = normalizeConnector(options.connector);
        this.onClick = options.onClick;
        this.onPointerEnter = options.onPointerEnter;
        this.onPointerLeave = options.onPointerLeave;
        this.onRender = options.onRender;
    }

    get container(): HTMLDivElement | undefined { return this.element; }
    get isDestroyed(): boolean { return this.destroyed; }
    get show(): boolean { return this.visible; }
    set show(value: boolean) { this.setShow(value); }

    getState(): BasicPanelState {
        return {
            id: this.id,
            position: { ...this.coordinate },
            show: this.visible,
            rendered: this.rendered,
            distance: this.distance,
            scale: this.scale,
            attributes: { ...this.attributes }
        };
    }

    setShow(show: boolean): void {
        this.assertAlive();
        this.visible = show;
        this.owner?.requestRender();
    }

    setPosition(position: BasicPanelPosition): void {
        this.assertAlive();
        this.coordinate = normalizePosition(position);
        this.cartographic = Cartographic.fromDegrees(this.coordinate.longitude, this.coordinate.latitude, this.coordinate.height);
        this.cartesian = Cartesian3.fromRadians(this.cartographic.longitude, this.cartographic.latitude, this.cartographic.height);
        this.owner?.requestRender();
    }

    setHtml(html: string): void {
        this.assertAlive();
        if (typeof html !== 'string') throw new TypeError('[BasicPanel] html must be a string.');
        this.html = html;
        if (this.contentElement) this.contentElement.innerHTML = html;
        this.owner?.requestRender();
    }

    setOffset(offset: Partial<BasicPanelOffset>): void {
        this.assertAlive();
        this.offset = normalizeOffset(offset);
        this.applyLayout();
        this.owner?.requestRender();
    }

    setDistanceDisplayCondition(condition?: DistanceDisplayCondition | BasicPanelDistanceRange): void {
        this.assertAlive();
        this.distanceCondition = normalizeDistanceCondition(condition);
        this.owner?.requestRender();
    }

    setScaleByDistance(condition?: NearFarScalar | BasicPanelScaleRange): void {
        this.assertAlive();
        this.scaleCondition = normalizeScaleCondition(condition);
        this.owner?.requestRender();
    }

    setConnector(connector?: boolean | BasicPanelConnectorOptions): void {
        this.assertAlive();
        this.connector = normalizeConnector(connector);
        this.applyConnectorStyles();
        this.owner?.requestRender();
    }

    addClass(className: string): void {
        this.assertAlive();
        for (const name of splitClassNames(className)) this.element?.classList.add(name);
    }

    removeClass(className: string): void {
        this.assertAlive();
        for (const name of splitClassNames(className)) this.element?.classList.remove(name);
    }

    querySelector<E extends Element = Element>(selectors: string): E | null {
        return this.element?.querySelector<E>(selectors) ?? null;
    }

    remove(): void { this.owner?.removePanel(this); }

    destroy(): void {
        if (this.destroyed) return;
        if (this.owner) {
            this.owner.removePanel(this);
            return;
        }
        this.destroyed = true;
    }

    /** @internal */
    attach(owner: BasicPanelLayer, parent: HTMLElement): void {
        this.assertAlive();
        if (this.owner) throw new Error(`[BasicPanel] Panel "${this.id}" already belongs to a layer.`);
        const element = document.createElement('div');
        element.className = `wmcs-basic-panel__item${this.className ? ` ${this.className}` : ''}`;
        element.dataset.panelId = this.id;
        const connector = document.createElement('span');
        connector.className = 'wmcs-basic-panel__connector';
        const anchorPoint = document.createElement('span');
        anchorPoint.className = 'wmcs-basic-panel__anchor-point';
        const content = document.createElement('div');
        content.className = 'wmcs-basic-panel__content';
        content.innerHTML = this.html;
        element.append(connector, anchorPoint, content);
        element.addEventListener('click', this.handleClick);
        element.addEventListener('pointerenter', this.handlePointerEnter);
        element.addEventListener('pointerleave', this.handlePointerLeave);
        parent.appendChild(element);
        this.owner = owner;
        this.element = element;
        this.contentElement = content;
        this.connectorElement = connector;
        this.anchorPointElement = anchorPoint;
        this.applyLayout();
    }

    /** @internal */
    detach(): void {
        const element = this.element;
        if (element) {
            element.removeEventListener('click', this.handleClick);
            element.removeEventListener('pointerenter', this.handlePointerEnter);
            element.removeEventListener('pointerleave', this.handlePointerLeave);
            element.remove();
        }
        this.element = undefined;
        this.contentElement = undefined;
        this.connectorElement = undefined;
        this.anchorPointElement = undefined;
        this.owner = undefined;
        this.rendered = false;
        this.destroyed = true;
    }

    /** @internal */
    updateFrame(viewer: Viewer, canvasOffset: Cartesian2, layerVisible: boolean): void {
        const element = this.element;
        if (!element) return;
        if (!layerVisible || !this.visible) {
            this.hideElement();
            return;
        }

        const position = this.resolveCartesian(viewer);
        this.distance = Cartesian3.distance(viewer.camera.positionWC, position);
        if (!isDistanceVisible(this.distance, this.distanceCondition)
            || (this.hideBehindGlobe && !isPointVisible(viewer, position))) {
            this.hideElement();
            return;
        }

        const projected = projectToCanvas(viewer, position);
        if (!projected || !Number.isFinite(projected.x) || !Number.isFinite(projected.y)) {
            this.hideElement();
            return;
        }

        this.scale = scaleAtDistance(this.distance, this.scaleCondition);
        this.rendered = true;
        element.hidden = false;
        element.style.setProperty('--wmcs-panel-scale', String(this.scale));
        element.style.transform = `translate3d(${projected.x + canvasOffset.x}px,${projected.y + canvasOffset.y}px,0)`;
        this.updateConnector();
        this.emit('render');
    }

    private resolveCartesian(viewer: Viewer): Cartesian3 {
        if (!this.clampToGround) return this.cartesian;
        const groundHeight = viewer.scene.globe?.getHeight(this.cartographic);
        if (groundHeight === undefined) return this.cartesian;
        return Cartesian3.fromRadians(
            this.cartographic.longitude,
            this.cartographic.latitude,
            groundHeight,
            undefined,
            this.clampedCartesian
        );
    }

    private applyLayout(): void {
        const element = this.element;
        const content = this.contentElement;
        if (!element || !content) return;
        element.style.left = '0';
        element.style.top = '0';
        element.style.zIndex = String(this.zIndex);
        element.style.pointerEvents = this.pointerEvents ? 'auto' : 'none';
        content.style.left = `${this.offset.x}px`;
        content.style.top = `${this.offset.y}px`;
        element.style.setProperty('--wmcs-panel-translate-x', horizontalTranslate(this.horizontalOrigin));
        element.style.setProperty('--wmcs-panel-translate-y', verticalTranslate(this.verticalOrigin));
        element.style.setProperty('--wmcs-panel-origin-x', horizontalTransformOrigin(this.horizontalOrigin));
        element.style.setProperty('--wmcs-panel-origin-y', verticalTransformOrigin(this.verticalOrigin));
        this.applyConnectorStyles();
    }

    private applyConnectorStyles(): void {
        const connector = this.connector;
        const line = this.connectorElement;
        const anchorPoint = this.anchorPointElement;
        if (!line || !anchorPoint) return;
        if (!connector || !connector.show) {
            line.hidden = true;
            anchorPoint.hidden = true;
            return;
        }
        line.hidden = false;
        line.style.borderTopColor = connector.color;
        line.style.borderTopWidth = `${connector.width}px`;
        line.style.borderTopStyle = connector.lineStyle;
        const point = connector.anchorPoint;
        anchorPoint.hidden = !point.show;
        anchorPoint.style.width = `${point.size}px`;
        anchorPoint.style.height = `${point.size}px`;
        anchorPoint.style.backgroundColor = point.color;
        anchorPoint.style.color = point.color;
        anchorPoint.style.borderColor = point.outlineColor;
        anchorPoint.style.borderWidth = `${point.outlineWidth}px`;
    }

    private updateConnector(): void {
        const connector = this.connector;
        const element = this.element;
        const content = this.contentElement;
        const line = this.connectorElement;
        if (!connector?.show || !element || !content || !line) return;

        const anchorRect = element.getBoundingClientRect();
        const contentRect = content.getBoundingClientRect();
        const anchor = { x: anchorRect.left, y: anchorRect.top };
        const end = connectorPoint(contentRect, anchor, connector.attach);
        const dx = end.x - anchor.x;
        const dy = end.y - anchor.y;
        const distance = Math.hypot(dx, dy);
        if (distance < 0.5) {
            line.hidden = true;
            return;
        }

        const angle = Math.atan2(dy, dx);
        const pointRadius = connector.anchorPoint.show
            ? connector.anchorPoint.size / 2 + connector.anchorPoint.outlineWidth
            : 0;
        const lineLength = Math.max(0, distance - pointRadius);
        line.hidden = false;
        line.style.width = `${lineLength}px`;
        line.style.transform = `translate3d(${Math.cos(angle) * pointRadius}px,${Math.sin(angle) * pointRadius}px,0) rotate(${angle}rad)`;
    }

    private hideElement(): void {
        if (this.element) {
            this.element.hidden = true;
            this.element.style.transform = HIDDEN_TRANSFORM;
        }
        this.rendered = false;
    }

    private readonly handleClick = (originalEvent: MouseEvent): void => {
        if (!this.owner) return;
        if (this.highlight?.event === 'click') {
            this.clickHighlighted = !this.clickHighlighted;
            this.element?.classList.toggle(this.highlight.className, this.clickHighlighted);
        }
        this.emit('click', originalEvent);
    };

    private readonly handlePointerEnter = (originalEvent: PointerEvent): void => {
        if (this.highlight?.event === 'hover') this.element?.classList.add(this.highlight.className);
        this.emit('pointerenter', originalEvent);
    };

    private readonly handlePointerLeave = (originalEvent: PointerEvent): void => {
        if (this.highlight?.event === 'hover') this.element?.classList.remove(this.highlight.className);
        this.emit('pointerleave', originalEvent);
    };

    private emit(type: BasicPanelEventType, originalEvent?: MouseEvent | PointerEvent): void {
        const layer = this.owner;
        if (!layer) return;
        const event: BasicPanelEvent = { type, panel: this, layer, originalEvent };
        if (type === 'click') this.onClick?.(event);
        if (type === 'pointerenter') this.onPointerEnter?.(event);
        if (type === 'pointerleave') this.onPointerLeave?.(event);
        if (type === 'render') this.onRender?.(event);
        layer.dispatch(event);
    }

    private assertAlive(): void {
        if (this.destroyed) throw new Error(`[BasicPanel] Panel "${this.id}" has been destroyed.`);
    }
}

/** 统一管理地理锚点 HTML 面板的 DOM、投影、事件与销毁生命周期。 */
export class BasicPanelLayer {
    private readonly viewer: Viewer;
    private readonly root: HTMLDivElement;
    private readonly panels = new Map<string, BasicPanel>();
    private readonly listeners = new Map<BasicPanelEventType, Set<BasicPanelEventHandler>>();
    private readonly removePostRender: () => void;
    private readonly onClick?: BasicPanelEventHandler;
    private readonly onPointerEnter?: BasicPanelEventHandler;
    private readonly onPointerLeave?: BasicPanelEventHandler;
    private readonly onRender?: BasicPanelEventHandler;
    private visible: boolean;
    private destroyed = false;

    constructor(viewer: Viewer, options: BasicPanelLayerOptions = {}) {
        if (typeof document === 'undefined') throw new Error('[BasicPanelLayer] Browser DOM is required.');
        if (viewer.isDestroyed()) throw new Error('[BasicPanelLayer] Cannot attach to a destroyed Viewer.');
        this.viewer = viewer;
        this.visible = options.show ?? true;
        this.onClick = options.onClick;
        this.onPointerEnter = options.onPointerEnter;
        this.onPointerLeave = options.onPointerLeave;
        this.onRender = options.onRender;
        this.root = document.createElement('div');
        this.root.className = `wmcs-basic-panel-layer${options.className ? ` ${options.className}` : ''}`;
        this.root.style.zIndex = String(normalizeZIndex(options.zIndex ?? 1001));
        ensureContainerPosition(viewer.container as HTMLElement);
        (viewer.container as HTMLElement).appendChild(this.root);
        ensureStyles(document);
        this.removePostRender = viewer.scene.postRender.addEventListener(this.update);
        this.update();
    }

    get panelCount(): number { return this.panels.size; }
    get show(): boolean { return this.visible; }
    set show(value: boolean) { this.setShow(value); }
    get isDestroyed(): boolean { return this.destroyed; }

    addPanel(panelOrOptions: BasicPanel | BasicPanelOptions): BasicPanel {
        this.assertAlive();
        const panel = panelOrOptions instanceof BasicPanel ? panelOrOptions : new BasicPanel(panelOrOptions);
        if (this.panels.has(panel.id)) throw new Error(`[BasicPanelLayer] Duplicate panel id "${panel.id}".`);
        panel.attach(this, this.root);
        this.panels.set(panel.id, panel);
        this.requestRender();
        return panel;
    }

    /** 与 Mars3D GraphicLayer.addGraphic 类似的简写。 */
    add(panelOrOptions: BasicPanel | BasicPanelOptions): BasicPanel { return this.addPanel(panelOrOptions); }
    getPanel(id: string): BasicPanel | undefined { return this.panels.get(id); }
    getPanels(): BasicPanel[] { return Array.from(this.panels.values()); }

    removePanel(panelOrId: BasicPanel | string): boolean {
        this.assertAlive();
        const id = typeof panelOrId === 'string' ? panelOrId : panelOrId.id;
        const panel = this.panels.get(id);
        if (!panel || (typeof panelOrId !== 'string' && panel !== panelOrId)) return false;
        this.panels.delete(id);
        panel.detach();
        this.requestRender();
        return true;
    }

    remove(panelOrId: BasicPanel | string): boolean { return this.removePanel(panelOrId); }

    clear(): void {
        this.assertAlive();
        for (const panel of this.panels.values()) panel.detach();
        this.panels.clear();
        this.requestRender();
    }

    setShow(show: boolean): void {
        this.assertAlive();
        this.visible = show;
        this.root.hidden = !show;
        this.requestRender();
    }

    on(type: BasicPanelEventType, handler: BasicPanelEventHandler): () => void {
        this.assertAlive();
        let handlers = this.listeners.get(type);
        if (!handlers) {
            handlers = new Set();
            this.listeners.set(type, handlers);
        }
        handlers.add(handler);
        return () => this.off(type, handler);
    }

    off(type: BasicPanelEventType, handler: BasicPanelEventHandler): void {
        this.listeners.get(type)?.delete(handler);
    }

    destroy(): void {
        if (this.destroyed) return;
        for (const panel of this.panels.values()) panel.detach();
        this.panels.clear();
        this.listeners.clear();
        this.removePostRender();
        this.root.remove();
        this.destroyed = true;
    }

    /** @internal */
    dispatch(event: BasicPanelEvent): void {
        if (event.type === 'click') this.onClick?.(event);
        if (event.type === 'pointerenter') this.onPointerEnter?.(event);
        if (event.type === 'pointerleave') this.onPointerLeave?.(event);
        if (event.type === 'render') this.onRender?.(event);
        for (const handler of this.listeners.get(event.type) ?? []) handler(event);
    }

    /** @internal */
    requestRender(): void {
        if (!this.viewer.isDestroyed()) this.viewer.scene.requestRender();
    }

    private readonly update = (): void => {
        if (this.destroyed || this.viewer.isDestroyed()) return;
        this.root.hidden = !this.visible;
        if (!this.visible) return;
        const canvasRect = this.viewer.scene.canvas.getBoundingClientRect();
        const containerRect = (this.viewer.container as HTMLElement).getBoundingClientRect();
        const canvasOffset = new Cartesian2(canvasRect.left - containerRect.left, canvasRect.top - containerRect.top);
        for (const panel of this.panels.values()) panel.updateFrame(this.viewer, canvasOffset, this.visible);
    };

    private assertAlive(): void {
        if (this.destroyed) throw new Error('[BasicPanelLayer] The layer has been destroyed.');
    }
}

function normalizePosition(position: BasicPanelPosition): Required<BasicPanelCoordinate> {
    const value = Array.isArray(position)
        ? { longitude: position[0], latitude: position[1], height: position[2] ?? 0 }
        : {
            longitude: (position as BasicPanelCoordinate).longitude,
            latitude: (position as BasicPanelCoordinate).latitude,
            height: (position as BasicPanelCoordinate).height ?? 0
        };
    if (!Number.isFinite(value.longitude) || value.longitude < -180 || value.longitude > 180) {
        throw new RangeError('[BasicPanel] longitude must be between -180 and 180.');
    }
    if (!Number.isFinite(value.latitude) || value.latitude < -90 || value.latitude > 90) {
        throw new RangeError('[BasicPanel] latitude must be between -90 and 90.');
    }
    if (!Number.isFinite(value.height)) throw new RangeError('[BasicPanel] height must be finite.');
    return value;
}

function validateOptions(options: BasicPanelOptions): void {
    if (!options || typeof options !== 'object') throw new TypeError('[BasicPanel] options are required.');
    normalizePosition(options.position);
    if (typeof options.html !== 'string') throw new TypeError('[BasicPanel] html must be a string.');
}

function normalizeOffset(offset?: Partial<BasicPanelOffset>): BasicPanelOffset {
    return {
        x: Number.isFinite(offset?.x) ? offset!.x! : DEFAULT_OFFSET.x,
        y: Number.isFinite(offset?.y) ? offset!.y! : DEFAULT_OFFSET.y
    };
}

function normalizeDistanceCondition(condition?: DistanceDisplayCondition | BasicPanelDistanceRange): DistanceDisplayCondition | undefined {
    if (!condition) return undefined;
    const { near, far } = condition;
    if (!Number.isFinite(near) || !Number.isFinite(far) || near < 0 || far <= near) {
        throw new RangeError('[BasicPanel] distanceDisplayCondition requires 0 <= near < far.');
    }
    return new DistanceDisplayCondition(near, far);
}

function normalizeScaleCondition(condition?: NearFarScalar | BasicPanelScaleRange): NearFarScalar | undefined {
    if (!condition) return undefined;
    const { near, nearValue, far, farValue } = condition;
    if (![near, nearValue, far, farValue].every(Number.isFinite) || near < 0 || far <= near || nearValue < 0 || farValue < 0) {
        throw new RangeError('[BasicPanel] scaleByDistance requires 0 <= near < far and non-negative scale values.');
    }
    return new NearFarScalar(near, nearValue, far, farValue);
}

function normalizeHighlight(highlight?: BasicPanelHighlightOptions): BasicPanelHighlightOptions | undefined {
    if (!highlight) return undefined;
    const className = highlight.className.trim();
    if (!className || splitClassNames(className).length !== 1) {
        throw new TypeError('[BasicPanel] highlight.className must contain exactly one CSS class.');
    }
    return { className, event: highlight.event ?? 'hover' };
}

function normalizeConnector(
    connector?: boolean | BasicPanelConnectorOptions
): NormalizedConnectorOptions | undefined {
    if (connector === undefined || connector === false) return undefined;
    const value = connector === true ? {} : connector;
    const color = value.color?.trim() || '#43e8ef';
    const width = value.width ?? 1;
    const lineStyle = value.lineStyle ?? 'solid';
    const attach = value.attach ?? 'auto';
    const point = value.anchorPoint ?? {};
    const pointSize = point.size ?? 7;
    const outlineWidth = point.outlineWidth ?? 1;
    if (!Number.isFinite(width) || width <= 0) {
        throw new RangeError('[BasicPanel] connector.width must be greater than 0.');
    }
    if (!['solid', 'dashed', 'dotted'].includes(lineStyle)) {
        throw new TypeError('[BasicPanel] connector.lineStyle is invalid.');
    }
    if (!CONNECTOR_ATTACHMENTS.includes(attach)) {
        throw new TypeError('[BasicPanel] connector.attach is invalid.');
    }
    if (!Number.isFinite(pointSize) || pointSize <= 0 || !Number.isFinite(outlineWidth) || outlineWidth < 0) {
        throw new RangeError('[BasicPanel] connector.anchorPoint size and outlineWidth are invalid.');
    }
    return {
        show: value.show ?? true,
        color,
        width,
        lineStyle,
        attach,
        anchorPoint: {
            show: point.show ?? false,
            size: pointSize,
            color: point.color?.trim() || color,
            outlineColor: point.outlineColor?.trim() || '#ffffff',
            outlineWidth
        }
    };
}

function isDistanceVisible(distance: number, condition?: DistanceDisplayCondition): boolean {
    return !condition || (distance >= condition.near && distance <= condition.far);
}

function scaleAtDistance(distance: number, condition?: NearFarScalar): number {
    if (!condition || distance <= condition.near) return condition?.nearValue ?? 1;
    if (distance >= condition.far) return condition.farValue;
    const progress = (distance - condition.near) / (condition.far - condition.near);
    return condition.nearValue + (condition.farValue - condition.nearValue) * progress;
}

const CONNECTOR_ATTACHMENTS: BasicPanelConnectorAttach[] = [
    'auto',
    'top-left',
    'top',
    'top-right',
    'right',
    'bottom-right',
    'bottom',
    'bottom-left',
    'left'
];

function connectorPoint(
    rect: DOMRect,
    anchor: BasicPanelOffset,
    attach: BasicPanelConnectorAttach
): BasicPanelOffset {
    const centerX = (rect.left + rect.right) / 2;
    const centerY = (rect.top + rect.bottom) / 2;
    const fixedPoints: Record<Exclude<BasicPanelConnectorAttach, 'auto'>, BasicPanelOffset> = {
        'top-left': { x: rect.left, y: rect.top },
        top: { x: centerX, y: rect.top },
        'top-right': { x: rect.right, y: rect.top },
        right: { x: rect.right, y: centerY },
        'bottom-right': { x: rect.right, y: rect.bottom },
        bottom: { x: centerX, y: rect.bottom },
        'bottom-left': { x: rect.left, y: rect.bottom },
        left: { x: rect.left, y: centerY }
    };
    if (attach !== 'auto') return fixedPoints[attach];

    const x = Math.min(rect.right, Math.max(rect.left, anchor.x));
    const y = Math.min(rect.bottom, Math.max(rect.top, anchor.y));
    if (anchor.x < rect.left || anchor.x > rect.right || anchor.y < rect.top || anchor.y > rect.bottom) {
        return { x, y };
    }

    const candidates = [
        { x: anchor.x, y: rect.top },
        { x: rect.right, y: anchor.y },
        { x: anchor.x, y: rect.bottom },
        { x: rect.left, y: anchor.y }
    ];
    return candidates.reduce((nearest, candidate) => (
        Math.hypot(candidate.x - anchor.x, candidate.y - anchor.y)
            < Math.hypot(nearest.x - anchor.x, nearest.y - anchor.y)
            ? candidate
            : nearest
    ));
}

function horizontalTranslate(origin: HorizontalOrigin): string {
    if (origin === HorizontalOrigin.LEFT) return '0%';
    if (origin === HorizontalOrigin.RIGHT) return '-100%';
    return '-50%';
}

function verticalTranslate(origin: VerticalOrigin): string {
    if (origin === VerticalOrigin.TOP || origin === VerticalOrigin.BASELINE) return '0%';
    if (origin === VerticalOrigin.CENTER) return '-50%';
    return '-100%';
}

function horizontalTransformOrigin(origin: HorizontalOrigin): string {
    if (origin === HorizontalOrigin.LEFT) return '0%';
    if (origin === HorizontalOrigin.RIGHT) return '100%';
    return '50%';
}

function verticalTransformOrigin(origin: VerticalOrigin): string {
    if (origin === VerticalOrigin.TOP || origin === VerticalOrigin.BASELINE) return '0%';
    if (origin === VerticalOrigin.CENTER) return '50%';
    return '100%';
}

function normalizeZIndex(value: number | undefined): number {
    return Number.isFinite(value) ? Math.round(value!) : 0;
}

function splitClassNames(className: string): string[] {
    return className.trim().split(/\s+/).filter(Boolean);
}

function projectToCanvas(viewer: Viewer, position: Cartesian3): Cartesian2 | undefined {
    const transforms = SceneTransforms as unknown as {
        worldToWindowCoordinates?: (scene: typeof viewer.scene, value: Cartesian3) => Cartesian2 | undefined;
        wgs84ToWindowCoordinates?: (scene: typeof viewer.scene, value: Cartesian3) => Cartesian2 | undefined;
    };
    return transforms.worldToWindowCoordinates?.(viewer.scene, position)
        ?? transforms.wgs84ToWindowCoordinates?.(viewer.scene, position);
}

const surfaceScratch = new Cartesian3();
const normalScratch = new Cartesian3();
const toCameraScratch = new Cartesian3();

/** 用椭球表面法线判断锚点是否位于当前可见半球，兼容 Cesium 1.95。 */
function isPointVisible(viewer: Viewer, position: Cartesian3): boolean {
    const ellipsoid = viewer.scene.globe.ellipsoid;
    const surface = ellipsoid.scaleToGeodeticSurface(position, surfaceScratch);
    if (!surface) return true;
    const normal = ellipsoid.geodeticSurfaceNormal(surface, normalScratch);
    const toCamera = Cartesian3.subtract(viewer.camera.positionWC, surface, toCameraScratch);
    return Cartesian3.dot(normal, toCamera) > 0;
}

function ensureContainerPosition(container: HTMLElement): void {
    if (getComputedStyle(container).position === 'static') container.style.position = 'relative';
}

function ensureStyles(documentRef: Document): void {
    const styleId = 'wmcs-basic-panel-styles';
    if (documentRef.getElementById(styleId)) return;
    const style = documentRef.createElement('style');
    style.id = styleId;
    style.textContent = `.wmcs-basic-panel-layer{position:absolute;inset:0;overflow:hidden;pointer-events:none}.wmcs-basic-panel__item{position:absolute;top:0;left:0;width:0;height:0;box-sizing:border-box;transform:translate3d(-100000px,-100000px,0);will-change:transform}.wmcs-basic-panel__content{position:absolute;z-index:2;transform:translate(var(--wmcs-panel-translate-x),var(--wmcs-panel-translate-y)) scale(var(--wmcs-panel-scale,1));transform-origin:var(--wmcs-panel-origin-x) var(--wmcs-panel-origin-y)}.wmcs-basic-panel__connector{position:absolute;z-index:1;top:0;left:0;height:0;box-sizing:border-box;border-top-style:solid;transform-origin:0 50%;filter:drop-shadow(0 1px 1px rgb(0 0 0 / 55%));pointer-events:none}.wmcs-basic-panel__anchor-point{position:absolute;z-index:3;top:0;left:0;box-sizing:border-box;border-style:solid;border-radius:50%;box-shadow:0 0 9px currentcolor;transform:translate(-50%,-50%);pointer-events:none}.wmcs-basic-panel__item[hidden]{display:none!important}`;
    documentRef.head.appendChild(style);
}
