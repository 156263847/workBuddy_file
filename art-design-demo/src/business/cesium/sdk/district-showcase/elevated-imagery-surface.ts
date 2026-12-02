import {
    BoundingSphere,
    Cartesian2,
    Cartesian3,
    Cartographic,
    Color,
    ComponentDatatype,
    Ellipsoid,
    Geometry,
    GeometryAttribute,
    GeometryAttributes,
    GeometryInstance,
    Material,
    MaterialAppearance,
    Math as CesiumMath,
    Primitive,
    PrimitiveCollection,
    PrimitiveType,
    Rectangle,
    sampleTerrain,
    type ImageryProvider,
    type ImageryTypes,
    type TerrainProvider,
    type TilingScheme,
    type Viewer
} from 'cesium';

export type ElevatedImageryPosition = [longitude: number, latitude: number];
export type ElevatedImageryPolygon = ElevatedImageryPosition[][];

export interface ElevatedImagerySurfaceOptions {
    imageryProvider: ImageryProvider;
    bounds: { west: number; south: number; east: number; north: number };
    height: number;
    level: number;
    subdivisions: number;
    terrainProvider?: TerrainProvider;
    terrainLevel: number;
    show: boolean;
}

interface TileCoordinate {
    x: number;
    y: number;
    level: number;
}

interface PolygonBounds {
    west: number;
    south: number;
    east: number;
    north: number;
}

const TILE_REQUEST_CONCURRENCY = 8;
const MAX_REQUEST_RETRIES = 20;
const RETRY_DELAY_MS = 16;

/**
 * 抬升影像瓦片表面。
 *
 * 不使用 Globe 的贴地 ImageryLayer，而是把影像 Provider 的真实瓦片逐块映射
 * 到可细分网格。网格以统一抬升高度为基准；传入 terrainProvider 后会在生成
 * 顶点时采样 DEM，并将地形高程叠加到抬升高度上。
 */
export class ElevatedImagerySurface {
    private readonly viewer: Viewer;
    private readonly options: ElevatedImagerySurfaceOptions;
    private readonly primitives: PrimitiveCollection;
    private generation = 0;
    private destroyed = false;

    constructor(viewer: Viewer, options: ElevatedImagerySurfaceOptions) {
        this.viewer = viewer;
        this.options = options;
        this.primitives = new PrimitiveCollection({ show: options.show });
        viewer.scene.primitives.add(this.primitives);
    }

    /** 请求区域内的影像瓦片，并按 GeoJSON 面轮廓透明裁剪。 */
    async load(polygons: ElevatedImageryPolygon[]): Promise<void> {
        this.assertAlive();
        const generation = ++this.generation;
        this.primitives.removeAll();

        const readiness = this.options.imageryProvider as ImageryProvider & {
            ready?: boolean;
            readyPromise?: Promise<boolean>;
        };
        if (readiness.readyPromise) {
            await readiness.readyPromise;
        }
        if (generation !== this.generation || this.destroyed) return;

        const level = resolveLevel(this.options.imageryProvider, this.options.level);
        const polygonBounds = polygons.map(getPolygonBounds);
        const tiles = collectTiles(
            this.options.imageryProvider,
            this.options.bounds,
            polygonBounds,
            level
        );

        try {
            await runWithConcurrency(tiles, TILE_REQUEST_CONCURRENCY, async (tile) => {
                const image = await requestTileImage(this.options.imageryProvider, tile);
                if (generation !== this.generation || this.destroyed) return;

                const primitive = await createTilePrimitive(
                    this.options,
                    tile,
                    image,
                    polygons
                );
                if (generation !== this.generation || this.destroyed) {
                    primitive.destroy();
                    return;
                }
                this.primitives.add(primitive);
            });
        } catch (error) {
            if (generation === this.generation && !this.destroyed) this.primitives.removeAll();
            throw error;
        }

        if (generation === this.generation && !this.destroyed) {
            this.viewer.scene.requestRender();
        }
    }

