// var Cesium=require('../ThirdParty/Cesium');
// var MeteoLib=require('../ThirdParty/MeteoLib/dist/MeteoLib');
//站点数据点、等值线、色斑图、闪烁效果 四种类型显示管理
//单例模式
var defaultValue = MeteoLib.Util.defaultValue,
    defined = MeteoLib.Util.defined,
    GridDataColorMap = MeteoLib.Render.GridDataColorMap,
    GridDataImageryProvider = MeteoLib.Scene.GridDataImageryProvider,
    Interpolate = MeteoLib.Util.Interpolate,
    RasterDataset = MeteoLib.Data.RasterDataset,
    turf = MeteoLib.Util.turf,
    GifImageProperty = MeteoLib.Render.GifImageProperty,
    MeshMaterial = MeteoLib.Render.MeshMaterial,
    Mesh = MeteoLib.Render.Mesh,
    MeshVisualizer = MeteoLib.Render.MeshVisualizer,
    loadJson = MeteoLib.Util.ajax.loadJson,
    loadImage = MeteoLib.Util.ajax.loadImage;



function GifImageMaterial(options) {
    options = defaultValue(options, {})
    options.vertexShader = `
    uniform float pixelSize;
    void main(){
        gl_PointSize=pixelSize;
        vec4 pos =  modelViewMatrix * vec4(position,1.0);
        gl_Position =  projectionMatrix * pos;
    }`;
    options.fragmentShader = ` 
    uniform sampler2D image;
    uniform vec4 mainColor;
    void main()
    { 
        vec4 color=texture2D(image,vec2(gl_PointCoord.x,1.0-gl_PointCoord.y)); 
        gl_FragColor=color*mainColor;
    }`;

    options.uniforms = {
        pixelSize: defaultValue(options.pixelSize, 24),
        image: defaultValue(options.image, this.getDefaultImage()),
        mainColor: defaultValue(options.mainColor, Cesium.Color.fromBytes(242.0, 166.0, 64.0, 0.9 * 255))
    }

    MeshMaterial.apply(this, [options]);
}

GifImageMaterial.prototype = Object.create(MeshMaterial.prototype);

GifImageMaterial.prototype.getDefaultImage = function () {
    var cv = document.createElement('canvas');
    cv.width = 48;
    cv.height = 48;
    var ctx = cv.getContext('2d')
    ctx.fillStyle = "orange";

    ctx.arc(cv.width / 2, cv.height / 2, (cv.width - 1) / 2, 0, Math.PI * 2);
    ctx.fill();

    return cv;
}

/**
 *  站点填图要素布局
 * @param {object} options
 * @param {Array}  options.rows
 * @param {string} options.windDir
 * @param {string} options.windSpeed
 * @constructor 
 */
function StationPlotElementLayout(options) {

    this.rows = options.rows;
    this.windDir = options.windDir;
    this.windSpeed = options.windSpeed;

}


/**
 * 表示站点图层类型，指示图层数据显示方式
 */
var StationDataLayerType = {
    /**
     * 表示散点图
     */
    Point: 1,
    /**
     * 等值线
     */
    Contour: 2,
    //1+2=3 散点图+等值线

    /**
     * 色斑图
     */
    ColorMap: 4,

    //1+4=5 散点图+色斑图

    //2+4=6 色斑图+等值线

    /**
     * 站点填图
     */
    Plot: 7
}

