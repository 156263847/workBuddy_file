// @ts-nocheck
// var loadText = require('../../Util/ajax/loadText')
// import loadText from "@/meteo/Ajax/loadText.js"
// import loadArrayBuffer from "@/meteo/Ajax/loadArrayBuffer.js"

import * as Cesium from "cesium"
import exploedWorkAlgorithm from "./exploedWorkAlgorithm.js"
import tailEfectWorkAlgorithm from "./tailEfectWorkAlgorithm.js"
import { getTrajectoryCoefficient } from "./coefficient.js"
import { GROUND_WORK_MODEL_URLS } from "./modelAssets.js"
import { createVelocityModelOrientation } from "./modelOrientation.js"

/**
 * @description 地面作业动画
 */
export default function GroundWorkAnimation(viewer = null, options = {}) {
    const runtimeConfig = typeof globalThis !== "undefined" ? globalThis.appConfig || {} : {};
    this.options = options;
    this.viewer = viewer;
    this.baseUrl = options.baseUrl ?? runtimeConfig.BaseURL ?? "";
    this.dataServerUrl = options.dataServerUrl ?? runtimeConfig.DATASERVER_URL ?? "";
    this.animationStart = options.startTime ?? "2015-03-25T16:00:00";
    this.segmentDurationSeconds = Math.max(1, Number(options.segmentDurationSeconds ?? 360));
    this.segmentOffsetSeconds = Math.max(0, Number(options.segmentOffsetSeconds ?? 1));
    this.cameraFlyTo = options.cameraFlyTo !== false;
    // Set false when model assets are unavailable but trajectory rendering is desired.
    this.modelVisible = options.modelVisible !== false;
    // Legacy Renying GLB files face local +Y while Cesium velocity orientation
    // uses local +X. Keep the correction configurable for custom model assets.
    this.modelHeadingOffset = Number(options.modelHeadingOffset ?? options.modelHeadingOffsetDegrees ?? 90);
    this.modelPitchOffset = Number(options.modelPitchOffset ?? options.modelPitchOffsetDegrees ?? 0);
    this.modelRollOffset = Number(options.modelRollOffset ?? options.modelRollOffsetDegrees ?? 0);
    this.coefficientType = options.coefficientType || "火箭*";
    this.coefficientTable = options.coefficientTable;
    this.coefficientInfo = null;
    // Undefined means "follow the trajectory peak". Supplying a number keeps
    // the legacy ability to trigger the explosion at a fixed clock offset.
    this.explosionOffsetSeconds = options.explosionOffsetSeconds === undefined
        ? undefined
        : Math.max(0, Number(options.explosionOffsetSeconds));
    this.explosionSequenceGapSeconds = Math.max(
        1,
        Number(options.explosionSequenceGapSeconds ?? this.segmentOffsetSeconds ?? 1)
    );
    this.explosionParticleOptions = options.explosionParticleOptions || {};
    this.tailEffectParticleOptions = options.tailEffectParticleOptions || {};
    /**
     *
     *@type {Cesium.Viewer}
     *@private
     */
    this.viewer = viewer;
    /**
     *
     *@type {Cesium.Entity}
     *@private
     */
    this._modelEntity = [];
    /**
     *
     *@type {Cesium.EntityCollection}
     *@private
     */
    this._pathEntity = viewer && typeof Cesium !== "undefined"
        ? new Cesium.EntityCollection()
        : null;
    /**
     *
     *@type {Array.<Number>}
     *@private
     */
    this.traceValue = null;
    /**
     *
     *@type {Array.<Array.<Number>>}
     *@private
     */
    this.pathSegments = [];
    /**
     *
     *@type {Array.<Array.<Number>>}
     *@private
     */
    this.pathSegmentColors = [];
    /**
     *
     *@type {String} 
     */
    this.modelUrl = GROUND_WORK_MODEL_URLS.rocket;
    /**
     *
     *@type {String|Function} 
     */
    this.stationDataUrl = "";
    /**
     *
     *@type {String} 
     */
    this.traceDataUrl = `${this.baseUrl}Assets/Csv/rocket_trace.csv`;
    this.traceList = [
        {
            "ID": 0,
            "Altitude": 0,
            "Elv": 85,
            "StartX": 543,
            "StartY": 5295,
            "HighX": 842,
            "HighY": 6335,
            "EndX": 946,
            "EndY": 6181,
            "TheoryX": 1499
        }, {
            "ID": 1,
            "Altitude": 0,
            "Elv": 80,
            "StartX": 1073,
            "StartY": 5197,
            "HighX": 1644,
            "HighY": 6200,
            "EndX": 1869,
            "EndY": 6023,
            "TheoryX": 2911
        }, {
            "ID": 2,
            "Altitude": 0,
            "Elv": 75,
            "StartX": 1591,
            "StartY": 5050,
            "HighX": 2393,
            "HighY": 5977,
            "EndX": 2757,
            "EndY": 5764,
            "TheoryX": 4191
        }, {
            "ID": 3,
            "Altitude": 0,
            "Elv": 70,
            "StartX": 2095,
            "StartY": 4865,
            "HighX": 3071,
            "HighY": 5673,
            "EndX": 3594,
            "EndY": 5415,
            "TheoryX": 5311
        }, {
            "ID": 4,
            "Altitude": 0,
            "Elv": 65,
            "StartX": 2572,
            "StartY": 4634,
            "HighX": 3672,
            "HighY": 5323,
            "EndX": 4370,
            "EndY": 4981,
            "TheoryX": 6256
        }, {
            "ID": 5,
            "Altitude": 0,
            "Elv": 60,
            "StartX": 3023,
            "StartY": 4358,
            "HighX": 4185,
            "HighY": 4885,
            "EndX": 5075,
            "EndY": 4508,
            "TheoryX": 7024
        }, {
            "ID": 6,
            "Altitude": 0,
            "Elv": 55,
            "StartX": 3441,
            "StartY": 4042,
            "HighX": 4585,
            "HighY": 4464,
            "EndX": 5703,
            "EndY": 3968,
            "TheoryX": 7623
        }, {
            "ID": 7,
            "Altitude": 500,
            "Elv": 85,
            "StartX": 551,
            "StartY": 5401,
            "HighX": 873,
            "HighY": 6578,
            "EndX": 972,
            "EndY": 6460,
            "TheoryX": 1567
        }, {
            "ID": 8,
            "Altitude": 500,
            "Elv": 80,
            "StartX": 1096,
            "StartY": 5317,
            "HighX": 1716,
            "HighY": 6436,
            "EndX": 1922,
            "EndY": 6297,
            "TheoryX": 3042
        }, {
            "ID": 9,
            "Altitude": 500,
            "Elv": 75,
            "StartX": 1628,
            "StartY": 5182,
            "HighX": 2503,
            "HighY": 6204,
            "EndX": 2836,
            "EndY": 6029,
            "TheoryX": 4379
        }, {
            "ID": 10,
            "Altitude": 500,
            "Elv": 70,
            "StartX": 2143,
            "StartY": 4993,
            "HighX": 3205,
            "HighY": 5895,
            "EndX": 3698,
            "EndY": 5668,
            "TheoryX": 5545
        }, {
            "ID": 11,
            "Altitude": 500,
            "Elv": 65,
            "StartX": 2632,
            "StartY": 4756,
            "HighX": 3825,
            "HighY": 5519,
            "EndX": 4499,
            "EndY": 5221,
            "TheoryX": 6525
        }, {
            "ID": 12,
            "Altitude": 500,
            "Elv": 60,
            "StartX": 3096,
            "StartY": 4473,
            "HighX": 4337,
            "HighY": 5019,
            "EndX": 5225,
            "EndY": 4714,
            "TheoryX": 7323
        }, {
            "ID": 13,
            "Altitude": 500,
            "Elv": 55,
            "StartX": 3520,
            "StartY": 4149,
            "HighX": 4752,
            "HighY": 4622,
            "EndX": 5873,
            "EndY": 4118,
            "TheoryX": 7939
        }, {
            "ID": 14,
            "Altitude": 1000,
            "Elv": 85,
            "StartX": 564,
            "StartY": 5542,
            "HighX": 913,
            "HighY": 6837,
            "EndX": 999,
            "EndY": 6750,
            "TheoryX": 1639
        }, {
            "ID": 15,
            "Altitude": 1000,
            "Elv": 80,
            "StartX": 1121,
            "StartY": 5456,
            "HighX": 1787,
            "HighY": 6688,
            "EndX": 1977,
            "EndY": 6582,
            "TheoryX": 3181
        }, {
            "ID": 16,
            "Altitude": 1000,
            "Elv": 75,
            "StartX": 1666,
            "StartY": 5318,
            "HighX": 2607,
            "HighY": 6444,
            "EndX": 2918,
            "EndY": 6306,
            "TheoryX": 4578
        }, {
            "ID": 17,
            "Altitude": 1000,
            "Elv": 70,
            "StartX": 2192,
            "StartY": 5123,
            "HighX": 3347,
            "HighY": 6121,
            "EndX": 3807,
            "EndY": 5898,
            "TheoryX": 5793
        }, {
            "ID": 18,
            "Altitude": 1000,
            "Elv": 65,
            "StartX": 2693,
            "StartY": 4881,
            "HighX": 3984,
            "HighY": 5727,
            "EndX": 4632,
            "EndY": 5472,
            "TheoryX": 6813
        }, {
            "ID": 19,
            "Altitude": 1000,
            "Elv": 60,
            "StartX": 3164,
            "StartY": 4591,
            "HighX": 4528,
            "HighY": 5279,
            "EndX": 5381,
            "EndY": 4935,
            "TheoryX": 7639
        }, {
            "ID": 20,
            "Altitude": 1000,
            "Elv": 55,
            "StartX": 3602,
            "StartY": 4259,
            "HighX": 4951,
            "HighY": 4788,
            "EndX": 6049,
            "EndY": 4331,
            "TheoryX": 8272
        }, {
            "ID": 21,
            "Altitude": 1500,
            "Elv": 85,
            "StartX": 577,
            "StartY": 5690,
            "HighX": 956,
            "HighY": 7111,
            "EndX": 1027,
            "EndY": 7052,
            "TheoryX": 1715
        }, {
            "ID": 22,
            "Altitude": 1500,
            "Elv": 80,
            "StartX": 1148,
            "StartY": 5602,
            "HighX": 1879,
            "HighY": 6953,
            "EndX": 2032,
            "EndY": 6878,
            "TheoryX": 3328
        }, {
            "ID": 23,
            "Altitude": 1500,
            "Elv": 75,
            "StartX": 1705,
            "StartY": 5458,
            "HighX": 2729,
            "HighY": 6698,
            "EndX": 3002,
            "EndY": 6594,
            "TheoryX": 4788
        }, {
            "ID": 24,
            "Altitude": 1500,
            "Elv": 70,
            "StartX": 2243,
            "StartY": 5260,
            "HighX": 3495,
            "HighY": 6359,
            "EndX": 3917,
            "EndY": 6209,
            "TheoryX": 6057
        }, {
            "ID": 25,
            "Altitude": 1500,
            "Elv": 65,
            "StartX": 2757,
            "StartY": 5011,
            "HighX": 4152,
            "HighY": 5946,
            "EndX": 4769,
            "EndY": 5732,
            "TheoryX": 7118
        }, {
            "ID": 26,
            "Altitude": 1500,
            "Elv": 60,
            "StartX": 3239,
            "StartY": 4713,
            "HighX": 4732,
            "HighY": 5477,
            "EndX": 5541,
            "EndY": 5177,
            "TheoryX": 7973
        }, {
            "ID": 27,
            "Altitude": 1500,
            "Elv": 55,
            "StartX": 3686,
            "StartY": 4373,
            "HighX": 5160,
            "HighY": 4964,
            "EndX": 6231,
            "EndY": 4553,
            "TheoryX": 8624
        }, {
            "ID": 28,
            "Altitude": 2000,
            "Elv": 85,
            "StartX": 591,
            "StartY": 5841,
            "HighX": 996,
            "HighY": 7402,
            "EndX": 1057,
            "EndY": 7367,
            "TheoryX": 1797
        }, {
            "ID": 29,
            "Altitude": 2000,
            "Elv": 80,
            "StartX": 1175,
            "StartY": 5750,
            "HighX": 1955,
            "HighY": 7237,
            "EndX": 2092,
            "EndY": 7191,
            "TheoryX": 3486
        }, {
            "ID": 30,
            "Altitude": 2000,
            "Elv": 75,
            "StartX": 1746,
            "StartY": 5604,
            "HighX": 2856,
            "HighY": 6968,
            "EndX": 3091,
            "EndY": 6895,
            "TheoryX": 5013
        }, {
            "ID": 31,
            "Altitude": 2000,
            "Elv": 70,
            "StartX": 2298,
            "StartY": 5399,
            "HighX": 3657,
            "HighY": 6612,
            "EndX": 4035,
            "EndY": 6496,
            "TheoryX": 6337
        }, {
            "ID": 32,
            "Altitude": 2000,
            "Elv": 65,
            "StartX": 2822,
            "StartY": 5145,
            "HighX": 4347,
            "HighY": 6178,
            "EndX": 4912,
            "EndY": 6004,
            "TheoryX": 7442
        }, {
            "ID": 33,
            "Altitude": 2000,
            "Elv": 60,
            "StartX": 3319,
            "StartY": 4840,
            "HighX": 4931,
            "HighY": 5686,
            "EndX": 5708,
            "EndY": 5430,
            "TheoryX": 8327
        }, {
            "ID": 34,
            "Altitude": 2000,
            "Elv": 55,
            "StartX": 3773,
            "StartY": 4491,
            "HighX": 5378,
            "HighY": 5149,
            "EndX": 6419,
            "EndY": 4785,
            "TheoryX": 8996
        }, {
            "ID": 35,
            "Altitude": 2000,
            "Elv": 85,
            "StartX": 606,
            "StartY": 5999,
            "HighX": 1047,
            "HighY": 7712,
            "EndX": 1088,
            "EndY": 7695,
            "TheoryX": 1882
        }, {
            "ID": 36,
            "Altitude": 2500,
            "Elv": 80,
            "StartX": 1204,
            "StartY": 5905,
            "HighX": 2052,
            "HighY": 7538,
            "EndX": 2153,
            "EndY": 7509,
            "TheoryX": 3653
        }, {
            "ID": 37,
            "Altitude": 2500,
            "Elv": 75,
            "StartX": 1789,
            "StartY": 5756,
            "HighX": 2978,
            "HighY": 7254,
            "EndX": 3182,
            "EndY": 7208,
            "TheoryX": 5252
        }, {
            "ID": 38,
            "Altitude": 2500,
            "Elv": 70,
            "StartX": 2353,
            "StartY": 5546,
            "HighX": 3813,
            "HighY": 6864,
            "EndX": 4254,
            "EndY": 6797,
            "TheoryX": 6636
        }, {
            "ID": 39,
            "Altitude": 2500,
            "Elv": 65,
            "StartX": 2891,
            "StartY": 5284,
            "HighX": 4532,
            "HighY": 6424,
            "EndX": 5060,
            "EndY": 6288,
            "TheoryX": 7787
        }, {
            "ID": 40,
            "Altitude": 2500,
            "Elv": 60,
            "StartX": 3385,
            "StartY": 4971,
            "HighX": 5126,
            "HighY": 5907,
            "EndX": 5880,
            "EndY": 5714,
            "TheoryX": 8704
        }, {
            "ID": 41,
            "Altitude": 2500,
            "Elv": 55,
            "StartX": 3863,
            "StartY": 4613,
            "HighX": 5580,
            "HighY": 5345,
            "EndX": 6614,
            "EndY": 5069,
            "TheoryX": 9391
        }, {
            "ID": null,
            "Altitude": null,
            "Elv": null,
            "StartX": null,
            "StartY": null,
            "HighX": null,
            "HighY": null,
            "EndX": null,
            "EndY": null,
            "TheoryX": null
        }]
    // this.traceList = null;
    this.stationList = null;
    this.ready = false;
    // The old Cesium.when.defer API is not available in current Cesium builds.
    // Initialization is synchronous today, so expose a standard Promise.
    this.readyPromise = Promise.resolve(this);
    /**
     *
     *@type {Number} 
     */
    this.modelScale = 4;
    /**
     *
     *@type {Number} 
     */
    this.minimumPixelSize = 64;

    this.onSegmentCompleted = new Cesium.Event();
    this._showPath = true;
    this._trackModel = true;
    this.onTrackModelPropertyChanged = new Cesium.Event();

    //粒子爆炸
    this.exploedWork = null;
    this.pathLine = []
    //尾部特效
    this.tailEfectWork = null;
    this.tailEfectWorks = [];
    this.loaded = false;
}

