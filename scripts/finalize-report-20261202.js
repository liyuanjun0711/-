const fs = require("fs");
const vm = require("vm");

const reportPath = "report-data.js";
const snapshot = JSON.parse(fs.readFileSync("scripts/market-snapshot-20261202.json", "utf8"));
const indexes = JSON.parse(fs.readFileSync("scripts/index-snapshot-20261202.json", "utf8"));
const longbridge = JSON.parse(fs.readFileSync("scripts/longbridge-snapshot-20261202.json", "utf8"));
const context = { window: {} };
vm.createContext(context);
vm.runInContext(fs.readFileSync(reportPath, "utf8"), context);
const data = context.window.MARKET_BRIEFING_DATA;

const round = (value, digits = 2) => Number(Number(value).toFixed(digits));
const pct = (last, previous) => (Number(last) / Number(previous) - 1) * 100;
const money = (price, lots) => round(Number(price) * 100 * lots, 2);
const feeRatio = (amount, fee = 5) => round(fee / amount * 100, 2);
const signed = (value) => `${value > 0 ? "+" : ""}${Number(value).toFixed(2)}%`;

if (snapshot.expectedDate !== "2026-12-02" || snapshot.quotes.length !== 13) throw new Error("12/02 snapshot incomplete");
if (!snapshot.quotes.every((row) => row.tieOut && row.consensusCount >= 2 && row.bar?.time === "2026-12-02")) {
  throw new Error("12/02 three-provider daily-K consensus failed");
}
if (!snapshot.quotes.every((row) => row.proxy.status === 200 && row.proxy.body?.ok === true && row.proxy.body?.mode === "closed" && row.proxy.matchesConsensus)) {
  throw new Error("12/02 own-proxy closed quote validation failed");
}
if (longbridge.quotes.length !== 13 || !longbridge.quotes.every((row) => row.dailyBarMatched && row.timestamp.startsWith("2026-12-02"))) {
  throw new Error("Longbridge quote/daily-bar evidence incomplete");
}
if (Object.values(longbridge.account).some((row) => row.error_code !== 403308)) throw new Error("account-scope evidence changed");
if (snapshot.runtimeFunds.some((row) => row.status !== 501 || row.body?.ok !== false || row.body?.mode !== "failed")) {
  throw new Error("runtime fund failure state changed");
}

const q = (symbol) => snapshot.quotes.find((row) => row.symbol === symbol).proxy.body;
const change = (symbol) => Number(q(symbol).changePercent);
const openFundRow = snapshot.funds.find((row) => row.code === "005827")?.body?.Data?.LSJZList?.[0];
if (openFundRow?.FSRQ !== "2026-12-01") throw new Error("12/01 open-fund NAV row missing");

const indexChange = {};
for (const row of indexes.rows) {
  const valid = row.providers.filter((provider) => provider.ok && provider.quote?.time?.startsWith("2026-12-02"));
  if (valid.length < 2) throw new Error(`index lacks two-provider support: ${row.symbol}`);
  const values = valid.map((provider) => Number(provider.quote.changePercent));
  if (Math.max(...values) - Math.min(...values) > 0.02) throw new Error(`index provider conflict: ${row.symbol}`);
  indexChange[row.symbol] = round(values[0], 2);
}

const silverNavDate = "2026-12-01";
const silverNav = 1.1501;
const silverSameDateClose = Number(q("SZ161226").preClose);
const sameDatePremium = pct(silverSameDateClose, silverNav);
const crossDatePremium = pct(q("SZ161226").price, silverNav);
const silverReviewPrice = round(silverNav * 1.08, 3);
const silverAmount = money(q("SZ161226").price, 2);
const hkAmount = money(q("SZ159740").price, 3);
const goldAmount = money(q("SZ164701").price, 2);
const minBuyLots = Math.ceil(1000 / (q("SZ161725").price * 100));
const minBuyAmount = money(q("SZ161725").price, minBuyLots);
const minBuyRoundTripRate = feeRatio(minBuyAmount, 10);
const minBuyGrossEdge = round(Math.max(minBuyRoundTripRate * 3, minBuyRoundTripRate + 1), 2);

