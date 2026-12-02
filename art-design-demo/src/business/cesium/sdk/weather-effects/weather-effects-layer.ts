import {
    BoxEmitter,
    Cartesian2,
    Cartesian3,
    Color,
    Matrix4,
    ParticleSystem,
    PostProcessStage,
    Scene,
    Transforms,
    type JulianDate,
    type Viewer
} from 'cesium';
import type {
    WeatherEffectMode,
    WeatherEffectsOptions,
    WeatherEffectsState,
    WeatherPrecipitationOptions
} from './types';

const RAIN_DEFAULTS = { intensity: 0.72, speed: 32, area: 900, height: 420, size: 14, opacity: 0.72 };
const SNOW_DEFAULTS = { intensity: 0.58, speed: 7, area: 700, height: 360, size: 8, opacity: 0.86 };
const THUNDER_DEFAULTS = { frequency: 0.1, intensity: 0.9, duration: 0.42 };

const THUNDER_SHADER = `
uniform sampler2D colorTexture;
uniform float flash;
uniform vec3 flashColor;
#if __VERSION__ == 300
in vec2 v_textureCoordinates;
#else
varying vec2 v_textureCoordinates;
#endif

void main() {
#if __VERSION__ == 300
    vec4 source = texture(colorTexture, v_textureCoordinates);
#else
    vec4 source = texture2D(colorTexture, v_textureCoordinates);
#endif
    float amount = clamp(flash, 0.0, 1.0);
    source.rgb = clamp(source.rgb + flashColor * amount, 0.0, 1.0);
#if __VERSION__ == 300
    out_FragColor = source;
#else
    gl_FragColor = source;
#endif
}`;

const PRECIPITATION_SHADER = `
uniform sampler2D colorTexture;
uniform float weatherMode;
uniform float elapsedTime;
uniform float intensity;
uniform float fallSpeed;
uniform float particleSize;
uniform vec2 wind;
#if __VERSION__ == 300
in vec2 v_textureCoordinates;
#else
varying vec2 v_textureCoordinates;
#endif

float weatherHash(vec2 point) {
    return fract(sin(dot(point, vec2(127.1, 311.7))) * 43758.5453);
}

float rainLayer(vec2 pixel) {
    float spacing = mix(54.0, 20.0, intensity);
    vec2 drifted = pixel - vec2(wind.x * elapsedTime * 8.0, wind.y * elapsedTime * 4.0);
    drifted.y += elapsedTime * fallSpeed * 22.0;
    vec2 cell = floor(vec2(drifted.x / spacing, drifted.y / 96.0));
    float randomValue = weatherHash(cell);
    float localX = mod(drifted.x + randomValue * spacing, spacing) - spacing * 0.5;
    float localY = mod(drifted.y + randomValue * 96.0, 96.0);
    float width = max(0.8, particleSize * 0.1);
    float streak = 1.0 - smoothstep(width, width * 2.2, abs(localX));
    float tail = 1.0 - smoothstep(particleSize * 1.2, particleSize * 4.2, localY);
    return streak * tail * step(0.32, randomValue) * intensity;
}

float snowLayer(vec2 pixel) {
    float spacing = mix(58.0, 24.0, intensity);
    vec2 drifted = pixel;
    drifted.x -= wind.x * elapsedTime * 5.0 + sin(elapsedTime + pixel.y * 0.012) * particleSize;
    drifted.y += elapsedTime * fallSpeed * 10.0 - wind.y * elapsedTime * 3.0;
    vec2 cell = floor(drifted / spacing);
    vec2 randomOffset = vec2(weatherHash(cell), weatherHash(cell + 17.13));
    vec2 center = (cell + 0.18 + randomOffset * 0.64) * spacing;
    float radius = max(1.2, particleSize * (0.18 + randomOffset.x * 0.16));
    float flake = 1.0 - smoothstep(radius, radius * 1.8, length(drifted - center));
    return flake * intensity;
}

void main() {
#if __VERSION__ == 300
    vec4 source = texture(colorTexture, v_textureCoordinates);
#else
    vec4 source = texture2D(colorTexture, v_textureCoordinates);
#endif
    vec2 pixel = v_textureCoordinates * czm_viewport.zw;
    float precipitation = weatherMode < 0.5 ? rainLayer(pixel) : snowLayer(pixel);
    vec3 weatherColor = weatherMode < 0.5 ? vec3(0.68, 0.84, 1.0) : vec3(0.96, 0.98, 1.0);
    source.rgb = mix(source.rgb, weatherColor, clamp(precipitation * 0.82, 0.0, 0.9));
#if __VERSION__ == 300
    out_FragColor = source;
#else
    gl_FragColor = source;
#endif
}`;

