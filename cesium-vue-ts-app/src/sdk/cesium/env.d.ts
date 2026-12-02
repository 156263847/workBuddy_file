/** 静态资源模块声明（PNG 等导入返回 URL 字符串）。 */
declare module '*.png' {
    const src: string;
    export default src;
}

/** Vite 强制输出为独立文件的资源 URL。 */
declare module '*?url&no-inline' {
    const src: string;
    export default src;
}
