# BP 转 Teaser Web

本目录是一个本地网页端工作台，用于把 BP 转 Teaser 的资料上传、模板选择、输出版本、下载结果和 skill 补充规则集中到一个页面里。

## 启动

本机启动仍使用 `server.cjs`：

```powershell
& "C:\Users\fanyinfeng\.cache\codex-runtimes\codex-primary-runtime\dependencies\node\bin\node.exe" .\server.cjs
```

然后打开：

```text
http://127.0.0.1:4173
```

## 功能

- BP 资料上传：最多 10 个文件。
- 模板上传：可上传 PPT / Word 模板；不上传时使用工作区内置模板。
- 输出版本：支持简易版和详细版。
- 文档生成：保存任务文件夹，生成可下载 PPTX 和生成任务说明。
- Skill 更新助手：聊天内容会追加到 `skills/bp-to-teaser/web-skill-updates.md`，生成任务说明会带入这些补充要求。

## 接入真实生成器

当前已内置 OpenAI API 版生成器。本机推荐在 `teaser-web\.env.local` 写入私有配置：

```text
OPENAI_API_KEY=你的 OpenAI API Key
OPENAI_MODEL=gpt-4.1-mini
```

`.env.local` 已被 `.gitignore` 排除，不会随代码提交。Windows 本机无需配置 `TEASER_GENERATOR_CMD`，服务会自动使用内置 PowerShell 生成器。

## Netlify 部署

项目已新增 Netlify Functions：

- `netlify/functions/health.mjs`
- `netlify/functions/chat.mjs`
- `netlify/functions/jobs.mjs`
- `netlify/functions/generate.mjs`

部署到 Netlify 时，API Key 只加在 Netlify 后台 Environment variables：

```text
OPENAI_API_KEY=你的 OpenAI API Key
OPENAI_MODEL=gpt-4.1-mini
```

详细步骤见 `GITHUB_DEPLOY.md` 或 `NETLIFY_DEPLOY.md`。

启动：

```powershell
cd "C:\Users\fanyinfeng\Documents\BP转Teaser\teaser-web"

& "C:\Users\fanyinfeng\.cache\codex-runtimes\codex-primary-runtime\dependencies\node\bin\node.exe" .\server.cjs
```

也可以用 `TEASER_DRY_RUN=1` 做流程测试，不会调用 OpenAI：

```powershell
$env:TEASER_DRY_RUN = "1"
& "C:\Users\fanyinfeng\.cache\codex-runtimes\codex-primary-runtime\dependencies\node\bin\node.exe" .\server.cjs
```

生成器会收到以下环境变量：

- `TEASER_JOB_DIR`
- `TEASER_MODE`
- `TEASER_BP_DIR`
- `TEASER_TEMPLATE`
- `TEASER_OUTPUT`
- `TEASER_BRIEF`

生成器只要把最终 PPTX 写入 `TEASER_OUTPUT`，网页端就会把它展示为下载结果。
