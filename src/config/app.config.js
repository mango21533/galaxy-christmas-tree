/**
 * ============================================================
 *  自用配置中心 —— 只需修改这个文件
 * ============================================================
 *
 *  1) 把你自己的 Supabase 项目信息填到下面两处。
 *     创建项目、执行 SQL、部署函数的方法见 docs/自建Supabase部署指南.md
 *
 *  2) UPLOAD_PAGE 是手机扫码后打开的上传页地址。
 *     - 留空字符串 '' 表示使用当前站点下的 upload.html（推荐，Fork 后无需改动）。
 *     - 如果你把上传页部署在别的域名，就填完整地址，例如：
 *       'https://mango21533.github.io/galaxy-christmas-tree/upload.html'
 *
 *  注意：这里只放公开可分发的信息（Publishable Key 本来就允许出现在前端）。
 *  切勿把 service_role 密钥写进本文件或任何前端代码。
 */
export const APP_CONFIG = {
  SUPABASE_URL: 'https://nrotnsxsqgjbicytllms.supabase.co',
  SUPABASE_PUBLISHABLE_KEY: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Im5yb3Ruc3hzcWdqYmljeXRsbG1zIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTc4NDg5NzIsImV4cCI6MjExMzQyNDk3Mn0.8TXGtM77K8fssEM3IIRVhcWgajxqZDMNxcd3g7wRX3A',
  UPLOAD_PAGE: '',
};

// 原作者声明（二次创作必须保留，请勿删除）
export const ORIGINAL_AUTHOR = {
  repo: 'https://github.com/zwxll/galaxy-christmas-tree',
  douyin: 'Vvxxx1223',
};
