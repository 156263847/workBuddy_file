/**
 * Bundled Renying model assets. Vite copies these files into the build and
 * returns stable URLs, so consumers no longer need a legacy /Assets folder.
 */
export const GROUND_WORK_MODEL_URLS = Object.freeze({
    rocket: new URL("./Renying/rocket.glb", import.meta.url).href,
    rocketOld: new URL("./Renying/rocket-old.glb", import.meta.url).href,
    rocketCar: new URL("./Renying/rocket_car.glb", import.meta.url).href,
    artillery: new URL("./Renying/gs-paodan.glb", import.meta.url).href,
    artilleryOld: new URL("./Renying/gs-paodan-old.glb", import.meta.url).href,
    artillery37: new URL("./Renying/57-gaopao.glb", import.meta.url).href,
    artilleryDg: new URL("./Renying/dg-gaopao.glb", import.meta.url).href,
    artillerySg: new URL("./Renying/sg-gaopao.glb", import.meta.url).href,
    launcher: new URL("./Renying/WR-98.glb", import.meta.url).href,
    launcherLight: new URL("./Renying/WR-1D.glb", import.meta.url).href,
    oven: new URL("./Renying/YanLu.glb", import.meta.url).href,
    parachute: new URL("./Renying/jiangluosan.glb", import.meta.url).href,
    cloudDevice: new URL("./Renying/kzgw.glb", import.meta.url).href
});

export default GROUND_WORK_MODEL_URLS;
