export interface CityAvgWagePreset {
  code: string;
  nameZh: string;
  nameEn: string;
  avgWageYuan: number;
}

export const CITY_AVG_WAGE_BENCHMARK_YEAR = "2024–2025";

export const CITY_AVG_WAGES: readonly CityAvgWagePreset[] = [
  { code: "beijing", nameZh: "北京", nameEn: "Beijing", avgWageYuan: 11937 },
  { code: "shanghai", nameZh: "上海", nameEn: "Shanghai", avgWageYuan: 12434 },
  { code: "shenzhen", nameZh: "深圳", nameEn: "Shenzhen", avgWageYuan: 11010 },
  { code: "guangzhou", nameZh: "广州", nameEn: "Guangzhou", avgWageYuan: 9444 },
  {
    code: "hangzhou",
    nameZh: "杭州（浙江全口径）",
    nameEn: "Hangzhou (Zhejiang)",
    avgWageYuan: 8434,
  },
  { code: "ningbo", nameZh: "宁波（浙江全口径）", nameEn: "Ningbo (Zhejiang)", avgWageYuan: 8434 },
  { code: "nanjing", nameZh: "南京（江苏全口径）", nameEn: "Nanjing (Jiangsu)", avgWageYuan: 8612 },
  { code: "suzhou", nameZh: "苏州（江苏全口径）", nameEn: "Suzhou (Jiangsu)", avgWageYuan: 8612 },
  { code: "chengdu", nameZh: "成都（四川全口径）", nameEn: "Chengdu (Sichuan)", avgWageYuan: 7776 },
  { code: "chongqing", nameZh: "重庆", nameEn: "Chongqing", avgWageYuan: 7490 },
  { code: "wuhan", nameZh: "武汉（湖北）", nameEn: "Wuhan (Hubei)", avgWageYuan: 8748 },
  { code: "xian", nameZh: "西安（陕西）", nameEn: "Xi'an (Shaanxi)", avgWageYuan: 8250 },
  { code: "tianjin", nameZh: "天津", nameEn: "Tianjin", avgWageYuan: 9157 },
  {
    code: "qingdao",
    nameZh: "青岛（山东全口径）",
    nameEn: "Qingdao (Shandong)",
    avgWageYuan: 7528,
  },
  { code: "jinan", nameZh: "济南（山东全口径）", nameEn: "Jinan (Shandong)", avgWageYuan: 7528 },
  { code: "xiamen", nameZh: "厦门（福建）", nameEn: "Xiamen (Fujian)", avgWageYuan: 7946 },
  { code: "fuzhou", nameZh: "福州（福建）", nameEn: "Fuzhou (Fujian)", avgWageYuan: 7500 },
  { code: "changsha", nameZh: "长沙（湖南全口径）", nameEn: "Changsha (Hunan)", avgWageYuan: 6711 },
  {
    code: "zhengzhou",
    nameZh: "郑州（河南全口径）",
    nameEn: "Zhengzhou (Henan)",
    avgWageYuan: 6260,
  },
  { code: "hefei", nameZh: "合肥（安徽全口径）", nameEn: "Hefei (Anhui)", avgWageYuan: 7054 },
  { code: "dalian", nameZh: "大连（辽宁）", nameEn: "Dalian (Liaoning)", avgWageYuan: 7560 },
  { code: "shenyang", nameZh: "沈阳（辽宁）", nameEn: "Shenyang (Liaoning)", avgWageYuan: 7460 },
  {
    code: "harbin",
    nameZh: "哈尔滨（黑龙江）",
    nameEn: "Harbin (Heilongjiang)",
    avgWageYuan: 7010,
  },
  { code: "changchun", nameZh: "长春（吉林）", nameEn: "Changchun (Jilin)", avgWageYuan: 7536 },
  {
    code: "shijiazhuang",
    nameZh: "石家庄（河北）",
    nameEn: "Shijiazhuang (Hebei)",
    avgWageYuan: 6880,
  },
  { code: "taiyuan", nameZh: "太原（山西）", nameEn: "Taiyuan (Shanxi)", avgWageYuan: 6996 },
  {
    code: "hohhot",
    nameZh: "呼和浩特（内蒙古）",
    nameEn: "Hohhot (Inner Mongolia)",
    avgWageYuan: 7876,
  },
  { code: "nanchang", nameZh: "南昌（江西）", nameEn: "Nanchang (Jiangxi)", avgWageYuan: 6890 },
  { code: "nanning", nameZh: "南宁（广西）", nameEn: "Nanning (Guangxi)", avgWageYuan: 6794 },
  { code: "haikou", nameZh: "海口（海南）", nameEn: "Haikou (Hainan)", avgWageYuan: 8000 },
  { code: "guiyang", nameZh: "贵阳（贵州）", nameEn: "Guiyang (Guizhou)", avgWageYuan: 7316 },
  { code: "kunming", nameZh: "昆明（云南）", nameEn: "Kunming (Yunnan)", avgWageYuan: 7198 },
  { code: "lhasa", nameZh: "拉萨（西藏）", nameEn: "Lhasa (Tibet)", avgWageYuan: 11260 },
  { code: "lanzhou", nameZh: "兰州（甘肃）", nameEn: "Lanzhou (Gansu)", avgWageYuan: 7265 },
  { code: "xining", nameZh: "西宁（青海）", nameEn: "Xining (Qinghai)", avgWageYuan: 8516 },
  { code: "yinchuan", nameZh: "银川（宁夏）", nameEn: "Yinchuan (Ningxia)", avgWageYuan: 7697 },
  { code: "urumqi", nameZh: "乌鲁木齐（新疆）", nameEn: "Urumqi (Xinjiang)", avgWageYuan: 8348 },
  {
    code: "national",
    nameZh: "全国城镇参考（估算）",
    nameEn: "China Urban Ref.",
    avgWageYuan: 8400,
  },
];

export function findCityAvgWage(code: string | null): CityAvgWagePreset | undefined {
  if (!code) return undefined;
  return CITY_AVG_WAGES.find((c) => c.code === code);
}

export function deriveContributionBaseYuan(
  monthlyIncomeYuan: number,
  localAvgWageYuan: number,
): number {
  const floor = localAvgWageYuan * 0.6;
  const ceiling = localAvgWageYuan * 3;
  return Math.round(Math.min(ceiling, Math.max(floor, monthlyIncomeYuan)));
}
