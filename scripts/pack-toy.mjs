import { readdir, readFile, stat } from "node:fs/promises";
import path from "node:path";
import { spawn } from "node:child_process";
import { buildSync } from "esbuild";

const dist = path.resolve("dist");
const zipName = path.resolve("claude-study-toy.zip");

function loadScanTerms() {
  const bundled = buildSync({
    entryPoints: [path.resolve("src/worker/compliance.ts")],
    bundle: true,
    write: false,
    format: "cjs",
    platform: "node",
  }).outputFiles[0].text;
  const mod = { exports: {} };
  new Function("module", "exports", bundled)(mod, mod.exports);
  return mod.exports.complianceScanTerms();
}

async function walk(dir) {
  const entries = await readdir(dir, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) files.push(...(await walk(full)));
    else files.push(full);
  }
  return files;
}

const files = await walk(dist);
if (!files.some((file) => file.endsWith("index.html"))) {
  throw new Error("dist/index.html 不存在，请先执行 vite build");
}
for (const file of files) {
  if (file.endsWith(".map")) throw new Error(`Toy 包不应包含 source map: ${file}`);
}

const packed = files.filter((file) => path.basename(file) !== "_headers");
if (packed.length !== files.length) {
  console.log("已排除 _headers（仅 Cloudflare 静态资源使用，不进入 Toy 包）。");
}

const terms = loadScanTerms();
for (const file of packed.filter((item) => item.endsWith(".js"))) {
  const source = await readFile(file, "utf8");
  const hit = terms.find((term) => source.includes(term));
  if (hit) throw new Error(`客户端脚本含有不应出现的合规词条：${path.relative(dist, file)}`);
}

await new Promise((resolve, reject) => {
  const relative = packed.map((file) => path.relative(dist, file));
  const child = spawn("zip", ["-q", zipName, "-@"], { cwd: dist, stdio: ["pipe", "inherit", "inherit"] });
  child.on("error", reject);
  child.on("exit", (code) => (code === 0 ? resolve() : reject(new Error(`zip 失败: ${code}`))));
  child.stdin.end(`${relative.join("\n")}\n`);
});

const listing = await new Promise((resolve, reject) => {
  const child = spawn("unzip", ["-l", zipName], { stdio: ["ignore", "pipe", "inherit"] });
  let out = "";
  child.on("error", reject);
  child.stdout.on("data", (chunk) => {
    out += chunk;
  });
  child.on("exit", (code) => (code === 0 ? resolve(out) : reject(new Error(`unzip -l 失败: ${code}`))));
});
if (listing.includes("_headers")) throw new Error("Toy 包不应包含 _headers");

const info = await stat(path.resolve(zipName));
console.log(`已生成 ${zipName}（${info.size} bytes），可上传到 Bilibili Toy。`);
