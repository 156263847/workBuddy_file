<script setup lang="ts">
import { computed, ref } from 'vue';
import {
    WmcsAi,
    type AiActionContext,
    type AiActionHandler,
    type AiCommand,
    type AiSuggestion,
    type AiTheme
} from '@wmcs/component';
import { AI_API_KEY, AI_BASE_URL, AUTH_USERNAME } from '../../config/ai';
import { useAuthToken } from '../../composables/useAuthToken';

const visible = ref(false);
const theme = ref<AiTheme>('dark');
const logs = ref<string[]>([]);

/**
 * 自登录：按 wmcs-engine 的方式调业务网关 /auth/sys/auth/login 拿 token。
 * 账号与地址集中在当前 system 展示模块的 config/ai.ts。
 */
const {
    user,
    logged,
    loading: authLoading,
    error: authError,
    tokenPreview,
    login,
    logout,
    credentialHeaders
} = useAuthToken();

/** X-API-Key 是 AI 接口的凭据；自登录 token 一并带上（实测不影响鉴权，便于后续接业务接口）。 */
const api = computed(() => ({
    baseUrl: AI_BASE_URL,
    apiKey: AI_API_KEY,
    headers: credentialHeaders.value
}));

/** 点「自登录」：强制重新登录一次，便于演示。 */
async function onLogin(): Promise<void> {
    const result = await login(true);
    push(
        result
            ? `自登录成功：${result.nickname || result.username}（${result.roles.join('、')}）`
            : `自登录失败：${authError.value}`
    );
}

/** 模拟业务图层：AI 指令执行后这里的开关会真实变化，直观体现「AI 执行 == 用户点击」。 */
const layers = ref([
    { key: 'rocketFixed', label: '火箭作业点-固定', active: false },
    { key: 'rocketMobile', label: '火箭作业点-移动', active: false },
    { key: 'radarMosaic', label: '雷达组合反射率', active: true }
]);

function push(message: string): void {
    logs.value = [`${new Date().toLocaleTimeString()} · ${message}`, ...logs.value].slice(0, 8);
}

/** 业务目标处理器：把后端下发（或本地命令）的目标翻译成真实的业务动作。 */
const handlers = computed<AiActionHandler[]>(() => [
    {
        key: 'demo-layer',
        // 同时接受层 key 与中文名，后端两种写法都能命中
        targets: layers.value.flatMap((layer) => [layer.key, layer.label]),
        run({ target, active }: AiActionContext) {
            const layer = layers.value.find((item) => item.key === target || item.label === target);
            if (!layer) return `已收到指令，但没有找到「${target}」对应的图层`;
            if (layer.active === active) return `「${layer.label}」已经是${active ? '打开' : '关闭'}的了`;
            layer.active = active;
            push(`handler 执行：${layer.label} → ${active ? '打开' : '关闭'}`);
            return `已为您${active ? '打开' : '关闭'}「${layer.label}」`;
        }
    },
    {
        key: 'demo-report',
        targets: ['reportPreview', '生成报告'],
        run() {
            push('handler 执行：模拟生成报告并预览');
            return '已为您生成报告并在制作页打开预览';
        }
    }
]);

/** 本地命令：快捷指令点击后本地直接执行，不经过大模型。 */
const commands: AiCommand[] = [
    {
        key: 'openBaseLayer',
        name: '打开基础图层',
        run() {
            push('本地命令：打开基础图层');
            return '已为您打开「基础图层」面板';
        }
    },
    {
        key: 'closeAllLayer',
        name: '关闭所有图层',
        run() {
            layers.value.forEach((layer) => {
                layer.active = false;
            });
            push('本地命令：关闭所有图层');
            return '已为您关闭 3 个图层';
        }
    },
    {
        key: 'help',
        name: '帮助',
        run: () =>
            ['我可以直接指挥系统操作，例如：', '· 打开火箭作业点-固定', '· 关闭雷达组合反射率', '· 关闭所有图层'].join('\n')
    }
];

const suggestions: AiSuggestion[] = [
    { text: '关闭所有图层', command: 'closeAllLayer' },
    { text: '打开火箭作业点-固定', command: undefined },
    { text: '帮助', command: 'help' }
];

/** 上下文注入：模型回答「当前」类问题时以它为权威依据。 */
const getContext = () =>
    `当前图层状态：${layers.value.map((layer) => `${layer.label}${layer.active ? '已打开' : '已关闭'}`).join('、')}`;

/**
 * 上下文注入（推荐写法）：走 client_context 独立字段，不拼进消息正文，
 * 后端拉历史时看到的仍是用户原话。传了它之后 getContext 就不再拼接。
 */
const getClientContext = () => ({ map_state: getContext() });

function onAction(context: AiActionContext): void {
    push(`action 事件：${context.target} / ${context.active ? '打开' : '关闭'}`);
}

function onError(error: Error): void {
    push(`error 事件：${error.message}`);
}

function onModelChange(modelId: string | null): void {
    push(`model-change 事件：切换到 ${modelId || '（未选择）'}`);
}

/** 后端要求人工确认时：演示里后端不一定会下发 interrupted，仅作为事件记录。 */
function onConfirmChange(pending: boolean): void {
    push(`confirm-change 事件：${pending ? '等待人工确认' : '确认态已结束'}`);
}
</script>

