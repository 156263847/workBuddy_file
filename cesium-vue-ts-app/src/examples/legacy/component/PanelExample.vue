<script setup lang="ts">
import { WmcsPanel } from '@wmcs/component';
import { onBeforeUnmount, ref } from 'vue';

const isLoading = ref(false);
const isCollapsed = ref(false);
let loadingTimer: number | undefined;

/** 模拟业务数据刷新，并在组件卸载时保证定时器被释放。 */
function refreshData(): void {
  window.clearTimeout(loadingTimer);
  isLoading.value = true;
  loadingTimer = window.setTimeout(() => {
    isLoading.value = false;
  }, 900);
}

onBeforeUnmount(() => window.clearTimeout(loadingTimer));
</script>

<template>
  <div class="panel-examples">
    <WmcsPanel class="analysis-panel-example" title="区域作业分析" subtitle="标准内容容器与加载状态" :loading="isLoading">
      <template #actions>
        <button type="button" :disabled="isLoading" @click="refreshData">
          刷新数据
        </button>
      </template>

      <div class="analysis-panel-example__content">
        <strong>业务内容区域</strong>
        <p>当前满足作业条件的区域共 12 处，数据更新时间 12:30。</p>
      </div>
    </WmcsPanel>

    <WmcsPanel class="analysis-panel-example" title="雷达产品清单" subtitle="可折叠面板 · v-model:collapsed" collapsible
      :collapsed="isCollapsed" @update:collapsed="isCollapsed = $event">
      <template #actions>
        <button type="button" @click="isCollapsed = !isCollapsed">
          {{ isCollapsed ? '展开' : '收起' }}
        </button>
      </template>

      <div class="analysis-panel-example__content">
        <strong>折叠内容区域</strong>
        <p>点击标题区、右侧箭头或上方按钮均可折叠，状态通过 v-model:collapsed 同步。</p>
      </div>
    </WmcsPanel>
  </div>
</template>

<style scoped>
.panel-examples {
  display: grid;
  gap: 16px;
}

.analysis-panel-example {
  width: min(680px, 100%);
  box-shadow: var(--shadow-high);
}

.analysis-panel-example button {
  min-height: 32px;
  padding: 0 13px;
  border: 1px solid #168b70;
  border-radius: 4px;
  color: #fff;
  background: #168b70;
  cursor: pointer;
}

.analysis-panel-example button:disabled {
  cursor: wait;
  opacity: .55;
}

.analysis-panel-example__content {
  display: grid;
  min-height: 120px;
  align-content: center;
}

.analysis-panel-example__content strong {
  font-size: 15px;
}

.analysis-panel-example__content p {
  margin: 7px 0 0;
  color: #71807b;
  font-size: 12px;
  line-height: 1.65;
}
</style>
