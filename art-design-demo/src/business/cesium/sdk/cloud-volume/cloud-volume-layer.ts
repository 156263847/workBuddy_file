import { BoundingSphere, Cartesian3, Viewer } from 'cesium';
import { CloudVolumePrimitive } from './cloud-volume-primitive';
import type {
    CloudVolumeBounds,
    CloudVolumeData,
    CloudVolumeGeoCut,
    CloudVolumeLayerOptions
} from './types';
import { CloudVolumeTexture3D } from './volume-texture3d';

/**
 * 三维云量体渲染图层：负责“数据归一化 -> 上传三维纹理 -> 挂载体渲染
 * Primitive -> 显示/裁剪/销毁”的完整生命周期。
 */
export class CloudVolumeLayer {
    readonly viewer: Viewer;

    private readonly altitude: number;
    private height: number;
    private readonly threshold: number;
    private detail: number;
    private readonly xCut: number;
    private readonly yCut: number;
    private readonly zCut: number;
    private geoCut: CloudVolumeGeoCut | null;
    private opacity: number;
    private lighting: boolean;
    private readonly colorStops: CloudVolumeLayerOptions['colorStops'];

    private primitive?: CloudVolumePrimitive;
    private bounds?: CloudVolumeBounds;
    private _visible: boolean;

    constructor(viewer: Viewer, options: CloudVolumeLayerOptions = {}) {
        this.viewer = viewer;
        this.altitude = options.altitude ?? 0;
        this.height = options.height ?? 20000;
        this.threshold = options.threshold ?? 0.15;
        this.detail = options.detail ?? 80;
        this.xCut = options.xCut ?? -0.5;
        this.yCut = options.yCut ?? -0.5;
        this.zCut = options.zCut ?? 0.5;
        this.geoCut = options.geoCut ?? null;
        this.opacity = options.opacity ?? 1;
        this.lighting = options.lighting ?? false;
        this.colorStops = options.colorStops;
        this._visible = options.visible ?? true;
    }

    get visible(): boolean {
        return this._visible;
    }

    get loaded(): boolean {
        return this.primitive !== undefined;
    }

    /**
     * 加载并显示一组云量体数据。重复调用会先销毁旧纹理与 Primitive。
     */
    load(data: CloudVolumeData): void {
        if (this.primitive) {
            this.clear();
        }

        const expected = data.width * data.height * data.depth;
        if (data.values.length !== expected) {
            throw new Error(
                `[CloudVolumeLayer] 体数据长度 ${data.values.length} 与 ${data.width}×${data.height}×${data.depth}=${expected} 不一致`
            );
        }

        const texture3D = new CloudVolumeTexture3D(
            (this.viewer.scene as unknown as { context: unknown }).context,
            {
                width: data.width,
                height: data.height,
                depth: data.depth,
                smoothing: data.smoothing,
                fillGaps: data.fillGaps,
                arrayBufferView: this.normalizeValues(data)
            }
        );
        this.primitive = new CloudVolumePrimitive({
            texture3D,
            bounds: data.bounds,
            altitude: this.altitude,
            height: this.height,
            threshold: this.threshold,
            detail: this.detail,
            xCut: this.xCut,
            yCut: this.yCut,
            zCut: this.zCut,
            geoCut: this.geoCut,
            opacity: this.opacity,
            lighting: this.lighting,
            colorStops: this.colorStops
        });
        this.bounds = data.bounds;
        this.viewer.scene.primitives.add(this.primitive as unknown as PrimitiveAdapter);
        this.primitive.show = this._visible;
        this.viewer.scene.requestRender();
    }

    setVisible(visible: boolean): void {
        this._visible = visible;
        if (this.primitive) this.primitive.show = visible;
        this.viewer.scene.requestRender();
    }

    setThreshold(value: number): void {
        if (this.primitive) {
            this.primitive.threshold = value;
            this.viewer.scene.requestRender();
        }
    }

