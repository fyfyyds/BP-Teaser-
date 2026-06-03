import crypto from "node:crypto";
import zlib from "node:zlib";
import PptxGenJS from "pptxgenjs";
import JSZip from "jszip";
import { getOpenAIApiKey } from "./config.mjs";

export const MODE_LABELS = {
  brief: "简易版",
  detailed: "详细版",
};

const MODEL = process.env.OPENAI_MODEL || "gpt-4.1-mini";
const MAX_SOURCE_CHARS = Number(process.env.MAX_SOURCE_CHARS || 90000);
const MAX_UPLOAD_BYTES = Number(process.env.MAX_UPLOAD_BYTES || 5 * 1024 * 1024);
const PPTX_MIME = "application/vnd.openxmlformats-officedocument.presentationml.presentation";
const MARKDOWN_MIME = "text/markdown; charset=utf-8";

export async function buildTeaserFromUploads({ mode, bpFiles, templateFile, messages, skillUpdatesMarkdown }) {
  const jobId = `${formatDateForName()}_${crypto.randomBytes(4).toString("hex")}`;
  const normalizedMode = mode === "detailed" ? "detailed" : "brief";
  const totalBytes = bpFiles.reduce((sum, file) => sum + Number(file.size || 0), 0) + Number(templateFile?.size || 0);

  if (totalBytes > MAX_UPLOAD_BYTES) {
    throw new Error(`Netlify 版本单次上传建议不超过 ${(MAX_UPLOAD_BYTES / 1024 / 1024).toFixed(1)}MB，请减少文件或改用 Render/VPS 部署。`);
  }

  const sources = [];
  for (const file of bpFiles) {
    const buffer = Buffer.from(await file.arrayBuffer());
    const text = await extractText(buffer, file.name);
    sources.push({
      name: sanitizeFilename(file.name),
      size: buffer.length,
      text: text.slice(0, MAX_SOURCE_CHARS),
    });
  }

  let templateSummary = "未上传模板，使用内置版式生成。";
  if (templateFile) {
    const templateBuffer = Buffer.from(await templateFile.arrayBuffer());
    const templateText = await extractText(templateBuffer, templateFile.name);
    templateSummary = [
      `上传模板：${sanitizeFilename(templateFile.name)}`,
      templateText ? `模板可抽取文本：${templateText.slice(0, 6000)}` : "模板未抽取到正文。",
    ].join("\n");
  }

  const brief = buildGenerationBrief({
    jobId,
    mode: normalizedMode,
    sources,
    templateSummary,
    messages,
    skillUpdatesMarkdown,
  });
  const promptInput = buildPromptInput({ brief, sources });
  const teaser = process.env.TEASER_DRY_RUN === "1"
    ? buildDryRunTeaser(normalizedMode, sources)
    : await generateTeaserJson(promptInput, normalizedMode);

  const pptxBuffer = await writePptxToBuffer(teaser, normalizedMode);
  const outputName = `BP转Teaser_${MODE_LABELS[normalizedMode]}_${jobId}.pptx`;
  const briefName = `生成任务说明_${jobId}.md`;
  const createdAt = new Date().toISOString();

  return {
    jobId,
    createdAt,
    mode: normalizedMode,
    modeLabel: MODE_LABELS[normalizedMode],
    note: "Netlify 生成器已完成，文件已直接返回到浏览器下载区。",
    results: [
      resultFromBuffer(outputName, MODE_LABELS[normalizedMode], createdAt, PPTX_MIME, pptxBuffer),
      resultFromBuffer(briefName, MODE_LABELS[normalizedMode], createdAt, MARKDOWN_MIME, Buffer.from(brief, "utf8")),
    ],
  };
}

function resultFromBuffer(name, modeLabel, createdAt, mime, buffer) {
  return {
    name,
    modeLabel,
    createdAt,
    size: buffer.length,
    downloadUrl: `data:${mime};base64,${buffer.toString("base64")}`,
  };
}

async function extractText(buffer, filename) {
  const ext = extname(filename);
  try {
    if ([".txt", ".md", ".csv", ".tsv", ".json"].includes(ext)) return buffer.toString("utf8");
    if (ext === ".docx") return await extractDocxText(buffer);
    if (ext === ".pptx") return await extractPptxText(buffer);
    if (ext === ".xlsx") return await extractXlsxText(buffer);
    if (ext === ".pdf") return await extractPdfText(buffer, filename);
    if ([".png", ".jpg", ".jpeg", ".webp"].includes(ext)) return `[${filename} 为图片文件，当前 Netlify 生成器会记录文件名但不做 OCR。]`;
    return `[${filename} 为 ${ext || "unknown"} 文件，当前生成器未抽取该格式正文。]`;
  } catch (error) {
    return `[${filename} 正文抽取失败：${error.message}]`;
  }
}

