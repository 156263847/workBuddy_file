<script setup lang="ts">
/**
 * AI 对话弹窗示例：右下角挂载 WmcsAiChatPopup，页面下方是「AI 返回数据输出区」。
 *
 * 演示重点：
 *   1. 弹窗通过 Teleport 挂到 body，宿主页面不需要预留任何空间、不会被遮挡布局
 *   2. 形态（悬浮球 / 贴边半嵌）、位置、品牌色、尺寸都可配置，切换后立即生效
 *   3. 宿主通过 @reply / @error 拿到 AI 每次返回的数据，以纯文本输出（不渲染表格）
 *   4. 推荐按钮支持「分组 tab」父子结构：顶部 tab 栏切换，下方只显示当前 tab 的子节点；
 *      带 label/icon/run 的对象不走对话接口，点了触发 @suggestion 并把结果写进聊天记录
 *   5. 本地按钮点击后显示「思考中」三点气泡，run 可用 ctx.done() / ctx.setLoading()
 *      在异步回调里主动控制何时结束并逐字显示回复
 *   6. run 可返回文件卡片（单独或带文字），聊天窗口内支持预览与下载
 *
 * 示例数据：人工影响天气业务的快捷指令，按业务清单配置（6 个分类、11 条指令，其中 3 组暂无内容）。
 *
 * 接入真实页面只要一行：
 *   <WmcsAiChatPopup base-url="..." api-key="..." @reply="..." />
 */
import { nextTick, ref } from 'vue';
import {
    WmcsAiChatPopup,
    type WmcsChatSuggestionGroup,
    type WmcsChatSuggestionContext,
    type WmcsChatSuggestionResult,
    type WmcsChatTable
} from '@wmcs/component';
import { AI_API_KEY, AI_BASE_URL } from '../../config/ai';

type Position = 'bottom-right' | 'bottom-left' | 'top-right' | 'top-left';
type Variant = 'float' | 'edge';

interface PopupApi {
    open: () => void;
    close: () => void;
    toggle: () => void;
    resetPosition: () => void;
}

const variant = ref<Variant>('edge');
const position = ref<Position>('bottom-right');
const accent = ref('#2563eb');
const theme = ref<'light' | 'dark'>('light');
/** 对话接口：true 流式 /conversations/chat/stream，false 普通 /conversations/chat。 */
const streamMode = ref(true);
const open = ref(false);
const popupRef = ref<PopupApi | null>(null);

const accents = ['#2563eb', '#0f766e', '#7c3aed', '#c2410c'];

/** 色系选项（面板头部按钮也能切，切换结果通过 v-model:theme 回传）。 */
const themes: { value: 'light' | 'dark'; label: string }[] = [
    { value: 'light', label: '白色系' },
    { value: 'dark', label: '深色系' }
];

/** 形态切换项。 */
const variants: { value: Variant; label: string; hint: string }[] = [
    { value: 'float', label: '自由悬浮球', hint: '圆形球，可拖到任意位置' },
    { value: 'edge', label: '初始贴边', hint: '一开始就吸在边缘，露出半截' }
];

/** 切换初始位置后把球摆回去（拖动过的位置会被重置）。 */
async function setPosition(item: Position): Promise<void> {
    position.value = item;
    await nextTick();
    popupRef.value?.resetPosition?.();
}

/** 切换初始形态后同样回到初始位置。 */
async function setVariant(item: Variant): Promise<void> {
    variant.value = item;
    await nextTick();
    popupRef.value?.resetPosition?.();
}

/** 回到初始位置。 */
function resetPosition(): void {
    popupRef.value?.resetPosition?.();
}

/** 输出条目：以 JSON 结构原样展示本轮请求 / 响应，不做表格、不做文案加工。 */
interface ReplyEntry {
    id: number;
    time: string;
    /** 本轮结构化数据（request + response，或 error）。 */
    data: unknown;
    /** 是否为错误输出。 */
    isError?: boolean;
}

/** 输出区内容：AI 每次返回数据（reply / error）就追加一条。 */
const outputs = ref<ReplyEntry[]>([]);
let outputSeq = 0;

