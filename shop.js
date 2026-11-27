/* Shop details page */
(function () {
  "use strict";
  var L, shop, items = [], isFav = false, user = null;

  document.addEventListener("DOMContentLoaded", async function () {
    L = window.LSF;
    await L.ready;
    if (!L.configured) { L.$("#shop").innerHTML = L.emptyState("The website is not connected to the database yet."); return; }
    var id = Number(L.param("id"));
    if (!Number.isInteger(id) || id <= 0) { L.$("#shop").innerHTML = L.emptyState("Shop not found."); return; }

    var res = await L.sb.from("shops").select("*").eq("id", id).maybeSingle();
    if (res.error) { L.$("#shop").innerHTML = '<div class="notice notice-error">' + L.esc(L.errMsg(res.error)) + "</div>"; return; }
    if (!res.data) { L.$("#shop").innerHTML = L.emptyState("This shop does not exist or is not verified yet."); return; }
    shop = res.data;
    document.title = shop.shop_name + " - LocalShop Finder";
    user = await L.getUser();
    if (user) {
      var f = await L.sb.from("favourites").select("shop_id").eq("user_id", user.id).eq("shop_id", shop.id).maybeSingle();
      isFav = !!(f && f.data);
    }
    renderShop();
    await loadProducts();
    setupEnquiry();
  });

  function renderShop() {
    var s = shop;
    var tel = L.telHref(s.phone_number);
    var wa = L.waHref(s.whatsapp_number || s.phone_number, "Hi " + s.shop_name + ", I found you on LocalShop Finder.");
    var mapQ = s.latitude != null && s.longitude != null ? s.latitude + "," + s.longitude : s.address + ", " + s.locality + ", " + s.city;
    var mapUrl = "https://www.google.com/maps/search/?api=1&query=" + encodeURIComponent(mapQ);
    var img = L.safeUrl(s.image_url);
    var statusNote = s.verification_status !== "approved"
      ? '<div class="notice notice-warn">This shop is <strong>' + L.esc(s.verification_status) + "</strong> and is not visible to customers." +
        (s.status_reason ? " Reason: " + L.esc(s.status_reason) : "") + "</div>" : "";
    L.$("#shop").innerHTML = statusNote +
      '<div class="card"><div class="pg-head shop-head">' +
      (img ? '<img class="thumb" src="' + L.esc(img) + '" alt="">' : '<div class="thumb" aria-hidden="true">' + L.esc(s.shop_name.charAt(0).toUpperCase()) + "</div>") +
      '<div><h1>' + L.esc(s.shop_name) + "</h1>" +
      (s.verification_status === "approved" ? '<span class="verified">Verified by LocalShop Finder</span>' : "") + "</div></div>" +
      (s.description ? "<p>" + L.esc(s.description) + "</p>" : "") +
      '<div class="grid-2">' +
        '<p><strong>Address</strong><br>' + L.esc(s.address) + "<br>" + L.esc(s.locality) + ", " + L.esc(s.city) + "</p>" +
        '<p><strong>Contact</strong><br>' + L.esc(s.phone_number) + (s.opening_hours ? "<br><strong>Hours:</strong> " + L.esc(s.opening_hours) : "") + "</p>" +
      "</div>" +
      '<div class="btn-row">' +
        (tel ? '<a class="btn" href="' + L.esc(tel) + '">Call shop</a>' : "") +
        (wa ? '<a class="btn btn-ghost" href="' + L.esc(wa) + '" target="_blank" rel="noopener noreferrer">WhatsApp</a>' : "") +
        '<a class="btn btn-ghost" href="' + L.esc(mapUrl) + '" target="_blank" rel="noopener noreferrer">Directions</a>' +
        '<button type="button" class="btn btn-ghost" id="fav-btn">' + (isFav ? "Saved" : "Save shop") + "</button>" +
      "</div></div>";
    L.$("#fav-btn").addEventListener("click", toggleFav);
  }

  async function toggleFav() {
    if (!user) { location.href = "login.html?next=" + encodeURIComponent("shop.html?id=" + shop.id); return; }
    var btn = L.$("#fav-btn"); btn.disabled = true;
    var res = isFav
      ? await L.sb.from("favourites").delete().eq("user_id", user.id).eq("shop_id", shop.id)
      : await L.sb.from("favourites").insert({ user_id: user.id, shop_id: shop.id });
    btn.disabled = false;
    if (res.error) { L.toast(L.errMsg(res.error), "error"); return; }
    isFav = !isFav;
    btn.textContent = isFav ? "Saved" : "Save shop";
    L.toast(isFav ? "Shop saved to your account." : "Removed from saved shops.", "success");
  }

  async function loadProducts() {
    var res = await L.sb.from("inventory")
      .select("id,price,stock_quantity,is_available,last_updated,products(id,product_name,brand,unit,image_url,categories(name))")
      .eq("shop_id", shop.id);
    L.$("#products-section").hidden = false;
    if (res.error) { L.$("#products").innerHTML = '<div class="notice notice-error">' + L.esc(L.errMsg(res.error)) + "</div>"; return; }
    items = (res.data || []).filter(function (r) { return r.products; });
    items.sort(function (a, b) {
      var ia = L.availability(a).inStock ? 0 : 1, ib = L.availability(b).inStock ? 0 : 1;
      return ia - ib || a.products.product_name.localeCompare(b.products.product_name);
    });
    renderProducts();
    L.$("#filter").addEventListener("input", renderProducts);
  }

  function title(p) { return [p.brand, p.product_name, p.unit].filter(Boolean).join(" "); }

  function renderProducts() {
    var f = L.$("#filter").value.trim().toLowerCase();
    var list = items.filter(function (r) { return !f || title(r.products).toLowerCase().indexOf(f) !== -1; });
    if (!list.length) { L.$("#products").innerHTML = L.emptyState(items.length ? "No products match your filter." : "This shop has not listed any products yet."); return; }
    L.$("#products").innerHTML = '<div class="table-wrap"><table><thead><tr><th>Product</th><th>Category</th><th>Price</th><th>Availability</th><th>Last updated</th></tr></thead><tbody>' +
      list.map(function (r) {
        return "<tr><td><strong>" + L.esc(title(r.products)) + "</strong></td>" +
          "<td>" + L.esc(r.products.categories ? r.products.categories.name : "-") + "</td>" +
          "<td>" + L.esc(L.money(r.price)) + "</td>" +
          "<td>" + L.badge(r) + "</td>" +
          '<td class="muted">' + L.esc(L.timeAgo(r.last_updated)) + "</td></tr>";
      }).join("") + "</tbody></table></div>";
  }

  async function setupEnquiry() {
    if (shop.verification_status !== "approved") return;
    L.$("#enquiry-section").hidden = false;
    if (!user) {
      L.$("#enquiry-login").hidden = false;
      L.$("#enquiry-login-link").href = "login.html?next=" + encodeURIComponent("shop.html?id=" + shop.id);
      return;
    }
    var sel = L.$("#enq-product");
    items.forEach(function (r) {
      var o = document.createElement("option");
      o.value = String(r.products.id); o.textContent = title(r.products);
      sel.appendChild(o);
    });
    var pre = Number(L.param("product"));
    if (pre && items.some(function (r) { return r.products.id === pre; })) sel.value = String(pre);
    var prof = await L.getProfile();
    if (prof && prof.phone) L.$("#enq-phone").value = prof.phone;
    var form = L.$("#enquiry-form");
    form.hidden = false;
    form.addEventListener("submit", async function (e) {
      e.preventDefault();
      var btn = L.$("#enq-submit"); L.setBusy(btn, true, "Sending...");
      var res = await L.sb.from("enquiries").insert({
        customer_id: user.id, shop_id: shop.id,
        product_id: sel.value ? Number(sel.value) : null,
        message: L.$("#enq-message").value.trim(),
        contact_phone: L.$("#enq-phone").value.trim()
      });
      L.setBusy(btn, false);
      if (res.error) { L.toast(L.errMsg(res.error), "error"); return; }
      form.reset();
      L.toast("Enquiry sent. You will see the reply in your Account page.", "success");
    });
  }
})();