data.date = "2026-12-03";
data.portfolioVersion = "portfolio-2026-12-03-premarket-from-20261202-close-fee-aware-v1";
data.time = "2026-12-02 18:24收盘更新：13个场内持仓/观察标的均为12月2日真实收盘；自有代理、三源日K与Longbridge逐项核对。执行计划面向12月3日开盘。";
data.lastUpdated = "2026-12-02 18:24 北京时间（场内标的为12月2日真实收盘；基金为12月1日公开净值；开放式基金运行时接口仍失败）";
data.logicUpdatedAt = "2026-12-02收盘 / 12月3日盘前（券商持仓、订单、成交接口均为OAuth 403308）";
data.transactionCostPolicy.candidateOrders = [
  { code: "161226", label: "历史2手高溢价风险复核（实际持仓未授权）", side: "sell", lots: 2, referencePrice: q("SZ161226").price, hardRiskExit: false },
  { code: "159740", label: "历史3手普通减仓复核", side: "sell", lots: 3, referencePrice: q("SZ159740").price, hardRiskExit: false },
  { code: "164701", label: "历史2手普通减仓复核", side: "sell", lots: 2, referencePrice: q("SZ164701").price, hardRiskExit: false },
  { code: "161725", label: `${minBuyLots}手最低经济金额买入复核`, side: "buy", lots: minBuyLots, referencePrice: q("SZ161725").price, hardRiskExit: false }
];

data.oneLine = `12月3日盘前买0手、卖0手。161226在12月1日收${silverSameDateClose.toFixed(3)}、净值${silverNav.toFixed(4)}，同日静态溢价约${sameDatePremium.toFixed(2)}%；基金管理人12月3日公告继续提示溢价与停牌风险。先核实实际份额和12月2日净值，未核实前不执行。仅供个人复盘参考。`;
data.tradeDecision = [
  { type: "第一屏结论", title: "盘前买0手、卖0手；161226先核仓核净值", conclusion: `已确认事实：161226在12月1日同日静态溢价约${sameDatePremium.toFixed(2)}%；12月2日收${q("SZ161226").price.toFixed(3)}，基金管理人已公告提示二级市场溢价及可能停牌。`, action: "12月3日开盘前核对实际持仓、可卖份额、最新净值/IOPV和实际费率；其他基金不追涨。", trigger: "实际持仓存在 + 可靠最新同日溢价≥8% + 真实报价有效，161226才进入一次合并硬风险退出复核；缺一项即卖0手。", reason: "风险公告明确，但账户和最新同日净值仍是执行前置条件。仅供个人复盘参考。" },
  { type: "市场结构", title: "指数反弹，科创更强但持仓分化", conclusion: `已确认事实：12月2日上证${signed(indexChange.SH000001)}、深成指${signed(indexChange.SZ399001)}、创业板${signed(indexChange.SZ399006)}、科创50${signed(indexChange.SH000688)}；持仓内159241涨${change("SZ159241").toFixed(2)}%，159740跌${Math.abs(change("SZ159740")).toFixed(2)}%。`, action: "军工与航天只持有观察；港股科技、黄金、稀有金属和电力不因指数上涨而补仓。", trigger: "基金自身站稳12月2日高点、真实资金到账、预期毛收益覆盖往返费用3倍且扣费后≥1%，才进入买入评估。", reason: "指数反弹没有形成持仓同步走强。仅供个人复盘参考。" },
  { type: "费用闸门", title: "三笔历史碎片单仍全部暂停", conclusion: `按12月2日收盘：161226历史2手约${silverAmount.toFixed(2)}元/单边费${feeRatio(silverAmount).toFixed(2)}%，159740历史3手约${hkAmount.toFixed(2)}元/${feeRatio(hkAmount).toFixed(2)}%，164701历史2手约${goldAmount.toFixed(2)}元/${feeRatio(goldAmount).toFixed(2)}%；普通订单均不经济。`, action: "159740与164701不下碎片单；161226只有实际持仓与最新同日硬风险同时确认后才可越过金额门，并一次完成。", trigger: "普通波动保持0手；基金公告风险持续且可靠同日溢价≥8%才进入硬风险复核。", reason: "暂按0.025%、每笔最低5元保守估算，待券商实际费率确认。仅供个人复盘参考。" },
  { type: "新买入", title: "白酒反弹，但资金与收益门仍失败", conclusion: `161725按${minBuyLots}手约${minBuyAmount.toFixed(2)}元，往返最低佣金约10元、费用占比约${minBuyRoundTripRate.toFixed(2)}%；可核验毛收益至少需${minBuyGrossEdge.toFixed(2)}%，且扣费后不少于1%。`, action: "不买。没有已成交卖出资金，也没有可靠收益空间证据。", trigger: `站稳${q("SZ161725").high.toFixed(3)}，同时真实资金已到账、预期毛收益≥${minBuyGrossEdge.toFixed(2)}%、扣费后≥1%，才重新评估。`, reason: "单日上涨不能替代资金门和收益门。仅供个人复盘参考。" },
  { type: "相对强弱", title: "航空航天与军工修复，贵金属回落", conclusion: `已确认事实：159241涨${change("SZ159241").toFixed(2)}%、512710涨${change("SH512710").toFixed(2)}%；164701跌${Math.abs(change("SZ164701")).toFixed(2)}%、161226跌${Math.abs(change("SZ161226")).toFixed(2)}%。`, action: "修复方向不追；161226价格回落仍未消除溢价风险，股票条目继续只作板块温度计。", trigger: "基金自身突破12月2日高点且资金、费用、收益三门齐备，才进入基金端评估。", reason: "反弹扩散有限，风险收益仍不支持新增仓位。仅供个人复盘参考。" }
];

