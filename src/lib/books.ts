// SPDX-License-Identifier: AGPL-3.0-or-later
// 本项目基于 AGPL-3.0 开源分发，有 GPT、DeepSeek 参与。

import creative from '../data/creativePersonas.json' with { type: 'json' }
import type { AvatarValue } from './avatar'
import type {
  ChapterRevision,
  NovelSeed,
  ChapterData,
  NovelInfo,
  BookComment,
  BookSource,
  Persona,
  Personas,
  TtsAudioEntry,
} from './types'

export type ChannelAudience = 'male' | 'female'

export interface Book {
  id: number
  title: string
  author: string
  genre: string
  audience?: ChannelAudience
  protagonist?: string
  rating: number
  words: string
  complete: boolean
  avatar: AvatarValue
  intro: string
  chapters: ChapterData[]
  revisions?: ChapterRevision[]
  source?: BookSource
  subscribed?: boolean
  novel_info?: NovelInfo | null
  personas?: Personas
  comments_enabled?: boolean
  comments?: BookComment[]
  cover_base64?: string | null
  tts_files?: TtsAudioEntry[]
}

const editorByName = new Map<string, Persona>(creative.editors.map(p => [p.name, p]))
const authorByName = new Map<string, Persona>(creative.authors.map(p => [p.name, p]))

interface PresetEntry {
  id: number
  audience: ChannelAudience
  title: string
  opening_title: string
  tags: string[]
  protagonist: string
  intro: string
  rating: number
  words: string
  length: NovelSeed['length']
  editor: string
  author: string
}

