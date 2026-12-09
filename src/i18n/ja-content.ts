/**
 * Japanese for the game's own content (skills, koi names), kept beside the tables they translate:
 * effects by id, epithets in the order of EPITHETS, title nouns by key. A koi reads 「月の紅白」.
 */

/** skills: [name, description] */
export const JA_EFFECTS: Record<string, [string, string]> = {
  swift: ['すばやいヒレ', '少し速く泳げる。'],
  agile: ['しなやかな背骨', '小回りがきくようになる。'],
  gentle: ['やさしい心', '鯉が驚きにくくなる。'],
  friendly: ['人なつこさ', '少し早く仲良くなれる。'],
  scholar: ['好奇心', '獲得EXPが少し増える。'],
  lucky: ['四つ葉', 'レアな鯉が少し現れやすくなる。'],
  reach: ['広い引き波', '離れたところからでも仲良くなれる。'],
  meditate: ['瞑想', '鯉のそばで休んでいても、絆が深まっていく。'],
  glide: ['すべり泳ぎ', '勢いが長く続く。'],
  bubble: ['あわジャンプ', '前へ短く飛び出す。'],
  call: ['やさしい呼び声', '近くの鯉が少しのあいだ寄ってくる。'],
  dash: ['ダッシュ', '前へ勢いよく飛び出す。'],
  rainborn: ['雨の申し子', '雨の中ではずっと速く泳げる。'],
  nocturne: ['夜想曲', '夜は速く泳げて、運もよくなる。'],
  sunbath: ['日なたぼっこ', '昼は獲得EXPが増える。'],
  blossom: ['花ごころ', '春は運がよくなる。'],
  summer: ['夏の潮流', '夏は速く泳げる。'],
  autumn: ['秋のささやき', '秋は早く仲良くなれる。'],
  winter: ['冬の静けさ', '冬は鯉が落ち着いている。'],
  magnet: ['えにし', '近くの鯉がゆっくりと寄ってくる。'],
  sonar: ['ソナー', 'まわりにいるレアな鯉を見つけ出す。'],
  lure: ['誘い', '画面内のすべての鯉が近づいてくる。'],
  tailwind: ['追い風', 'とても速く泳げる。'],
  whirl: ['渦潮', 'その場でくるりと向きを変えられる。'],
  harmony: ['調和', 'とても早く仲良くなれる。'],
  sage: ['老賢者', '獲得EXPが大きく増える。'],
  fortune: ['福運', 'レアな鯉が現れやすくなる。'],
  sprint: ['疾走', '長く続く加速。'],
  serenity: ['静寂', 'しばらくのあいだ、どの鯉も逃げなくなる。'],
  echo: ['こだま', '近くの鯉との絆を一気に深める。'],
  sense: ['第六感', 'スーパーレア以上の鯉を、いつでも感じ取れる。'],
  surge: ['よろこびの波', '仲良くなるたびに、少しのあいだ速くなる。'],
  blink: ['またたき', '少し先へ瞬間移動する。'],
  slow: ['止水', '池全体の時の流れをゆるやかにする。'],
  plenty: ['豊穣', 'より多くの鯉がまわりに集まる。'],
  rainmaker: ['雨乞い', '天気を変える。'],
  gravity: ['引力', '画面内の鯉を、ゆっくりと引き寄せる。'],
  starseek: ['星読み', 'エピック以上の鯉を、いつでも感じ取れる。'],
  double: ['よろこび倍増', 'ときどき獲得EXPが2倍になる。'],
  current2: ['大河の流れ', 'とても速く泳げて、勢いも長く続く。'],
  warp: ['ワープ', '池の遠く離れた場所へワープする。'],
  dragon: ['昇り龍', '力強く、長い突進。'],
  golden: ['黄金の手', '獲得EXPが大幅に増える。'],
  starluck: ['幸運の星', 'レアな鯉が現れやすくなる。'],
  sovereign: ['静かなる主', '鯉に信頼され、早く仲良くなれる。'],
  summon: ['召喚', '鯉を1匹、そばに呼び寄せる。'],
  eternity: ['永遠', 'まわりの時を止める。'],
  celestial: ['天の道', '遠くにいるレアな鯉のそばへワープする。'],
  miracle: ['奇跡', 'レアな鯉がとても現れやすくなる。'],
  transcend: ['超越', '速さも、しなやかさも、やさしさも、すべてが高まる。'],
  wish: ['願い', 'レア以上の鯉を、そばに呼び出す。'],
};

/** epithets, same order as EPITHETS (Dawn, Dusk, Moon, …) */
export const JA_EPITHETS = [
  '暁', '黄昏', '月', '日輪', '霞', '川', '雪', '竹', '桜', '紅葉',
  '松', '蓮', '石', '柳', '雲', '雨', '熾火', '真珠', '翡翠', '珊瑚',
  '琥珀', '墨', '絹', '灯籠', '寺', '庭', '泉', 'そよ風', '霜', '星',
  '彗星', '潮', '渚', '葦', '花びら', '羽', '影', '木霊', 'ささやき', 'さざ波',
  '露', 'オーロラ', '雷', '海', '空', '灰', '蜜', '梅', '菖蒲', '藤',
  '椿', '蛍', '鶴', '鷺', '蜻蛉', '湖', '谷', '峰', '宵', 'ビロード',
];

/** title nouns of the rarest koi */
export const JA_NOUNS: Record<string, string> = {
  spirit: '精霊', dream: '夢', wish: '願い', wanderer: '旅人', dancer: '舞姫', song: '歌', veil: '帳', glimmer: '煌めき',
  guardian: '守護者', sage: '賢者', emperor: '帝', dragon: '龍', phoenix: '鳳凰', shogun: '将軍', oracle: '神託',
  kami: '神', celestial: '天人', eternal: '永遠', origin: '始まり', infinity: '無限',
};
