# 上传 GitHub 并部署到 Netlify

## 先说结论

这个版本已经改成 Netlify 可部署结构：

- 静态网页：`public/`
- 后端接口：`netlify/functions/`
- 配置文件：`netlify.toml`
- 聊天补充记录：Netlify Blobs
- 真实生成：Netlify Function 直接调用 OpenAI API

GitHub Pages 仍然不能用，因为它没有后端函数，不能安全保存 API Key，也不能处理上传生成。

## GitHub 上传

1. 新建 GitHub 仓库。
2. 把这个文件夹里的所有文件上传到仓库根目录。
3. 不要上传 `.env.local`，也不要在任何代码文件里写 API Key。

如果你上传的是外层文件夹，Netlify 的 Root directory 要选这个项目文件夹；如果仓库根目录就是这些文件，Root directory 留空。

## Netlify 配置

1. 打开 Netlify，选择 `Add new site`。
2. 选择 `Import an existing project`。
3. 连接你的 GitHub 仓库。
4. 构建配置一般会自动读取 `netlify.toml`：

```text
Build command: npm run build
Publish directory: public
Functions directory: netlify/functions
Node version: 20
```

5. 在 Netlify 的 `Site configuration` -> `Environment variables` 添加：

```text
OPENAI_API_KEY=你的 OpenAI API Key
OPENAI_MODEL=gpt-4.1-mini
```

本地的 `TEASER_GENERATOR_CMD` 不要填到 Netlify。Netlify 不是常驻 Windows/PowerShell 环境，生成器已经改成 `netlify/functions/generate.mjs`。

## API Key 加在哪里

只加在 Netlify 后台：

```text
Site configuration -> Environment variables -> Add a variable
```

变量名：

```text
OPENAI_API_KEY
```

变量值填你的 key。不要写进 GitHub 文件。你之前在聊天里贴过 key，建议到 OpenAI 后台撤销并重新生成一个新的 key。

## 自动更新网页

1. 在 Codex 里改这个文件夹。
2. 提交并推送到 GitHub。
3. Netlify 会自动重新部署。
4. 部署完成后刷新网页就是新版。

## 验证

部署后打开：

```text
https://你的-netlify-域名/api/health
```

看到下面字段即可：

```json
{
  "ready": true,
  "platform": "netlify",
  "hasOpenAIKey": true
}
```

## Netlify 限制

Netlify Functions 适合小文件和轻量生成。BP 文件如果很大，上传可能被 Netlify 拦截；这不是代码问题，是 serverless 平台限制。需要稳定处理大 PPT/PDF 时，建议使用 Render、Railway、VPS 或对象存储方案。