<template>
    <div class="ai-example">
        <header class="ai-example__bar">
            <button type="button" class="ai-example__open" @click="visible = !visible">
                {{ visible ? '关闭助手' : '打开智能助手' }}
            </button>
            <span class="ai-example__hint">
                后端 <code>{{ AI_BASE_URL }}</code>；自登录账号 <code>{{ AUTH_USERNAME }}</code>（详见
                system 展示模块配置）
            </span>
        </header>

        <section class="ai-example__panel">
            <h4>后端鉴权·自登录（业务网关 /auth/sys/auth/login）</h4>
            <div class="ai-example__auth">
                <button type="button" :disabled="authLoading" @click="onLogin">
                    {{ authLoading ? '登录中…' : logged ? '重新登录' : '自登录获取 token' }}
                </button>
                <button v-if="logged" type="button" class="is-plain" @click="logout">退出登录</button>
                <span v-if="logged" class="ai-example__ok">
                    已登录：{{ user?.nickname || user?.username }} · {{ user?.roles?.join('、') }} · token {{ tokenPreview }}
                </span>
                <span v-else-if="authError" class="ai-example__fail">{{ authError }}</span>
                <span v-else class="ai-example__idle">未登录（AI 对话请求仍会带上 X-API-Key）</span>
            </div>
        </section>

        <section class="ai-example__panel">
            <h4>业务图层（AI 指令会真实改动这里）</h4>
            <ul class="ai-example__layers">
                <li v-for="layer in layers" :key="layer.key">
                    <span :class="{ 'is-on': layer.active }">{{ layer.active ? '已打开' : '已关闭' }}</span>
                    {{ layer.label }}
                    <code>{{ layer.key }}</code>
                </li>
            </ul>
        </section>

        <section class="ai-example__panel">
            <h4>执行记录</h4>
            <p v-if="!logs.length" class="ai-example__empty">打开助手后点击快捷指令，或在对话框里说「关闭火箭作业点-固定」。</p>
            <ul v-else class="ai-example__logs">
                <li v-for="(log, index) in logs" :key="index">{{ log }}</li>
            </ul>
        </section>

        <WmcsAi v-model="visible" v-model:theme="theme" title="智创AI 助手" :api="api" :handlers="handlers"
            :commands="commands" :suggestions="suggestions" :get-client-context="getClientContext"
            theme-storage-key="playground-ai-theme" model-storage-key="playground-ai-model" :top="16" :width="400"
            :sidebar-width="200" :batch-delete="true"
            welcome-fallback="你好，我是演示用的 AI 助手。可以试试点击下方的快捷指令，或者直接说「关闭所有图层」。"
            @action="onAction" @error="onError" @model-change="onModelChange" @confirm-change="onConfirmChange" />
    </div>
</template>

<style scoped>
.ai-example {
    display: grid;
    gap: 14px;
    align-content: start;
}

.ai-example__bar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 12px;
}

.ai-example__open {
    min-height: 34px;
    padding: 0 16px;
    border: 1px solid #168b70;
    border-radius: 4px;
    color: #fff;
    background: #168b70;
    cursor: pointer;
}

.ai-example__hint {
    color: #71807b;
    font-size: 12px;
}

.ai-example__hint code {
    padding: 1px 5px;
    border-radius: 3px;
    background: #edf1ef;
    font-size: 11.5px;
}

.ai-example__auth {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 10px;
}

.ai-example__auth button {
    min-height: 30px;
    padding: 0 12px;
    border: 1px solid #168b70;
    border-radius: 4px;
    color: #fff;
    background: #168b70;
    font-size: 12.5px;
    cursor: pointer;
}

.ai-example__auth button.is-plain {
    color: #168b70;
    background: transparent;
}

.ai-example__auth button:disabled {
    cursor: wait;
    opacity: .55;
}

.ai-example__ok {
    color: #168b70;
    font-size: 12px;
}

.ai-example__fail {
    color: #d93b3b;
    font-size: 12px;
}

.ai-example__idle {
    color: #71807b;
    font-size: 12px;
}

.ai-example__panel {
    padding: 14px 16px;
    border: 1px solid #dce5e1;
    border-radius: 6px;
    background: #fff;
    box-shadow: var(--shadow-high, 0 4px 16px rgba(0, 0, 0, 0.06));
}

.ai-example__panel h4 {
    margin: 0 0 10px;
    color: #18332c;
    font-size: 13px;
}

.ai-example__layers,
.ai-example__logs {
    display: grid;
    gap: 6px;
    margin: 0;
    padding: 0;
    list-style: none;
}

.ai-example__layers li {
    display: flex;
    align-items: center;
    gap: 8px;
    color: #18332c;
    font-size: 12.5px;
}

.ai-example__layers span {
    min-width: 48px;
    padding: 1px 6px;
    border-radius: 3px;
    color: #71807b;
    background: #edf1ef;
    font-size: 11.5px;
    text-align: center;
}

.ai-example__layers span.is-on {
    color: #fff;
    background: #168b70;
}

.ai-example__layers code {
    margin-left: auto;
    color: #71807b;
    font-size: 11.5px;
}

.ai-example__logs li,
.ai-example__empty {
    color: #71807b;
    font-size: 12px;
    line-height: 1.7;
}

.ai-example__empty {
    margin: 0;
}
</style>
