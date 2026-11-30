/** Only direct requests to prepare an invoice need the Chat -> Agent handoff. */
export function isInvoiceCreationRequest(text: string) {
  const request = text.trim();
  if (/^(?:don't|do not|never|how|explain|example|hypothetical)\b/i.test(request) || /^(?:请)?(?:不要|别|不需要|如何|怎么|怎样|示例|举例)/.test(request)) return false;
  if (/^(?:请|帮我|可以|能否|能不能|我想|我要)?[\s\S]{0,12}(?:创建|开具|生成|制作)[\s\S]{0,40}发票/.test(request)) return true;
  return /^(?:(?:can|could|would|will)\s+(?:you\s+)?|(?:i\s+(?:want|need|would like)\s+(?:you\s+)?to\s+)|(?:please\s+)|(?:help\s+me\s+))?(?:please\s+)?(?:create|make|prepare|draft)\s+(?:(?:a|an|the|draft|new|proforma|pro forma|sales|tax)\s+)*(?:invoice|invoices|invioce|inovice)\b/i.test(request);
}

/** Match direct requests for a new CRM company or contact. */
export function isCustomerCreationRequest(text: string) {
  const request = text.trim();
  const chinese = /^(?:(?:请|請|帮我|幫我|可以|能否|能不能|我想|我要|给我|給我)\s*)*(?:新建|新增|添加|创建|創建|录入|錄入)\s*(?:一个|一個|一位|一家|新)?(?:客户|客戶|公司|联系人|聯絡人|聯繫人)/.exec(request);
  if (chinese) return !/^(?:地址|备注|備註|标签|標籤|分群|分析|报告|報告|任务|任務|到(?:分群|标签|標籤|名单|名單))/.test(request.slice(chinese[0].length).trimStart());

  const instruction = /^(?:(?:can|could|would|will)\s+(?:you\s+)?|i\s+(?:want|need|would like)\s+(?:you\s+)?to\s+|please\s+|help\s+me\s+)?(?:please\s+)?(?:add|create|register|set\s+up)\s+/i.exec(request);
  if (!instruction) return false;
  const target = request.slice(instruction[0].length);
  const entity = /^(?:(?:a|an|the|new|another)\s+)*(?:customers?|cusotmer|costomer|costumer|custmer|compan(?:y|ies)|compay|contacts?)\b/i.exec(target);
  if (!entity) {
    return !/^(?:(?:a|an|the)\s+)?(?:notes?|tasks?|orders?|invoices?|quotes?|emails?|tags?|segments?)\b/i.test(target)
      && /\bas\s+(?:(?:a|an|new)\s+)*(?:customer|company|contact)\b/i.test(target);
  }
  const details = target.slice(entity[0].length).trimStart();
  return !/^(?:address(?:es)?|notes?|segments?|tags?|tasks?|orders?|invoices?|quotes?|quotations?|fields?|(?:name|e-?mail)\s+(?:to|in|on))\b/i.test(details)
    && !/^(?:to|into|in)\s+(?!(?:(?:the|our|my|this)\s+)*(?:crm|workspace|companies)\b)/i.test(details);
}
