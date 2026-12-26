# Launch checklist & running costs

Everything that has to happen **with Polly** before the shop goes live, plus
what it all costs.

Keep this file updated as items get done — it's the handoff record.

> **Pricing note:** figures below are list prices as last checked and are
> here for budgeting, not as a quote. Providers change pricing; confirm on
> each site at signup. Every service is billed in USD.

---

## 1. Accounts to create in Polly's name

The rule from BUILD-BRIEF.md: **every production account is created under
Polly's own email and password.** Not Jack's, not a shared login. If an
account is under someone else's name, she can be locked out of her own
business.

Jack's dev accounts (the current Supabase project, Brevo, Stripe test mode)
are throwaways. **None of them carry over.** They get deleted after launch.

| # | Account | What it's for | Who must do it | Status |
|---|---------|---------------|----------------|--------|
| 1 | **GitHub** | Stores the code Netlify builds from | Polly creates, then never touches it | ☐ |
| 2 | **Supabase** | Database — products, orders, site wording, photos | Polly creates, Jack configures | ☐ |
| 3 | **Stripe** | Card payments | **Polly only** — identity + bank | ☐ |
| 4 | **Brevo** | Confirmation / shipped / reminder emails | Polly creates, Jack configures | ☐ |
| 5 | **Netlify** | Hosting the website | Polly creates, Jack deploys | ☐ |
| 6 | **Domain registrar** | `piecesbyp.com` (or chosen name) | Polly buys | ☐ |
| 7 | **Venmo business profile** | Venmo orders | **Polly only** — her identity | ☐ |

### Why Polly needs a GitHub account she'll never open

She will genuinely never use it — no code, no commits, nothing. But the repo
is where the site's code lives, and Netlify builds from it. It's the deed to
the house: you don't read it daily, but your name has to be on it.

If the repo stayed under Jack's account, the site would keep running and
keep taking orders — but if Jack ever became unreachable, Polly could not
hand the code to another developer. She'd own her data, payments, domain,
and hosting, and still be unable to change how the site works. That's the
one gap that would actually strand her.

Setup: she creates the account (free, ~5 minutes), the repo is transferred
to her, and she adds Jack as a collaborator. She stores the password and
forgets about it.

### What Polly needs to hand over (or enter herself)

For each account, Jack needs the **API keys only** — never her passwords:

- Supabase → Project URL + publishable key + **service-role key**
  (the third one is secret and server-only — it goes straight into
  Netlify, never into a chat or a commit. Without it nothing can be
  sold at all: see the warning under step 7 below.)
- Stripe → publishable key + secret key + webhook signing secret
- Brevo → API key
- Netlify → she just adds Jack as a collaborator, or pastes the keys herself

Best practice: sit together and have **her** type the passwords, then paste
the keys into the deploy settings. She keeps every password in her own
password manager.

---

## 2. Things only Polly can do

These cannot be delegated — they're tied to her legal identity:

- [ ] **Stripe identity verification.** Legal name, address, date of birth,
      last 4 of SSN, and a bank account for payouts. Stripe may ask for a
      photo ID. **Start this 3–5 business days before launch** — verification
      is not instant, and the shop can't take card payments until it clears.
- [ ] **Venmo business profile.** Using a *personal* Venmo account for
      business income is against Venmo's terms and risks the account being
      frozen. A business profile is the correct route (see fees below).
- [ ] **Bank account details** for both Stripe and Venmo payouts.
- [ ] **Decide the shop email address** (e.g. `hello@piecesbyp.com`) — used as
      the reply-to on customer emails.

---

## 3. Launch sequence

Rough order of operations. Items marked ⏳ have a waiting period.

> **Progress:** domain bought; GitHub repo live at
> `github.com/pollymccollum/Pieces-by-P` (private, Jack a collaborator);
> Supabase project created and all SQL run and verified; Polly's admin
> login created; Stripe account created and identity-verified.
> **LIVE at https://piecesbyp.com** — HTTPS, www redirects to the apex,
> serving her database, admin gated at /admin, auto-deploy from GitHub.
> DNS stays at Wix: A `@` -> 75.2.60.5, CNAME `www` -> piecesbyp.netlify.app.
>
> **Done:** card payments tested end to end; Stripe webhook live with both
> `checkout.session.completed` and `checkout.session.expired`; contact form
> saving to the Special requests tab; stock tracking; pre-launch security pass
> (see section 9).
>
> **Left:** email provider, Polly's inventory, then go live.

**Start early — these have waiting periods**

1. [x] ⏳ Polly creates Stripe account and completes identity verification (3–5 business days)
2. [x] Buy the domain

**Accounts and setup**

