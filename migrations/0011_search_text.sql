-- Search text: what a record is found by, one line per field with the title
-- first, in lower case and without accents, so "savarza" finds "Sąvarža".
-- Services write it with searchText (src/worker/lib/search.ts) in the same
-- statement as the record. This migration adds the column and fills it for the
-- rows that exist. SQLite lowers only A to Z and knows no accents, so the
-- letters below are replaced one by one. Other letters stay as they were typed
-- and fold when its name or another searched field is saved.

ALTER TABLE products ADD COLUMN search_text TEXT NOT NULL DEFAULT '';
ALTER TABLE contacts ADD COLUMN search_text TEXT NOT NULL DEFAULT '';
ALTER TABLE leads ADD COLUMN search_text TEXT NOT NULL DEFAULT '';
ALTER TABLE deals ADD COLUMN search_text TEXT NOT NULL DEFAULT '';
ALTER TABLE quotes ADD COLUMN search_text TEXT NOT NULL DEFAULT '';
ALTER TABLE invoices ADD COLUMN search_text TEXT NOT NULL DEFAULT '';
ALTER TABLE content_entries ADD COLUMN search_text TEXT NOT NULL DEFAULT '';

CREATE TABLE search_fill (source TEXT, id TEXT, text TEXT, PRIMARY KEY (source, id)) WITHOUT ROWID;
INSERT INTO search_fill SELECT 'products', id, lower(name || char(10) || sku) FROM products;
INSERT INTO search_fill SELECT 'contacts', id, lower(name || char(10) || email || char(10) || company_name || char(10) || phone
  || char(10) || replace(replace(replace(replace(replace(replace(replace(phone, ' ', ''), '+', ''), '-', ''), '(', ''), ')', ''), '.', ''), '/', '')) FROM contacts;
INSERT INTO search_fill SELECT 'leads', id, lower(name || char(10) || email || char(10) || company || char(10) || phone
  || char(10) || replace(replace(replace(replace(replace(replace(replace(phone, ' ', ''), '+', ''), '-', ''), '(', ''), ')', ''), '.', ''), '/', '')) FROM leads;
INSERT INTO search_fill SELECT 'deals', id, lower(title) FROM deals;
INSERT INTO search_fill SELECT 'quotes', id, lower(number) FROM quotes;
INSERT INTO search_fill SELECT 'invoices', id, lower(number || char(10) || iif(json_valid(buyer), COALESCE(json_extract(buyer, '$.name'), ''), '')) FROM invoices WHERE number IS NOT NULL;
INSERT INTO search_fill SELECT 'content_entries', id, lower(title || char(10) || slug) FROM content_entries;

-- Each language rewrites only rows that still have letters outside ASCII.
-- Lithuanian
UPDATE search_fill SET text = replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(
  replace(replace(replace(replace(replace(text,
  'Ą', 'a'), 'ą', 'a'), 'Č', 'c'), 'č', 'c'), 'Ę', 'e'), 'ę', 'e'), 'Ė', 'e'), 'ė', 'e'), 'Į', 'i'), 'į', 'i'), 'Š', 's'),
  'š', 's'), 'Ų', 'u'), 'ų', 'u'), 'Ū', 'u'), 'ū', 'u'), 'Ž', 'z'), 'ž', 'z') WHERE length(text) < length(CAST(text AS BLOB));
-- Latvian
UPDATE search_fill SET text = replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(
  replace(text,
  'Ā', 'a'), 'ā', 'a'), 'Ē', 'e'), 'ē', 'e'), 'Ģ', 'g'), 'ģ', 'g'), 'Ī', 'i'), 'ī', 'i'), 'Ķ', 'k'), 'ķ', 'k'), 'Ļ', 'l'),
  'ļ', 'l'), 'Ņ', 'n'), 'ņ', 'n') WHERE length(text) < length(CAST(text AS BLOB));
-- Estonian and German
UPDATE search_fill SET text = replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(text,
  'Ä', 'a'), 'ä', 'a'), 'Ö', 'o'), 'ö', 'o'), 'Õ', 'o'), 'õ', 'o'), 'Ü', 'u'), 'ü', 'u'), 'ẞ', 'ss'), 'ß', 'ss')
  WHERE length(text) < length(CAST(text AS BLOB));
-- Polish
UPDATE search_fill SET text = replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(
  replace(text,
  'Ć', 'c'), 'ć', 'c'), 'Ł', 'l'), 'ł', 'l'), 'Ń', 'n'), 'ń', 'n'), 'Ó', 'o'), 'ó', 'o'), 'Ś', 's'), 'ś', 's'), 'Ź', 'z'),
  'ź', 'z'), 'Ż', 'z'), 'ż', 'z') WHERE length(text) < length(CAST(text AS BLOB));
-- Nordic
UPDATE search_fill SET text = replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(
  replace(replace(replace(replace(replace(replace(replace(text,
  'Å', 'a'), 'å', 'a'), 'Æ', 'ae'), 'æ', 'ae'), 'Ø', 'o'), 'ø', 'o'), 'Á', 'a'), 'á', 'a'), 'É', 'e'), 'é', 'e'), 'Í', 'i'),
  'í', 'i'), 'Ú', 'u'), 'ú', 'u'), 'Ý', 'y'), 'ý', 'y'), 'Ð', 'd'), 'ð', 'd'), 'Þ', 'th'), 'þ', 'th')
  WHERE length(text) < length(CAST(text AS BLOB));
-- Đ, Œ and the units m² and m³
UPDATE search_fill SET text = replace(replace(replace(replace(replace(replace(text,
  'Đ', 'd'), 'đ', 'd'), 'Œ', 'oe'), 'œ', 'oe'), '²', '2'), '³', '3') WHERE length(text) < length(CAST(text AS BLOB));

UPDATE products SET search_text = f.text FROM search_fill f WHERE f.source = 'products' AND f.id = products.id;
UPDATE contacts SET search_text = f.text FROM search_fill f WHERE f.source = 'contacts' AND f.id = contacts.id;
UPDATE leads SET search_text = f.text FROM search_fill f WHERE f.source = 'leads' AND f.id = leads.id;
UPDATE deals SET search_text = f.text FROM search_fill f WHERE f.source = 'deals' AND f.id = deals.id;
UPDATE quotes SET search_text = f.text FROM search_fill f WHERE f.source = 'quotes' AND f.id = quotes.id;
UPDATE invoices SET search_text = f.text FROM search_fill f WHERE f.source = 'invoices' AND f.id = invoices.id;
UPDATE content_entries SET search_text = f.text FROM search_fill f WHERE f.source = 'content_entries' AND f.id = content_entries.id;
DROP TABLE search_fill;