function clamp(value: number, min: number, max: number): number {
    return Math.min(max, Math.max(min, Number.isFinite(value) ? value : min));
}

function cssColor(value: string | Color | undefined, fallback: Color): Color {
    if (value instanceof Color) return Color.clone(value);
    if (typeof value === 'string') return Color.fromCssColorString(value) ?? Color.clone(fallback);
    return Color.clone(fallback);
}

function precipitationState(
    value: WeatherPrecipitationOptions | undefined,
    defaults: typeof RAIN_DEFAULTS,
    fallbackColor: Color
): WeatherEffectsState['rain'] {
    return {
        intensity: clamp(value?.intensity ?? defaults.intensity, 0, 1),
        speed: clamp(value?.speed ?? defaults.speed, 0.1, 100),
        area: clamp(value?.area ?? defaults.area, 10, 10000),
        height: clamp(value?.height ?? defaults.height, 20, 5000),
        size: clamp(value?.size ?? defaults.size, 1, 64),
        opacity: clamp(value?.opacity ?? defaults.opacity, 0, 1),
        wind: {
            east: clamp(value?.wind?.east ?? 0, -50, 50),
            north: clamp(value?.wind?.north ?? 0, -50, 50)
        },
        color: cssColor(value?.color, fallbackColor)
    };
}

function createParticleImage(kind: 'rain' | 'snow'): HTMLCanvasElement | string {
    // 只在浏览器中创建 Canvas；SSR 或 Node 预渲染时使用内联 SVG 回退。
    if (typeof document === 'undefined') {
        return kind === 'rain'
            ? 'data:image/svg+xml,%3Csvg xmlns="http://www.w3.org/2000/svg" width="4" height="32"%3E%3Cpath d="M2 0v32" stroke="white" stroke-width="2" stroke-opacity=".9"/%3E%3C/svg%3E'
            : 'data:image/svg+xml,%3Csvg xmlns="http://www.w3.org/2000/svg" width="24" height="24"%3E%3Ccircle cx="12" cy="12" r="8" fill="white" fill-opacity=".9"/%3E%3C/svg%3E';
    }
    const canvas = document.createElement('canvas');
    if (kind === 'rain') {
        canvas.width = 4;
        canvas.height = 32;
        const context = canvas.getContext('2d');
        if (context) {
            const gradient = context.createLinearGradient(0, 0, 0, 32);
            gradient.addColorStop(0, 'rgba(255,255,255,0)');
            gradient.addColorStop(0.22, 'rgba(220,240,255,.9)');
            gradient.addColorStop(1, 'rgba(160,210,255,.05)');
            context.fillStyle = gradient;
            context.fillRect(1, 0, 2, 32);
        }
    } else {
        canvas.width = 24;
        canvas.height = 24;
        const context = canvas.getContext('2d');
        if (context) {
            const gradient = context.createRadialGradient(12, 12, 1, 12, 12, 11);
            gradient.addColorStop(0, 'rgba(255,255,255,1)');
            gradient.addColorStop(0.55, 'rgba(235,245,255,.86)');
            gradient.addColorStop(1, 'rgba(190,220,255,0)');
            context.fillStyle = gradient;
            context.fillRect(0, 0, 24, 24);
        }
    }
    return canvas;
}

function modeHasRain(mode: WeatherEffectMode): boolean { return mode === 'rain' || mode === 'storm'; }
function modeHasSnow(mode: WeatherEffectMode): boolean { return mode === 'snow'; }
function modeHasThunder(mode: WeatherEffectMode): boolean { return mode === 'thunder' || mode === 'storm'; }

/** Cesium 雨雪雷天气场景，支持运行时调整粒子和闪电参数。 */
export class WeatherEffectsLayer {
    private readonly scene: Scene;
    private state: WeatherEffectsState;
    private rainSystem?: ParticleSystem;
    private snowSystem?: ParticleSystem;
    private precipitationStage?: PostProcessStage;
    private thunderStage?: PostProcessStage;
    private destroyed = false;
    private elapsedSeconds = 0;
    private lastTime?: number;
    private nextStrikeAt = 2;
    private strikeElapsed = Number.POSITIVE_INFINITY;
    private strikeDuration = THUNDER_DEFAULTS.duration;
    private flashIntensity = 0;
    private readonly weatherFrame = new Matrix4();
    private readonly flashColor = new Cartesian3();
    private readonly emitterPosition = new Cartesian3();
    private readonly emitterOffset = new Cartesian3();
    private readonly precipitationWind = new Cartesian2();

