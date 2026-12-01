"""Load the Canton Fair buyer XLS archive into the shared company directory.

Python 3.11+: python -m pip install xlrd==2.0.2 Babel==2.18.0
Preview: python scripts/import-lead-company-catalog.py "<archive>.zip"
Apply: add --apply with the CRM Supabase URL and server key in the environment.
Existing directory: add --details-only to backfill profiles and contacts.
"""

import argparse
from collections import Counter
from hashlib import sha256
from http.client import HTTPConnection, HTTPSConnection, HTTPException
from io import StringIO
import json
from math import isfinite
import os
from pathlib import Path, PurePosixPath
import re
import sys
import unicodedata
from urllib.parse import urlsplit
from zipfile import BadZipFile, ZipFile

import xlrd
from babel import Locale


SOURCE_PREFIX = "canton-fair-140"
COMPANY_COLUMNS = ("companymane", "companyname", "companynameen", "公司名称", "公司名")
COUNTRY_COLUMNS = ("state", "来自国家", "地区", "regareacn2", "regareaen2")
WEBSITE_COLUMNS = ("website", "www", "网址")
CONTACT_COLUMNS = ("contactgroup", "forcontact", "联系人")
CONTACT_NAME_COLUMNS = (*CONTACT_COLUMNS, "dszen")
EMAIL_COLUMNS = ("email", "电子邮箱", "电子邮件")
PHONE_COLUMNS = ("phone", "tel", "联系电话")
FAX_COLUMNS = ("fax", "传真")
ADDRESS_COLUMNS = ("address", "adden", "联系地址", "地址")
POSTAL_COLUMNS = ("zip", "postcode")
PRODUCT_COLUMNS = ("procurementofproducts", "mainproducten", "mainproductcn", "采购产品类别", "需求产品", "需求商品名称", "采购清单")
COUNTRY_VARIANTS = {
    "USA": "US", "United States of America": "US", "UK": "GB", "Great Britain": "GB",
    "UAE": "AE", "阿联酋": "AE", "Burma": "MM", "White Russia": "BY", "Turkey": "TR",
    "香港": "HK", "中国香港": "HK", "香港特别行政区": "HK", "Hong Kong China": "HK",
    "台湾省": "TW", "中国台湾": "TW", "Taiwan China": "TW",
    "澳门": "MO", "中国澳门": "MO", "澳门特别行政区": "MO", "Macao China": "MO",
    "俄罗斯联邦": "RU", "也门共和国": "YE", "捷克共和国": "CZ", "巴勒斯坦": "PS",
    "克罗地亚共和国": "HR", "科特迪瓦共和国": "CI", "斯洛伐克共和国": "SK", "马其顿共和国": "MK",
    "波斯尼亚黑塞哥维那共和国": "BA", "斯洛文尼亚共和国": "SI", "东帝汶民主共和国": "TL",
    "特立尼达和多巴哥共和国": "TT",
}
MARKET_LABELS = {"HK": "Hong Kong", "MO": "Macao", "PS": "Palestine"}
NON_MARKETS = {"EU", "EZ", "QO", "UN", "XX", "XA", "XB", "ZZ"}
EMPTY_NAMES = {"na", "none", "null", "unknown", "unavailable", "anonymous", "individual", "personal", "selfemployed", "无", "个人"}
EMPTY_FIELDS = EMPTY_NAMES | {"0", "nil", "notavailable", "无资料", "暂无", "不详", "未提供"}
NON_COMPANY_HOSTS = {
    "10195.com", "facebook.com", "fb.com", "fb.me", "linkedin.com", "lnkd.in", "instagram.com", "twitter.com", "x.com", "t.co",
    "line.me", "wa.me", "whatsapp.com", "wechat.com", "messenger.com", "t.me", "telegram.me", "telegram.org",
    "signal.me", "skype.com", "discord.com", "discord.gg", "linktr.ee", "about.me", "bit.ly", "tinyurl.com", "goo.gl",
    "tiktok.com", "youtube.com", "youtu.be", "vk.com", "viber.com", "pinterest.com", "weibo.com", "snapchat.com",
    "gmail.com", "hotmail.com", "outlook.com", "live.com", "yahoo.com", "ymail.com", "aol.com",
    "icloud.com", "qq.com", "163.com", "126.com", "sina.com", "mail.ru", "protonmail.com", "example.com",
}
DOMAIN_LABEL = re.compile(r"[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?", re.ASCII)
EMAIL_ADDRESS = re.compile(r"[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+", re.I | re.ASCII)
PHONE_SEPARATOR = re.compile(r"[;,/|\r\n；，、／]+")
PHONE_FORMAT = re.compile(r"(?:\+?[\d\s().-]+)(?:\s*(?:ext\.?|x|#|转)\s*\d{1,8})?", re.I | re.ASCII)


