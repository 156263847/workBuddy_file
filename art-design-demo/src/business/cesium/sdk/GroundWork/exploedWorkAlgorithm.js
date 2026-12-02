
import * as Cesium from "cesium";
import { GROUND_WORK_EFFECT_URLS } from "./effectAssets.js";

export default function exploedWorkAlgorithm(viewer, options = {}) {

    this.viewer = viewer;
    const runtimeConfig = typeof globalThis !== "undefined" ? globalThis.appConfig || {} : {};
    const baseUrl = options.baseUrl ?? runtimeConfig.BaseURL ?? "";

    /**
     * 火焰爆炸图片
     */
    this.imgUrl = options.imgUrl || GROUND_WORK_EFFECT_URLS.fire;
    /**
     *
     *@type {Cesium.Matrix4}
     */
    this.emitterModelMatrix = undefined;
    /**
     *
     *@type {Cesium.Cartesian3}
     */
    this.translation = undefined;
    /**
     *
     *@type {Cesium.Quaternion}
     */
    this.rotation = undefined;
    /**
     *
     *@type {Cesium.HeadingPitchRoll} 
     */
    this.hpr = undefined;
    /**
     *
     *@type {Cesium.TranslationRotationScale} 
     */
    this.trs = undefined;
    /**
     *粒子对象
     *@type {Cesium.ParticleSystem} 
     */
    this.particleSystem = [];
    /**
     *粒子位置对象
     *@type {Cesium.Entity} 
     */
    this.particleEntiy = undefined;
    /*
     * 爆炸时间
     *@type {String} 
     */
    this.dateTime = "2015-03-25 16:05:42";
    this.animationStart = undefined;
    this.offsetSeconds = Math.max(0, Number(options.offsetSeconds ?? 342));
    this.durationSeconds = Math.max(0.1, Number(options.durationSeconds ?? 18));
    this.sequenceGapSeconds = Math.max(1, Number(options.sequenceGapSeconds ?? 60));
    this.modelVisible = options.modelVisible !== false;

    /*
     * 粒子参数
     *@type {Object} 
     */
    this.viewModel = {
        emissionRate: Math.max(1, Number(options.emissionRate ?? 5)),
        gravity: Number(options.gravity ?? 0), //设置重力参数
        minimumParticleLife: Math.max(0.1, Number(options.minimumParticleLife ?? 1)),
        maximumParticleLife: Math.max(0.2, Number(options.maximumParticleLife ?? 3.5)),
        minimumSpeed: Math.max(0, Number(options.minimumSpeed ?? 0)), //粒子发射的最小速度
        maximumSpeed: Math.max(0, Number(options.maximumSpeed ?? 4)), //粒子发射的最大速度
        startScale: Math.max(0, Number(options.startScale ?? 0)),
        endScale: Math.max(0, Number(options.endScale ?? 3)),
        particleSize: Math.max(8, Number(options.particleSize ?? 45)),
        startColor: Cesium.Color.RED.withAlpha(0.7),
        endColor: Cesium.Color.YELLOW.withAlpha(0.3),
    }
    this.PreUpdatelistener = this.preUpdateEventcallback()
    this.num = 1
}
exploedWorkAlgorithm.prototype = {
    loadEffectParticleSystem(index) {
        this.emitterModelMatrix = new Cesium.Matrix4()
        this.translation = new Cesium.Cartesian3()
        this.rotation = new Cesium.Quaternion()
        this.hpr = new Cesium.HeadingPitchRoll()
        this.trs = new Cesium.TranslationRotationScale()
        const gravityScratch = new Cesium.Cartesian3();
        const applyGravity = (particle, deltaTime) => {
            if (this.viewModel.gravity === 0) return;
            Cesium.Cartesian3.normalize(particle.position, gravityScratch);
            Cesium.Cartesian3.multiplyByScalar(
                gravityScratch,
                this.viewModel.gravity * deltaTime,
                gravityScratch
            );
            particle.velocity = Cesium.Cartesian3.add(
                particle.velocity,
                gravityScratch,
                particle.velocity
            );
        };
        //粒子系统
        var particleSystem = this.viewer.scene.primitives.add(
            new Cesium.ParticleSystem({
                image: this.imgUrl, //生成所需粒子的图片路径
                //粒子在生命周期开始时的颜色
                startColor: this.viewModel.startColor,
                //粒子在生命周期结束时的颜色
                endColor: this.viewModel.endColor,
                //粒子在生命周期开始时初始比例
                startScale: this.viewModel.startScale,
                //粒子在生命周期结束时比例
                endScale: this.viewModel.endScale,
                //粒子发射的最小速度
                minimumParticleLife: this.viewModel.minimumParticleLife,
                //粒子发射的最大速度
                maximumParticleLife: this.viewModel.maximumParticleLife,
                //粒子质量的最小界限
                minimumSpeed: this.viewModel.minimumSpeed,
                //粒子质量的最大界限
                maximumSpeed: this.viewModel.maximumSpeed,
                //以像素为单位缩放粒子图像尺寸
                imageSize: new Cesium.Cartesian2(
                    this.viewModel.particleSize,
                    this.viewModel.particleSize
                ),
                //每秒发射的粒子数
                emissionRate: this.viewModel.emissionRate,
                //粒子系统发射粒子的时间（秒）
                lifetime: this.durationSeconds,
                // 屏幕像素尺寸不随相机高度衰减，保证高空爆炸仍清晰可见。
                sizeInMeters: false,
                //系统的粒子发射器
                emitter: new Cesium.CircleEmitter(5.0), //BoxEmitter 盒形发射器，ConeEmitter 锥形发射器，SphereEmitter 球形发射器，CircleEmitter圆形发射器
                updateCallback: applyGravity

            })
        );
        this.particleSystem[index] = particleSystem
        // return particleSystem;
    },

    preUpdateEventcallback() {
        let _this = this;
        return function () {
            var time = _this.viewer.clock.currentTime

            for (let index = 0; index < _this.num; index++) {
                const baseStart = _this.animationStart || Cesium.JulianDate.fromDate(new Date(_this.dateTime));
                const start = Cesium.JulianDate.addSeconds(baseStart, _this.offsetSeconds + index * _this.sequenceGapSeconds, new Cesium.JulianDate());
                const stop = Cesium.JulianDate.addSeconds(start, _this.durationSeconds, new Cesium.JulianDate());
                if (Cesium.JulianDate.greaterThan(time, start) && Cesium.JulianDate.greaterThan(stop, time)) {
                    let particleSystem = _this.particleSystem[index]
                    if (!particleSystem) {
                        _this.loadEffectParticleSystem(index);
                        particleSystem = _this.particleSystem[index]
                    }
                    if (particleSystem) {
                        particleSystem.modelMatrix = _this.computeModelMatrix(_this.particleEntiy, time);
                        particleSystem.emitterModelMatrix = _this.computeEmitterModelMatrix();
                        // 将发射器旋转
                        if (_this.viewModel.spin) {
                            _this.viewModel.heading += 1.0;
                            _this.viewModel.pitch += 1.0;
                            _this.viewModel.roll += 1.0;
                        }
                    }
                } else {
                    _this.clearParticleSystem(index)
                }
            }
            const baseStart = _this.animationStart || Cesium.JulianDate.fromDate(new Date(_this.dateTime));
            const stop = Cesium.JulianDate.addSeconds(
                baseStart,
                _this.offsetSeconds + Math.max(0, _this.num - 1) * _this.sequenceGapSeconds + _this.durationSeconds,
                new Cesium.JulianDate()
            );
            if (Cesium.JulianDate.greaterThan(time, stop)) {
                _this.clearAll()
            }
        }
    },
    clearParticleSystem(index) {
        if (index === undefined) {
            Object.keys(this.particleSystem).forEach((key) => this.clearParticleSystem(key));
            return;
        }
        if (this.particleSystem[index]) {
            this.emitterModelMatrix = undefined;
            this.translation = undefined;
            this.rotation = undefined;
            this.hpr = undefined;
            this.trs = undefined;
            this.viewer.scene.primitives.remove(this.particleSystem[index]); //删除粒子对象
            this.particleSystem[index] = undefined;
        }
    },
    clearAll() {
        this.removePreUpdateEvent();
        // Path entities are owned by GroundWorkAnimation and must not be
        // removed when only the explosion effect is reset.
        this._pathEntity = [];
    },
    computeModelMatrix(entity, time) {
        return entity.computeModelMatrix(time, new Cesium.Matrix4());
    },
    computeEmitterModelMatrix() {
        // Particle systems can be created and removed independently when
        // multiple explosions overlap, so rebuild the scratch state lazily.
        this.emitterModelMatrix ||= new Cesium.Matrix4();
        this.translation ||= new Cesium.Cartesian3();
        this.rotation ||= new Cesium.Quaternion();
        this.hpr ||= new Cesium.HeadingPitchRoll();
        this.trs ||= new Cesium.TranslationRotationScale();
        this.hpr = Cesium.HeadingPitchRoll.fromDegrees(0.0, 0.0, 0.0, this.hpr);
        this.trs.translation = Cesium.Cartesian3.fromElements(
            -4.0,
            0.0,
            1.4,
            this.translation
        );
        this.trs.rotation = Cesium.Quaternion.fromHeadingPitchRoll(this.hpr, this.rotation);
        return Cesium.Matrix4.fromTranslationRotationScale(
            this.trs,
            this.emitterModelMatrix
        );
    },
    removePreUpdateEvent() {
        this.clearParticleSystem();
        if (this.PreUpdatelistener && this.viewer?.scene?.preUpdate) {
            this.viewer.scene.preUpdate.removeEventListener(this.PreUpdatelistener, this);
        }
        this.PreUpdatelistener = undefined;
        if (this.particleEntiy) {
            this.viewer.entities.remove(this.particleEntiy); //删除entity
            this.particleEntiy = undefined;
        }
    },

    addClockEventListener(position, num, _pathEntity, animationStart, options = {}) {
        this.num = Math.max(1, Math.floor(Number(num) || 1));
        this.animationStart = animationStart?.clone ? animationStart.clone() : animationStart;
        if (options.offsetSeconds !== undefined) this.offsetSeconds = Math.max(0, Number(options.offsetSeconds));
        if (options.durationSeconds !== undefined) this.durationSeconds = Math.max(0.1, Number(options.durationSeconds));
        if (options.sequenceGapSeconds !== undefined) this.sequenceGapSeconds = Math.max(1, Number(options.sequenceGapSeconds));

        // Clear only the previous effect instance. Keep the new path entities
        // intact until the explosion has finished.
        this.removePreUpdateEvent();
        this.PreUpdatelistener = this.preUpdateEventcallback();
        this._pathEntity = _pathEntity || [];
        this.particleEntiy = this.viewer.entities.add({
            //选择粒子放置的坐标
            position: position,
        });
        this.viewer.scene.preUpdate.addEventListener(this.PreUpdatelistener, this);

    }
}
