# AI Leads

Open **AI Leads** in the workspace sidebar (`/lead-channel/ai-leads`).

## Company directory search

Use **Find companies** to search by product or company name. Searches cover all countries by default. Select a country to narrow either company or contact results. AI identifies relevant directory categories for a product. When classification is unavailable, the search uses category keywords in English or Chinese. When both product and company-name matches exist, use the result controls to switch between them.

Use **Find contacts** to search by contact name, email address, or company name. Enable **Precise** to require a case-insensitive full match against the selected search fields. The directory totals show distinct companies, contact records, and markets.

The shared directory is visible to app users with an active workspace. Directory results show company name, country, category and website where available. Open a result to see the available address, products, and directory contacts with the supplied email, phone and fax details.

The category search endpoint is `POST /api/ai/leads/catalog`. Company-name and contact searches use `POST /api/ai/leads/catalog/lookup`. The preview loads company and contact details through `GET /api/ai/leads/catalog/[id]`. These endpoints authenticate the current workspace member and page matching records. Contacts stay in the directory and are separate from CRM customer records.

For a new installation, apply `20261201062736_lead_company_catalog.sql`, `20261201071532_lead_catalog_company_contacts.sql`, `20261201073340_lead_catalog_directory_lookup.sql`, and `20261201085810_lead_catalog_optional_country.sql`. To load the archive, install the pinned importer dependencies (`xlrd==2.0.2` and `Babel==2.18.0`) and run `python scripts/import-lead-company-catalog.py "<archive>.zip"` to review the counts. Add `--apply` with `NEXT_PUBLIC_SUPABASE_URL` and the server-only `SUPABASE_SECRET_KEY` (or `SUPABASE_SERVICE_ROLE_KEY`) in the environment. Add `--details-only` when importing company profiles and contacts into an existing directory. The importer verifies each batch and uses stable keys so repeating the import preserves company identities. Rows need a valid company name and a recognized country to match to the directory. Keep the archive outside the repo.

Apply `20261201063932_retire_legacy_ai_lead_searches.sql` alongside the release that removes the former web search API. The migration removes the old save function and revokes app access to its tables while retaining their records and companies already saved in the CRM.
