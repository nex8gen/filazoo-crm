import { Activity, BookOpen, Building2, ClipboardList, FileText, FolderOpen, Globe2, Mail, MessageCircle, Package, Search, Send, ShieldCheck, Sparkles, Tags, Workflow } from "lucide-react";

export const categories = ["All features", "CRM & inbox", "AI & automation", "Orders & operations"] as const;

export const features = [
  { title: "Company & contact records", text: "Keep buyer profiles, notes, contacts, and conversation history together.", icon: Building2, category: "CRM & inbox" },
  { title: "Connected inboxes", text: "Connect personal or shared mailboxes, translate messages, and draft replies with customer context.", icon: Mail, category: "CRM & inbox" },
  { title: "Lead assignment & tagging", text: "Assign account owners and use tags and segments to organize your buyers.", icon: Tags, category: "CRM & inbox" },
  { title: "Lead capture & messaging", text: "Bring in Shopify inquiries and Meta leads, and manage supported social conversations.", icon: MessageCircle, category: "CRM & inbox", status: "Limited access" },
  { title: "AI workspace assistant", text: "Summarize conversations, research companies, and prepare replies or proposed CRM updates.", icon: Sparkles, category: "AI & automation" },
  { title: "AI lead discovery", text: "Research potential business buyers and find publicly available contact details.", icon: Search, category: "AI & automation", status: "Beta" },
  { title: "Visual workflows", text: "Combine triggers, waits, conditions, replies, handoff tasks, and alerts. Review runs and retry when needed.", icon: Workflow, category: "AI & automation" },
  { title: "Email campaigns", text: "Target buyer segments, personalize promotional emails, and schedule sends from a connected mailbox.", icon: Send, category: "AI & automation" },
  { title: "Products & quantity pricing", text: "Manage variants, SKUs, availability, and price breaks for different order quantities.", icon: Package, category: "Orders & operations" },
  { title: "Catalogs & quotations", text: "Match products to buyers, generate catalog PDFs, and share customer-specific quotes.", icon: BookOpen, category: "Orders & operations" },
  { title: "Purchase orders & shipping", text: "Create draft orders, confirm them, and track shipments and fulfillment.", icon: ClipboardList, category: "Orders & operations" },
  { title: "Invoices & payment records", text: "Prepare draft and commercial invoices, share PDFs, and record customer payments.", icon: FileText, category: "Orders & operations" },
  { title: "Customer portals", text: "Publish a customer website, connect a custom domain, and give buyers access to their orders and invoices.", icon: Globe2, category: "Orders & operations", status: "Beta" },
  { title: "Files & templates", text: "Organize sales documents, preview PDFs, and reuse email templates and attachments.", icon: FolderOpen, category: "Orders & operations" },
  { title: "Tasks & reporting", text: "Assign work, set reminders, and review or export sales activity and workspace reports.", icon: Activity, category: "CRM & inbox" },
  { title: "Workspace roles & AI access", text: "Manage team roles, customer assignments, and AI data settings. See credit usage by workspace.", icon: ShieldCheck, category: "AI & automation" },
] as const;

export const faqs = [
  ["Who is NewAI built for?", "NewAI is built for B2B sales teams, suppliers, and wholesalers who manage buyer relationships and sell from a product catalog. It connects the work from qualifying a buyer through quoting, orders, and invoicing."],
  ["Can I connect my existing business email?", "Yes. NewAI supports Gmail and Google Workspace, NetEase Lingxi Office, and compatible SMTP/IMAP accounts. Use your provider’s supported authentication settings to connect a personal or shared mailbox."],
  ["How much can the AI see?", "Team members who aren’t admins can grant AI access to their currently assigned customers and those customers’ conversations. Administrators can grant access within their current workspace, including accessible staff mailbox correspondence. Workspace AI settings apply in both cases."],
  ["Can I automate follow-ups?", "Yes. Use the visual workflow builder to combine triggers, delays, conditions, follow-up emails, and team tasks. Preview your workflow before activation. Live email actions require a connected sending mailbox and an eligible recipient."],
  ["Can I quote different prices by quantity?", "Yes. Set quantity-based pricing and variants in your product catalog, then create a buyer-specific quotation. An accepted quotation can become a draft purchase order for your team to confirm."],
  ["What is included with my plan?", "Starter, Pro, and Business are workspace plans. They differ in member capacity, records, mailboxes, workflows, storage, and monthly AI credits. Use the pricing comparison for current allowances and billing details."],
] as const;
