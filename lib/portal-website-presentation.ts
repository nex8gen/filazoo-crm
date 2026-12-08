import type { CSSProperties } from "react";
import { portalAccentForeground } from "./portal-design-defaults.ts";
import type { PortalWebsite } from "./portal-design.ts";
import { portalWebsiteAppearance } from "./portal-website-design.ts";

export type PortalWebsitePresentation = {
  accent?: string;
  website?: Pick<PortalWebsite, "appearance">;
};

export function portalWebsitePresentation(design: PortalWebsitePresentation = {}) {
  const { colorScheme, font, language, background, color } = portalWebsiteAppearance(design);
  const accent = design.accent && /^#[0-9a-f]{6}$/i.test(design.accent) ? design.accent : "#2563eb";
  return {
    lang: language,
    "data-site-mode": colorScheme,
    "data-site-font": font,
    style: {
      "--website-accent": accent,
      "--website-on-accent": portalAccentForeground(accent, { ensureTextContrast: true }),
      "--website-background": background,
      "--website-foreground": color,
    } as CSSProperties,
  };
}

const chineseWebsiteUi = {
  "Home": "首页",
  "Blog": "博客",
  "Back to blog": "返回博客",
  "No visible blog posts": "没有可见的博客文章",
  "Product catalog": "产品目录",
  "Products": "产品",
  "Browse all products": "浏览全部产品",
  "Search products": "搜索产品",
  "Part number search": "产品编号搜索",
  "Help": "帮助",
  "Chat support": "在线客服",
  "Register": "注册",
  "Request a trade account": "申请企业客户账户",
  "Sign in / Register": "登录 / 注册",
  "Sign in": "登录",
  "Sign up": "注册",
  "Sign out": "退出登录",
  "Email address": "邮箱地址",
  "Password": "密码",
  "Confirm password": "确认密码",
  "Use 12–72 characters with uppercase, lowercase, a number, and a symbol.": "使用 12–72 个字符，并包含大小写字母、数字和符号。",
  "Passwords do not match.": "两次输入的密码不一致。",
  "Please wait…": "请稍候…",
  "Something went wrong. Please try again.": "操作失败，请重试。",
  "Sign in or create a customer account.": "登录或创建客户账户。",
  "Go to your account": "前往您的账户",
  "Received an invoice? Open the secure link or scan the QR code on your invoice.": "已收到发票？请打开安全链接或扫描发票上的二维码。",
  "Invoices": "发票",
  "No invoices are linked to your account yet.": "您的账户尚未关联发票。",
  "Open invoice": "打开发票",
  "Link invoice": "关联发票",
  "To link an invoice, sign in using its secure link on this domain, then reload this page in the same browser.": "如需关联发票，请使用同一域名下的发票安全链接登录，然后在同一浏览器中刷新此页面。",
  "Contact sales": "联系销售",
  "Email us": "邮件联系我们",
  "Product name, SKU, or material": "产品名称、编号或材料",
  "Clear search": "清除搜索",
  "Back to products": "返回产品目录",
  "SKU": "产品编号",
  "Diameter": "直径",
  "Weight": "重量",
  "Colors": "颜色",
  "Request a quote": "询价",
  "Quote cart": "询价清单",
  "Add to quote cart": "加入询价清单",
  "Close quote cart": "关闭询价清单",
  "Decrease quantity": "减少数量",
  "Increase quantity": "增加数量",
  "Remove product": "移除产品",
  "The quote cart is full. Remove a product to add another.": "询价清单已满，请移除一个产品后再添加。",
  "Copy quote request": "复制询价内容",
  "Quote request copied.": "已复制询价内容。",
  "Quote request": "询价内容",
  "Add products from the catalog to request a quote.": "从产品目录添加产品后即可询价。",
  "Email quote request": "发送询价邮件",
  "Quantity requested": "所需数量",
  "Delivery location": "收货地点",
  "Requirements": "具体要求",
  "Product catalog pages": "产品目录分页",
  "Previous page": "上一页",
  "Next page": "下一页",
  "No active products to display.": "暂无已启用的产品。",
  "No products match your search.": "未找到匹配的产品。",
  "The product catalog is temporarily unavailable.": "产品目录暂时无法访问。",
  "Skip to content": "跳至内容",
  "Website pages": "网站页面",
  "Submenu for": "子菜单 ·",
  "Customer account": "客户账户",
  "Customer account access": "客户账户访问",
  "Your customer account": "您的客户账户",
  "Open the secure link shared by your team or scan the QR code on your invoice.": "请打开团队分享的安全链接，或扫描发票上的二维码。",
  "Open the secure link shared by your sales team, or scan the QR code on your invoice, to view your orders, invoices, and messages.": "请打开销售团队分享的安全链接，或扫描发票上的二维码，即可查看订单、发票和消息。",
  "Contact your team": "联系您的团队",
  "Back to website": "返回网站",
  "Back to home": "返回首页",
  "This page isn’t available": "此页面不可用",
  "Footer navigation": "页脚导航",
};

export function portalWebsiteText(language: "en" | "zh-CN", text: keyof typeof chineseWebsiteUi) {
  return language === "zh-CN" ? chineseWebsiteUi[text] : text;
}