    private readonly handlePreUpdate = (_scene: Scene, time: JulianDate): void => {
        if (this.destroyed) return;
        const now = time.dayNumber * 86400 + time.secondsOfDay;
        const delta = this.lastTime === undefined ? 0 : clamp(now - this.lastTime, 0, 0.1);
        this.lastTime = now;
        this.elapsedSeconds += delta;
        if (this.state.followCamera && (this.rainSystem || this.snowSystem)) this.updateParticleFrame();
        this.updateThunder(delta);
        if (this.state.visible && this.state.mode !== 'none') this.scene.requestRender();
    };

    constructor(viewer: Viewer, options: WeatherEffectsOptions = {}) {
        if (!viewer?.scene?.primitives) throw new TypeError('[WeatherEffectsLayer] viewer 必须是有效的 Cesium Viewer。');
        this.scene = viewer.scene;
        this.state = this.normalizeState(options);
        this.scene.preUpdate.addEventListener(this.handlePreUpdate);
        this.rebuildPrecipitation();
        this.updatePrecipitationStage();
        this.updateThunderStage();
        this.resetThunderClock();
        this.applyVisibility();
    }

    get mode(): WeatherEffectMode { return this.state.mode; }
    get show(): boolean { return this.state.visible; }
    get options(): WeatherEffectsState {
        return {
            ...this.state,
            rain: { ...this.state.rain, wind: { ...this.state.rain.wind }, color: Color.clone(this.state.rain.color) },
            snow: { ...this.state.snow, wind: { ...this.state.snow.wind }, color: Color.clone(this.state.snow.color) },
            thunder: { ...this.state.thunder, color: Color.clone(this.state.thunder.color) }
        };
    }

    setMode(mode: WeatherEffectMode): this {
        this.assertAlive();
        this.state.mode = mode;
        this.rebuildPrecipitation();
        this.updatePrecipitationStage();
        this.updateThunderStage();
        this.resetThunderClock();
        this.applyVisibility();
        return this;
    }

    setVisible(visible: boolean): this {
        this.assertAlive();
        this.state.visible = Boolean(visible);
        this.applyVisibility();
        this.scene.requestRender();
        return this;
    }

    setOptions(options: WeatherEffectsOptions): this {
        this.assertAlive();
        this.state = this.normalizeState({
            ...this.state,
            ...options,
            rain: { ...this.state.rain, ...options.rain, wind: { ...this.state.rain.wind, ...options.rain?.wind } },
            snow: { ...this.state.snow, ...options.snow, wind: { ...this.state.snow.wind, ...options.snow?.wind } },
            thunder: { ...this.state.thunder, ...options.thunder }
        });
        this.rebuildPrecipitation();
        this.updatePrecipitationStage();
        this.updateThunderStage();
        this.resetThunderClock();
        this.applyVisibility();
        this.scene.requestRender();
        return this;
    }

    setIntensity(value: number): this {
        const intensity = clamp(value, 0, 1);
        return this.setOptions({ rain: { intensity }, snow: { intensity }, thunder: { intensity } });
    }

    /** 立即触发一次雷光，便于告警联动和交互演示。 */
    triggerThunder(): this {
        this.assertAlive();
        if (!modeHasThunder(this.state.mode) || !this.state.visible) return this;
        this.strikeDuration = this.state.thunder.duration;
        this.strikeElapsed = this.strikeDuration * 0.5;
        this.flashIntensity = this.state.thunder.intensity;
        this.scene.requestRender();
        return this;
    }

    destroy(): void {
        if (this.destroyed) return;
        this.destroyed = true;
        this.scene.preUpdate.removeEventListener(this.handlePreUpdate);
        this.removeParticleSystem('rain');
        this.removeParticleSystem('snow');
        if (this.precipitationStage) {
            this.scene.postProcessStages.remove(this.precipitationStage);
            this.precipitationStage = undefined;
        }
        if (this.thunderStage) {
            this.scene.postProcessStages.remove(this.thunderStage);
            this.thunderStage = undefined;
        }
    }