data.executionOrder = [
  "1. 12月3日开盘前在券商端核对真实持仓、可卖份额、挂单、成交和实际费率；网页仍无法读取账户数据。",
  `2. 161226的12月1日同日静态溢价约${sameDatePremium.toFixed(2)}%；基金管理人12月3日公告再次提示溢价和可能停牌风险。`,
  `3. 取得12月2日净值后重算同日溢价；按12月1日净值推算的${silverReviewPrice.toFixed(3)}元仅为风险复核线，不是可执行触发价。`,
  "4. 若实际不再持有161226，或可靠最新同日溢价低于8%，卖0手；若两项均确认，按全部实际可卖份额一次合并复核。",
  "5. 159740历史3手与164701历史2手继续暂停：普通费用门不通过。",
  "6. 其余基金新增买入0手；未成交卖出不得写成资金来源，真实卖出后也先留现金。",
  "7. 股票条目只作板块温度计；接口失败时不画假线或假K线。"
];
data.tradePlan = [
  { title: "161226官方风险公告仍在升级", basis: `12月1日场内收${silverSameDateClose.toFixed(3)}、净值${silverNav.toFixed(4)}，同日静态溢价约${sameDatePremium.toFixed(2)}%；12月3日公告引用12月2日收盘${q("SZ161226").price.toFixed(3)}并提示可能停牌。`, inference: "溢价失控属于硬风险，但当前账户份额和12月2日净值均未由券商/基金接口确认。", conclusion: "当前卖0手；核仓并取得可靠最新同日口径后才合并退出。", invalidCondition: "实际无持仓，或可靠最新同日溢价回落至8%以下。" },
  { title: "成长指数反弹但持仓不同步", basis: `科创50${signed(indexChange.SH000688)}、512710${signed(change("SH512710"))}、159241${signed(change("SZ159241"))}、159740${signed(change("SZ159740"))}。`, inference: "指数级反弹不能替代基金自身趋势确认。", conclusion: "军工与航天持有不追，港股科技不补。", invalidCondition: "目标基金站稳12月2日高点且三门齐备。" },
  { title: "普通碎片单仍不经济", basis: `159740历史3手约${hkAmount.toFixed(2)}元，164701历史2手约${goldAmount.toFixed(2)}元。`, inference: "最低佣金占比显著超过0.5%。", conclusion: "触价只复核，不机械卖。", invalidCondition: "出现明确硬风险。" },
  { title: "资金来源仍未成立", basis: "券商持仓、订单、成交接口均返回OAuth 403308。", inference: "无法证明历史份额，也无法证明有卖出回款。", conclusion: "新增买入0手。", invalidCondition: "券商端确认成交和可用资金。" }
];
data.noTradeList = [
  "不把12月2日收盘写成12月3日实时价；页面保留真实交易日和更新时间。",
  "不把161226的12月2日收盘与12月1日净值写成同日溢价。",
  "不在券商持仓接口未授权时机械卖历史2手。",
  "不执行159740历史3手或164701历史2手普通碎片卖单。",
  "不因科创、军工、航天或白酒单日上涨追买ETF、LOF。",
  "不把计划卖出当作已到账资金；新增买入0手。",
  "不自动下单；所有建议仅供个人复盘参考。"
];

