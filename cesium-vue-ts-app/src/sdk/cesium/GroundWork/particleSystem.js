import * as Cesium from "cesium";
import { GROUND_WORK_EFFECT_URLS } from "./effectAssets.js";

export default class PlaneParticleSystem {
    constructor(options) {
        // viewer, entity, params, callback
        this.viewer = options.viewer;

        this.scene = this.viewer.scene
        //粒子扩散绑定的实体
        this.entity = options.entity;
        //粒子图片
        const runtimeConfig = typeof globalThis !== "undefined" ? globalThis.appConfig || {} : {};
        this.smoke = options.smokeUrl || GROUND_WORK_EFFECT_URLS.smoke;
        //粒子系统参数
        this._viewModel = options.viewModel || {

            //每秒发射的粒子数。数值越大，越浓密
            emissionRate: 5,
            // 粒子最小生存时间
            minimumParticleLife: 1.2,
            // 粒子最大生存时间
            maximumParticleLife: 1000,
            // 粒子最小速度
            minimumSpeed: 1.0,
            // 粒子最大速度
            maximumSpeed: 10.0,
            // 粒子开始的大小
            startScale: 1.0,
            // 粒子结束的大小
            endScale: 5.0,
            // 粒子图像大小
            particleSize: 15,

        }

        //粒子对象
        this.particleSystem = null;

        this.emitterModelMatrix = new Cesium.Matrix4()

        this.translation = new Cesium.Cartesian3();

        this.rotation = new Cesium.Quaternion();

        this.hpr = new Cesium.HeadingPitchRoll();

        this.trs = new Cesium.TranslationRotationScale();
        //粒子速度
        this.speed = options.speed || 0
        // 粒子方向
        this.direction = options.direction || 0
        //粒子高度
        this.height = options.height || 0
        //粒子数据包含
        this.bstime = options.bstime || []

        //开始催化时间
        this.catalyze_start = new Date(options.startTime).getTime();

        // 结束催化时间
        this.catalyze_end = new Date(options.endTime).getTime();


        this.init(options.removecallback)
    }

    getDateTime(timevalue) {

        let year = timevalue.substr(0, 4)

        let month = timevalue.substr(4, 2)

        let day = timevalue.substr(6, 2)

        let hour = timevalue.substr(8, 2)

        let minute = timevalue.substr(10, 2)

        let second = timevalue.substr(12, 2)

        return year + "-" + month + "-" + day + " " + hour + ":" + minute + ":" + second
    }

    judgeTime(timevalue) {

        let height = 0

        for (let i = 0; i < this.bstime.length; i++) {

            let time = new Date(this.getDateTime(this.bstime[i].route_time)).getTime()
            if (String(time).substr(0, 10) == String(timevalue).substr(0, 10)) {
                height = this.bstime[i].route_coord_z
            }
        }
        return height
    }