    setShow(show: boolean): void {
        this.assertAlive();
        this.primitives.show = show;
        this.viewer.scene.requestRender();
    }

    clear(): void {
        if (this.destroyed) return;
        this.generation += 1;
        this.primitives.removeAll();
    }

    destroy(): void {
        if (this.destroyed) return;
        this.destroyed = true;
        this.generation += 1;
        if (!this.viewer.isDestroyed()) this.viewer.scene.primitives.remove(this.primitives);
    }

    private assertAlive(): void {
        if (this.destroyed) throw new Error('[ElevatedImagerySurface] The surface has been destroyed.');
    }
}

function resolveLevel(provider: ImageryProvider, requestedLevel: number): number {
    const minimum = Math.max(0, provider.minimumLevel ?? 0);
    const maximum = provider.maximumLevel ?? requestedLevel;
    return Math.min(Math.max(Math.floor(requestedLevel), minimum), maximum);
}

function collectTiles(
    provider: ImageryProvider,
    bounds: ElevatedImagerySurfaceOptions['bounds'],
    polygonBounds: PolygonBounds[],
    level: number
): TileCoordinate[] {
    const region = Rectangle.fromDegrees(bounds.west, bounds.south, bounds.east, bounds.north);
    const intersection = Rectangle.intersection(region, provider.rectangle, new Rectangle());
    if (!intersection) {
        throw new RangeError('[ElevatedImagerySurface] The requested bounds are outside the imagery provider.');
    }

    const tilingScheme = provider.tilingScheme;
    const northWest = tilingScheme.positionToTileXY(
        new Cartographic(intersection.west + CesiumMath.EPSILON10, intersection.north - CesiumMath.EPSILON10),
        level,
        new Cartesian2()
    );
    const southEast = tilingScheme.positionToTileXY(
        new Cartographic(intersection.east - CesiumMath.EPSILON10, intersection.south + CesiumMath.EPSILON10),
        level,
        new Cartesian2()
    );
    if (!northWest || !southEast) return [];

    const tiles: TileCoordinate[] = [];
    for (let y = northWest.y; y <= southEast.y; y += 1) {
        for (let x = northWest.x; x <= southEast.x; x += 1) {
            const rectangle = tilingScheme.tileXYToRectangle(x, y, level);
            const tileBounds = {
                west: CesiumMath.toDegrees(rectangle.west),
                south: CesiumMath.toDegrees(rectangle.south),
                east: CesiumMath.toDegrees(rectangle.east),
                north: CesiumMath.toDegrees(rectangle.north)
            };
            if (polygonBounds.some((polygon) => intersects(tileBounds, polygon))) {
                tiles.push({ x, y, level });
            }
        }
    }
    return tiles;
}

async function requestTileImage(provider: ImageryProvider, tile: TileCoordinate): Promise<ImageryTypes> {
    for (let attempt = 0; attempt < MAX_REQUEST_RETRIES; attempt += 1) {
        const request = provider.requestImage(tile.x, tile.y, tile.level);
        if (request) return request;
        await delay(RETRY_DELAY_MS);
    }
    throw new Error(
        `[ElevatedImagerySurface] Tile request remained throttled: ${tile.level}/${tile.x}/${tile.y}.`
    );
}