class CatalogImportError(Exception):
    pass


def clean_text(value):
    if not isinstance(value, str):
        return ""
    value = "".join(char for char in unicodedata.normalize("NFKC", value) if not unicodedata.category(char).startswith("C") or char.isspace())
    return " ".join(value.split())


def label_key(value):
    return "".join(char for char in unicodedata.normalize("NFKD", clean_text(value)).casefold() if char.isalnum())


def country_labels():
    existing = Path(__file__).resolve().parents[1] / "lib" / "country-codes.json"
    english = Locale.parse("en").territories
    labels = {code: MARKET_LABELS.get(code, label) for code, label in english.items() if len(code) == 2 and code not in NON_MARKETS}
    aliases = {label_key(name): code.upper() for name, code in json.loads(existing.read_text("utf-8")).items() if code.upper() in labels}
    for locale in ("en", "zh_Hans", "zh_Hant"):
        for code, label in Locale.parse(locale).territories.items():
            if code in labels:
                aliases[label_key(label)] = code
                aliases[code.lower()] = code
    aliases.update({label_key(label): code for label, code in COUNTRY_VARIANTS.items()})
    return {alias: labels[code] for alias, code in aliases.items() if code in labels}


def column_indexes(headers, aliases):
    return [index for alias in aliases for index, header in enumerate(headers) if header == alias]


def company_name(values, columns, contacts):
    contact_names = {label_key(values[index]) for index in contacts}
    for index in columns:
        name = clean_text(values[index])
        key = label_key(name)
        if (key and key not in EMPTY_NAMES and key not in contact_names and len(name) <= 500
                and any(char.isalpha() for char in name) and not re.search(r"[@\\]|https?://|^www\.|^/", name, re.I)):
            return name
    return None


def company_website(value):
    value = clean_text(value)
    if not value or len(value) > 2000 or any(char.isspace() for char in value):
        return None
    if not re.match(r"^[a-z][a-z0-9+.-]*:", value, re.I):
        value = "https://" + value.removeprefix("//")
    try:
        url = urlsplit(value)
        if url.scheme not in {"http", "https"} or url.username or url.password or url.port not in {None, 80, 443}:
            return None
        host = (url.hostname or "").rstrip(".").encode("idna").decode("ascii")
    except (UnicodeError, ValueError):
        return None
    parts = host.split(".")
    if (len(host) > 253 or len(parts) < 2 or not parts[-1][0:1].isalpha()
            or parts[-1] in {"local", "localhost", "internal", "test", "example", "invalid", "onion"}
            or any(not DOMAIN_LABEL.fullmatch(part) for part in parts)
            or any(host == denied or host.endswith("." + denied) for denied in NON_COMPANY_HOSTS)):
        return None
    return f"{url.scheme}://{host}"


def company_identity(name, country):
    # Retain word boundaries and legal suffixes so neighboring businesses stay distinct.
    normalized = " ".join(re.findall(r"[^\W_]+", unicodedata.normalize("NFKC", name).casefold()))
    return f"{SOURCE_PREFIX}:company:{digest(normalized, country)}"


def digest(*parts):
    return sha256(json.dumps(parts, ensure_ascii=False, separators=(",", ":")).encode("utf-8")).hexdigest()


def detail_text(value):
    # xlrd exposes numeric cells as floats. Keep exact integers without a .0
    # suffix, and retain leading zeros when the source used a text cell.
    if isinstance(value, (int, float)) and isfinite(value) and abs(value) < 10**16 and value == int(value):
        value = str(int(value))
    result = clean_text(value)
    key = label_key(result)
    return result if key and key not in EMPTY_FIELDS else ""


def field_values(values, columns):
    return list(dict.fromkeys(value for index in columns if (value := detail_text(values[index]))))


