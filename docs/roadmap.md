# Roadmap

Every feature and improvement we know of, grouped by MoSCoW: must, should, could and won't. A ticked item is on `main`, with a link to the pull request that shipped it.

Pick an open item, give its line to a coding agent together with `AGENTS.md`, and open a pull request. Open an issue first for anything that adds a table or a module.

| Group | Items | Done |
| --- | --- | --- |
| Must | 53 | 33 |
| Should | 135 | 13 |
| Could | 59 | 0 |
| Won't | 18 | – |

## Must

Without these the kit gives wrong results, loses work or is unsafe to hand to an agent.

### Agents and MCP

- [x] **Truthful tool hints.** Every tool says whether it is read-only, destructive, repeatable or reaches outside, so clients ask before an invoice is issued or a customer is emailed. [#20](https://github.com/aimantas/sistemele/pull/20)
- [x] **Unknown arguments are refused.** A misspelled field gives an error with the closest valid name instead of a silent wrong answer. [#20](https://github.com/aimantas/sistemele/pull/20)
- [x] **Every action has an owner, a token and a channel in the audit log.** You can tell what an agent did from what a person did. [#29](https://github.com/aimantas/sistemele/pull/29)
- [x] **Scoped tokens.** Read-only or read and write, chosen modules, an expiry date. [#28](https://github.com/aimantas/sistemele/pull/28)
- [x] **Tokens cannot take over.** No token creates people, tokens or owners, or changes bank details, unless the owner allowed it. [#28](https://github.com/aimantas/sistemele/pull/28)
- [ ] **A tool for everything the dashboard can do**, with a test that fails when a new route has no tool.
- [ ] **Approvals.** Risky actions an agent prepares wait for a person's Approve.

### Platform, security and data

- [x] **Agents and scripts can use the public API.** The cross-site check protects cookies only, so `POST /api/public/crm/inquiries` works from curl. [#15](https://github.com/aimantas/sistemele/pull/15)
- [x] **Exact line totals.** Fractional quantities are calculated with exact decimals; half a cent rounds up. [#22](https://github.com/aimantas/sistemele/pull/22)
- [x] **Module ids, tool names and metric names are checked at startup**, so a module cannot open its API to the public or hide another's tool. [#32](https://github.com/aimantas/sistemele/pull/32)
- [x] **API errors are always JSON, in plain words.** [#33](https://github.com/aimantas/sistemele/pull/33)
- [ ] **Export and erase a person's data**, with invoices kept and said so.
- [ ] **A change, its audit entry and its events are stored together or not at all.**
- [x] **Errors you can trace**: an unexpected error in the API, a public page or an MCP tool is logged with a code that the answer gives too, without email addresses. [#32](https://github.com/aimantas/sistemele/pull/32)
- [ ] **The other failures can be traced too**: the contact form, the command palette, events and work after the response, and a public page that fails shows a page instead of JSON.
- [ ] **Role, validation and audit tests for every route**, made from the registry, so a new route cannot slip through.
- [x] **A mode without a public website** for internal tools: the address opens the dashboard, nothing is indexed, customer links still work. [#34](https://github.com/aimantas/sistemele/pull/34)
- [x] **No lost first lead.** New leads and quote answers reach every owner by email when no business address is set. [#27](https://github.com/aimantas/sistemele/pull/27)
- [x] **Email says honestly whether it works**: not connected, test sender only, or ready, with a test email to yourself. [#27](https://github.com/aimantas/sistemele/pull/27)
- [x] **The first sign-in explains itself** when setup is unfinished, instead of 'Check your email' for a link that never comes. [#27](https://github.com/aimantas/sistemele/pull/27)

### Dashboard and interface

- [x] **Type 2.5 and get 2.5.** Quantity, discount, VAT and price fields accept decimals as people write them. [#18](https://github.com/aimantas/sistemele/pull/18)
- [x] **The dashboard always loads**; failed numbers and cards say so and offer Try again. [#17](https://github.com/aimantas/sistemele/pull/17)
- [x] **Readable dark mode** on buttons, error messages and the agent setup block. [#21](https://github.com/aimantas/sistemele/pull/21)
- [x] **Broken screens recover.** An error screen with a way back, and one automatic reload after a new version. [#34](https://github.com/aimantas/sistemele/pull/34)
- [ ] **UI tests** that run screens against the real API in `npm test`, plus a script that checks every screen in a browser.
- [ ] **One data table** for every list: sorting, columns, selection, bulk actions, saved views.
- [ ] **Unsaved text is never lost**: a question before leaving, and Cmd+S.
- [ ] **An amount that cannot be read is never saved as 0**, in any form.

### CRM

- [x] **Every open task is visible**, not the first twelve. [#32](https://github.com/aimantas/sistemele/pull/32)
- [ ] **Tasks for people**: assign, due dates, My tasks, edit, reopen, delete.
- [ ] **Quotes and deals agree**: a sent quote never reopens a won deal, an accepted one sets its value.
- [ ] **All deals on the board**, with paging instead of a silent stop at 500.
- [x] **A lead converts once**, completely or not at all. [#34](https://github.com/aimantas/sistemele/pull/34)
- [ ] **Companies as records**, with several people each.

### Quotes

- [x] **Sending tells the truth**: the customer link always appears, and a failed email says so. [#19](https://github.com/aimantas/sistemele/pull/19)
- [x] **A sent quote cannot change by accident**, even when two people act at once. [#26](https://github.com/aimantas/sistemele/pull/26)

### Invoices

- [x] **Issuing is all or nothing**: the issued invoice is exactly the draft that was checked, in date order. [#34](https://github.com/aimantas/sistemele/pull/34)
- [x] **Gap-free numbers stay gap-free**: quotes and invoices cannot share a series. [#34](https://github.com/aimantas/sistemele/pull/34)
- [ ] **Missing seller or buyer details are caught before issuing**, and no invoice ever goes out in the demo seller's name.
- [ ] **Void, correct and delete drafts over MCP.**
- [ ] **Export for the accountant** with VAT per rate.
- [x] **A payment is recorded once**: the dialog closes and says what was saved, instead of offering the rest as the next payment. [#33](https://github.com/aimantas/sistemele/pull/33)

### Catalog and stock

- [ ] **Members cannot change what the website shows** without an admin.
- [x] **Stock follows every issued invoice**, however many lines it has. [#34](https://github.com/aimantas/sistemele/pull/34)
- [x] **Long names and long searches work**, such as a 59-letter title or a search of 25 letters ž. [#33](https://github.com/aimantas/sistemele/pull/33)
- [x] **Search ignores accents**: 'savarza' finds 'Sąvarža', in every module. [#33](https://github.com/aimantas/sistemele/pull/33)

### Website and content

- [x] **The contact form keeps what you typed** and says what to fix; the anti-spam check really shows. [#23](https://github.com/aimantas/sistemele/pull/23)
- [x] **Two editors cannot overwrite each other.** [#34](https://github.com/aimantas/sistemele/pull/34)
- [x] **No page can slow the site down**: the Markdown renderer is linear. [#32](https://github.com/aimantas/sistemele/pull/32)
- [x] **Menu, focus and skip link that work on every phone**, without JavaScript. [#32](https://github.com/aimantas/sistemele/pull/32)

### Developer experience

- [x] **A module scaffold to be proud of**: give it a list of fields and get the table, API, tools, pages and tests. [#30](https://github.com/aimantas/sistemele/pull/30)
- [ ] **The checks pass whatever you configure**: modules off, another currency, other prefixes.
- [ ] **Every deploy applies the migrations**, setup is safe to run twice, and backup and restore are written down.

## Should

What a small business or a team building its own tools will miss in the first weeks.

### Agents and MCP

- [x] **Valid JSON-RPC answers.** Malformed messages get a clear error, not a 500, and batches from old clients run in order. [#20](https://github.com/aimantas/sistemele/pull/20)
- [x] **Machine-readable error codes and compact results**, so agents can branch on conflict or not found and spend fewer tokens. [#20](https://github.com/aimantas/sistemele/pull/20)
- [x] **Text from strangers is marked as data.** Lead messages are labelled as untrusted in tools and server instructions. [#20](https://github.com/aimantas/sistemele/pull/20)
- [ ] **The current MCP revision (2026-07-28)** next to the older handshake, on the same address.
- [ ] **Descriptions on every parameter**, with units and formats.
- [ ] **Paging, filters and totals on every list tool**; nothing stops silently at 100 or 500.
- [ ] **Idempotency keys** on every write, so a retry after a timeout never books a payment twice.
- [ ] **Rate limits per token** with Retry-After, so a looping agent cannot flood the database.
- [ ] **Change feed.** Tools for the audit and email log and `updatedSince` filters, so a scheduled agent asks what changed since its last run.
- [ ] **Log of tool calls per token**: tool, outcome and duration, including reads and failures.
- [ ] **Agents screen** in Settings: every token of the team, last use, setup steps per client, and the tool list.
- [ ] **Client setup steps that match today's clients** and a short operating playbook for agents that run the business.
- [ ] **Short llms.txt that lists the site's real pages**; the tool reference moves to `/docs`.
- [ ] **Output schemas** on tools, so agents know the shape of an answer before they call.
- [ ] **OAuth sign-in for `/mcp`** next to tokens, so clients that support it connect without copying a key.
- [ ] **Operating playbooks as MCP prompts** (triage leads, chase overdue invoices) and stable context as resources.
- [ ] **API reference and an OpenAPI file**, generated from the routes and schemas.
- [ ] **A dashboard link with every record** a tool returns, so people can open what an agent made.
- [ ] **House rules for agents**, written by the owner and served with the MCP instructions.
- [ ] **core_whoami tells the date, time zone, environment and email state**, so agents stop guessing what 'today' is.
- [ ] **A reason with every change an agent makes**, shown next to it in the audit log.
- [ ] **Accounts for agents**: assign leads and tasks to an agent, pause one or all of them with one switch.
- [ ] **Agents can build dashboards**: a list of cards they can read and a layout they can save, checked by the server.
- [ ] **Agent evals** that measure what PRODUCT.md promises: build a module, run the CRM, with checks in code.
- [ ] **Call a tool from the command line**, and a local agent setup that works after `npm run setup`.

### Platform, security and data

- [x] **One failing module does not take the others down** in metrics and search. [#17](https://github.com/aimantas/sistemele/pull/17)
- [ ] **One currency and valid settings.** Equal number prefixes and unknown currencies are refused; every screen uses the same currency.
- [ ] **Scheduled jobs** that any module can add, with a switch, the last run and Run now.
- [ ] **CSV export** of every list, and everything at once for owners.
- [ ] **Signed outgoing webhooks** for every event, with retries and a delivery log.
- [ ] **Fast with thousands of records**: the right indexes, fewer database calls, and a test that fails on a full scan.
- [ ] **Health page** that checks the database, migrations, the last cron run and stuck deliveries.
- [ ] **Sessions**: see and end your other sessions, a longest session age, and owners can end anyone's.
- [ ] **Sign-in links survive mail scanners**: the link is used by a click, not by opening it.
- [ ] **A viewer role and access per module for people**, like tokens have.
- [ ] **Complete audit log**: sign-ins, what a setting was before, filters by person, agent and date.
- [ ] **Emails that were not sent are visible** and can be sent again; the hourly limits are settings.
- [ ] **Invites say whether the email went out** and are always audited.
- [ ] **Notifications**: an inbox in the dashboard for what people and agents assign to you, with email as a fallback.
- [ ] **Connections to outside data**: fetch on a schedule, keep the last good answer, show how old it is.
- [ ] **Company sign-in through Cloudflare Access** (Google, Microsoft and others).
- [ ] **Sample data in one click**, removed as easily, without touching the number series.
- [x] **A setup checklist that follows your modules** and ends in a first real result. [#27](https://github.com/aimantas/sistemele/pull/27)

### Dashboard and interface

- [x] **Aligned forms.** Hints and errors no longer push neighbouring fields out of line. [#14](https://github.com/aimantas/sistemele/pull/14)
- [x] **Phone menu and sidebar** with pinned account controls, real focus handling and full-size rows. [#16](https://github.com/aimantas/sistemele/pull/16)
- [x] **Settings that work on a phone.** [#21](https://github.com/aimantas/sistemele/pull/21)
- [x] **A title per browser tab.** [#33](https://github.com/aimantas/sistemele/pull/33)
- [ ] **Links survive sign-in**: you land on the page you asked for.
- [ ] **Enter submits dialogs, failed actions say so, role changes ask first.**
- [ ] **Command palette as a launcher** for pages, settings, commands and records, with keyboard shortcuts and a help sheet.
- [ ] **Charts and trends** on the dashboard with a time range.
- [ ] **Settings per card**: which list, which period, how many rows.
- [ ] **Default dashboards per role**, set by an owner.
- [ ] **More kit pieces**: combobox, date picker, tabs, dropdown menu, tooltip, popover, switch.
- [ ] **Profile screen**: your name and sessions.
- [ ] **Today**: one list of everything that needs attention, for people and, in one call, for agents.
- [ ] **Open screens follow what agents and colleagues do** within seconds, and never take what you are typing.
- [ ] **Targets and alert limits on numbers**, so a card says whether 12 is good.
- [ ] **Numbers that mean what they say**: sales without VAT, conversion without spam.

### CRM

- [x] **The board works on phones**: swipe scrolls, press and hold drags, Undo after a move, New deal. [#33](https://github.com/aimantas/sistemele/pull/33)
- [ ] **Forms do not overwrite newer changes** made by a colleague or an agent.
- [ ] **A page for each deal** with its timeline, tasks, quotes and invoices.
- [ ] **Search finds notes.** Deals and phone numbers are found since [#33](https://github.com/aimantas/sistemele/pull/33).
- [ ] **Restore archived contacts.**
- [ ] **Move someone's records to a colleague** when they leave.
- [ ] **Today means today where the business is**, not in UTC.
- [ ] **CSV import** with a preview and duplicate check.
- [ ] **Find and merge duplicates.**
- [ ] **Pipeline reports**: won and lost by month, stage, owner and source, and time in each stage.
- [ ] **Daily summary by email** of what is due.
- [ ] **The customer's request stays with the deal**: the lead's message becomes its description.
- [ ] **Invoices and payments on the deal**, and revenue by lead source.
- [ ] **Contacts have an owner**, and website leads go to the right person.
- [ ] **Leads from your other websites**: allowed addresses and a form to paste.

### Quotes

- [x] **An unknown product is a clear error on its line**, not a server error. [#26](https://github.com/aimantas/sistemele/pull/26)
- [ ] **Readable on a phone**, for the customer first.
- [ ] **Revise, duplicate and delete drafts over MCP.**
- [ ] **Freeze seller and buyer details when a quote is sent.**
- [ ] **Who accepted, when and why declined**: name, time and reason, with a confirm step.
- [ ] **A confirmation email to the customer** after they answer.
- [ ] **Copy the customer link without sending an email again**, or mark a quote as sent.
- [ ] **Default terms, notes and validity** in Settings.
- [ ] **Start a quote from a contact or a deal.**
- [ ] **See when a quote was opened.**
- [ ] **Expiry reminders.**
- [ ] **Edit the text of a product line and keep the product**, so stock still follows.
- [ ] **Write a quote on a phone at the customer's site**: stacked lines, a new contact in place.
- [ ] **Accepted but not invoiced**: a tab, a number and a tool.

### Invoices

- [ ] **A failed email does not look like a failed invoice.**
- [ ] **Zero-total invoices are settled when issued.**
- [ ] **Payment dates are checked and doubled payments questioned.**
- [ ] **Duplicate as draft** to correct a voided invoice.
- [ ] **Choose issue and due dates when issuing.**
- [ ] **The database itself refuses changes to issued invoices.**
- [ ] **Filters by date, customer and partly paid**, with totals.
- [ ] **Overdue reminders** to customers, switched on by you.
- [ ] **Who owes what**: ageing and a statement per customer.
- [ ] **Credit notes** that name the original invoice.
- [ ] **Reverse charge and VAT-exempt reasons** printed on the invoice.
- [ ] **Payment QR code and IBAN check.**
- [ ] **PDF** attached to the email.
- [ ] **Invoice a quote in parts**: deposit now, the rest later, adding up to the cent.

### Catalog and stock

- [x] **Names and words instead of ids and codes** in the stock ledger; a warning below zero. [#33](https://github.com/aimantas/sistemele/pull/33)
- [ ] **Voids put back exactly what was taken**; services never have stock.
- [ ] **Low-stock emails**, once per product.
- [ ] **A unit that does not match is never taken from stock silently.**
- [ ] **Filter and page the stock ledger**, with links to invoices.
- [ ] **Import and export products as CSV**, with a preview.
- [ ] **Stock count**: count many products and book the differences at once.
- [ ] **Reorder suggestions** from what was sold.
- [ ] **Margin next to the price**, with a warning below cost.
- [ ] **Upload product images.**
- [ ] **'Request a quote' remembers the product.**

### Website and content

- [x] **Pages such as /appointments are no longer hidden from search engines.** [#32](https://github.com/aimantas/sistemele/pull/32)
- [ ] **A new site is not indexed as the kit's marketing page.**
- [ ] **Change a page's address** and the old one redirects.
- [ ] **One address per page**: trailing slashes, capitals and other hosts redirect.
- [ ] **Public pages cached at the edge**, fresh at once after a change.
- [ ] **Earlier versions of a page** with restore.
- [ ] **Preview links** for drafts that expire.
- [ ] **Submit for review**, also for changes to live pages.
- [ ] **Tables in page text.**
- [ ] **Media library** with upload, sizes and alternative text.
- [ ] **Your own privacy policy** as a normal page.
- [ ] **Favicon and browser colour from your brand**; the kit's credit is optional.

### Developer experience

- [ ] **Coding-agent guidance that matches the code**, checked by tests, and a permission list that blocks every remote command.
- [ ] **Panels on other modules' pages** through a contract, such as invoices on a contact.
- [ ] **CI on every pull request**: types, lint, tests, build and migrations.
- [ ] **House rules checked by lint and doctor**: module boundaries, floats for money, raw colours, missing audit.
- [ ] **Add a field with one command**: migration, schema, form, list column and tool in one go.
- [ ] **Upgrade path**: tagged releases, an upgrade guide, and a migration number range of your own.
- [ ] **An init command** that turns a copy into your project: name, brand, demo content off.
- [ ] **Recipes for common internal tools**: request form, approval, status board, report.
- [ ] **Preview deployments per branch** with their own database.
- [ ] **Small faults in the shared kit**: contrast of hover, alert and warning text, focus after a dialog, long emails in toasts and tables, one copy button.

## Could

Useful for some. Build one when a project needs it.

### Agents and MCP

- [ ] **Bulk tools** for jobs the docs suggest: update many leads, add many tasks, with a preview.
- [ ] **Dry run** on every write tool, returning what would change.
- [ ] **Events for new deals and finished tasks**, for webhooks and other modules.

### Platform, security and data

- [ ] **Reactions recover without the cron.** Waiting event deliveries also run with the next event.
- [ ] **Customer links that expire** and can be switched off.
- [ ] **Simple rules**: when this happens, do that (low stock makes a task).
- [ ] **File storage** on R2 with signed downloads, for logos, product images and attachments.
- [ ] **Comments, tags and an activity feed on any record.**
- [ ] **One archive and restore rule** for every module.
- [ ] **Emails in your brand**: colour and logo from Settings.
- [ ] **Preferences on the server**: theme, landing page and dashboards follow you between devices.
- [ ] **Passkeys** next to email links.
- [ ] **Automatic backups** to R2 with a tested restore.
- [ ] **Email bounces** shown on the contact and in the email log.

### Dashboard and interface

- [ ] **Several named dashboards** per person, and shared ones.
- [ ] **Recently viewed records** and a full search results page.
- [ ] **Translations** of the dashboard from one message file, Lithuanian first.
- [ ] **Install as an app** on a phone, with approvals and tasks first.
- [ ] **Compact and comfortable density.**

### CRM

- [ ] **Tags on leads and deals**, with one tidy list.
- [ ] **Send an email from a contact** and keep it on the timeline.
- [ ] **Where a lead came from**: page, referrer and campaign.
- [ ] **Warn about deals with no recent activity**; choose the stage a sent quote moves to.
- [ ] **Attach files** to leads, contacts and deals.
- [ ] **Several pipelines** (sales, hiring, projects).
- [ ] **Calendar feed** of tasks and follow-ups.

### Quotes

- [ ] **Templates** for lines and terms you reuse.
- [ ] **PDF download** and print rules.
- [ ] **Optional lines** the customer can switch on.
- [ ] **Keep each sent version** of a quote.
- [ ] **An owner per quote** and My quotes.
- [ ] **Customer pages in the customer's language.**

### Invoices

- [ ] **Recurring invoices** created as drafts.
- [ ] **i.SAF export** for Lithuanian VAT payers.
- [ ] **Peppol BIS or UBL e-invoices.**
- [ ] **Set the next number** when you move from another system.
- [ ] **Overpayments and small write-offs.**
- [ ] **Invoice labels in another language.**
- [ ] **Purchase order number, supply date and a billing address for the invoice email.**

### Catalog and stock

- [ ] **Categories** with sections on the website.
- [ ] **Change many prices at once**, with a preview.
- [ ] **Barcodes**, searchable and in structured data.
- [ ] **Reserve stock** for accepted quotes.
- [ ] **Suppliers and purchase orders.**

### Website and content

- [ ] **Search title, social image and menu label per page.**
- [ ] **Authors, categories and tags** for posts.
- [ ] **Page views without cookies**, with a Top pages card.
- [ ] **Table of contents** on long pages.
- [ ] **All site texts in one file**, ready to translate.

### Developer experience

- [ ] **Setup that runs on Windows** without WSL.
- [ ] **Formatter, generated Env types and a pre-commit check.**
- [ ] **A smaller install** and the marketing site in its own repository.

### New modules

- [ ] **Bookings**: services, staff calendars, a public booking page, reminders.
- [ ] **Payments**: Stripe, Montonio or Paysera through one adapter, with signed webhooks and reconciliation. Bank transfer stays the default.
- [ ] **Shop**: cart and checkout for catalog products, with totals and stock decided by the server.
- [ ] **Purchasing**: suppliers, purchase orders, receiving into stock.
- [ ] **Projects and time**: jobs, hours and a quote or invoice from them.
- [ ] **Support inbox**: requests from customers with status, owner and replies.
- [ ] **Documents and contracts**: templates, customer signature by link.

## Won't

Left out on purpose, so the kit stays small enough to read. Fork it if you need one.

**Agents and MCP**

- **A generic SQL tool, or tools that manage tokens and team roles.** One prompt injection away from losing the business.
- **A chat agent or model key inside the Worker.** People connect the agent they already use.

**Platform, security and data**

- **Many tenants in one deployment.** One copy per business keeps data, branding and cost simple.
- **Custom fields at run time and feature flags.** A coding agent adds a real column in one migration.
- **Full accounting.** Invoices export cleanly to the tool your accountant uses.

**Dashboard and interface**

- **A free-form page builder in the dashboard.** The card grid plus code covers it.
- **A workspace switcher.** It belongs to multi-tenant products.

**CRM**

- **Mailbox sync and email sequences.** Connect a mail tool through webhooks or an agent instead.
- **Access rules per record.** Roles are enough for the teams this kit is for.

**Quotes**

- **Several currencies with exchange rates.**
- **Card payments on accept.** Add a payment link from your provider instead.

**Invoices**

- **Several currencies with exchange rates.**
- **Late fees and interest.**

**Catalog and stock**

- **Variants, several warehouses, lots and serial numbers.**
- **Price lists per customer and quantity tiers.**

**Website and content**

- **A drag-and-drop or WYSIWYG page editor.** Markdown works for people and agents.
- **A form builder, page variants per language and site search.**

**New modules**

- **Payroll, bookkeeping and tax filing.** Use a tool made for your country.
