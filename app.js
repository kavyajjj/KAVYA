/* LocalShop Finder - shared code used by every page */
(function () {
  "use strict";

  var cfg = window.LSF_CONFIG || {};
  var configured =
    typeof cfg.SUPABASE_URL === "string" &&
    /^https:\/\/[a-z0-9-]+\.supabase\.co$/i.test(cfg.SUPABASE_URL.replace(/\/$/, "")) &&
    typeof cfg.SUPABASE_ANON_KEY === "string" &&
    cfg.SUPABASE_ANON_KEY.length > 30 &&
    cfg.SUPABASE_ANON_KEY.indexOf("YOUR-") !== 0;

  var sb = null;
  if (configured && window.supabase && typeof window.supabase.createClient === "function") {
    sb = window.supabase.createClient(cfg.SUPABASE_URL.replace(/\/$/, ""), cfg.SUPABASE_ANON_KEY, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true }
    });
  }

  /* ---------- small utilities ---------- */
  function $(sel, root) { return (root || document).querySelector(sel); }
  function $all(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }

  function esc(value) {
    if (value === null || value === undefined) return "";
    return String(value)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }

  function safeUrl(url) {
    return typeof url === "string" && /^https:\/\/[^\s"'<>]+$/i.test(url) ? url : "";
  }

  function param(name) { return new URLSearchParams(window.location.search).get(name); }

  function digits(phone) { return String(phone || "").replace(/[^0-9]/g, ""); }

  function telHref(phone) {
    var raw = String(phone || "").trim();
    var d = digits(raw);
    if (d.length < 7) return "";
    return "tel:" + (raw.charAt(0) === "+" ? "+" : "") + d;
  }

  function waHref(phone, text) {
    var d = digits(phone);
    if (d.length === 10) d = "91" + d;            // Indian mobile without country code
    if (d.length < 11) return "";
    return "https://wa.me/" + d + (text ? "?text=" + encodeURIComponent(text) : "");
  }

  var inr = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 2 });
  function money(v) { var n = Number(v); return isFinite(n) ? inr.format(n) : "-"; }

  function timeAgo(iso) {
    if (!iso) return "never";
    var t = new Date(iso).getTime();
    if (!isFinite(t)) return "unknown";
    var s = Math.max(0, Math.round((Date.now() - t) / 1000));
    if (s < 60) return "just now";
    var m = Math.round(s / 60); if (m < 60) return m + " min ago";
    var h = Math.round(m / 60); if (h < 24) return h + " hour" + (h === 1 ? "" : "s") + " ago";
    var d = Math.round(h / 24); if (d < 30) return d + " day" + (d === 1 ? "" : "s") + " ago";
    return new Date(iso).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
  }

  function fmtDate(iso) {
    return iso ? new Date(iso).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "";
  }

  /* Availability logic (section 4.3 of the plan) */
  function availability(row) {
    var qty = Number(row.stock_quantity) || 0;
    var limit = Number(cfg.LIMITED_STOCK_MAX) || 5;
    var staleMs = (Number(cfg.STALE_AFTER_HOURS) || 72) * 3600 * 1000;
    var stale = !row.last_updated || (Date.now() - new Date(row.last_updated).getTime()) > staleMs;
    if (row.is_available === false || qty <= 0) return { key: "out", label: "Out of stock", inStock: false, stale: stale };
    if (stale) return { key: "stale", label: "Needs confirmation", inStock: true, stale: true };
    if (qty <= limit) return { key: "low", label: "Limited stock (" + qty + ")", inStock: true, stale: false };
    return { key: "in", label: "In stock", inStock: true, stale: false };
  }

  function badge(row) {
    var a = availability(row);
    return '<span class="badge badge-' + a.key + '">' + esc(a.label) + "</span>";
  }

  /* Human-friendly database errors */
  function errMsg(error) {
    if (!error) return "Something went wrong.";
    var m = String(error.message || error.error_description || error);
    if (/products_normalized_key_unique/.test(m)) return "This product already exists in the catalogue. Search for it and add it instead.";
    if (/inventory_shop_product_unique/.test(m)) return "This product is already in your inventory. Update it in Manage Inventory.";
    if (/shops_owner_id_key/.test(m)) return "You already have a shop registered.";
    if (/row-level security|permission denied|Not authorised/i.test(m)) return "You are not allowed to do this. Your account may be pending approval or suspended.";
    if (/violates check constraint/.test(m)) return "Some values are invalid. Check lengths, phone format and numbers.";
    if (/Invalid login credentials/i.test(m)) return "Wrong email or password.";
    if (/Email not confirmed/i.test(m)) return "Please confirm your email first. Check your inbox.";
    if (/Failed to fetch|NetworkError/i.test(m)) return "Network error. Check your internet connection.";
    return m.length > 200 ? m.slice(0, 200) + "..." : m;
  }

  /* ---------- toast ---------- */
  function toast(message, type) {
    var box = $("#toasts");
    if (!box) { box = document.createElement("div"); box.id = "toasts"; box.setAttribute("aria-live", "polite"); document.body.appendChild(box); }
    var el = document.createElement("div");
    el.className = "toast toast-" + (type || "info");
    el.textContent = message;
    box.appendChild(el);
    setTimeout(function () { el.classList.add("hide"); }, 3800);
    setTimeout(function () { if (el.parentNode) el.parentNode.removeChild(el); }, 4300);
  }

  /* ---------- auth ---------- */
  var profileCache;
  async function getUser() {
    if (!sb) return null;
    var res = await sb.auth.getSession();
    return res && res.data && res.data.session ? res.data.session.user : null;
  }

  async function getProfile(force) {
    if (profileCache !== undefined && !force) return profileCache;
    var user = await getUser();
    if (!user) { profileCache = null; return null; }
    var res = await sb.from("profiles").select("*").eq("id", user.id).maybeSingle();
    profileCache = res.data ? Object.assign({ email: user.email }, res.data) : null;
    return profileCache;
  }

  /* Redirects to login if the user is missing or has the wrong role. */
  async function requireRole(roles) {
    var p = await getProfile();
    var here = location.pathname.split("/").pop() || "index.html";
    if (!p) { location.replace("login.html?next=" + encodeURIComponent(here + location.search)); return null; }
    if (p.is_suspended) { showFatal("Your account is suspended. Contact the platform administrator."); return null; }
    if (roles && roles.indexOf(p.role) === -1) { showFatal("This page is not available for your account type."); return null; }
    return p;
  }

  async function signOut() {
    if (sb) await sb.auth.signOut();
    profileCache = null;
    location.href = "index.html";
  }

  /* Only allow redirects to our own pages (prevents open redirects) */
  function safeNext(next, fallback) {
    var allowed = /^(index|shop|account|dashboard|admin)\.html(\?[A-Za-z0-9=&%._-]*)?$/;
    return next && allowed.test(next) ? next : (fallback || "index.html");
  }

  function homeFor(role) {
    if (role === "admin") return "admin.html";
    if (role === "shop_owner") return "dashboard.html";
    return "index.html";
  }

  /* ---------- layout ---------- */
  async function renderHeader() {
    var header = $("#site-header");
    if (!header) return;
    var p = sb ? await getProfile() : null;
    var links = ['<a href="index.html">Search</a>'];
    if (p) {
      if (p.role === "shop_owner") links.push('<a href="dashboard.html">My Shop</a>');
      if (p.role === "admin") links.push('<a href="admin.html">Admin</a>');
      links.push('<a href="account.html">Account</a>');
      links.push('<button type="button" class="linklike" id="logout-btn">Log out</button>');
    } else {
      links.push('<a href="login.html">Log in</a>');
      links.push('<a class="btn btn-small" href="login.html?mode=register&role=shop_owner">List your shop</a>');
    }
    header.innerHTML =
      '<div class="container header-inner">' +
        '<a class="logo" href="index.html" aria-label="' + esc(cfg.SITE_NAME) + ' home">' +
          '<span class="logo-mark" aria-hidden="true">LS</span><span>' + esc(cfg.SITE_NAME || "LocalShop Finder") + '</span></a>' +
        '<button type="button" class="nav-toggle" id="nav-toggle" aria-expanded="false" aria-controls="main-nav">Menu</button>' +
        '<nav id="main-nav" class="main-nav">' + links.join("") + '</nav>' +
      '</div>';
    var here = location.pathname.split("/").pop() || "index.html";
    $all("#main-nav a", header).forEach(function (a) { if (a.getAttribute("href") === here) a.classList.add("active"); });
    var t = $("#nav-toggle");
    t.addEventListener("click", function () {
      var open = $("#main-nav").classList.toggle("open");
      t.setAttribute("aria-expanded", open ? "true" : "false");
    });
    var lo = $("#logout-btn");
    if (lo) lo.addEventListener("click", signOut);
  }

  function renderFooter() {
    var f = $("#site-footer");
    if (!f) return;
    f.innerHTML = '<div class="container footer-inner"><p><strong>' + esc(cfg.SITE_NAME) +
      '</strong> - Find nearby shops. Check availability. Shop smarter.</p>' +
      '<p class="muted">Stock levels are entered by shop owners. Always check the "updated" time, and call the shop before travelling for important items.</p></div>';
  }

  function showFatal(message) {
    var main = $("main");
    if (main) main.innerHTML = '<div class="container"><div class="notice notice-error">' + esc(message) + '</div></div>';
  }

  function setBusy(btn, busy, text) {
    if (!btn) return;
    if (busy) { btn.dataset.label = btn.textContent; btn.textContent = text || "Please wait..."; btn.disabled = true; }
    else { btn.textContent = btn.dataset.label || btn.textContent; btn.disabled = false; }
  }

  /* Upload an image to Supabase Storage in the user's own folder; returns public URL */
  async function uploadImage(file) {
    if (!file) return "";
    var okTypes = ["image/jpeg", "image/png", "image/webp"];
    if (okTypes.indexOf(file.type) === -1) throw new Error("Only JPG, PNG or WEBP images are allowed.");
    if (file.size > (cfg.MAX_IMAGE_MB || 2) * 1024 * 1024) throw new Error("Image must be smaller than " + (cfg.MAX_IMAGE_MB || 2) + " MB.");
    var user = await getUser();
    if (!user) throw new Error("Please log in again.");
    var ext = file.type === "image/png" ? "png" : file.type === "image/webp" ? "webp" : "jpg";
    var path = user.id + "/" + Date.now() + "-" + Math.random().toString(36).slice(2, 8) + "." + ext;
    var up = await sb.storage.from("images").upload(path, file, { contentType: file.type, upsert: false });
    if (up.error) throw up.error;
    return sb.storage.from("images").getPublicUrl(path).data.publicUrl;
  }

  function emptyState(text) { return '<div class="empty">' + esc(text) + "</div>"; }

  /* ---------- boot ---------- */
  var readyResolve;
  var ready = new Promise(function (r) { readyResolve = r; });

  document.addEventListener("DOMContentLoaded", async function () {
    renderFooter();
    if (!configured) {
      var b = document.createElement("div");
      b.className = "setup-banner";
      b.textContent = "Setup needed: open config.js and paste your Supabase Project URL and anon key. See README.md.";
      document.body.insertBefore(b, document.body.firstChild);
    } else if (!sb) {
      var b2 = document.createElement("div");
      b2.className = "setup-banner";
      b2.textContent = "Could not load the Supabase library. Check your internet connection and refresh.";
      document.body.insertBefore(b2, document.body.firstChild);
    }
    try { await renderHeader(); } catch (e) { console.error(e); }
    readyResolve();
  });

  window.LSF = {
    sb: sb, cfg: cfg, configured: configured && !!sb, ready: ready,
    $: $, $all: $all, esc: esc, safeUrl: safeUrl, param: param, digits: digits,
    telHref: telHref, waHref: waHref, money: money, timeAgo: timeAgo, fmtDate: fmtDate,
    availability: availability, badge: badge, errMsg: errMsg, toast: toast,
    getUser: getUser, getProfile: getProfile, requireRole: requireRole, signOut: signOut,
    safeNext: safeNext, homeFor: homeFor, showFatal: showFatal, setBusy: setBusy,
    uploadImage: uploadImage, emptyState: emptyState
  };
})();
