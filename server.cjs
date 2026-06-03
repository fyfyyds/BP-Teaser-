const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { exec } = require("node:child_process");

loadEnvFile(path.join(__dirname, ".env"));
loadEnvFile(path.join(__dirname, ".env.local"));

const PORT = Number(process.env.PORT || 4173);
const ROOT = __dirname;
const PUBLIC_DIR = path.join(ROOT, "public");
const LOCAL_TEMPLATES_DIR = path.join(ROOT, "templates");
const DATA_DIR = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : path.join(ROOT, "data");
const JOBS_DIR = path.join(DATA_DIR, "jobs");
const WORKSPACE_ROOT = path.resolve(ROOT, "..");
const SKILL_UPDATES_FILE = process.env.SKILL_UPDATES_FILE
  ? path.resolve(process.env.SKILL_UPDATES_FILE)
  : path.join(WORKSPACE_ROOT, "skills", "bp-to-teaser", "web-skill-updates.md");
const SKILL_UPDATES_JSONL = path.join(DATA_DIR, "skill-updates.jsonl");
const APP_USER = process.env.APP_USER || "admin";
const APP_PASSWORD = process.env.APP_PASSWORD || "";
const GENERATOR_CMD = process.env.TEASER_GENERATOR_CMD || defaultGeneratorCommand();

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  ".ppt": "application/vnd.ms-powerpoint",
  ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ".md": "text/markdown; charset=utf-8",
};

const MODE_LABELS = {
  brief: "简易版",
  detailed: "详细版",
};

ensureDir(DATA_DIR);
ensureDir(JOBS_DIR);

function loadEnvFile(filePath) {
  if (!fs.existsSync(filePath)) return;
  const lines = fs.readFileSync(filePath, "utf8").split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eqIndex = trimmed.indexOf("=");
    if (eqIndex <= 0) continue;
    const key = trimmed.slice(0, eqIndex).trim();
    let value = trimmed.slice(eqIndex + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    if (!process.env[key]) process.env[key] = value;
  }
}

function defaultGeneratorCommand() {
  const ps1 = path.join(ROOT, "generator", "run-bp-to-teaser.ps1");
  const js = path.join(ROOT, "generator", "run-bp-to-teaser.cjs");
  if (process.platform === "win32" && fs.existsSync(ps1)) {
    return `powershell -ExecutionPolicy Bypass -File "${ps1}"`;
  }
  if (fs.existsSync(js)) {
    return `node "${js}"`;
  }
  return "";
}

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

function sendJson(res, status, payload) {
  const body = Buffer.from(JSON.stringify(payload));
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": body.length,
  });
  res.end(body);
}

function sendText(res, status, text) {
  const body = Buffer.from(text);
  res.writeHead(status, {
    "Content-Type": "text/plain; charset=utf-8",
    "Content-Length": body.length,
  });
  res.end(body);
}

function isAuthorized(req) {
  if (!APP_PASSWORD) return true;
  const header = req.headers.authorization || "";
  if (!header.startsWith("Basic ")) return false;
  try {
    const decoded = Buffer.from(header.slice(6), "base64").toString("utf8");
    const separator = decoded.indexOf(":");
    const user = decoded.slice(0, separator);
    const password = decoded.slice(separator + 1);
    return user === APP_USER && password === APP_PASSWORD;
  } catch {
    return false;
  }
}

function requireAuth(req, res) {
  if (isAuthorized(req)) return true;
  res.writeHead(401, {
    "WWW-Authenticate": 'Basic realm="BP To Teaser"',
    "Content-Type": "text/plain; charset=utf-8",
  });
  res.end("Unauthorized");
  return false;
}

function parseJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on("data", (chunk) => {
      total += chunk.length;
      if (total > 2 * 1024 * 1024) {
        reject(new Error("请求内容过大"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      try {
        const text = Buffer.concat(chunks).toString("utf8") || "{}";
        resolve(JSON.parse(text));
      } catch (error) {
        reject(error);
      }
    });
    req.on("error", reject);
  });
}

