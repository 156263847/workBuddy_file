<template>
  <div class="hud panel alarm-panel">
    <div class="panel-head">
      <h2 class="panel-title">报警日志</h2>
      <button class="btn compact" @click="alarm.clear()">清空</button>
    </div>

    <Transition name="fade">
      <div v-if="alarm.visible" class="toast">
        {{ alarm.items[0]?.text }}
      </div>
    </Transition>

    <div class="alarm-list">
      <div v-if="alarm.items.length === 0" class="alarm-empty">暂无报警</div>
      <div v-for="item in alarm.items" :key="item.id" class="alarm-item">
        <span class="alarm-text">{{ item.text }}</span>
        <span class="alarm-time">{{ item.time }}</span>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { useAlarmStore } from '@/stores/alarm'

const alarm = useAlarmStore()
</script>