const holdingMeta = {
  "159740": [4, "港股科技回落", "震荡偏弱", `跌${Math.abs(change("SZ159740")).toFixed(2)}%，与海外科技反弹不同步。`, "中高", "持有、不补；历史3手普通减仓仍被费用门阻断"],
  "164701": [4, "黄金回落", "震荡偏弱", `跌${Math.abs(change("SZ164701")).toFixed(2)}%，收盘低于前一日。`, "高", "持有、不追；历史2手普通减仓仍被费用门阻断"],
  "512710": [6, "军工修复", "震荡偏强", `涨${change("SH512710").toFixed(2)}%，但收盘低于日内高点。`, "中高", "持有、不追；跌破0.564只进入复核"],
  "161226": [2, "溢价与停牌风险", "偏弱", `跌${Math.abs(change("SZ161226")).toFixed(2)}%；12月1日同日静态溢价约${sameDatePremium.toFixed(2)}%，管理人再发风险公告。`, "高", "卖0手；仅在实际持仓与可靠最新同日溢价≥8%同时确认后一次合并复核"],
  "159608": [4, "稀有金属回落", "震荡偏弱", `跌${Math.abs(change("SZ159608")).toFixed(2)}%，盘中振幅仍大。`, "中高", "持有、不补；跌破0.787只进入复核"],
  "159241": [6, "航空航天修复", "震荡偏强", `涨${change("SZ159241").toFixed(2)}%，但冲高回落。`, "中高", "持有、不追；跌破0.886只进入复核"],
  "562350": [4, "电力偏弱", "震荡偏弱", `跌${Math.abs(change("SH562350")).toFixed(2)}%，收盘接近日低。`, "中高", "持有、不加仓；站稳1.088且三门齐备才复核"],
  "002090": [6, "电网设备偏强", "偏强", `涨${change("SZ002090").toFixed(2)}%，股票只作基金环境参考。`, "中高", "仅观察，不新增股票买卖指令；用于判断电网设备风险"]
};
for (const item of data.holdings) {
  const row = q(item.symbol);
  const meta = holdingMeta[item.code];
  Object.assign(item, {
    support: `${row.low} / 12月2日低点`, resistance: `${row.high} / 12月2日高点`,
    lastTradeDate: "2026-12-02", lastOpen: row.open, lastClose: row.price, lastHigh: row.high, lastLow: row.low,
    lastChangePercent: round(change(item.symbol), 2),
    lastSource: `自有代理${row.lastUpdated}真实收盘（${row.source}）；12月2日OHLC经三源日K一致并与Longbridge日K核对`,
    predictionScore: meta[0], predictionLabel: meta[1], expectedDirection: meta[2], reason: meta[3], riskLevel: meta[4], action: meta[5],
    invalidCondition: `跌破${row.low}且板块继续转弱；普通订单仍须通过费用闸门`
  });
}

const watchMeta = {
  "601208": [7, "材料方向偏强，股票不买", `涨${change("SH601208").toFixed(2)}%，但尾盘低于日高`, "股票不买；基金端需站稳33.92并通过费用门", "个股强势不能替代基金端资金与收益证据", "高"],
  "600050": [3, "通信偏弱，股票不买", `跌${Math.abs(change("SH600050")).toFixed(2)}%，收于日低`, "股票不买；基金端需站稳4.40并通过费用门", "通信强度未扩散", "中高"],
  "002466": [6, "锂股修复，股票不买", `涨${change("SZ002466").toFixed(2)}%`, "股票不买；基金端需站稳33.94并通过费用门", "资源波动仍高，缺少收益空间证据", "高"],
  "688981": [6, "半导体修复，股票不买", `涨${change("SH688981").toFixed(2)}%，科创50更强`, "股票不买；基金端先看相关ETF能否站稳自身高点", "单日修复不足以确认趋势", "高"],
  "161725": [7, "白酒反弹，金额过门仍不买", `涨${change("SZ161725").toFixed(2)}%；${minBuyLots}手金额过门但缺资金和收益证据`, `站稳${q("SZ161725").high.toFixed(3)}，且先有成交资金、预期毛收益≥${minBuyGrossEdge.toFixed(2)}%和扣费后≥1%`, `${minBuyLots}手约${minBuyAmount.toFixed(2)}元、往返最低费约10元；无资金来源`, "中高"]
};
for (const item of data.watchlist.filter((row) => row.code !== "005827")) {
  const row = q(item.symbol);
  const meta = watchMeta[item.code];
  Object.assign(item, {
    status: meta[1], reason: meta[2], buyTrigger: meta[3], avoidReason: meta[4], risk: `跌破${row.low}`,
    support: String(row.low), resistance: String(row.high), invalidCondition: `跌破${row.low}`,
    lastTradeDate: "2026-12-02", lastOpen: row.open, lastClose: row.price, lastHigh: row.high, lastLow: row.low,
    lastChangePercent: round(change(item.symbol), 2), lastSource: `自有代理${row.lastUpdated}真实收盘（${row.source}）；12月2日OHLC经三源日K一致并与Longbridge日K核对`,
    predictionScore: meta[0], predictionLabel: meta[1], expectedDirection: meta[0] >= 6 ? "偏强" : (meta[0] <= 3 ? "偏弱" : "震荡"), riskLevel: meta[5]
  });
}
const openFund = data.watchlist.find((row) => row.code === "005827");
Object.assign(openFund, {
  status: "12月1日净值已披露，运行时接口失败", reason: `12月1日净值${openFundRow.DWJZ}、日跌${Math.abs(Number(openFundRow.JZZZL)).toFixed(2)}%；只作dated NAV。`,
  buyTrigger: "不买；开放式基金无盘中K线，且缺少资金与收益证据", avoidReason: "运行时基金接口HTTP 501，不能伪装实时", risk: "净值披露滞后或接口失败",
  support: "按净值披露", resistance: "不设盘中价", invalidCondition: "运行时真实基金接口接通并通过校验",
  lastTradeDate: "2026-12-01", lastOpen: null, lastClose: Number(openFundRow.DWJZ), lastHigh: null, lastLow: null, lastChangePercent: Number(openFundRow.JZZZL),
  lastSource: "东方财富基金12月1日公开净值；运行时基金接口HTTP 501，mode=failed", predictionScore: 4, predictionLabel: "净值回落、接口失败", expectedDirection: "震荡偏弱", riskLevel: "中高"
});

