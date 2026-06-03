# Render 部署说明

本目录已经按 Render Blueprint 单服务部署配置好：

- `render.yaml`：Render Blueprint 配置，根目录文件
- `server.cjs`：Node Web 服务，监听 `0.0.0.0:$PORT`
- `templates/`：内置简要版/详细版 Teaser 模板
- `generator/`：Linux/Render 可运行的 Node 生成器

## 部署步骤

1. 将本目录所有文件提交并推送到 GitHub/GitLab/Bitbucket 仓库根目录。
2. 打开 Render Blueprint：
   `https://dashboard.render.com/blueprint/new?repo=你的仓库HTTPS地址`
3. Render 读取 `render.yaml` 后，填写以下 secrets：
   - `OPENAI_API_KEY`
   - `APP_PASSWORD`
4. 点击 `Apply` 开始部署。
5. 部署完成后访问：
   - `/api/health`
   - 网站首页 `/`

## 重要环境变量

`render.yaml` 已内置非敏感变量：

- `NODE_ENV=production`
- `OPENAI_MODEL=gpt-4.1-mini`
- `DATA_DIR=data`
- `SKILL_UPDATES_FILE=data/web-skill-updates.md`
- `APP_USER=admin`

Render 后台必须填写：

- `OPENAI_API_KEY`
- `APP_PASSWORD`

不要把真实 API Key 写入代码、GitHub 或 zip 包。