async function createTilePrimitive(
    options: ElevatedImagerySurfaceOptions,
    tile: TileCoordinate,
    image: ImageryTypes,
    polygons: ElevatedImageryPolygon[]
): Promise<Primitive> {
    const tilingScheme = options.imageryProvider.tilingScheme;
    const tileRectangle = tilingScheme.tileXYToRectangle(tile.x, tile.y, tile.level);
    const vertexData = await createVertexData(
        tilingScheme,
        tileRectangle,
        options.height,
        options.subdivisions,
        options.terrainProvider,
        options.terrainLevel
    );
    const attributes = new GeometryAttributes();
    attributes.position = new GeometryAttribute({
        componentDatatype: ComponentDatatype.DOUBLE,
        componentsPerAttribute: 3,
        values: vertexData.positions
    });
    attributes.normal = new GeometryAttribute({
        componentDatatype: ComponentDatatype.FLOAT,
        componentsPerAttribute: 3,
        values: vertexData.normals
    });
    attributes.st = new GeometryAttribute({
        componentDatatype: ComponentDatatype.FLOAT,
        componentsPerAttribute: 2,
        values: vertexData.textureCoordinates
    });
    const geometry = new Geometry({
        attributes,
        indices: vertexData.indices,
        primitiveType: PrimitiveType.TRIANGLES,
        boundingSphere: vertexData.boundingSphere
    });
    const maskImage = createMaskCanvas(
        tilingScheme,
        tileRectangle,
        options.imageryProvider.tileWidth,
        options.imageryProvider.tileHeight,
        polygons
    );
    // Cesium Fabric 对自定义第二纹理 uniform 的类型推导不稳定；
    // 先在 CPU 端把 GeoJSON 透明裁剪合成到影像瓦片，再使用原生 Image 材质。
    const maskedImage = createMaskedTileImage(
        image,
        maskImage,
        options.imageryProvider.tileWidth,
        options.imageryProvider.tileHeight
    );
    const material = Material.fromType('Image', {
        image: maskedImage,
        color: Color.WHITE
    });

    return new Primitive({
        geometryInstances: new GeometryInstance({ geometry }),
        appearance: new MaterialAppearance({
            material,
            materialSupport: MaterialAppearance.MaterialSupport.TEXTURED,
            translucent: true,
            faceForward: true,
            closed: false,
            flat: true
        }),
        asynchronous: false,
        allowPicking: false
    });
}

async function createVertexData(
    tilingScheme: TilingScheme,
    tileRectangle: Rectangle,
    baseHeight: number,
    subdivisions: number,
    terrainProvider: TerrainProvider | undefined,
    terrainLevel: number
): Promise<{
    positions: Float64Array;
    normals: Float32Array;
    textureCoordinates: Float32Array;
    indices: Uint16Array;
    boundingSphere: BoundingSphere;
}> {
    const gridSize = subdivisions + 1;
    const cartographics: Cartographic[] = [];
    const textureCoordinates = new Float32Array(gridSize * gridSize * 2);
    const southWest = tilingScheme.projection.project(
        new Cartographic(tileRectangle.west, tileRectangle.south)
    );
    const northEast = tilingScheme.projection.project(
        new Cartographic(tileRectangle.east, tileRectangle.north)
    );

    for (let row = 0; row < gridSize; row += 1) {
        const v = row / subdivisions;
        const projectedY = southWest.y + (northEast.y - southWest.y) * v;
        for (let column = 0; column < gridSize; column += 1) {
            const u = column / subdivisions;
            const projectedX = southWest.x + (northEast.x - southWest.x) * u;
            cartographics.push(tilingScheme.projection.unproject(new Cartesian3(projectedX, projectedY, 0)));
            const textureIndex = (row * gridSize + column) * 2;
            textureCoordinates[textureIndex] = u;
            textureCoordinates[textureIndex + 1] = v;
        }
    }

    if (terrainProvider) {
        // DEM 服务偶发单瓦片失败时保留平面影像，不能阻断整幅区域的瓦片展示。
        try {
            await sampleTerrain(terrainProvider, terrainLevel, cartographics);
        } catch {
            // 采样失败时 Cartographic.height 保持为 0，仍按统一抬升高度渲染。
        }
    }

    const positions = new Float64Array(cartographics.length * 3);
    const normals = new Float32Array(cartographics.length * 3);
    const points: Cartesian3[] = [];
    for (let index = 0; index < cartographics.length; index += 1) {
        const cartographic = cartographics[index]!;
        const terrainHeight = Number.isFinite(cartographic.height) ? Math.max(0, cartographic.height) : 0;
        const position = Cartesian3.fromRadians(
            cartographic.longitude,
            cartographic.latitude,
            baseHeight + terrainHeight
        );
        const normal = Ellipsoid.WGS84.geodeticSurfaceNormalCartographic(cartographic);
        points.push(position);
        positions.set([position.x, position.y, position.z], index * 3);
        normals.set([normal.x, normal.y, normal.z], index * 3);
    }

    const indices = new Uint16Array(subdivisions * subdivisions * 6);
    let indexOffset = 0;
    for (let row = 0; row < subdivisions; row += 1) {
        for (let column = 0; column < subdivisions; column += 1) {
            const southWest = row * gridSize + column;
            const southEast = southWest + 1;
            const northWest = southWest + gridSize;
            const northEast = northWest + 1;
            indices.set([southWest, southEast, northEast, southWest, northEast, northWest], indexOffset);
            indexOffset += 6;
        }
    }
    return {
        positions,
        normals,
        textureCoordinates,
        indices,
        boundingSphere: BoundingSphere.fromPoints(points)
    };
}