function toJulianDate(value) {
    if (value && typeof value.clone === "function") {
        return value.clone();
    }
    const date = value instanceof Date ? value : new Date(value);
    if (Number.isNaN(date.getTime())) {
        throw new TypeError(`Invalid animation start time: ${String(value)}`);
    }
    return Cesium.JulianDate.fromDate(date);
}

function setViewerAnimating(viewer, shouldAnimate) {
    if (!viewer?.clock) return;
    viewer.clock.shouldAnimate = shouldAnimate;
    const clockViewModel = viewer.animation?.viewModel?.clockViewModel;
    if (clockViewModel) clockViewModel.shouldAnimate = shouldAnimate;
}

function resetViewerClock(viewer) {
    if (!viewer?.clock?.startTime) return;
    viewer.clock.currentTime = viewer.clock.startTime.clone();
}

function zoomViewerTimeline(viewer, start, stop) {
    if (typeof viewer?.timeline?.zoomTo === "function") {
        viewer.timeline.zoomTo(start, stop);
    }
}

GroundWorkAnimation.prototype = /** @type {any} */ ({
    /// <summary>
    /// 根据海拔 俯仰角 得到轨迹
    /// </summary>
    /// <param name="height">海拔</param>
    /// <param name="pitchAngle">俯仰角 只能输入55到85  5的倍数</param>
    /// <param name="x1"></param>
    /// <param name="y1"></param>
    /// <param name="x2"></param>
    /// <param name="y2"></param>
    /// <param name="x3"></param>
    /// <param name="y3"></param>
    /// <param name="tx"></param>
    getTrack: function (height, pitchAngle) {
        const numericHeight = Number(height);
        const numericPitch = Number(pitchAngle);
        if (!Number.isFinite(numericHeight) || !Number.isFinite(numericPitch) || !Array.isArray(this.traceList)) {
            return null;
        }

        const tracks = this.traceList.filter((item) => Number.isFinite(Number(item?.Altitude)) && Number.isFinite(Number(item?.Elv)));
        if (tracks.length === 0) return null;

        const availableHeights = [...new Set(tracks.map((item) => Number(item.Altitude)))].sort((left, right) => left - right);
        const selectedHeight = availableHeights.reduce(
            (selected, candidate) => candidate <= numericHeight ? candidate : selected,
            availableHeights[0]
        );
        const heightTracks = tracks.filter((item) => Number(item.Altitude) === selectedHeight);
        const track = heightTracks.reduce((closest, item) => {
            if (!closest) return item;
            return Math.abs(Number(item.Elv) - numericPitch) < Math.abs(Number(closest.Elv) - numericPitch) ? item : closest;
        }, null);

        if (!track) return null;
        const values = [track.StartX, track.StartY, track.HighX, track.HighY, track.EndX, track.EndY, track.TheoryX];
        if (!values.every((value) => Number.isFinite(Number(value)))) return null;

        return {
            x1: Number(track.StartX),
            y1: Number(track.StartY),
            x2: Number(track.HighX),
            y2: Number(track.HighY),
            x3: Number(track.EndX),
            y3: Number(track.EndY),
            tx: Number(track.TheoryX)
        }
    },
    getCoefficient: function (height) {
        return getTrajectoryCoefficient(this.coefficientType, height, this.coefficientTable);
    },
    applyTrajectoryCoefficient: function (track, height) {
        const coefficientInfo = this.getCoefficient(height);
        const factor = coefficientInfo.coefficient;
        this.coefficientInfo = coefficientInfo;
        return {
            ...track,
            y1: track.y1 * factor,
            y2: track.y2 * factor,
            y3: track.y3 * factor
        };
    },
    init: function (viewer) {
        if (!viewer) {
            throw new TypeError("GroundWorkAnimation requires a Cesium viewer");
        }
        var that = this;
        this.viewer = viewer;
        if (!this._pathEntity) {
            this._pathEntity = new Cesium.EntityCollection();
        }
        that.ready = true;
        const effectOptions = {
            baseUrl: this.baseUrl,
            modelVisible: this.modelVisible,
            modelHeadingOffset: this.modelHeadingOffset,
            modelPitchOffset: this.modelPitchOffset,
            modelRollOffset: this.modelRollOffset
        };
        this.exploedWork = new exploedWorkAlgorithm(viewer, {
            ...effectOptions,
            ...this.explosionParticleOptions
        })
        this.effectOptions = effectOptions;
        this.tailEfectWork = null;
        this.tailEfectWorks = [];
        this.readyPromise = Promise.resolve(this);

        // 去除请求操作
        // loadArrayBuffer(that.traceDataUrl).then(function (buffer) {
        //     that.csvReader = new MeteoLib.Data.Csv.CsvReader(buffer);
        //     that.csvReader.headerRowNo = 1;
        //     that.csvReader.read();
        //     that.traceList = that.csvReader.transformUseHeader(that.csvReader.rows);

        //     for (var i = 0; i < that.traceList.length; i++) {
        //         for (var p in that.traceList[i]) {
        //             if (that.traceList[i].hasOwnProperty(p)) {
        //                 that.traceList[i][p] = parseFloat(that.traceList[i][p]);
        //             }
        //         }
        //     }

        //     // var promise;
        //     // if (that.isSoapWebservice) {
        //     //     promise = MeteoLib.Data.Server.Asmx.jqueryAjax(
        //     //         that.stationDataUrl, {},
        //     //         "application/json"
        //     //     );
        //     // } else if (typeof that.stationDataUrl == 'string') {
        //     //     promise = loadText(that.stationDataUrl).then(function (txt) {
        //     //         return eval('(' + txt + ')')
        //     //     })
        //     // } else if (typeof that.stationDataUrl == 'function') {
        //     //     promise = that.stationDataUrl()
        //     // }
        //     // promise.then(function (stations) {
        //     //     if (typeof stations === 'string') {
        //     //         stations = eval("(" + stations + ")");
        //     //     }
        //     //     that.stationList = stations;

        //     that.ready = true;
        //     that.readyPromise.resolve(that);
        //     // }).otherwise(function (err) {

        //     //     that.readyPromise.reject(err);
        //     // });
        // }).otherwise(function (err) {

        //     that.readyPromise.reject(err);
        // });
    },
    start: function () {
        setViewerAnimating(this.viewer, true);
    },
    pause: function () {
        setViewerAnimating(this.viewer, false);
    },
    resume: function () {
        setViewerAnimating(this.viewer, true);
    },
    stop: function () {
        setViewerAnimating(this.viewer, false);
        this.exploedWork?.removePreUpdateEvent();
        this.tailEfectWorks.forEach((effect) => effect.removePreUpdateEvent());
        resetViewerClock(this.viewer);
    },
    unload: function () {
        var wasLoaded = this.loaded;
        this.exploedWork?.removePreUpdateEvent();
        this.tailEfectWorks.forEach((effect) => effect.removePreUpdateEvent());
        this.tailEfectWorks = [];
        this.tailEfectWork = null;
        this.viewer.trackedEntity = undefined;
        if (this._modelEntity) {
            for (let index = 0; index < this._modelEntity.length; index++) {
                this.viewer.entities.remove(this._modelEntity[index]);
            }
            this._modelEntity = [];
        }
        if (this._pathEntity) {
            for (var i = 0; i < this._pathEntity.values.length; i++) {
                this.viewer.entities.remove(this._pathEntity.values[i]);
            }
            this._pathEntity.removeAll();
        }
        this.pathSegmentColors = [];
        this.pathSegments = [];
        this.coefficientInfo = null;
        if (wasLoaded) {
            var start = Cesium.JulianDate.fromDate(new Date());
            var stop = Cesium.JulianDate.addDays(start, 1, new Cesium.JulianDate())
            this.viewer.clock.startTime = start.clone();
            this.viewer.clock.stopTime = stop.clone();
            this.viewer.clock.currentTime = start.clone();
            this.viewer.clock.multiplier = 1;
            zoomViewerTimeline(this.viewer, start, stop);
            setViewerAnimating(this.viewer, false);
            // this.viewer.animation.viewModel.playRealtimeViewModel.toggled = true;
        }
        this.loaded = false;
        this.pathLine = [];
    },
    load: function (mloadPosition, direction, elevation, num) {
        /// <summary>
        /// 加载模拟对象
        /// 先根据海拔和仰角 查询轨迹，读入数据，在结合朝向角+经纬度 计算轨迹 ,设置模型路径，
        /// </summary>
        /// <param name="height">海拔</param>
        /// <param name="pitchAngle">朝向角</param>
        /// <param name="elevation">仰角</param>

        if (!this.ready) {
            return;
        }
        if (!mloadPosition || !Number.isFinite(Number(mloadPosition.X)) ||
            !Number.isFinite(Number(mloadPosition.Y)) || !Number.isFinite(Number(mloadPosition.Z)) ||
            !Number.isFinite(Number(direction)) || !Number.isFinite(Number(elevation))) {
            throw new TypeError("GroundWorkAnimation.load received invalid position or trajectory parameters");
        }
        num = Math.max(1, Math.floor(Number(num) || 1));
        if (this.loaded) {
            this.unload();
        }
        this.loadTraceValue(mloadPosition.Z, elevation);
        if (!this.traceValue || this.traceValue.some((point) => !point.every(Number.isFinite))) {
            throw new Error("Unable to calculate a valid ground-work trajectory");
        }
        this.loadTrace(mloadPosition.Y, mloadPosition.X, mloadPosition.Z, direction); //加载轨迹线

        // for (let index = 0; index < num; index++) {
        //     this.tailEfectWork[index] = new tailEfectWorkAlgorithm(this.viewer)
        // }
        this._setPath(mloadPosition, num); //设置动画路径
        if (this.pathSegmentColors.length == 2) {
            this.loadExploedWork(num)
        }
        this.loaded = true;
    },

    loadTraceValue: function (height, elevation) {

    },
    loadTrace: function (lat, lon, height, direction) {

    },
    _setPath: function (rocketposition, num) {
        var viewer = this.viewer;
        var that = this;
        var timeSpan = this.segmentDurationSeconds;
        var start = toJulianDate(this.animationStart);
        var pathDuration = timeSpan + Math.max(0, num - 1) * this.segmentOffsetSeconds;
        var simulationDuration = pathDuration;
        if (this.pathSegmentColors.length === 2) {
            const explosionOffsetSeconds = this.getExplosionOffsetSeconds();
            const explosionDurationSeconds = this.getExplosionDurationSeconds();
            simulationDuration = Math.max(
                simulationDuration,
                explosionOffsetSeconds + Math.max(0, num - 1) * this.explosionSequenceGapSeconds + explosionDurationSeconds
            );
        }
        var stop = Cesium.JulianDate.addSeconds(start, simulationDuration, new Cesium.JulianDate());
        this.animationStartTime = start.clone();
        this.animationStopTime = stop.clone();

        for (let index = 0; index < num; index++) {
            var start1 = Cesium.JulianDate.addSeconds(start, index * this.segmentOffsetSeconds, new Cesium.JulianDate());
            var stop1 = Cesium.JulianDate.addSeconds(start1, timeSpan, new Cesium.JulianDate());
            var position = this._makePositions(start1, timeSpan);
            var modelEntity = viewer.entities.add({
                availability: new Cesium.TimeIntervalCollection([new Cesium.TimeInterval({
                    start: start1,
                    stop: stop1
                })]),
                position: position,
                orientation: createVelocityModelOrientation(position, {
                    modelHeadingOffset: this.modelHeadingOffset,
                    modelPitchOffset: this.modelPitchOffset,
                    modelRollOffset: this.modelRollOffset
                }),
                model: this.modelVisible ? {
                    show: true,
                    uri: this.modelUrl,
                    scale: this.modelScale,
                    minimumPixelSize: this.minimumPixelSize
                } : undefined,
                path: {
                    show: new Cesium.CallbackProperty(function () {

                        if (that.viewer.trackedEntity == undefined && that.trackModel) {
                            that.trackModel = false;
                            that.onTrackModelPropertyChanged.raiseEvent(that.trackModel);
                        }

                        return that._showPath;
                    }, false),
                    resolution: 1,
                    material: new Cesium.PolylineGlowMaterialProperty({
                        glowPower: 0.1,
                        color: Cesium.Color.RED
                    }),
                    width: 10
                }
            });
            this._modelEntity.push(modelEntity);
            // Rocket trajectories have a smoke trail and deploy a parachute in
            // the descent phase. Each shot gets its own particle lifecycle.
            if (this.pathSegmentColors.length === 3) {
                this.loadtailEfect(start1, stop1, position, index)
            }
        }
        //Compute the entity position property.

        //Actually create the entity
        this._pathEntity.removeAll();
        this.pathLine = []
        for (var i = 0; i < this.pathSegments.length; i++) {
            var line = this.pathSegments[i];
            var color = [255, 0, 0, 255];
            if (this.pathSegmentColors && this.pathSegmentColors.length - 1 >= i) {
                color = this.pathSegmentColors[i];
            }
            color = Cesium.Color.fromBytes(color[0], color[1], color[2], color[3]);
            var segEntity = viewer.entities.add({
                polyline: {
                    positions: Cesium.Cartesian3.fromDegreesArrayHeights(line),
                    material: color
                }
            });
            this.pathLine.push(segEntity)
            this._pathEntity.add(segEntity);
        }
        if (this.cameraFlyTo) viewer.camera.flyTo({
            destination: Cesium.Cartesian3.fromDegrees(rocketposition.X, rocketposition.Y - 0.2, 6000),
            // destination: Cesium.Cartesian3.fromDegrees(116.276, 36.735, 6000),  //测试
            orientation: {
                heading: Cesium.Math.toRadians(0), // east, default value is 0.0 (north)
                pitch: Cesium.Math.toRadians(-9), // default value (looking down)
                roll: 0.0 // default value
            }
        })

        //viewer.trackedEntity = this._trackModel ? modelEntity : undefined;
        //Make sure viewer is at the desired time.
        viewer.clock.startTime = start.clone(); //开始时间
        viewer.clock.stopTime = stop.clone(); //结束时间
        viewer.clock.currentTime = start.clone(); //当前时间
        //viewer.clock.clockRange = Cesium.ClockRange.LOOP_STOP; //Loop at the end
        // viewer.clock.multiplier = 50;
        //Set timeline to simulation bounds
        zoomViewerTimeline(viewer, start, stop);
        setViewerAnimating(viewer, false);
        // this._modelEntity = modelEntity;
        this._setPathVisibility(this._showPath);
    },
    _setPathVisibility: function (show) {
        if (!this._pathEntity) {
            return;
        }
        this._pathEntity.values.forEach((entity) => {
            entity.show = show;
        });
    },
    _makePositions: function (start, timeSpan) {
        var line = null;
        var path = [];
        if (this.pathSegments.length > 1) {
            for (var i = 0; i < this.pathSegments.length - 1; i++) {
                line = this.pathSegments[i];
                for (var j = 0; j < line.length - 3; j++) {
                    path.push(line[j]);
                }
            }
        }

        if (this.pathSegments.length === 0) {
            throw new Error("Cannot create animation positions without path segments");
        }
        line = this.pathSegments[this.pathSegments.length - 1];
        for (var i = 0; i < line.length; i++) {
            path.push(line[i]);
        }

        this.keypointDic = {};
        var keypointList = Cesium.Cartesian3.fromDegreesArrayHeights(path);
        var timeIncrement = keypointList.length > 1 ? timeSpan / (keypointList.length - 1) : 0;
        var property = new Cesium.SampledPositionProperty();

        for (var i = 0; i < keypointList.length; i += 1) {
            var keypoint = keypointList[i]
            var time = Cesium.JulianDate.addSeconds(start, timeIncrement * i, new Cesium.JulianDate());

            property.addSample(time, keypoint);
            // Cesium's default formatter reads a private ClockViewModel and
            // relies on an internal `this` binding. Keep this SDK path
            // independent from optional Viewer animation controls.
            var timeStr = Cesium.JulianDate.toDate(time).toISOString();
            this.keypointDic[timeStr] = keypoint;
        }
        return property;
    },
    parseStationTree: function (stationList) {

        var stTree = [];
        var province = {};
        var city = {};
        var county = {};
        var station = {};

        for (var i = 0; i < stationList.length; i++) {
            var st = stationList[i];
            var cityKey = `${st.Province}/${st.City}`;
            var countyKey = `${cityKey}/${st.County}`;
            if (!province[st.Province]) {
                province[st.Province] = {
                    "text": st.Province,
                    "value": st.Province,
                    "children": []
                };
                stTree.push(province[st.Province]);
            }
            if (!city[cityKey]) {
                city[cityKey] = {
                    "text": st.City,
                    "value": st.City,
                    "children": [],
                };
                province[st.Province].children.push(city[cityKey]);
            }
            if (!county[countyKey]) {
                county[countyKey] = {
                    "text": st.County,
                    "value": st.County,
                    "children": []
                };
                city[cityKey].children.push(county[countyKey]);
            }
            county[countyKey].children.push({
                "text": st.Name,
                "value": st.ID
            });
            station[st.ID] = st;

        }
        this.province = province;
        this.city = city;
        this.county = county;
        this.station = station;
        return stTree;
    },
    loadtailEfect(start, stop, position, num) {
        const effect = new tailEfectWorkAlgorithm(this.viewer, {
            ...(this.effectOptions || {}),
            ...this.tailEffectParticleOptions,
            modelUrl: this.options?.parachuteModelUrl
        });
        effect.addClockEventListener(start, stop, position, this.pathSegmentColors.length);
        effect.shotIndex = num;
        this.tailEfectWorks.push(effect);
        this.tailEfectWork ||= effect;
    },
    getTrajectoryPeak: function () {
        let peak = null;
        for (const line of this.pathSegments) {
            for (let index = 0; index <= line.length - 3; index += 3) {
                const height = Number(line[index + 2]);
                if (!peak || height > peak.height) {
                    peak = {
                        longitude: Number(line[index]),
                        latitude: Number(line[index + 1]),
                        height
                    };
                }
            }
        }
        return peak;
    },
    getExplosionOffsetSeconds: function () {
        if (Number.isFinite(this.explosionOffsetSeconds)) return this.explosionOffsetSeconds;
        if (!Array.isArray(this.traceValue) || this.traceValue.length < 2) return this.segmentDurationSeconds;
        let peakIndex = 0;
        for (let index = 1; index < this.traceValue.length; index++) {
            if (Number(this.traceValue[index]?.[1]) > Number(this.traceValue[peakIndex]?.[1])) peakIndex = index;
        }
        return this.segmentDurationSeconds * peakIndex / (this.traceValue.length - 1);
    },
    getExplosionDurationSeconds: function () {
        return Math.max(
            0.1,
            Number(this.explosionParticleOptions.durationSeconds ?? Math.min(18, this.segmentDurationSeconds))
        );
    },
    loadExploedWork: function (num) {
        const peak = this.getTrajectoryPeak();
        if (!peak) return;
        const position = Cesium.Cartesian3.fromDegrees(peak.longitude, peak.latitude, peak.height);
        this.exploedWork.addClockEventListener(position, num, this.pathLine, this.animationStartTime, {
            offsetSeconds: this.getExplosionOffsetSeconds(),
            durationSeconds: this.getExplosionDurationSeconds(),
            sequenceGapSeconds: this.explosionSequenceGapSeconds
        })
    }
});
Object.defineProperties(GroundWorkAnimation.prototype, {
    showPath: {
        get: function () {
            return this._showPath;
        },
        set: function (val) {
            this._showPath = val;
            this._setPathVisibility(val);
        }
    },
    trackModel: {
        get: function () {
            return this._trackModel;
        },
        set: function (val) {
            this._trackModel = val;
            if (this._modelEntity.length > 0) {
                this.viewer.trackedEntity = this._trackModel ? this._modelEntity[0] : undefined;
            }
        }
    }

})