/**
 * 
 * @param {object} options 
 * @param {string} options.valueField 散点数据集中的将要显示要素值属性名称
 * @param {Array} options.colorMap 图例（调色板）
 * @param {Array<object>} [options.dataset] 散点数据集
 * @param {StationDataLayerType} [options.layerType=StationDataLayerType.Point+StationDataLayerType.ColorMap+StationDataLayerType.Contour] 多种图层叠加时赋值用“+”运算,例如散点图+色斑图，赋值为:StationDataLayerType.Point+StationDataLayerType.ColorMap
 * @param {string} [options.textField] 散点数据集中的将要显示的文本值属性名称
 * @param {string} [options.valueUnit] 将要显示要素的单位
 * @param {boolean} [options.valueVisible=true] 是否显示要素值
 * @param {boolean} [options.textVisible=true] 是否显示文本
 * @param {Cesium.PointGraphics} [options.pointGraphics] 散点图中点的样式
 * @param {Cesium.LabelGraphics} [options.labelGraphics] 散点图中文
 * @param {string}[options.alarmGif] 散点图中报警动画的gif图片路径 本的样式
 * @param {string}[options.alarmPointSize] 散点图中报警动画的点大小
 * @param {string}[options.alarmColor] 散点图中报警动画的替换颜色
 * @param {object} [options.gridDataImageryOptions] 色斑图和等值线显示配置，参考{@link MeteoLib.Scene.GridDataImageryProvider}
 * @param {StationPlotElementLayout} [options.elementLayout] 站点填图的要素布局设置
 * @param {MeteoLib.Scene.VectorTileImageryProvider}[options.clipperLayer] 用于裁剪色斑图和筛选散点的矢量图层
 * @param {Cesium.Property}[options.disableDepthTestDistance] 散点图点实体禁止深度测试的距离范围属性，用于解决点被地形或者地球遮挡的问题
 * @constructor
 * @example 
 * 
    var disableDepthTestDistance = 2 * 10e6;
    var disableDepthTestDistanceProperty;
    map.mouseMove.addEventListener(function (e) {

        var longitude = e.longitude,
            latitude = e.latitude;
        if (oStationDataLayer) {
            var val = oStationDataLayer.pickData(longitude, latitude);
            if (typeof val != "undefined") {
                console.log(oStationDataLayer.valueField + ":" + val);
            }
        }

        var pitch = parseFloat(e.pitch);
        var cosPitch = Math.cos(Cesium.Math.toRadians(pitch));
        var dist = (parseFloat(e.terrainHeight) + parseFloat(e.height)) * (2 + 6 * cosPitch);

        if (dist < 100 * 1000) {
            dist = 100 * 1000;
            if (pitch > -10) {
                dist *= (10 - pitch);
            }
        }
        disableDepthTestDistance = dist;

    })
    disableDepthTestDistanceProperty = new Cesium.CallbackProperty(function () {
        return disableDepthTestDistance;
    }, false)

   var oStationDataLayer = new StationDataLayer({
        layerType: StationDataLayerType.ColorMap +//色斑图
            StationDataLayerType.Point +//散点图
            StationDataLayerType.Contour,//等值线
        valueField: statEle,
        dataset: apiReturn.DS,
        colorMap: colorMap,
        disableDepthTestDistance: disableDepthTestDistanceProperty,
        clipperLayer: clipperLayer,
        gridDataImageryOptions: {
            value: true
        }
    });
    oStationDataLayer.addTo(viewer);

 */
