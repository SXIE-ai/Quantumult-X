/*
 * 高德地图 - 更新配置裁剪 (updatable.jq 等价实现)
 * 来源: Loon 插件 (updatable.jq) -> Quantumult X script-response-body
 *
 * 用法: [rewrite_local] 或 [rewrite_remote]
 *   ^https?:\/\/m5\.amap\.com\/ws\/shield\/frogserver\/aocs\/updatable\/1\? url script-response-body https://raw.githubusercontent.com/SXIE-ai/Quantumult-X/main/Tool/js/amap-updatable.js
 *
 * 说明: 该接口的响应体是 JSON, 其中多个字段的 value 是 JSON 字符串,
 *       需要先 parse 再处理, 最后 stringify 回去。
 */

const body = $response.body;

function safeParse(str) {
  if (typeof str !== "string") return undefined;
  try {
    return JSON.parse(str);
  } catch (e) {
    return undefined;
  }
}

function finish(obj) {
  $done({ body: JSON.stringify(obj) });
}

let obj;
try {
  obj = JSON.parse(body);
} catch (e) {
  // 不是合法 JSON, 原样返回
  $done({ body: body });
}

if (!obj || typeof obj !== "object") {
  finish(obj);
}

const data = obj.data;
if (!data || typeof data !== "object") {
  finish(obj);
}

/* ---------------------------------------------------------------
 * 通用工具: 对 data[key].value (JSON 字符串) 执行处理函数
 * 处理函数返回 'DELETE' 时删除整个 data[key] 节点
 * --------------------------------------------------------------- */
function mapValue(key, handler) {
  const node = data[key];
  if (!node || typeof node !== "object") return;
  if (typeof node.value !== "string") return;

  const parsed = safeParse(node.value);
  if (parsed === undefined) return;

  const out = handler(parsed);
  if (out === "DELETE") {
    delete data[key];
    return;
  }
  node.value = JSON.stringify(out);
}

/* 对对象做批量 del 的辅助 */
function delKeys(target, keys) {
  if (!target || typeof target !== "object") return target;
  keys.forEach(function (k) {
    if (Object.prototype.hasOwnProperty.call(target, k)) delete target[k];
  });
  return target;
}

/* ===============================================================
 * 1. 高德运动: sportsGroupConfig / sportsRouteConfig -> 删除 group_banner
 * =============================================================== */
["sportsGroupConfig", "sportsRouteConfig"].forEach(function (key) {
  mapValue(key, function (v) {
    if (v && typeof v === "object") delKeys(v, ["group_banner"]);
    return v;
  });
});

/* ===============================================================
 * 2. 搜索历史: 推荐榜单 / 附近热词
 * =============================================================== */
mapValue("his_input_tip", function (v) {
  if (!v || typeof v !== "object") return v;
  if (typeof v.his_recommend_bangdan !== "undefined") v.his_recommend_bangdan = 0;
  if (v.nearby_hotword && typeof v.nearby_hotword === "object") {
    v.nearby_hotword.search_detail = 0;
  }
  return v;
});

/* ===============================================================
 * 3. 导航结束: 删除运营按钮
 * =============================================================== */
mapValue("navi_end", function (v) {
  return delKeys(v, ["operator_btns"]);
});

/* ===============================================================
 * 4. 引擎渲染: 删除广告字段
 * =============================================================== */
mapValue("engine_render", function (v) {
  return delKeys(v, ["can_show_advert", "advert_note_num"]);
});

/* ===============================================================
 * 5. 详情页: 货架 / 周边搜索优化 / 第二屏锚点
 * =============================================================== */
mapValue("detail_config", function (v) {
  if (!v || typeof v !== "object") return v;
  delete v.shelf_coupon_refresh;
  v.isGoodsShelfPerfV2 = 0;
  v.NearbySearchOptimization = 0;
  if (v.poiDetailScreenCacheConfig && typeof v.poiDetailScreenCacheConfig === "object") {
    v.poiDetailScreenCacheConfig.secondScreenAnchorModule = "";
  }
  if (v.poiDetailScreenCacheOtherConfig && typeof v.poiDetailScreenCacheOtherConfig === "object") {
    v.poiDetailScreenCacheOtherConfig.secondScreenAnchorModule = "";
  }
  return v;
});

