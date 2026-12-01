import type { AppLanguage } from "./app-language.ts";

const cantonFairLabels: Readonly<Record<string, readonly [english: string, ...aliases: string[]]>> = {
  办公文具用品: ["Office & Stationery Supplies", "office supplies", "stationery", "办公用品", "文具用品"],
  编织及藤铁工艺品: ["Woven, Rattan & Wrought Iron Crafts", "rattan crafts", "wrought iron crafts", "藤铁工艺品"],
  玻璃工艺品: ["Decorative Glassware", "glass crafts", "decorative glass", "art glass"],
  餐厨餐具产品: ["Kitchenware & Tableware", "kitchenware", "tableware", "餐厨用品", "餐具"],
  车辆产品制品: ["Vehicles", "motor vehicles", "车辆产品"],
  宠物产品用品: ["Pet Supplies", "pet products", "宠物用品", "宠物产品"],
  大型机械及设备: ["Large Machinery & Equipment", "large machinery", "heavy machinery", "大型机械"],
  电子电气制品: ["Electronic & Electrical Products", "electronics and electrical products", "electrical products", "电子电气产品"],
  电子消费品: ["Consumer Electronics", "消费电子", "消费电子产品"],
  服装产品: ["Apparel", "clothing", "garments", "服装"],
  服装装饰品: ["Apparel Accessories", "clothing accessories", "garment accessories", "服装配饰"],
  个人护理用品: ["Personal Care Products", "personal care items", "toiletries", "个人护理"],
  工程机械: ["Construction Machinery", "construction equipment", "construction machines"],
  工具产品: ["Tools", "tool products", "hand tools", "power tools", "工具"],
  化工产品制品: ["Chemical Products", "industrial chemicals", "化工产品"],
  家居日用品: ["Everyday Household Goods", "household goods", "household supplies", "家庭日用品", "家居用品"],
  家居装饰品: ["Home Décor", "home decorations", "decorative home accessories", "家居装饰"],
  家具产品: ["Furniture", "furniture products", "家具"],
  家用电器产品: ["Home Appliances", "household appliances", "家用电器"],
  家用纺织品: ["Home Textiles", "household textiles", "家纺"],
  建筑装饰材料产品: ["Building & Decorative Materials", "construction and decoration materials", "building materials", "建筑装饰材料", "建筑材料"],
  节日用品: ["Festive Supplies", "holiday decorations", "festival supplies", "节庆用品"],
  礼品及赠品: ["Gifts & Giveaways", "promotional gifts", "gift products", "礼品赠品"],
  摩托车产品: ["Motorcycles", "motorcycle", "摩托车"],
  汽车配件制品产品: ["Automotive Parts & Accessories", "automotive parts", "auto parts", "car accessories", "汽车配件", "汽配"],
  食品及保健品: ["Food & Health Products", "food and health supplements", "foods and health products", "食品保健品"],
  陶瓷制品产品: ["Ceramic Products", "ceramics", "陶瓷制品"],
  体育及旅游休闲产品: ["Sports, Travel & Leisure Products", "sporting goods", "sports equipment", "travel and leisure products", "体育用品"],
  铁石制品: ["Iron & Stone Products", "iron and stoneware", "铁制品", "石制品"],
  玩具产品制品: ["Toys", "toy products", "玩具"],
  卫浴产品: ["Bathroom & Sanitary Fixtures", "bathroom fixtures", "sanitary ware", "sanitaryware", "卫浴洁具", "卫浴"],
  五金制品产品: ["Hardware Products", "metal hardware", "五金制品", "五金产品"],
  箱包制品及皮具产品: ["Luggage, Bags & Leather Goods", "luggage", "leather goods", "箱包皮具"],
  小型机械产品: ["Small Machinery", "small machines", "small machinery and equipment", "小型机械"],
  鞋子: ["Footwear", "shoes", "鞋类"],
  新能源产品: ["New Energy Products", "renewable energy products", "new energy equipment", "新能源"],
  医疗器械及保健品: ["Medical Devices & Health Products", "medical devices", "medical equipment", "医疗器械"],
  婴童产品制品: ["Baby & Children’s Products", "baby and child products", "baby products", "children's products", "婴童产品", "母婴用品"],
  浴室用品: ["Bathroom Supplies", "bath accessories", "bathroom accessories"],
  园林园艺产品: ["Garden & Horticultural Products", "horticultural products", "gardening supplies", "园艺产品", "园艺用品"],
  照明灯具产品: ["Lighting & Fixtures", "lighting fixtures", "lighting products", "照明灯具"],
  钟表产品: ["Clocks & Watches", "watches and clocks", "clocks", "watches", "钟表"],
  自行车产品: ["Bicycles", "bicycle", "自行车"],
};

export function getLeadCatalogCategoryKeywords(category: string): readonly string[] {
  return Object.hasOwn(cantonFairLabels, category) ? cantonFairLabels[category] : [];
}

export function getLeadCatalogCategoryLabel(category: string, language: AppLanguage): string {
  return language === "en" ? getLeadCatalogCategoryKeywords(category)[0] ?? category : category;
}

export function getLeadCatalogExactCategories(query: string): string[] {
  const normalized = query.trim().toLowerCase();
  return Object.entries(cantonFairLabels)
    .filter(([, [label]]) => label.toLowerCase() === normalized)
    .map(([category]) => category);
}
