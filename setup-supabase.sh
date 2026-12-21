#!/usr/bin/env bash
# 星河圣诞树 · 全自动搭建自己的 Supabase 并接上自用版
# 用法：SB_TOKEN=sbp_xxx GH_TOKEN=ghp_xxx ./setup-supabase.sh
#   或两者都通过交互输入（不回显）
set -euo pipefail

PROJECT_DIR="$(cd "$(dirname "$0")" && pwd)"
cd "$PROJECT_DIR"
SB_API="https://api.supabase.com/v1"

echo "=========================================="
echo " 星河圣诞树 · 自建 Supabase 全自动配置"
echo "=========================================="

# ---------- 读取令牌 ----------
if [[ -n "${SB_TOKEN:-}" ]]; then SUPABASE_TOKEN="$SB_TOKEN"; else
  read -rsp "请输入 Supabase 访问令牌（sbp_ 开头）: " SUPABASE_TOKEN; echo; fi
if [[ -n "${GH_TOKEN:-}" ]]; then GITHUB_TOKEN="$GH_TOKEN"; else
  read -rsp "请输入 GitHub classic Token（ghp_ 开头，用于重新部署）: " GITHUB_TOKEN; echo; fi

SB_HEADER=(-H "Authorization: Bearer ${SUPABASE_TOKEN}")
GH_HEADER=(-H "Authorization: Bearer ${GITHUB_TOKEN}" -H "Accept: application/vnd.github+json")

# ---------- 1. 确认组织 ----------
echo "[1/7] 读取 Supabase 组织..."
ORGS_JSON="$(curl -fsS "${SB_HEADER[@]}" "${SB_API}/organizations")"
ORG_SLUG="$(echo "$ORGS_JSON" | python3 -c "
import sys,json
d=json.load(sys.stdin)
if not d: print(''); sys.exit()
print(d[0]['slug'])
")"
if [[ -z "$ORG_SLUG" ]]; then
  echo "错误：账号下没有组织。请先在 Supabase 网页创建一个组织。"
  exit 1
fi
echo "      使用组织: $ORG_SLUG"

# ---------- 2. 创建项目 ----------
echo "[2/7] 创建 Supabase 项目（约 1-2 分钟）..."
DB_PASS="$(python3 -c 'import secrets; print("Gt" + secrets.token_urlsafe(18))')"
CREATE_BODY="$(python3 -c "
import json,sys
print(json.dumps({
  'name': 'galaxy-tree',
  'organization_slug': sys.argv[1],
  'db_pass': sys.argv[2],
  'region': 'ap-southeast-1'
}))
" "$ORG_SLUG" "$DB_PASS")"
HTTP_CODE="$(curl -sS -o /tmp/sb_create.json -w '%{http_code}' -X POST "${SB_HEADER[@]}" \
  -H 'Content-Type: application/json' "${SB_API}/projects" -d "$CREATE_BODY" || true)"
if [[ "$HTTP_CODE" == "201" ]]; then
  echo "      项目创建请求成功，等待初始化..."
elif [[ "$HTTP_CODE" == "422" ]] && grep -q "already exists" /tmp/sb_create.json 2>/dev/null; then
  echo "      项目已存在，寻找现有项目..."
  PROJECT_REF="$(curl -fsS "${SB_HEADER[@]}" "${SB_API}/projects" | python3 -c "
import sys,json
d=json.load(sys.stdin)
for p in d:
    if p.get('name')=='galaxy-tree': print(p['ref']); break
")"
else
  echo "      建项目失败 HTTP ${HTTP_CODE}，响应如下:"
  cat /tmp/sb_create.json 2>/dev/null || true
  echo
  exit 1
fi

# 提取 project ref 并等待就绪
if [[ -z "${PROJECT_REF:-}" ]]; then
  PROJECT_REF="$(python3 -c "import json; print(json.load(open('/tmp/sb_create.json')).get('ref',''))")"
fi
echo "      项目 Ref: $PROJECT_REF"
echo "      等待数据库就绪..."
for i in $(seq 1 40); do
  STATUS="$(curl -sS "${SB_HEADER[@]}" "${SB_API}/projects/${PROJECT_REF}" 2>/dev/null | python3 -c "
import sys,json
try:
    d=json.load(sys.stdin); print(d.get('status',''))
except: print('')
" || true)"
  if [[ "$STATUS" == "ACTIVE_HEALTHY" || "$STATUS" == "ACTIVE" ]]; then
    echo "      项目就绪 ${STATUS}"
    break
  fi
  sleep 5
done