function StationDataLayer(options) {
    options = defaultValue(options, {});

    /**
     * @type {Cesium.Viewer}
     */
    this.viewer = options.viewer;

    this._valueField = options.valueField;
    this._textField = options.textField;
    this._valueUnit = options.valueUnit;

    this._textVisible = defaultValue(options.textVisible, true);
    this._valueVisible = defaultValue(options.valueVisible, true);

    this._layerType = defaultValue(options.layerType, StationDataLayerType.Point + StationDataLayerType.ColorMap + StationDataLayerType.Contour);
    this._colorMap = options.colorMap;
    this._elementLayout = [];
    this._dataset = options.dataset;

    var pointGraphics = defaultValue(options.pointGraphics, {});

    this._pointGraphics = Object.assign(pointGraphics, {
        pixelSize: 6,
        outlineWidth: 1.5
    });

    var labelGraphics = defaultValue(options.labelGraphics, {
        horizontalOrigin: Cesium.HorizontalOrigin.CENTER,
        verticalOrigin: Cesium.VerticalOrigin.BOTTOM,
        font: '15px sans-serif'
    });
    this._labelGraphics = Object.assign(labelGraphics, {
        fillColor: Cesium.Color.WHITE,
        pixelOffset: new Cesium.Cartesian2(0, -8)
    });

    this._alarmGif = options.alarmGif;
    this._alarmPointSize = defaultValue(options.alarmPointSize, 64);

    var that = this;
    var ready = false;
    if (this._alarmGif) {

        this._gifMaterial = new GifImageMaterial({
            pixelSize: this._alarmPointSize,
            mainColor: defaultValue(options.alarmColor, Cesium.Color.ORANGE) //RED
        });
        //json格式动图
        if (this._alarmGif.toLowerCase().indexOf('.json') >= 0) {

            loadJson(this._alarmGif).then(function (frames) {

                var images = [];
                frames.forEach(function (frame) {
                    images.push(loadImage(frame.image))
                })
                Cesium.when.all(images, function (images) {

                    for (var index = 0; index < frames.length; index++) {
                        var frame = frames[index];
                        frame.image = images[index];
                    }
                    ready = true;
                    that._frames = frames;
                })

            })
        } else { //gif
            this._gifImageProperty = new GifImageProperty({
                url: this._alarmGif
            });
            ready = true;
        }
    }

    var gridDataImageryOptions = defaultValue(options.gridDataImageryOptions, {});

    options.clipperLayer = defaultValue(options.clipperLayer, gridDataImageryOptions.clipperLayer);

    this._clipperLayer = options.clipperLayer;

    this._gridDataImageryOptions = Object.assign({
        // clipperLayer: clipperLayer,
        zIndex: 9,

        //原始数据点显示设置
        point: true,
        pointSize: 2,
        pointColor: Cesium.Color.fromBytes(128, 128, 128),

        pointDensity: 5, //指示点的密度，值越大越稀疏
        maximumPointDensity: 8, //指示当自动分级（pointDensity为0或者不设置）时点的密度，值越大越稀疏

        //原始数据点数值显示设置
        value: true,
        valueColor: Cesium.Color.fromBytes(128, 128, 128),
        valueBackColor: Cesium.Color.TRANSPARENT,
        valueStroke: true,
        valueStrokeWidth: 1,
        valueStrokeColor: Cesium.Color.WHITE,
        valueFontSize: 9,
        //valueFontFamily: 'kaiti',
        valuePadding: 0,

        //等值线数值显示设置
        isoValue: true,
        isoValueColor: Cesium.Color.fromBytes(0, 0, 0),
        isoValueBackColor: Cesium.Color.TRANSPARENT,
        isoValueStroke: true,
        isoValueStrokeWidth: 4,
        isoValueStrokeColor: Cesium.Color.fromBytes(228, 228, 228),
        isoValueFontSize: 12,
        isoValueFontFamily: 'heiti',
        isoValuePadding: 0,

        //等值线显示设置
        isoLine: true,
        // lineColor: Cesium.Color.WHITE,
        lineWidth: 1,
        lineDash: [5, 0, 5, 0], //虚线样式，不设置则为实线
        lineColorType: "single",

        //栅格色斑图数据显示设置
        fill: true,
        colorMap: this._colorMap,
        interpolate: true,

        // dataArray: dataArray,
        // width: width,
        // height: height,
        // breaks: breaks,
        maximumLevel: 8,
        // rectangle: rectangle
    }, gridDataImageryOptions);
    this._gridDataImageryOptions.clipperLayer = options.clipperLayer;

    this._disableDepthTestDistance = options.disableDepthTestDistance;
    /**
     * @type {Cesium.ImageryLayer}
     */
    this._gridDataImageryLayer = null;
    /**
     * @type {Array<Cesium.Entity>}
     */
    this._points = null;

    this._meshScene = new MeshVisualizer({
        up: {
            z: 1
        }
    });

    this._show = true;

    var frameIndex = 0;
    var lastTime, lastFrame;
    this._meshScene.beforeUpdate.addEventListener(function (frameState) {

        if (ready && this._gifMaterial && this._pointsMesh) {

            //实现播放动图动画
            if (this._gifImageProperty) {
                this._gifMaterial.uniforms.image.value = this._gifImageProperty.getValue(frameState.time);
            } else if (this._frames && this._frames.length) {
                if (frameIndex >= this._frames.length) {
                    frameIndex = 0;
                }
                var now = Date.now()
                if (lastTime) {
                    if (now - lastTime >= lastFrame.delay) {
                        lastTime = now
                    } else {
                        return;
                    }
                } else {
                    lastTime = now
                }
                lastFrame = this._frames[frameIndex++];
                this._gifMaterial.uniforms.image.value = lastFrame.image
            }
            var disableDepthTestDistance = this._disableDepthTestDistance.getValue(frameState.time);

            /**
             * @type {Cesium.Camera}
             */
            var camera = frameState.camera;
            var dist = camera._positionCartographic.height / 2 + camera.distanceToBoundingSphere(this._pointsMesh.geometry.boundingSphere);
            this._gifMaterial.depthTest = dist > disableDepthTestDistance;
        }
    }, this);
}

