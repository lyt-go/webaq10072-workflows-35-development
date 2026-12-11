// 兼容旧入口：净化与渲染逻辑已迁移到 src/bulletin/sanitize.ts。
// 公开正文只保留段落、加粗、换行和强调；span、title 属性与表格结构都会被剔除。
export { renderBulletin, sanitizeBulletinHtml } from '/src/bulletin/sanitize.ts'
