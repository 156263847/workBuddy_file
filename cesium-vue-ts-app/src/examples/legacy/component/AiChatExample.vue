<script setup lang="ts">
/**
 * 完整 AI 聊天窗口示例：直接渲染组件库的 WmcsAiChat。
 *
 * 产品形态：会话列表 / 历史回填 / 欢迎语 / 停止 / 重试 / 复制齐全；
 * 弹窗形态见 ai-chat-popup（悬浮球 + 非模态浮层）。
 *
 * 后端地址与密钥来自 playground 配置（config/ai.ts），可用 .env.local 覆盖。
 */
import { ref } from 'vue';
import { WmcsAiChat } from '@wmcs/component';
import { AI_API_KEY, AI_BASE_URL } from '../../config/ai';

/** 色系：白色系 / 深色系（组件内只换配色，不改结构）。 */
const theme = ref<'light' | 'dark'>('light');

/** 色系选项。 */
const themes: { value: 'light' | 'dark'; label: string }[] = [
    { value: 'light', label: '白色系' },
    { value: 'dark', label: '深色系' }
];

/** 欢迎页快捷提问（天气作业场景）。 */
const suggestions = [
    '今天有哪些天气风险需要重点关注？',
    '帮我分析当前雷达回波和降水趋势',
    '查询最近的作业计划执行情况',
    '你能帮我做哪些事？'
];
</script>

<template>
    <div class="ai-chat-page">
        <div class="ai-chat-page__bar">
            <span class="ai-chat-page__label">色系</span>
            <button
                v-for="item in themes"
                :key="item.value"
                type="button"
                class="ai-chat-page__chip"
                :class="{ 'is-active': theme === item.value }"
                @click="theme = item.value"
            >
                {{ item.label }}
            </button>
        </div>
        <WmcsAiChat
            :base-url="AI_BASE_URL"
            :api-key="AI_API_KEY"
            title="AI 智能助手"
            height="min(720px, calc(100vh - 190px))"
            :suggestions="suggestions"
            :theme="theme"
            show-mode-switch
        />
        <p class="ai-chat-page__tip">
            提示：左侧列表来自 <code>GET /api/v1/conversations/</code>，切换会话会回填
            <code>GET /conversations/{{ '{id}' }}/messages</code> 的历史；「停止」调用
            <code>/conversations/{{ '{id}' }}/interrupt</code>。输入框上方的「流式 / 普通」可切换
            <code>POST /conversations/chat/stream</code> 与 <code>POST /conversations/chat</code>。
        </p>
    </div>
</template>

<style scoped>
.ai-chat-page {
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding: 16px;
    background: #f4f7fb;
}

.ai-chat-page__bar {
    display: flex;
    align-items: center;
    gap: 6px;
}

.ai-chat-page__label {
    color: #64748b;
    font-size: 12px;
}

.ai-chat-page__chip {
    padding: 4px 9px;
    border: 1px solid #dbe3ef;
    border-radius: 999px;
    background: #fff;
    color: #475569;
    font-size: 11.5px;
    cursor: pointer;
}

.ai-chat-page__chip.is-active {
    border-color: #2563eb;
    background: #eff6ff;
    color: #1d4ed8;
}

.ai-chat-page__tip {
    margin: 0;
    color: #64748b;
    font-size: 12px;
    line-height: 1.8;
}

.ai-chat-page__tip code {
    padding: 1px 5px;
    border-radius: 4px;
    background: #e5eaf2;
    font-size: 11.5px;
}
</style>
