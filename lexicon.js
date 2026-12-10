/**
 * EchoFrame — Offline Lexicon, Subtitle Parser (SRT/VTT/ASS),
 * Word-Level Timing Estimator & Contextual Vocabulary Extractor.
 * Pure client-side logic, zero AI / zero external API required.
 */

window.EchoFrameCore = (() => {
  // Basic high-frequency words excluded from automatic vocabulary extraction
  const STOP_WORDS = new Set([
    "a","an","the","and","or","but","if","then","else","when","while","where","why","how",
    "i","me","my","mine","myself","you","your","yours","yourself","he","him","his","himself",
    "she","her","hers","herself","it","its","itself","we","us","our","ours","ourselves",
    "they","them","their","theirs","themselves","this","that","these","those","who","whom",
    "whose","which","what","is","am","are","was","were","be","been","being","have","has",
    "had","having","do","does","did","doing","will","would","shall","should","can","could",
    "may","might","must","to","of","in","for","on","with","at","by","from","up","about",
    "into","over","after","under","between","out","against","during","without","before",
    "around","among","through","back","down","off","above","below","near","as","so","than",
    "too","very","just","only","also","even","still","yet","already","not","no","nor","yes",
    "all","any","both","each","few","more","most","other","some","such","own","same","much",
    "many","every","one","two","three","four","five","six","seven","eight","nine","ten",
    "first","second","third","last","next","new","old","good","better","best","bad","worse",
    "worst","big","small","large","little","long","short","high","low","great","right","left",
    "real","true","sure","able","here","there","now","today","always","never","often","again",
    "well","really","actually","maybe","almost","enough","quite","rather","pretty","away",
    "get","got","getting","go","going","went","gone","come","came","coming","make","made",
    "making","take","took","taken","taking","give","gave","given","say","said","saying",
    "tell","told","speak","spoke","talk","talking","know","knew","known","think","thought",
    "see","saw","seen","look","looking","want","wanted","need","needed","use","used","using",
    "find","found","try","tried","trying","work","working","worked","feel","felt","feeling",
    "keep","kept","let","put","seem","help","show","hear","heard","play","run","move","live",
    "believe","bring","happen","write","sit","stand","lose","pay","meet","include","continue",
    "set","learn","learning","learned","change","lead","understand","watch","watching","follow",
    "stop","create","read","reading","spend","grow","open","walk","win","offer","remember",
    "love","consider","appear","buy","wait","serve","die","send","expect","build","stay",
    "fall","cut","reach","kill","remain","people","person","time","year","way","day","thing",
    "man","woman","world","life","hand","part","child","eye","place","week","case","point",
    "company","number","group","problem","fact","lot","kind","sort","bit","word","words",
    "english","language","video","interview","question","answer","thank","thanks","welcome",
    "hello","hey","okay","ok","yeah","um","uh","well","like","just","because","since","until",
    "though","although","whether","however","therefore","mean","means","meant","start","started",
    "begin","began","end","call","called","ask","asked","turn","turned","leave","left","might",
    "don't","doesn't","didn't","won't","wouldn't","can't","couldn't","shouldn't","isn't",
    "aren't","wasn't","weren't","haven't","hasn't","hadn't","i'm","you're","we're","they're",
    "he's","she's","it's","that's","there's","what's","who's","i've","you've","we've","they've",
    "i'll","you'll","we'll","they'll","i'd","you'd","we'd","they'd","let's",
    "learners","learner","interviews","listening","listen","happens","creates","instead",
    "sentence","sentences","catching","speakers","speaker","dictionary","practice","stopping",
    "nothing","something","anything","everything","someone","everyone","somebody","nobody",
    "else's","else","different","important","possible","probably","usually","together",
    "another","morning","evening","tonight","minutes","seconds","hundred","thousand","million",
    "question","questions","answers","single","china","netflix","learns","makes","along","idea",
    "parts","test","game","same","product","products","called","think","other","about","whether"
  ]);

  // Curated offline English-Chinese dictionary (interview, podcast, tech, learning & B2-C2 terms)
  const OFFLINE_LEXICON = {
    distillation: { ipa: "/ˌdɪs.tɪˈleɪ.ʃən/", pos: "n.", meaning: "蒸馏；AI 模型蒸馏（利用大模型输出训练小模型）" },
    distill: { ipa: "/dɪˈstɪl/", pos: "v.", meaning: "蒸馏；提炼提取（模型能力或精华）" },
    related: { ipa: "/rɪˈleɪ.tɪd/", pos: "adj.", meaning: "相关的；有关联的" },
    race: { ipa: "/reɪs/", pos: "n.", meaning: "竞赛；赛跑（语境指 AI 行业竞争）" },
    steal: { ipa: "/stiːl/", pos: "v.", meaning: "偷窃；窃取（知识产权或成果）" },
    stealing: { ipa: "/ˈstiː.lɪŋ/", pos: "n./v.", meaning: "偷窃行为；剽窃" },
    strip: { ipa: "/strɪp/", pos: "v.", meaning: "拆解；剥离（strip down to 彻底拆解至……）" },
    raw: { ipa: "/rɔː/", pos: "adj.", meaning: "原始的；底层的（raw parts 原始零件）" },
    competition: { ipa: "/ˌkɑːm.pəˈtɪʃ.ən/", pos: "n.", meaning: "竞争；市场角逐" },
    fair: { ipa: "/fer/", pos: "adj.", meaning: "公平的；合理的（fair game 竞争中允许的合理目标）" },
    robbery: { ipa: "/ˈrɑː.bər.i/", pos: "n.", meaning: "抢劫；明目张胆的掠夺剽窃" },
    allowed: { ipa: "/əˈlaʊd/", pos: "adj.", meaning: "被允许的；有权做……（be allowed to）" },
    bones: { ipa: "/boʊnz/", pos: "n.", meaning: "骨架；核心结构（down to bones 拆到只剩骨头架子）" },
    prefer: { ipa: "/prɪˈfɜːr/", pos: "v.", meaning: "更希望；宁愿（prefer they didn't 不乐意他们这么做）" },
    benefit: { ipa: "/ˈben.ə.fɪt/", pos: "n.", meaning: "好处；红利优势" },
    cruising: { ipa: "/ˈkruː.zɪŋ/", pos: "v.", meaning: "轻松巡航；cruise along 悠哉前行、坐享其成" },
    cruise: { ipa: "/kruːz/", pos: "v.", meaning: "平稳巡航；毫不费力地推进" },
    frankly: { ipa: "/ˈfræŋ.kli/", pos: "adv.", meaning: "坦白说；说实话" },
    customer: { ipa: "/ˈkʌs.tə.mər/", pos: "n.", meaning: "客户；用户（know your customers 认清自己的客户）" },
    disable: { ipa: "/dɪsˈeɪ.bəl/", pos: "v.", meaning: "停用；禁用（某项服务或权限）" },
    service: { ipa: "/ˈsɜːr.vɪs/", pos: "n.", meaning: "服务；在线产品服务" },
    fairly: { ipa: "/ˈfer.li/", pos: "adv.", meaning: "相当；十分（fairly certain 相当肯定、敢打赌）" },
    certain: { ipa: "/ˈsɜːr.tən/", pos: "adj.", meaning: "确信的；肯定的" },
    solve: { ipa: "/sɑːlv/", pos: "v.", meaning: "解决（问题）" },
    access: { ipa: "/ˈæk.ses/", pos: "n.", meaning: "访问权限；使用权（give access 授予权限）" },
    illusion: { ipa: "/ɪˈluː.ʒən/", pos: "n.", meaning: "错觉；假象" },
    subtitles: { ipa: "/ˈsʌb.taɪ.təlz/", pos: "n.", meaning: "字幕" },
    tricky: { ipa: "/ˈtrɪk.i/", pos: "adj.", meaning: "棘手的；微妙难捉摸的" },
    unfamiliar: { ipa: "/ˌʌn.fəˈmɪl.jər/", pos: "adj.", meaning: "不熟悉的；陌生的" },
    definition: { ipa: "/ˌdef.əˈnɪʃ.ən/", pos: "n.", meaning: "释义；定义" },
    immersion: { ipa: "/ɪˈmɜːr.ʒən/", pos: "n.", meaning: "沉浸；沉浸式体验" },
    nuance: { ipa: "/ˈnjuː.ɑːns/", pos: "n.", meaning: "细微差别；微妙之处" },
    articulation: { ipa: "/ɑːrˌtɪk.jəˈleɪ.ʃən/", pos: "n.", meaning: "清晰发音；咬字表达" },
    articulate: { ipa: "/ɑːrˈtɪk.jə.leɪt/", pos: "v./adj.", meaning: "清晰地表达；口齿清楚的" },
    cadence: { ipa: "/ˈkeɪ.dəns/", pos: "n.", meaning: "语调起伏；节奏韵律" },
    subconscious: { ipa: "/ˌsʌbˈkɑːn.ʃəs/", pos: "adj.", meaning: "潜意识的；下意识的" },
    fluency: { ipa: "/ˈfluː.ən.si/", pos: "n.", meaning: "流利度；流畅" },
    hesitation: { ipa: "/ˌhez.ɪˈteɪ.ʃən/", pos: "n.", meaning: "停顿；犹豫" },
    intonation: { ipa: "/ˌɪn.təˈneɪ.ʃən/", pos: "n.", meaning: "语调；声调变化" },
    authentic: { ipa: "/ɔːˈθen.tɪk/", pos: "adj.", meaning: "地道的；真实的" },
    comprehension: { ipa: "/ˌkɑːm.prɪˈhen.ʃən/", pos: "n.", meaning: "理解力；听读理解" },
    friction: { ipa: "/ˈfrɪk.ʃən/", pos: "n.", meaning: "阻力；摩擦" },
    retention: { ipa: "/rɪˈten.ʃən/", pos: "n.", meaning: "记忆保持；留存率" },
    deliberate: { ipa: "/dɪˈlɪb.ər.ət/", pos: "adj.", meaning: "刻意的；有意识的" },
    spontaneous: { ipa: "/spɑːnˈteɪ.ni.əs/", pos: "adj.", meaning: "自发的；脱口而出的" },
    resonance: { ipa: "/ˈrez.ə.nəns/", pos: "n.", meaning: "共鸣；回响" },
    breakthrough: { ipa: "/ˈbreɪk.θruː/", pos: "n.", meaning: "突破；重大进展" },
    plateau: { ipa: "/plæˈtoʊ/", pos: "n.", meaning: "平台期；瓶颈期" },
    contextual: { ipa: "/kənˈtek.stʃu.əl/", pos: "adj.", meaning: "语境的；上下文相关的" },
    effortless: { ipa: "/ˈef.ərt.ləs/", pos: "adj.", meaning: "毫不费力的；轻松自如的" },
    assimilate: { ipa: "/əˈsɪm.ə.leɪt/", pos: "v.", meaning: "吸收内化；融会贯通" },
    cognitive: { ipa: "/ˈkɑːɡ.nə.tɪv/", pos: "adj.", meaning: "认知的；思维的" },
    idiom: { ipa: "/ˈɪd.i.əm/", pos: "n.", meaning: "习语；地道表达" },
    momentum: { ipa: "/moʊˈmen.təm/", pos: "n.", meaning: "势头；推进力" },
    revisit: { ipa: "/ˌriːˈvɪz.ɪt/", pos: "v.", meaning: "重温；再次回顾" },
    rhythm: { ipa: "/ˈrɪð.əm/", pos: "n.", meaning: "节奏；律动" },
    isolating: { ipa: "/ˈaɪ.sə.leɪ.tɪŋ/", pos: "v.", meaning: "单独拆解；隔离提取" },
    isolate: { ipa: "/ˈaɪ.sə.leɪt/", pos: "v.", meaning: "单独拆解；隔离" },
    anchor: { ipa: "/ˈæŋ.kər/", pos: "v./n.", meaning: "锚定；固定关联" },
    passive: { ipa: "/ˈpæs.ɪv/", pos: "adj.", meaning: "被动的；消极的" },
    active: { ipa: "/ˈæk.tɪv/", pos: "adj.", meaning: "主动的；积极参与的" },
    transcript: { ipa: "/ˈtræn.skrɪpt/", pos: "n.", meaning: "文字稿；逐字稿" },
    crutch: { ipa: "/krʌtʃ/", pos: "n.", meaning: "拐杖；过度依赖物" },
    subtle: { ipa: "/ˈsʌt.əl/", pos: "adj.", meaning: "微妙的；不易察觉的" },
    syllable: { ipa: "/ˈsɪl.ə.bəl/", pos: "n.", meaning: "音节" },
    accent: { ipa: "/ˈæk.sent/", pos: "n.", meaning: "口音；重音" },
    context: { ipa: "/ˈkɑːn.tekst/", pos: "n.", meaning: "语境；上下文" },
    conversation: { ipa: "/ˌkɑːn.vərˈseɪ.ʃən/", pos: "n.", meaning: "对话；交谈" },
    vocabulary: { ipa: "/voʊˈkæb.jə.ler.i/", pos: "n.", meaning: "词汇量；词汇" },
    perspective: { ipa: "/pərˈspek.tɪv/", pos: "n.", meaning: "视角；观点" },
    strategy: { ipa: "/ˈstræt.ə.dʒi/", pos: "n.", meaning: "策略；方法" },
    curiosity: { ipa: "/ˌkjʊr.iˈɑː.sə.ti/", pos: "n.", meaning: "好奇心" },
    instinct: { ipa: "/ˈɪn.stɪŋkt/", pos: "n.", meaning: "直觉；本能" },
    overwhelm: { ipa: "/ˌoʊ.vərˈwelm/", pos: "v.", meaning: "压垮；使不知所措" },
    overwhelming: { ipa: "/ˌoʊ.vərˈwel.mɪŋ/", pos: "adj.", meaning: "压倒性的；令人招架不住的" },
    fundamental: { ipa: "/ˌfʌn.dəˈmen.təl/", pos: "adj.", meaning: "根本的；基础的" },
    transform: { ipa: "/trænsˈfɔːrm/", pos: "v.", meaning: "彻底改变；转化" },
    consistent: { ipa: "/kənˈsɪs.tənt/", pos: "adj.", meaning: "持续一致的；稳定的" },
    consistency: { ipa: "/kənˈsɪs.tən.si/", pos: "n.", meaning: "连贯性；坚持" },
    resilience: { ipa: "/rɪˈzɪl.jəns/", pos: "n.", meaning: "韧性；恢复力" },
    clarity: { ipa: "/ˈkler.ə.ti/", pos: "n.", meaning: "清晰度；明晰" },
    precision: { ipa: "/prɪˈsɪʒ.ən/", pos: "n.", meaning: "精确；精准" },
    empathy: { ipa: "/ˈem.pə.θi/", pos: "n.", meaning: "共情；同理心" },
    narrative: { ipa: "/ˈner.ə.tɪv/", pos: "n.", meaning: "叙事；故事脉络" },
    metaphor: { ipa: "/ˈmet.ə.fɔːr/", pos: "n.", meaning: "隐喻；比喻" },
    paradigm: { ipa: "/ˈper.ə.daɪm/", pos: "n.", meaning: "范式；典范" },
    hypothesis: { ipa: "/haɪˈpɑː.θə.sɪs/", pos: "n.", meaning: "假设；假说" },
    synthesize: { ipa: "/ˈsɪn.θə.saɪz/", pos: "v.", meaning: "综合；整合提炼" },
    ambiguous: { ipa: "/æmˈbɪɡ.ju.əs/", pos: "adj.", meaning: "模棱两可的；含糊的" },
    eloquent: { ipa: "/ˈel.ə.kwənt/", pos: "adj.", meaning: "雄辩的；有表现力的" },
    profound: { ipa: "/prəˈfaʊnd/", pos: "adj.", meaning: "深刻的；深远的" },
    inevitable: { ipa: "/ɪnˈev.ɪ.tə.bəl/", pos: "adj.", meaning: "不可避免的" },
    intricate: { ipa: "/ˈɪn.trɪ.kət/", pos: "adj.", meaning: "错综复杂的；精细的" },
    tangible: { ipa: "/ˈtæn.dʒə.bəl/", pos: "adj.", meaning: "切实的；可感知的" },
    catalyst: { ipa: "/ˈkæt.əl.ɪst/", pos: "n.", meaning: "催化剂；促成因素" },
    threshold: { ipa: "/ˈθreʃ.hoʊld/", pos: "n.", meaning: "门槛；临界点" },
    phenomenon: { ipa: "/fəˈnɑː.mə.nɑːn/", pos: "n.", meaning: "现象" },
    trajectory: { ipa: "/trəˈdʒek.tər.i/", pos: "n.", meaning: "轨迹；发展路径" },
    serendipity: { ipa: "/ˌser.ənˈdɪp.ə.ti/", pos: "n.", meaning: "机缘巧合；意外之喜" },
    pragmatic: { ipa: "/præɡˈmæt.ɪk/", pos: "adj.", meaning: "务实的；讲求实效的" },
    versatile: { ipa: "/ˈvɜːr.sə.təl/", pos: "adj.", meaning: "多才多艺的；多用途的" },
    sustainable: { ipa: "/səˈsteɪ.nə.bəl/", pos: "adj.", meaning: "可持续的" },
    collaborate: { ipa: "/kəˈlæb.ə.reɪt/", pos: "v.", meaning: "协作；合作" },
    iterate: { ipa: "/ˈɪt.ə.reɪt/", pos: "v.", meaning: "迭代；反复优化" },
    feedback: { ipa: "/ˈfiːd.bæk/", pos: "n.", meaning: "反馈" },
    habit: { ipa: "/ˈhæb.ɪt/", pos: "n.", meaning: "习惯" },
    routine: { ipa: "/ruːˈtiːn/", pos: "n.", meaning: "日常惯例；固定流程" },
    exposure: { ipa: "/ɪkˈspoʊ.ʒər/", pos: "n.", meaning: "接触；暴露（于语言环境）" },
    pattern: { ipa: "/ˈpæt.ərn/", pos: "n.", meaning: "模式；规律" },
    signal: { ipa: "/ˈsɪɡ.nəl/", pos: "n.", meaning: "信号；提示" },
    decode: { ipa: "/diːˈkoʊd/", pos: "v.", meaning: "解码；听懂辨析" },
    absorb: { ipa: "/əbˈzɔːrb/", pos: "v.", meaning: "吸收；领会" },
    mimic: { ipa: "/ˈmɪm.ɪk/", pos: "v.", meaning: "模仿（语音语调）" },
    shadowing: { ipa: "/ˈʃæd.oʊ.ɪŋ/", pos: "n.", meaning: "影子跟读法" },
    phrase: { ipa: "/freɪz/", pos: "n.", meaning: "短语；词组" },
    expression: { ipa: "/ɪkˈspreʃ.ən/", pos: "n.", meaning: "表达方式；措辞" },
    pronunciation: { ipa: "/prəˌnʌn.siˈeɪ.ʃən/", pos: "n.", meaning: "发音" },
    emphasis: { ipa: "/ˈem.fə.sɪs/", pos: "n.", meaning: "强调；重读" },
    natural: { ipa: "/ˈnætʃ.ər.əl/", pos: "adj.", meaning: "自然的；顺畅的" },
    dialogue: { ipa: "/ˈdaɪ.ə.lɑːɡ/", pos: "n.", meaning: "对话；对白" },
    fascinating: { ipa: "/ˈfæs.ə.neɪ.tɪŋ/", pos: "adj.", meaning: "迷人的；引人入胜的" },
    remarkable: { ipa: "/rɪˈmɑːr.kə.bəl/", pos: "adj.", meaning: "非凡的；引人注目的" },
    dramatically: { ipa: "/drəˈmæt.ɪ.kəl.i/", pos: "adv.", meaning: "显著地；大幅度地" },
    gradually: { ipa: "/ˈɡrædʒ.u.ə.li/", pos: "adv.", meaning: "逐渐地；循序渐进地" },
    instantly: { ipa: "/ˈɪn.stənt.li/", pos: "adv.", meaning: "立刻；瞬间" },
    precisely: { ipa: "/prɪˈsaɪs.li/", pos: "adv.", meaning: "精确地；恰好" },
    reinforce: { ipa: "/ˌriː.ɪnˈfɔːrs/", pos: "v.", meaning: "强化；巩固" },
    internalize: { ipa: "/ɪnˈtɜːr.nəl.aɪz/", pos: "v.", meaning: "内化；融为自身能力" },
    distinguish: { ipa: "/dɪˈstɪŋ.ɡwɪʃ/", pos: "v.", meaning: "区分；辨别" },
    perceive: { ipa: "/pərˈsiːv/", pos: "v.", meaning: "感知；察觉" },
    anticipate: { ipa: "/ænˈtɪs.ə.peɪt/", pos: "v.", meaning: "预判；预期" },
    engage: { ipa: "/ɪnˈɡeɪdʒ/", pos: "v.", meaning: "投入；参与互动" },
    distraction: { ipa: "/dɪˈstræk.ʃən/", pos: "n.", meaning: "干扰；分心的事物" },
    discipline: { ipa: "/ˈdɪs.ə.plɪn/", pos: "n.", meaning: "自律；训练体系" },
    curate: { ipa: "/kjʊˈreɪt/", pos: "v.", meaning: "精选；整理编排" },
    benchmark: { ipa: "/ˈbentʃ.mɑːrk/", pos: "n.", meaning: "基准；衡量标准" },
    leverage: { ipa: "/ˈlev.ər.ɪdʒ/", pos: "v./n.", meaning: "善用；杠杆优势" },
    insight: { ipa: "/ˈɪn.saɪt/", pos: "n.", meaning: "洞察；深刻见解" },
    obstacle: { ipa: "/ˈɑːb.stə.kəl/", pos: "n.", meaning: "障碍；困难" },
    confidence: { ipa: "/ˈkɑːn.fɪ.dəns/", pos: "n.", meaning: "信心；自信" },
    experiment: { ipa: "/ɪkˈsper.ə.mənt/", pos: "n./v.", meaning: "实验；尝试" },
    discover: { ipa: "/dɪˈskʌv.ər/", pos: "v.", meaning: "发现；发掘" },
    memory: { ipa: "/ˈmem.ər.i/", pos: "n.", meaning: "记忆；记忆力" },
    attention: { ipa: "/əˈten.ʃən/", pos: "n.", meaning: "注意力；专注" },
    focus: { ipa: "/ˈfoʊ.kəs/", pos: "n./v.", meaning: "专注；聚焦" },
    challenge: { ipa: "/ˈtʃæl.ɪndʒ/", pos: "n./v.", meaning: "挑战" }
  };

  // Lazy-parsed 30,000-word offline ECDICT core dictionary + 26,372 inflection lemma map
  let coreDictMap = null;
  let coreLemmaMap = null;

  function ensureCoreDictLoaded() {
    if (coreDictMap !== null) return;
    coreDictMap = new Map();
    coreLemmaMap = new Map();

    const rawDict = typeof window !== "undefined" ? window.ECHOFRAME_DICT_RAW : "";
    if (rawDict && typeof rawDict === "string") {
      const lines = rawDict.split("\n");
      for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        if (!line) continue;
        const p1 = line.indexOf("\t");
        if (p1 === -1) continue;
        const p2 = line.indexOf("\t", p1 + 1);
        const p3 = p2 === -1 ? -1 : line.indexOf("\t", p2 + 1);
        const word = line.slice(0, p1);
        const ipaRaw = p2 === -1 ? "" : line.slice(p1 + 1, p2);
        const meaning = p2 === -1 ? "" : (p3 === -1 ? line.slice(p2 + 1) : line.slice(p2 + 1, p3));
        const tag = p3 === -1 ? "" : line.slice(p3 + 1);
        coreDictMap.set(word, { ipaRaw, meaning, tag });
      }
    }

    const rawLemma = typeof window !== "undefined" ? window.ECHOFRAME_LEMMA_RAW : "";
    if (rawLemma && typeof rawLemma === "string") {
      const lines = rawLemma.split("\n");
      for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        const tab = line.indexOf("\t");
        if (tab > 0) {
          coreLemmaMap.set(line.slice(0, tab), line.slice(tab + 1));
        }
      }
    }
  }

  function formatCoreDictEntry(lemma, rawEntry) {
    const ipa = rawEntry.ipaRaw ? `/${rawEntry.ipaRaw}/` : "";
    const posMatch = rawEntry.meaning.match(/^([a-z]{1,4}\.)\s*/);
    const pos = posMatch ? posMatch[1] : "";
    return {
      lemma,
      ipa,
      pos,
      meaning: rawEntry.meaning,
      tag: rawEntry.tag || "",
      inDict: true
    };
  }

  function lookupExactDict(word) {
    if (OFFLINE_LEXICON[word]) {
      const base = OFFLINE_LEXICON[word];
      const coreExtra = coreDictMap ? coreDictMap.get(word) : null;
      return {
        lemma: word,
        ...base,
        tag: (coreExtra && coreExtra.tag) || "",
        inDict: true
      };
    }
    if (coreDictMap && coreDictMap.has(word)) {
      return formatCoreDictEntry(word, coreDictMap.get(word));
    }
    return null;
  }

  function normalizeWord(raw) {
    return raw.toLowerCase().replace(/^[^a-z]+|[^a-z'-]+$/gi, "");
  }

  function lookupLexicon(rawWord, customNotes = {}, onlineCache = {}) {
    ensureCoreDictLoaded();
    const clean = normalizeWord(rawWord);
    if (!clean) return null;

    const exactOrLemma = () => {
      const direct = lookupExactDict(clean);
      if (direct) return direct;

      if (coreLemmaMap && coreLemmaMap.has(clean)) {
        const lem = coreLemmaMap.get(clean);
        const hit = lookupExactDict(lem);
        if (hit) return hit;
      }

      // Deterministic English inflection suffix fallback
      const candidates = [];
      if (clean.endsWith("ies") && clean.length > 4) candidates.push(clean.slice(0, -3) + "y");
      if (clean.endsWith("es") && clean.length > 4) candidates.push(clean.slice(0, -2));
      if (clean.endsWith("s") && clean.length > 3) candidates.push(clean.slice(0, -1));
      if (clean.endsWith("ing") && clean.length > 5) {
        candidates.push(clean.slice(0, -3));
        candidates.push(clean.slice(0, -3) + "e");
        if (clean.length > 6 && clean[clean.length - 4] === clean[clean.length - 5]) {
          candidates.push(clean.slice(0, -4));
        }
      }
      if (clean.endsWith("ed") && clean.length > 4) {
        candidates.push(clean.slice(0, -2));
        candidates.push(clean.slice(0, -1));
        if (clean.length > 5 && clean[clean.length - 3] === clean[clean.length - 4]) {
          candidates.push(clean.slice(0, -3));
        }
      }
      if (clean.endsWith("ly") && clean.length > 4) candidates.push(clean.slice(0, -2));

      for (const c of candidates) {
        const hit = lookupExactDict(c);
        if (hit) return hit;
      }
      return null;
    };

    const baseHit = exactOrLemma();
    const resolvedKey = baseHit ? baseHit.lemma : clean;
    const custom = customNotes[resolvedKey] || customNotes[clean];
    const cachedOnline = onlineCache[resolvedKey] || onlineCache[clean];
    if (custom) {
      return {
        lemma: resolvedKey,
        ipa: custom.ipa || (baseHit && baseHit.ipa) || (cachedOnline && cachedOnline.ipa) || "",
        pos: custom.pos || (baseHit && baseHit.pos) || (cachedOnline && cachedOnline.pos) || "note",
        meaning: custom.meaning || (baseHit && baseHit.meaning) || (cachedOnline && cachedOnline.meaning) || "",
        tag: (baseHit && baseHit.tag) || "",
        source: (cachedOnline && cachedOnline.source) || "",
        isCustom: true,
        inDict: true
      };
    }

    if (baseHit) {
      if (!baseHit.ipa && cachedOnline && cachedOnline.ipa) {
        return { ...baseHit, ipa: cachedOnline.ipa };
      }
      return baseHit;
    }

    if (cachedOnline && cachedOnline.meaning) {
      return {
        lemma: clean,
        ipa: cachedOnline.ipa || "",
        pos: cachedOnline.pos || "",
        meaning: cachedOnline.meaning,
        tag: "",
        source: cachedOnline.source || "在线词典",
        isOnlineCache: true,
        inDict: true
      };
    }

    return null;
  }

  /**
   * Format seconds to mm:ss or mm:ss.d
   */
  function formatTime(sec, showTenths = false) {
    if (!Number.isFinite(sec) || sec < 0) sec = 0;
    const mins = Math.floor(sec / 60);
    const secs = Math.floor(sec % 60);
    const tenths = Math.floor((sec % 1) * 10);
    const base = `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
    return showTenths ? `${base}.${tenths}` : base;
  }

  /**
   * Parse timestamp string like 00:01:23,450 or 01:23.450 or 0:01:23.45
   */
  function parseTimestamp(str) {
    const cleaned = str.trim().replace(",", ".");
    const parts = cleaned.split(":").map(Number);
    if (parts.length === 3) {
      return parts[0] * 3600 + parts[1] * 60 + parts[2];
    }
    if (parts.length === 2) {
      return parts[0] * 60 + parts[1];
    }
    return Number(cleaned) || 0;
  }

  /**
   * Tokenize an English sentence into display tokens (word + trailing punctuation)
   * and estimate word-level timestamps proportionally if explicit timings are absent.
   */
  function computeWordTimings(enText, start, end, explicitWords = null) {
    if (!enText || !enText.trim()) return [];
    const rawParts = enText.trim().split(/\s+/);

    if (Array.isArray(explicitWords) && explicitWords.length === rawParts.length) {
      return rawParts.map((text, idx) => ({
        index: idx,
        text,
        clean: normalizeWord(text),
        start: explicitWords[idx].start,
        end: explicitWords[idx].end
      }));
    }

    const duration = Math.max(0.25, end - start);
    const weights = rawParts.map((token) => {
      const letters = token.replace(/[^a-zA-Z]/g, "").length;
      let pause = 0;
      if (/[,;:]$/.test(token)) pause = 1.6;
      else if (/[.!?]$/.test(token)) pause = 2.4;
      else if (/[-—]$/.test(token)) pause = 1.2;
      return Math.max(2.2, letters * 1.05) + pause;
    });

    const totalWeight = weights.reduce((a, b) => a + b, 0) || 1;
    let cursor = start;

    return rawParts.map((text, idx) => {
      const span = (weights[idx] / totalWeight) * duration;
      const wStart = cursor;
      const wEnd = idx === rawParts.length - 1 ? end : cursor + span;
      cursor = wEnd;
      return {
        index: idx,
        text,
        clean: normalizeWord(text),
        start: Number(wStart.toFixed(3)),
        end: Number(wEnd.toFixed(3))
      };
    });
  }

  function hasCJK(text) {
    return /[\u3400-\u9fff\u3040-\u30ff]/.test(text);
  }

  function stripMarkup(text) {
    return text
      .replace(/\{\\[^}]*\}/g, "") // ASS override tags
      .replace(/<\/?[^>]+(>|$)/g, "") // HTML/VTT tags
      .trim();
  }

  function splitBilingualLines(rawLines) {
    const cleaned = rawLines.map(stripMarkup).filter(Boolean);
    if (cleaned.length === 0) return { en: "", zh: "" };
    if (cleaned.length === 1) {
      const line = cleaned[0];
      // Check if a single line contains both English and Chinese separated by | or / or double space
      if (hasCJK(line) && /[a-zA-Z]{2,}/.test(line)) {
        const idx = line.search(/[\u3400-\u9fff]/);
        if (idx > 0) {
          return { en: line.slice(0, idx).trim(), zh: line.slice(idx).trim() };
        }
      }
      return hasCJK(line) ? { en: "", zh: line } : { en: line, zh: "" };
    }

    const enLines = [];
    const zhLines = [];
    for (const line of cleaned) {
      if (hasCJK(line)) zhLines.push(line);
      else enLines.push(line);
    }

    // If all lines are English (e.g., 2-line EN subtitle), keep all in en
    if (enLines.length === 0) return { en: "", zh: zhLines.join(" ") };
    return { en: enLines.join(" "), zh: zhLines.join(" ") };
  }

  /**
   * Parse SRT, WebVTT, or ASS/SSA subtitle text into normalized cue objects.
   */
  function parseSubtitles(rawText) {
    if (!rawText) return [];
    const text = rawText.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n").replace(/\r/g, "\n");

    // Detect ASS/SSA format
    if (/^\[Script Info\]/im.test(text) || /^Dialogue:/m.test(text)) {
      return parseASS(text);
    }

    const blocks = text.split(/\n{2,}/);
    const cues = [];

    for (const block of blocks) {
      const lines = block.split("\n").map((l) => l.trim()).filter(Boolean);
      if (!lines.length) continue;
      if (lines[0].startsWith("WEBVTT") || lines[0].startsWith("NOTE") || lines[0].startsWith("STYLE")) {
        continue;
      }

      const timeLineIdx = lines.findIndex((l) => l.includes("-->"));
      if (timeLineIdx === -1) continue;

      const timeMatch = lines[timeLineIdx].match(
        /(\d{1,2}:\d{2}(?::\d{2})?[.,]\d{1,3})\s*-->\s*(\d{1,2}:\d{2}(?::\d{2})?[.,]\d{1,3})/
      );
      if (!timeMatch) continue;

      const start = parseTimestamp(timeMatch[1]);
      const end = parseTimestamp(timeMatch[2]);
      const bodyLines = lines.slice(timeLineIdx + 1);
      const { en, zh } = splitBilingualLines(bodyLines);

      if (!en && !zh) continue;

      // Optional speaker detection like "Maya: Welcome back..."
      let speaker = "";
      let cleanEn = en;
      const speakerMatch = en.match(/^([A-Z][a-zA-Z.\s]{1,18}):\s+(.+)$/);
      if (speakerMatch) {
        speaker = speakerMatch[1].trim();
        cleanEn = speakerMatch[2].trim();
      }

      const id = cues.length;
      cues.push({
        id,
        start,
        end: Math.max(end, start + 0.3),
        speaker,
        en: cleanEn,
        zh,
        words: computeWordTimings(cleanEn, start, Math.max(end, start + 0.3))
      });
    }

    return cues.sort((a, b) => a.start - b.start).map((c, i) => ({ ...c, id: i }));
  }

  function parseASS(text) {
    const lines = text.split("\n");
    const cues = [];
    for (const line of lines) {
      if (!line.startsWith("Dialogue:")) continue;
      const rest = line.slice("Dialogue:".length).trim();
      const parts = rest.split(",");
      if (parts.length < 10) continue;
      const start = parseTimestamp(parts[1]);
      const end = parseTimestamp(parts[2]);
      const speaker = parts[4] ? parts[4].trim() : "";
      const content = parts.slice(9).join(",").replace(/\\N|\\n/g, "\n");
      const { en, zh } = splitBilingualLines(content.split("\n"));
      if (!en && !zh) continue;
      cues.push({
        id: cues.length,
        start,
        end: Math.max(end, start + 0.3),
        speaker,
        en,
        zh,
        words: computeWordTimings(en, start, Math.max(end, start + 0.3))
      });
    }
    return cues.sort((a, b) => a.start - b.start).map((c, i) => ({ ...c, id: i }));
  }

  /**
   * Merge two separate subtitle tracks (English primary + Chinese secondary) by timestamp overlap.
   */
  function mergeBilingualCues(enCues, zhCues) {
    if (!zhCues || !zhCues.length) return enCues;
    return enCues.map((cue) => {
      let bestMatch = null;
      let bestOverlap = 0;
      for (const z of zhCues) {
        const overlap = Math.min(cue.end, z.end) - Math.max(cue.start, z.start);
        if (overlap > bestOverlap) {
          bestOverlap = overlap;
          bestMatch = z;
        }
      }
      if (!bestMatch) {
        // Fallback to closest midpoint within 1.5s
        const mid = (cue.start + cue.end) / 2;
        for (const z of zhCues) {
          const zMid = (z.start + z.end) / 2;
          if (Math.abs(mid - zMid) < 1.5) {
            bestMatch = z;
            break;
          }
        }
      }
      return {
        ...cue,
        zh: bestMatch ? (bestMatch.zh || bestMatch.en) : cue.zh
      };
    });
  }

  const VOCAB_LEVELS = [
    { id: "all", label: "全部生词（初学）", shortLabel: "全部生词", maxHiddenTier: 0 },
    { id: "zk", label: "初中以上（过滤中考词）", shortLabel: "初中以上", maxHiddenTier: 1 },
    { id: "gk", label: "高中以上（过滤中高考词）", shortLabel: "高中以上", maxHiddenTier: 2 },
    { id: "cet4", label: "四级以上（过滤四级及以下）", shortLabel: "四级以上", maxHiddenTier: 3 },
    { id: "cet6", label: "六级/考研以上（留托福雅思+）", shortLabel: "六级以上", maxHiddenTier: 4 },
    { id: "ielts", label: "托福雅思以上（仅留GRE/专业词）", shortLabel: "雅思以上", maxHiddenTier: 5 }
  ];

  const LEVEL_THRESHOLD_MAP = new Map(VOCAB_LEVELS.map((l) => [l.id, l.maxHiddenTier]));

  /**
   * Compute a word's easiest/lowest exam tier from its ECDICT tag string.
   * 1=zk(中考), 2=gk(高考), 3=cet4(四级), 4=cet6/ky(六级/考研), 5=toefl/ielts(托福/雅思), 6=gre/高阶专业词
   */
  function getWordMinTier(tag) {
    if (!tag) return 6;
    const parts = String(tag).trim().split(/\s+/);
    let minTier = 6;
    for (let i = 0; i < parts.length; i++) {
      const t = parts[i];
      if (t === "zk") return 1;
      if (t === "gk" && minTier > 2) minTier = 2;
      else if (t === "cet4" && minTier > 3) minTier = 3;
      else if ((t === "cet6" || t === "ky") && minTier > 4) minTier = 4;
      else if ((t === "toefl" || t === "ielts") && minTier > 5) minTier = 5;
    }
    return minTier;
  }

  function getEffectiveWordMinTier(clean, dictHit) {
    ensureCoreDictLoaded();
    let best = getWordMinTier(dictHit ? dictHit.tag : "");
    if (best <= 1) return 1;

    const considerWord = (w) => {
      if (!w || !coreDictMap) return;
      const entry = coreDictMap.get(w);
      if (entry && entry.tag) {
        const t = getWordMinTier(entry.tag);
        if (t < best) best = t;
      }
    };

    if (dictHit && dictHit.lemma && dictHit.lemma !== clean) {
      considerWord(dictHit.lemma);
    }
    if (coreLemmaMap && coreLemmaMap.has(clean)) {
      considerWord(coreLemmaMap.get(clean));
    }
    // Check base stems for inflected standalone entries (e.g. stealing->steal, allowed->allow, bones->bone, frankly->frank)
    if (clean.endsWith("ies") && clean.length > 4) considerWord(clean.slice(0, -3) + "y");
    if (clean.endsWith("es") && clean.length > 4) considerWord(clean.slice(0, -2));
    if (clean.endsWith("s") && clean.length > 3) considerWord(clean.slice(0, -1));
    if (clean.endsWith("ing") && clean.length > 5) {
      considerWord(clean.slice(0, -3));
      considerWord(clean.slice(0, -3) + "e");
      if (clean.length > 6 && clean[clean.length - 4] === clean[clean.length - 5]) {
        considerWord(clean.slice(0, -4));
      }
    }
    if (clean.endsWith("ed") && clean.length > 4) {
      considerWord(clean.slice(0, -2));
      considerWord(clean.slice(0, -1));
      if (clean.length > 5 && clean[clean.length - 3] === clean[clean.length - 4]) {
        considerWord(clean.slice(0, -3));
      }
    }
    if (clean.endsWith("ly") && clean.length > 4) considerWord(clean.slice(0, -2));

    return best;
  }

  function isWordFilteredByLevel(tag, levelId = "all", clean = "", dictHit = null) {
    const threshold = LEVEL_THRESHOLD_MAP.get(levelId) || 0;
    if (threshold <= 0) return false;
    const tier = clean ? getEffectiveWordMinTier(clean, dictHit || { tag }) : getWordMinTier(tag);
    return tier <= threshold;
  }

  /**
   * Extract contextual vocabulary list from cues using local offline lexicon,
   * user proficiency level filter, and knownWordsSet (熟词本). Zero AI required.
   */
  function extractVocabulary(
    cues,
    customNotes = {},
    savedWordsSet = new Set(),
    knownWordsSet = new Set(),
    vocabLevel = "all",
    onlineCache = {}
  ) {
    const entries = new Map();

    cues.forEach((cue, cueIndex) => {
      (cue.words || []).forEach((w) => {
        const clean = w.clean;
        if (!clean || clean.length < 3) return;
        if (STOP_WORDS.has(clean)) return;
        if (knownWordsSet.has(clean)) return;

        const dictHit = lookupLexicon(clean, customNotes, onlineCache);
        const key = dictHit ? dictHit.lemma : clean;
        if (knownWordsSet.has(key)) return;

        const isSaved = savedWordsSet.has(key) || savedWordsSet.has(clean);
        const hasCustomNote = Boolean(customNotes[key] || customNotes[clean]);
        // Include if in offline lexicon, saved by user, or a notable 7+ letter word
        const isNotableUnknown = !dictHit && clean.length >= 7 && !/^[A-Z]/.test(w.text);

        if (!dictHit && !isSaved && !isNotableUnknown) return;

        // Filter out simpler words below the user's selected English level (never hide explicitly saved/noted words)
        if (!isSaved && !hasCustomNote && dictHit && isWordFilteredByLevel(dictHit.tag, vocabLevel, clean, dictHit)) {
          return;
        }

        const occurrence = {
          cueId: cueIndex,
          wordIndex: w.index,
          surface: w.text.replace(/^[^a-zA-Z]+|[^a-zA-Z'-]+$/g, ""),
          time: w.start,
          enSentence: cue.en,
          zhSentence: cue.zh
        };

        if (!entries.has(key)) {
          entries.set(key, {
            key,
            word: key,
            surface: occurrence.surface || key,
            ipa: dictHit ? dictHit.ipa : "",
            pos: dictHit ? dictHit.pos : "vocab",
            meaning: dictHit ? dictHit.meaning : "",
            tag: dictHit ? (dictHit.tag || "") : "",
            source: dictHit ? (dictHit.source || "") : "",
            inDict: Boolean(dictHit && dictHit.meaning),
            occurrences: [occurrence],
            cueIds: new Set([cueIndex]),
            firstTime: w.start
          });
        } else {
          const item = entries.get(key);
          item.occurrences.push(occurrence);
          item.cueIds.add(cueIndex);
        }
      });
    });

    return Array.from(entries.values())
      .map((item) => ({
        ...item,
        cueIds: Array.from(item.cueIds)
      }))
      .sort((a, b) => a.firstTime - b.firstTime);
  }

  return {
    STOP_WORDS,
    OFFLINE_LEXICON,
    VOCAB_LEVELS,
    normalizeWord,
    lookupLexicon,
    getWordMinTier,
    isWordFilteredByLevel,
    formatTime,
    parseTimestamp,
    computeWordTimings,
    parseSubtitles,
    mergeBilingualCues,
    extractVocabulary
  };
})();