    private normalizeState(options: WeatherEffectsOptions): WeatherEffectsState {
        return {
            mode: options.mode ?? 'storm',
            visible: options.visible !== false,
            followCamera: options.followCamera !== false,
            rain: precipitationState(options.rain, RAIN_DEFAULTS, Color.fromCssColorString('#d7edff')!),
            snow: precipitationState(options.snow, SNOW_DEFAULTS, Color.WHITE),
            thunder: {
                frequency: clamp(options.thunder?.frequency ?? THUNDER_DEFAULTS.frequency, 0, 2),
                intensity: clamp(options.thunder?.intensity ?? THUNDER_DEFAULTS.intensity, 0, 1),
                duration: clamp(options.thunder?.duration ?? THUNDER_DEFAULTS.duration, 0.05, 2),
                color: cssColor(options.thunder?.color, Color.WHITE)
            }
        };
    }

    private rebuildPrecipitation(): void {
        this.removeParticleSystem('rain');
        this.removeParticleSystem('snow');
        if (modeHasRain(this.state.mode)) this.rainSystem = this.createParticleSystem('rain', this.state.rain);
        if (modeHasSnow(this.state.mode)) this.snowSystem = this.createParticleSystem('snow', this.state.snow);
        this.updateParticleFrame();
    }

    private createParticleSystem(kind: 'rain' | 'snow', config: WeatherEffectsState['rain']): ParticleSystem {
        const isRain = kind === 'rain';
        const speed = config.speed;
        const lifetime = clamp(config.height / speed, 1.5, 12);
        const particleSize = config.size;
        const startColor = config.color.withAlpha(config.opacity);
        const endColor = config.color.withAlpha(config.opacity * (isRain ? 0.18 : 0.35));
        const localVelocity = new Cartesian3(config.wind.east, config.wind.north, -speed);
        const worldVelocity = new Cartesian3();
        let system: ParticleSystem;
        system = new ParticleSystem({
            show: this.state.visible,
            emitter: new BoxEmitter(new Cartesian3(config.area, config.area, config.height)),
            emissionRate: (isRain ? 950 : 300) * config.intensity,
            minimumParticleLife: lifetime * 0.6,
            maximumParticleLife: lifetime,
            minimumSpeed: speed * 0.92,
            maximumSpeed: speed * 1.08,
            startColor,
            endColor,
            startScale: isRain ? 0.7 : 0.8,
            endScale: isRain ? 1.1 : 1.2,
            minimumImageSize: isRain ? new Cartesian2(Math.max(1, particleSize * 0.2), particleSize * 1.2) : new Cartesian2(particleSize, particleSize),
            maximumImageSize: isRain ? new Cartesian2(Math.max(2, particleSize * 0.35), particleSize * 2.8) : new Cartesian2(particleSize * 1.7, particleSize * 1.7),
            image: createParticleImage(kind),
            sizeInMeters: false,
            updateCallback: (particle) => {
                // 配置值处于 ENU 局部坐标系，粒子更新阶段则需要世界坐标速度。
                Matrix4.multiplyByPointAsVector(system.modelMatrix, localVelocity, worldVelocity);
                Cartesian3.clone(worldVelocity, particle.velocity);
            }
        });
        this.scene.primitives.add(system);
        return system;
    }

    private updateParticleFrame(): void {
        if (!this.rainSystem && !this.snowSystem) return;
        const camera = this.scene.camera;
        const position = camera.positionWC ?? camera.position;
        const area = this.rainSystem ? this.state.rain.area : this.state.snow.area;
        // 发射盒放在相机前方，避免粒子集中在近裁剪面或观察者身后。
        Cartesian3.multiplyByScalar(camera.directionWC, Math.min(area * 0.28, 600), this.emitterOffset);
        Cartesian3.add(position, this.emitterOffset, this.emitterPosition);
        Transforms.eastNorthUpToFixedFrame(this.emitterPosition, undefined, this.weatherFrame);
        if (this.rainSystem) this.rainSystem.modelMatrix = this.weatherFrame;
        if (this.snowSystem) this.snowSystem.modelMatrix = this.weatherFrame;
    }

    private removeParticleSystem(kind: 'rain' | 'snow'): void {
        const system = kind === 'rain' ? this.rainSystem : this.snowSystem;
        if (!system) return;
        // PrimitiveCollection 默认在 remove 时销毁对象，不能再次调用 destroy。
        this.scene.primitives.remove(system);
        if (kind === 'rain') this.rainSystem = undefined;
        else this.snowSystem = undefined;
    }

