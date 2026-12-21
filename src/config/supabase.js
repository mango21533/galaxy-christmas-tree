import { APP_CONFIG } from './app.config.js';

// 统一从自用配置中心读取，改一处即可。
export const SUPABASE_URL = APP_CONFIG.SUPABASE_URL;
export const SUPABASE_PUBLISHABLE_KEY = APP_CONFIG.SUPABASE_PUBLISHABLE_KEY;
