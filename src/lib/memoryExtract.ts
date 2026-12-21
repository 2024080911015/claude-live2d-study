const PATTERNS: Array<{ re: RegExp; format: (match: RegExpMatchArray) => string }> = [
  { re: /我(?:的名字)?叫([\u4e00-\u9fa5A-Za-z0-9_·]{1,16})/, format: (m) => `用户的名字是${m[1]}` },
  { re: /我是([\u4e00-\u9fa5A-Za-z0-9_·]{1,20})/, format: (m) => `用户自我介绍：我是${m[1]}` },
  { re: /(?:请)?叫我([\u4e00-\u9fa5A-Za-z0-9_·]{1,16})/, format: (m) => `用户希望被称呼为${m[1]}` },
  { re: /我(?:最)?喜欢(.{1,24}?)(?:[。！？!?,，]|$)/, format: (m) => `用户喜欢${m[1].trim()}` },
  { re: /我不喜欢(.{1,24}?)(?:[。！？!?,，]|$)/, format: (m) => `用户不喜欢${m[1].trim()}` },
  { re: /我(?:今年)?(\d{1,2})岁/, format: (m) => `用户今年${m[1]}岁` },
  { re: /我住在(.{1,20}?)(?:[。！？!?,，]|$)/, format: (m) => `用户住在${m[1].trim()}` },
  { re: /我的(?:工作|职业)是(.{1,20}?)(?:[。！？!?,，]|$)/, format: (m) => `用户的职业是${m[1].trim()}` },
  { re: /记住[：:，,\s]*(.{2,40})/, format: (m) => m[1].trim() },
  { re: /我(?:平时|经常|常常)(.{2,24}?)(?:[。！？!?,，]|$)/, format: (m) => `用户平时${m[1].trim()}` },
];

export function extractMemories(text: string): string[] {
  const found: string[] = [];
  for (const pattern of PATTERNS) {
    const match = text.match(pattern.re);
    if (!match) continue;
    const content = pattern.format(match).replace(/\s+/g, " ").trim();
    if (content.length >= 2 && content.length <= 80 && !found.includes(content)) found.push(content);
  }
  return found.slice(0, 4);
}
