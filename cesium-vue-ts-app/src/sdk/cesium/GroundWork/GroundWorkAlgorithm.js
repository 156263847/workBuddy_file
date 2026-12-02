/**
 * @description 火箭轨迹插值算法
 */

export default function GroundWorkAlgorithm() {}

const SEGMENT_POINT_COUNT = 10;

function createPointArray(length) {
    return Array.from({ length }, () => [0, 0]);
}

function assertFiniteNumbers(values, methodName) {
    if (values.some((value) => !Number.isFinite(Number(value)))) {
        throw new TypeError(`${methodName} requires finite numeric arguments`);
    }
}

function appendLinearSegment(points, startIndex, endIndex, endX, endY) {
    const start = points[startIndex];
    const steps = endIndex - startIndex;
    const dx = (endX - start[0]) / steps;
    const dy = (endY - start[1]) / steps;

    for (let index = startIndex + 1; index < endIndex; index += 1) {
        points[index][0] = points[index - 1][0] + dx;
        points[index][1] = points[index - 1][1] + dy;
    }

    points[endIndex][0] = endX;
    points[endIndex][1] = endY;
}

function appendParabolicSegment(points, startIndex, endIndex, startX, endX, coefficients) {
    const steps = endIndex - startIndex;
    const dx = (endX - startX) / steps;
    let x = startX;

    for (let index = startIndex + 1; index < endIndex; index += 1) {
        x += dx;
        points[index][0] = points[index - 1][0] + dx;
        points[index][1] = GroundWorkAlgorithm.getParabolaY(x, coefficients);
    }

    points[endIndex][0] = endX;
    points[endIndex][1] = GroundWorkAlgorithm.getParabolaY(endX, coefficients);
}
/// <summary>
/// 求解三元一次方程组的系数
/// </summary>
/// <param name="x1"></param>
/// <param name="y1"></param>
/// <param name="x2"></param>
/// <param name="y2"></param>
/// <param name="x3"></param>
/// <param name="y3"></param>
/// <returns>3个元素 对应方程的三个系数</returns>
GroundWorkAlgorithm.getEquation3Coe = function (x1, y1,
    x2, y2, x3, y3) {
    const values = [x1, y1, x2, y2, x3, y3].map(Number);
    assertFiniteNumbers(values, "getEquation3Coe");
    [x1, y1, x2, y2, x3, y3] = values;
    const denominator = (x2 - x1) * (x2 - x3) * (x3 - x1);
    if (denominator === 0 || x3 === x1) {
        throw new RangeError("getEquation3Coe requires three distinct x values");
    }
    var result = new Float64Array(3);
    //系数a
    result[0] = ((y2 - y1) * (x3 - x1) - (y3 - y1) * (x2 - x1)) / ((x2 - x1) * (x2 - x3) * (x3 - x1));
    //系数b
    result[1] = (y3 - y1) / (x3 - x1) - result[0] * (x3 + x1);
    //系数c
    result[2] = y1 - result[0] * x1 * x1 - result[1] * x1;

    return result;
}

/// <summary>
/// 获取抛物线指定X值对应的Y值
/// </summary>
/// <param name="x"></param>
/// <param name="Coe">方程系数</param>
/// <returns>Y值</returns>
GroundWorkAlgorithm.getParabolaY = function (x, Coe) {
    if (!Coe || Coe.length !== 3 || !Number.isFinite(Number(x))) {
        return NaN;
    }
    return Coe[0] * x * x + Coe[1] * x + Coe[2];
}

