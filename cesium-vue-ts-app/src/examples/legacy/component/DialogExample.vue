<script setup lang="ts">
import { WmcsPopup, type PopupRect } from '@wmcs/component';
import { ref } from 'vue';

const visible = ref(false);
const modal = ref(false);
const closeOnClickModal = ref(true);
const closeOnPressEscape = ref(true);
const showClose = ref(true);
const draggable = ref(true);
const resizable = ref(true);
const maximizable = ref(true);
const interceptClose = ref(false);
const customHeaderStyle = ref(false);
const customFooterStyle = ref(false);
const width = ref('560');
const height = ref('');
const left = ref('');
const top = ref('');
const zIndex = ref(2000);

const logs = ref<string[]>([]);
const LOG_LIMIT = 12;

function addLog(message: string): void {
    logs.value = [message, ...logs.value].slice(0, LOG_LIMIT);
}

function formatRect(rect: PopupRect): string {
    return `x=${Math.round(rect.left)} y=${Math.round(rect.top)} w=${Math.round(rect.width)} h=${Math.round(rect.height)}`;
}

function onDrag(rect: PopupRect): void {
    addLog(`drag ${formatRect(rect)}`);
}

function onResize(rect: PopupRect): void {
    addLog(`resize ${formatRect(rect)}`);
}

function onMaximize(maximized: boolean): void {
    addLog(`maximize ${maximized}`);
}

/** 关闭拦截：调用 done() 才真正关闭。 */
function beforeClose(done: () => void): void {
    addLog('beforeClose 拦截');
    window.setTimeout(done, 500);
}

const BOOLEAN_OPTIONS: ReadonlyArray<{ label: string; ref: { value: boolean } }> = [
    { label: 'modal 遮罩', ref: modal },
    { label: '点遮罩关闭', ref: closeOnClickModal },
    { label: 'Esc 关闭', ref: closeOnPressEscape },
    { label: '显示关闭按钮', ref: showClose },
    { label: '可拖拽', ref: draggable },
    { label: '可缩放', ref: resizable },
    { label: '可最大化', ref: maximizable },
    { label: 'beforeClose 拦截', ref: interceptClose },
    { label: '自定义 headerStyle', ref: customHeaderStyle },
    { label: '自定义 footerStyle', ref: customFooterStyle }
];
</script>

<template>
    <div class="dialog-example">
        <section class="dialog-example__controls" aria-label="弹窗属性控制">
            <header>
                <strong>Dialog 弹窗属性</strong>
                <button type="button" class="dialog-example__open" @click="visible = true">打开弹窗</button>
            </header>

            <div class="dialog-example__groups">
                <fieldset>
                    <legend>行为</legend>
                    <label v-for="option in BOOLEAN_OPTIONS" :key="option.label" class="dialog-example__toggle">
                        <input v-model="option.ref.value" type="checkbox" role="switch">
                        <span>{{ option.label }}</span>
                    </label>
                </fieldset>

                <fieldset>
                    <legend>尺寸 / 位置</legend>
                    <label class="dialog-example__field">
                        <span>width</span>
                        <input v-model="width" placeholder="560 / 600px / 50%" aria-label="弹窗宽度">
                    </label>
                    <label class="dialog-example__field">
                        <span>height</span>
                        <input v-model="height" placeholder="留空由内容撑开" aria-label="弹窗高度">
                    </label>
                    <label class="dialog-example__field">
                        <span>left</span>
                        <input v-model="left" placeholder="留空水平居中" aria-label="弹窗左边距">
                    </label>
                    <label class="dialog-example__field">
                        <span>top</span>
                        <input v-model="top" placeholder="留空垂直居中" aria-label="弹窗上边距">
                    </label>
                    <label class="dialog-example__field">
                        <span>zIndex</span>
                        <input v-model.number="zIndex" type="number" aria-label="弹窗层级">
                    </label>
                </fieldset>

                <fieldset>
                    <legend>事件日志</legend>
                    <ol class="dialog-example__logs" aria-live="polite">
                        <li v-for="(log, index) in logs" :key="index">{{ log }}</li>
                        <li v-if="logs.length === 0" class="dialog-example__logs-empty">暂无事件</li>
                    </ol>
                </fieldset>
            </div>
        </section>

        <WmcsPopup v-model="visible" title="作业点详情" :width="width || undefined" :height="height || undefined"
            :left="left || undefined" :top="top || undefined" :modal="modal" :close-on-click-modal="closeOnClickModal"
            :close-on-press-escape="closeOnPressEscape" :show-close="showClose" :draggable="draggable"
            :resizable="resizable" :maximizable="maximizable" :z-index="zIndex"
            :header-style="customHeaderStyle ? { background: '#e8f5f0', color: '#168b70' } : undefined"
            :footer-style="customFooterStyle ? { padding: '16px', background: '#f4faf8' } : undefined"
            :before-close="interceptClose ? beforeClose : undefined" @open="addLog('open')" @opened="addLog('opened')"
            @close="addLog('close')" @closed="addLog('closed')" @drag="onDrag" @resize="onResize"
            @maximize="onMaximize">
            <p class="dialog-example__content">
                作业点：北京大兴基地（116.30°E，39.72°N）<br>
                拖拽标题栏移动、八个方向手柄缩放、右上角最大化；<br>
                试试关闭前拦截与各开关行为。
            </p>

            <template #headerbtns>
                <button type="button" class="dialog-example__header-action" @click="addLog('headerbtns 自定义按钮')">
                    提醒
                </button>
            </template>

            <template #footer>
                <button type="button" class="dialog-example__footer-btn" @click="visible = false">取消</button>
                <button type="button" class="dialog-example__footer-btn dialog-example__footer-btn--primary"
                    @click="visible = false">确定</button>
            </template>
        </WmcsPopup>
    </div>
