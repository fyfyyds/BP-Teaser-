# Netlify 部署快速检查表

## GitHub

- 上传整个项目文件夹内容。
- 仓库根目录应能看到 `package.json`、`netlify.toml`、`public/`、`netlify/`。
- 不要上传 `.env.local`。

## Netlify

构建设置：

```text
Build command: npm run build
Publish directory: public
Functions directory: netlify/functions
```

环境变量：

```text
OPENAI_API_KEY=你的新 API Key
OPENAI_MODEL=gpt-4.1-mini
```

测试地址：

```text
https://你的域名/api/health
```

应返回：

```json
{
  "ready": true,
  "platform": "netlify",
  "hasOpenAIKey": true
}
```

## 常见问题

如果网页显示“请配置 OPENAI_API_KEY”，说明 Netlify 环境变量没有加，或者加完后没有重新部署。

如果上传后生成失败，先用小的 `.txt` 或 `.docx` 测试。Netlify 不适合很大的 PPT/PDF 上传。

如果聊天补充失败，检查 Netlify Functions 日志。聊天记录依赖 Netlify Blobs，会在正式部署环境里持久保存。