def email_values(values, columns):
    emails = (match.group().lower() for value in field_values(values, columns) for match in EMAIL_ADDRESS.finditer(value))
    return list(dict.fromkeys(email for email in emails if len(email) <= 320))


def standalone_email(value):
    if not EMAIL_ADDRESS.fullmatch(value) or len(value) > 254:
        return None
    local, domain = value.rsplit("@", 1)
    suffix = domain.rsplit(".", 1)[-1].lower()
    if (len(local) > 64 or local.startswith(".") or local.endswith(".") or ".." in local
            or not re.fullmatch(r"[a-z]{2,63}", suffix)
            or suffix in {"example", "invalid", "localhost", "test"}
            or domain.lower() in {"example.com", "example.net", "example.org"}
            or any(not DOMAIN_LABEL.fullmatch(label.lower()) for label in domain.split("."))):
        return None
    return value.lower()


def recover_email_values(values, email_columns, website_columns):
    # Repair only a whole address. A website cell can contain a misplaced
    # email, but usernames in URLs and prose are not contact details.
    repaired = (re.sub(r" *(?P<separator>[@.]) *", r"\g<separator>", value)
                for value in field_values(values, email_columns))
    candidates = (*repaired, *field_values(values, website_columns))
    return list(dict.fromkeys(email for value in candidates if (email := standalone_email(value))))


def phone_values(values, columns):
    numbers = {}
    for index in columns:
        value = values[index]
        segments = PHONE_SEPARATOR.split(value) if isinstance(value, str) else [value]
        for segment in segments:
            number = detail_text(segment)
            digits = re.sub(r"\D", "", number)
            if 6 <= len(digits) <= 24 and len(set(digits)) > 1 and PHONE_FORMAT.fullmatch(number):
                numbers.setdefault(digits, number)
    return list(numbers.values())


def collect_company_details(profiles, contact_records, company_key, values, detail_columns):
    addresses = field_values(values, detail_columns["addresses"])
    postal_codes = field_values(values, detail_columns["postal_codes"])
    products = field_values(values, detail_columns["products"])
    if addresses or postal_codes or products:
        profile = profiles.setdefault(company_key, {"company_key": company_key, "addresses": {}, "postal_codes": {}, "products": {}})
        for field, additions in (("addresses", addresses), ("postal_codes", postal_codes), ("products", products)):
            for value in additions:
                profile[field].setdefault(value.casefold(), value)

    names = field_values(values, detail_columns["names"])
    # Keep the source order and separate different names listed together on one
    # buyer record. No source column identifies a contact-specific job title.
    name = " / ".join(dict.fromkeys(value for value in names if any(char.isalpha() for char in value) and "@" not in value)) or None
    emails = email_values(values, detail_columns["emails"])
    phones = phone_values(values, detail_columns["phones"])
    faxes = phone_values(values, detail_columns["faxes"])
    recovered = [] if emails else recover_email_values(values, detail_columns["emails"], detail_columns["websites"])
    if name or emails or phones or faxes or recovered:
        # Keep prior keys stable so a recovered address fills the existing
        # contact. Distinguish by email when it is the sole contact detail.
        identity_emails = emails if name or phones or faxes else emails or recovered
        signature = [name.casefold() if name else None, sorted(identity_emails),
                     sorted(re.sub(r"\D", "", phone) for phone in phones),
                     sorted(re.sub(r"\D", "", fax) for fax in faxes)]
        source_key = f"{SOURCE_PREFIX}:contact:{digest(company_key, *signature)}"
        contact = contact_records.setdefault(source_key, {"source_key": source_key, "company_key": company_key,
                                                          "name": name, "role": None, "emails": emails, "phones": phones, "faxes": faxes})
        if recovered:
            contact["emails"] = list(dict.fromkeys([*contact["emails"], *recovered]))