function parseMultipart(req) {
  return new Promise((resolve, reject) => {
    const contentType = req.headers["content-type"] || "";
    const boundaryMatch = contentType.match(/boundary=([^;]+)/);
    if (!boundaryMatch) {
      reject(new Error("缺少 multipart boundary"));
      return;
    }

    const boundary = Buffer.from(`--${boundaryMatch[1]}`);
    const chunks = [];
    let total = 0;
    const maxBytes = 520 * 1024 * 1024;

    req.on("data", (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new Error("上传内容超过 520MB"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });

    req.on("end", () => {
      try {
        const body = Buffer.concat(chunks);
        const parts = splitBuffer(body, boundary);
        const fields = {};
        const files = [];

        parts.forEach((part) => {
          let clean = trimBoundaryPart(part);
          if (!clean.length) return;

          const headerEnd = clean.indexOf(Buffer.from("\r\n\r\n"));
          if (headerEnd < 0) return;

          const headerText = clean.slice(0, headerEnd).toString("utf8");
          let content = clean.slice(headerEnd + 4);
          if (content.slice(-2).toString() === "\r\n") content = content.slice(0, -2);

          const nameMatch = headerText.match(/name="([^"]+)"/);
          if (!nameMatch) return;
          const name = nameMatch[1];
          const filenameMatch = headerText.match(/filename="([^"]*)"/);

          if (filenameMatch) {
            const filename = filenameMatch[1];
            if (!filename) return;
            const contentTypeMatch = headerText.match(/Content-Type:\s*([^\r\n]+)/i);
            files.push({
              field: name,
              filename,
              contentType: contentTypeMatch ? contentTypeMatch[1].trim() : "application/octet-stream",
              content,
            });
          } else {
            fields[name] = content.toString("utf8");
          }
        });

        resolve({ fields, files });
      } catch (error) {
        reject(error);
      }
    });

    req.on("error", reject);
  });
}

function splitBuffer(buffer, separator) {
  const parts = [];
  let start = 0;
  let index = buffer.indexOf(separator, start);
  while (index !== -1) {
    parts.push(buffer.slice(start, index));
    start = index + separator.length;
    index = buffer.indexOf(separator, start);
  }
  parts.push(buffer.slice(start));
  return parts;
}

function trimBoundaryPart(part) {
  let clean = part;
  if (clean.slice(0, 2).toString() === "\r\n") clean = clean.slice(2);
  if (clean.slice(0, 2).toString() === "--") clean = clean.slice(2);
  if (clean.slice(-2).toString() === "--") clean = clean.slice(0, -2);
  return clean;
}