function nowLabel(): string {
    const d = new Date();
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

function pushOutput(entry: Omit<ReplyEntry, 'id' | 'time'>): void {
    outputs.value.push({ ...entry, id: ++outputSeq, time: nowLabel() });
    // 最多保留 50 条，避免长时间演示撑爆页面
    if (outputs.value.length > 50) outputs.value.splice(0, outputs.value.length - 50);
}

/** 弹窗透传的 reply 事件：按请求体同构的结构输出本轮数据。 */
function onReplyOutput(payload: {
    text: string;
    code: number | null;
    actions: unknown[];
    request: { requestId: string; sessionId: string; input: { type: string; text: string }; modelId: string };
    mode: 'stream' | 'once';
    raw?: Record<string, unknown>;
}): void {
    pushOutput({
        data: {
            endpoint: payload.mode === 'stream' ? 'POST /api/v1/conversations/chat/stream' : 'POST /api/v1/conversations/chat',
            request: payload.request,
            // 普通接口直接给平台完整信封（含 data / meta）；流式给聚合结果
            response:
                payload.mode === 'once' && payload.raw
                    ? payload.raw
                    : { code: payload.code, reply: payload.text, actions: payload.actions }
        },
        isError: payload.code !== null && payload.code !== 0
    });
}

/** 弹窗透传的 error 事件：同样以 JSON 输出。 */
function onErrorOutput(message: string): void {
    pushOutput({ data: { error: message }, isError: true });
}

/** 弹窗透传的 suggestion 事件：点了本地推荐按钮，宿主在这里做自己的业务动作。 */
function onSuggestionOutput(payload: { text: string; action?: string; item: unknown }): void {
    pushOutput({ data: { event: 'suggestion', text: payload.text, action: payload.action ?? null } });
}

/* ---------------- 业务快捷指令配置 ---------------- */

/** 分析结果示例文案（来自业务清单；实际项目里由后端接口返回）。 */
const RESULT = {
    demandArea: '综合气象、农业干旱监测、空气污染和森林火险预报，xx时间，我国xxx省市位xx干旱阶段，森林火险xx，空气污染xx，对人工增雨有作业需求。',
    demandOutlook: '基于需求分析和作业发起过程预报，未来一周作业时段和作业区域建议如下：',
    rainPotential: '根据市气象台未来三天预报结果，11月29日将有降水系统影响我市，预计降水等级为（待填）。根据北京人影冷云作业潜力预报产品，11月29日我市重点时刻作业潜力客观预报产品如下：',
    plan72h: '基于作业潜力客观预报产品，11月29日具体作业计划如下：',
    weatherSummary: '受弱冷空气影响，11月16日夜间北京全市有雨夹雪天气。CMA-BJ数值模式预报雷达回波和累计降水量级显示，降水系统自西向东移动，移动速度约25km/h。降水开始时间为11月19日00时。',
    conditionForecast: '根据作业条件客观预报，北京地区降水云系云顶高度7km附近，云顶温度约-32℃，-5℃高度在4km附近，冷层风向西北风，风速约12m/s。云中过冷水分布高度在3-5km附近，云中过冷水含量达0.12g/m³左右。降水机制为冷云降水。',
    conclusion: '综上所述：全市具有作业潜力。因此作业建议：3-5km附近，可采用高山地基烟炉开展增雨作业。',
    operationPlan: '根据北京人影冷云作业潜力预报结果，分别选取地面作业预案和飞机作业预案：'
} as const;

/**
 * 结构化表格示例：与文案分开传，聊天窗口遇到 tables 自动渲染成表格。
 * 后端返回信封里的 tables 字段、或本地按钮 done({ tables }) 都走同一套渲染。
 */
const TABLES: Record<string, WmcsChatTable> = {
    demandOutlook: {
        title: '未来一周作业时段与区域建议',
        columns: [
            { key: 'date', title: '日期', width: '90px' },
            { key: 'level', title: '降水量级' },
            { key: 'period', title: '作业时段' },
            { key: 'area', title: '作业区域' }
        ],
        rows: [
            { date: '11-29', level: '小到中雨', period: '08:00-12:00', area: '城西、城北' },
            { date: '11-30', level: '小雨', period: '14:00-18:00', area: '城南' },
            { date: '12-02', level: '中雨', period: '06:00-11:00', area: '全市' }
        ]
    },
    plan72h: {
        title: '11月29日作业计划',
        columns: [
            { key: 'type', title: '类型' },
            { key: 'purpose', title: '作业目的' },
            { key: 'time', title: '作业时间' },
            { key: 'area', title: '作业区域' },
            { key: 'height', title: '作业高度' },
            { key: 'mode', title: '作业方式' }
        ],
        rows: [
            { type: '增雨', purpose: '缓解旱情', time: '09:00-11:00', area: '城西', height: '3-5 km', mode: '烟炉' },
            { type: '增雨', purpose: '水库蓄水', time: '15:00-17:00', area: '城北', height: '3-5 km', mode: '飞机' }
        ]
    },
    operationPlan: {
        title: '地面与飞机作业预案',
        columns: [
            { key: 'cloud', title: '云系类型' },
            { key: 'purpose', title: '作业目的' },
            { key: 'area', title: '作业区域' },
            { key: 'station', title: '作业站点' },
            { key: 'part', title: '作业部位' },
            { key: 'period', title: '作业时段' },
            { key: 'mode', title: '作业方式' },
            { key: 'agent', title: '催化剂量' }
        ],
        rows: [
            { cloud: '层积云', purpose: '增雨', area: '城西', station: '西山站', part: '云底', period: '09:00-11:00', mode: '烟炉', agent: '碘化银 20g' },
            { cloud: '高层云', purpose: '增雨', area: '城北', station: '—', part: '过冷水层', period: '15:00-17:00', mode: '飞机', agent: '碘化银 40g' }
        ]
    }
};

/** 有现成结果的指令：模拟异步，完成后返回文案（可带表格），走逐字打字动画。 */
function answerWith(text: string, table?: WmcsChatTable) {
    return (ctx: WmcsChatSuggestionContext): void => {
        ctx.setLoading(true);
        window.setTimeout(() => {
            ctx.done({ text, tables: table ? [table] : undefined });
        }, 1500);
    };
}

/**
 * 生成业务报：模拟异步生成，完成后返回「文字 + 文件卡片」。
 * 换成真实接口地址即可；url 支持 http(s)/blob/data/相对路径。
 */
function reportGenerator(fileName: string, fileUrl: string) {
    return (ctx: WmcsChatSuggestionContext): void => {
        ctx.setLoading(true);
        window.setTimeout(() => {
            ctx.done({
                text: `${fileName} 已生成，正文含要点结论与数据表格，可下载查看。`,
                files: [{
                    name: fileName,
                    url: fileUrl,
                    createdAt: '20:11',
                    size: 20480
                }]
            });
        }, 1500);
    };
}

/**
 * 推荐按钮配置（父子结构 / 分组 tab）：
 *   - 一个分组 = 顶部一个 tab + 下方一组快捷指令；
 *   - 有 `run` 的指令 = 本地返回结果（文案 / 文件卡片），不走对话接口；
 *   - 没有 `run` 的指令 = 只把这句话写进聊天记录，不产生助手气泡。
 *
 * 分类与指令对应业务清单：需求分析 / 条件研判 / 作业预案 / 作业方案 / 指挥实施 / 效果预估。
 */
const suggestions: WmcsChatSuggestionGroup[] = [
    {
        label: '需求分析',
        key: 'demand',
        icon: '📊',
        items: [
            {
                label: '需求区域', text: '分析当前未来一周作业需求区域',
                action: 'demand-area', icon: '📍', run: answerWith(RESULT.demandArea)
            },
            {
                label: '展望区域', text: '分析当前未来一周作业展望区域',
                action: 'demand-outlook', icon: '🗺️', run: answerWith(RESULT.demandOutlook, TABLES.demandOutlook)
            },
            {
                label: '生成报告', text: '生成"作业过程预报和作业展望业务报"',
                action: 'gen-demand-report', icon: '📄',
                run: reportGenerator('作业过程预报和作业展望业务报.docx', '/demo/demand-report.docx')
            }
        ]
    },
    {
        label: '条件研判',
        key: 'condition',
        icon: '🎯',
        items: [
            {
                label: '增雨潜力', text: '分析未来72h的增雨作业潜力区域',
                action: 'rain-potential', icon: '🌧️', run: answerWith(RESULT.rainPotential)
            },
            // 清单中该指令暂无结果：不配 run，点了只把用户这句写进聊天记录
            {
                label: '防雹潜力', text: '分析未来72h的防雹作业潜力区域',
                action: 'hail-potential', icon: '🧊'
            },
            {
                label: '作业计划', text: '制定未来72h的作业计划',
                action: 'plan-72h', icon: '📅', run: answerWith(RESULT.plan72h, TABLES.plan72h)
            },
            {
                label: '生成报告', text: '生成"作业潜力预报和作业计划报"',
                action: 'gen-condition-report', icon: '📄',
                run: reportGenerator('作业潜力预报和作业计划报.docx', '/demo/condition-report.docx')
            }
        ]
    },
    {
        label: '作业预案',
        key: 'plan',
        icon: '📋',
        items: [
            {
                label: '天气综述', text: '天气综述分析',
                action: 'weather-summary', icon: '☁️', run: answerWith(RESULT.weatherSummary)
            },
            {
                label: '条件预报', text: '作业条件客观预报',
                action: 'condition-forecast', icon: '🔬', run: answerWith(RESULT.conditionForecast)
            },
            {
                label: '作业建议', text: '结论和作业建议',
                action: 'conclusion', icon: '✅', run: answerWith(RESULT.conclusion)
            },
            {
                label: '作业预案', text: '作业预案',
                action: 'operation-plan', icon: '📋', run: answerWith(RESULT.operationPlan, TABLES.operationPlan)
            }
        ]
    },
    // 以下三组在清单中暂无快捷指令；组件会过滤空分组，往 items 里加指令后 tab 会自动出现
    { label: '作业方案', key: 'scheme', items: [] },
    { label: '指挥实施', key: 'command', items: [] },
    { label: '效果预估', key: 'effect', items: [] }
];

/** 当前选中的推荐分组 key（v-model 双向绑定）。 */
const activeSuggestionGroup = ref('demand');

/** JSON 序列化（保留 2 空格缩进；undefined 字段自动省略）。 */
function formatJson(value: unknown): string {
    try {
        return JSON.stringify(value, null, 2);
    } catch {
        return String(value);
    }
}

/** 清空输出区。 */
function clearOutputs(): void {
    outputs.value = [];
}

/** 复制某条 JSON（便于把请求体重放到平台）。 */
const copiedId = ref(0);
let copyTimer = 0;
async function copyJson(item: ReplyEntry): Promise<void> {
    const text = formatJson(item.data);
    try {
        await navigator.clipboard.writeText(text);
    } catch {
        return;
    }
    copiedId.value = item.id;
    window.clearTimeout(copyTimer);
    copyTimer = window.setTimeout(() => {
        copiedId.value = 0;
    }, 1500);
}

/** 供宿主页面主动打开弹窗（比如点「问 AI」按钮）。 */
function askAi(): void {
    popupRef.value?.open();
}

const welcome = [
    '你好，我是 只能值班员。',
    '',
    '- 可以问我业务数据、流程与规则',
    '- 支持多轮追问，上下文按会话保存',
    '- 回答中的结构化动作会在回复下方折叠展示'
].join('\n');


</script>

<template>
    <div class="chat-popup-demo">
        <div class="chat-popup-demo__toolbar">
            <div class="chat-popup-demo__group">
                <span class="chat-popup-demo__label">形态</span>
                <button v-for="item in variants" :key="item.value" type="button" class="chat-popup-demo__chip"
                    :class="{ 'is-active': variant === item.value }" :title="item.hint" @click="setVariant(item.value)">
                    {{ item.label }}
                </button>
            </div>
            <div class="chat-popup-demo__group">
                <span class="chat-popup-demo__label">初始位置</span>
                <button v-for="item in ['bottom-right', 'bottom-left', 'top-right', 'top-left'] as Position[]"
                    :key="item" type="button" class="chat-popup-demo__chip" :class="{ 'is-active': position === item }"
                    @click="setPosition(item)">
                    {{ item }}
                </button>
            </div>
            <div class="chat-popup-demo__group">
                <span class="chat-popup-demo__label">色系</span>
                <button v-for="item in themes" :key="item.value" type="button" class="chat-popup-demo__chip"
                    :class="{ 'is-active': theme === item.value }" @click="theme = item.value">
                    {{ item.label }}
                </button>
            </div>
            <div class="chat-popup-demo__group">
                <span class="chat-popup-demo__label">对话接口</span>
                <button v-for="item in [{ value: true, label: '流式 chat/stream' }, { value: false, label: '普通 chat' }]"
                    :key="String(item.value)" type="button" class="chat-popup-demo__chip"
                    :class="{ 'is-active': streamMode === item.value }" @click="streamMode = item.value">
                    {{ item.label }}
                </button>
            </div>
            <div class="chat-popup-demo__group">
                <span class="chat-popup-demo__label">品牌色</span>
                <button v-for="color in accents" :key="color" type="button" class="chat-popup-demo__dot"
                    :class="{ 'is-active': accent === color }" :style="{ background: color }" :aria-label="color"
                    @click="accent = color"></button>
            </div>
            <div class="chat-popup-demo__group">
                <button type="button" class="chat-popup-demo__btn" @click="askAi">点我打开弹窗</button>
                <button type="button" class="chat-popup-demo__btn chat-popup-demo__btn--ghost" @click="resetPosition">
                    重置位置
                </button>
                <span class="chat-popup-demo__hint">open 状态：{{ open ? '展开' : '收起' }}</span>
            </div>
        </div>

        <p class="chat-popup-demo__tip">
            悬浮球可拖动到任意位置，靠近页面任一边（≤48px）会自动吸附并半嵌进去，鼠标移上去滑出；展开后悬浮球隐藏，
            面板可拖标题栏移动、拖八向手柄缩放。右上角「历史会话」按日期分组（今天/昨天/7 天内/30 天内/更早），
            行尾 × 连点两次即可删除该会话；头部月亮/太阳图标可在白色系与深色系之间切换。
            头部副标题跟着连接状态走：正在连接… / 在线 · 模型名 / 连接中断（传 <code>:auto-status="false"</code> 可改回静态文案）。
            面板内不再重复一行连接状态：<b>重新连接</b>在标题栏右侧的刷新图标，<b>模型选择</b>在输入框上方；
            输入框上方的「流式 / 普通」可二选一切换 <code>POST /conversations/chat/stream</code> 与
            <code>POST /conversations/chat</code>，工具栏的「对话接口」与面板内开关双向同步。
        </p>

        <!-- AI 返回数据输出区：弹窗每轮回复结束（reply）/ 报错（error）都会在这里输出结构化 JSON -->
        <section class="chat-popup-demo__output">
            <header class="chat-popup-demo__output-head">
                <h3>AI 返回数据输出</h3>
                <span class="chat-popup-demo__output-hint">每轮回复结束，按请求体同构的结构输出 request + response（JSON，不渲染表格）</span>
                <button v-if="outputs.length" type="button" class="chat-popup-demo__output-clear" @click="clearOutputs">
                    清空
                </button>
            </header>

            <p v-if="!outputs.length" class="chat-popup-demo__output-empty">
                暂无输出 —— 打开右下角弹窗发一条消息，AI 返回的数据会显示在这里。
            </p>

            <div v-else class="chat-popup-demo__output-list">
                <article v-for="item in outputs" :key="item.id" class="chat-popup-demo__output-item"
                    :class="{ 'is-error': item.isError }">
                    <header class="chat-popup-demo__output-item-head">
                        <span class="chat-popup-demo__output-time">{{ item.time }}</span>
                        <button type="button" class="chat-popup-demo__output-copy" @click="copyJson(item)">
                            {{ copiedId === item.id ? '已复制' : '复制' }}
                        </button>
                    </header>
                    <pre class="chat-popup-demo__output-json">{{ formatJson(item.data) }}</pre>
                </article>
            </div>
        </section>

        <WmcsAiChatPopup ref="popupRef" v-model:open="open" v-model:theme="theme" v-model:stream="streamMode"
            :base-url="AI_BASE_URL" :api-key="AI_API_KEY" :variant="variant" :position="position" :accent="accent"
            :welcome="welcome" title="作业调度助手" avatar="AI" launcher-label="AI 助手" :offset="variant === 'edge' ? 16 : 24"
            :width="400" :height="620" @reply="onReplyOutput" @error="onErrorOutput" @suggestion="onSuggestionOutput"
            :suggestions="suggestions" v-model:active-suggestion-group="activeSuggestionGroup" :panel-style="{
                top: '0',
                height: '100%'
            }" />
    </div>
