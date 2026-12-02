/**
 * 蒙版图层（mask）。
 *
 * 通过自定义 Globe 材质（WmcsMask）实现整个地球的半透明蒙版：
 * 蒙版颜色与透明度（alpha）实时写入材质 uniforms，由 GlobeFS 与原始
 * 地球影像混合，地球本体保持不透明。因此蒙版天然覆盖整个地球、
 * 贴合地形起伏，且无需构建任何几何体。
 *
 * 实现要点：
 * - 颜色与透明度通过 uniforms 实时更新，无需重建材质或几何；
 * - 显示/隐藏通过应用/恢复 Globe 材质实现，应用前的原始材质被保存，
 *   可与 earthColor 地球着色器等既有材质共存；
 * - 销毁图层时自动恢复原始 Globe 材质并释放蒙版材质。
 */
import { Color, Material, Viewer } from 'cesium';

export interface MaskLayerOptions {
    /** 蒙版颜色，支持 CSS 色值或 Cesium Color，默认 #000000。 */
    color?: string | Color;
    /** 蒙版透明度（与原始地球影像的混合强度），取值 0 到 1，默认 0.6。 */
    opacity?: number;
    /** 初始显隐状态，默认 true。 */
    show?: boolean;
}

// 蒙版默认颜色与透明度。
const DEFAULT_MASK_COLOR = '#000000';
const DEFAULT_MASK_OPACITY = 0.6;

// 自定义 Globe 片元材质：gamma 校正后输出，alpha 参与与原始影像的混合。
const MASK_SHADER_SOURCE = `
uniform vec4 maskColor;

czm_material czm_getMaterial(czm_materialInput materialInput)
{
    czm_material material = czm_getDefaultMaterial(materialInput);
    vec4 correctedColor = czm_gammaCorrect(maskColor);
    material.diffuse = correctedColor.rgb;
    material.alpha = correctedColor.a;
    return material;
}
`;

/** 解析蒙版颜色为 Cesium Color，非法 CSS 色值时抛出 TypeError。 */
function resolveMaskColor(color: MaskLayerOptions['color']): Color {
    if (color && typeof color !== 'string') return Color.clone(color);

    const cssColor = color ?? DEFAULT_MASK_COLOR;
    const parsedColor = Color.fromCssColorString(cssColor) as Color | undefined;
    if (!parsedColor) {
        throw new TypeError(`[MaskLayer] Invalid color: "${cssColor}".`);
    }
    return parsedColor;
}

/** 创建蒙版 Globe 材质；alpha 与原始影像混合，地球本体保持不透明。 */
function createMaskMaterial(color: Color): Material {
    return new Material({
        strict: true,
        // 材质 alpha 由 GlobeFS 与地球影像混合，地球本身保持不透明。
        translucent: false,
        fabric: {
            type: 'WmcsMask',
            uniforms: { maskColor: color },
            source: MASK_SHADER_SOURCE
        }
    });
}

/**
 * 蒙版图层：整个地球覆盖半透明蒙版。
 *
 * 颜色与透明度通过 setColor / setOpacity 实时修改；show 属性 / setShow / hide
 * 控制显隐；destroy 恢复原始地球材质。图层由业务方通过
 * new MaskLayer(viewer) 或 map.createMaskLayer() 创建，并随 Viewer 一起销毁。
 */
export class MaskLayer {
    private readonly viewer: Viewer;
    private color: Color;
    private opacity: number;
    private visible: boolean;
    private material?: Material;
    private previousGlobeMaterial?: Material;
    private applied = false;
    private _destroyed = false;

    constructor(viewer: Viewer, options: MaskLayerOptions = {}) {
        this.viewer = viewer;
        this.color = resolveMaskColor(options.color);
        this.opacity = Math.min(Math.max(options.opacity ?? DEFAULT_MASK_OPACITY, 0), 1);
        this.visible = options.show ?? true;
        this.sync();
    }

    /** 图层是否已销毁。 */
    get destroyed(): boolean {
        return this._destroyed;
    }

    /** 设置蒙版颜色（支持 CSS 色值或 Cesium Color），实时生效。 */
    setColor(color: string | Color): void {
        this.color = resolveMaskColor(color);
        this.applyMaterial();
    }

    /** 设置蒙版透明度（0 到 1），实时生效。 */
    setOpacity(opacity: number): void {
        this.opacity = Math.min(Math.max(opacity, 0), 1);
        this.applyMaterial();
    }

    /** 设置图层显隐。 */
    setShow(show: boolean): void {
        this.visible = show;
        this.sync();
    }

    /** 当前显隐状态。 */
    get show(): boolean {
        return this.visible;
    }

    /** 属性式显隐控制：layer.show = false 即隐藏。 */
    set show(show: boolean) {
        this.setShow(show);
    }

    /** 隐藏蒙版（恢复原始地球材质，再次 show 时复用蒙版材质）。 */
    hide(): void {
        this.setShow(false);
    }

    /** 销毁图层：恢复原始地球材质并释放蒙版材质；已销毁的实例不可复用。 */
    destroy(): void {
        if (this._destroyed) return;
        this.restoreGlobeMaterial();
        if (this.material && !this.material.isDestroyed()) this.material.destroy();
        this.material = undefined;
        this._destroyed = true;
    }

    /** 将颜色与透明度实时写入 Globe 材质 uniforms，无需重建材质。 */
    private applyMaterial(): void {
        if (!this.visible) return;
        const material = this.material;
        if (!material || material.isDestroyed()) return;
        material.uniforms.maskColor = Color.fromAlpha(this.color, this.opacity);
        this.viewer.scene.requestRender();
    }

    /** 按当前显隐状态应用/恢复 Globe 材质。 */
    private sync(): void {
        const globe = this.viewer.scene.globe;
        if (!globe) return;

        if (this.visible) {
            if (!this.applied) {
                this.previousGlobeMaterial = globe.material;
                this.applied = true;
            }
            if (!this.material || this.material.isDestroyed()) {
                this.material = createMaskMaterial(Color.fromAlpha(this.color, this.opacity));
            }
            globe.material = this.material;
        } else {
            this.restoreGlobeMaterial();
        }
        this.viewer.scene.requestRender();
    }

    /** 恢复应用蒙版前的原始 Globe 材质（globe 材质已被外部替换时跳过）。 */
    private restoreGlobeMaterial(): void {
        const globe = this.viewer.scene.globe;
        if (globe && this.applied && globe.material === this.material) {
            globe.material = this.previousGlobeMaterial;
        }
    }
}
