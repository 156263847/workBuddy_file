import * as Cesium from "cesium"
import PlaneParticleSystem from "./particleSystem.js"

import { GROUND_WORK_MODEL_URLS } from "./modelAssets.js";

function setViewerAnimating(viewer, shouldAnimate) {
    if (!viewer?.clock) return;
    viewer.clock.shouldAnimate = shouldAnimate;
    const clockViewModel = viewer.animation?.viewModel?.clockViewModel;
    if (clockViewModel) clockViewModel.shouldAnimate = shouldAnimate;
}

export default class OvenWork {
    constructor(viewer, options = {}) {
        this.viewer = viewer;
        const runtimeConfig = typeof globalThis !== "undefined" ? globalThis.appConfig || {} : {};
        this.baseUrl = options.baseUrl ?? runtimeConfig.BaseURL ?? "";
        this.modelVisible = options.modelVisible !== false;
        this.smokeUrl = options.smokeUrl;
        /**
        *
        *@type {String} 
        */
        this.modelUrl = options.modelUrl || GROUND_WORK_MODEL_URLS.oven;

        this._yanluData = []

        this._viewModel = {
            //每秒发射的粒子数。数值越大，越浓密
            emissionRate: 50,

            gravity: 0.0,

            minimumParticleLife: 1.2,

            maximumParticleLife: 100,

            minimumSpeed: 0.5,

            maximumSpeed: 20.0,

            startScale: 1,

            endScale: 2.0,

            particleSize: 15,

            ...(options.particleOptions || {})
        }

        this._speed = Number(options.windSpeed ?? options.speed ?? 1)

        this._direction = Number(options.windDirection ?? options.direction ?? 100)

        this.startTime = "2015-03-25 16:05:42";

        this.endTime = "2015-03-26 16:05:42";

        this.yanluEntity = [];

        this.particleSystem = [];

        this.show = true;

    }
    init() {
        if (this.yanluEntity.length || this.particleSystem.length) {
            this.remove();
        }

        const start = Cesium.JulianDate.fromDate(new Date(this.startTime));
        const stop = Cesium.JulianDate.fromDate(new Date(this.endTime));
        let firstPoint;

        for (let index = 0; index < this._yanluData.length; index++) {
            const point = this._yanluData[index];
            firstPoint ||= point;
            let property = new Cesium.SampledPositionProperty();

            let position = Cesium.Cartesian3.fromDegrees(point.lon, point.lat, point.height);
            property.addSample(start, position);
            property.addSample(stop, position);

            let yanlu = this.viewer.entities.add({
                show: this.show,
                availability: new Cesium.TimeIntervalCollection([
                    new Cesium.TimeInterval({
                        start: start,
                        stop: stop,
                    }),
                ]),

                position: property,
                orientation: new Cesium.VelocityOrientationProperty(property),
                model: this.modelVisible ? {
                    uri: this.modelUrl,
                } : undefined,
                // distanceDisplayCondition: new Cesium.DistanceDisplayCondition(0, 5e5),
            });

            this.yanluEntity.push(yanlu);

            let particleSys = new PlaneParticleSystem(
                {

                    viewer: this.viewer,
                    baseUrl: this.baseUrl,
                    smokeUrl: this.smokeUrl,

                    entity: yanlu,

                    viewModel: this._viewModel,

                    speed: this._speed,

                    direction: this._direction,

                    startTime: this.startTime,

                    endTime: this.endTime,

                    removecallback: function (res) {
                        console.log(res)
                    },
                }
            );

            this.particleSystem.push(particleSys);
        }

        if (!firstPoint) {
            return;
        }
        this.viewer.camera.flyTo({
            destination: Cesium.Cartesian3.fromDegrees(firstPoint.lon, firstPoint.lat - 0.05, 1000),
            orientation: {
                heading: Cesium.Math.toRadians(0),
                pitch: Cesium.Math.toRadians(-9),
                roll: 0.0
            }
        });
        this.viewer.clock.startTime = start.clone();
        this.viewer.clock.stopTime = stop.clone();
        if (typeof this.viewer.timeline?.zoomTo === "function") {
            this.viewer.timeline.zoomTo(start, stop);
        }
        const currentTime = Cesium.JulianDate.addSeconds(start, 3600, new Cesium.JulianDate());
        this.viewer.clock.currentTime = Cesium.JulianDate.lessThan(currentTime, stop)
            ? currentTime
            : stop.clone();
        this.viewer.clock.multiplier = 2;
    }
    changeParticleSpeed() {
        this.particleSystem.forEach((item) => {
            // item.changePartuckeSystem(this._viewModel)
            item.speed = Number(this._speed)
        })
    }
    changeParticleDirection() {
        this.particleSystem.forEach((item) => {
            // item.changePartuckeSystem(this._viewModel)
            item.direction = Number(this._direction)
        })
    }
    start() {
        setViewerAnimating(this.viewer, true);
    }
    pause() {
        setViewerAnimating(this.viewer, false);
    }
    resume() {
        setViewerAnimating(this.viewer, true);
    }
    stop() {
        setViewerAnimating(this.viewer, false);
        this.remove()
        if (this.viewer.clock?.startTime) {
            this.viewer.clock.currentTime = this.viewer.clock.startTime.clone();
        }
    }

    remove() {

        if (this.yanluEntity.length > 0) {
            this.yanluEntity.forEach((item) => {
                this.viewer.entities.remove(item)
            })
            this.yanluEntity = []
        }
        if (this.particleSystem.length > 0) {
            this.particleSystem.forEach((item) => {
                item.remove()
            })
            this.particleSystem = []
        }

    }


}

Object.defineProperties(OvenWork.prototype, {
    viewModel: {
        get: function () {
            return this._viewModel;
        },
        set: function (value) {
            this._viewModel = value;
        },
    },
    speed: {
        get: function () {
            return this._speed;
        },
        set: function (value) {
            this._speed = value;
            this.changeParticleSpeed()
        },
    },
    direction: {
        get: function () {
            return this._direction;
        },
        set: function (value) {
            this._direction = value;
            this.changeParticleDirection()
        },
    },
    yanluData: {
        get: function () {
            return this._yanluData;
        },
        set: function (value) {
            this._yanluData = value;
            this.remove()
            this.init()
        },
    },
})