3. [x] Polly creates a GitHub account; transfer the repo to her, add Jack as collaborator
4. [x] Polly creates Supabase project (free tier)
5. [x] Jack pastes **`setup-new-project.sql`** into the Supabase SQL Editor
       and presses Run. One paste, everything in the right order.
       It is generated from the individual files by
       `npm run build:setup-sql`, which now refuses to run if any `.sql`
       file is unaccounted for — so it cannot silently fall behind the
       way it did once before.
       Prefer to run them by hand? The combined file lists its contents,
       in order, in its own header. Use that list rather than one written
       out here, which is exactly the thing that drifted.
       - **Do not run** `seed.sql` or `seed-orders.sql` — fake pieces and fake
         customers, dev only. The generator refuses to include them.
       - Every file the combined script leaves out is named in its header,
         each with the reason it's excluded.
6. [x] Jack runs `verify-rls.sql`, then `npm run check:supabase` — both should come back clean
7. [x] Polly creates her admin login (Supabase → Authentication → Users)
7a. [ ] **Security upgrade on the live project (Dec 2026).** Do these in order;
        see "Security upgrade for the live project" below for the detail.
        Nothing here changes until step 3, and the site keeps working at each step.
        1. Supabase → Authentication → Sign In / Providers: **Allow new users to
           sign up** OFF, **Allow anonymous sign-ins** OFF. Authentication →
           Users lists only Polly (delete anyone else after checking who it is).
        2. Netlify's live deploy is commit `2d9fa2b` or later (orders and
           messages save server-side).
        3. Run `set-owner.sql` with her login email, then
           `upgrade-live-project.sql`, then `verify-rls.sql`: every row PASS.
        4. Sign in to /admin and check: orders show, a setting saves, a photo
           uploads and deletes. Place one test order and send one contact
           message from the storefront.
8. [ ] Polly creates Brevo account (brevo.com, free tier)
9. [ ] ⏳ Verify `piecesbyp.com` in Brevo — add the TXT/CNAME records it gives you
        at **Wix**, not Netlify. TXT and CNAME only, so Wix DNS can do it;
        that is why this is Brevo and not Resend. Propagation can take hours.
9b. [ ] Put `BREVO_API_KEY` and `EMAIL_FROM` into Netlify, then redeploy
9c. [ ] Point **Supabase Auth at Brevo's SMTP** (Authentication → Emails → SMTP
        Settings). Supabase's built-in sender is rate-limited to a couple of
        emails an hour and is explicitly not for production — leave it and the
        password-reset email may simply never arrive. Different credential from
        the API key: Brevo's SMTP page gives a login and an SMTP key.
9d. [ ] Add `https://piecesbyp.com/admin/auth/callback` to Supabase →
        Authentication → URL Configuration → Redirect URLs. Without it Supabase
        silently ignores where the reset link should land and drops her on the
        home page instead.
10. [x] Polly creates Netlify account
11. [x] Jack deploys, sets all environment variables in Netlify
12. [x] Point the domain at Netlify

**Polly's content — the longest job, can start as soon as step 11 is done**

13. [ ] **Polly loads her real pieces** — photos, prices, descriptions, stock
14. [ ] Polly writes her own About text, contact details, Venmo handle, logo

**Smoke test — before telling anyone the shop is open**

Do this on her real setup, with Stripe still in **test** mode. Every one of
these paths works in development; the point is proving they work with *her*
accounts and *her* keys.

15. [ ] Card order with test card `4242 4242 4242 4242` → lands in her admin as **Paid**
16. [ ] Venmo order → lands as **Unpaid**; tap **Mark paid** and it flips
17. [ ] **Emails — the least-tested part of the system.** Confirm all four arrive:
        - order confirmation (to the customer)
        - new-order alert (to Polly)
        - payment received (after tapping Mark paid)
        - shipped (after tapping Shipped)
        Check the spam folder too — a brand-new sending domain often lands
        there for the first few messages.
18. [ ] Set a piece's stock to 1, buy it, confirm it flips to **SOLD OUT**
19. [ ] Open the shop on her phone — this is how most customers will see it
19b. [ ] Set up the free uptime monitor (section 7) — this is what stops
        Supabase pausing and taking the shop offline during a quiet week

**Go live**

20. [ ] Switch Stripe from test keys to live keys
20b. [ ] ⚠️ **Create the webhook destination AGAIN in LIVE mode.** Test and
        live are entirely separate in Stripe — the test destination does
        nothing once live keys are in. Same URL
        (`https://piecesbyp.com/api/stripe/webhook`), same two events
        (`checkout.session.completed`, `checkout.session.expired`), then
        put the **live** signing secret into `STRIPE_WEBHOOK_SECRET` in
        Netlify and redeploy.
        Miss this and cards are charged while no order is ever recorded.
