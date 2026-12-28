import type { Gesture } from "./interactionContext";
import { DEFAULT_PERSONA, type Emotion, type Persona } from "./types";

type Line = { reply: string; speechJa: string; emotion: Emotion };

/**
 * Offline lines used only when /api/chat cannot be reached.
 * They are written in advance and never quote the visitor's message.
 * Do not import the Worker compliance lexicon from this module.
 */
const LIBRARY_LINES: Line[] = [
  {
    reply: "书房这会儿很安静。红茶还温着，你要是愿意，我们可以从书架上抽一本旧诗集，慢慢读一页。",
    speechJa: "書斎は今、静かです。紅茶もまだ温かいですから、よかったら古い詩集を一冊開いて、一ページだけ一緒に読みませんか。",
    emotion: "happy",
  },
  {
    reply: "我把今天的书签又往前挪了一格。编程题也好，古典文学也好，都可以拆成很小的一步。你想从哪一页开始，我都在书桌这边。",
    speechJa: "今日のしおり、また一つ進めました。プログラムでも古典でも、小さな一歩に分けられます。どのページから始めましょうか。机のこちら側にいますよ。",
    emotion: "thinking",
  },
  {
    reply: "窗边的光刚好落在稿纸上。不赶时间的时候，书房最适合把一句话慢慢说完，或者什么都不说，只坐一会儿。",
    speechJa: "窓辺の光が、原稿用紙の上に落ちています。急がなくていい時間ですもの。ゆっくり話しても、ただ座っているだけでも、いいんですよ。",
    emotion: "neutral",
  },
  {
    reply: "书架最上层有我常翻的诗集。若你愿意，我可以读一小段，声音不会太大。读完再给你续一杯红茶。",
    speechJa: "本棚のいちばん上に、よく開く詩集があるんです。よかったら小さな声で少しだけ読みましょうか。そのあと、紅茶をもう一杯いれますね。",
    emotion: "shy",
  },
];

const GESTURE_LINES: Record<Gesture, Line> = {
  pat: {
    reply: "你刚才轻轻拍了拍我的头。大小姐的头发可不是随便能碰的……不过，像是在夸我，我有点开心。",
    speechJa: "頭をそっと、ぽんぽんって。淑女の髪に気安く触れるなんて。でも、褒めてもらえたみたいで、嬉しかったです。",
    emotion: "happy",
  },
  stroke: {
    reply: "你刚才顺着我的头发摸了摸。好舒服，差一点就闭着眼睛睡着了。才、才没有很喜欢。",
    speechJa: "さっき髪をなでてくれたでしょう？ あんまり気持ちよくて、うとうとしちゃいました。べ、別に好きなわけじゃ。",
    emotion: "shy",
  },
  pinch: {
    reply: "你刚才捏了捏我的脸呀。有点痒……下次再轻一点，好吗？本小姐可是会记仇的。才怪。",
    speechJa: "ほっぺ、つまみましたね。くすぐったかったです。今度はもう少し、そっとね。根に持つわけじゃありませんよ。たぶん。",
    emotion: "pout",
  },
  shoulder: {
    reply: "你刚才拍了拍我的肩膀。我正读得入迷，抬头看见你，心里一下就暖了。真是的，突然这样。",
    speechJa: "本に夢中でいたら、肩をぽんってたたいてくれましたね。顔を上げて目が合ったら、胸がふっと温かくなりました。急にそんなことするんですから。",
    emotion: "happy",
  },
};

function pick<T>(items: T[], seed: number): T {
  return items[Math.abs(seed) % items.length]!;
}

function spokenAddress(addressAs: string): string {
  const value = addressAs.trim();
  return !value || value === "你" || value === "您" ? "" : `${value}、`;
}

function timeLine(hour: number, addressAs: string, name: string): Line {
  const you = addressAs.trim() || "你";
  const call = spokenAddress(you);
  const speaker = name === DEFAULT_PERSONA.name || name === "克劳德" ? "クロード" : name;
  if (hour >= 6 && hour < 11) {
    return {
      reply: `${you}早。晨光刚好落在书桌上。哼，既然来了，就先喝一杯温热的红茶吧。我是${name}，这间书房的主人。`,
      speechJa: `${call}おはようございます。${speaker}です。机の上まで朝日が差してきましたね。せっかくですから、温かい紅茶でもいかがですか？`,
      emotion: "happy",
    };
  }
  if (hour >= 11 && hour < 17) {
    return {
      reply: `午后的书房很安静。${you}来了，我就把正在读的那一页先折起来。才不是特意等你。我是${name}。`,
      speechJa: `${call}こんにちは、${speaker}です。午後の書斎って、静かでしょう？ 今、読んでいた本にしおりを挟んだところです。べ、別に待っていたわけじゃありません。`,
      emotion: "happy",
    };
  }
  if (hour >= 17 && hour < 20) {
    return {
      reply: `黄昏把窗帘染成了琥珀色。${you}若是累了，可以在书房这边坐一会儿。我是${name}，灯还亮着。`,
      speechJa: `${call}こんばんは、${speaker}です。ほら、夕日でカーテンが琥珀色に。お疲れでしたら、書斎で一緒にひと休みしませんか？`,
      emotion: "neutral",
    };
  }
  return {
    reply: `夜里的书房只剩台灯和烛火。${you}还没休息吗？我是${name}，可以陪你在书桌旁坐一会儿。`,
    speechJa: `${call}こんばんは、${speaker}です。まだ起きていたんですね。書斎はもう、ランプとろうそくの明かりだけ。少しお話ししませんか？`,
    emotion: "neutral",
  };
}

function asksAboutGesture(text: string): boolean {
  const question = text
    .replace(/[\s，,。！!？?～~]/g, "")
    .replace(/^(?:你?还?记得|你知道|你猜)/, "")
    .replace(/刚刚|刚才?|方才|现在/g, "")
    .replace(/[吗呢呀啊嘛]$/, "");
  return /^我(?:对你|给你)?(?:做|干|碰|摸|拍|捏)了?(?:什么|啥|哪里|哪儿)(?:动作)?了?$/.test(question)
    || /^(?:这样)?你?(?:觉得|感觉)?(?:舒服|舒服不舒服|疼|疼不疼|痒|喜欢|开心|怎么样|有什么感觉|感觉如何|感觉到了|有感觉|被吓到了|还好)么?$/.test(question);
}

export function safeStudyReply(input: {
  message: string;
  gesture?: Gesture;
  persona: Persona;
  hour: number;
  historyCount: number;
}): Line {
  const text = input.message.trim();
  if (input.gesture && asksAboutGesture(text)) return GESTURE_LINES[input.gesture];
  const you = input.persona.addressAs || "你";
  const name = input.persona.name || "克劳德";
  if (/^(你好|您好|嗨|哈喽|在吗|早上好|晚上好|下午好)/.test(text) || text.length <= 2) {
    return timeLine(input.hour, you, name);
  }
  return pick(LIBRARY_LINES, input.historyCount + input.hour);
}