async function extractDocxText(buffer) {
  const zip = await JSZip.loadAsync(buffer);
  const xmlFiles = Object.keys(zip.files).filter((name) => /^word\/(document|header|footer).*\.xml$/i.test(name));
  const chunks = [];
  for (const name of xmlFiles) chunks.push(await zip.files[name].async("text"));
  return xmlText(chunks.join("\n"));
}

async function extractPptxText(buffer) {
  const zip = await JSZip.loadAsync(buffer);
  const slideFiles = Object.keys(zip.files)
    .filter((name) => /^ppt\/slides\/slide\d+\.xml$/i.test(name))
    .sort((a, b) => Number(a.match(/slide(\d+)/i)?.[1] || 0) - Number(b.match(/slide(\d+)/i)?.[1] || 0));
  const chunks = [];
  for (const name of slideFiles) chunks.push(`\n--- ${name} ---\n${xmlText(await zip.files[name].async("text"))}`);
  return chunks.join("\n");
}

async function extractXlsxText(buffer) {
  const zip = await JSZip.loadAsync(buffer);
  const files = Object.keys(zip.files).filter((name) => /^xl\/(sharedStrings|worksheets\/sheet\d+)\.xml$/i.test(name));
  const chunks = [];
  for (const name of files) chunks.push(`\n--- ${name} ---\n${xmlText(await zip.files[name].async("text"))}`);
  return chunks.join("\n");
}

async function extractPdfText(buffer, filename) {
  const fallbackText = extractPdfTextFallback(buffer);
  if (fallbackText) return fallbackText;

  return [
    `[${filename} 为 PDF 文件；当前 Netlify 版本已跳过 PDF 深度抽取，避免 serverless 环境兼容问题。]`,
    "建议上传同内容的 Word / PPT / TXT 版本，或把 BP 核心内容复制到聊天框补充要求中。",
  ].join("\n");
}

function extractPdfTextFallback(buffer) {
  const chunks = [buffer.toString("latin1")];
  const binary = buffer.toString("latin1");
  const streamPattern = /stream\r?\n([\s\S]*?)\r?\nendstream/g;
  let match;

  while ((match = streamPattern.exec(binary))) {
    const stream = Buffer.from(match[1], "latin1");
    for (const decoded of decodePdfStream(stream)) {
      chunks.push(decoded.toString("latin1"));
    }
  }

  const text = chunks
    .map(extractPdfOperatorsText)
    .join("\n")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

  return text.length >= 20 ? text.slice(0, MAX_SOURCE_CHARS) : "";
}

function decodePdfStream(stream) {
  const outputs = [];
  for (const decoder of [zlib.inflateSync, zlib.inflateRawSync, zlib.gunzipSync]) {
    try {
      outputs.push(decoder(stream));
    } catch {
      // Try the next decoder.
    }
  }
  return outputs;
}

function extractPdfOperatorsText(value) {
  const parts = [];
  const textShowPattern = /\((?:\\.|[^\\)])*\)\s*Tj|\[(?:\s*(?:\((?:\\.|[^\\)])*\)|-?\d+(?:\.\d+)?)\s*)+\]\s*TJ/g;
  let match;

  while ((match = textShowPattern.exec(value))) {
    const raw = match[0];
    const strings = raw.match(/\((?:\\.|[^\\)])*\)/g) || [];
    const text = strings.map((item) => decodePdfLiteralString(item.slice(1, -1))).join("");
    if (isReadablePdfText(text)) parts.push(text);
  }

  return parts.join("\n");
}

function decodePdfLiteralString(value) {
  return value
    .replace(/\\([nrtbf()\\])/g, (_, char) => {
      const map = { n: "\n", r: "\r", t: "\t", b: "\b", f: "\f", "(": "(", ")": ")", "\\": "\\" };
      return map[char] || char;
    })
    .replace(/\\([0-7]{1,3})/g, (_, octal) => String.fromCharCode(parseInt(octal, 8)))
    .replace(/\\\r?\n/g, "")
    .trim();
}