/* ===============================================================
 * 6. 开屏 / 抽奖 / 弹窗 / 积分兑换等 amap_basemap_config
 * =============================================================== */
const BASEMAP_DEL_KEYS = [
  "splash", "ai_splash", "ipSquare_window_video_config",
  "usercenter_lottery_switch", "coins_lottery", "coins_wish",
  "newYearLotteryTips", "mileage_coin_scene", "licheng_coin_mine_entry",
  "member_grabbing", "vip_checkout_welfare_dialog_config", "task_poi_card_coupon_switch",
  "jay_act", "pointExchangeCenter", "pointExchangeGoCommentUrl",
  "batchCheckIn", "batchCheckIn_new", "fireworks",
  "fireworkFeatureCodes", "setFireworksNightMode", "fireworks_click_change_night",
  "2024greetingTofireworks", "greeting_widget_switch", "newYearSystemScreenRecordListenSwitch",
  "ugcActivityH5", "study_create_url", "asset_space_pilot",
  "ipSquare_goods_tab_desc", "vip_member_config", "recently_activity",
  "business_position", "carLogos", "voiceLogos",
  "increase_product_name_account", "invite_poi_share_pic", "block_increase_product_detail_share_button",
  "mainIcon", "mainBubble", "blueBar",
  "presetWord", "homepage_tabguide", "suit_set_popup",
  "pop_selection", "ipsqure_free_pop_hours", "desk_card_footprint_check_in",
  "desk_card_searchtool", "arLayerDialogConfig", "geochoBackConfirmDialogConfig",
  "followGuidePopupConfig", "growth_bubble_guide_config", "bottom_login_guide_config",
  "frequent_location_login_guide_config", "login_guide_show_rules", "show_landmark_exploration_card",
  "reachFrequency", "reachTaskFrequency", "msgbox_show_popwindow",
  "aiqs_pull_up_guide", "new_aiqs_pull_up_guide", "full_screen_guide_video_config",
  "ai_guideo_video_map", "feature_guide_switch", "geoechoGuideLottieConfig",
  "level_page_slide", "level_page_tips", "garage_top_button",
  "ThemeSquareSwiperCanJumpUrlList"
];

mapValue("amap_basemap_config", function (v) {
  return delKeys(v, BASEMAP_DEL_KEYS);
});

/* ===============================================================
 * 7. 导航: 到达后探索 / 推荐 / 券 / ETC / QQ音乐等 navi_cloud
 * =============================================================== */
const NAVI_CLOUD_DEL_KEYS = [
  "long_trip_service_coupon",
  "long_trip_service_coupon_enter",
  "long_trip_service_coupon_links",
  "QQMusicVipText",
  "QQMusicMembershipVoice",
  "ETCGuide",
  "etc_banner",
  "music_config",
  "music_sdk_recommend_title",
  "music_ai_guide_fatigue",
  "music_ai_next_login_rate",
  "music_source",
  "DownloadQQplayerSDK",
  "voicePlayground",
  "route_search_Starbucks",
  "Starbucksfinish",
  "H5guidelottie",
  "route_search_guide_lottie",
  "via_result_bottomtext",
  "planHomeGuideConfig",
  "energy_add_plate_list",
  "operation_consumer_bubble",
  "bubble_priority",
  "desk_card_commute",
  "consumeAfterPopup_days",
  "Rescue_popup_service",
  "smart_drive_tips",
  "city_drive_tips",
  "BackCar",
  "customized_navigation",
  "TabRecommend",
  "newTabRecommendSwitch",
  "ExtremelyRecommendCount",
  "tab_recommend_filter",
  "tab_recommend_switch_third_schema",
  "dropby_scroll",
  "gas_path_bubble",
  "carowner",
  "operation_chat_add_group",
  "noInternetCardSwitch"
];

mapValue("navi_cloud", function (v) {
  if (!v || typeof v !== "object") return v;
  delKeys(v, NAVI_CLOUD_DEL_KEYS);
  v.end_auto_foot_explore = 0;
  v.ExtremelyRecommendCount = 0;
  return v;
});

/* ===============================================================
 * 8. 打车: 优惠券 / 拼车 / 工具箱营销 / 推荐终点等 taxi
 * =============================================================== */