Object.defineProperties(StationDataLayer.prototype, {
    /**
     * 数值要素名称
     * @type {string}
     * @memberof StationDataLayer.prototype
     */
    valueField: {
        configurable: false,
        get: function () {
            return this._valueField;
        },
        set: function (val) {
            if (val != this._valueField) {
                this._valueField = val;
                this.update();
            }

        }
    },
    /**
     * 数值要素名称
     * @type {string}
     * @memberof StationDataLayer.prototype
     */
    valueUnit: {
        configurable: false,
        get: function () {
            return this._valueUnit;
        },
        set: function (val) {
            if (val != this._valueUnit) {
                this._valueUnit = val;
            }
        }
    },
    /**
     * 文本要素名称
     * @type {string}
     * @memberof StationDataLayer.prototype
     */
    textField: {
        configurable: false,
        get: function () {
            return this._textField;
        },
        set: function (val) {
            if (val != this._textField) {
                this._textField = val;
                this.update();
            }
        }
    },

    /**
     * 显示文本
     * @type {boolean}
     * @memberof StationDataLayer.prototype
     */
    textVisible: {
        configurable: false,
        get: function () {
            return this._textVisible;
        },
        set: function (val) {
            if (val != this._textVisible) {
                this._textVisible = val;
                this.update();
            }
        }
    },

    /**
     * 显示数值
     * @type {boolean}
     * @memberof StationDataLayer.prototype
     */
    valueVisible: {
        configurable: false,
        get: function () {
            return this._valueVisible;
        },
        set: function (val) {
            if (val != this._valueVisible) {
                this._valueVisible = val;
                this.update();
            }
        }
    },
    /**
     * 图层类型，指示数据显示方式
     * @type {StationDataLayerType}
     * @memberof StationDataLayer.prototype
     */
    layerType: {
        configurable: false,
        get: function () {
            return this._layerType;
        },
        set: function (val) {
            if (val != this._layerType) {
                this._layerType = val;
                this.update();
            }
        }
    },
    /**
     * 图例(调色板)
     * @type {Array}
     * @memberof StationDataLayer.prototype
     */
    colorMap: {
        configurable: false,
        get: function () {
            return this._colorMap;
        },
        set: function (val) {
            if (val != this._colorMap) {
                this._colorMap = val;
                this._gridDataImageryOptions.colorMap = val;
                this.update();
            }
        }
    },
    /**
     * 散点数据集
     * @type {Array<object>}
     * @memberof StationDataLayer.prototype
     */
    dataset: {
        configurable: false,
        get: function () {
            return this._dataset;
        },
        set: function (val) {
            if (val != this._dataset) {
                this._dataset = val;
                this.update();
            }
        }
    },
    /**
     * 
     * @type {boolean}
     */
    show: {
        configurable: false,
        get: function () {
            return this._show;
        },
        set: function (val) {
            if (this._meshScene) {
                this._meshScene.show = val;
            }
            if (this._points) {
                this._points.forEach(function (pt) {
                    pt.show = val
                })
            }

            if (this._gridDataImageryLayer) {
                this._gridDataImageryLayer.show = val;
            }

        }
    }
})