</template>

<style scoped>
.chat-popup-demo {
    display: flex;
    flex-direction: column;
    gap: 12px;
    padding: 16px;
    background: #f4f7fb;
    min-height: 100%;
}

.chat-popup-demo__toolbar {
    display: flex;
    align-items: center;
    gap: 18px;
    flex-wrap: wrap;
    padding: 10px 12px;
    border: 1px solid #e2e8f0;
    border-radius: 10px;
    background: #fff;
}

.chat-popup-demo__group {
    display: flex;
    align-items: center;
    gap: 6px;
}

.chat-popup-demo__label {
    color: #64748b;
    font-size: 12px;
}

.chat-popup-demo__chip {
    padding: 4px 9px;
    border: 1px solid #dbe3ef;
    border-radius: 999px;
    background: #fff;
    color: #475569;
    font-size: 11.5px;
    cursor: pointer;
}

.chat-popup-demo__chip.is-active {
    border-color: #2563eb;
    background: #eff6ff;
    color: #1d4ed8;
}

.chat-popup-demo__dot {
    width: 18px;
    height: 18px;
    padding: 0;
    border: 2px solid transparent;
    border-radius: 50%;
    cursor: pointer;
}

.chat-popup-demo__dot.is-active {
    border-color: #0f172a;
}