    init(callback) {



        var particleSystem = this.scene.primitives.add(

            new Cesium.ParticleSystem({

                show: true,

                image: this.smoke,

                startColor: Cesium.Color.WHITE.withAlpha(0.7),

                endColor: Cesium.Color.GREY.withAlpha(0.0),

                startScale: this._viewModel.startScale,

                endScale: this._viewModel.endScale,

                minimumParticleLife: this._viewModel.minimumParticleLife,

                maximumParticleLife: this._viewModel.maximumParticleLife,

                minimumSpeed: this._viewModel.minimumSpeed,

                maximumSpeed: this._viewModel.maximumSpeed,

                imageSize: new Cesium.Cartesian2(

                    this._viewModel.particleSize,

                    this._viewModel.particleSize

                ),

                emissionRate: this._viewModel.emissionRate,

                lifetime: 16.0,

                emitter: new Cesium.CircleEmitter(2.0),

                updateCallback: applyGravity,

            })
        );


        this.particleSystem = particleSystem



        let self = this;

        /**
                     * 粒子系统的回调函数
                     * @param {*} particle 粒子对象
                     * @param {*} dt 时间
                     * 
                     */
        var gravityScratch = new Cesium.Cartesian3();
        function applyGravity(particle, dt) {

            var position = particle.position;

            var cartographic = self.scene.globe.ellipsoid.cartesianToCartographic(position);
            // var cartographic = Cesium.Cartographic.fromCartesian(particle.position);
            var lat = Cesium.Math.toDegrees(cartographic.latitude);
            let lon = Cesium.Math.toDegrees(cartographic.longitude);
            let height = cartographic.height;

            // 风速，单位可以是米 / 秒
            var windSpeed = self.speed;
            // 风向，转换为弧度
            var windDirection = Cesium.Math.toRadians(self.direction + 90);

            var velocityX = windSpeed * Math.cos(windDirection) * 0.01;

            var velocityY = windSpeed * Math.sin(windDirection) * 0.01;

            var lon1 = lon + velocityX * dt;
            // var lon1 = lon + 0.1;

            // var lat1 = lat;
            var lat1 = lat + velocityY * dt;

            var position1 = Cesium.Cartesian3.fromDegrees(lon1, lat1, height);
            var _x = (position1.x - position.x).toFixed(10);
            var _y = (position1.y - position.y).toFixed(10);
            var _z = (position1.z - position.z).toFixed(10);
            var velocityspeed = new Cesium.Cartesian3(_x, _y, _z);

            velocityspeed = Cesium.Cartesian3.normalize(velocityspeed, velocityspeed);

            particle.velocity = Cesium.Cartesian3.add(particle.velocity, velocityspeed, particle.velocity);



        }

        this.callbackPlane = function () {

            var time = self.viewer.clock.currentTime

            let startTime = new Date(Cesium.JulianDate.toDate(time))

            let newTime = startTime.getTime()

            if (newTime >= self.catalyze_start && newTime <= self.catalyze_end) {

                self.particleSystem.modelMatrix = self.computeModelMatrix(self.entity, time);

                self.particleSystem.emitterModelMatrix = self.computeEmitterModelMatrix();
                // self.height = self.judgeTime(newTime)

                self.particleSystem.minimumImageSize.x = self._viewModel.particleSize;

                self.particleSystem.minimumImageSize.y = self._viewModel.particleSize;

                self.particleSystem.maximumImageSize.x = self._viewModel.particleSize;

                self.particleSystem.maximumImageSize.y = self._viewModel.particleSize;

            } else {
                self.particleSystem.minimumImageSize.x = 0;

                self.particleSystem.minimumImageSize.y = 0;

                self.particleSystem.maximumImageSize.x = 0;

                self.particleSystem.maximumImageSize.y = 0;
            }

            if (newTime >= self.catalyze_end + (1000 * self._viewModel.maximumParticleLife)) {

                self.scene.preUpdate.removeEventListener(self.callbackPlane)

                self.scene.primitives.remove(self.particleSystem) //删除粒子对象
                self.particleSystem = null;

                callback?.("结束")

            }
        }
        this.scene.preUpdate.addEventListener(this.callbackPlane)
    }
    computeEmitterModelMatrix() {
        //从以度为单位的角度返回一个新的HeadingPitchRoll实例
        this.hpr = Cesium.HeadingPitchRoll.fromDegrees(0.0, 0.0, 0.0, this.hpr);
        //根据x，y和z坐标创建Cartesian3实例。
        this.trs.translation = Cesium.Cartesian3.fromElements(
            110.0,
            25.0,
            130.4,
            this.translation
        );
        //根据给定的航向，俯仰和横滚角计算旋转角度。标题是围绕负Z轴。螺距是绕负y轴的旋转。旋转是关于正x轴
        this.trs.rotation = Cesium.Quaternion.fromHeadingPitchRoll(this.hpr, this.rotation);
        //从 TranslationRotationScale 实例创建Matrix4实例。
        return Cesium.Matrix4.fromTranslationRotationScale(
            this.trs,
            this.emitterModelMatrix
        );
    }
    remove() {

        if (this.particleSystem) {

            this.viewer.scene.primitives.remove(this.particleSystem);

            this.particleSystem = null
        }
        if (this.callbackPlane) {

            this.scene.preUpdate.removeEventListener(this.callbackPlane)

            this.callbackPlane = null

        }
    }
    //计算粒子的局部坐标系
    // 粒子的回调函数
    computeModelMatrix(entity, time) {
        return entity.computeModelMatrix(time, new Cesium.Matrix4());
    }

    changePartuckeSystem(viewModel) {
        if (!this.particleSystem) {
            return
        }
        this.particleSystem.startScale = viewModel.startScale;

        this.particleSystem.endScale = viewModel.endScale;

        this.particleSystem.minimumParticleLife = viewModel.minimumParticleLife;

        this.particleSystem.maximumParticleLife = viewModel.maximumParticleLife;

        this.particleSystem.minimumSpeed = viewModel.minimumSpeed;

        this.particleSystem.maximumSpeed = viewModel.maximumSpeed;

        this.particleSystem.emissionRate = viewModel.emissionRate;

        this.particleSystem.imageSize = new Cesium.Cartesian2(

            viewModel.particleSize,

            viewModel.particleSize

        );
    }
}


Object.defineProperties(PlaneParticleSystem.prototype, {

    viewModel: {

        get: function () {
            return this._viewModel;
        },
        set: function (value) {
            this._viewModel = value;
            this.changePartuckeSystem(value)
        }
    },
    show: {
        get: function () {
            return Boolean(this.particleSystem?.show);
        },
        set: function (value) {
            if (this.particleSystem) {
                this.particleSystem.show = value;
            }
        }
    },
});