data.newsItems = [
  { title: "A股主要指数收涨，科创50领先", source: "自有代理 / 新浪 / 腾讯 / 东方财富", publishTime: "2026-12-02 16:15:00+08:00", summary: `已确认事实：上证${signed(indexChange.SH000001)}、深成指${signed(indexChange.SZ399001)}、创业板${signed(indexChange.SZ399006)}、科创50${signed(indexChange.SH000688)}；四项指数均由至少两源一致。基于事实的判断：风险偏好修复，但持仓仍明显分化。`, relatedStocks: ["512710", "159241", "688981"], sector: "过去24小时 / 全市场重大利好与风险 / A股收盘", relation: "market", url: "https://daily-briefing-blue.vercel.app/api/quote?symbol=SH000001" },
  { title: "161226管理人再次提示溢价与停牌风险", source: "国投瑞银基金 / 巨潮资讯", publishTime: "2026-12-03 00:00:00+08:00", summary: `已确认事实：公告引用12月2日收盘${q("SZ161226").price.toFixed(3)}元和12月1日净值${silverNav.toFixed(4)}元，明确提示大幅溢价，并称12月3日若溢价未有效回落可申请临时停牌。基于事实的判断：属于硬风险复核，但实际份额和最新同日口径仍需确认。`, relatedStocks: ["161226"], sector: "过去24小时 / 持仓重大风险 / 白银LOF", relation: "risk", url: "https://static.cninfo.com.cn/finalpage/2026-12-03/1225703036.PDF" },
  { title: "13个场内标的收盘行情全部有效", source: "自有代理 / 三源日K / Longbridge", publishTime: "2026-12-02 18:24:00+08:00", summary: "已确认事实：13/13均有12月2日非零真实收盘，自有代理与至少两家日K源OHLC一致，Longbridge报价与日K再核对。基于事实的判断：页面使用收盘快照，不把它写成12月3日实时行情。", relatedStocks: ["159740", "164701", "512710", "161226", "159608", "159241", "562350"], sector: "过去24小时 / 数据校验 / 真实行情", relation: "holding", url: "https://daily-briefing-blue.vercel.app/api/quote?symbol=SZ161226" },
  { title: "美股科技继续修复，但利率与油价压力上升", source: "AP", publishTime: "2026-12-01 16:20:00-05:00", summary: "已确认事实：标普500涨0.8%、纳指涨1.3%、道指涨0.2%；经济数据和油价走强推动美债收益率上行。基于事实的判断：海外科技情绪转暖，但利率风险限制追价空间。", relatedStocks: ["159740", "512710", "688981"], sector: "过去24小时 / 全市场重大利好与风险 / 海外收盘", relation: "market", url: "https://apnews.com/article/wall-street-stocks-dow-nasdaq-75aba9fb5759b3e8046092cf4f69f3f3" },
  { title: "央行隔夜逆回购全额满足需求，当日仍为净回笼", source: "中国人民银行公告 / 每日经济新闻", publishTime: "2026-12-02 13:08:00+08:00", summary: "已确认事实：12月2日开展7060亿元隔夜逆回购，操作利率1.25%；结合到期量，媒体测算单日净回笼11910亿元。基于事实的判断：资金需求获满足，但净回笼不支持把流动性理解为单边宽松。", relatedStocks: ["512710", "159241", "161725"], sector: "过去24小时 / 全市场重大利好与风险 / 流动性", relation: "market", url: "https://finance.eastmoney.com/a/202612023945227236.html" },
  { title: "航空航天与军工修复，贵金属和港股科技回落", source: "自有代理 / 三源日K", publishTime: "2026-12-02 16:15:00+08:00", summary: `已确认事实：159241涨${change("SZ159241").toFixed(2)}%、512710涨${change("SH512710").toFixed(2)}%；164701跌${Math.abs(change("SZ164701")).toFixed(2)}%、159740跌${Math.abs(change("SZ159740")).toFixed(2)}%。基于事实的判断：修复没有形成持仓全面扩散。`, relatedStocks: ["159241", "512710", "164701", "159740"], sector: "过去24小时 / 热点复盘 / 持仓分化", relation: "holding", url: "https://daily-briefing-blue.vercel.app/api/quote?symbol=SZ159241" },
  { title: "005827净值回落，运行时基金接口仍失败", source: "东方财富基金 / 自有代理", publishTime: "2026-12-02 18:24:00+08:00", summary: `已确认事实：12月1日净值${openFundRow.DWJZ}、日跌${Math.abs(Number(openFundRow.JZZZL)).toFixed(2)}%；运行时基金接口HTTP 501。基于事实的判断：只保留dated NAV，不提供盘中K线。`, relatedStocks: ["005827"], sector: "过去24小时 / 持仓 / 开放式基金 / 接口失败", relation: "holding", url: "https://api.fund.eastmoney.com/f10/lsjz?fundCode=005827&pageIndex=1&pageSize=10" },
  { title: "11月制造业PMI略回升但仍低于荣枯线", source: "国家统计局", publishTime: "2026-11-30 09:30:00+08:00", summary: "已确认事实：制造业PMI为49.4%，较上月升0.1个百分点；生产指数50.5%，新订单49.4%。基于事实的判断：生产修复快于需求，周期与材料方向仍需订单数据确认。", relatedStocks: ["159608", "002466", "601208"], sector: "宏观雷达 / 已确认事实 / 生产与需求", relation: "market", url: "https://www.stats.gov.cn/zwfwck/sjfb/202611/t20261130_1965955.html" },
  { title: "券商账户接口仍缺少持仓与交易权限", source: "Longbridge", publishTime: "2026-12-02 18:24:00+08:00", summary: "已确认事实：持仓、当日订单、当日成交均返回OAuth 403308。基于事实的判断：不能假定历史手数仍存在，所有当前可执行数量保持0手。", relatedStocks: ["161226", "159740", "164701", "161725"], sector: "执行风险 / 账户核验 / 权限失败", relation: "risk", url: "https://open.longbridge.com/docs" },
  { title: "白酒基金单日反弹，费用后收益证据仍缺", source: "自有代理 / 三源日K", publishTime: "2026-12-02 16:15:00+08:00", summary: `已确认事实：161725涨${change("SZ161725").toFixed(2)}%，收${q("SZ161725").price.toFixed(3)}。基于事实的判断：18手虽能跨过1000元金额门，但无成交资金来源和可核验毛收益，不买。`, relatedStocks: ["161725"], sector: "过去24小时 / 热点复盘 / 消费", relation: "market", url: "https://daily-briefing-blue.vercel.app/api/quote?symbol=SZ161725" },
  { title: "材料与半导体修复，通信收于日低", source: "自有代理 / 三源日K", publishTime: "2026-12-02 16:15:00+08:00", summary: `已确认事实：601208涨${change("SH601208").toFixed(2)}%、688981涨${change("SH688981").toFixed(2)}%，600050跌${Math.abs(change("SH600050")).toFixed(2)}%。基于事实的判断：股票只作板块温度计，不生成个股订单。`, relatedStocks: ["601208", "688981", "600050"], sector: "热点复盘 / 科技分化 / 股票仅观察", relation: "market", url: "https://daily-briefing-blue.vercel.app/api/quote?symbol=SH688981" },
  { title: "161226运行时基金接口未接通", source: "自有代理", publishTime: "2026-12-02 18:24:00+08:00", summary: "已确认事实：/api/fund仍返回HTTP 501、ok:false、mode:failed。基于事实的判断：页面不得把估值或旧净值伪装成实时净值，也不得绘制假净值曲线。", relatedStocks: ["161226", "005827"], sector: "数据风险 / 真实接口失败", relation: "risk", url: "https://daily-briefing-blue.vercel.app/api/fund?symbol=SZ161226" }
];

