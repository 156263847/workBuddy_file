import {
    BoundingSphere,
    Cartesian2,
    Cartesian3,
    CloudCollection,
    Color,
    HeadingPitchRange,
    Math as CesiumMath,
    Viewer,
    type CumulusCloud
} from 'cesium';
import type { CloudPrimitiveOptions, CloudPrimitivePosition } from './types';

const DEFAULT_SCALE_X = 5500;
const DEFAULT_SCALE_Y = 1000;

/**
 * Mars3D CloudPrimitive 风格的积云图元。
 *
 * Mars3D 示例的底层效果来自 Cesium CloudCollection / CumulusCloud。本类保留
 * `position / scale / maximumSize / slice` 参数语义，并补齐显示、透明度、定位和
 * 销毁能力，便于业务侧直接通过 WmcsViewer 管理生命周期。
 */
export class CloudPrimitive {
    readonly viewer: Viewer;
    readonly collection: CloudCollection;
    readonly cloud: CumulusCloud;

    private positionValue: CloudPrimitivePosition;
    private opacityValue: number;
    private destroyed = false;

    constructor(viewer: Viewer, options: CloudPrimitiveOptions) {
        validateOptions(options);
        this.viewer = viewer;
        this.positionValue = [...options.position] as CloudPrimitivePosition;
        this.opacityValue = clamp(options.opacity ?? 1, 0, 1);
        this.collection = viewer.scene.primitives.add(new CloudCollection({
            noiseDetail: options.noiseDetail ?? 16
        }));
        this.cloud = this.collection.add({
            position: Cartesian3.fromDegrees(...this.positionValue),
            scale: new Cartesian2(options.scaleX ?? DEFAULT_SCALE_X, options.scaleY ?? DEFAULT_SCALE_Y),
            maximumSize: new Cartesian3(
                options.maximumSizeX ?? 50,
                options.maximumSizeY ?? 15,
                options.maximumSizeZ ?? 13
            ),
            slice: options.slice ?? 0.3,
            brightness: options.brightness ?? 1,
            color: Color.WHITE.withAlpha(this.opacityValue),
            show: options.show ?? true
        });
        viewer.scene.requestRender();
    }

    get show(): boolean {
        return this.cloud.show;
    }

    set show(value: boolean) {
        this.setShow(value);
    }

    get opacity(): number {
        return this.opacityValue;
    }

    get position(): CloudPrimitivePosition {
        return [...this.positionValue] as CloudPrimitivePosition;
    }

    /** 显示或隐藏云团。 */
    setShow(value: boolean): void {
        this.assertAlive();
        this.cloud.show = value;
        this.viewer.scene.requestRender();
    }

    /** 设置云团透明度。 */
    setOpacity(value: number): void {
        this.assertAlive();
        this.opacityValue = clamp(value, 0, 1);
        this.cloud.color = Color.WHITE.withAlpha(this.opacityValue);
        this.viewer.scene.requestRender();
    }

    /** 更新云团中心经纬度和高度。 */
    setPosition(position: CloudPrimitivePosition): void {
        validatePosition(position);
        this.assertAlive();
        this.positionValue = [...position] as CloudPrimitivePosition;
        this.cloud.position = Cartesian3.fromDegrees(...this.positionValue);
        this.viewer.scene.requestRender();
    }

    /** 更新云广告牌的实际宽高，单位为米。 */
    setScale(scaleX: number, scaleY: number): void {
        validatePositive('scaleX', scaleX);
        validatePositive('scaleY', scaleY);
        this.assertAlive();
        this.cloud.scale = new Cartesian2(scaleX, scaleY);
        this.viewer.scene.requestRender();
    }

    /** 更新决定云形状的最大包围椭球尺寸。 */
    setMaximumSize(x: number, y: number, z: number): void {
        validatePositive('maximumSizeX', x);
        validatePositive('maximumSizeY', y);
        validatePositive('maximumSizeZ', z);
        this.assertAlive();
        this.cloud.maximumSize = new Cartesian3(x, y, z);
        this.viewer.scene.requestRender();
    }

    /** 设置云截面深度。推荐范围 0.2~0.7。 */
    setSlice(value: number): void {
        this.assertAlive();
        this.cloud.slice = clamp(value, 0.1, 0.9);
        this.viewer.scene.requestRender();
    }

    /** 原生积云自带体积明暗；关闭时降低亮度以弱化光照层次。 */
    setLighting(enabled: boolean): void {
        this.assertAlive();
        this.cloud.brightness = enabled ? 1 : 0.78;
        this.viewer.scene.requestRender();
    }

    /** 设置原生积云亮度，取值 0~1。 */
    setBrightness(value: number): void {
        this.assertAlive();
        this.cloud.brightness = clamp(value, 0, 1);
        this.viewer.scene.requestRender();
    }

    /** 将相机定位到该云团并保持斜视观察角度。 */
    flyTo(duration = 1.2): void {
        this.assertAlive();
        const radius = Math.max(this.cloud.scale.x, this.cloud.scale.y) * 0.58;
        this.viewer.camera.flyToBoundingSphere(new BoundingSphere(this.cloud.position, radius), {
            duration,
            offset: new HeadingPitchRange(
                CesiumMath.toRadians(18),
                CesiumMath.toRadians(-18),
                radius * 2.8
            )
        });
    }

    destroy(): void {
        if (this.destroyed) return;
        try {
            this.viewer.scene.primitives.remove(this.collection);
        } catch {
            // Viewer 可能已经先行销毁。
        }
        if (!this.collection.isDestroyed()) this.collection.destroy();
        this.destroyed = true;
    }

    private assertAlive(): void {
        if (this.destroyed) throw new Error('[CloudPrimitive] The primitive has been destroyed.');
    }
}

function validateOptions(options: CloudPrimitiveOptions): void {
    validatePosition(options?.position);
    const positiveOptions = [
        ['scaleX', options.scaleX],
        ['scaleY', options.scaleY],
        ['maximumSizeX', options.maximumSizeX],
        ['maximumSizeY', options.maximumSizeY],
        ['maximumSizeZ', options.maximumSizeZ],
        ['noiseDetail', options.noiseDetail]
    ] as const;
    for (const [name, value] of positiveOptions) {
        if (value !== undefined) validatePositive(name, value);
    }
}

function validatePosition(position: CloudPrimitivePosition | undefined): asserts position is CloudPrimitivePosition {
    if (!position || position.length !== 3 || position.some((value) => !Number.isFinite(value))) {
        throw new TypeError('[CloudPrimitive] position must be [longitude, latitude, height].');
    }
}

function validatePositive(name: string, value: number): void {
    if (!Number.isFinite(value) || value <= 0) {
        throw new RangeError(`[CloudPrimitive] ${name} must be a positive finite number.`);
    }
}

function clamp(value: number, min: number, max: number): number {
    return Math.max(min, Math.min(max, value));
}