def read_catalog(path):
    labels = country_labels()
    records = {}
    profiles = {}
    contact_records = {}
    skipped = Counter()
    unmapped_countries = set()
    source_rows = 0
    duplicate_rows = 0
    with ZipFile(path, metadata_encoding="gb18030") as archive:
        books = sorted((entry for entry in archive.infolist() if entry.filename.lower().endswith(".xls")), key=lambda entry: entry.filename)
        if not books or len(books) > 100 or sum(book.file_size for book in books) > 200_000_000:
            raise CatalogImportError("Expected a Canton Fair archive of up to 100 Excel files and 200 MB uncompressed.")
        for book_number, entry in enumerate(books, 1):
            stem = PurePosixPath(entry.filename.replace("\\", "/")).stem
            category = clean_text(stem.removeprefix("140届"))
            if stem == stem.removeprefix("140届") or not 1 <= len(category) <= 160:
                raise CatalogImportError(f"Unrecognized category filename for workbook {book_number}.")
            try:
                book = xlrd.open_workbook(file_contents=archive.read(entry), logfile=StringIO(), on_demand=True)
                for sheet in book.sheets():
                    if sheet.nrows == 0:
                        continue
                    source_rows += sheet.nrows - 1
                    headers = [label_key(clean_text(value).split("数据由", 1)[0]) for value in sheet.row_values(0)]
                    names = column_indexes(headers, COMPANY_COLUMNS)
                    countries = column_indexes(headers, COUNTRY_COLUMNS)
                    if not countries:
                        raise CatalogImportError(f"Country column missing in workbook {book_number}.")
                    if not names:
                        skipped["sheetHasNoCompanyColumn"] += sheet.nrows - 1
                        continue
                    sites = column_indexes(headers, WEBSITE_COLUMNS)
                    contacts = column_indexes(headers, CONTACT_COLUMNS)
                    detail_columns = {field: column_indexes(headers, columns) for field, columns in (
                        ("addresses", ADDRESS_COLUMNS), ("postal_codes", POSTAL_COLUMNS), ("products", PRODUCT_COLUMNS),
                        ("names", CONTACT_NAME_COLUMNS), ("emails", EMAIL_COLUMNS),
                        ("phones", PHONE_COLUMNS), ("faxes", FAX_COLUMNS),
                    )}
                    detail_columns["websites"] = sites
                    for row_number in range(1, sheet.nrows):
                        values = sheet.row_values(row_number)
                        name = company_name(values, names, contacts)
                        if not name:
                            skipped["missingOrInvalidCompanyName"] += 1
                            continue
                        country_keys = [label_key(values[index]) for index in countries]
                        matches = {labels[key] for key in country_keys if key in labels}
                        if len(matches) != 1:
                            if len(matches) > 1:
                                skipped["conflictingCountryColumns"] += 1
                            else:
                                skipped["missingOrUnmappedCountry"] += 1
                                unmapped_countries.update(key for key in country_keys if key)
                            continue
                        country = matches.pop()
                        website = next((site for index in sites if (site := company_website(values[index]))), None)
                        company_key = company_identity(name, country)
                        source_key = f"{SOURCE_PREFIX}:membership:{digest(company_key, category)}"
                        record = {"source_key": source_key, "company_key": company_key, "name": name,
                                  "country": country, "category": category, "website": website}
                        existing = records.get(source_key)
                        if existing:
                            duplicate_rows += 1
                            if not existing["website"] and website:
                                existing["website"] = website
                        else:
                            records[source_key] = record
                        collect_company_details(profiles, contact_records, company_key, values, detail_columns)
            except (xlrd.XLRDError, UnicodeError, IndexError, ValueError) as error:
                raise CatalogImportError(f"Unable to read XLS workbook {book_number} ({type(error).__name__}).") from None

    if not records or source_rows != len(records) + duplicate_rows + sum(skipped.values()):
        raise CatalogImportError("Source rows did not reconcile to directory records and skipped rows.")
    directory = list(records.values())
    company_profiles = [{**profile, **{field: list(profile[field].values()) for field in ("addresses", "postal_codes", "products")}}
                        for profile in profiles.values()]
    company_contacts = list(contact_records.values())
    return directory, company_profiles, company_contacts, {
        "workbooks": len(books), "sourceRows": source_rows, "directoryRows": len(directory),
        "companies": len({record["company_key"] for record in directory}),
        "countriesAndMarkets": len({record["country"] for record in directory}),
        "categories": len({record["category"] for record in directory}),
        "rowsWithWebsite": sum(bool(record["website"]) for record in directory),
        "duplicateCategoryRows": duplicate_rows, "skippedRows": sum(skipped.values()),
        "skipReasons": dict(skipped), "distinctUnmappedCountryLabels": len(unmapped_countries),
        "companyProfiles": len(company_profiles),
        "companiesWithAddresses": sum(bool(profile["addresses"]) for profile in company_profiles),
        "companiesWithPostalCodes": sum(bool(profile["postal_codes"]) for profile in company_profiles),
        "companiesWithProducts": sum(bool(profile["products"]) for profile in company_profiles),
        "contactRecords": len(company_contacts),
        "companiesWithContacts": len({contact["company_key"] for contact in company_contacts}),
        "contactRecordsWithNames": sum(bool(contact["name"]) for contact in company_contacts),
        "contactRecordsWithEmails": sum(bool(contact["emails"]) for contact in company_contacts),
        "contactRecordsWithPhones": sum(bool(contact["phones"]) for contact in company_contacts),
        "contactRecordsWithFaxes": sum(bool(contact["faxes"]) for contact in company_contacts),
    }


