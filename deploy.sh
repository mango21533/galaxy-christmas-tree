#!/usr/bin/env bash
# 星河圣诞树 · 自用版一键部署脚本
# 用法：网络恢复、拿到 classic Token（ghp_ 开头）后，在项目根目录执行：
#   ./deploy.sh
# 也可以用环境变量传入 Token，避免交互输入：
#   GH_TOKEN=ghp_xxxx ./deploy.sh
set -euo pipefail

PROJECT_DIR="$(cd "$(dirname "$0")" && pwd)"
OWNER="mango21533"
REPO="galaxy-christmas-tree"
BRANCH="main"
REPO_DESC="星河粒子圣诞树 自用改造版（车机扫码上传照片）"

echo "=========================================="
echo " 星河圣诞树 · 一键部署到 GitHub Pages"
echo "=========================================="

# ---------- 1. 读取 Token ----------
if [[ -n "${GH_TOKEN:-}" ]]; then
  TOKEN="$GH_TOKEN"
else
  read -rsp "请输入 classic Token（ghp_ 开头，输入时不显示）: " TOKEN
  echo
fi

if [[ "$TOKEN" != ghp_* ]]; then
  echo "错误：Token 必须以 ghp_ 开头。你给的可能是细粒度 Token（github_pat_），它无法建仓。"
  echo "请到 https://github.com/settings/tokens 生成 classic Token（勾选 repo + workflow）。"
  exit 1
fi

# curl 公共请求头
AUTH=(-H "Authorization: Bearer ${TOKEN}" -H "Accept: application/vnd.github+json" -H "X-GitHub-Api-Version: 2022-11-28")

# ---------- 2. 验证身份 ----------
echo "[1/5] 验证 Token 身份..."
LOGIN="$(curl -fsS "${AUTH[@]}" https://api.github.com/user | python3 -c "import sys,json; print(json.load(sys.stdin).get('login',''))" 2>/dev/null || true)"
if [[ "$LOGIN" != "$OWNER" ]]; then
  echo "错误：Token 属于 '$LOGIN'，期望 '$OWNER'。请确认用的是 mango21533 的 Token。"
  exit 1
fi
echo "      身份验证成功：$LOGIN"

# ---------- 3. 创建仓库（已存在则跳过） ----------
echo "[2/5] 创建仓库 ${OWNER}/${REPO}..."
CREATE_BODY="$(python3 -c 'import json; print(json.dumps({"name":"galaxy-christmas-tree","description":"星河粒子圣诞树 自用改造版（车机扫码上传照片）","private":False,"auto_init":False,"has_issues":False,"has_wiki":False}))')"
HTTP_CODE="$(curl -sS -o /tmp/gh_create_result.json -w "%{http_code}" -X POST "${AUTH[@]}" https://api.github.com/user/repos -d "$CREATE_BODY" || true)"
if [[ "$HTTP_CODE" == "201" ]]; then
  echo "      仓库创建成功"
elif [[ "$HTTP_CODE" == "422" ]]; then
  echo "      仓库已存在，跳过创建"
else
  echo "      建仓失败（HTTP ${HTTP_CODE}）:"
  cat /tmp/gh_create_result.json 2>/dev/null || true
  echo
  echo "      如果是 'Resource not accessible'，说明 Token 权限不足，请确认勾选了 repo + workflow。"
  exit 1
fi

# ---------- 4. 提交改动并推送 ----------
echo "[3/5] 提交改动并推送到 ${BRANCH} 分支..."
cd "$PROJECT_DIR"
# 若工作区有未提交改动，先提交（用内置身份，不依赖全局 git 配置）
if [[ -n "$(git status --porcelain)" ]]; then
  git add -A
  git -c user.name="mango21533" -c user.email="859352212@qq.com" \
    commit -m "feat: 自用改造 - 扫码上传照片 + Supabase 配置集中化 + 隐藏页面署名" >/dev/null
  echo "      已提交本地改动"
else
  echo "      工作区无新改动"
fi
git remote remove origin 2>/dev/null || true
git remote add origin "https://x-access-token:${TOKEN}@github.com/${OWNER}/${REPO}.git"
if git push -u origin "$BRANCH"; then
  echo "      代码推送成功"
else
  echo "      推送失败，请检查网络或 Token 权限。"
  git remote set-url origin "https://github.com/${OWNER}/${REPO}.git"
  exit 1
fi
# 推送后立即把 Token 从 remote 中移除，避免明文留在 .git/config
git remote set-url origin "https://github.com/${OWNER}/${REPO}.git"
echo "      已清除本地 remote 中的 Token"

# ---------- 5. 启用 GitHub Pages（workflow 模式） ----------
echo "[4/5] 启用 GitHub Pages..."
PAGES_BODY='{"build_type":"workflow"}'
HTTP_CODE="$(curl -sS -o /tmp/gh_pages_result.json -w "%{http_code}" -X PUT "${AUTH[@]}" -H "Content-Type: application/json" https://api.github.com/repos/${OWNER}/${REPO}/pages -d "$PAGES_BODY" || true)"
if [[ "$HTTP_CODE" == "201" || "$HTTP_CODE" == "204" ]]; then
  echo "      Pages 已启用，正在等待构建..."
elif [[ "$HTTP_CODE" == "409" ]]; then
  echo "      Pages 之前已配置，继续等待构建..."
else
  echo "      Pages 配置返回 HTTP ${HTTP_CODE} :"
  cat /tmp/gh_pages_result.json 2>/dev/null || true
  echo
  echo "      不影响代码推送；可稍后到仓库 Settings > Pages 手动选择 GitHub Actions。"
fi

# ---------- 6. 等待并检查部署 ----------
echo "[5/5] 等待部署完成（最多约 2 分钟）..."
STATUS="unknown"
for i in $(seq 1 24); do
  STATUS="$(curl -fsS "${AUTH[@]}" "https://api.github.com/repos/${OWNER}/${REPO}/pages" 2>/dev/null | python3 -c "import sys,json; print(json.load(sys.stdin).get('status',''))" 2>/dev/null || true)"
  if [[ "$STATUS" == "built" ]]; then
    break
  fi
  sleep 5
done

echo ""
echo "=========================================="
if [[ "$STATUS" == "built" ]]; then
  echo " 部署成功！"
  echo " 访问地址：https://${OWNER}.github.io/${REPO}/"
  echo " 手机上传页：https://${OWNER}.github.io/${REPO}/upload.html"
else
  echo " 代码已推送，Pages 仍在构建中（当前状态：${STATUS}）。"
  echo " 请稍后访问：https://${OWNER}.github.io/${REPO}/"
  echo " 若长时间无法访问，到仓库 Actions 页查看构建日志。"
fi
echo "=========================================="
echo " 提醒：部署完成后到 https://github.com/settings/tokens 撤销本次用的 Token。"
