# BP 转 Teaser Web 部署说明

## 当前推荐：Netlify

项目已支持 Netlify 部署：

- `public/` 托管网页前端。
- `netlify/functions/` 处理上传、聊天、生成和历史记录。
- `netlify.toml` 写入构建配置。
- 聊天补充规则保存在 Netlify Blobs。
- 真实生成器在 Netlify Function 中调用 OpenAI API。

部署步骤见 `GITHUB_DEPLOY.md`。

## Netlify 环境变量

必须在 Netlify 后台添加：

```text
OPENAI_API_KEY=你的 OpenAI API Key
OPENAI_MODEL=gpt-4.1-mini
```

可选测试变量：

```text
TEASER_DRY_RUN=1
```

开启 dry run 后不会调用 OpenAI，只验证上传、聊天、生成和下载链路。

## 不要在 Netlify 配置 TEASER_GENERATOR_CMD

`TEASER_GENERATOR_CMD` 是本机或 Render/VPS 常驻 Node 服务用的。Netlify 没有常驻进程，也不能跑你的 Windows PowerShell 路径，所以 Netlify 版本已经改成直接运行：

```text
netlify/functions/generate.mjs
```

## 更新后自动同步

1. 推送代码到 GitHub。
2. Netlify 自动触发部署。
3. 部署完成后刷新网站。

## 大文件说明

Netlify Functions 对请求体和响应体有限制。这个版本适合小型 BP、Word、Excel、PDF 和 PPTX 文件；如果要稳定处理很大的 BP 或生成复杂大 PPT，建议使用 Render/Railway/VPS/Docker 版本。

## 本机运行

本机仍可用原来的 Node 服务：

```powershell
cd "C:\Users\fanyinfeng\Documents\BP转Teaser\teaser-web"
& "C:\Users\fanyinfeng\.cache\codex-runtimes\codex-primary-runtime\dependencies\node\bin\node.exe" .\server.cjs
```

本机 API Key 放在 `.env.local`，该文件已被 `.gitignore` 排除。

