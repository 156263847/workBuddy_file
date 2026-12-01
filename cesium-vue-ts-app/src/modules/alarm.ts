/**
 * 报警看门狗
 * ------------------------------------------------------------------
 * 状态边沿触发 + 冷却：只有从「内」翻转到「外」才报一次，
 * 不会一秒钟刷 60 条日志。
 */

export interface AlarmWatcher {
  update(lon: number, lat: number, inside: boolean): void
  reset(): void
}

export function createAlarmWatcher(options: {
  onAlarm(lon: number, lat: number): void
  cooldownMs?: number
}): AlarmWatcher {
  let lastInside = true
  let lastAt = 0
  const cooldown = options.cooldownMs ?? 1500

  return {
    update(lon: number, lat: number, inside: boolean): void {
      if (inside === lastInside) return
      lastInside = inside
      if (inside) return

      const now = Date.now()
      if (now - lastAt < cooldown) return
      lastAt = now
      options.onAlarm(lon, lat)
    },

    reset(): void {
      lastInside = true
      lastAt = 0
    }
  }
}