const catalogue: PresetEntry[] = [
  {
    id: 1,
    audience: 'male',
    title: '铸骨焚天',
    opening_title: '断炉之夜',
    tags: ['玄幻', '东方玄幻', '凡人流', '杀伐果断'],
    protagonist: '陆沉，北荒铁坊出身的寒门杂役，身负残缺灵骨却意外得一尊能淬炼万兵的古炉，誓要在弱肉强食的宗门世界杀出一条通天武道。',
    intro: '灵脉枯竭的边陲小城，凡人只配做宗门采矿的耗材。铁坊学徒陆沉在一次矿难里拾得半截焦黑古炉，凡铁入炉可成神兵，妖血淬骨便生真火。既无仙门垂青，那便以凡躯铸骨，一步步打穿九重天阙。',
    rating: 9.6,
    words: '186.4',
    length: '短篇',
    editor: '冻鳗高手',
    author: '柿子燃灯',
  },
  {
    id: 2,
    audience: 'female',
    title: '春闺换命录',
    opening_title: '合卺酒冷',
    tags: ['古言', '古代言情', '宫斗宅斗', '重生', '强强联合'],
    protagonist: '谢明姝，前世被庶妹顶替姻缘、含恨而终的侯府嫡女，重生回到及笄订亲前夕，决心撕毁伪善假面，护住母族并手刃仇敌。',
    intro: '上一世，谢明姝替人做了七年嫁衣，临死才知枕边人与庶妹早已暗通款曲。一朝重生回赏花宴当日，她笑意温婉地退了那门看似风光的婚事，转头敲开了权倾朝野的镇北王府大门——既要翻盘，便找最狠的盟友。',
    rating: 9.7,
    words: '94.2',
    length: '长篇',
    editor: '晓一',
    author: '柿子落叶',
  },
  {
    id: 3,
    audience: 'male',
    title: '夜班守则：四点后勿照镜',
    opening_title: '三号值班室',
    tags: ['悬疑灵异', '规则怪谈', '智商在线', '诡秘'],
    protagonist: '陈恪，被调入老旧地铁环线夜班巡检的故障排查员，冷静敏锐、擅长从矛盾条文中找漏洞，试图在诡异规则蔓延前查清整座城市的失踪案。',
    intro: '调入地下四号线夜班的第一晚，陈恪在值班簿里翻出七条手写守则：零点后不许清点末班车人数，四点后严禁直视站台反光镜。当第一条规则被同事触犯、整节车厢凭空多出一排湿漉漉的脚印时，他决定反过来利用规则活下去。',
    rating: 9.5,
    words: '112.8',
    length: '无限流',
    editor: '石桥',
    author: '柿子风雪',
  },
  {
    id: 4,
    audience: 'female',
    title: '协议婚后，陆总每天都在演深情',
    opening_title: '第三条补充协议',
    tags: ['现言', '豪门总裁', '先婚后爱', '职场婚恋', '双向奔赴'],
    protagonist: '温宁，理性干练的建筑事务所合伙人，为保住外公留下的设计院与商界大佬陆景深签下一年婚约，本打算公事公办，却在朝夕相处中频频破防。',
    intro: '领证当天，陆景深把一纸协议推到温宁面前：各取所需，互不干涉，一年后体面散场。温宁爽快签字，专心搞事业，谁知这位传闻中冷心冷肺的陆总，不仅天天准点接她下班，还在家族晚宴上替她挡酒撑腰，演得比真夫君还入戏。',
    rating: 9.4,
    words: '68.5',
    length: '长篇',
    editor: '晓一',
    author: '柿子瓜瓜',
  },
  {
    id: 5,
    audience: 'male',
    title: '大明算师',
    opening_title: '黄册失实',
    tags: ['历史', '架空历史', '朝堂权谋', '大明', '智斗'],
    protagonist: '沈砚，穿越成大明地方小吏的现代精算师，凭借复式记账与税赋推演看穿官场黑幕，从一县钱粮起步，步步撬动帝国财政与朝堂棋局。',
    intro: '大明中叶，表面四海升平，实则税册烂透、卫所空饷。穿越成县衙卑微书吏的沈砚，只扫了一眼去岁秋粮黄册，便算出了三万石官粮的去向。没有金手指开挂，他手里只有一把算盘、一本账簿，却足以让江南豪绅与京中权贵彻夜难眠。',
    rating: 9.7,
    words: '164.3',
    length: '中篇',
    editor: '陈主编',
    author: '柿子下腰',
  },
  {
    id: 6,
    audience: 'female',
    title: '七零海岛小食堂',
    opening_title: '赶海第一网',
    tags: ['年代', '七零', '年代文', '发家致富', '军婚'],
    protagonist: '林穗安，穿越到七十年代随军海岛的年轻厨娘，面对家徒四壁与冷面军官丈夫，靠赶海做海鲜干货与烟火小灶把清苦日子过得红火热辣。',
    intro: '穿成七零年代人人嫌弃的“娇气资本家小姐”后，林穗安拎着一口铁锅上了驻军海岛。别人愁海风咸涩没菜吃，她趁退潮挖青蟹、晒鱼干、熬虾油，一碗滚烫海鲜面香飘半个家属院，连那位素来寡言的周营长都开始每天准时回家蹭饭。',
    rating: 9.6,
    words: '79.6',
    length: '中篇',
    editor: '陈主编',
    author: '柿子瓜瓜',
  },
  {
    id: 7,
    audience: 'male',
    title: '剑骨长生',
    opening_title: '青峰扫叶人',
    tags: ['仙侠', '古典仙侠', '长生流', '剑修', '苟道'],
    protagonist: '顾青崖，资质平庸却意外获得长生寿元的外门守剑弟子，信奉活得久才能笑到最后，暗中苦修剑意百年，专等强敌老去再一剑定乾坤。',
    intro: '修仙界天才如过江之鲫，争秘境、抢灵宝，十去九不回。唯有藏剑阁扫地弟子顾青崖，既不争锋也不出头，每日只温养一柄钝铁剑。三百年后，当年不可一世的宗门天骄皆化作枯骨，而他出剑之日，满山剑鸣为之俯首。',
    rating: 9.8,
    words: '224.0',
    length: '无限流',
    editor: '石桥',
    author: '柿子听雨',
  },
  {
    id: 8,
    audience: 'female',
    title: '穿成恶毒女配后我靠摆烂赢麻了',
    opening_title: '拒签退婚书',
    tags: ['幻想与快穿', '快穿', '穿书', '恶毒女配', '打脸虐渣'],
    protagonist: '姜茶，被迫绑定“女配洗白系统”的社畜打工人，穿进各色狗血剧本里专门给主角当垫脚石，她索性撕掉剧本原地摆烂，却次次把渣男白莲花气到破防。',
    intro: '穿进十本狗血小说当恶毒女配？姜茶看了眼注定家破人亡的原著结局，当场选择躺平保命。不争男主、不搞雌竞、拿完分手费就去环游世界，谁料她越是清醒敷衍，原著里眼高于顶的大佬们反而一个个倒戈追着她求合作。',
    rating: 9.5,
    words: '108.7',
    length: '短篇',
    editor: '冻鳗高手',
    author: '柿子青椒',
  },
  {
    id: 9,
    audience: 'male',
    title: '废土手艺人',
    opening_title: '锈城黑市',
    tags: ['科幻', '科幻末世', '废土', '黑科技', '冷静'],
    protagonist: '周牧，旧纪元机械修复师出身的废土拾荒者，能在辐射荒原里把报废零件拼出军工级义体与动力甲，只想守住地下工坊，却被卷入高墙内外的生存战争。',
    intro: '酸雨腐蚀了第九安全区外的所有旧世界遗迹，高墙财阀垄断净水与能源，墙外拾荒者命如草芥。周牧守着一间破旧修车铺，白天替雇佣兵修步枪，夜里用废铜烂铁手搓聚变核心——当高墙的清道夫机甲开到门口时，他们才发现这间铺子早该叫军工厂。',
    rating: 9.4,
    words: '141.5',
    length: '无限流',
    editor: '石桥',
    author: '柿子下腰',
  },
  {
    id: 10,
    audience: 'female',
    title: '御厨娘子在汴京',
    opening_title: '樊楼对灶',
    tags: ['古言', '古言脑洞', '种田', '美食', '甜宠'],
    protagonist: '苏令仪，现代非遗名厨传人，穿成汴京城欠债累累的小食肆东家，靠一手古今融合的绝味佳肴从夜市支摊一路做到名动京华，还顺手养刁了大理寺少卿的胃。',
    intro: '汴京城南的苏记食肆差点被债主拆了招牌，直到苏令仪接手灶台。一碗蟹酿橙香透朱雀街，一席炙骨头引来半城贵客排队，连素来不近女色、只知查案的大理寺少卿裴度，也成了每天酉时准点坐在窗边的头号食客。',
    rating: 9.5,
    words: '82.1',
    length: '中篇',
    editor: '陈主编',
    author: '柿子瓜瓜',
  },
  {
    id: 11,
    audience: 'male',
    title: '鉴宝：我能看见旧物年轮',
    opening_title: '鬼市残瓷',
    tags: ['都市', '都市脑洞', '面板流', '鉴宝捡漏', '爽文'],
    protagonist: '许知行，古玩街濒临倒闭修复店的年轻掌柜，意外觉醒能读取器物年代、工艺与隐藏血迹的“年轮面板”，在真假难辨的收藏圈一路捡漏逆袭。',
    intro: '潘家园凌晨四点的鬼市，十摊九假。被同行做局坑光积蓄的许知行，却发现自己眼前浮现出淡金色信息面板：每一件老物件的烧造年份、经手匠人乃至夹层暗格都一览无余。从一只被人当作现代仿品的残缺茶盏开始，整个古玩界都得重新叫他一声许爷。',
    rating: 9.3,
    words: '132.9',
    length: '无限流',
    editor: '石桥',
    author: '柿子风雪',
  },
  {
    id: 12,
    audience: 'female',
    title: '攻略疯批师尊的第九十九次',
    opening_title: '锁仙崖雪',
    tags: ['幻想与快穿', '仙侠奇缘', '女强', '病娇', '相爱相杀'],
    protagonist: '云皎，身负灭门秘辛的剑宗女修，为阻止清冷师尊入魔毁世，在时间回溯中一次次重来，既要修成无上剑道，又要驯服那头藏在白衣之下的偏执恶兽。',
    intro: '世人皆道昆仑仙尊清冷孤高，唯有云皎知道，他袖口锁链下藏着怎样的偏执与疯魔。前九十八次，她不是死于他入魔后的剑下，就是替他挡了天劫。第九十九次睁眼，她干脆提剑抵住他喉间：“师尊，这次换我来教你什么叫克制。”',
    rating: 9.6,
    words: '119.4',
    length: '短篇',
    editor: '冻鳗高手',
    author: '柿子听雨',
  },
  {
    id: 13,
    audience: 'male',
    title: '领主大人，玩家又去拆城墙了',
    opening_title: '首批内测名额',
    tags: ['游戏', '游戏异界', '第四天灾', '领主建设', '群像'],
    protagonist: '林骁（罗兰），穿越成奇幻世界荒原穷领主的现代游戏策划，靠把异界包装成“百分百拟真全息网游”，召唤地球沙雕玩家替自己基建种田、横推帝国。',
    intro: '开局一座漏风城堡、三个老弱农奴，兽人骑兵三天后兵临城下。穿越成落魄男爵的林骁连夜上线《纪元黎明》内测官网，发出五十个限量资格。第二天，一群高喊“为了经验值”的不死勇者扛着锄头冲出城门，把兽人先锋连营带锅端了个干净。',
    rating: 9.5,
    words: '153.2',
    length: '无限流',
    editor: '石桥',
    author: '柿子青椒',
  },
  {
    id: 14,
    audience: 'female',
    title: '真千金下山后，顶流哥哥排着队求罩',
    opening_title: '认亲宴砸场',
    tags: ['现言', '现言脑洞', '娱乐圈', '马甲大佬', '真假千金'],
    protagonist: '虞昭，自幼在玄门与名医谷长大的豪门真千金，被接回京城后遭假千金百般算计，她表面佛系上综艺，暗地里顶奢设计师、国手神医与投资大佬马甲接连掉落。',
    intro: '被豪门找回第一天，假千金红着眼眶说她粗鄙上不了台面，连亲生父母都劝她别去顶流二哥的直播综艺丢人。结果节目一开播，黑粉还没来得及刷屏，国际影帝弯腰递茶、商界巨鳄亲自探班，连一向傲娇的顶流二哥都连夜改口：“昭昭，求带飞！”',
    rating: 9.4,
    words: '91.8',
    length: '短篇',
    editor: '冻鳗高手',
    author: '柿子青椒',
  },
  {
    id: 15,
    audience: 'male',
    title: '横练关山',
    opening_title: '镖行黑风口',
    tags: ['武侠', '传统武侠', '国术无双', '热血', '无女主'],
    protagonist: '裴镇岳，西北老镖局仅存的横练武人，不修花哨轻功、只练筋骨皮膜与一杆大枪，在王朝倾颓、群雄逐鹿的乱世里护送最后一批密信杀出关山。',
    intro: '江湖人都笑横练功夫笨拙蠢笨，难登大雅之堂。直到黑风口暴雨夜，十二名一流剑客围杀镖队，裴镇岳一步未退，硬扛三剑反手震断玄铁重剑。乱世如炉，侠义未绝，他要凭这副千锤百炼的血肉之躯，护着身后的人走完三千里归途。',
    rating: 9.6,
    words: '127.4',
    length: '长篇',
    editor: '晓一',
    author: '柿子燃灯',
  },
  {
    id: 16,
    audience: 'female',
    title: '白骨证词',
    opening_title: '解剖台上的编号',
    tags: ['多元', '女频悬疑', '刑侦推理', '法医', '强强联合'],
    protagonist: '纪霜，冷静毒舌的新锐女法医，擅长从微小骨痕还原死亡真相，与重案组队长陆明川搭档连破数起陈年悬案，逐步逼近七年前父亲失踪的幕后黑手。',
    intro: '老城区拆迁挖出一具封在水泥柱里的无名骸骨，指骨间夹着半枚早已停产的银质徽章——与七年前失踪的老刑警纪远随身佩戴的那枚一模一样。纪霜戴上橡胶手套站上解剖台：“活人会撒谎，但白骨不会。”',
    rating: 9.7,
    words: '88.3',
    length: '中篇',
    editor: '陈主编',
    author: '柿子织网',
  },
  {
    id: 17,
    audience: 'male',
    title: '星海重甲',
    opening_title: '碎星带跃迁',
    tags: ['科幻', '星际文明', '古武机甲', '升级流', '争霸'],
    protagonist: '韩锋，流放矿星的退役机甲测试员，将失传的古武呼吸法与神经同步驾驶结合，驾驶老旧重甲从边缘星域打进银河议会，率领舰队对抗虫族与星际财阀。',
    intro: '银河纪元三千年，人类联邦在虫潮与财阀割据中摇摇欲坠。被发配到碎星带的韩锋，用古武桩功硬生生把神经同步率拉到禁忌的百分之百。当那台漆面斑驳的旧时代重甲跃出跃迁点，一刀劈开星际母舰护盾时，整个星海都记住了他的代号。',
    rating: 9.5,
    words: '198.6',
    length: '短篇',
    editor: '冻鳗高手',
    author: '柿子燃灯',
  },
  {
    id: 18,
    audience: 'female',
    title: '天灾倒计时：我囤满空间带全家躺赢',
    opening_title: '极寒前三十天',
    tags: ['幻想与快穿', '科幻空间', '天灾', '囤货', '末世求生'],
    protagonist: '阮梨，在极寒酸雨末世挣扎五年后重生归来的普通白领，手握可保鲜种植的祖传随身空间，距离天灾降临还有三十天，她果断辞职变卖家产，带全家开启极限囤货与安全屋改造。',
    intro: '极寒、暴雨、极热、虫灾接踵而至，上一世阮梨一家因为心软轻信极品亲戚，冻死在零下五十度的雪夜。重生回到天灾前一个月，她立刻激活十万平保鲜空间，清空批发市场、加固防弹门窗、装好太阳能暖气——这一世，谁来道德绑架都别想进她家门。',
    rating: 9.6,
    words: '104.2',
    length: '长篇',
    editor: '晓一',
    author: '柿子落叶',
  },
]

