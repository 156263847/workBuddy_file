/**
 * 版本无关的沿线虚线材质（cesium 1.95 ~ 1.124 兼容）。
 *
 * 为什么不用内置 `PolylineDashMaterialProperty`：
 *  1) Cesium 1.95 下内置虚线材质 + clampToGround 不兼容（`v_polylineAngle` varying
 *     链接失败，见 plot/base.ts isDashMaterial 注释）；
 *  2) 内置虚线用屏幕空间（`v_polylineAngle` 旋转 `gl_FragCoord`）计算虚线，在锐角/拐角
 *     处两侧虚线方向不同会断裂、锯齿（箭头颈部等内凹角尤其明显）。
 *
 * 本材质改用 `materialInput.st.s`（沿线归一化 0..1，连续）计算虚线：
 *  - 虚线沿线条连续流动，拐角处自然衔接，无断裂/锯齿；
 *  - 不依赖 `v_polylineAngle`，任何 Cesium 版本/版本混用都能正常链接；
 *  - `dashLength` 语义 = 整条线（沿 st.s 0..1）的虚线周期数（固定虚线数量）。
 */

/** 自定义虚线材质类型名。 */
export const WMCS_DASH_TYPE = 'WmcsPolylineDash';

const WMCS_DASH_GLSL = `
uniform vec4 color;
uniform vec4 gapColor;
uniform float dashLength;
uniform float dashPattern;

czm_material czm_getMaterial(czm_materialInput materialInput)
{
    czm_material material = czm_getDefaultMaterial(materialInput);
    const float maskLength = 16.0;
    // st.s 为沿线归一化位置 [0,1]；dashLength = 整条线的虚线周期数。
    float cycles = max(dashLength, 1.0);
    float dashPosition = fract(materialInput.st.s * cycles);
    float maskIndex = floor(dashPosition * maskLength);
    float maskTest = floor(dashPattern / pow(2.0, maskIndex));
    vec4 fragColor = (mod(maskTest, 2.0) < 1.0) ? gapColor : color;
    material.emission = fragColor.rgb;
    material.alpha = fragColor.a;
    return material;
}
`;

const registeredMaterials = new WeakSet<object>();

function registerOn(cesium: any): void {
    if (!cesium?.Material || registeredMaterials.has(cesium.Material)) return;
    registeredMaterials.add(cesium.Material);
    const cache = cesium.Material._materialCache;
    if (!cache || typeof cache.addMaterial !== 'function') return;
    if (cache.getMaterial(WMCS_DASH_TYPE)) return;
    cache.addMaterial(WMCS_DASH_TYPE, {
        fabric: {
            type: WMCS_DASH_TYPE,
            uniforms: {
                color: new cesium.Color(1, 1, 0, 1),
                gapColor: new cesium.Color(0, 0, 0, 0),
                dashLength: 24,
                dashPattern: 255
            },
            source: WMCS_DASH_GLSL
        }
    });
}

/**
 * 在 SDK 引用的 cesium 与全局 `globalThis.Cesium` 上双重注册材质类型
 * （兼容宿主多副本场景下实体按类型字符串查找材质）。
 */
export function registerDashMaterial(cesium: any): void {
    registerOn(cesium);
    const g = (typeof globalThis !== 'undefined' ? globalThis : undefined) as { Cesium?: any } | undefined;
    if (g && g.Cesium && g.Cesium !== cesium) {
        registerOn(g.Cesium);
    }
}

export interface WmcsDashMaterialOptions {
    color: any;
    gapColor?: any;
    /** 整条线（沿 st.s 0..1）的虚线周期数，默认 24。 */
    dashLength?: number;
    dashPattern?: number;
}

/**
 * 兼容任意 Cesium 版本的沿线虚线 MaterialProperty（供实体 material 使用）。
 */
export class WmcsPolylineDashMaterialProperty {
    private readonly _cesium: any;
    private readonly _definitionChanged: any;
    private _color: any;
    private _gapColor: any;
    private _dashLength: number;
    private _dashPattern: number;

    constructor(cesium: any, options: Partial<WmcsDashMaterialOptions> = {}) {
        this._cesium = cesium;
        registerDashMaterial(cesium);
        this._definitionChanged = new cesium.Event();
        this._color = options.color ?? new cesium.Color(1, 1, 0, 1);
        this._gapColor = options.gapColor ?? new cesium.Color(0, 0, 0, 0);
        this._dashLength = options.dashLength ?? 24;
        this._dashPattern = options.dashPattern ?? 255;
    }

    get isConstant(): boolean {
        return true;
    }

    get definitionChanged(): any {
        return this._definitionChanged;
    }

    getType(_time?: any): string {
        return WMCS_DASH_TYPE;
    }

    getValue(_time: any, result?: any): any {
        if (!result) result = {};
        result.color = this._color;
        result.gapColor = this._gapColor;
        result.dashLength = this._dashLength;
        result.dashPattern = this._dashPattern;
        return result;
    }

    equals(other: any): boolean {
        if (this === other) return true;
        if (!(other instanceof WmcsPolylineDashMaterialProperty)) return false;
        return (
            this._dashLength === other._dashLength &&
            this._dashPattern === other._dashPattern &&
            this._cesium.Color.equals(this._color, other._color) !== false &&
            this._cesium.Color.equals(this._gapColor, other._gapColor) !== false
        );
    }
}

/** 便捷工厂：创建沿线虚线材质属性。 */
export function createDashMaterial(cesium: any, options: WmcsDashMaterialOptions): any {
    return new WmcsPolylineDashMaterialProperty(cesium, options);
}