function createMaskCanvas(
    tilingScheme: TilingScheme,
    tileRectangle: Rectangle,
    width: number,
    height: number,
    polygons: ElevatedImageryPolygon[]
): HTMLCanvasElement {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('[ElevatedImagerySurface] Unable to create the tile mask canvas.');
    const southWest = tilingScheme.projection.project(
        new Cartographic(tileRectangle.west, tileRectangle.south)
    );
    const northEast = tilingScheme.projection.project(
        new Cartographic(tileRectangle.east, tileRectangle.north)
    );

    context.fillStyle = '#ffffff';
    context.beginPath();
    for (const polygon of polygons) {
        for (const ring of polygon) {
            ring.forEach(([longitude, latitude], index) => {
                const projected = tilingScheme.projection.project(Cartographic.fromDegrees(longitude, latitude));
                const x = ((projected.x - southWest.x) / (northEast.x - southWest.x)) * width;
                const y = ((northEast.y - projected.y) / (northEast.y - southWest.y)) * height;
                if (index === 0) context.moveTo(x, y);
                else context.lineTo(x, y);
            });
            context.closePath();
        }
    }
    context.fill('evenodd');
    return canvas;
}

function createMaskedTileImage(
    image: ImageryTypes,
    mask: HTMLCanvasElement,
    width: number,
    height: number
): HTMLCanvasElement {
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, width);
    canvas.height = Math.max(1, height);
    const context = canvas.getContext('2d');
    if (!context) throw new Error('[ElevatedImagerySurface] Unable to create the tile image canvas.');

    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    context.globalCompositeOperation = 'destination-in';
    context.drawImage(mask, 0, 0, canvas.width, canvas.height);
    context.globalCompositeOperation = 'source-over';
    return canvas;
}

function getPolygonBounds(polygon: ElevatedImageryPolygon): PolygonBounds {
    let west = Number.POSITIVE_INFINITY;
    let south = Number.POSITIVE_INFINITY;
    let east = Number.NEGATIVE_INFINITY;
    let north = Number.NEGATIVE_INFINITY;
    for (const [longitude, latitude] of polygon[0] ?? []) {
        west = Math.min(west, longitude);
        south = Math.min(south, latitude);
        east = Math.max(east, longitude);
        north = Math.max(north, latitude);
    }
    return { west, south, east, north };
}

function intersects(left: PolygonBounds, right: PolygonBounds): boolean {
    return left.west <= right.east
        && left.east >= right.west
        && left.south <= right.north
        && left.north >= right.south;
}

async function runWithConcurrency<T>(
    items: T[],
    concurrency: number,
    worker: (item: T) => Promise<void>
): Promise<void> {
    let nextIndex = 0;
    const run = async (): Promise<void> => {
        while (nextIndex < items.length) {
            const index = nextIndex;
            nextIndex += 1;
            await worker(items[index]!);
        }
    };
    await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, () => run()));
}

function delay(milliseconds: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, milliseconds));
}
