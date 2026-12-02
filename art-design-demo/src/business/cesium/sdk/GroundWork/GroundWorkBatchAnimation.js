// @ts-nocheck
import * as Cesium from "cesium";
import ArtilleryWorkAnimation from "./ArtilleryWorkAnimation.js";
import RocketWorkAnimation from "./RocketWorkAnimation.js";

const ANIMATION_TYPES = {
    artillery: ArtilleryWorkAnimation,
    rocket: RocketWorkAnimation
};

function toPosition(point) {
    const longitude = Number(point.longitude ?? point.lon ?? point.X);
    const latitude = Number(point.latitude ?? point.lat ?? point.Y);
    const altitude = Number(point.altitude ?? point.height ?? point.Z ?? 0);
    if (![longitude, latitude, altitude].every(Number.isFinite)) {
        throw new TypeError("Ground-work point requires finite longitude, latitude and altitude");
    }
    return { X: longitude, Y: latitude, Z: altitude };
}

function normalizeType(value) {
    return String(value || "rocket").toLowerCase() === "artillery" ? "artillery" : "rocket";
}

/**
 * Coordinates multiple independent GroundWorkAnimation instances on one
 * Cesium clock. Each point owns its path, model and effects, so adding a
 * second point cannot overwrite the first point's particle lifecycle.
 */
export default class GroundWorkBatchAnimation {
    constructor(viewer, options = {}) {
        if (!viewer) throw new TypeError("GroundWorkBatchAnimation requires a Cesium viewer");
        this.viewer = viewer;
        this.options = { ...options };
        this.animations = new Map();
        this._sequence = 0;
        this.startTime = undefined;
        this.stopTime = undefined;
    }

    _createAnimation(point) {
        const type = normalizeType(point.type ?? point.mode);
        const Animation = ANIMATION_TYPES[type];
        const animation = new Animation(this.viewer, {
            ...this.options,
            ...(point.options || {}),
            cameraFlyTo: false
        });
        animation.trackModel = false;
        return { type, animation };
    }

    add(point = {}) {
        const id = String(point.id ?? `ground-work-${++this._sequence}`);
        this.remove(id);
        const { type, animation } = this._createAnimation(point);
        const position = toPosition(point);
        animation.load(
            position,
            Number(point.direction ?? point.azimuth ?? 0),
            Number(point.elevation ?? point.pitch ?? 75),
            Number(point.count ?? point.num ?? 1)
        );
        if (point.showPath !== undefined) animation.showPath = point.showPath !== false;
        this.animations.set(id, { id, type, point: { ...point }, animation });
        this._syncClock();
        return animation;
    }

    load(points = []) {
        this.unload();
        for (const point of Array.isArray(points) ? points : []) this.add(point);
        return this;
    }

    update(id, point = {}) {
        return this.add({ ...point, id });
    }

    remove(id) {
        const key = String(id);
        const entry = this.animations.get(key);
        if (!entry) return false;
        entry.animation.unload?.();
        this.animations.delete(key);
        this._syncClock();
        return true;
    }

    get(id) {
        return this.animations.get(String(id))?.animation;
    }

    set showPath(value) {
        for (const { animation } of this.animations.values()) animation.showPath = value !== false;
    }

    get showPath() {
        const first = this.animations.values().next().value;
        return first ? first.animation.showPath : false;
    }

    start() {
        for (const { animation } of this.animations.values()) animation.start();
        return this;
    }

    pause() {
        for (const { animation } of this.animations.values()) animation.pause();
        return this;
    }

    resume() {
        for (const { animation } of this.animations.values()) animation.resume();
        return this;
    }

    stop() {
        for (const { animation } of this.animations.values()) animation.stop();
        if (this.startTime) this.viewer.clock.currentTime = this.startTime.clone();
        return this;
    }

    unload() {
        for (const { animation } of this.animations.values()) animation.unload?.();
        this.animations.clear();
        this.startTime = undefined;
        this.stopTime = undefined;
        if (this.viewer.clock) this.viewer.clock.shouldAnimate = false;
        return this;
    }

    _syncClock() {
        let start;
        let stop;
        for (const { animation } of this.animations.values()) {
            if (!animation.animationStartTime || !animation.animationStopTime) continue;
            if (!start || Cesium.JulianDate.lessThan(animation.animationStartTime, start)) {
                start = animation.animationStartTime.clone();
            }
            if (!stop || Cesium.JulianDate.greaterThan(animation.animationStopTime, stop)) {
                stop = animation.animationStopTime.clone();
            }
        }
        if (!start || !stop || !this.viewer.clock) return;
        this.startTime = start;
        this.stopTime = stop;
        this.viewer.clock.startTime = start.clone();
        this.viewer.clock.stopTime = stop.clone();
        this.viewer.clock.currentTime = start.clone();
        this.viewer.clock.shouldAnimate = false;
        if (typeof this.viewer.timeline?.zoomTo === "function") this.viewer.timeline.zoomTo(start, stop);
    }
}

export { ANIMATION_TYPES };
