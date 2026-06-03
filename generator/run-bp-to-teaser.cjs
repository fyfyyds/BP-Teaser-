const fs = require("node:fs");
const path = require("node:path");
const PptxGenJS = require("pptxgenjs");
const JSZip = require("jszip");

const REQUIRED_ENV = ["TEASER_JOB_DIR", "TEASER_MODE", "TEASER_BP_DIR", "TEASER_TEMPLATE", "TEASER_OUTPUT", "TEASER_BRIEF"];
const MODEL = process.env.OPENAI_MODEL || "gpt-4.1-mini";
const MAX_SOURCE_CHARS = Number(process.env.MAX_SOURCE_CHARS || 90000);

main().catch((error) => {
  console.error(error.stack || error.message);
  process.exitCode = 1;
});

async function main() {
  for (const key of REQUIRED_ENV) {
    if (!process.env[key]) throw new Error(`Missing required env: ${key}`);
  }

  const sources = await collectSources(process.env.TEASER_BP_DIR);
  const brief = safeReadText(process.env.TEASER_BRIEF);
  const promptInput = buildPromptInput({ sources, brief });
  const teaser = process.env.TEASER_DRY_RUN === "1"
    ? buildDryRunTeaser(process.env.TEASER_MODE, sources)
    : await generateTeaserJson(promptInput, process.env.TEASER_MODE);

  await writePptx(teaser, process.env.TEASER_OUTPUT, process.env.TEASER_MODE);

  const notesPath = path.join(process.env.TEASER_JOB_DIR, "generator-result.json");
  fs.writeFileSync(notesPath, JSON.stringify({ model: MODEL, teaser }, null, 2), "utf8");
  console.log(`Generated PPTX: ${process.env.TEASER_OUTPUT}`);
}

async function collectSources(dir) {
  const entries = fs.readdirSync(dir, { withFileTypes: true }).filter((entry) => entry.isFile());
  const sources = [];
  for (const entry of entries) {
    const filePath = path.join(dir, entry.name);
    const text = await extractText(filePath);
    sources.push({
      name: entry.name,
      ext: path.extname(entry.name).toLowerCase(),
      text: text.slice(0, MAX_SOURCE_CHARS),
    });
  }
  return sources;
}

async function extractText(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  const buffer = fs.readFileSync(filePath);
  if ([".txt", ".md", ".csv", ".tsv", ".json"].includes(ext)) return buffer.toString("utf8");
  if (ext === ".docx") return extractDocxText(buffer);
  if (ext === ".pptx") return extractPptxText(buffer);
  if (ext === ".xlsx") return extractXlsxText(buffer);
  if (ext === ".pdf") return extractPdfText(buffer);
  return `[${path.basename(filePath)} 为 ${ext || "unknown"} 文件，当前生成器未抽取该格式正文。]`;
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
  for (const name of slideFiles) {
    chunks.push(`\n--- ${name} ---\n${xmlText(await zip.files[name].async("text"))}`);
  }
  return chunks.join("\n");
}

async function extractXlsxText(buffer) {
  const zip = await JSZip.loadAsync(buffer);
  const files = Object.keys(zip.files).filter((name) => /^xl\/(sharedStrings|worksheets\/sheet\d+)\.xml$/i.test(name));
  const chunks = [];
  for (const name of files) chunks.push(`\n--- ${name} ---\n${xmlText(await zip.files[name].async("text"))}`);
  return chunks.join("\n");
}

async function extractPdfText(buffer) {
  try {
    const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
    const task = pdfjs.getDocument({
      data: new Uint8Array(buffer),
      disableFontFace: true,
      useWorkerFetch: false,
      isEvalSupported: false,
    });
    const doc = await task.promise;
    const pages = [];
    for (let i = 1; i <= doc.numPages; i += 1) {
      const page = await doc.getPage(i);
      const content = await page.getTextContent();
      pages.push(content.items.map((item) => item.str).join(" "));
    }
    return pages.join("\n\n");
  } catch (error) {
    return `[PDF 正文抽取失败：${error.message}]`;
  }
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

function safeReadText(filePath) {
  try {
    return fs.readFileSync(filePath, "utf8");
  } catch {
    return "";
  }
}

function buildPromptInput({ sources, brief }) {
  const sourceText = sources.map((source) => [
    `# 文件：${source.name}`,
    source.text || "无可抽取正文",
  ].join("\n")).join("\n\n");

  return [
    "# 任务说明",
    brief,
    "",
    "# 上传资料正文",
    sourceText.slice(0, MAX_SOURCE_CHARS),
  ].join("\n");
}

async function generateTeaserJson(input, mode) {
  if (!process.env.OPENAI_API_KEY) {
    throw new Error("Missing OPENAI_API_KEY. 请先设置 OpenAI API Key，或用 TEASER_DRY_RUN=1 做本地流程测试。");
  }

  const schema = teaserSchema(mode);
  const response = await fetch("https://api.openai.com/v1/responses", {
    method: "POST",
    headers: {
      "Authorization": `Bearer ${process.env.OPENAI_API_KEY}`,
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
          schema,
        },
      },
    }),
  });

  const data = await response.json();
  if (!response.ok) {
    throw new Error(`OpenAI API error: ${JSON.stringify(data)}`);
  }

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

async function writePptx(teaser, outputFile, mode) {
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

  ensureDir(path.dirname(outputFile));
  await pptx.writeFile({ fileName: outputFile });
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

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
}