/**
 *散点数据插值——多个点数据插值成面数据
 *@param {String}fieldName 要插值的要素名称
 *@param {Array.<Object>}dataSet 各测站观测数据
 *@param {Number}[numX=256] 插值目标网格宽度，默认为256  
 *@param {Number}[numY=256] 插值目标网格高度，默认为256  
 *@param {Array.<Number>} [bbox] 经纬度范围[west,south,east,northh]
 *@return {MeteoLib.Data.RasterDataset}   
 */
StationDataLayer.interpolate = function (fieldName, dataSet, numX, numY, bbox) {
    numX = defaultValue(numX, 256),
        numY = defaultValue(numY, 256);

    var xs = [],
        ys = [],
        vals = [];
    var minX = Number.MAX_VALUE,
        minY = Number.MAX_VALUE,
        maxX = -Number.MAX_VALUE,
        maxY = -Number.MAX_VALUE;
    var effectiveValNum = 0;
    dataSet.forEach(function (data) {
        if (data[fieldName] >= 999990) return;
        if (data.Lat && data.Lon) {
            var lon = parseFloat(data.Lon),
                lat = parseFloat(data.Lat);
            var v = parseFloat(data[fieldName]);

            effectiveValNum++;
            xs.push(lon);
            ys.push(lat);
            vals.push(v);
            minX = Math.min(minX, lon),
                maxX = Math.max(maxX, lon),
                minY = Math.min(minY, lat),
                maxY = Math.max(maxY, lat);
        }
    })
    if (!bbox) {
        bbox = [minX, minY, maxX, maxY];
    } else {
        minX = Math.min(minX, bbox[0]);
        maxX = Math.max(maxX, bbox[2]);
        minY = Math.min(minY, bbox[1]);
        maxY = Math.max(maxY, bbox[3]);
        bbox[0] = minX;
        bbox[2] = maxX;
        bbox[1] = minY;
        bbox[3] = maxY;
    }

    var s = [xs, ys, vals];

    gridXY = Interpolate.CreateGridXY_Num(minX, minY, maxX, maxY, numX, numY);

    var numberOfNearestNeighbors = effectiveValNum > 8 ? 8 : effectiveValNum;
    var result = Interpolate.Interpolation_IDW_Neighbor(s, gridXY[0], gridXY[1], numberOfNearestNeighbors);
    result.reverse();
    var dataArray = new Float32Array(numX * numY);
    var idx = 0,
        max = -Number.MAX_VALUE,
        min = Number.MAX_VALUE;

    for (var i = 0; i < numY; i++) {
        for (var j = 0; j < numX; j++) {
            var v = result[i][j]
            dataArray[idx++] = v;

            min = Math.min(min, v);
            max = Math.max(max, v);
        }
    }
    result = [];

    var interpResultDataset = new RasterDataset();
    interpResultDataset.dataType = RasterDataset.DataType.Float;
    interpResultDataset.bands[0] = dataArray;
    interpResultDataset.width = numX;
    interpResultDataset.height = numY;
    interpResultDataset.west = minX;
    interpResultDataset.south = minY;
    interpResultDataset.east = maxX;
    interpResultDataset.north = maxY;
    interpResultDataset.minMax = [min, max];
    interpResultDataset.bbox = bbox;
    return interpResultDataset;
}

StationDataLayer.prototype.updatePlotLayer = function () {

}

/**
 * 更新预警动画图层
 */
