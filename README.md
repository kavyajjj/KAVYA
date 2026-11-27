# LocalShop Finder

Find nearby shops. Check availability. Shop smarter.

A two-sided local marketplace: customers search products and see which nearby shops have them in stock, at what price, and how recently that stock was confirmed. Shop owners keep their inventory updated from a dashboard. Admins verify every shop before it goes public.

**Stack:** static HTML/CSS/JavaScript, Supabase (PostgreSQL, Auth, Row Level Security, Storage), Vercel, GitHub.
**No build step. No npm install. No folders.** Every file sits at the top level.

---

## Files

| File | Purpose |
|---|---|
| `schema.sql` | The whole database: tables, security rules, search, admin functions, image bucket, categories. Run once. |
| `config.js` | **The only file you edit.** Paste your Supabase URL and anon key. |
| `index.html` + `home.js` | Customer search, price comparison, availability, nearby shops, stock reports |
| `shop.html` + `shop.js` | Shop details, product list, save shop, send enquiry |
| `login.html` + `login.js` | Login, registration (customer or shop owner), password reset |
| `account.html` + `account.js` | Customer profile, saved shops, enquiry replies |
| `dashboard.html` + `dashboard.js` | Shop owner: register shop, inventory, add products, enquiries, reports |
| `admin.html` + `admin.js` | Admin: verify shops, stock reports, users, catalogue, activity log |
| `app.js` | Shared code: Supabase client, auth, availability logic, safety helpers |
| `styles.css` | Mobile-first styles |
| `vercel.json` | Security headers (CSP, anti-clickjacking, HSTS) |
| `404.html`, `robots.txt` | Not-found page and search-engine rules |

---

## Deployment (about 20 minutes)

### Step 1: Supabase project
1. Go to supabase.com, then **New project**. Pick the region closest to your users (Mumbai for Mangaluru).
2. Open **SQL Editor**, then **New query**. Paste the entire `schema.sql` and click **Run**. You should see "Success. No rows returned".
   - If only the last section (image storage) fails, everything else is already installed. Create the bucket by hand: **Storage**, then **New bucket**, named `images`, set to **Public**, 2 MB limit.
3. Go to **Project Settings**, then **API**. Copy the **Project URL** and the **anon public** key (newer projects call it the **publishable** key).

### Step 2: Configure
Open `config.js` and replace `SUPABASE_URL` and `SUPABASE_ANON_KEY`.
**Never** paste the `service_role` / secret key anywhere in this project. It bypasses all security.

### Step 3: GitHub
1. Create a new repository.
2. Click **Add file**, then **Upload files**, drag in all the files and commit.

### Step 4: Vercel
1. On vercel.com, click **Add New**, then **Project**, and import the repo.
2. Framework preset: **Other**. Leave the build command and output directory empty. Click **Deploy**.

### Step 5: Tell Supabase your website address
In Supabase, go to **Authentication**, then **URL Configuration**:
- **Site URL:** `https://your-project.vercel.app`
- **Redirect URLs:** add `https://your-project.vercel.app/login.html` and `https://your-project.vercel.app/login.html?mode=reset`

If you skip this, email confirmation and password reset links will point to localhost and fail.

### Step 6: Make yourself admin
1. On your live site, register a normal account and confirm your email.
2. In the Supabase SQL Editor, run:
```sql
update public.profiles set role = 'admin'
where id = (select id from auth.users where email = 'YOUR-EMAIL@example.com');
```
3. Log out and log in again. The **Admin** link appears.

Nobody can make themselves admin from the website. Registration only allows `customer` or `shop_owner`, and this is enforced in the database, not just in the browser.

### Step 7: Test the full workflow yourself
1. Register as a **shop owner** in a second browser or incognito window, then create your shop. It shows as **pending**.
2. As admin, open **Pending shops**, then **Approve**.
3. As the owner, use **Add product** to add a few products and stock.
4. Logged out, search for a product. You should see the shop, price, availability and last-updated time.
5. As a customer, send an enquiry. As the owner, reply. The customer sees the reply on the **Account** page.

---

## How it maps to your requirements

| Requirement | Where |
|---|---|
| CR01-CR08: search, nearby shops, stock, price, address, category filter, compare prices, contact | `index.html`, `shop.html` (search works **without login**) |
| CR09-CR10: account, favourites | `login.html`, `account.html` |
| SR01-SR10: register, shop profile, add/update/delete stock and prices, mark unavailable, enquiries, statistics | `dashboard.html` |
| Admin: verify, approve/reject, manage users, categories, duplicates, stock reports, suspend | `admin.html` |
| Availability logic (>5 in stock, 1-5 limited, 0 out, stale = needs confirmation) | `app.js` → `availability()`; thresholds in `config.js` |
| `last_updated` on every inventory record | Set automatically by a database trigger. It can't be faked from the browser. |
| No duplicate products ("Tata Salt 1 kg" = "tata salt 1KG") | `products.normalized_key` unique constraint |
| Owner can only edit their own shop's inventory | Row Level Security on `inventory` |
| Admin actions audited | `admin_logs`, written inside every admin function |

## Security summary (what's enforced in the database, not the browser)
- RLS is on for every table. Anonymous visitors can only read approved shops, their inventory, products and categories.
- Shop owners can't approve their own shop, move inventory to another shop, or change `last_updated`.
- Editing a verified shop's name, address or phone sends it back to **pending**.
- Users can edit only their own name and phone. `role` and `is_suspended` are locked by column privileges.
- Suspending a user immediately hides their shop and blocks their writes.
- Enquiry and report authors are stamped from the login session, so they can't be forged.
- Image uploads: images only, 2 MB max, and each user can only write to their own folder.
- Search input is escaped (no SQL wildcard tricks). All user text is HTML-escaped before display, so stored XSS is blocked.
- Content-Security-Policy allows scripts only from this site and jsDelivr.

## Configurable business rules (`config.js`)
- `LIMITED_STOCK_MAX`: default 5
- `STALE_AFTER_HOURS`: default 72. Older listings show "Needs confirmation".

---

## The honest part

- **Your bottleneck is shop owners, not code.** If owners don't update stock, the site lies, and customers stop trusting it after one wasted trip. That's why there's a one-click **"Everything is still correct"** button and visible "Updated X ago" labels. Sit with your first 10 shops and train them.
- **Verify shops in person or by phone** before approving. One fake shop poisons the platform.
- **"Deployed on Vercel" is not success.** Success is your pilot targets: 10-15 shops, 100+ products, 50+ test customers, and about 90% stock accuracy against physical checks. Track them in the admin stats. Don't report targets as results until you've measured them.
- **Not built (deliberately):** payments, delivery, live chat, AI recommendations, reviews, loyalty points, mobile apps. Add them only after the core loop is proven.
- **Limits you should know:** distance uses straight-line km (not road distance); stock is only as accurate as the owner's last update; Supabase's free tier pauses inactive projects after a week, so log in regularly during the pilot or upgrade.
