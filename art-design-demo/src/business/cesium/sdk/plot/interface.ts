// @ts-ignore
import * as CesiumTypeOnly from 'cesium';

export type PolygonStyle = {
  material?: CesiumTypeOnly.MaterialProperty | CesiumTypeOnly.Color;
  outlineWidth?: number;
  outlineMaterial?: CesiumTypeOnly.MaterialProperty | CesiumTypeOnly.Color;
  /** 描边线是否贴地（clampToGround）。默认：仅非虚线材质贴地（Cesium 1.95 下 dash + clampToGround 不兼容）。 */
  outlineClampToGround?: boolean;
};

export type LineStyle = {
  material?: CesiumTypeOnly.Color;
  lineWidth?: number;
  /** 线是否贴地（clampToGround）。默认：仅非虚线材质贴地（Cesium 1.95 下 dash + clampToGround 不兼容）。 */
  clampToGround?: boolean;
};

export type State = 'drawing' | 'edit' | 'static' | 'animating' | 'hidden';
export type GeometryStyle = PolygonStyle | LineStyle;

export type EventType = 'drawStart' | 'drawUpdate' | 'drawEnd' | 'editEnd' | 'editStart';
export type EventListener = (eventData?: any) => void;

export type VisibleAnimationOpts = {
  duration?: number;
  delay?: number;
  callback?: () => void;
};

export type GrowthAnimationOpts = {
  duration: number;
  delay: number;
  callback: Function;
};