.chat-popup-demo__btn {
    padding: 6px 14px;
    border: none;
    border-radius: 6px;
    background: #2563eb;
    color: #fff;
    font-size: 12.5px;
    cursor: pointer;
}

.chat-popup-demo__btn--ghost {
    border: 1px solid #dbe3ef;
    background: #fff;
    color: #475569;
}

.chat-popup-demo__hint {
    color: #94a3b8;
    font-size: 11.5px;
}

.chat-popup-demo__tip {
    margin: -2px 0 0;
    padding: 0 2px;
    color: #64748b;
    font-size: 12px;
    line-height: 1.6;
}

/* ---------- AI 返回数据输出区 ---------- */
.chat-popup-demo__output {
    padding: 14px 16px;
    border: 1px solid #e2e8f0;
    border-radius: 12px;
    background: #fff;
}

.chat-popup-demo__output-head {
    display: flex;
    align-items: baseline;
    gap: 10px;
    margin-bottom: 10px;
}

.chat-popup-demo__output-head h3 {
    margin: 0;
    color: #1f2937;
    font-size: 14px;
}

.chat-popup-demo__output-hint {
    flex: 1;
    color: #94a3b8;
    font-size: 11.5px;
}

.chat-popup-demo__output-clear {
    padding: 2px 10px;
    border: 1px solid #dbe3ef;
    border-radius: 999px;
    background: #fff;
    color: #64748b;
    font-size: 11.5px;
    cursor: pointer;
}

