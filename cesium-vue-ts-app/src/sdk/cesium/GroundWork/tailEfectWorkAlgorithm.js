
import * as Cesium from "cesium";
import { GROUND_WORK_MODEL_URLS } from "./modelAssets.js";
import { GROUND_WORK_EFFECT_URLS } from "./effectAssets.js";
import { createVelocityModelOrientation } from "./modelOrientation.js";

export default function exploedWorkAlgorithm(viewer, options = {}) {

    this.viewer = viewer;
    this.scene = viewer.scene;
    const runtimeConfig = typeof globalThis !== "undefined" ? globalThis.appConfig || {} : {};
    const baseUrl = options.baseUrl ?? runtimeConfig.BaseURL ?? "";
    /**
     * 尾部特效
     */
    this.jlsModelUrl = options.modelUrl || GROUND_WORK_MODEL_URLS.parachute;

    this.imgUrl = options.imgUrl || GROUND_WORK_EFFECT_URLS.smoke;
    this.modelHeadingOffset = Number(options.modelHeadingOffset ?? 90);
    this.modelPitchOffset = Number(options.modelPitchOffset ?? 0);
    this.modelRollOffset = Number(options.modelRollOffset ?? 0);
    this.parachuteDeployRatio = Math.min(0.95, Math.max(0.05, Number(options.parachuteDeployRatio ?? 0.755)));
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
    this.particleSystem = undefined;
    /**
     *粒子位置对象
     *@type {Cesium.Entity} 
     */
    this.particleEntiy = undefined;
    /*
     * 粒子参数
     *@type {Object} 
     */
    this.viewModel = {
        emissionRate: Math.max(1, Number(options.emissionRate ?? 20)),//每秒要发射的粒子数
        gravity: Number(options.gravity ?? -10),//粒子喷洒方向
        minimumParticleLife: Math.max(0.1, Number(options.minimumParticleLife ?? 0.5)),//设置以秒为单位的粒子生命的可能持续时间的最小范围
        maximumParticleLife: Math.max(0.2, Number(options.maximumParticleLife ?? 5.5)),//设置以秒为单位的粒子生命的可能持续时间的最大范围
        minimumSpeed: Math.max(0, Number(options.minimumSpeed ?? 4)),//设置以米/秒为单位的最小范围，在该范围上可以随机选择粒子的实际速度。
        maximumSpeed: Math.max(0, Number(options.maximumSpeed ?? 13)),//设置以米/秒为单位的最大范围，在该范围上可以随机选择粒子的实际速度。
        startScale: Math.max(0, Number(options.startScale ?? 0.5)),//在粒子寿命开始时应用于粒子图像的初始比例。
        endScale: Math.max(0, Number(options.endScale ?? 0.8)),//在粒子寿命开始时应用于粒子图像的结束比例。
        particleSize: Math.max(1, Number(options.particleSize ?? 20)),
        endColor: Cesium.Color.YELLOW.withAlpha(0.3),
        startColor: Cesium.Color.RED.withAlpha(0.7)
    }
    this.PreUpdatelistener = undefined
    this.animationStart = undefined;
    this.animationStop = undefined;
    this.modelVisible = options.modelVisible !== false;
}
exploedWorkAlgorithm.prototype = {

    loadEntity_JLS(start, stop, position) {
        this.particleEntiy = this.viewer.entities.add({
            availability: new Cesium.TimeIntervalCollection([
                new Cesium.TimeInterval({
                    start: start,
                    stop: stop,
                }),
            ]),
            show: false,
            //Use our computed positions
            position: position,
            //Automatically compute orientation based on position movement.
            orientation: createVelocityModelOrientation(position, {
                modelHeadingOffset: this.modelHeadingOffset,
                modelPitchOffset: this.modelPitchOffset,
                modelRollOffset: this.modelRollOffset
            }),
            //Load the Cesium plane model to represent the entity
            model: this.modelVisible ? {
                uri: this.jlsModelUrl,
                scale: 0.5,
                minimumPixelSize: 50,
            } : undefined,
            // viewFrom: new Cesium.Cartesian3(-100.0, 0.0, 100.0),
            //Show the path as a pink line sampled in 1 second increments.

        });
    },
    loadEffectParticleSystem() {
        this.emitterModelMatrix = new Cesium.Matrix4()
        this.translation = new Cesium.Cartesian3()
        this.rotation = new Cesium.Quaternion()
        this.hpr = new Cesium.HeadingPitchRoll()
        this.trs = new Cesium.TranslationRotationScale()
        const animationDuration = this.animationStart && this.animationStop
            ? Math.max(1, Cesium.JulianDate.secondsDifference(this.animationStop, this.animationStart))
            : 16;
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
                //设置粒子寿命可能的持续时间的最小范围（以秒为单位）
                minimumParticleLife: this.viewModel.minimumParticleLife,
                //设置以米/秒为单位的最小范围，在该范围上可以随机选择粒子的实际速度
                maximumParticleLife: this.viewModel.maximumParticleLife,
                //设置以米/秒为单位的最小范围，在该范围上可以随机选择粒子的实际速度
                minimumSpeed: this.viewModel.minimumSpeed,
                //设置以米/秒为单位的最大范围，在该范围内将随机选择粒子的实际速度。
                maximumSpeed: this.viewModel.maximumSpeed,
                //以像素为单位缩放粒子图像尺寸
                imageSize: new Cesium.Cartesian2(
                    this.viewModel.particleSize,
                    this.viewModel.particleSize
                ),
                //每秒发射的粒子数
                emissionRate: this.viewModel.emissionRate,
                //粒子系统发射粒子的时间（秒）
                lifetime: animationDuration,
                // 尾烟使用屏幕像素尺寸，远距离观察时仍保持可辨识度。
                sizeInMeters: false,
                //系统的粒子发射器
                emitter: new Cesium.ConeEmitter(
                    Cesium.Math.toRadians(45.0)
                ),//BoxEmitter 盒形发射器，ConeEmitter 锥形发射器，SphereEmitter 球形发射器，CircleEmitter圆形发射器
                //4x4转换矩阵，用于转换粒子系统局部坐标系内的粒子系统发射器
                emitterModelMatrix: this.computeEmitterModelMatrix(),
                //用于在每个时间步修改粒子属性的函数。这可以包括力的修改，颜色，尺寸等
                updateCallback: applyGravity,
                bursts: [
                    // these burst will occasionally sync to create a multicolored effect
                    new Cesium.ParticleBurst({
                        time: 5.0,//粒子系统生命周期开始后发生爆发的时间（以秒为单位）
                        minimum: 10,//发射的最小粒子数
                        maximum: 100,//发射的最大粒子数
                    }),
                    new Cesium.ParticleBurst({
                        time: 10.0,
                        minimum: 50,
                        maximum: 100,
                    }),
                    new Cesium.ParticleBurst({
                        time: 15.0,
                        minimum: 200,
                        maximum: 300,
                    }),
                ],
            })
        );
        let _this = this
        const gravityScratch = new Cesium.Cartesian3();
        //每个粒子计算一个局部向上向量。
        function applyGravity(p, dt) {
            // We need to compute a local up vector for each particle in geocentric space.
            const position = p.position;
            //计算提供的笛卡尔坐标系的标准化形式。（要标准化的笛卡尔坐标，将结果存储到的对象）
            Cesium.Cartesian3.normalize(position, gravityScratch);

            //将提供的笛卡尔分量乘以提供的标量（要缩放的笛卡尔坐标，要与之相乘的标量，将结果存储到的对象。）
            Cesium.Cartesian3.multiplyByScalar(
                gravityScratch,
                _this.viewModel.gravity * dt,
                gravityScratch
            );
            //计算两个笛卡尔的按分量求和。（第一个笛卡尔式，第二个笛卡尔，将结果存储到的对象）
            p.velocity = Cesium.Cartesian3.add(
                p.velocity,
                gravityScratch,
                p.velocity
            );
        }

        this.particleSystem = particleSystem;
    },

    preUpdateEventcallback1() {
        let _this = this;
        var start = _this.animationStart || Cesium.JulianDate.fromDate(new Date(2015, 2, 25, 16));
        var stop = _this.animationStop || Cesium.JulianDate.addSeconds(start, 360, new Cesium.JulianDate());
        return function () {
            var time = _this.viewer.clock.currentTime
            var elapsedSeconds = Cesium.JulianDate.secondsDifference(time, start)
            if (Cesium.JulianDate.greaterThan(time, start) && Cesium.JulianDate.lessThan(time, stop)) {
                if (!_this.particleSystem) {
                    _this.loadEffectParticleSystem()
                }
                if (_this.particleSystem) {
                    _this.particleSystem.modelMatrix = _this.computeModelMatrix(_this.particleEntiy, time);
                    //考虑发射器模型矩阵的任何更改
                    _this.particleSystem.emitterModelMatrix = _this.computeEmitterModelMatrix();
                }
                if (elapsedSeconds > 184 && elapsedSeconds < 272) {
                    _this.viewModel.gravity = -4
                }
            }

            //当前时间大于动画结束时间，结束粒子渲染
            if (Cesium.JulianDate.greaterThan(time, stop)) {
                _this.clearParticleSystem()
            }
        }
    },
    preUpdateEventcallback2() {
        let _this = this;
        var start = _this.animationStart || Cesium.JulianDate.fromDate(new Date(2015, 2, 25, 16));
        var stop = _this.animationStop || Cesium.JulianDate.addSeconds(start, 360, new Cesium.JulianDate());
        const startColor1 = Cesium.Color.LIGHTSEAGREEN.withAlpha(0.7);
        const endColor1 = Cesium.Color.WHITE.withAlpha(0.3);
        return function () {
            var time = _this.viewer.clock.currentTime
            var elapsedSeconds = Cesium.JulianDate.secondsDifference(time, start)
            if (Cesium.JulianDate.greaterThan(time, start) && Cesium.JulianDate.lessThan(time, stop)) {
                if (!_this.particleSystem) {
                    _this.loadEffectParticleSystem()
                }
                if (_this.particleSystem) {
                    _this.particleSystem.modelMatrix = _this.computeModelMatrix(_this.particleEntiy, time);
                    //考虑发射器模型矩阵的任何更改
                    _this.particleSystem.emitterModelMatrix = _this.computeEmitterModelMatrix();
                }
                const totalSeconds = Math.max(1, Cesium.JulianDate.secondsDifference(stop, start));
                const smokeTransition = totalSeconds * 0.24;
                const parachuteTransition = totalSeconds * _this.parachuteDeployRatio;
                if (elapsedSeconds > smokeTransition && elapsedSeconds < totalSeconds * 0.34) {
                    if (_this.particleSystem) {
                        _this.particleSystem.startColor = startColor1
                        _this.particleSystem.endColor = endColor1
                        _this.particleSystem.maximumParticleLife = 10
                    }
                    _this.viewModel.gravity = -4
                }
                if (elapsedSeconds > totalSeconds * 0.34 && elapsedSeconds < totalSeconds * 0.51) {
                    _this.viewModel.gravity = -3
                }
                if (elapsedSeconds > totalSeconds * 0.51 && elapsedSeconds < parachuteTransition) {
                    _this.viewModel.gravity = -2
                }
                if (elapsedSeconds > parachuteTransition && Cesium.JulianDate.lessThan(time, stop)) {
                    _this.clearParticleSystem()
                    if (_this.particleEntiy) {
                        _this.particleEntiy.show = true
                    }
                } else {
                    if (_this.particleEntiy) {
                        _this.particleEntiy.show = false
                    }
                }
            }

            //当前时间大于动画结束时间，结束粒子渲染
            if (Cesium.JulianDate.greaterThan(time, stop) || !Cesium.JulianDate.greaterThan(time, start)) {
                _this.clearParticleSystem()
                if (_this.particleEntiy) {
                    _this.particleEntiy.show = false
                }

            }
        }
    },
    clearParticleSystem() {
        if (this.particleSystem) {
            this.emitterModelMatrix = undefined;
            this.translation = undefined;
            this.rotation = undefined;
            this.hpr = undefined;
            this.trs = undefined;
            this.viewer.scene.primitives.remove(this.particleSystem); //删除粒子对象
            this.particleSystem = undefined;
        }
    },
    computeModelMatrix(entity, time) {
        return entity.computeModelMatrix(time, new Cesium.Matrix4());
    },
    computeEmitterModelMatrix() {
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
        this.clearParticleSystem()
        if (this.PreUpdatelistener && this.viewer?.scene?.preUpdate) {
            this.viewer.scene.preUpdate.removeEventListener(this.PreUpdatelistener, this);
        }
        if (this.particleEntiy) {
            this.viewer.entities.remove(this.particleEntiy); //删除entity
            this.particleEntiy = undefined;
        }
    },

    addClockEventListener(start, stop, position, length) {
        this.removePreUpdateEvent()
        this.animationStart = start?.clone ? start.clone() : start;
        this.animationStop = stop?.clone ? stop.clone() : stop;
        this.PreUpdatelistener = undefined
        switch (length) {
            case 2:
                this.PreUpdatelistener = this.preUpdateEventcallback1()
                break;
            case 3:
                this.PreUpdatelistener = this.preUpdateEventcallback2()
                break;
            default:
                break;
        }
        this.loadEntity_JLS(start, stop, position)
        if (this.PreUpdatelistener) {
            this.viewer.scene.preUpdate.addEventListener(this.PreUpdatelistener, this);
        }

    }
}