21. [ ] Place one real order with a real card, then refund it from the Stripe dashboard
22. [ ] Delete Jack's dev accounts: Supabase project, Brevo, Stripe test account

---

### Supabase setup, step by step

The expanded version of steps 4–7 above. This is the fiddliest part of launch
day, so it's written out in full.

**A. Create the project**

1. Polly signs up at [supabase.com](https://supabase.com) — **her** email or
   her own GitHub. Free tier.
2. New project. Name it `pieces-by-p`, click **Generate** for the database
   password, and save that password in her password manager. Pick the
   region closest to South Carolina (US East).
3. On the creation screen, under **Security**:
   - ✅ **Enable Data API** — leave ON. The site talks to this; without it
     nothing loads.
   - ✅ **Automatically expose new tables** — leave ON. Supabase suggests
     turning it off, but then the tables need manual grants and every query
     fails with "permission denied". `rls.sql` is what actually protects the
     data.
   - ✅ **Enable automatic RLS** — turn this ON (it's off by default). It
     guarantees no table can ever be exposed without row security.
4. Wait ~2 minutes for it to provision.

**B. Run the SQL — order matters**

**SQL Editor → New query**, paste each file, **Run**. Supabase will warn about
"destructive operations" on some of these; that's the `drop policy if exists`
and `create or replace function` lines, which are harmless — none of these
files contain `drop table` or `delete from`.

| # | File | What it does |
|---|------|--------------|
| 1 | `schema.sql` | Tables, indexes, default settings row |
| 2 | `rls.sql` | Row security — public reads, owner-only writes |
| 3 | `storage.sql` | Photo bucket + upload permissions |
| 4 | `layout-settings.sql` | Section order, accent colour, logo defaults |
| 5 | `add-stock.sql` | Stock functions — **required**, see below |
| 6 | `add-messages.sql` | Contact-form messages table — **required**, or the contact form fails |
| 7 | `add-order-delete.sql` | Lets the owner delete an order from the admin |
| 8 | `add-order-archive.sql` | Lets the owner clear a finished order off the board |
| 9 | `add-photo-focus.sql` | Per-photo crop position and zoom |
| 10 | `add-charm-text.sql` | Wording for the lettered illustration charm |
| 11 | `add-email-status.sql` | Records whether each confirmation email got out |
| 12 | `add-status-constraints.sql` | Stops the database accepting a status nothing renders |
| 13 | `add-color-options.sql` | Colour choices per piece, and the colour on each order line |
| 14 | `lock-public-inserts.sql` | Only the server can create orders and messages — run **after** the code that needs it is deployed |
| 15 | `add-checkout-state.sql` | Tracks website card checkouts, and settles unpaid ones in one safe step — run **before** the code that needs it is deployed |

In practice you don't run these one at a time — `setup-new-project.sql`
contains all of them, in this order, and is regenerated from them.

**Do NOT run:**

- `seed.sql` — 12 fake sample pieces. Dev only.
- `seed-orders.sql` — 8 fake customers and orders. Dev only.
- `add-contact-fields.sql` — patches projects created *before* the Instagram
  and optional-email columns existed. `schema.sql` already includes them, so
  running it on a new project is pointless (harmless, but pointless).

⚠️ **`add-stock.sql` is required despite sounding like a patch.** `schema.sql`
creates the stock *column*; the `reserve_stock()` / `release_stock()`
*functions* exist only in that file, and checkout calls them. Skip it and
placing an order fails.

**C. Owner login**

5. **Authentication → Users → Add user**. Polly's email, a password she
   chooses, and tick to auto-confirm the email.
6. Run `set-owner.sql` with that same address on the line marked EDIT. Until
   it runs, the database treats nobody as the owner and the admin can't
   change anything. It refuses if the address isn't an account yet.
7. Set `ADMIN_EMAIL` to that same address in the Netlify environment
   variables. Any other account is refused even if it can authenticate.
8. **Authentication → Sign In / Providers**: turn **Allow new users to sign
   up** OFF and **Allow anonymous sign-ins** OFF. Nobody else should ever
   have an account here. (The database would refuse them anyway, through
   `set-owner.sql`, but there's no reason to let them in the door.)

**D. Keys**

9. **Project Settings → API Keys** (or the **Connect** button → App
   Frameworks → Next.js). Copy:
   - **Project URL** — base only, e.g. `https://abcd.supabase.co`.
     **Not** the `/rest/v1/` version; the client appends that itself.
   - **Publishable / anon key** — `sb_publishable_...` or `eyJ...`. Either
     works.
   - **Secret / `service_role` key** — ⚠️ **required.** Three things need
     it: the Stripe webhook that marks an order paid, stock reservation
     on both checkout paths, and the contact-form rate limit. Set it as
     `SUPABASE_SERVICE_ROLE_KEY` in Netlify and in `.env.local`.
     **Never** in a `NEXT_PUBLIC_` variable, never in the browser, never
     in a commit — it bypasses every row-security policy.

     Miss it and the shop cannot sell: both Venmo and card checkout
     refuse every order, and the webhook returns 500. It fails safely —
     no card is charged without an order being recorded — but it is a
     total outage until the key is set.

**E. Verify before moving on**

10. Run `verify-rls.sql` — every row should say PASS. It checks that RLS is
    on, that nobody but the owner can write anything or read orders and
    messages, and that `set-owner.sql` ran.
11. Run `npm run check:supabase` — checks schema, seed state, storage bucket,
   contact columns, stock functions, email config, and the admin gate in one
   go. Fix anything it flags before deploying.

### Brevo setup, step by step

The expanded version of steps 8–9. Emails are optional — the shop sells fine
without them — so this can be done after launch if the DNS is being slow.

**A. Create the account**

1. Polly signs up at [brevo.com](https://www.brevo.com) with **her** email.
   Free plan; no card needed. It asks what the account is for — "transactional
   emails for my website" is the honest answer.
2. **Senders, Domains & Dedicated IPs → Domains → Add a domain.** Enter
   `piecesbyp.com`.

**B. Verify the domain at Wix**

3. Brevo shows 3 records: a **TXT** (`brevo-code…`), a **DKIM CNAME**
   (`brevo1._domainkey`), and a **DMARC TXT** (`_dmarc`). All TXT/CNAME —
   no MX record on a subdomain, which is exactly why Brevo was chosen over
   Resend, since Wix DNS can't do that.
4. In **Wix → Domains → `piecesbyp.com` → DNS Records**, add each one exactly
   as Brevo prints it. Wix appends the domain automatically, so enter the
   host as `brevo1._domainkey`, **not** `brevo1._domainkey.piecesbyp.com`.
5. Back in Brevo, click **Verify**. If it fails, wait — propagation is often
   an hour and can be several. Nothing else is wrong.

**C. Wire it up**

6. **SMTP & API → API keys → Generate a new API key.** Copy it once; Brevo
   won't show it again. This is a secret: it goes straight into Netlify and
   `.env.local`, never into a chat or a commit.
7. Set both variables in **Netlify → Site configuration → Environment
   variables**, then redeploy:
   - `BREVO_API_KEY` = the key from step 6
   - `EMAIL_FROM` = `Pieces by P <orders@piecesbyp.com>`
8. Confirm with `npm run check:supabase` — it reports the send-from address
   when both are set, and warns when they aren't.

**D. Decide where replies go**

`orders@piecesbyp.com` does not need to be a real mailbox for Brevo to
*send* from it. But a customer who hits Reply on a confirmation will write
to it — and if no mailbox exists, that reply bounces and Polly never learns
it was sent. Either set up that mailbox, or say the word and the customer
emails can carry a Reply-To pointing at an inbox she actually reads.
(The owner-facing emails already reply straight to the customer.)

**E. Check it actually sends — locally, before any deploy**

The emails don't need the live site to test. Brevo sends from wherever the
code runs, so the whole flow can be proved on a laptop and only then shipped.

10. Put the same two values in `.env.local`, then `npm run dev`.
11. `npm run check:supabase` — it names the send-from address once both are set.
12. Place a test order at `localhost:3000` and confirm the confirmation
    arrives. Then the custom-order form (sender gets a receipt, Polly gets
    an alert), and **Send reminder** on an unpaid Venmo order.
13. Check the spam folder too. A brand-new sending domain has no reputation
    yet, and the first few sometimes land there before settling down.
14. Only once that all works, do the same on the live site after a deploy.

For the password reset to work locally, `http://localhost:3000/admin/auth/callback`
also has to be in Supabase's Redirect URLs alongside the production one.

---

## 4. What it costs

### 4a. Fixed monthly costs

| Service | Free tier | Free tier limits | Paid tier | Paid price |
|---------|-----------|------------------|-----------|-----------|
| **GitHub** | Yes | Unlimited private repos. **Free covers this project permanently** — the paid tiers are for organisations | Team | $4 / user / month |
| **Supabase** | Yes | 500 MB database, 1 GB file storage, 5 GB bandwidth/mo. Pauses after ~7 days with zero traffic | Pro | **$25 / month** |
| **Netlify** | Yes | Credit-based. Live sites keep serving when credits run out; only new deploys pause until the cycle resets | Personal | **$9 / month** (Pro is $20, for teams) |
| **Brevo** | Yes | 300 emails/day (~9,000/mo), no expiry, unlimited contacts | Starter | **$9 / month** (5k emails) |
| **Stripe** | — | No free/paid tiers; per-transaction only | — | **$0 / month** |
| **Venmo** | — | No monthly fee | — | **$0 / month** |
| **Domain** | No free option | — | Required | **~$12–15 / year** (~$1.25/mo) |

**Monthly totals**

| Scenario | Monthly | Yearly |
|----------|---------|--------|
| **All free tiers** (+ domain) | **~$1.25** | **~$15** |
| **All paid tiers** (+ domain) | **~$44.25** | **~$531** |

Breakdown of the all-paid figure: Supabase $25 + Netlify $9 + Brevo $9 =
**$43/month**, plus the domain at ~$15/year. Netlify Personal, not Pro —
Pro is priced for teams shipping code, which this shop is not. GitHub is excluded because its
free tier covers a project like this permanently — there is no version of
this shop that needs GitHub Team.

### 4b. Transaction fees (unavoidable, both tiers)

These apply whether or not she upgrades anything.

| Method | Fee | On a $42 necklace | She keeps |
|--------|-----|-------------------|-----------|
| **Stripe** (card) | 2.9% + $0.30 | $1.52 | **$40.48** |
| **Venmo** (business profile) | 1.9% + $0.10 | $0.90 | **$41.10** |

Other Stripe charges worth knowing: international cards add ~1.5%, currency
conversion ~1%, and a disputed charge costs $15 regardless of outcome.
Venmo business profiles have no monthly fee.

**Worked example — 20 orders a month averaging $45 ($900 revenue):**

| All payments via | Fees | Net |
|------------------|------|-----|
| Stripe | ~$32.10 | ~$867.90 |
| Venmo | ~$19.10 | ~$880.90 |

Venmo is cheaper per sale, but it's manual — she confirms each payment
herself. Card is automatic and most customers expect it. Offering both is
why the site supports both.

---

## 5. Honest recommendation

**Start on the free tiers. Don't pre-pay for anything.**

For a handmade jewellery shop the free limits are not close to binding:

- **Supabase** — 500 MB holds a staggering number of orders. The real limit
  is the 1 GB of photo storage, roughly 300–500 product photos depending on
  size. The "pauses after 7 days" rule only bites a site with *no* visitors;
  a live shop won't hit it.
- **Netlify** — now credit-based rather than bandwidth-based. Credits are
  spent on **builds**, and a build only happens when code is pushed. Polly
  adding pieces, changing prices, uploading photos, or rewriting any text
  does **not** build anything — those pages are rendered on demand and read
  live from Supabase. So her running cost is close to zero credits a month.
  Building the site is what burns them, and that stops at launch.
- **Brevo** — 300 emails/day is around 75 orders a day, since each order
  sends up to 4 emails. She won't be near that, and the daily allowance
  resets rather than running out for the month.

So the realistic running cost is **the domain (~$12–15/year) plus transaction
fees on actual sales.** Nothing else, quite possibly for years.

**Upgrade only when a real limit is hit** — Supabase Pro first, and only if
photo storage fills up. That's a good problem, and it means the shop is
selling.

---

## 6. How this actually fits together

Worth being clear on, because it's what makes the handover simple.

```
   JACK'S LAPTOP             GITHUB               NETLIFY
   (VS Code)           (the code, stored)   (runs the website 24/7)
   a working copy  --push-->  master  --auto-deploy-->  piecesbyp.com
                                                             |
                                                             | reads / writes
                                                             v
                                                        SUPABASE
                                                     (the database:
                                                   products, orders,
                                                    wording, photos)
                                                             ^
                                                             | edits via /admin
                                                             |
                                                     POLLY'S PHONE
```

**The live site does not run on anyone's laptop.** It runs on Netlify, from
code in GitHub. A developer's local folder is a working copy — it matters only
while someone is actively changing the code, and the site runs fine whether
that machine is on, off, or thrown away.

**Code and content are separate, and that's the point:**

| | Lives in | Changed by | Needs a developer? |
|---|---|---|---|
| **Content** — pieces, photos, prices, stock, all site wording, email wording, logo, colours, section order | Supabase | Polly, at `/admin` | **No** |
| **Code** — how the site behaves; new features | GitHub | A developer, via push | Yes |

**Access is controlled by keys, not by who has the code.** The code isn't
secret; the `.env` values (Supabase, Stripe, Brevo keys) are. After handover
Jack has access only while Polly grants it — as a GitHub collaborator, or by
sharing specific keys for a specific job. Remove that and a local copy is
inert. This is deliberate: it's what makes her ownership real.

**Nothing migrates.** The dev database's sample pieces are throwaway. Polly
enters her real inventory through the admin — that's her work, not a technical
migration, and it's the longest task in this list. Deploy early so she can
start it in parallel.

## 7. Why the GitHub repo is public

Netlify's free plan allows **one Git contributor on a private repo**. The
Netlify account is Polly's, but the commits are authored by Jack, so every
build failed with *"unrecognized Git contributor"*. The repo was made public
to get past it — public repos have no contributor limit.

**Nothing sensitive is in it.** Audited across the full commit history:

- No API keys or credentials. `.env.local` has never been committed; every
  secret lives there and in Netlify's environment settings.
- No customer data. The only email addresses in the repo are the invented
  ones in `seed-orders.sql`.
- Security does not depend on the code being secret. It rests on the RLS
  policies (verified: anonymous visitors can create an order and cannot read
  one), the service-role key that never leaves the server, and Stripe's
  webhook signature check.

**To make it private again**, one of these has to be true:

1. Future commits are authored by Polly (i.e. Jack works signed in as her),
   so there is only one contributor — this fits the handover plan anyway; or
2. A paid Netlify plan (Personal $9/month at the time of writing).
   Netlify has since moved to credit-based plans, so re-check whether the
   one-contributor rule still applies before paying to work around it.

Making it private does **not** take the site down — Netlify keeps serving the
last successful build. It only blocks future builds from a second
contributor.

### Make it private at launch — checklist

Polly moved to Netlify's **Personal plan** (Sept 2026), so the free plan's
one-contributor rule may no longer apply. Check before assuming it is
blocked.

1. **Confirm nothing secret is in the history** — re-run before flipping it,
   because making a repo private does not un-publish anything already pushed:

   ```bash
   git log --all --name-only --diff-filter=A | grep -i "\.env"   # only .env.example
   git grep -I -nE "eyJ[A-Za-z0-9_-]{20,}" $(git rev-list --all)  # no JWTs
   git grep -I -nE "sk_live_|whsec_[A-Za-z0-9]|xkeysib-[A-Za-z0-9]" $(git rev-list --all)
   ```

   Last run: **30 Oct 2026, clean.** `.env.local` has never been committed
   and is ignored at `.gitignore:35`.

2. **GitHub** → repo → Settings → General → Danger Zone → *Change
   visibility* → Private.

3. **Push a trivial commit and watch Netlify build.** If it fails with
   *"unrecognized Git contributor"*, the contributor rule still applies —
   either work signed in as Polly from then on, or revert to public. Do this
   step the same day, not weeks later: a broken deploy pipeline discovered
   during an emergency fix is the worst time to find out.

4. If it goes private, **the live site keeps serving either way** — step 3
   only tests future deploys.

> **If a secret ever does get committed**, making the repo private is not the
> fix. Rotate the key immediately — assume it is compromised from the moment
> it was pushed. GitHub is crawled continuously by bots looking for exactly
> this.


## 8. Keeping the site up

Once deployed, the site runs on Netlify's servers 24/7. **No laptop is
involved.** Netlify is self-healing and very reliable — it is not the thing
that will take the shop down.

### The real risk: Supabase pausing

Supabase pauses free projects after **~7 days with no traffic**. If that
happens the website still loads, but products, orders, and the admin all
break, because the data behind them is asleep. For a new shop that has not
been announced yet, a quiet week is entirely plausible.

### Fix: a free uptime monitor (do this at launch)

Sign up at [uptimerobot.com](https://uptimerobot.com) (free tier is plenty)
and add one monitor:

- **URL:** the live site (`https://piecesbyp.com`)
- **Interval:** every 5 minutes
- **Alert email:** Polly's

This does two jobs at once:

1. **Keeps Supabase awake.** Regular traffic means the project never hits the
   inactivity threshold, so it never pauses.
2. **Tells her if the shop goes down**, rather than her finding out from a
   customer who couldn't order.

Add Jack's email as a second alert contact while he's still supporting it.

### If it ever does pause

Open the Supabase dashboard and press **Restore** / **Resume**. Data is not
lost — it comes back exactly as it was, usually within a minute.

### The paid alternative

Supabase Pro ($25/month) removes pausing entirely. Not worth buying up front:
the uptime monitor solves the same problem for free, and once the shop has
real customers the traffic keeps it awake on its own.

## 9. Security pass (Aug 2026)

A full review before launch. Three problems found and fixed; everything
else verified clean.

**Fixed**

1. **Any visitor could mark the whole shop sold out.** `reserve_stock()` is
   SECURITY DEFINER and was granted to `anon`; product ids are in the page
   source and the publishable key is public, so one request could zero every
   product. Execute revoked from anon — see `supabase/harden-stock-grants.sql`.
   Checkout now calls it server-side with the service-role key.
2. **Abandoned card checkouts held stock forever.** Sessions now expire after
   30 minutes and `checkout.session.expired` returns the stock.
3. **No limit on public writes.** Orders and messages are capped per email per
   ten minutes, failing open so a database blip can never block a real sale.
   Order line count capped too.

**Verified clean:** customer data unreadable by anon; prices and settings not
writable by anon; no `dangerouslySetInnerHTML`; service-role key only in
server-only modules; every admin action calls `requireOwner()`; webhook is
replay-safe; prices always recomputed server-side; the site degrades to
fallback content rather than crashing if the database is unreachable.

**Re-run the checks** any time with `npm run check:supabase`.

### Security upgrade for the live project (Dec 2026)

Until this runs, two gaps are open on Polly's project, and `verify-rls.sql`
from before Dec 2026 couldn't see either:

- If `lock-public-inserts.sql` was never run there, anyone holding the
  publishable key can insert an order already marked **paid**, and it shows
  in her admin as one to ship. (Nobody has confirmed whether it ran.)
- Every owner rule trusted *any* signed-in account. If sign-ups are on,
  a stranger can make an account and read every customer's name, address
  and message, change prices, and delete orders.

The fix is the checklist at step 7a. Order matters:

1. **Sign-ups off first.** Cheapest step, and it closes the second gap at
   the door on its own.
2. **Live code first, then SQL.** `upgrade-live-project.sql` removes the
   public insert rules. Code before `2d9fa2b` still used them for checkout and
   the contact form, so on old code both would stop working.
3. **`set-owner.sql` before `upgrade-live-project.sql`.** The upgrade stops
   at its first statement, and changes nothing, if no owner is stored. That's
   what keeps it from locking Polly out.
4. **If anything goes wrong after step 3:** the admin shows no orders and
   saves fail, but the storefront and checkout keep working (they don't use
   the owner rules). Re-run `set-owner.sql` with the exact address shown in
   Authentication → Users; that's the only thing the owner check looks at.

### RLS verified on the live project (31 Oct 2026)

> Superseded: this check only looked at whether policies existed, so it
> passed with the open insert policies in place. Re-run the Dec 2026 version.

`supabase/verify-rls.sql` run against Polly's project. All six tables PASS:
RLS on, policies present, and — the part that matters — `orders`,
`order_items` and `messages` have **no public read policy**. A visitor
holding the publishable key can create an order or send a message and
cannot read one back. Customer names, emails and addresses are unreachable
from a browser.

`products`, `product_images` and `site_settings` are publicly readable by
design; that is the storefront.

Worth re-running after any schema change, and once more at launch.

## 10. After handover

- Polly runs everything day to day: orders, pieces, photos, prices, stock,
  all site wording, the wording of her automatic emails, section layout,
  accent colour, logo.
- Locked out? **Forgot your password?** on the sign-in page emails her a
  reset link. Open it in the same browser she asked from. No developer.
- She does **not** need a developer for any of that.
- New features or bugs still need Jack — normal software maintenance, and
  separate from running the shop.
- Jack works via **her** logins rather than holding parallel access.

### Still to add

- **Privacy policy page.** The shop stores customers' names, emails, shipping
  addresses and (optionally) phone numbers to fulfil orders — card details
  stay with Stripe and never reach the site. A shop collecting that is
  generally expected to post a privacy policy saying what it collects and
  why (California, for one, requires it for sites its residents use). Get
  short standard wording reviewed by someone qualified, then Jack adds it as
  a page linked from the footer and checkout. Noted Dec 2026.

## 11. Keeping it working for years, not weeks

Section 9 was a point-in-time review: it read the code as it stood and fixed
what was wrong. That is not what breaks a small shop three years later.

What breaks a site over years is almost always something **outside** the code
changing while the code stays still. A code review cannot see any of it.

### The five things that actually go wrong

| Risk | What it looks like when it happens | How often to check |
|---|---|---|
| **Dependency rot** | A security advisory lands against Next.js, the Stripe SDK or the Supabase client. Ignored for years, the eventual upgrade is a cliff rather than a step | every 6 months |
| **A card expires** | Supabase, Netlify, Brevo or the domain lapses. The shop 404s, or emails stop sending with no error visible anywhere | yearly, and whenever a card is replaced |
| **DNS drift** | Someone edits the Wix DNS and the DKIM records go with it. Emails keep "sending" and quietly start landing in spam | after any DNS change |
| **Platform deprecation** | Supabase retires an API, Netlify changes build images, Node hits end of life | when a build fails for no local reason |
| **Bus factor** | Jack becomes unavailable and nobody else knows how the pieces fit | continuously — this file is the mitigation |

Supabase pausing is the sixth, and it has its own section — see **8. Keeping
the site up**.

### Dependency updates

```bash
npm audit                 # what has a known advisory
npm outdated              # how far behind each package is
npm run build             # must stay clean after any bump
npm run check:supabase    # must stay clean too
```

Patch and minor bumps are routine. **Major** bumps — Next 16 → 17, React 19 →
20, Stripe 22 → 23 — are a deliberate job with testing, not something to do
casually on a Sunday. Do them one at a time, never together.

The Stripe API version is **pinned** in `lib/stripe.ts` (`2026-07-29.dahlia`).
That pin is what stops Stripe changing its API under a running shop. Do not
remove it, and only move it deliberately, reading Stripe's migration notes.

### Billing and expiry

Four accounts can silently fail on a dead card: **Supabase**, **Netlify**,
**Brevo**, and the **domain** at Wix. All are in Polly's name (section 1), so
the renewal notices go to her. Worth a calendar reminder once a year to check
all four are on a live card.

Stripe is the exception — it takes its fee per transaction, so there is no
card to expire.

### If the emails ever go quiet

The failure mode is not an error; it is silence. Check, in order:

1. Brevo dashboard → are the sends being *attempted*?
2. Brevo → Senders & Domains → is the domain still authenticated?
3. Wix DNS → are all four DKIM/DMARC records still present?
4. `orders.confirmation_email` in Supabase — null means the server never tried

### The handover file

This document, `README.md` and `BUILD-BRIEF.md` are the bus-factor
mitigation. If any of them stops matching how the shop actually works, fix
the file — a wrong runbook is worse than no runbook.

---

## 12. Code audits

### When to run one

| Trigger | Depth |
|---|---|
| **After the first real order on live Stripe** | Full audit. This is the big one — see below |
| Every ~6 months | `npm audit` and dependency bumps, not a full read |
| After changing **money, auth, or email** | Full audit of the changed area |
| Before a major framework upgrade | Full audit, so you can tell new breakage from old |

**The first-live-order audit is the one that matters.** Sandbox, test and
live are three isolated Stripe environments with separate webhook secrets, so
the live payment path is genuinely untested code until real money moves
through it. An audit run before that switch cannot look at it. Run it once
there is one real order — and one refund — in the database to check against.

### `/code-review ultra`

A multi-agent review that runs in the cloud: several agents read the codebase
in parallel from different angles, then their findings are consolidated and
verified rather than dumped raw.

```
/code-review ultra              # the current branch
/code-review ultra 42           # GitHub PR #42
```

`/ultrareview` is a deprecated alias for the same thing.

**What it needs.** A git repository. The no-argument form bundles the local
branch, so it does **not** need a GitHub remote or an open PR — useful here,
where most work lands straight on `main`.

**Who starts it.** You do, by typing it. Claude cannot launch it on your
behalf, deliberately: it is a billed action and the decision to spend is the
account holder's.

### What it costs

Honest answer: **there is no dollar price to quote.** It does not have a
sticker price like a Supabase plan. It draws down the usage allowance of
whatever Claude plan the account is on, the same pool that ordinary
conversations use.

What can be said about the shape of the cost:

- It is **substantially more expensive than a normal review**, because it is
  many agents each reading the codebase rather than one.
- Consumption scales with **repository size** and the **effort level**, so a
  codebase this size costs less than a large one.
- It is **one-off, not recurring** — nothing keeps running after it finishes.

Before running it, check the plan's remaining usage in the Claude app. The
same discipline as the Netlify build credits: know what is left before
spending a chunk of it.

### Why it is worth spending on at that moment

A full audit is worth the most on the version of the code that is **actually
taking payments**. Run it a week early and it reviews a shop that cannot yet
charge anyone; run it after the first live order and it reviews the real
thing, with real data.

### Cheap checks that are not a substitute

These cost nothing and should be run far more often than an audit:

```bash
npm run build             # types, lint and a real production build
npm run check:supabase    # schema, columns, policies, env vars
npm audit                 # known advisories in dependencies
```

`npm run check:supabase` is the one that catches the class of bug that has
actually bitten this project — a migration written but never run.