data.reasoning = [
  { title: "161226先解决实际份额与最新同日口径", basis: `12月1日同日溢价${sameDatePremium.toFixed(2)}%；管理人12月3日公告引用12月2日收盘${q("SZ161226").price.toFixed(3)}并继续提示大幅溢价。`, inference: "硬风险仍在，但跨日净值和未授权账户不能直接生成订单。", conclusion: "当前卖0手；核仓且可靠最新同日溢价≥8%后一次合并复核。", invalidCondition: "实际无持仓，或可靠最新同日溢价低于8%。" },
  { title: "指数反弹与持仓分化并存", basis: `科创50${signed(indexChange.SH000688)}，159241${signed(change("SZ159241"))}，159740${signed(change("SZ159740"))}。`, inference: "指数走强并不代表所有持仓风险解除。", conclusion: "基金不追，股票不买。", invalidCondition: "目标基金站稳12月2日高点且三门齐备。" },
  { title: "普通碎片单仍不经济", basis: "161226历史2手、159740历史3手、164701历史2手均不足1000元且单边费用占比超过0.5%。", inference: "普通波动不值得重复支付最低佣金。", conclusion: "触价只复核。", invalidCondition: "出现明确硬风险。" },
  { title: "账户证据是执行前置条件", basis: "券商持仓、当日订单、成交接口仍返回OAuth 403308。", inference: "无法确认历史份额，也无法确认卖出回款。", conclusion: "买卖均为0手。", invalidCondition: "用户在券商端完成核对。" }
];
data.invalidConditions = [
  "161226无法确认实际持仓，或可靠最新同日溢价低于8%：卖0手。",
  "最新券商持仓与历史示例不一致：历史手数立即失效，按真实可卖份额一次合并重算。",
  "161226/159740/164701普通订单仍<1000元或单边费率>0.5%：只复核。",
  "任何买入缺少已成交资金、实际费率、可核验毛收益或扣费后≥1%收益空间：保持0手。",
  "网页出现0价、时间戳过期、来源失败或mode=failed：取消基于网页价格的执行。"
];
data.cancelPlan = [
  "先查券商最新持仓与挂单；不存在的历史份额不得生成订单。",
  "161226只用可靠最新同日IOPV/净值重算溢价；跨日估算不得触发卖出。",
  "开盘瞬时跳价不直接成交，先确认真实价格、时间戳与流动性。",
  "卖出未真实成交前不写入买入资金；成交后也先留现金。",
  "自有代理失败时不画假线、不显示假价、不把缓存写成实时。"
];
data.learningFramework = [
  { title: "收盘价必须带真实交易日", basis: "13个场内标的均有12月2日非零真实收盘。", inference: "12月3日开盘前只能称已校验收盘，不能称实时。", conclusion: "页面保留真实日期、时间和来源。", invalidCondition: "取得12月3日更新且通过校验的真实报价。" },
  { title: "LOF溢价必须同日比较", basis: `12月1日同日溢价${sameDatePremium.toFixed(2)}%，12月2日收盘相对旧净值约${crossDatePremium.toFixed(2)}%。`, inference: "跨日口径混入当日白银期货和净值变化。", conclusion: "最新同日证据不足时卖0手。", invalidCondition: "取得可靠12月2日净值或同日IOPV。" },
  { title: "费用门先于普通调仓", basis: `三笔历史碎片单参考额${silverAmount.toFixed(2)}元、${hkAmount.toFixed(2)}元、${goldAmount.toFixed(2)}元。`, inference: "均未达到经济金额，最低佣金侵蚀过大。", conclusion: "普通调仓暂停。", invalidCondition: "明确硬风险出现。" },
  { title: "资金来源必须已成交", basis: "账户订单与成交接口未授权，无法证明有卖出回款。", inference: "计划卖出不是资金。", conclusion: "新增买入0手。", invalidCondition: "券商端确认成交和可用资金。" },
  { title: "指数上涨不等于持仓同步", basis: `科创50涨${indexChange.SH000688.toFixed(2)}%，但159740跌${Math.abs(change("SZ159740")).toFixed(2)}%、164701跌${Math.abs(change("SZ164701")).toFixed(2)}%。`, inference: "必须看基金自身价格和费用后收益。", conclusion: "不追指数级反弹。", invalidCondition: "目标基金自身突破并且三门齐备。" }
];
data.nextWatch = [
  "开盘前：在券商端核对真实持仓、可卖份额、挂单和实际费率。",
  "开盘前：读取12月2日基金净值并重算161226同日溢价；无法取得则卖0手。",
  `09:35：观察512710的${q("SH512710").low.toFixed(3)}、159241的${q("SZ159241").low.toFixed(3)}能否守住；跌破只复核。`,
  `10:30：观察159740能否站稳${q("SZ159740").high.toFixed(3)}、164701能否站稳${q("SZ164701").high.toFixed(3)}；未站稳不追。`,
  "15:00后：记录真实收盘并等待12月3日基金净值披露，再做同日溢价复盘。"
];
data.quoteWatchlist = data.watchlist.map((item) => ({ name: item.name, code: item.code, symbol: item.symbol, market: item.market, type: item.type, sector: item.sector, support: item.support, resistance: item.resistance }));
data.sources = [
  { name: "自有代理：13个标的12月2日真实收盘", url: "https://daily-briefing-blue.vercel.app/api/quote?symbol=SZ161226", note: "2026-12-02 18:24核验：13/13返回非零closed行情；页面保留真实交易日和时间戳。" },
  { name: "12月2日三源日K一致性核验", url: "https://daily-briefing-blue.vercel.app/api/kline?symbol=SH512710&period=day", note: "新浪、腾讯、东方财富对13个标的12月2日OHLC形成至少两源一致，13/13通过。" },
  { name: "Longbridge收盘行情、日K与账户接口", url: "https://open.longbridge.com/docs", note: "13/13报价时间为12月2日15:00，均与Longbridge当日日K一致；持仓、订单、成交均返回OAuth 403308。" },
  { name: "国投瑞银：161226溢价风险提示公告", url: "https://static.cninfo.com.cn/finalpage/2026-12-03/1225703036.PDF", note: `公告引用12月2日收盘${q("SZ161226").price.toFixed(3)}元和12月1日净值${silverNav.toFixed(4)}元，并提示12月3日若溢价未有效回落可申请停牌。` },
  { name: "新浪基金：161226历史净值", url: "https://stock.finance.sina.com.cn/fundInfo/view/FundInfo_LSJZ.php?symbol=161226", note: `12月1日单位净值${silverNav.toFixed(4)}、日跌1.93%；相对同日收盘${silverSameDateClose.toFixed(3)}的静态溢价约${sameDatePremium.toFixed(2)}%。` },
  { name: "东方财富基金：005827历史净值", url: "https://api.fund.eastmoney.com/f10/lsjz?fundCode=005827&pageIndex=1&pageSize=10", note: `12月1日单位净值${openFundRow.DWJZ}、日跌${Math.abs(Number(openFundRow.JZZZL)).toFixed(2)}%；仅作dated NAV。` },
  { name: "运行时基金接口HTTP 501失败态", url: "https://daily-briefing-blue.vercel.app/api/fund?symbol=OF005827", note: "SZ161226与OF005827运行时基金接口均返回ok:false/mode:failed；开放式基金不提供盘中K线。" },
  { name: "AP：12月1日美股科技继续修复", url: "https://apnews.com/article/wall-street-stocks-dow-nasdaq-75aba9fb5759b3e8046092cf4f69f3f3", note: "标普500+0.8%、纳指+1.3%、道指+0.2%；收益率随强经济数据和油价上升。" },
  { name: "国家统计局：11月PMI", url: "https://www.stats.gov.cn/zwfwck/sjfb/202611/t20261130_1965955.html", note: "制造业PMI 49.4%，生产指数50.5%，新订单49.4%；生产与需求分化。" },
  { name: "每日经济新闻：12月2日市场与流动性", url: "https://finance.eastmoney.com/a/202612023945227236.html", note: "央行开展7060亿元隔夜逆回购；正式收盘指数以多源行情为准。" }
];

fs.writeFileSync(reportPath, `window.MARKET_BRIEFING_DATA = ${JSON.stringify(data, null, 2)};\n`, "utf8");
console.log(JSON.stringify({
  portfolioVersion: data.portfolioVersion,
  quoteTieOut: snapshot.quotes.filter((row) => row.tieOut && row.proxy.matchesConsensus).length,
  longbridgeTieOut: longbridge.quotes.filter((row) => row.dailyBarMatched).length,
  sameDatePremium: round(sameDatePremium, 2),
  crossDatePremium: round(crossDatePremium, 2),
  candidateAmounts: { silverAmount, hkAmount, goldAmount, minBuyAmount },
  minBuyLots,
  minBuyGrossEdge,
  runtimeFunds: snapshot.runtimeFunds.map((row) => `${row.symbol}:${row.status}:${row.body.mode}`)
}, null, 2));
