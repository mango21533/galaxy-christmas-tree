# 星河圣诞树 · 自建 Supabase 部署指南（自用版）

这份指南带你把「扫码上传照片」用到的云端存储换成**你自己的 Supabase**，然后把网页部署到**你自己的 GitHub Pages**。

全程免费额度即可（Supabase Free 方案），大约需要 20～30 分钟。所有命令在「终端」里执行；带 `supabase` 的步骤需要安装 Supabase CLI。

---

## 流程总览

```
① 注册 Supabase 项目  →  ② 执行一段 SQL（建表和存储桶）
        ↓
③ 部署一个云函数（Edge Function）  →  ④ 关闭旧的 JWT 校验
        ↓
⑤ 把项目 URL / Key 填进 app.config.js
        ↓
⑥ Fork 仓库到你自己的 GitHub  →  ⑦ 提交改动，自动部署到你的 Pages
        ↓
完成：车机打开你的网址 → 点「扫码上传」→ 手机扫码传照片
```

---

## 第 ① 步：创建 Supabase 项目

1. 打开 <https://supabase.com>，用 GitHub 账号登录（可复用你要 Fork 的那个账号）。
2. 点 **New project**，填写：
   - **Name**：随意，例如 `galaxy-tree`（只能用小写字母、数字、连字符）。
   - **Database Password**：设一个强密码并记下来（本方案其实用不到，但创建时必须填）。
   - **Region**：选离你近的，例如 `East Asia (Tokyo)` 或 `Southeast Asia (Singapore)`，国内访问更快。
3. 点 **Create new project**，等 1～2 分钟初始化完成。

创建好后，进入项目 **Settings → API**，记下两个值（后面要用）：

- **Project URL**：形如 `https://xxxxxxxx.supabase.co`
- **Publishable key**：形如 `sb_publishable_xxxxxxxx`（新版）；如果看到的是 `anon` key（`eyJ...` 开头）也可以，同样能用。

> 这两个值可以放在前端代码里，本来就允许公开。**任何 `service_role` / secret key 都不要写进代码或发给别人。**

---

## 第 ② 步：执行 SQL（建表 + 建存储桶）

1. 在 Supabase 项目左侧菜单点 **SQL Editor** → **New query**。
2. 打开本仓库的 `supabase/tree-share.sql` 文件，把**全部内容**复制粘贴进去。
3. 点右下角 **Run**（或 `Cmd/Ctrl + Enter`）。看到 `Success. No rows returned` 即成功。

这段 SQL 会创建：
- 8 张数据表 + 1 个事务函数 `tree_share_transaction`
- 一个私有存储桶 `tree-share-photos`（只允许 JPEG、单张 ≤ 300KB）

4. **检查存储桶权限**（重要）：左侧 **Storage**，找到 `tree-share-photos`，确认它是 **Private**（没有 Public 开关）。SQL 已经用策略限制了访问，这里只需确认没有额外开放 anonymous 读写的策略。

---

## 第 ③ 步：部署云函数（Edge Function）

这一步需要 Supabase CLI。用 Homebrew 安装（macOS）：

```bash
brew install supabase/tap/supabase
```

然后在本仓库目录执行（把 `你的项目引用ID` 换成项目的 Reference ID，在 **Settings → General → Project Ref** 查看）：

```bash
cd 本仓库目录

# 登录 Supabase（会打开浏览器授权）
supabase login

# 关联你的项目
supabase link --project-ref 你的项目引用ID

# 部署云函数
supabase functions deploy tree-share --no-verify-jwt
```

> `--no-verify-jwt` 等价于关掉函数的 JWT 校验；本方案用 Publishable Key + 匿名浏览器凭证校验，不需要登录态。

如果提示需要 `SUPABASE_SERVICE_ROLE_KEY` 等环境变量：Supabase 部署 Edge Function 时会自动注入 `SUPABASE_URL` 和 `SUPABASE_SERVICE_ROLE_KEY`，**无需手动设置**。

---

## 第 ④ 步：关闭旧的 JWT 校验（网页端确认）

在 Supabase 控制台 **Dashboard → Edge Functions → tree-share → Configuration**，找到 **Verify JWT with legacy secret**，确认它是 **关闭** 状态（第 ③ 步用了 `--no-verify-jwt` 一般已自动关闭）。若仍是开启，请关闭并保存。