def save_catalog(tables):
    try:
        endpoint = urlsplit(os.environ.get("NEXT_PUBLIC_SUPABASE_URL", ""))
        key = os.environ.get("SUPABASE_SECRET_KEY") or os.environ.get("SUPABASE_SERVICE_ROLE_KEY")
        host, port = endpoint.hostname, endpoint.port
        local = host in {"localhost", "127.0.0.1", "::1"}
        if (not key or not host or endpoint.username or endpoint.password or endpoint.path not in {"", "/"}
                or endpoint.query or endpoint.fragment or (endpoint.scheme != "https" and not (local and endpoint.scheme == "http"))):
            raise ValueError
    except ValueError:
        raise CatalogImportError("Supply a Supabase project URL and server key in the environment before using --apply.") from None

    headers = {"apikey": key, "Content-Type": "application/json", "Content-Profile": "public", "x-crm-control": "1",
               "Prefer": "resolution=merge-duplicates,return=representation"}
    if not key.startswith("sb_secret_"):
        headers["Authorization"] = "Bearer " + key
    connection_type = HTTPSConnection if endpoint.scheme == "https" else HTTPConnection
    connection = connection_type(host, port, timeout=35)
    batch_size = 750
    verified = {}
    try:
        for table, key_field, records in tables:
            path = f"/rest/v1/{table}?on_conflict={key_field}&select={key_field}"
            for start in range(0, len(records), batch_size):
                batch = records[start : start + batch_size]
                try:
                    content = json.dumps(batch, ensure_ascii=False).encode("utf-8")
                    connection.request("POST", path, content, headers)
                    response = connection.getresponse()
                    body = response.read()
                    if not 200 <= response.status < 300:
                        raise CatalogImportError(f"Import into {table} stopped after verifying {start} rows (HTTP {response.status}). The same command can safely resume.")
                    saved_keys = {row[key_field] for row in json.loads(body)}
                    if saved_keys != {row[key_field] for row in batch}:
                        raise ValueError
                except (HTTPException, OSError, TypeError, KeyError, ValueError):
                    raise CatalogImportError(f"Could not verify {table} past row {start}. The same command can safely resume.") from None
                if (start + batch_size) % 12_000 == 0:
                    print(json.dumps({"table": table, "verifiedRows": start + len(batch)}), flush=True)
            verified[table] = len(records)
            print(json.dumps({"table": table, "verifiedRows": len(records), "complete": True}), flush=True)
    finally:
        connection.close()
    return verified


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("archive", type=Path, help="Canton Fair XLS ZIP archive")
    parser.add_argument("--apply", action="store_true", help="Upsert verified directory records into Supabase")
    parser.add_argument("--details-only", action="store_true", help="Backfill company profiles and contacts into an existing directory")
    args = parser.parse_args()
    try:
        records, profiles, contacts, summary = read_catalog(args.archive)
        print(json.dumps({"mode": "apply" if args.apply else "preview", **summary}), flush=True)
        if args.apply:
            tables = [] if args.details_only else [("lead_catalog_companies", "source_key", records)]
            tables.extend([("lead_catalog_company_profiles", "company_key", profiles), ("lead_catalog_contacts", "source_key", contacts)])
            print(json.dumps({"verifiedTables": save_catalog(tables), "complete": True}), flush=True)
    except CatalogImportError as error:
        parser.exit(1, f"{error}\n")
    except (BadZipFile, OSError, UnicodeError):
        parser.exit(1, "Could not open the supplied ZIP archive.\n")


if __name__ == "__main__":
    main()