export const presetBooks: Book[] = catalogue.map((entry) => {
  const editor = editorByName.get(entry.editor)!
  const author = authorByName.get(entry.author)!
  const novel_info: NovelInfo = {
    title: entry.title,
    tags: entry.tags,
    summary: entry.intro,
    length: entry.length,
    protagonist: entry.protagonist,
    opening_title: entry.opening_title,
    author,
    editor,
  }
  return {
    id: entry.id,
    title: entry.title,
    author: author.name,
    genre: entry.tags[0],
    audience: entry.audience,
    protagonist: entry.protagonist,
    rating: entry.rating,
    words: entry.words,
    complete: false,
    avatar: author.avatar,
    intro: entry.intro,
    source: 'preset',
    chapters: [],
    novel_info,
    personas: { editor, author },
  }
})

export const getPresetBook = (id: number) => presetBooks[id - 1] ?? presetBooks[0]

export function ideaBook(seed: NovelSeed, i: number): Book {
  return {
    id: -1 - i, title: seed.title, intro: seed.summary, author: seed.author.name, avatar: seed.author.avatar,
    genre: seed.tags[0], source: 'idea', novel_info: seed, chapters: [], rating: 0, words: '0', complete: false,
  }
}

export const sameBook = (a: Book, b: Book) => a.novel_info?.custom || b.novel_info?.custom
  ? a.id === b.id : a.title === b.title && a.intro === b.intro

const searchKey = (text: string) => text.normalize('NFKC').toLowerCase().replace(/[《》\s]/g, '')
export const matches = (book: Book, input: string, genreLabel: string) => {
  const query = searchKey(input)
  return [book.title, book.author, book.genre, genreLabel, ...(book.novel_info?.tags ?? [])]
    .some((s) => searchKey(s).includes(query))
}
