/**
 * 地球颜色替换着色器（earth-color）。
 *
 * 通过自定义 Fabric 材质（WmcsEarthColor）替换地球表面颜色；
 * 颜色 alpha 与原始地球影像混合，地球本体保持不透明。
 * 仅提供配置类型与材质创建函数，由 viewer 目录负责应用/恢复。
 */
import { Color, Material } from 'cesium';

export interface EarthColorOptions {
    /** 是否启用地球颜色着色器，默认 false。 */
    enabled?: boolean;
    /** 目标颜色，支持 CSS 色值或 Cesium Color；alpha 用作与原始影像的混合强度。 */
    color?: string | Color;
}

// 未指定颜色时的默认地球色调。
const DEFAULT_EARTH_COLOR = '#1c6681';

// 自定义片元材质：gamma 校正后输出，alpha 参与与原始影像的混合。
const EARTH_COLOR_SHADER_SOURCE = `
uniform vec4 earthColor;

czm_material czm_getMaterial(czm_materialInput materialInput)
{
    czm_material material = czm_getDefaultMaterial(materialInput);
    vec4 correctedColor = czm_gammaCorrect(earthColor);
    material.diffuse = correctedColor.rgb;
    material.alpha = correctedColor.a;
    return material;
}
`;

/** 解析地球颜色配置为 Cesium Color，非法 CSS 色值时抛出 TypeError。 */
export function resolveEarthColor(color: EarthColorOptions['color']): Color {
    if (color && typeof color !== 'string') return Color.clone(color);

    const cssColor = color ?? DEFAULT_EARTH_COLOR;
    const parsedColor = Color.fromCssColorString(cssColor) as Color | undefined;
    if (!parsedColor) {
        throw new TypeError(`[WmcsViewer] Invalid earthColor.color: "${cssColor}".`);
    }
    return parsedColor;
}

/** 创建地球颜色替换材质；alpha 与原始影像混合，地球本身保持不透明。 */
export function createEarthColorMaterial(color: Color): Material {
    return new Material({
        strict: true,
        // The material alpha blends with the globe imagery inside GlobeFS; the globe stays opaque.
        translucent: false,
        fabric: {
            type: 'WmcsEarthColor',
            uniforms: { earthColor: color },
            source: EARTH_COLOR_SHADER_SOURCE
        }
    });
}