    private updateThunderStage(): void {
        const needsStage = modeHasThunder(this.state.mode);
        if (needsStage && !this.thunderStage) {
            this.thunderStage = this.scene.postProcessStages.add(new PostProcessStage({
                name: 'wmcs-weather-thunder',
                fragmentShader: THUNDER_SHADER,
                uniforms: {
                    flash: () => this.flashIntensity,
                    flashColor: () => Cartesian3.fromElements(
                        this.state.thunder.color.red,
                        this.state.thunder.color.green,
                        this.state.thunder.color.blue,
                        this.flashColor
                    )
                }
            })) as PostProcessStage;
        } else if (!needsStage && this.thunderStage) {
            this.scene.postProcessStages.remove(this.thunderStage);
            this.thunderStage = undefined;
            this.flashIntensity = 0;
        }
        if (this.thunderStage) this.thunderStage.enabled = this.state.visible && needsStage;
    }

    private updatePrecipitationStage(): void {
        const needsStage = modeHasRain(this.state.mode) || modeHasSnow(this.state.mode);
        if (needsStage && !this.precipitationStage) {
            this.precipitationStage = this.scene.postProcessStages.add(new PostProcessStage({
                name: 'wmcs-weather-precipitation',
                fragmentShader: PRECIPITATION_SHADER,
                uniforms: {
                    weatherMode: () => modeHasSnow(this.state.mode) ? 1 : 0,
                    elapsedTime: () => this.elapsedSeconds,
                    intensity: () => modeHasSnow(this.state.mode) ? this.state.snow.intensity : this.state.rain.intensity,
                    fallSpeed: () => modeHasSnow(this.state.mode) ? this.state.snow.speed : this.state.rain.speed,
                    particleSize: () => modeHasSnow(this.state.mode) ? this.state.snow.size : this.state.rain.size,
                    wind: () => {
                        const value = modeHasSnow(this.state.mode) ? this.state.snow.wind : this.state.rain.wind;
                        return Cartesian2.fromElements(value.east, value.north, this.precipitationWind);
                    }
                }
            })) as PostProcessStage;
        } else if (!needsStage && this.precipitationStage) {
            this.scene.postProcessStages.remove(this.precipitationStage);
            this.precipitationStage = undefined;
        }
        if (this.precipitationStage) this.precipitationStage.enabled = this.state.visible && needsStage;
    }

    private updateThunder(delta: number): void {
        if (!modeHasThunder(this.state.mode) || !this.state.visible) {
            this.flashIntensity = 0;
            return;
        }
        if (this.state.thunder.frequency === 0) {
            this.flashIntensity = 0;
            return;
        }
        if (this.strikeElapsed === Number.POSITIVE_INFINITY && this.elapsedSeconds >= this.nextStrikeAt) {
            this.strikeElapsed = 0;
            this.strikeDuration = this.state.thunder.duration;
            const interval = 1 / this.state.thunder.frequency;
            this.nextStrikeAt = this.elapsedSeconds + interval * (0.65 + Math.random() * 0.7);
        }
        if (this.strikeElapsed !== Number.POSITIVE_INFINITY) {
            this.strikeElapsed += delta;
            const progress = this.strikeElapsed / this.strikeDuration;
            this.flashIntensity = progress < 1 ? Math.sin(Math.PI * progress) * this.state.thunder.intensity : 0;
            if (progress >= 1) this.strikeElapsed = Number.POSITIVE_INFINITY;
        }
    }

    private resetThunderClock(): void {
        this.elapsedSeconds = 0;
        this.nextStrikeAt = 2;
        this.strikeElapsed = Number.POSITIVE_INFINITY;
        this.flashIntensity = 0;
    }

    private applyVisibility(): void {
        if (this.rainSystem) this.rainSystem.show = this.state.visible && modeHasRain(this.state.mode);
        if (this.snowSystem) this.snowSystem.show = this.state.visible && modeHasSnow(this.state.mode);
        if (this.precipitationStage) this.precipitationStage.enabled = this.state.visible && (modeHasRain(this.state.mode) || modeHasSnow(this.state.mode));
        if (this.thunderStage) this.thunderStage.enabled = this.state.visible && modeHasThunder(this.state.mode);
    }

    private assertAlive(): void {
        if (this.destroyed) throw new Error('[WeatherEffectsLayer] 图层已销毁。');
    }
}

/** 便于示例页面直接创建一套可见的暴雨雷电场景。 */
export function createWeatherEffectsDemo(viewer: Viewer): WeatherEffectsLayer {
    return new WeatherEffectsLayer(viewer, {
        mode: 'storm',
        rain: { intensity: 0.8, speed: 36, wind: { east: 5, north: -2 } },
        thunder: { frequency: 0.12, intensity: 0.95 }
    });
}

export type { WeatherEffectsOptions, WeatherEffectsState, WeatherEffectMode, WeatherPrecipitationOptions, WeatherThunderOptions } from './types';
