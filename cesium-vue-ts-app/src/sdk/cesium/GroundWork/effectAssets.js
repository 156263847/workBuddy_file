/**
 * Ground-work effect assets bundled with the SDK.
 * Consumers can override any URL through the corresponding algorithm option.
 */
export const GROUND_WORK_EFFECT_URLS = Object.freeze({
    fire: new URL("./Stations/fire.png", import.meta.url).href,
    smoke: new URL("./Stations/smoke.png", import.meta.url).href,
    artillery: new URL("./Stations/gp.png", import.meta.url).href,
    rocket: new URL("./Stations/hj.png", import.meta.url).href,
    combined: new URL("./Stations/gp_hj.png", import.meta.url).href,
    station: new URL("./Stations/zidongzhan.png", import.meta.url).href,
    success: new URL("./Stations/true.png", import.meta.url).href
});

export default GROUND_WORK_EFFECT_URLS;
