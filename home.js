/* Customer homepage: search, price comparison, nearby shops */
(function () {
  "use strict";
  var L, rows = [], userPos = null, reportTarget = null, categories = [];

  document.addEventListener("DOMContentLoaded", async function () {
    L = window.LSF;
    await L.ready;
    if (!L.configured) { L.$("#results").innerHTML = L.emptyState("The website is not connected to the database yet."); return; }

    var u = new URLSearchParams(location.search);
    L.$("#q").value = (u.get("q") || "").slice(0, 80);

    await Promise.all([loadCategories(u.get("cat")), loadLocalities(u.get("loc"))]);
    loadShops();
    runSearch(false);

    L.$("#search-form").addEventListener("submit", function (e) { e.preventDefault(); runSearch(true); });
    L.$("#category").addEventListener("change", function () { syncChips(); runSearch(true); });
    L.$("#locality").addEventListener("change", function () { runSearch(true); loadShops(); });
    L.$("#only-stock").addEventListener("change", render);
    L.$("#sort").addEventListener("change", render);
    L.$("#geo-btn").addEventListener("click", locate);
    L.$("#results").addEventListener("click", onResultClick);
    L.$("#report-form").addEventListener("submit", submitReport);
    L.$("#report-cancel").addEventListener("click", function () { L.$("#report-dialog").close(); });
  });

  async function loadCategories(selected) {
    var res = await L.sb.from("categories").select("id,name").order("name");
    categories = res.data || [];
    var sel = L.$("#category");
    categories.forEach(function (c) {
      var o = document.createElement("option");
      o.value = String(c.id); o.textContent = c.name;
      sel.appendChild(o);
    });
    if (selected && categories.some(function (c) { return String(c.id) === selected; })) sel.value = selected;
    var chips = L.$("#category-chips");
    chips.innerHTML = '<button type="button" class="chip" data-cat="">All</button>' + categories.map(function (c) {
      return '<button type="button" class="chip" data-cat="' + L.esc(c.id) + '">' + L.esc(c.name) + "</button>";
    }).join("");
    chips.addEventListener("click", function (e) {
      var b = e.target.closest(".chip"); if (!b) return;
      sel.value = b.dataset.cat; syncChips(); runSearch(true);
    });
    syncChips();
  }

  function syncChips() {
    var v = L.$("#category").value;
    L.$all("#category-chips .chip").forEach(function (b) { b.classList.toggle("active", b.dataset.cat === v); });
  }

  async function loadLocalities(selected) {
    var res = await L.sb.rpc("list_localities");
    var sel = L.$("#locality");
    (res.data || []).forEach(function (r) {
      var o = document.createElement("option");
      o.value = r.locality; o.textContent = r.locality + " (" + r.shop_count + ")";
      sel.appendChild(o);
    });
    if (selected && (res.data || []).some(function (r) { return r.locality === selected; })) sel.value = selected;
  }

  function locate() {
    var st = L.$("#geo-status");
    if (!navigator.geolocation) { st.textContent = "Your browser does not support location. Pick a locality instead."; return; }
    st.textContent = "Getting your location...";
    navigator.geolocation.getCurrentPosition(function (p) {
      userPos = { lat: p.coords.latitude, lng: p.coords.longitude };
      st.textContent = "Showing distance from your current location.";
      L.$("#sort").value = "distance";
      runSearch(false);
    }, function () {
      st.textContent = "Location permission denied or unavailable. Choose your locality from the list instead.";
    }, { enableHighAccuracy: false, timeout: 10000, maximumAge: 300000 });
  }

  async function runSearch(updateUrl) {
    var q = L.$("#q").value.trim();
    var cat = L.$("#category").value;
    var loc = L.$("#locality").value;
    if (updateUrl) {
      var u = new URLSearchParams();
      if (q) u.set("q", q); if (cat) u.set("cat", cat); if (loc) u.set("loc", loc);
      history.replaceState(null, "", u.toString() ? "?" + u.toString() : location.pathname);
    }
    L.$("#results").innerHTML = '<div class="loading"><span class="spinner"></span> Searching shops...</div>';
    L.$("#results-title").textContent = q ? 'Results for "' + q + '"' : (cat || loc ? "Products" : "Recently updated products");
    var btn = L.$("#search-btn"); L.setBusy(btn, true, "Searching...");
    var res = await L.sb.rpc("search_inventory", {
      p_query: q, p_category_id: cat ? Number(cat) : null, p_locality: loc,
      p_lat: userPos ? userPos.lat : null, p_lng: userPos ? userPos.lng : null, p_limit: q ? 100 : 40
    });
    L.setBusy(btn, false);
    if (res.error) { L.$("#results").innerHTML = '<div class="notice notice-error">' + L.esc(L.errMsg(res.error)) + "</div>"; return; }
    rows = res.data || [];
    if (!q && !cat && !loc) rows.sort(function (a, b) { return new Date(b.last_updated) - new Date(a.last_updated); });
    render();
  }

  function render() {
    var onlyStock = L.$("#only-stock").checked;
    var sort = L.$("#sort").value;
    var list = rows.filter(function (r) { return !onlyStock || L.availability(r).inStock; });
    if (!list.length) {
      var q = L.$("#q").value.trim();
      L.$("#results").innerHTML = L.emptyState(q
        ? "No shop has listed \"" + q + "\" yet. Try a shorter word (e.g. \"rice\" instead of \"basmati rice 5kg\") or another locality."
        : "No products listed yet. Shops are being onboarded.");
      return;
    }

    // Group by product to compare prices across shops
    var groups = {}, order = [];
    list.forEach(function (r) {
      if (!groups[r.product_id]) { groups[r.product_id] = []; order.push(r.product_id); }
      groups[r.product_id].push(r);
    });

    var cmp = {
      price: function (a, b) { return a.price - b.price; },
      distance: function (a, b) { return (a.distance_km == null ? 1e9 : a.distance_km) - (b.distance_km == null ? 1e9 : b.distance_km); },
      fresh: function (a, b) { return new Date(b.last_updated) - new Date(a.last_updated); },
      best: function (a, b) {
        var ia = L.availability(a).inStock ? 0 : 1, ib = L.availability(b).inStock ? 0 : 1;
        if (ia !== ib) return ia - ib;
        if (a.distance_km != null && b.distance_km != null) return a.distance_km - b.distance_km;
        return a.price - b.price;
      }
    }[sort] || function () { return 0; };

    var html = order.map(function (pid) {
      var offers = groups[pid].slice().sort(cmp);
      var p = offers[0];
      var inStock = offers.filter(function (o) { return L.availability(o).inStock; });
      var minPrice = inStock.length > 1 ? Math.min.apply(null, inStock.map(function (o) { return Number(o.price); })) : null;
      var img = L.safeUrl(p.product_image);
      var title = [p.brand, p.product_name, p.unit].filter(Boolean).join(" ");
      return '<article class="product-group">' +
        '<div class="pg-head">' +
          (img ? '<img class="thumb" src="' + L.esc(img) + '" alt="" loading="lazy">' : '<div class="thumb" aria-hidden="true">' + L.esc(p.product_name.charAt(0).toUpperCase()) + "</div>") +
          '<div><div class="pg-title">' + L.esc(title) + '</div><div class="muted small">' + L.esc(p.category_name || "Uncategorised") +
          " &middot; " + offers.length + " shop" + (offers.length === 1 ? "" : "s") + " &middot; " + inStock.length + " in stock</div></div>" +
        "</div>" +
        offers.map(function (o) { return offerHtml(o, minPrice, title); }).join("") +
      "</article>";
    }).join("");
    L.$("#results").innerHTML = html;
  }

  function offerHtml(o, minPrice, title) {
    var a = L.availability(o);
    var tel = L.telHref(o.phone_number);
    var wa = L.waHref(o.whatsapp_number || o.phone_number, "Hi, is " + title + " available at your shop? (via LocalShop Finder)");
    var cheapest = minPrice !== null && a.inStock && Number(o.price) === minPrice;
    return '<div class="offer' + (a.inStock ? "" : " unavailable") + '">' +
      "<div>" +
        '<a class="shop-name" href="shop.html?id=' + encodeURIComponent(o.shop_id) + '">' + L.esc(o.shop_name) + "</a>" +
        '<div class="meta">' + L.badge(o) +
          (cheapest ? '<span class="badge cheapest">Lowest price</span>' : "") +
          "<span>" + L.esc(o.locality) + "</span>" +
          (o.distance_km != null ? "<span>" + (o.distance_km < 1 ? Math.round(o.distance_km * 1000) + " m" : o.distance_km.toFixed(1) + " km") + " away</span>" : "") +
          "<span>Updated " + L.esc(L.timeAgo(o.last_updated)) + "</span>" +
        "</div>" +
      "</div>" +
      '<div class="price">' + L.esc(L.money(o.price)) + "</div>" +
      '<div class="actions">' +
        (tel ? '<a class="btn btn-small" href="' + L.esc(tel) + '">Call to confirm</a>' : "") +
        (wa ? '<a class="btn btn-small btn-ghost" href="' + L.esc(wa) + '" target="_blank" rel="noopener noreferrer">WhatsApp</a>' : "") +
        '<a class="btn btn-small btn-ghost" href="shop.html?id=' + encodeURIComponent(o.shop_id) + '">View shop</a>' +
        '<button type="button" class="btn btn-small btn-ghost" data-report="' + L.esc(o.inventory_id) + '" data-what="' + L.esc(title + " at " + o.shop_name) + '">Report wrong stock</button>' +
      "</div>" +
    "</div>";
  }

  async function onResultClick(e) {
    var b = e.target.closest("[data-report]");
    if (!b) return;
    var user = await L.getUser();
    if (!user) { location.href = "login.html?next=" + encodeURIComponent("index.html" + location.search); return; }
    reportTarget = Number(b.dataset.report);
    L.$("#report-what").textContent = b.dataset.what;
    L.$("#report-note").value = "";
    L.$("#report-dialog").showModal();
  }

  async function submitReport(e) {
    e.preventDefault();
    var btn = L.$("#report-submit"); L.setBusy(btn, true, "Sending...");
    var user = await L.getUser();
    var res = await L.sb.from("stock_reports").insert({
      inventory_id: reportTarget, reporter_id: user ? user.id : null,
      reason: L.$("#report-reason").value, note: L.$("#report-note").value.trim().slice(0, 500)
    });
    L.setBusy(btn, false);
    if (res.error) { L.toast(L.errMsg(res.error), "error"); return; }
    L.$("#report-dialog").close();
    L.toast("Thank you. The shop and our team have been notified.", "success");
  }

  async function loadShops() {
    var loc = L.$("#locality").value;
    var q = L.sb.from("shops").select("id,shop_name,locality,address,opening_hours,image_url").eq("verification_status", "approved").order("shop_name").limit(12);
    if (loc) q = q.eq("locality", loc);
    var res = await q;
    var box = L.$("#shops");
    if (res.error) { box.innerHTML = '<div class="notice notice-error">' + L.esc(L.errMsg(res.error)) + "</div>"; return; }
    if (!res.data || !res.data.length) { box.innerHTML = L.emptyState("No verified shops in this area yet."); return; }
    box.innerHTML = res.data.map(function (s) {
      var img = L.safeUrl(s.image_url);
      return '<a class="card shop-card" href="shop.html?id=' + encodeURIComponent(s.id) + '">' +
        (img ? '<img class="thumb" src="' + L.esc(img) + '" alt="" loading="lazy">' : '<div class="thumb" aria-hidden="true">' + L.esc(s.shop_name.charAt(0).toUpperCase()) + "</div>") +
        '<div><div class="pg-title">' + L.esc(s.shop_name) + '</div><div class="verified">Verified shop</div>' +
        '<div class="muted small">' + L.esc(s.locality) + (s.opening_hours ? " &middot; " + L.esc(s.opening_hours) : "") + "</div></div></a>";
    }).join("");
  }
})();