StationDataLayer.prototype.updateAlarmAnimation = function () {
    if (!this.dataset || this.dataset.length == 0) return;


    var positions = [],
        indices = [],
        vertices = [];
    var index = 0;
    var clipperGeojson;
    if (this._clipperLayer) {
        clipperGeojson = this._clipperLayer._polygonJSON;
        if (!clipperGeojson.bbox) {
            clipperGeojson.bbox = turf.bbox(clipperGeojson)
        }
    }

    var that = this;

    this.dataset.forEach(function (data) {
        var lon = parseFloat(data.Lon),
            lat = parseFloat(data.Lat);
        if (!data.alarmList) return;
        var alarmList = data.alarmList;
        if (alarmList.length > 0) {
            var valueField = that.valueField;
            var alarmExist = false;
            for (var i = 0; i < alarmList.length; i++) {
                if (alarmList[i].alarmElement == valueField) {
                    alarmExist = true;
                    break;
                }
            }
            if (!alarmExist) return;
            if (clipperGeojson) {
                var bbox = clipperGeojson.bbox;
                var ptVisible = lon >= bbox[0] && lon <= bbox[2] &&
                    lat >= bbox[1] && lat <= bbox[3];
                // var ptFc = turf.point([lon, lat]);
                // var ptVisible = turf.pointInPolygon(ptFc, clipperGeojson);
                if (!ptVisible) return
            }

            var posCart3 = Cesium.Cartesian3.fromDegrees(lon, lat);
            vertices.push(posCart3);
            positions.push(posCart3.x, posCart3.y, posCart3.z)
            indices.push(index++)
        }
    })

    // if (indices.length == 0) return;
    var geometry = new Cesium.Geometry({
        attributes: {
            position: new Cesium.GeometryAttribute({
                componentDatatype: Cesium.ComponentDatatype.FLOAT,
                componentsPerAttribute: 3,
                values: new Float32Array(positions)
            })
        },
        indices: new Uint16Array(indices),
        primitiveType: Cesium.PrimitiveType.POINTS,
        boundingSphere: Cesium.BoundingSphere.fromPoints(vertices)
    })
    // if (!this._pointsMesh) {
    //     var mesh = new Mesh(geometry, this._gifMaterial);
    //     this._pointsMesh = mesh;
    //     this._meshScene.add(mesh);
    //     this.viewer.scene.primitives.add(this._meshScene);
    // }
    // this._pointsMesh.geometry = geometry;
    // this._pointsMesh.needsUpdate = true;

}

/**
 * 更新散点图图层
 */
