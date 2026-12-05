/* =========================================================
   云端排行榜配置（Supabase）
   1. 在 https://supabase.com 新建免费项目
   2. 在 SQL Editor 运行 supabase/leaderboard.sql
   3. 复制 Project URL 和 Publishable key（sb_publishable_...）
      旧项目也可以用 Legacy anon public key（eyJ...）
   注意：这里只能填 publishable 或 legacy anon；
        绝对不要填 sb_secret_ / service_role key。
   ========================================================= */
window.LEADERBOARD_CONFIG = {
  supabaseUrl: "https://fvtchihwzztoqgvfbcjq.supabase.co",
  supabaseAnonKey: "sb_publishable_WF_09C-eA_g1EAfY8nnG8Q_nL4WHaYH",
  table: "scores",
  limit: 20,
};
