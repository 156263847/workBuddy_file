import type { CloudVolumeTexture3D } from './volume-texture3d';

/** 数据体在球面上的经纬度范围。 */
export interface CloudVolumeBounds {
    west: number;
    south: number;
    east: number;
    north: number;
}

/**
 * 经纬度/高度裁剪窗口（替代体盒 XYZ 裁剪，按真实地理范围切云体）。
 * west/east/south/north 为经纬度（度），heightMin/heightMax 为椭球高（米）。
 * 不传或传 null 表示不裁剪（显示整个数据范围）。
 */
export interface CloudVolumeGeoCut {
    west: number;
    east: number;
    south: number;
    north: number;
    /** 椭球高下限（米），默认取数据底部。 */
    heightMin?: number;
    /** 椭球高上限（米），默认取数据顶部。 */
    heightMax?: number;
}

/** 云体数据：宽 x 高为水平网格，depth 为垂直层数。 */
export interface CloudVolumeData {
    /** 体数据原始值（一行行排列，层间按 depth 顺序拼接）。 */
    values: ArrayLike<number>;
    /** 单层列数。 */
    width: number;
    /** 单层行数。 */
    height: number;
    /** 垂直层数。 */
    depth: number;
    /** 地理范围。 */
    bounds: CloudVolumeBounds;
    /** 无数据标记值，默认 -1，会写成 0（透明）。 */
    noDataValue?: number;
    /**
     * 数据物理量程（如云量为 [0,100]）。内部会归一化到 0~255 再写入
     * ALPHA/UNSIGNED_BYTE 三维纹理。默认 [0,100]。
     */
    domain?: readonly [number, number];
    /**
     * 数据平滑强度（消除逐层随机/低分辨率造成的“颗粒、圈纹、层片感”）：
     *  0 = 不平滑（原始逐层数据）
     *  1 = 仅垂直方向平滑（3 层高斯加权）
     *  2 = 垂直平滑 + 轻量水平 3×3（默认）
     *  3 = 更强平滑（垂直 5 层 + 水平 5×5），云体更柔和蓬松
     *  4 = 最细腻档（额外水平 5×5 + 垂直 7 层），进一步抹平格点颗粒/层纹
     * 注意：档位越高细节越少。
     */
    smoothing?: number;
    /**
     * 是否做“垂直缝隙填充”（默认 false）：把高度方向只有个别层有云、上下有空档
     * 的孤立云斑连成连续柱体。开启后即使体盒高度被拉得很大也不会出现
     * “一层层/一圈圈”横条纹；代价是云体在垂直方向更“实”、细节略减。
     */
    fillGaps?: boolean;
}

/** 云体色带：value 为归一化前的等距断点，color 为 [r,g,b,a]，a 取值 0~1。 */
export interface CloudVolumeColorStop {
    value: number;
    color: readonly [number, number, number, number];
}

/** 云体 Primitive / 图层公共显示参数。 */
export interface CloudVolumeDisplayOptions {
    /** 体盒子底部高程（椭球高，米），默认 0。 */
    altitude?: number;
    /** 体盒子垂直总高度（米），默认 20000。 */
    height?: number;
    /**
     * 体素低值过滤下限（0~1，云量归一化值：约为 云量/100）。
     * 只有云量高于该阈值的体素才参与合成，默认 0.15（约云量 15%），
     * 用于跳过 noData/稀疏噪点，保留连片云体（密云核心与外围一起填充成实体）。
     */
    threshold?: number;
    /** 光线步进细分程度（单位盒内采样数），默认 80。 */
    detail?: number;
    /**
     * 经纬度/高度裁剪窗口（推荐，替代旧的 XYZ 体盒裁剪）。
     * 只有落在该地理窗口内的体素才显示；不传则显示整个数据范围。
     */
    geoCut?: CloudVolumeGeoCut | null;
    /** （旧）X 轴体盒裁剪，[-0.5,0.5]，默认 -0.5。设置 geoCut 后忽略。 */
    xCut?: number;
    /** （旧）Y 轴体盒裁剪，[-0.5,0.5]，默认 -0.5。设置 geoCut 后忽略。 */
    yCut?: number;
    /** （旧）Z 轴体盒裁剪，[-0.5,0.5]，默认 0.5。设置 geoCut 后忽略。 */
    zCut?: number;
    /** 云体整体透明度系数，0~1，默认 1。 */
    opacity?: number;
    /**
     * 是否启用太阳光照（参照体积云教程的标准做法）：
     *  开启后对每个有效采样点做“向光自阴影(光步进)”+“前向散射(HG 近似)”+
     *  “环境保底”，云体呈现顶亮底暗、受光侧亮的体积感。
     *  默认 false（保持中性数据可视化观感）。开启会增加每有效采样点的采样开销。
     */
    lighting?: boolean;
    /**
     * 最多 11 个色带断点（等距插值）。不传时使用内置灰白云色。
     * 色带 alpha 建议保持低值（0.01~0.2）以获得体积云雾感。
     */
    colorStops?: readonly CloudVolumeColorStop[];
}

export interface CloudVolumePrimitiveOptions extends CloudVolumeDisplayOptions {
    /** 已上传 GPU 的三维纹理。 */
    texture3D: CloudVolumeTexture3D;
    bounds: CloudVolumeBounds;
}

export interface CloudVolumeLayerOptions extends CloudVolumeDisplayOptions {
    /** 是否初始可见，默认 true。 */
    visible?: boolean;
}
