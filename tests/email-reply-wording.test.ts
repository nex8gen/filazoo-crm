import assert from "node:assert/strict";
import test from "node:test";
import { emailSubject } from "../lib/email-addresses.ts";
import { customerReplyBody, customerReplyContextMessage, customerReplySubject } from "../lib/email-reply-wording.ts";

test("outgoing replies use neutral inquiry subjects without removing legitimate store references", () => {
  assert.equal(emailSubject("Shopify enquiry from Ace Hardware", "reply"), "Re: Filament inquiry");
  assert.equal(customerReplySubject("Re: Shopify B2B enquiry form — black PETG"), "Re: Filament inquiry — black PETG");
  assert.equal(customerReplySubject("Meta enquiry from David"), "Filament inquiry");
  assert.equal(emailSubject("Shopify order #142", "reply"), "Re: Shopify order #142");
  assert.equal(customerReplySubject("Shopify contact form: configuration error"), "Shopify contact form: configuration error");
  assert.equal(emailSubject("Shopify enquiry from Ace Hardware", "forward"), "Fwd: Shopify enquiry from Ace Hardware");
});

test("reply context keeps submitted details and excludes generated source boilerplate", () => {
  const input = {
    subject: "Shopify enquiry from Ace Hardware", direction: "inbound",
    body: "A customer submitted the Shopify B2B enquiry form.\n\nBusiness type: Retail\nEstimated monthly volume: 100 kg\nShopify tags: lead-import, b2b",
  };
  assert.deepEqual(customerReplyContextMessage(input), {
    ...input, subject: "Filament inquiry", body: "Business type: Retail\nEstimated monthly volume: 100 kg",
  });
  assert.equal(customerReplyContextMessage({ body: "Can you help with Shopify order #142?" }).body, "Can you help with Shopify order #142?");
});

test("generated wording omits intake channel mentions and preserves the requested details", () => {
  assert.equal(customerReplyBody("Thanks for reaching out through our Shopify B2B enquiry form. We offer PLA in 1 kg spools."), "Thanks for reaching out. We offer PLA in 1 kg spools.");
  assert.equal(customerReplyBody("Thank you for submitting your Meta lead form. I can check the shipping cost."), "Thank you for getting in touch. I can check the shipping cost.");
  assert.equal(customerReplyBody("Hi Karlo (Shopify lead),\n\nThanks for contacting us via Shopify."), "Hi Karlo,\n\nThanks for contacting us.");
  assert.equal(customerReplyBody("I can take a look at your Shopify order #142."), "I can take a look at your Shopify order #142.");
  assert.equal(customerReplyBody("I can help you configure your Shopify contact form."), "I can help you configure your Shopify contact form.");
});
