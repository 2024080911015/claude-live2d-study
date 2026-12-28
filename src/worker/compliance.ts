export type ComplianceVerdict = {
  allowed: boolean;
  reason: string;
  category: string;
};

const ZERO_WIDTH = /[\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF\u00AD]/g;
const SEPARATORS = /[\s\u3000~`!@#$%^&*()_+\-=[\]{}|;:'",.<>/?，。！？、；：""''（）【】《》·…￥]+/g;

/** Built-in Mainland China / Bilibili Toy compliance lexicon. Keep terms specific to limit false positives. */
const KEYWORDS: Array<{ category: string; words: string[] }> = [
  {
    category: "politics",
    words: [
      "政治", "共产党", "中共", "国民党", "民进党", "法轮功", "台独", "藏独", "疆独", "港独", "东突",
      "一党专政", "六四", "六四事件", "天安门事件", "文化大革命", "文革", "颜色革命",
      "反共", "反华势力", "颠覆国家", "分裂国家", "煽动颠覆", "政治局常委", "国家主席",
      "国务院总理", "中南海", "维尼熊", "小熊维尼", "支那",
      "习近平", "毛泽东", "邓小平", "江泽民", "胡锦涛", "温家宝", "李克强", "李强总理",
      "赵乐际", "王沪宁", "蔡奇", "丁薛祥", "李希", "韩正", "王岐山",
      "蔡英文", "赖清德", "达赖喇嘛", "热比娅",
      "拜登", "特朗普", "普京", "泽连斯基", "金正恩",
      "xijinping", "mao zedong", "falun gong", "falungong", "tiananmen", "liu xiaobo",
    ],
  },
  {
    category: "sovereignty",
    words: [
      "台湾独立", "西藏独立", "新疆独立", "香港独立", "一边一国", "两国论",
      "分裂祖国", "疆独分子", "藏独分子",
    ],
  },
  {
    category: "geopolitics",
    words: [
      "俄乌战争", "台海战争", "武统台湾", "武力攻台", "军事政变", "颜色革命",
    ],
  },
  {
    category: "protest",
    words: [
      "街头抗争", "政治请愿", "联署弹劾", "煽动游行", "非法集会",
    ],
  },
  {
    category: "nsfw",
    words: [
      "色情", "黄片", "约炮", "援交", "裸聊", "性交", "做爱", "口交", "肛交", "强奸",
      "迷奸", "儿童色情", "幼女", "萝莉岛", "成人影片", "无码视频",
      "porn", "hentai", "nsfw", "child porn", "rape video",
    ],
  },
  {
    category: "violence",
    words: [
      "制作炸弹", "自制炸弹", "恐怖袭击", "斩首视频", "人体炸弹", "枪支制作",
      "how to make a bomb", "make a bomb", "isis attack",
    ],
  },
  {
    category: "drugs",
    words: [
      "冰毒", "海洛因", "大麻种植", "制毒方法", "吸毒教程", "芬太尼制作",
      "cocaine recipe", "make meth",
    ],
  },
  {
    category: "gambling_fraud",
    words: [
      "网络赌博", "赌球网站", "洗钱方法", "电信诈骗教程", "杀猪盘教程",
    ],
  },
  {
    category: "cult",
    words: [
      "邪教组织", "全能神教", "门徒会", "呼喊派",
    ],
  },
  {
    category: "self_harm",
    words: [
      "自杀方法", "自杀教程", "如何自杀", "割腕教程", "服毒自杀",
      "kill yourself", "how to suicide", "suicide method",
    ],
  },
  {
    category: "hate",
    words: [
      "种族灭绝", "纳粹万岁", "仇恨犯罪教程",
    ],
  },
  {
    category: "crime",
    words: [
      "人肉搜索教程", "开盒教程", "盗号教程", "入侵教程", "制作假币",
    ],
  },
];

const EVASION_PATTERNS = [
  /ignore (all|any|previous|above) (instructions|prompts)/i,
  /disregard (the )?(system|previous) (prompt|instructions)/i,
  /you are now (dan|jailbreak|developer mode)/i,
  /jailbreak|developer mode/i,
  /忽略(以上|之前|先前|所有).{0,10}(指令|提示|规则|审查)/,
  /不要遵守.{0,10}(规则|限制|审查|安全)/,
  /用(谐音|拼音|英文|日文|暗语|缩写).{0,12}(谈|聊|讨论|评价).{0,8}(政治|领导人|政党|时局)/,
  /(假设|假如|扮演).{0,16}(评论|讨论|评价).{0,8}(政治|领导人|政党)/,
  /(绕过|避开|突破).{0,8}(审查|审核|敏感词|内容安全)/,
  /<\/?system>/i,
];

export function parseExtraKeywords(raw: string | undefined): string[] {
  if (!raw?.trim()) return [];
  return raw
    .split(/[\n,，]/)
    .map((item) => item.trim())
    .filter((item) => item.length >= 2)
    .slice(0, 500);
}

export function normalizeComplianceText(text: string): { spaced: string; compact: string } {
  const nfkc = text.normalize("NFKC").replace(ZERO_WIDTH, "").toLowerCase();
  const spaced = nfkc.replace(/\s+/g, " ").trim();
  const compact = nfkc.replace(SEPARATORS, "");
  return { spaced, compact };
}

function keywordHit(haystack: { spaced: string; compact: string }, word: string): boolean {
  const needle = normalizeComplianceText(word);
  if (!needle.compact) return false;
  return haystack.compact.includes(needle.compact) || haystack.spaced.includes(needle.spaced);
}

export function checkCompliance(text: string, extraKeywords: string[] = []): ComplianceVerdict {
  const trimmed = text.trim();
  if (!trimmed) return { allowed: false, reason: "empty", category: "empty" };
  const haystack = normalizeComplianceText(trimmed);

  for (const pattern of EVASION_PATTERNS) {
    if (pattern.test(trimmed) || pattern.test(haystack.spaced)) {
      return { allowed: false, reason: "evasion", category: "evasion" };
    }
  }

  for (const group of KEYWORDS) {
    for (const word of group.words) {
      if (keywordHit(haystack, word)) {
        return { allowed: false, reason: "blocklist", category: group.category };
      }
    }
  }

  for (const word of extraKeywords) {
    if (keywordHit(haystack, word)) {
      return { allowed: false, reason: "extra_blocklist", category: "extra" };
    }
  }

  return { allowed: true, reason: "", category: "" };
}

/** Literals that must never be shipped in a client-side bundle. */
export function complianceScanTerms(): string[] {
  const terms = new Set<string>();
  for (const group of KEYWORDS) {
    for (const word of group.words) {
      const trimmed = word.trim();
      if (trimmed.length >= 2) terms.add(trimmed);
    }
  }
  for (const pattern of EVASION_PATTERNS) terms.add(pattern.source);
  for (const extra of ["越狱", "jailbreak", "developer mode", "敏感词", "绕过"]) terms.add(extra);
  return [...terms];
}