/// <summary>
/// 根据高炮弹道四个点坐标获取插值点
/// </summary>
/// <param name="sx">开始坐标</param>
/// <param name="sy"></param>
/// <param name="hx">最高点坐标</param>
/// <param name="hy"></param>
/// <param name="ex">结束坐标</param>
/// <param name="ey"></param>
/// <param name="tx">理论落点x</param>
/// <returns>返回固定21个值</returns>
GroundWorkAlgorithm.getArtilleryPoints = function (sx, sy, hx, hy, ex, ey, tx) {
    assertFiniteNumbers([sx, sy, hx, hy, ex, ey, tx], "getArtilleryPoints");
    var num = SEGMENT_POINT_COUNT;
    var result = createPointArray(num * 2 + 1);
    result[0][0] = 0; //开始为0  相对坐标
    result[0][1] = 0;
    //第一段 上升的直线
    appendLinearSegment(result, 0, num, sx, sy);

    //第二段 按抛物线算 到最高点
    var coeP1 = GroundWorkAlgorithm.getEquation3Coe(sx, sy, hx, hy, ex, ey);
    appendParabolicSegment(result, num, num * 2, sx, hx, coeP1);
    result[num * 2][1] = hy; //最高点


    ////第三段 最高点到  作业结束点
    //double[] coeP2 = getEquation3Coe(hx, hy, ex, ey, tx, 0.0);
    //double x = hx;
    //double dx3 = (ex - hx) /  num;//单位		
    //double dx3P = (ex - hx) /  num;//m为单位		
    //for (int i = num * 2 + 1; i < num * 2 + num; i++)
    //{
    //    result[i, 0] = result[i - 1, 0] + dx3;//求横轴值
    //    x = x + dx3P;
    //    result[i, 1] = getParabolaY(x, coeP2);
    //}
    //result[num * 3, 0] = ex;
    //result[num * 3, 1] = ey;//作业结束点
    //x = x + dx3P;

    ////第四段 作业结束点到落点
    //double dx4 = (tx - ex) /  num;
    //double dx4P = (tx - ex) /  num;
    //for (int i = num * 3 + 1; i < num * 3 + num; i++)
    //{
    //    result[i, 0] = result[i - 1, 0] + dx4;
    //    x = x + dx4P;
    //    result[i, 1] = getParabolaY(x, coeP2);
    //}
    //result[num * 4, 0] = tx;
    //result[num * 4, 1] = 0;
    return result;
}
/// <summary>
/// 根据高炮弹道四个点坐标获取插值点
/// </summary>
/// <param name="sx">开始坐标</param>
/// <param name="sy"></param>
/// <param name="hx">最高点坐标</param>
/// <param name="hy"></param>
/// <param name="ex">结束坐标</param>
/// <param name="ey"></param>
/// <param name="tx">理论落点x</param>
/// <returns>返回固定41个值</returns>
GroundWorkAlgorithm.getRocketPoints = function (sx, sy, hx, hy, ex, ey, tx) {
    assertFiniteNumbers([sx, sy, hx, hy, ex, ey, tx], "getRocketPoints");
    var num = SEGMENT_POINT_COUNT;
    var result = createPointArray(num * 4 + 1);
    result[0][0] = 0; //开始为0  相对坐标
    result[0][1] = 0;
    //第一段 上升的直线
    appendLinearSegment(result, 0, num, sx, sy);

    //第二段 按抛物线算 到最高点
    var coeP1 = GroundWorkAlgorithm.getEquation3Coe(sx, sy, hx, hy, ex, ey);
    appendParabolicSegment(result, num, num * 2, sx, hx, coeP1);
    result[num * 2][1] = hy; //最高点


    //第三段 最高点到  作业结束点
    var coeP2 = GroundWorkAlgorithm.getEquation3Coe(hx, hy, ex, ey, tx, 0.0);
    var x = hx;
    var dx3 = (ex - hx) / num; //单位		
    var dx3P = (ex - hx) / num; //m为单位		
    for (var i = num * 2 + 1; i < num * 2 + num; i++) {
        result[i][0] = result[i - 1][0] + dx3; //求横轴值
        x = x + dx3P;
        result[i][1] = GroundWorkAlgorithm.getParabolaY(x, coeP2);
    }
    result[num * 3][0] = ex;
    result[num * 3][1] = ey; //作业结束点
    x = x + dx3P;

    //第四段 作业结束点到落点
    var dx4 = (tx - ex) / num;
    var dx4P = (tx - ex) / num;
    for (var i = num * 3 + 1; i < num * 3 + num; i++) {
        result[i][0] = result[i - 1][0] + dx4;
        x = x + dx4P;
        result[i][1] = GroundWorkAlgorithm.getParabolaY(x, coeP2);
    }
    result[num * 4][0] = tx;
    result[num * 4][1] = 0;
    return result;
}