function isReadablePdfText(text) {
  const clean = text.replace(/\s+/g, "");
  if (clean.length < 2) return false;
  const readable = [...clean].filter((char) => /[\p{L}\p{N}\u4e00-\u9fff]/u.test(char)).length;
  return readable / clean.length > 0.35;
}

function xmlText(xml) {
  const matches = [...xml.matchAll(/<[^:>]*(?::)?t[^>]*>([\s\S]*?)<\/[^:>]*(?::)?t>/gi)];
  return matches.map((match) => decodeXml(match[1])).join("\n").replace(/\n{3,}/g, "\n\n");
}

function decodeXml(value) {
  return value
    .replace(/<[^>]+>/g, "")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .trim();
}

function buildGenerationBrief({ jobId, mode, sources, templateSummary, messages, skillUpdatesMarkdown }) {
  const messageText = messages
    .filter((message) => message.role === "user")
    .map((message, index) => `${index + 1}. ${message.content}`)
    .join("\n");
  const fileList = sources.map((source, index) => `${index + 1}. ${source.name} (${source.size} bytes)`).join("\n");

  return [
    "# BP 转 Teaser 生成任务",
    "",
    `- 任务 ID：${jobId}`,
    `- 输出版本：${MODE_LABELS[mode] || MODE_LABELS.brief}`,
    "",
    "## 上传 BP 资料",
    "",
    fileList || "未识别到 BP 资料",
    "",
    "## 模板信息",
    "",
    templateSummary,
    "",
    "## 网页端本次补充要求",
    "",
    messageText || "暂无补充要求",
    "",
    "## Netlify Blobs 中保存的 Skill 补充记录",
    "",
    skillUpdatesMarkdown || "暂无记录",
    "",
  ].join("\n");
}

function buildPromptInput({ brief, sources }) {
  const sourceText = sources.map((source) => [`# 文件：${source.name}`, source.text || "无可抽取正文"].join("\n")).join("\n\n");
  return ["# 任务说明", brief, "", "# 上传资料正文", sourceText.slice(0, MAX_SOURCE_CHARS)].join("\n");
}

async function generateTeaserJson(input, mode) {
  const apiKey = getOpenAIApiKey();
  if (!apiKey) {
    throw new Error("未配置 OPENAI_API_KEY。请在 Netlify Site configuration > Environment variables 添加 OPENAI_API_KEY 后重新部署。");
  }

  const response = await fetch("https://api.openai.com/v1/responses", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: MODEL,
      instructions: [
        "你是私募股权/投行风格的 BP 转 Teaser 生成器。",
        "只使用用户资料、任务说明和明确标注的补充规则，不虚构财务数字、客户、估值、订单或融资金额。",
        "缺失但关键的信息写入 missingInfo。",
        "简易版不写投资亮点；详细版投资亮点可写，但必须基于资料证据。",
        "输出必须是符合 schema 的 JSON。",
      ].join("\n"),
      input,
      text: {
        format: {
          type: "json_schema",
          name: "bp_to_teaser",
          strict: true,
          schema: teaserSchema(mode),
        },
      },
    }),
  });

  const data = await response.json();
  if (!response.ok) throw new Error(`OpenAI API error: ${JSON.stringify(data)}`);
  const text = data.output_text || extractOutputText(data);
  if (!text) throw new Error("OpenAI response did not contain output_text");
  return JSON.parse(text);
}

function extractOutputText(data) {
  const parts = [];
  for (const output of data.output || []) {
    for (const content of output.content || []) {
      if (content.type === "output_text" && content.text) parts.push(content.text);
      if (content.type === "text" && content.text) parts.push(content.text);
    }
  }
  return parts.join("");
}

function teaserSchema(mode) {
  const includeHighlights = mode === "detailed";
  return {
    type: "object",
    additionalProperties: false,
    required: [
      "companyName",
      "projectTitle",
      "oneLine",
      "intro",
      "productsAndMarket",
      "customers",
      "financials",
      "industry",
      "investmentHighlights",
      "missingInfo",
      "sources",
    ],
    properties: {
      companyName: { type: "string" },
      projectTitle: { type: "string" },
      oneLine: { type: "string" },
      intro: stringArray(),
      productsAndMarket: stringArray(),
      customers: stringArray(),
      financials: stringArray(),
      industry: stringArray(),
      investmentHighlights: includeHighlights ? stringArray() : { type: "array", items: { type: "string" } },
      missingInfo: stringArray(),
      sources: stringArray(),
    },
  };
}

function stringArray() {
  return {
    type: "array",
    items: { type: "string" },
  };
}

