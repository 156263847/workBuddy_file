import {
    Color,
    ColorMaterialProperty,
    Event,
    Material,
    type JulianDate,
    type MaterialProperty
} from 'cesium';
import type { HemisphereRadarMaterialType } from './types';

const MATERIAL_TYPE = 'WmcsHemisphereRadar';

// 同一套 shader 用 mode 区分波纹、电弧和滚动扫描，减少材质注册数量。
const MATERIAL_SOURCE = `
uniform vec4 color;
uniform float time;
uniform float speed;
uniform float count;
uniform float mode;

czm_material czm_getMaterial(czm_materialInput materialInput)
{
    czm_material material = czm_getDefaultMaterial(materialInput);
    vec2 st = materialInput.st;
    float phase = time * speed;
    float effect = 1.0;

    if (mode < 1.5) {
        float ring = abs(fract(st.t * count - phase) - 0.5);
        effect = 1.0 - smoothstep(0.08, 0.28, ring);
    } else if (mode < 2.5) {
        float branch = sin((st.s * 24.0 + sin(st.t * 19.0 + phase) * 1.8 + phase) * 3.1415926);
        float pulse = 0.65 + 0.35 * sin(phase * 5.0 + st.t * 12.0);
        effect = pow(abs(branch), 12.0) * pulse;
    } else {
        float band = abs(fract(st.t * count - phase) - 0.5);
        float vertical = 1.0 - smoothstep(0.04, 0.20, band);
        float ribs = 0.35 + 0.65 * pow(abs(sin(st.s * 18.8495559)), 8.0);
        effect = max(vertical, ribs * 0.38);
    }

    material.diffuse = color.rgb * (0.55 + effect * 0.9);
    material.emission = color.rgb * effect * 0.45;
    material.alpha = color.a * (0.28 + effect * 0.72);
    return material;
}
`;

interface MaterialCache {
    addMaterial(type: string, template: unknown): void;
    getMaterial(type: string): unknown;
}

function registerMaterial(): void {
    const cache = (Material as typeof Material & { _materialCache?: MaterialCache })._materialCache;
    if (!cache || cache.getMaterial(MATERIAL_TYPE)) return;
    cache.addMaterial(MATERIAL_TYPE, {
        fabric: {
            type: MATERIAL_TYPE,
            uniforms: {
                color: Color.CYAN,
                time: 0,
                speed: 1,
                count: 6,
                mode: 1
            },
            source: MATERIAL_SOURCE
        },
        translucent: () => true
    });
}

function materialMode(type: HemisphereRadarMaterialType): number {
    if (type === 'electric') return 2;
    if (type === 'scroll') return 3;
    return 1;
}

/** Cesium Entity 可直接消费的动态半球材质属性。 */
class RadarEffectMaterialProperty implements MaterialProperty {
    readonly definitionChanged = new Event();
    readonly isConstant = false;
    private readonly startedAt = typeof performance === 'undefined' ? Date.now() : performance.now();

    constructor(
        private readonly color: Color,
        private readonly mode: number,
        private readonly speed: number,
        private readonly count: number
    ) {
        registerMaterial();
    }

    getType(_time: JulianDate): string {
        return MATERIAL_TYPE;
    }

    getValue(_time: JulianDate, result: Record<string, unknown> = {}): Record<string, unknown> {
        const now = typeof performance === 'undefined' ? Date.now() : performance.now();
        result.color = this.color;
        result.time = (now - this.startedAt) / 1000;
        result.speed = this.speed;
        result.count = this.count;
        result.mode = this.mode;
        return result;
    }

    equals(other?: MaterialProperty): boolean {
        return other instanceof RadarEffectMaterialProperty
            && this.mode === other.mode
            && this.speed === other.speed
            && this.count === other.count
            && Color.equals(this.color, other.color);
    }
}

export function createRadarMaterial(
    type: HemisphereRadarMaterialType,
    color: Color,
    speed: number,
    count: number
): MaterialProperty {
    if (type === 'solid') return new ColorMaterialProperty(color);
    return new RadarEffectMaterialProperty(color, materialMode(type), speed, count);
}