const TAXI_DEL_KEYS = [
  "denghuo_ad", "banner_picture_url", "carpool_city", "carpool_intercity",
  "intercity_index_page_header", "skin_show", "hq_112background",
  "chauffeurBannerSort", "hitch_other_tab", "hitch_other_tab_v2",
  "dache_toolbox_promo", "dache_toolbox_marketing", "dache_toolbox_remote",
  "dache_toolbox_carpool", "dache_toolbox_chauffeur",
  "PaymentOneClickLayerInfo", "s_reward_center_config",
  "taxi_personal_virtual_gold_url", "student_url", "student_icon",
  "student_title", "student_describe", "chauffeurTabKingToolConfig_left",
  "chauffeurTabBubbleText", "discount_bubble", "coupon_traction_bubble_v3",
  "intercity_entrance_tag", "long-dis_preferential", "taxi_shortcut_manager",
  "vip_88_guide_fatigue", "vip-h5", "taxi_commercialization",
  "isUseChauffeurNewMarketingSlot", "operation_module_render_new",
  "retainPopupDiscount", "taxi_coupon_entry_new",
  "thailandCouponRedirectAimap", "isChauffeurUseNewCouponCenter",
  "chauffeurComboCouponSwitch", "couponNewStyleV730", "is_favorable_show",
  "taxi_personal_virtual_gold", "taxi_personal_virtual_gold_title",
  "student_entry", "unionvip_white_list", "premium_customer_card_config",
  "chauffeurTabKingToolConfig_alternative",
  "chauffeurTabKingToolConfig_right", "chauffeur_fatigue_config",
  "hitch_101_popup_polling", "ChauffeurViaPoisConfig",
  "driveDiversionCardHitchTab", "pinzhi_daoliu", "CancelRetentionTec",
  "intercity_atmosphere_config", "carpool_waiting_config"
];

mapValue("taxi", function (v) {
  if (v === null) return undefined; // 保持 null 原样
  if (!v || typeof v !== "object") return typeof v === "undefined" ? v : v;
  delKeys(v, TAXI_DEL_KEYS);
  v.recommend_point_optimization = 0;
  v.recommend_point_service_overview = 0;
  v.end_point_optimization = 0;
  v.hitch_way_point_nav_default = 0;
  return v;
});

/* ===============================================================
 * 9. 兴趣点: poi_folder_modules 中的货架过滤
 *    只保留 enhanceIMQuestions / platformCustomerCommonModule /
 *    platformCustomerComplianceInfo / evaluateVO
 * =============================================================== */
const SHELF_KEEP = [
  "enhanceIMQuestions",
  "platformCustomerCommonModule",
  "platformCustomerComplianceInfo",
  "evaluateVO"
];

mapValue("poi_folder_modules", function (v) {
  if (!v || typeof v !== "object") return v;
  ["folder_modules", "newFolderModules"].forEach(function (key) {
    const arr = v[key];
    if (Array.isArray(arr)) {
      v[key] = arr.filter(function (item) {
        return typeof item === "string" && SHELF_KEEP.indexOf(item) !== -1;
      });
    }
  });
  return v;
});

/* ===============================================================
 * 10. 收藏夹: 关闭周边图片
 * =============================================================== */
mapValue("favorites_info", function (v) {
  if (!v || typeof v !== "object") return v;
  v.nearby_picture_on = 0;
  v.nearby_picture_distance = 0;
  return v;
});

/* ===============================================================
 * 11. 附近信息流: 关闭 POI 卡片多图
 * =============================================================== */
mapValue("container_isolation", function (v) {
  if (!v || typeof v !== "object") return v;
  v.nearby_feed_poi_card_v2_multi_img = 0;
  return v;
});

/* ===============================================================
 * 12. 附近推荐总开关
 * =============================================================== */
mapValue("nore_rec", function (v) {
  if (!v || typeof v !== "object") return v;
  v.recommend = 0;
  return v;
});

/* ===============================================================
 * 13. 景区/机场到达后推荐气泡
 * =============================================================== */
mapValue("engine_eyrie", function (v) {
  return delKeys(v, ["poi_area_bubble"]);
});

/* ===============================================================
 * 14. 地图小程序引导教程
 * =============================================================== */
mapValue("WIA", function (v) {
  return delKeys(v, ["orgGuideVideoConfig"]);
});

/* ===============================================================
 * 输出
 * =============================================================== */
finish(obj);