function buildDryRunTeaser(mode, sources) {
  return {
    companyName: "示例公司",
    projectTitle: `${mode === "detailed" ? "详细版" : "简易版"}Teaser`,
    oneLine: "基于上传资料自动生成的 Teaser 测试稿。",
    intro: ["已读取上传资料：" + sources.map((source) => source.name).join("、"), "真实生成请配置 OPENAI_API_KEY 并关闭 TEASER_DRY_RUN。"],
    productsAndMarket: ["核心产品、市场规模和行业驱动因素将由模型从 BP 中提取。"],
    customers: ["客户类型、代表客户和订单进展将由模型从 BP 中提取。"],
    financials: ["收入、利润、毛利率、融资诉求等缺失信息不会虚构。"],
    industry: ["详细版将尽量覆盖 2-3 个主要竞争对手。"],
    investmentHighlights: mode === "detailed" ? ["投资亮点仅基于资料证据生成。"] : [],
    missingInfo: ["当前为 dry run 测试输出。"],
    sources: sources.map((source) => source.name),
  };
}

async function writePptxToBuffer(teaser, mode) {
  const pptx = new PptxGenJS();
  pptx.layout = "LAYOUT_WIDE";
  pptx.author = "BP 转 Teaser Web";
  pptx.subject = teaser.projectTitle;
  pptx.title = teaser.projectTitle;
  pptx.company = teaser.companyName;
  pptx.lang = "zh-CN";
  pptx.theme = {
    headFontFace: "Microsoft YaHei",
    bodyFontFace: "Microsoft YaHei",
    lang: "zh-CN",
  };

  if (mode === "detailed") {
    addCoverSlide(pptx, teaser);
    addContentSlide(pptx, "公司介绍", [
      ["公司概况", teaser.intro],
      ["核心产品", teaser.productsAndMarket],
      ["客户情况", teaser.customers],
    ]);
    addContentSlide(pptx, "行业情况", [
      ["市场与驱动", teaser.industry],
      ["产品与市场", teaser.productsAndMarket],
    ]);
    addContentSlide(pptx, "财务情况", [
      ["财务与交易", teaser.financials],
      ["待补充信息", teaser.missingInfo],
    ]);
    addContentSlide(pptx, "投资亮点", [
      ["投资亮点", teaser.investmentHighlights.length ? teaser.investmentHighlights : ["资料不足，待补充。"]],
      ["资料来源", teaser.sources],
    ]);
    addThanksSlide(pptx);
  } else {
    addBriefSlide(pptx, teaser);
  }

  const output = await pptx.write({ outputType: "nodebuffer" });
  return Buffer.isBuffer(output) ? output : Buffer.from(output);
}

function addCoverSlide(pptx, teaser) {
  const slide = pptx.addSlide();
  slide.background = { color: "F6F8FA" };
  addHeader(slide, teaser.companyName);
  slide.addText(teaser.projectTitle || `${teaser.companyName} Teaser`, {
    x: 0.65, y: 2.3, w: 8.8, h: 0.65,
    fontFace: "Microsoft YaHei", fontSize: 30, bold: true, color: "15212A",
    margin: 0,
  });
  slide.addText(teaser.oneLine || "", {
    x: 0.68, y: 3.1, w: 8.4, h: 0.45,
    fontFace: "Microsoft YaHei", fontSize: 15, color: "53636F",
    margin: 0,
  });
  slide.addText("Strictly Private & Confidential", {
    x: 0.68, y: 6.45, w: 4, h: 0.3,
    fontFace: "Microsoft YaHei", fontSize: 9, color: "7B8A96",
    margin: 0,
  });
  slide.addShape(pptx.ShapeType.rect, { x: 10.2, y: 0, w: 3.15, h: 7.5, fill: { color: "078786" }, line: { color: "078786" } });
}