StationDataLayer.prototype.updatePointLayer = function () {

    if (this._clipperLayer && !this._clipperLayer.ready) {
        var that = this;
        this._clipperLayer.readyPromise.then(function () {
            that.updatePointLayer();
        })
        return;
    }
    var visible = true;
    switch (this.layerType) {
        //色斑图+等值线+散点图
        case StationDataLayerType.Contour + StationDataLayerType.ColorMap + StationDataLayerType.Point:
        //色斑图+散点图
        case StationDataLayerType.ColorMap + StationDataLayerType.Point:
        //等值线+散点图
        case StationDataLayerType.Contour + StationDataLayerType.Point:
        case StationDataLayerType.Point:
            visible = true;
            break;
        default:
            visible = false;
            break;
    }
    var viewer = this.viewer,
        points = this._points;
    if (points) {
        if (viewer) {
            var count = this._points.length;
            for (var index = 0; index < count; index++) {
                var pt = this._points.pop()
                viewer.entities.remove(pt);
            }
        }
    } else {
        points = [];
        this._points = points;
    }

    if (visible) {
        if (viewer) {
            var pointGraphics = this._pointGraphics,
                labelGraphics = this._labelGraphics,
                textVisible = this.textVisible,
                valueVisible = this.valueVisible,
                valueField = this.valueField,
                textField = this.textField,
                colorMap = this.colorMap,
                disableDepthTestDistance = this._disableDepthTestDistance;


            var clipperGeojson;
            if (this._clipperLayer) {
                clipperGeojson = this._clipperLayer._polygonJSON;
                if (!clipperGeojson.bbox) {
                    clipperGeojson.bbox = turf.bbox(clipperGeojson)
                }
            }
            this.dataset.forEach(function (data) {

                if (!(defined(data[valueField]) && data[valueField] < 999990)) return;

                var lon = parseFloat(data.Lon),
                    lat = parseFloat(data.Lat);
                var v = parseFloat(data[valueField]);

                if (clipperGeojson) {
                    var bbox = clipperGeojson.bbox;
                    var ptVisible = lon >= bbox[0] && lon <= bbox[2] &&
                        lat >= bbox[1] && lat <= bbox[3];
                    // var ptFc = turf.point([lon, lat]);
                    // var ptVisible = turf.pointInPolygon(ptFc, clipperGeojson);
                    if (!ptVisible) return
                }

                var color = GridDataColorMap.getColor(v, colorMap);
                color = Cesium.Color.fromBytes.apply(null, color);

                var point = Object.assign(pointGraphics, {
                    color: color,
                    disableDepthTestDistance: disableDepthTestDistance
                })

                var label = Object.assign(labelGraphics, {
                    text: "",
                    disableDepthTestDistance: disableDepthTestDistance
                })
                if (textVisible && textField && defined(data[textField])) {
                    label.text += data[textField] + "\r\n"
                }
                if (valueVisible && valueField && defined(data[valueField])) {
                    label.text += data[valueField];
                }
                // label.show = textVisible || valueVisible;
                label.show = textVisible || valueVisible;

                var pt = viewer.entities.add({
                    position: Cesium.Cartesian3.fromDegrees(lon, lat),
                    point: point,
                    label: label
                });
                //从小时资料表设置自动站基本信息
                pt.stationData = {
                    Lat: data.Lat,
                    Lon: data.Lon,
                    TypeName: "自动站",
                    City: data.City,
                    countyCode: "NULL",
                    Country: data.Country,
                    Alti: data.Alti,
                    provinceCode: "",
                    Province:data.Province,
                    regionName: data.Cnty,
                    Station_Id_C: data.Station_Id_C,
                    Station_Name: data.Station_Name,
                    stationTypeName: "自动站"
                };
                points.push(pt);
            })
        }
    }
    if (viewer) {
        this.updateAlarmAnimation();
    }

}

/**
 * 更新色斑图或者等值线图层
 */
StationDataLayer.prototype.updateColorMapLayer = function () {
    this._gridDataImageryOptions.fill = false;
    this._gridDataImageryOptions.point = false;
    this._gridDataImageryOptions.value = false;
    this._gridDataImageryOptions.isoLine = false;
    this._gridDataImageryOptions.isoValue = false;
    var visible = true;
    switch (this.layerType) {
        //等值线+散点图
        case StationDataLayerType.Contour + StationDataLayerType.Point:
        case StationDataLayerType.Contour:
            this._gridDataImageryOptions.isoLine = true;
            this._gridDataImageryOptions.isoValue = true;
            break;
        //色斑图+散点图
        case StationDataLayerType.ColorMap + StationDataLayerType.Point:
        case StationDataLayerType.ColorMap:
            this._gridDataImageryOptions.fill = true;
            break;
        //色斑图+等值线+散点图
        case StationDataLayerType.Contour + StationDataLayerType.ColorMap + StationDataLayerType.Point:
        //色斑图+等值线
        case StationDataLayerType.Contour + StationDataLayerType.ColorMap:
            this._gridDataImageryOptions.isoLine = true;
            this._gridDataImageryOptions.isoValue = true;
            this._gridDataImageryOptions.fill = true;
            break;
        default:
            visible = false;
            break;
    }

    if (this.viewer && this._gridDataImageryLayer) {
        this._gridDataImageryLayer.imageryProvider.clearTileCache();
        this.viewer.imageryLayers.remove(this._gridDataImageryLayer);
        this._gridDataImageryLayer.imageryProvider.destroy();
        delete this._gridDataImageryLayer;
    }

    if (visible) {
        var bbox;
        if (this._clipperLayer) {
            bbox = turf.bbox(this._clipperLayer._polygonJSON)
        }
        //散点插值成网格数据
        var gridDataset = StationDataLayer.interpolate(this.valueField, this.dataset, 256, 256, bbox);

        var width = gridDataset.width,
            height = gridDataset.height,
            rectangle = Cesium.Rectangle.fromDegrees(
                gridDataset.west, gridDataset.south, gridDataset.east, gridDataset.north
            ),
            dataArray = gridDataset.bands[0],
            breaks = [],
            colorMap = this.colorMap;

        //生成等值线数值
        for (var index = 1; index < colorMap.length; index++) {
            var item = colorMap[index];
            breaks.push(item[0])
        }

        this._gridDataImageryOptions.width = width;
        this._gridDataImageryOptions.height = height;
        this._gridDataImageryOptions.rectangle = rectangle;
        this._gridDataImageryOptions.dataArray = dataArray;
        this._gridDataImageryOptions.breaks = breaks;

        if (this.viewer) {

            var imgPrvd = new GridDataImageryProvider(this._gridDataImageryOptions)
            this._gridDataImageryLayer = this.viewer.imageryLayers.addImageryProvider(imgPrvd);
            this.viewer.imageryLayers.orderByZIndex();
        }
    }
}