</template>

<style scoped>
.dialog-example {
    display: grid;
    gap: 14px;
    width: min(720px, 100%);
}

.dialog-example__controls {
    padding: 14px 16px;
    border: 1px solid rgb(255 255 255 / 22%);
    border-radius: 6px;
    background: rgb(14 25 32 / 92%);
    box-shadow: var(--shadow-high);
}

.dialog-example__controls header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
}

.dialog-example__controls header strong {
    color: #f4f8fa;
    font-size: 14px;
}

.dialog-example__open {
    min-height: 32px;
    padding: 0 15px;
    border: 1px solid #168b70;
    border-radius: 4px;
    color: #fff;
    background: #168b70;
    cursor: pointer;
    font-size: 12px;
}

.dialog-example__groups {
    display: grid;
    grid-template-columns: minmax(220px, 1.2fr) minmax(240px, 1fr) minmax(220px, 1fr);
    gap: 14px;
    margin-top: 12px;
}

.dialog-example__groups fieldset {
    min-width: 0;
    margin: 0;
    padding: 10px 12px;
    border: 1px solid rgb(255 255 255 / 16%);
    border-radius: 5px;
}

.dialog-example__groups legend {
    padding: 0 6px;
    color: #9fb4bc;
    font-size: 11px;
}

.dialog-example__toggle {
    display: flex;
    align-items: center;
    gap: 7px;
    min-height: 24px;
    color: #d7e3e8;
    font-size: 12px;
    cursor: pointer;
}

.dialog-example__toggle input {
    width: 14px;
    height: 14px;
    margin: 0;
    accent-color: #168b70;
}

.dialog-example__field {
    display: grid;
    grid-template-columns: 62px 1fr;
    align-items: center;
    gap: 8px;
    margin-top: 8px;
    color: #9fb4bc;
    font-size: 12px;
}

.dialog-example__field input {
    min-width: 0;
    height: 28px;
    padding: 0 8px;
    border: 1px solid rgb(255 255 255 / 22%);
    border-radius: 4px;
    color: #f4f8fa;
    background: #17272f;
    font-size: 12px;
}

.dialog-example__logs {
    max-height: 150px;
    margin: 0;
    padding: 4px 0 0 18px;
    overflow: auto;
    color: #d7e3e8;
    font-family: Consolas, monospace;
    font-size: 11px;
    line-height: 1.7;
}

.dialog-example__logs-empty {
    color: #71807b;
    list-style: none;
}

.dialog-example__content {
    margin: 0;
    color: #33414a;
    font-size: 13px;
    line-height: 1.9;
}

.dialog-example__footer-btn {
    min-height: 30px;
    margin-left: 8px;
    padding: 0 14px;
    border: 1px solid #b9c6cc;
    border-radius: 4px;
    color: #33414a;
    background: #fff;
    cursor: pointer;
    font-size: 12px;
}

.dialog-example__footer-btn--primary {
    border-color: #168b70;
    color: #fff;
    background: #168b70;
}

.dialog-example__header-action {
    height: 24px;
    padding: 0 9px;
    border: 1px solid #b9c6cc;
    border-radius: 4px;
    color: #33414a;
    background: #fff;
    cursor: pointer;
    font-size: 11px;
    transition:
        border-color 120ms ease,
        color 120ms ease;
}

.dialog-example__header-action:hover {
    border-color: #168b70;
    color: #168b70;
}
</style>
