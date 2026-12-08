/*
 * 高德地图 - POI 详情页模块裁剪 (search_poi_detail.jq 等价实现)
 * 来源: Loon 插件 (search_poi_detail.jq) -> Quantumult X script-response-body
 *
 * 用法: [rewrite_local] 或 [rewrite_remote]
 *   ^https?:\/\/info\.amap\.com\/ws\/shield\/search\/poi\/detail\? url script-response-body https://raw.githubusercontent.com/SXIE-ai/Quantumult-X/main/Tool/js/amap-poi-detail.js
 *
 * 说明: 仅保留与"本地点"相关的模块, 剔除推广/广告/无关通用配置。
 */

const body = $response.body;

let obj;
try {
  obj = JSON.parse(body);
} catch (e) {
  $done({ body: body });
}

/* ---------------------------------------------------------------
 * 保留清单
 * --------------------------------------------------------------- */
const KEEP_SKELETON = [
  "baseInfo",                  // 地点本体: 名称/坐标/评分/标签/图标
  "poiDetailCommonConfig",     // 详情页通用配置
  "navbarMore",                // 右上角更多菜单
  "backToTop",                 // 回到顶部
  "poiDetailBottomBar",        // 底部操作栏
  "poiMapModule",              // 地图与静态位置图
  "anchor",                    // 页内锚点
  "reSortContentAndSimilar",   // 内容排序策略
  "comprehensiveEditEntrance", // 编辑/纠错入口
  "functionZone",              // 功能区
  "poiTipBar",                 // 顶部提示条
  "floatTelButton",            // 悬浮电话按钮
  "footer_tel_button",         // 吸底电话按钮
  "footer_retain_button"       // 吸底留存按钮
];

const KEEP_UGC = [
  "attractGalleryInfo",
  "combineReviews",
  "evaluateVO", "reviews",
  "inviteReview",
  "seriousPublicExperience", "societyPublicExperience",
  "poiDetailRankUpCard",
  "travelGuideAndQa",
  "poiDetailAQModule",
  "AIStreetTips",
  "expertNote",
  "recommend_food",
  "shopNews",
  "mallNews",
  "shopBaseCase"
];

const KEEP_INTRO = [
  "wikiInfo", "wikiInfoBelow",
  "poiDetailNote", "poiDetailWikiAndLOI"
];

const KEEP_POI_DATA = [
  "human_traffic",
  "floorGuideGbf",
  "houseEvaluationInfo",
  "residentialOwnersVO",
  "realtorRealStep",
  "houseOfficeInfo", "houseOfficeService",
  "houseOfficeBrandIntroduction", "houseOfficeNotice",
  "newHouseDetailInfo", "house_apart_info",
  "scenic_mustplay",
  "hotelGraphicDetail", "homestayGraphicDetail",
  "hotelFacilities", "hotelMustRead",
  "shoppingMallEvent"
];

const KEEP_SERVICE = [
  "enhanceIMQuestions",
  "enhanceCustomerServicePoiModule",
  "aiAgentFooterBar",
  "imBottomGuide",
  "enhanceCustomerServiceFixedBottom",
  "shopBasePerson",
  "shopServiceBffvo",
  "service_process",
  "shopCourseList",
  "poiDetailJobList", "jobRec",
  "shop_vip_card",
  "shopStdActivity",
  "privateSphereChannel",
  "kaShopService", "ka_not_enter",
  "company1688Info",
  "thirdparty_info",
  "expressEntryCard",
  "poi_intercept",
  "aiAgentEntry", "commonAiAgent", "poiCardAiAgentEntryV2"
];

const KEEP_GUIDE = [
  "storeDirections",
  "shopFindWayGuide"
];

const KEEP_COMPLIANCE = [
  "shopQualifications", "businessQualifications",
  "legal_document", "home_legal_document", "rec_legal_document",
  "business_scope", "governmentInformation",
  "official_account", "merchantSettlement", "shop_settlement"
];

