import * as Cesium from "cesium";

/**
 * Cesium's velocity orientation points the model's local +X axis along the
 * velocity vector. A number of legacy GLB assets in GroundWork use +Y as
 * their nose direction, so a model-local heading correction is required.
 */
export function createVelocityModelOrientation(position, options = {}) {
    const velocityOrientation = new Cesium.VelocityOrientationProperty(position);
    const heading = Number(options.modelHeadingOffset ?? options.modelHeadingOffsetDegrees ?? 90);
    const pitch = Number(options.modelPitchOffset ?? options.modelPitchOffsetDegrees ?? 0);
    const roll = Number(options.modelRollOffset ?? options.modelRollOffsetDegrees ?? 0);

    if (![heading, pitch, roll].every(Number.isFinite) || (heading === 0 && pitch === 0 && roll === 0)) {
        return velocityOrientation;
    }

    const correction = Cesium.Quaternion.fromHeadingPitchRoll(
        Cesium.HeadingPitchRoll.fromDegrees(heading, pitch, roll)
    );
    const velocityScratch = new Cesium.Quaternion();
    return new Cesium.CallbackProperty((time, result) => {
        const base = velocityOrientation.getValue(time, velocityScratch);
        if (!base) return undefined;
        return Cesium.Quaternion.multiply(
            base,
            correction,
            result || new Cesium.Quaternion()
        );
    }, false);
}

export default createVelocityModelOrientation;
