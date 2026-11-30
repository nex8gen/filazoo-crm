import assert from "node:assert/strict";
import test from "node:test";
import { isCustomerCreationRequest, isInvoiceCreationRequest } from "../lib/ai/assistant-intent.ts";

test("recognizes direct invoice work including the reported request and ordinary spelling errors", () => {
  for (const text of ["can create a invoice for abe m for pla basic 500 qty", "Can you create an invoice for Abe?", "Please prepare a draft invoice", "I want to create an invioce", "Create an invoice without sending it", "Create an invoice, do not email it", "帮我创建发票"]) assert.equal(isInvoiceCreationRequest(text), true, text);
  for (const text of ["How can I create an invoice?", "Don't create an invoice", "Explain how to create an invoice", "Show an example invoice", "Did you create the invoice?", "Can you summarize this page?", "Create a task to review the invoice", "不要创建发票", "请不要创建发票", "如何创建发票"]) assert.equal(isInvoiceCreationRequest(text), false, text);
});

test("customer creation recognizes direct add requests and leaves advice, lookup, and related records in Chat", () => {
  const creationRequests = [
    "can you add cusotmer name alex from microsoft company email alex@microsoft.com",
    "Please create a company called Microsoft",
    "Can you add a new contact for Microsoft?",
    "I need you to add Microsoft as a customer",
    "Add a customer to our CRM",
    "Create a customer named Alex, do not send an email",
    "请帮我添加客户，姓名是 Alex",
  ];
  const otherRequests = [
    "Find the customer Alex",
    "How do I add a company?",
    "Tell me if you can add a customer",
    "Please don't add a customer",
    "Did you add the company?",
    "Can you add a customer note for Alex?",
    "Can you add a company address to this invoice?",
    "Add the customer to the Wholesale segment",
    "Add a task to register Alex as a customer",
    "Add the customer name to the invoice",
    "如何添加客户？",
    "请不要添加客户",
    "请添加客户备注",
  ];
  for (const text of creationRequests) assert.equal(isCustomerCreationRequest(text), true, text);
  for (const text of otherRequests) assert.equal(isCustomerCreationRequest(text), false, text);
});