    setDetail(value: number): void {
        this.detail = value;
        if (this.primitive) {
            this.primitive.detail = value;
            this.viewer.scene.requestRender();
        }
    }

    /** 设置经纬度/高度裁剪窗口；传 null 取消（显示整个数据范围）。 */
    setGeoCut(cut: CloudVolumeGeoCut | null): void {
        this.geoCut = cut;
        if (this.primitive) {
            this.primitive.setGeoCut(cut);
            this.viewer.scene.requestRender();
        }
    }

    /** 开/关太阳光照（自阴影 + 前向散射 + 环境保底）。 */
    setLighting(enabled: boolean): void {
        this.lighting = enabled;
        if (this.primitive) {
            this.primitive.lighting = enabled;
            this.viewer.scene.requestRender();
        }
    }

    /** 动态调整透明度系数（0~1）。 */
    setOpacity(value: number): void {
        this.opacity = Math.max(0, Math.min(1, value));
        if (this.primitive) {
            this.primitive.setOpacity(this.opacity);
            this.viewer.scene.requestRender();
        }
    }

    /** 动态调整云体盒子垂直总高度（米），不会重建纹理或 shader。 */
    setHeight(value: number): void {
        if (value <= 0) return;
        this.height = value;
        if (this.primitive) {
            this.primitive.setDisplayHeight(value);
            this.viewer.scene.requestRender();
        }
    }

    setCut(xCut: number, yCut: number, zCut: number): void {
        if (this.primitive) {
            this.primitive.xCut = xCut;
            this.primitive.yCut = yCut;
            this.primitive.zCut = zCut;
            this.viewer.scene.requestRender();
        }
    }

    flyTo(duration = 1.5): void {
        if (!this.primitive || !this.bounds) return;
        const { west, south, east, north } = this.bounds;
        const centerLon = (west + east) / 2;
        const centerLat = (south + north) / 2;
        const northwest = Cartesian3.fromDegrees(west, north);
        const northeast = Cartesian3.fromDegrees(east, north);
        const southeast = Cartesian3.fromDegrees(east, south);
        const horizontalRadius = Math.max(
            Cartesian3.distance(northwest, northeast) / 2,
            Cartesian3.distance(northeast, southeast) / 2
        );
        const boundingSphere = new BoundingSphere(
            Cartesian3.fromDegrees(
                centerLon,
                centerLat,
                this.altitude + this.height / 2
            ),
            Math.max(horizontalRadius, this.height)
        );
        this.viewer.camera.flyToBoundingSphere(boundingSphere, {
            duration
        });
    }

    /** 移除 Primitive 并释放纹理与 GPU 资源。 */
    clear(): void {
        if (!this.primitive) return;
        const primitive = this.primitive as unknown as PrimitiveAdapter;
        try {
            this.viewer.scene.primitives.remove(primitive);
        } catch {
            // primitive 可能已被 viewer 销毁
        }
        this.primitive.destroy();
        this.primitive = undefined;
        this.bounds = undefined;
        this.viewer.scene.requestRender();
    }

    destroy(): void {
        this.clear();
    }

    private normalizeValues(data: CloudVolumeData): Uint8Array {
        const { values } = data;
        const noDataValue = data.noDataValue ?? -1;
        const domain = data.domain ?? ([0, 100] as const);
        const [min, max] = domain;
        const range = max - min || 1;
        const bytes = new Uint8Array(values.length);
        for (let i = 0; i < values.length; i++) {
            const raw = Number(values[i]);
            if (Number.isNaN(raw) || raw === noDataValue || raw < min) {
                bytes[i] = 0;
                continue;
            }
            const clamped = Math.max(min, Math.min(max, raw));
            bytes[i] = Math.round(((clamped - min) / range) * 255);
        }
        return bytes;
    }
}

interface PrimitiveAdapter {
    update(frameState: unknown): void;
    isDestroyed(): boolean;
    destroy(): void;
}
