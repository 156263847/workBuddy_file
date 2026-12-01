/**
 * 分步代码片段目录（P1）
 * ------------------------------------------------------------------
 * 每个示例给 2~3 段讲解代码，承载页的代码面板消费它；
 * 「查看完整源码」由 ExampleHost 用 import.meta.glob(?raw) 直接读组件文件。
 */

export interface CodeSection {
  step: string
  label: string
  language: 'ts' | 'vue'
  code: string
}

export const CODE_CATALOG: Record<string, CodeSection[]> = {
  'viewer-basics': [
    {
      step: '01',
      label: '创建 Viewer（单例）',
      language: 'ts',
      code: `const viewer = createViewer(container)\n// 全应用只有一个 Viewer，重复调用返回已有实例`
    },
    {
      step: '02',
      label: '相机定位',
      language: 'ts',
      code: `viewer.camera.flyTo({\n  destination: Cartesian3.fromDegrees(lon, lat, height),\n  duration: 2\n})`
    },
    {
      step: '03',
      label: '读取相机状态',
      language: 'ts',
      code: `const carto = Cartographic.fromCartesian(viewer.camera.position)\nconst height = Math.round(carto.height)`
    }
  ],
  'base-layers': [
    {
      step: '01',
      label: '添加影像图层',
      language: 'ts',
      code: `const handle = addBaseLayer(viewer, 'esri')\n// 返回 { layer, remove() }，由调用方管理生命周期`
    },
    {
      step: '02',
      label: '切换图层',
      language: 'ts',
      code: `handle.remove()\nhandle = addBaseLayer(viewer, 'osm')`
    },
    {
      step: '03',
      label: '调整透明度',
      language: 'ts',
      code: `handle.layer.alpha = 0.6`
    }
  ],
  'entity-primitives': [
    {
      step: '01',
      label: '点实体',
      language: 'ts',
      code: `viewer.entities.add({\n  position: Cartesian3.fromDegrees(lon, lat, 200),\n  point: { pixelSize: 16, color }\n})`
    },
    {
      step: '02',
      label: '折线与多边形',
      language: 'ts',
      code: `polyline: { positions: Cartesian3.fromDegreesArray(flat), width: 3 }\npolygon: { hierarchy: ring, material: color.withAlpha(0.25) }`
    },
    {
      step: '03',
      label: '拾取实体',
      language: 'ts',
      code: `const obj = viewer.scene.pick(movement.position)\nconst entity = obj?.id instanceof Entity ? obj.id : null`
    }
  ],
  'billboard-label': [
    {
      step: '01',
      label: 'Canvas 生成图标',
      language: 'ts',
      code: `const canvas = document.createElement('canvas')\n// 画圆 + 描边\nreturn canvas.toDataURL()`
    },
    {
      step: '02',
      label: '图标 + 文字锚定同一点',
      language: 'ts',
      code: `billboard: { image, width: 28, verticalOrigin: BOTTOM }\nlabel: { text: '气象站 A', pixelOffset: new Cartesian2(0, -34) }`
    },
    {
      step: '03',
      label: '按相机距离显隐',
      language: 'ts',
      code: `distanceDisplayCondition: new DistanceDisplayCondition(0, 6000)`
    }
  ],
  'polyline-glow': [
    {
      step: '01',
      label: '发光材质',
      language: 'ts',
      code: `material: new PolylineGlowMaterialProperty({\n  glowPower: 0.6, taperPower: 0.7, color\n})`
    },
    {
      step: '02',
      label: '整体替换而非改子属性',
      language: 'ts',
      code: `entity.polyline.material = new PolylineGlowMaterialProperty({ ... })\n// Cesium 材质是 ConstantProperty，不能直接改 color 子字段`
    }
  ],
  'building-3d': [
    {
      step: '01',
      label: '复用白模模块',
      language: 'ts',
      code: `const city = createCityBase(viewer, { accent })\ncity.build()\n// 模块内部生成建筑实体并维护三态配色`
    },
    {
      step: '02',
      label: '拾取与悬停',
      language: 'ts',
      code: `createPicker(viewer, {\n  resolve: (entity) => city.find(entity),\n  onHover: (record) => city.setHover(record),\n  onSelect: (record) => city.setSelected(record)\n})`
    },
    {
      step: '03',
      label: '卸载清理',
      language: 'ts',
      code: `onBeforeUnmount(() => {\n  picker.destroy()\n  city.destroy()\n})`
    }
  ],
  'fence-alarm': [
    {
      step: '01',
      label: '创建围栏',
      language: 'ts',
      code: `const fence = createFence(viewer, FENCE_RING, accent)\nconst inside = fence.contains(lon, lat)  // 射线法`
    },
    {
      step: '02',
      label: '边沿触发报警',
      language: 'ts',
      code: `const watcher = createAlarmWatcher({\n  onAlarm: (lon, lat) => log.push(...),\n  cooldownMs: 1500\n})\nwatcher.update(lon, lat, inside)`
    },
    {
      step: '03',
      label: '每帧更新',
      language: 'ts',
      code: `function frame(now) {\n  const pos = interpolate(ROUTE, progress)\n  watcher.update(pos.lon, pos.lat, fence.contains(pos.lon, pos.lat))\n}`
    }
  ],
  'track-replay': [
    {
      step: '01',
      label: '创建轨迹（Catmull-Rom 插值）',
      language: 'ts',
      code: `const track = createTrack(viewer, ROUTE, accent)\n// 9 个航点插值成平滑曲线`
    },
    {
      step: '02',
      label: '按帧推进',
      language: 'ts',
      code: `const dt = Math.min((now - last) / 1000, 0.12)\nif (playing) track.update(dt * speed)\nconst pos = track.getPosition()`
    },
    {
      step: '03',
      label: '倍速控制',
      language: 'ts',
      code: `track.update(dt * speed)  // speed ∈ { 0.5, 1, 2, 4 }`
    }
  ]
}

export function getCodeSections(slug: string): CodeSection[] {
  return CODE_CATALOG[slug] ?? []
}