const KEEP_BOOKING = [
  "scenic_ticket",
  "movieBookingShelf",
  "hotelRooms",
  "ktvBookingShelf",
  "venueBookingShelfModule",
  "reserveShelf",
  "DinnerBottomBar",
  "poiDetailAppointmentRegister"
];

/* 合并为 Set 便于 O(1) 查询 */
const KEEP_SET = new Set(
  [].concat(
    KEEP_SKELETON, KEEP_UGC, KEEP_INTRO, KEEP_POI_DATA,
    KEEP_SERVICE, KEEP_GUIDE, KEEP_COMPLIANCE, KEEP_BOOKING
  )
);

function keepModule(name) {
  return typeof name === "string" && KEEP_SET.has(name);
}

/* 安全取子路径 */
function atPath(obj, keys) {
  let cur = obj;
  for (let i = 0; i < keys.length; i++) {
    if (!cur || typeof cur !== "object") return undefined;
    cur = cur[keys[i]];
  }
  return cur;
}

/* 过滤字符串引用数组, 非字符串原样保留 */
function filterRefs(arr) {
  if (!Array.isArray(arr)) return arr;
  return arr.filter(function (item) {
    return typeof item !== "string" || keepModule(item);
  });
}

/* 锚点项: 至少一个目标仍在保留清单内 */
function anchorItemKept(item) {
  if (!item || typeof item !== "object") return false;
  if (!Array.isArray(item.anchor)) return false;
  return item.anchor.some(function (ref) {
    return typeof ref === "string" && keepModule(ref);
  });
}

/* 上滑面板文案: modulesMap 至少一个目标仍保留 */
function panelItemKept(item) {
  if (!item || typeof item !== "object") return true;
  if (!Array.isArray(item.modulesMap)) return true;
  return item.modulesMap.some(function (ref) {
    return typeof ref === "string" && keepModule(ref);
  });
}

/* ---------------------------------------------------------------
 * 主流程
 * --------------------------------------------------------------- */
(function trim() {
  if (!obj || typeof obj !== "object") return;
  const data = obj.data;
  if (!data || typeof data !== "object") return;

  /* 1) regions: 每个区域按保留清单过滤 */
  if (data.regions && typeof data.regions === "object" && !Array.isArray(data.regions)) {
    Object.keys(data.regions).forEach(function (regionKey) {
      data.regions[regionKey] = filterRefs(data.regions[regionKey]);
    });
  }

  /* 2) modules: 只保留清单内的模块 */
  if (data.modules && typeof data.modules === "object" && !Array.isArray(data.modules)) {
    Object.keys(data.modules).forEach(function (key) {
      if (!keepModule(key)) delete data.modules[key];
    });
  }

  /* 3) meta.half_hidden_modules: 同步裁剪 */
  const halfHidden = atPath(data, ["meta", "half_hidden_modules"]);
  if (Array.isArray(halfHidden)) {
    data.meta.half_hidden_modules = filterRefs(halfHidden);
  }

  /* 4) baseInfo.data.user: 移除 家/公司/实时周边 */
  const user = atPath(data, ["modules", "baseInfo", "data", "user"]);
  if (user && typeof user === "object") {
    ["userLocRgeo", "homeInfo", "companyInfo"].forEach(function (k) {
      delete user[k];
    });
  }

  /* 5) anchor.data.items: 目标已不在保留清单内的锚点整项移除 */
  const anchorItems = atPath(data, ["modules", "anchor", "data", "items"]);
  if (Array.isArray(anchorItems)) {
    data.modules.anchor.data.items = anchorItems.filter(anchorItemKept);
  }

  /* 6) 上滑面板文案: 去掉指向未保留模块的引导 */
  const panelList = atPath(data, [
    "modules", "poiDetailCommonConfig", "data",
    "swipeUpPanelConfig", "swipeUpPanelTextList"
  ]);
  if (Array.isArray(panelList)) {
    data.modules.poiDetailCommonConfig.data.swipeUpPanelConfig.swipeUpPanelTextList =
      panelList.filter(panelItemKept);
  }
})();

/* ---------------------------------------------------------------
 * 输出
 * --------------------------------------------------------------- */
$done({ body: JSON.stringify(obj) });