---

## 第 ⑤ 步：填入你自己的配置

打开 `src/config/app.config.js`，把你第 ① 步记下的两个值填进去：

```js
export const APP_CONFIG = {
  SUPABASE_URL: 'https://你的项目引用.supabase.co',      // ← 改成你的 Project URL
  SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_你的key',     // ← 改成你的 Publishable key
  UPLOAD_PAGE: '',                                        // ← 留空即可（用同站点的 upload.html）
};
```

> 下面这两行是原作者署名，**请保留**，不要删除：
> ```js
> export const ORIGINAL_AUTHOR = { repo: '...', douyin: 'Vvxxx1223' };
> ```

---

## 第 ⑥ 步：Fork 仓库到你自己的 GitHub

1. 打开 <https://github.com/zwxll/galaxy-christmas-tree>，点右上角 **Fork**，选择你自己的账号（`mango21533`）。
2. 把你改好的代码推到你的 Fork。有两种方式：

**方式 A：命令行（推荐）**

```bash
cd 本仓库目录
git remote set-url origin https://github.com/mango21533/galaxy-christmas-tree.git
git add -A
git commit -m "自用改造：新增扫码上传照片 + 自建 Supabase 配置"
git push -u origin main
```

**方式 B：网页上传（不想用命令行）**

在 Fork 后的仓库页面点 **Add file → Upload files**，把改动后的文件上传，提交即可。

---

## 第 ⑦ 步：开启 GitHub Pages

1. 在你的 Fork 仓库点 **Settings → Pages**。
2. **Build and deployment → Source** 选 **GitHub Actions**。
3. 仓库里已带部署工作流 `.github/workflows/deploy.yml`，只要你 push 到 `main`，就会自动构建并部署。
4. 等 1～2 分钟，在 **Actions** 页看到绿色勾，说明部署成功。
5. 你的网址是：`https://mango21533.github.io/galaxy-christmas-tree/`

> 如果 Pages 页显示 Source 里没有 GitHub Actions 选项，选 **Deploy from a branch**，分支选 `main`、目录选 `/(root)` 也可，但那样需要先在本地 `npm run build` 并把 `dist` 内容提交——更推荐用 GitHub Actions 自动构建。

---

## 使用方式（部署完成后）

1. **车机**打开 `https://mango21533.github.io/galaxy-christmas-tree/`（建议全屏）。
2. 点工具栏 **扫码上传** → 弹出二维码，保持这个窗口。
3. **手机微信**扫码 → 打开上传页 → 选照片 → 点「上传到车机」。
4. 几秒后车机上的圣诞树自动出现照片（每 4 秒轮询一次）。
5. 想换一批照片：手机重新扫码上传即可；想换房间：车机点「刷新二维码」。

---

## 常见问题

**Q：上传后车机一直没显示照片？**
- 确认第 ②③ 步的 SQL 和云函数都部署成功（Supabase Dashboard 里能看到 `tree_share` 表和 `tree-share` 函数）。
- 确认 `app.config.js` 里的 URL / Key 填的是**你自己的**项目。
- 车机点「立即检查照片」手动触发一次。

**Q：提示「今天生成海报次数较多」？**
- 后端对同一 IP 每天限制 20 次上传会话，自用足够；等次日或换网络即可。

**Q：照片数量上限？**
- 每个房间最多 25 张，单张 ≤ 300KB（上传页会自动压缩）。

**Q：二维码发了别人会怎样？**
- 二维码含上传凭证，拿到的人能往这个房间传照片。自用请勿外发；泄露了就在车机点「刷新二维码」作废旧房间。

**Q：微信里打不开上传页？**
- 微信内置浏览器功能有限，点右上角「···」→「在浏览器打开」即可；拍照/选图功能在浏览器里更稳定。

---

## 版权与署名

本项目 Fork 自 <https://github.com/zwxll/galaxy-christmas-tree>，原作者抖音号 `Vvxxx1223`。二次创作版本已完整保留原作者署名与版权声明（README、分享弹窗、上传页页脚）。请勿抹除署名、倒卖或违规商用。