function sanitizeFilename(name) {
  const normalized = path.basename(name || "file").replace(/[<>:"/\\|?*\u0000-\u001F]/g, "_").trim();
  return normalized || "file";
}

function uniqueFilename(dir, filename) {
  const safe = sanitizeFilename(filename);
  const ext = path.extname(safe);
  const base = path.basename(safe, ext);
  let candidate = safe;
  let counter = 1;
  while (fs.existsSync(path.join(dir, candidate))) {
    candidate = `${base}_${counter}${ext}`;
    counter += 1;
  }
  return candidate;
}

function getDefaultTemplate(mode) {
  const templateName = mode === "detailed" ? "详细版Teaser模板.pptx" : "简要版Teaser模板.pptx";
  const localTemplate = path.join(LOCAL_TEMPLATES_DIR, templateName);
  const workspaceTemplate = path.join(WORKSPACE_ROOT, templateName);
  const skillTemplate = path.join(WORKSPACE_ROOT, "skills", "bp-to-teaser", "assets", "templates", templateName);
  if (fs.existsSync(localTemplate)) return localTemplate;
  if (fs.existsSync(workspaceTemplate)) return workspaceTemplate;
  if (fs.existsSync(skillTemplate)) return skillTemplate;
  return null;
}

function formatDateForName(date = new Date()) {
  const pad = (value) => String(value).padStart(2, "0");
  return [
    date.getFullYear(),
    pad(date.getMonth() + 1),
    pad(date.getDate()),
    "_",
    pad(date.getHours()),
    pad(date.getMinutes()),
    pad(date.getSeconds()),
  ].join("");
}

function appendSkillUpdate(message) {
  ensureDir(path.dirname(SKILL_UPDATES_FILE));
  ensureDir(path.dirname(SKILL_UPDATES_JSONL));
  const now = new Date().toISOString();
  const cleanMessage = String(message || "").trim();
  const mdEntry = [
    "",
    `## ${now}`,
    "",
    cleanMessage,
    "",
  ].join("\n");

  if (!fs.existsSync(SKILL_UPDATES_FILE)) {
    fs.writeFileSync(
      SKILL_UPDATES_FILE,
      [
        "# Web 端 Skill 补充规则",
        "",
        "此文件由 teaser-web 聊天框追加生成，用作 bp-to-teaser 的补充上下文；原 SKILL.md 不会被自动改写。",
        "",
      ].join("\n"),
      "utf8",
    );
  }
  fs.appendFileSync(SKILL_UPDATES_FILE, mdEntry, "utf8");
  fs.appendFileSync(SKILL_UPDATES_JSONL, `${JSON.stringify({ at: now, message: cleanMessage })}\n`, "utf8");
  return now;
}

function readSkillUpdatesText() {
  if (!fs.existsSync(SKILL_UPDATES_FILE)) return "";
  return fs.readFileSync(SKILL_UPDATES_FILE, "utf8");
}

function buildGenerationBrief({ jobId, mode, bpFiles, templateFile, messages, outputFile }) {
  const messageText = messages
    .filter((message) => message.role === "user")
    .map((message, index) => `${index + 1}. ${message.content}`)
    .join("\n");

  const fileList = bpFiles.map((file, index) => `${index + 1}. ${file.originalName}`).join("\n");
  const templateText = templateFile ? templateFile.originalName : "未上传，使用内置模板";
  const modeText = MODE_LABELS[mode] || MODE_LABELS.brief;

  return [
    "# BP 转 Teaser 生成任务",
    "",
    `- 任务 ID：${jobId}`,
    `- 输出版本：${modeText}`,
    `- 输出文件：${path.basename(outputFile)}`,
    `- 模板：${templateText}`,
    "",
    "## 上传 BP 资料",
    "",
    fileList || "未识别到 BP 资料",
    "",
    "## 网页端补充要求",
    "",
    messageText || "暂无补充要求",
    "",
    "## 建议交给 Codex 的指令",
    "",
    "```text",
    `Use $bp-to-teaser，根据当前任务文件夹里的 BP 资料、模板和 web-skill-updates.md 补充规则，生成${modeText}Teaser。`,
    "请优先使用本任务上传的模板；如果模板不匹配，则使用工作区内置模板。",
    "生成后请检查文本重合、裁切、遮挡和版式问题，并输出可下载 PPTX。",
    "```",
    "",
    "## 已保存的全局 Skill 补充记录",
    "",
    readSkillUpdatesText() || "暂无记录",
    "",
  ].join("\n");
}

function runOptionalGenerator({ jobDir, mode, bpDir, templatePath, outputFile, briefFile }) {
  return new Promise((resolve, reject) => {
    const command = GENERATOR_CMD;
    if (!command) {
      resolve(false);
      return;
    }

    const env = {
      ...process.env,
      TEASER_JOB_DIR: jobDir,
      TEASER_MODE: mode,
      TEASER_BP_DIR: bpDir,
      TEASER_TEMPLATE: templatePath || "",
      TEASER_OUTPUT: outputFile,
      TEASER_BRIEF: briefFile,
    };

    exec(command, { cwd: jobDir, env, windowsHide: true, timeout: 30 * 60 * 1000 }, (error, stdout, stderr) => {
      fs.writeFileSync(path.join(jobDir, "generator.log"), `${stdout || ""}\n${stderr || ""}`, "utf8");
      if (error) reject(error);
      else resolve(true);
    });
  });
}

async function handleGenerate(req, res) {
  try {
    const { fields, files } = await parseMultipart(req);
    const mode = fields.mode === "detailed" ? "detailed" : "brief";
    const messages = fields.messages ? JSON.parse(fields.messages) : [];
    const bpParts = files.filter((file) => file.field === "bpFiles").slice(0, 10);
    const templatePart = files.find((file) => file.field === "templateFile");

    if (!bpParts.length) {
      sendJson(res, 400, { error: "请至少上传 1 个 BP 资料文件" });
      return;
    }

    const jobId = `${formatDateForName()}_${crypto.randomBytes(4).toString("hex")}`;
    const jobDir = path.join(JOBS_DIR, jobId);
    const bpDir = path.join(jobDir, "bp");
    const templateDir = path.join(jobDir, "template");
    const outputDir = path.join(jobDir, "output");
    ensureDir(bpDir);
    ensureDir(templateDir);
    ensureDir(outputDir);

    const savedBpFiles = bpParts.map((part) => {
      const filename = uniqueFilename(bpDir, part.filename);
      const savedPath = path.join(bpDir, filename);
      fs.writeFileSync(savedPath, part.content);
      return {
        originalName: part.filename,
        savedName: filename,
        path: savedPath,
        size: part.content.length,
      };
    });

    let savedTemplate = null;
    if (templatePart) {
      const filename = uniqueFilename(templateDir, templatePart.filename);
      const savedPath = path.join(templateDir, filename);
      fs.writeFileSync(savedPath, templatePart.content);
      savedTemplate = {
        originalName: templatePart.filename,
        savedName: filename,
        path: savedPath,
        size: templatePart.content.length,
      };
    }

    const defaultTemplate = getDefaultTemplate(mode);
    const templatePath = savedTemplate ? savedTemplate.path : defaultTemplate;
    if (!templatePath || !fs.existsSync(templatePath)) {
      sendJson(res, 500, { error: "未找到可用模板，请上传模板或确认工作区内置模板存在" });
      return;
    }

    const outputName = `BP转Teaser_${MODE_LABELS[mode]}_${jobId}.pptx`;
    const outputFile = path.join(outputDir, outputName);
    const briefFile = path.join(outputDir, `生成任务说明_${jobId}.md`);

    const brief = buildGenerationBrief({
      jobId,
      mode,
      bpFiles: savedBpFiles,
      templateFile: savedTemplate,
      messages,
      outputFile,
    });
    fs.writeFileSync(briefFile, brief, "utf8");

    const usedExternalGenerator = await runOptionalGenerator({
      jobDir,
      mode,
      bpDir,
      templatePath,
      outputFile,
      briefFile,
    });

    if (!usedExternalGenerator || !fs.existsSync(outputFile)) {
      fs.copyFileSync(templatePath, outputFile);
    }

    const manifest = {
      jobId,
      mode,
      modeLabel: MODE_LABELS[mode],
      createdAt: new Date().toISOString(),
      bpFiles: savedBpFiles.map(({ originalName, savedName, size }) => ({ originalName, savedName, size })),
      template: savedTemplate ? { originalName: savedTemplate.originalName, savedName: savedTemplate.savedName } : null,
      outputName,
      usedExternalGenerator,
    };
    fs.writeFileSync(path.join(jobDir, "manifest.json"), JSON.stringify(manifest, null, 2), "utf8");

    const results = [outputFile, briefFile].map((file) => {
      const stat = fs.statSync(file);
      const name = path.basename(file);
      return {
        name,
        modeLabel: MODE_LABELS[mode],
        createdAt: manifest.createdAt,
        size: stat.size,
        downloadUrl: `/api/download/${encodeURIComponent(jobId)}/${encodeURIComponent(name)}`,
      };
    });

    sendJson(res, 200, {
      jobId,
      results,
      note: usedExternalGenerator
        ? "外部生成器已完成，结果已写入下载区。"
        : "已生成可下载 PPTX 和任务说明；当前未配置真实生成器，PPTX 使用匹配模板生成。",
    });
  } catch (error) {
    sendJson(res, 500, { error: error.message });
  }
}

async function handleChat(req, res) {
  try {
    const payload = await parseJsonBody(req);
    const message = String(payload.message || "").trim();
    if (!message) {
      sendJson(res, 400, { error: "消息不能为空" });
      return;
    }
    const updatedAt = appendSkillUpdate(message);
    sendJson(res, 200, {
      updatedAt,
      reply: `已记录：${message}\n该补充会进入 web-skill-updates.md，并在下一次生成任务中带入。`,
    });
  } catch (error) {
    sendJson(res, 500, { error: error.message });
  }
}

function serveStatic(req, res) {
  const pathname = decodeURIComponent(new URL(req.url, `http://${req.headers.host}`).pathname);
  const requested = pathname === "/" ? "/index.html" : pathname;
  const filePath = path.normalize(path.join(PUBLIC_DIR, requested));
  if (!filePath.startsWith(PUBLIC_DIR)) {
    sendText(res, 403, "Forbidden");
    return;
  }

  fs.readFile(filePath, (error, content) => {
    if (error) {
      sendText(res, 404, "Not found");
      return;
    }
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, {
      "Content-Type": MIME_TYPES[ext] || "application/octet-stream",
      "Content-Length": content.length,
    });
    res.end(content);
  });
}

function serveDownload(req, res) {
  const url = new URL(req.url, `http://${req.headers.host}`);
  const match = url.pathname.match(/^\/api\/download\/([^/]+)\/(.+)$/);
  if (!match) {
    sendText(res, 404, "Not found");
    return;
  }

  const jobId = sanitizeFilename(decodeURIComponent(match[1]));
  const filename = sanitizeFilename(decodeURIComponent(match[2]));
  const filePath = path.normalize(path.join(JOBS_DIR, jobId, "output", filename));
  const outputRoot = path.normalize(path.join(JOBS_DIR, jobId, "output"));
  if (!filePath.startsWith(outputRoot) || !fs.existsSync(filePath)) {
    sendText(res, 404, "Not found");
    return;
  }

  const stat = fs.statSync(filePath);
  const ext = path.extname(filePath).toLowerCase();
  res.writeHead(200, {
    "Content-Type": MIME_TYPES[ext] || "application/octet-stream",
    "Content-Length": stat.size,
    "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(filename)}`,
  });
  fs.createReadStream(filePath).pipe(res);
}

function listJobs() {
  if (!fs.existsSync(JOBS_DIR)) return [];
  return fs.readdirSync(JOBS_DIR, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => {
      const manifestPath = path.join(JOBS_DIR, entry.name, "manifest.json");
      if (!fs.existsSync(manifestPath)) return null;
      try {
        const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
        return {
          jobId: manifest.jobId,
          mode: manifest.mode,
          modeLabel: manifest.modeLabel,
          createdAt: manifest.createdAt,
          outputName: manifest.outputName,
        };
      } catch {
        return null;
      }
    })
    .filter(Boolean)
    .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);

  if (req.method === "GET" && url.pathname === "/favicon.ico") {
    res.writeHead(204);
    res.end();
    return;
  }

  if (req.method === "GET" && url.pathname === "/api/health") {
    sendJson(res, 200, {
      ready: true,
      workspaceRoot: WORKSPACE_ROOT,
      dataDir: DATA_DIR,
      skillUpdatesFile: SKILL_UPDATES_FILE,
      hasExternalGenerator: Boolean(GENERATOR_CMD),
      hasOpenAIKey: Boolean(process.env.OPENAI_API_KEY),
      authEnabled: Boolean(APP_PASSWORD),
    });
    return;
  }

  if (!requireAuth(req, res)) return;

  if (req.method === "GET" && url.pathname === "/api/jobs") {
    sendJson(res, 200, { jobs: listJobs() });
    return;
  }

  if (req.method === "POST" && url.pathname === "/api/chat") {
    handleChat(req, res);
    return;
  }

  if (req.method === "POST" && url.pathname === "/api/generate") {
    handleGenerate(req, res);
    return;
  }

  if (req.method === "GET" && url.pathname.startsWith("/api/download/")) {
    serveDownload(req, res);
    return;
  }

  if (req.method === "GET") {
    serveStatic(req, res);
    return;
  }

  sendText(res, 405, "Method not allowed");
});

const HOST = process.env.HOST || "0.0.0.0";

server.listen(PORT, HOST, () => {
  console.log(`BP 转 Teaser Web 已启动：http://${HOST}:${PORT}`);
});
