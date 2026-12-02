

import ArtilleryWorkAnimation from "./ArtilleryWorkAnimation.js"
import GroundWorkAlgorithm from "./GroundWorkAlgorithm.js"
import { GROUND_WORK_MODEL_URLS } from "./modelAssets.js"
import { GROUND_WORK_EFFECT_URLS } from "./effectAssets.js"

export default class artilleryList {

  constructor(options = {}) {
    this.viewer = options.viewer

    /**
   *
   *@type {String} 
   */
    const runtimeConfig = typeof globalThis !== "undefined" ? globalThis.appConfig || {} : {};
    this.baseUrl = options.baseUrl ?? runtimeConfig.BaseURL ?? "";
    this.modelUrl = GROUND_WORK_MODEL_URLS.artillery;
    /**
     *
     *@type {String} 
     */
    this.traceDataUrl = `${this.baseUrl}Assets/Csv/rocket_trace.csv`;

    this.imgUrl = GROUND_WORK_EFFECT_URLS.fire;


    this._stationData = Array.isArray(options.stationData) ? options.stationData : []

    this._animationColection = []
    this.load()

    // this._stationData
  }

  set stationData (value){
    this._animationColection.forEach((element) => {
      element.artilleryWorkAnimation?.unload();
    });
    this._animationColection = [];
    this._stationData = Array.isArray(value) ? value : [];
    this.load();
  }
  get stationData (){
    return this._stationData;
   }

  
  load() {
    for (let index = 0; index < this._stationData.length; index++) {
      const element = this._stationData[index];
      var mloadPosition = {
        X: Number(element.lon),
        Y: Number(element.lat),
        Z: 0
      };
      element["artilleryWorkAnimation"] = new ArtilleryWorkAnimation(this.viewer, {
        baseUrl: this.baseUrl
      })
      element["artilleryWorkAnimation"].ready = true;
      element["artilleryWorkAnimation"].trackModel = false;
      element["artilleryWorkAnimation"].load(mloadPosition, element.angle, element.elevation, element.size)
      this._animationColection.push(element)
      
      // this.loadTraceValue(element.height, element.elevation, element)
    }
  }
  loadTraceValue = function (height, elevation, element) {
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
    }
    //计算插值点
    element["traceValue"] = GroundWorkAlgorithm.getArtilleryPoints(x1, y1, x2, y2, x3, y3, tx);
  }
  // async init() {
  //   for (var i = 0; i < this.stationData.length; i++) {
  //     let el = this.stationData[i]


  //     await el["artilleryWorkAnimation"].load(mloadPosition, el.angle, el.yangjiao)
  //   }
  //   console.log(this.stationData);

  // }
}

// class ArtilleryWork {

//   constructor(viewer, options) {

//     this.viewer = viewer
//     this.options = options
//   }
// }