.chat-popup-demo__output-clear:hover {
    border-color: #fca5a5;
    color: #dc2626;
}

.chat-popup-demo__output-empty {
    margin: 0;
    padding: 18px 0;
    color: #94a3b8;
    font-size: 12.5px;
    text-align: center;
}

.chat-popup-demo__output-list {
    display: flex;
    flex-direction: column;
    gap: 8px;
    max-height: 420px;
    overflow-y: auto;
    scrollbar-width: thin;
}

.chat-popup-demo__output-item {
    padding: 8px 12px;
    border: 1px solid #eef2f7;
    border-radius: 8px;
    background: #fbfdff;
    font-size: 12.5px;
}

.chat-popup-demo__output-item.is-error {
    border-color: #fecaca;
    background: #fef2f2;
}

.chat-popup-demo__output-item-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    margin-bottom: 4px;
}

.chat-popup-demo__output-time {
    color: #94a3b8;
    font-family: Consolas, monospace;
    font-size: 11px;
}

.chat-popup-demo__output-copy {
    padding: 1px 8px;
    border: 1px solid #dbe3ef;
    border-radius: 999px;
    background: #fff;
    color: #64748b;
    font-size: 11px;
    cursor: pointer;
    opacity: 0;
    transition: opacity 0.15s, color 0.15s, border-color 0.15s;
}

.chat-popup-demo__output-item:hover .chat-popup-demo__output-copy,
.chat-popup-demo__output-copy:focus-visible {
    opacity: 1;
}

.chat-popup-demo__output-copy:hover {
    border-color: #93c5fd;
    color: #1d4ed8;
}

.chat-popup-demo__output-json {
    margin: 0;
    padding: 8px 10px;
    border-radius: 6px;
    background: #0f172a;
    color: #d7e3f4;
    font-family: Consolas, 'Courier New', monospace;
    font-size: 11.5px;
    line-height: 1.55;
    white-space: pre-wrap;
    word-break: break-all;
    overflow-x: auto;
}

.chat-popup-demo__output-item.is-error .chat-popup-demo__output-json {
    background: #3f1414;
    color: #fecaca;
}
</style>