/**
 * 用于外部获取 散点插值成的网格数据
 */
StationDataLayer.prototype.getGridDataset = function (valueField) {
    if (this._clipperLayer) {
        var bbox = turf.bbox(this._clipperLayer._polygonJSON)
    } else {
        console.error('bbox未定义.');
        return;
    }
    //散点插值成网格数据
    return StationDataLayer.interpolate(valueField, this.dataset, 256, 256, bbox);
}

/**
 * 
 */
StationDataLayer.prototype.update = function () {
    if (!this.dataset) return;
    if (this._clipperLayer && !this._clipperLayer.ready) {
        var that = this;
        this._clipperLayer.readyPromise.then(function () {
            that.updatePointLayer();
            that.updateColorMapLayer();
            that.updatePlotLayer();

        })
    } else {
        this.updatePointLayer();
        this.updateColorMapLayer();
        this.updatePlotLayer();
    }
    this.show = this._show
}

/**
 * @param {Cesium.Viewer}viewerOrMap
 */
StationDataLayer.prototype.addTo = function (viewerOrMap) {
    if (typeof Cesium != 'undefined' && viewerOrMap instanceof Cesium.Viewer) {
        this.viewer = viewerOrMap;
        this.update();
    }
}

/**
 * 鼠标拾取数据
 * @param {number}lon
 * @param {number}lat
 * @return {number}
 */
StationDataLayer.prototype.pickData = function (lon, lat) {
    lon = parseFloat(lon);
    lat = parseFloat(lat);

    var supportPickData = true;
    switch (this.layerType) {
        //色斑图+散点图
        case StationDataLayerType.ColorMap + StationDataLayerType.Point:
        case StationDataLayerType.ColorMap:
        //色斑图+等值线
        case StationDataLayerType.Contour + StationDataLayerType.ColorMap + StationDataLayerType.Point:
        //色斑图+等值线
        case StationDataLayerType.Contour + StationDataLayerType.ColorMap:
            break;
        default:
            supportPickData = false;
            break;
    }


    if (this._clipperLayer) {
        var clipperGeojson = this._clipperLayer._polygonJSON;
        if (clipperGeojson) {
            var ptFc = turf.point([lon, lat]);
            var ptVisible = turf.pointInPolygon(ptFc, clipperGeojson);
            if (!ptVisible) return
        }
    }

    if (supportPickData && this._gridDataImageryLayer) {
        /**
         * @type {MeteoLib.Scene.GridDataImageryProvider}
         */
        var imageryProvider = this._gridDataImageryLayer.imageryProvider
        return imageryProvider.ds.selectPoint(0, lon, lat);
    }
}

/**
 * 不更新图层的 colorMap设置
 */
StationDataLayer.prototype.setColorMap = function (val) {
    if (val != this._colorMap) {
        this._colorMap = val;
        this._gridDataImageryOptions.colorMap = val;
    }
}
