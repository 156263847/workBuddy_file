/**
 * Ground-work animation APIs.
 *
 * These legacy JavaScript implementations remain opt-in: importing this
 * module does not create a Cesium Viewer or touch global application state.
 */
export { default as GroundWorkAlgorithm } from './GroundWorkAlgorithm.js';
export { default as GroundWorkAnimation } from './GroundWorkAnimation.js';
export { default as GroundWorkBatchAnimation } from './GroundWorkBatchAnimation.js';
export { default as RocketWorkAnimation } from './RocketWorkAnimation.js';
export { default as ArtilleryWorkAnimation } from './ArtilleryWorkAnimation.js';
export { default as OvenWork } from './OvenWork.js';
export { default as PlaneParticleSystem } from './particleSystem.js';
export { default as ExplosionWorkAlgorithm } from './exploedWorkAlgorithm.js';
export { default as TailEffectWorkAlgorithm } from './tailEfectWorkAlgorithm.js';
export { default as ArtilleryList } from './artilleryList.js';
export { buildTraceSegments, projectTracePoint } from './trajectoryPath.js';
export {
    coefficient,
    getTrajectoryCoefficient,
    getTrajectoryCoefficientValue,
    normalizeCoefficientType
} from './coefficient.js';
export { GROUND_WORK_MODEL_URLS } from './modelAssets.js';
export { GROUND_WORK_EFFECT_URLS } from './effectAssets.js';
