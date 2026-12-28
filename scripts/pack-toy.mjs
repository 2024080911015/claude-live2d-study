import { readdir, stat } from "node:fs/promises";
import path from "node:path";
import { spawn } from "node:child_process";

const dist = path.resolve("dist");
const zipName = path.resolve("claude-study-toy.zip");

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

await new Promise((resolve, reject) => {
  const child = spawn("zip", ["-r", "-q", zipName, "."], { cwd: dist, stdio: "inherit" });
  child.on("exit", (code) => (code === 0 ? resolve() : reject(new Error(`zip 失败: ${code}`))));
});

const info = await stat(path.resolve(zipName));
console.log(`已生成 ${zipName}（${info.size} bytes），可上传到 Bilibili Toy。`);
