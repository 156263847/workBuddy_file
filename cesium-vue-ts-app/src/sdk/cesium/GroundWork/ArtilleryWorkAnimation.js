import GroundWorkAnimation from "./GroundWorkAnimation.js"
import GroundWorkAlgorithm from "./GroundWorkAlgorithm.js"
import { buildTraceSegments } from "./trajectoryPath.js"
import { GROUND_WORK_MODEL_URLS } from "./modelAssets.js"
import { GROUND_WORK_EFFECT_URLS } from "./effectAssets.js"
/**
 * @description 高炮作业动画
 * @param {*} viewer 
 */

export default function ArtilleryWorkAnimation(viewer, options = {}) {
    GroundWorkAnimation.call(this, viewer, options);
    /**
     *
     *@type {String} 
     */
    this.modelUrl = options.modelUrl || GROUND_WORK_MODEL_URLS.artillery;
    this.coefficientType = options.coefficientType || "37mm高炮";
    /**
     *
     *@type {String} 
     */
    this.stationDataUrl = options.stationDataUrl || `${this.dataServerUrl}asmx/WM_Station.asmx/GetArtilleryStation`;
    /**
     *
     *@type {String} 
     */
    this.traceDataUrl = options.traceDataUrl || `${this.baseUrl}Assets/Csv/rocket_trace.csv`;

    this.imgUrl = options.imgUrl || GROUND_WORK_EFFECT_URLS.fire;

    this.init(viewer);
}

ArtilleryWorkAnimation.prototype = Object.create(GroundWorkAnimation.prototype);
ArtilleryWorkAnimation.prototype.constructor = ArtilleryWorkAnimation;

/// <summary>
/// 计算轨迹位置点（相对位置）
/// </summary>
/// <param name="height">海拔</param>
/// <param name="elevation">仰角</param>
ArtilleryWorkAnimation.prototype.loadTraceValue = function (height, elevation) {

    //单位是m  转经纬度 x   y是高度
    //第一种轨迹  默认
    var x1 = 543.0000000000;
    var y1 = 5295.0000000000;
    var x2 = 842.0000000000;
    var y2 = 6335.0000000000;
    var x3 = 946.0000000000;
    var y3 = 6181.0000000000;
    var tx = 1499.0000000000;
    //根据海拔 发射俯仰角得到数据库特定轨迹
    var track = this.getTrack(height, elevation); //, ref x1, ref y1, ref x2, ref y2, ref x3, ref y3, ref tx);
    if (track) {
        x1 = track.x1,
            y1 = track.y1,
            x2 = track.x2,
            y2 = track.y2,
            x3 = track.x3,
            y3 = track.y3,
            tx = track.tx;
            const correctedTrack = this.applyTrajectoryCoefficient(track, height);
            y1 = correctedTrack.y1;
            y2 = correctedTrack.y2;
            y3 = correctedTrack.y3;
    }
    //计算插值点
    this.traceValue = GroundWorkAlgorithm.getArtilleryPoints(x1, y1, x2, y2, x3, y3, tx);
}

/// <summary>
/// 加载轨迹线
/// </summary>
/// <param name="latitude">纬度</param>
/// <param name="longitude">经度</param>
/// <param name="height">海拔</param>
/// <param name="direction">朝向角</param>
ArtilleryWorkAnimation.prototype.loadTrace = function (latitude, longitude, height, direction) {
    this.pathSegmentColors = []
    this.pathSegments = []
    var color1 = [255, 255, 0, 255];

    const [line1, line2] = buildTraceSegments(this.traceValue, {
        latitude,
        longitude,
        height,
        direction,
        segments: [[0, 10], [10, 20]]
    });

    this.line1 = line1;
    this.line2 = line2;
    // let lonE = line2[line2.length - 3]
    // let latE = line2[line2.length - 2]
    // let heightE = line2[line2.length - 1]
    // let position = Cesium.Cartesian3.fromDegrees(lonE, latE, heightE);
    // this.particleEntiy = this.viewer.entities.add({
    //     //选择粒子放置的坐标
    //     position: position,
    // });
    this.pathSegments.push(line1, line2);
    this.pathSegmentColors.push(color1, color1);
}