# ---------- 3. 执行 SQL ----------
echo "[3/7] 执行建表 SQL（519 行）..."
# 去掉外层 begin/commit —— Management API 的 database/query 自身按单事务执行，
# 内层再包一层 begin/commit 可能触发 "there is no transaction in progress" 之类错误。
SQL_CONTENT="$(grep -vE '^(begin|commit);[[:space:]]*$' supabase/tree-share.sql | python3 -c 'import sys,json; print(json.dumps(sys.stdin.read()))')"
SQL_BODY="{\"query\": ${SQL_CONTENT}}"
HTTP_CODE="$(curl -sS -o /tmp/sb_sql.json -w '%{http_code}' -X POST "${SB_HEADER[@]}" \
  -H 'Content-Type: application/json' "${SB_API}/projects/${PROJECT_REF}/database/query" \
  -d "$SQL_BODY" || true)"
if [[ "$HTTP_CODE" == "200" ]]; then
  echo "      SQL 执行成功"
else
  echo "      SQL 执行返回 HTTP $HTTP_CODE:"
  cat /tmp/sb_sql.json 2>/dev/null || true
  echo
  echo "      继续执行（若表已存在可忽略）..."
fi

# ---------- 4. 部署 Edge Function ----------
echo "[4/7] 部署 tree-share 云函数..."
META='{"entrypoint_path":"index.ts","verify_jwt":false,"name":"tree-share"}'
curl -fsS -X POST "${SB_HEADER[@]}" \
  -F "file=@supabase/functions/tree-share/index.ts;filename=index.ts" \
  -F "file=@supabase/functions/tree-share/handler.mjs;filename=handler.mjs" \
  -F "file=@supabase/functions/tree-share/validation.mjs;filename=validation.mjs" \
  -F "metadata=${META};type=application/json" \
  "${SB_API}/projects/${PROJECT_REF}/functions/deploy?slug=tree-share" -o /tmp/sb_fn.json || {
    echo "      函数部署失败:"
    cat /tmp/sb_fn.json 2>/dev/null || true
    exit 1
  }
echo "      云函数部署成功"

# ---------- 5. 获取 URL 和 key ----------
echo "[5/7] 获取项目 URL 和 Publishable key..."
PROJECT_URL="https://${PROJECT_REF}.supabase.co"
KEYS_JSON="$(curl -fsS "${SB_HEADER[@]}" "${SB_API}/projects/${PROJECT_REF}/api-keys")"
PUB_KEY="$(echo "$KEYS_JSON" | python3 -c "
import sys,json
d=json.load(sys.stdin)
for k in d:
    t=(k.get('type') or k.get('name') or '').lower()
    if 'publishable' in t or k.get('name')=='anon':
        print(k.get('api_key') or k.get('key') or ''); break
")"
if [[ -z "$PUB_KEY" ]]; then
  echo "      未找到 publishable key，原始响应："
  echo "$KEYS_JSON" | head -c 800
  echo
  exit 1
fi
echo "      URL: $PROJECT_URL"
echo "      Key: ${PUB_KEY:0:24}..."

# ---------- 6. 写入配置 ----------
echo "[6/7] 写入 app.config.js..."
python3 - "$PROJECT_URL" "$PUB_KEY" <<'PY'
import sys, re
url, key = sys.argv[1], sys.argv[2]
p = 'src/config/app.config.js'
s = open(p, encoding='utf-8').read()
s = re.sub(r"SUPABASE_URL: '[^']*'", f"SUPABASE_URL: '{url}'", s)
s = re.sub(r"SUPABASE_PUBLISHABLE_KEY: '[^']*'", f"SUPABASE_PUBLISHABLE_KEY: '{key}'", s)
open(p, 'w', encoding='utf-8').write(s)
print('      配置已写入')
PY

# ---------- 7. 本地验证 + 提交推送 ----------
echo "[7/7] 本地验证并推送..."
npm run build >/dev/null 2>&1 && echo "      构建通过" || { echo "      构建失败"; exit 1; }
npm test >/dev/null 2>&1 && echo "      测试通过" || { echo "      测试失败"; exit 1; }
git add -A
git -c user.name="mango21533" -c user.email="859352212@qq.com" \
  commit -m "feat: 接入自建 Supabase 项目" >/dev/null 2>&1 || echo "      无新改动"
git push "https://x-access-token:${GITHUB_TOKEN}@github.com/mango21533/galaxy-christmas-tree.git" main >/dev/null 2>&1 && echo "      推送成功" || {
  echo "      推送失败"; exit 1;
}

echo ""
echo "=========================================="
echo " 全部完成！"
echo " 项目 URL: $PROJECT_URL"
echo " 站点: https://mango21533.github.io/galaxy-christmas-tree/"
echo " 数据库密码（请妥善保存）: $DB_PASS"
echo "=========================================="
echo " 提醒：用完请到 Supabase / GitHub 撤销本次令牌。"