function addBriefSlide(pptx, teaser) {
  const slide = pptx.addSlide();
  slide.background = { color: "FFFFFF" };
  addHeader(slide, teaser.companyName || "BP 转 Teaser");
  slide.addText(teaser.projectTitle || `${teaser.companyName} 简易版Teaser`, {
    x: 0.48, y: 0.58, w: 8.8, h: 0.42,
    fontFace: "Microsoft YaHei", fontSize: 19, bold: true, color: "15212A",
    margin: 0,
  });
  slide.addText(teaser.oneLine || "", {
    x: 0.5, y: 1.02, w: 11.5, h: 0.28,
    fontFace: "Microsoft YaHei", fontSize: 10.5, color: "53636F",
    margin: 0,
  });

  const boxes = [
    ["公司介绍", teaser.intro, 0.48, 1.55, 5.9, 1.45],
    ["核心产品和市场规模", teaser.productsAndMarket, 6.62, 1.55, 6.0, 1.45],
    ["客户情况", teaser.customers, 0.48, 3.25, 5.9, 1.5],
    ["财务情况", teaser.financials, 6.62, 3.25, 6.0, 1.5],
    ["待补充 / 来源", [...teaser.missingInfo, ...teaser.sources.map((source) => `来源：${source}`)], 0.48, 5.0, 12.14, 1.34],
  ];
  boxes.forEach(([title, bullets, x, y, w, h]) => addBox(slide, title, bullets, x, y, w, h));
  addFooter(slide);
}

function addContentSlide(pptx, title, groups) {
  const slide = pptx.addSlide();
  slide.background = { color: "FFFFFF" };
  addHeader(slide, title);
  slide.addText(title, {
    x: 0.55, y: 0.5, w: 8.8, h: 0.38,
    fontFace: "Microsoft YaHei", fontSize: 20, bold: true, color: "15212A",
    margin: 0,
  });

  const count = groups.length;
  groups.forEach(([groupTitle, bullets], index) => {
    const y = 1.18 + index * (5.6 / count);
    addBox(slide, groupTitle, bullets, 0.65, y, 12.0, Math.min(2.35, 5.2 / count), { fontSize: 10.5 });
  });
  addFooter(slide);
}

function addThanksSlide(pptx) {
  const slide = pptx.addSlide();
  slide.background = { color: "F6F8FA" };
  slide.addText("Thanks", {
    x: 0.7, y: 2.72, w: 6, h: 0.7,
    fontFace: "Microsoft YaHei", fontSize: 34, bold: true, color: "078786",
    margin: 0,
  });
  slide.addText("Strictly Private & Confidential", {
    x: 0.75, y: 3.55, w: 4.2, h: 0.35,
    fontFace: "Microsoft YaHei", fontSize: 11, color: "53636F",
    margin: 0,
  });
}

function addHeader(slide, text) {
  slide.addShape("line", { x: 0.45, y: 0.28, w: 12.45, h: 0, line: { color: "DCE5EA", width: 1 } });
  slide.addText(text || "BP 转 Teaser", {
    x: 0.48, y: 0.13, w: 5.5, h: 0.25,
    fontFace: "Microsoft YaHei", fontSize: 8.5, bold: true, color: "078786",
    margin: 0,
  });
}

function addFooter(slide) {
  slide.addText("资料来源：公司资料、上传文件及模型整理；未披露信息不作虚构。", {
    x: 0.52, y: 6.95, w: 8.5, h: 0.22,
    fontFace: "Microsoft YaHei", fontSize: 7.2, color: "7B8A96",
    margin: 0,
  });
}

function addBox(slide, title, bullets, x, y, w, h, options = {}) {
  const cleanBullets = normalizeBullets(bullets);
  slide.addShape("rect", {
    x, y, w, h,
    fill: { color: "F9FBFC" },
    line: { color: "DCE5EA", width: 1 },
    radius: 0.06,
  });
  slide.addText(title, {
    x: x + 0.15, y: y + 0.12, w: w - 0.3, h: 0.24,
    fontFace: "Microsoft YaHei", fontSize: 11.5, bold: true, color: "078786",
    margin: 0,
  });
  slide.addText(cleanBullets.map((bullet) => `• ${bullet}`).join("\n"), {
    x: x + 0.18, y: y + 0.46, w: w - 0.35, h: h - 0.55,
    fontFace: "Microsoft YaHei", fontSize: options.fontSize || 9.2, color: "23313A",
    breakLine: false,
    fit: "shrink",
    valign: "top",
    margin: 0.02,
    paraSpaceAfterPt: 3,
  });
}

function normalizeBullets(items) {
  const values = Array.isArray(items) ? items : [];
  const cleaned = values.map((item) => String(item || "").replace(/\s+/g, " ").trim()).filter(Boolean);
  return cleaned.length ? cleaned.slice(0, 8) : ["资料不足，待补充。"];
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

function extname(filename) {
  const dot = String(filename || "").lastIndexOf(".");
  return dot >= 0 ? String(filename).slice(dot).toLowerCase() : "";
}

function sanitizeFilename(name) {
  return String(name || "file").replace(/[<>:"/\\|?*\u0000-\u001F]/g, "_").trim() || "file";
}
