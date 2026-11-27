/* Shop owner dashboard */
(function () {
  "use strict";
  var L, me, shop, inventory = [], categories = [], selectedProduct = null, searchTimer = null;

  document.addEventListener("DOMContentLoaded", async function () {
    L = window.LSF;
    await L.ready;
    if (!L.configured) { L.$("#loading").hidden = true; return; }
    me = await L.requireRole(["shop_owner", "admin"]);
    if (!me) return;

    var cats = await L.sb.from("categories").select("id,name").order("name");
    categories = cats.data || [];

    var res = await L.sb.from("shops").select("*").eq("owner_id", me.id).maybeSingle();
    L.$("#loading").hidden = true;
    if (res.error) { L.showFatal(L.errMsg(res.error)); return; }
    if (!res.data) { showCreateShop(); return; }
    shop = res.data;
    initDashboard();
  });

  /* ---------------- shop form (create + edit) ---------------- */
  function shopFormHtml(s) {
    s = s || {};
    return '<form id="shop-form">' +
      '<div class="grid-2">' +
        field("sf-name", "Shop name", '<input id="sf-name" required minlength="2" maxlength="100" value="' + L.esc(s.shop_name) + '">') +
        field("sf-phone", "Shop phone number", '<input id="sf-phone" type="tel" required pattern="[0-9+ \\-]{7,20}" maxlength="20" value="' + L.esc(s.phone_number) + '">') +
        field("sf-whatsapp", "WhatsApp number (optional)", '<input id="sf-whatsapp" type="tel" pattern="[0-9+ \\-]{7,20}" maxlength="20" value="' + L.esc(s.whatsapp_number) + '">') +
        field("sf-hours", "Opening hours", '<input id="sf-hours" maxlength="120" placeholder="Mon-Sat 8 am - 9 pm" value="' + L.esc(s.opening_hours) + '">') +
        field("sf-locality", "Locality / area", '<input id="sf-locality" required minlength="2" maxlength="80" placeholder="e.g. Hampankatta" value="' + L.esc(s.locality) + '">') +
        field("sf-city", "City", '<input id="sf-city" required minlength="2" maxlength="80" value="' + L.esc(s.city || L.cfg.DEFAULT_CITY || "") + '">') +
      "</div>" +
      field("sf-address", "Full address", '<textarea id="sf-address" required minlength="5" maxlength="300">' + L.esc(s.address) + "</textarea>") +
      field("sf-desc", "Short description (optional)", '<textarea id="sf-desc" maxlength="500" placeholder="What do you sell? Do you deliver nearby?">' + L.esc(s.description) + "</textarea>") +
      '<div class="grid-2">' +
        field("sf-lat", "Latitude", '<input id="sf-lat" type="number" step="any" min="-90" max="90" value="' + L.esc(s.latitude == null ? "" : s.latitude) + '">') +
        field("sf-lng", "Longitude", '<input id="sf-lng" type="number" step="any" min="-180" max="180" value="' + L.esc(s.longitude == null ? "" : s.longitude) + '">') +
      "</div>" +
      '<p><button type="button" class="btn btn-ghost btn-small" id="sf-geo">Use my current location (stand inside your shop)</button> <span class="hint" id="sf-geo-status">Location lets customers see how far you are.</span></p>' +
      field("sf-image", "Shop photo (optional, max 2 MB)", '<input id="sf-image" type="file" accept="image/jpeg,image/png,image/webp">') +
      (s.id ? '<p class="hint">Changing shop name, address or phone sends your shop back for re-verification.</p>' : "") +
      '<button class="btn" type="submit" id="sf-btn">' + (s.id ? "Save changes" : "Submit for verification") + "</button>" +
    "</form>";
  }

  function field(id, label, input) { return '<div class="field"><label for="' + id + '">' + label + "</label>" + input + "</div>"; }

  function bindShopForm(existing) {
    L.$("#sf-geo").addEventListener("click", function () {
      var st = L.$("#sf-geo-status");
      if (!navigator.geolocation) { st.textContent = "Location not supported by this browser."; return; }
      st.textContent = "Getting location...";
      navigator.geolocation.getCurrentPosition(function (p) {
        L.$("#sf-lat").value = p.coords.latitude.toFixed(6);
        L.$("#sf-lng").value = p.coords.longitude.toFixed(6);
        st.textContent = "Location captured (accuracy about " + Math.round(p.coords.accuracy) + " m).";
      }, function () { st.textContent = "Could not get location. You can type it from Google Maps."; }, { enableHighAccuracy: true, timeout: 15000 });
    });

    L.$("#shop-form").addEventListener("submit", async function (e) {
      e.preventDefault();
      var btn = L.$("#sf-btn"); L.setBusy(btn, true, "Saving...");
      try {
        var lat = L.$("#sf-lat").value.trim(), lng = L.$("#sf-lng").value.trim();
        if ((lat === "") !== (lng === "")) throw new Error("Enter both latitude and longitude, or leave both empty.");
        var data = {
          shop_name: L.$("#sf-name").value.trim(),
          phone_number: L.$("#sf-phone").value.trim(),
          whatsapp_number: L.$("#sf-whatsapp").value.trim(),
          opening_hours: L.$("#sf-hours").value.trim(),
          locality: L.$("#sf-locality").value.trim(),
          city: L.$("#sf-city").value.trim(),
          address: L.$("#sf-address").value.trim(),
          description: L.$("#sf-desc").value.trim(),
          latitude: lat === "" ? null : Number(lat),
          longitude: lng === "" ? null : Number(lng)
        };
        var file = L.$("#sf-image").files[0];
        if (file) data.image_url = await L.uploadImage(file);
        var res = existing
          ? await L.sb.from("shops").update(data).eq("id", existing.id).select().single()
          : await L.sb.from("shops").insert(Object.assign({ owner_id: me.id }, data)).select().single();
        if (res.error) throw res.error;
        shop = res.data;
        L.toast(existing ? "Shop details saved." : "Shop submitted for verification.", "success");
        if (!existing) { L.$("#create-shop").hidden = true; initDashboard(); }
        else { renderHeaderStatus(); renderProfile(); }
      } catch (err) {
        L.toast(L.errMsg(err), "error");
      } finally {
        L.setBusy(btn, false);
      }
    });
  }

  function showCreateShop() {
    L.$("#create-shop").hidden = false;
    L.$("#create-shop-card").innerHTML = shopFormHtml(null);
    bindShopForm(null);
  }

  /* ---------------- dashboard ---------------- */
  function initDashboard() {
    L.$("#dash").hidden = false;
    L.$("#view-public").href = "shop.html?id=" + encodeURIComponent(shop.id);
    L.$("#stale-hours").textContent = String(L.cfg.STALE_AFTER_HOURS || 72);
    renderHeaderStatus();

    L.$all(".tab").forEach(function (t) {
      t.addEventListener("click", function () { openTab(t.dataset.tab); });
    });
    L.$("#confirm-all").addEventListener("click", confirmAll);
    L.$("#inv-filter").addEventListener("input", renderInventory);
    L.$("#inv-show").addEventListener("change", renderInventory);
    L.$("#inventory").addEventListener("click", onInventoryClick);
    L.$("#cat-search").addEventListener("input", function () { clearTimeout(searchTimer); searchTimer = setTimeout(searchCatalogue, 300); });
    L.$("#cat-results").addEventListener("click", onPickProduct);
    L.$("#add-stock-form").addEventListener("submit", addStock);
    L.$("#new-product-form").addEventListener("submit", createProduct);
    L.$("#enquiries").addEventListener("submit", onReply);
    L.$("#enquiries").addEventListener("click", onEnquiryClick);

    var sel = L.$("#np-category");
    sel.innerHTML = '<option value="">Choose a category</option>' + categories.map(function (c) {
      return '<option value="' + L.esc(c.id) + '">' + L.esc(c.name) + "</option>";
    }).join("");

    renderProfile();
    loadInventory();
    loadEnquiries();
    loadReports();
  }

  function renderHeaderStatus() {
    L.$("#shop-title").textContent = shop.shop_name;
    L.$("#shop-status").innerHTML = '<span class="badge badge-' + L.esc(shop.verification_status) + '">' + L.esc(shop.verification_status) + "</span>";
    var n = "";
    if (shop.verification_status === "pending") n = '<div class="notice notice-warn"><strong>Waiting for verification.</strong> Your shop is hidden from customers until our team approves it. You can already add stock for products in the catalogue. ' + (shop.status_reason ? L.esc(shop.status_reason) : "") + "</div>";
    if (shop.verification_status === "rejected") n = '<div class="notice notice-error"><strong>Verification rejected.</strong> ' + L.esc(shop.status_reason || "") + " Update your shop profile and it will be reviewed again.</div>";
    if (shop.verification_status === "suspended") n = '<div class="notice notice-error"><strong>Shop suspended.</strong> ' + L.esc(shop.status_reason || "") + " Contact the administrator.</div>";
    L.$("#status-notice").innerHTML = n;
    var canCreate = shop.verification_status === "approved";
    L.$("#new-product-form").hidden = !canCreate;
    L.$("#new-product-note").textContent = canCreate
      ? "Use the exact name printed on the pack. Duplicates are blocked automatically."
      : "You can add new catalogue products after your shop is approved.";
  }

  function openTab(name) {
    L.$all(".tab").forEach(function (t) { t.classList.toggle("active", t.dataset.tab === name); });
    L.$all("[data-panel]").forEach(function (p) { p.hidden = p.dataset.panel !== name; });
  }

  function renderProfile() {
    L.$("#profile-card").innerHTML = "<h2>Shop profile</h2>" + shopFormHtml(shop);
    bindShopForm(shop);
  }

  /* ---------------- inventory ---------------- */
  async function loadInventory() {
    var res = await L.sb.from("inventory")
      .select("id,price,stock_quantity,is_available,last_updated,product_id,products(product_name,brand,unit)")
      .eq("shop_id", shop.id);
    if (res.error) { L.$("#inventory").innerHTML = '<div class="notice notice-error">' + L.esc(L.errMsg(res.error)) + "</div>"; return; }
    inventory = (res.data || []).filter(function (r) { return r.products; });
    inventory.sort(function (a, b) { return pname(a).localeCompare(pname(b)); });
    renderInventory();
    renderStats();
  }

  function pname(r) { return [r.products.brand, r.products.product_name, r.products.unit].filter(Boolean).join(" "); }

  function renderStats(extra) {
    var c = { total: inventory.length, in: 0, low: 0, out: 0, stale: 0 };
    inventory.forEach(function (r) { var a = L.availability(r); c[a.key]++; });
    var newEnq = extra && extra.enq != null ? extra.enq : (renderStats.enq || 0);
    var openRep = extra && extra.rep != null ? extra.rep : (renderStats.rep || 0);
    renderStats.enq = newEnq; renderStats.rep = openRep;
    var cards = [
      ["Products listed", c.total, false], ["In stock", c.in, false], ["Limited stock", c.low, false],
      ["Out of stock", c.out, false], ["Need confirmation", c.stale, c.stale > 0],
      ["New enquiries", newEnq, newEnq > 0], ["Open stock reports", openRep, openRep > 0]
    ];
    L.$("#stats").innerHTML = cards.map(function (x) {
      return '<div class="stat' + (x[2] ? " alert" : "") + '"><div class="num">' + x[1] + '</div><div class="lbl">' + L.esc(x[0]) + "</div></div>";
    }).join("");
  }

  function renderInventory() {
    var f = L.$("#inv-filter").value.trim().toLowerCase();
    var show = L.$("#inv-show").value;
    var list = inventory.filter(function (r) {
      var a = L.availability(r);
      if (f && pname(r).toLowerCase().indexOf(f) === -1) return false;
      if (show === "attention") return a.key !== "in";
      if (show === "out") return a.key === "out";
      return true;
    });
    if (!inventory.length) { L.$("#inventory").innerHTML = L.emptyState("No products yet. Use the \"Add product\" tab."); return; }
    if (!list.length) { L.$("#inventory").innerHTML = L.emptyState("Nothing matches this filter."); return; }
    L.$("#inventory").innerHTML = '<div class="table-wrap"><table><thead><tr><th>Product</th><th>Quantity</th><th>Price (Rs.)</th><th>Available</th><th>Status</th><th></th></tr></thead><tbody>' +
      list.map(function (r) {
        return '<tr data-id="' + L.esc(r.id) + '">' +
          "<td><strong>" + L.esc(pname(r)) + '</strong><div class="hint">Updated ' + L.esc(L.timeAgo(r.last_updated)) + "</div></td>" +
          '<td><span class="qty-ctrl"><button type="button" data-step="-1" aria-label="Decrease">-</button>' +
            '<input class="inline" type="number" min="0" max="1000000" step="1" data-field="qty" value="' + L.esc(r.stock_quantity) + '" aria-label="Quantity">' +
            '<button type="button" data-step="1" aria-label="Increase">+</button></span></td>' +
          '<td><input class="inline" type="number" min="0" max="10000000" step="0.01" data-field="price" value="' + L.esc(r.price) + '" aria-label="Price"></td>' +
          '<td><input type="checkbox" data-field="avail"' + (r.is_available ? " checked" : "") + ' aria-label="Available"></td>' +
          "<td>" + L.badge(r) + "</td>" +
          '<td><div class="btn-row"><button type="button" class="btn btn-small" data-save>Save</button>' +
          '<button type="button" class="btn btn-small btn-ghost" data-delete>Remove</button></div></td></tr>';
      }).join("") + "</tbody></table></div>";
  }

  async function onInventoryClick(e) {
    var tr = e.target.closest("tr[data-id]"); if (!tr) return;
    var id = Number(tr.dataset.id);
    var step = e.target.closest("[data-step]");
    if (step) {
      var q = L.$('[data-field="qty"]', tr);
      q.value = Math.max(0, (parseInt(q.value, 10) || 0) + Number(step.dataset.step));
      return;
    }
    if (e.target.closest("[data-save]")) {
      var qty = parseInt(L.$('[data-field="qty"]', tr).value, 10);
      var price = Number(L.$('[data-field="price"]', tr).value);
      if (!Number.isInteger(qty) || qty < 0) { L.toast("Quantity must be 0 or more.", "error"); return; }
      if (!isFinite(price) || price < 0) { L.toast("Price must be 0 or more.", "error"); return; }
      var btn = e.target.closest("[data-save]"); L.setBusy(btn, true, "...");
      var res = await L.sb.from("inventory").update({
        stock_quantity: qty, price: Math.round(price * 100) / 100, is_available: L.$('[data-field="avail"]', tr).checked
      }).eq("id", id).select("id,price,stock_quantity,is_available,last_updated,product_id,products(product_name,brand,unit)").single();
      L.setBusy(btn, false);
      if (res.error) { L.toast(L.errMsg(res.error), "error"); return; }
      inventory = inventory.map(function (r) { return r.id === id ? res.data : r; });
      renderInventory(); renderStats();
      L.toast("Saved.", "success");
      return;
    }
    if (e.target.closest("[data-delete]")) {
      if (!window.confirm("Remove this product from your shop?")) return;
      var d = await L.sb.from("inventory").delete().eq("id", id);
      if (d.error) { L.toast(L.errMsg(d.error), "error"); return; }
      inventory = inventory.filter(function (r) { return r.id !== id; });
      renderInventory(); renderStats();
      L.toast("Removed.", "success");
    }
  }

  async function confirmAll() {
    var btn = L.$("#confirm-all"); L.setBusy(btn, true, "Confirming...");
    var res = await L.sb.rpc("confirm_all_stock");
    L.setBusy(btn, false);
    if (res.error) { L.toast(L.errMsg(res.error), "error"); return; }
    L.toast(res.data + " products confirmed as up to date.", "success");
    loadInventory();
  }

  /* ---------------- add product ---------------- */
  async function searchCatalogue() {
    var q = L.$("#cat-search").value.trim();
    var box = L.$("#cat-results");
    if (q.length < 2) { box.innerHTML = ""; return; }
    var safe = q.replace(/[%_\\,()."']/g, " ").trim();
    if (!safe) { box.innerHTML = ""; return; }
    var res = await L.sb.from("products").select("id,product_name,brand,unit")
      .or("product_name.ilike.%" + safe + "%,brand.ilike.%" + safe + "%").order("product_name").limit(20);
    if (res.error) { box.innerHTML = '<div class="notice notice-error">' + L.esc(L.errMsg(res.error)) + "</div>"; return; }
    var have = {}; inventory.forEach(function (r) { have[r.product_id] = true; });
    if (!res.data.length) { box.innerHTML = L.emptyState("Not found in the catalogue. Add it as a new product below."); return; }
    box.innerHTML = res.data.map(function (p) {
      var name = [p.brand, p.product_name, p.unit].filter(Boolean).join(" ");
      return '<div class="pick"><span>' + L.esc(name) + "</span>" + (have[p.id]
        ? '<span class="muted small">Already in your shop</span>'
        : '<button type="button" class="btn btn-small" data-pick="' + L.esc(p.id) + '" data-name="' + L.esc(name) + '">Select</button>') + "</div>";
    }).join("");
  }

  function onPickProduct(e) {
    var b = e.target.closest("[data-pick]"); if (!b) return;
    selectProduct({ id: Number(b.dataset.pick), name: b.dataset.name });
  }

  function selectProduct(p) {
    selectedProduct = p;
    L.$("#add-product-name").textContent = p.name;
    L.$("#add-stock-card").hidden = false;
    L.$("#add-price").value = ""; L.$("#add-qty").value = "";
    L.$("#add-price").focus();
  }

  async function addStock(e) {
    e.preventDefault();
    if (!selectedProduct) return;
    var price = Number(L.$("#add-price").value), qty = parseInt(L.$("#add-qty").value, 10);
    if (!isFinite(price) || price < 0 || !Number.isInteger(qty) || qty < 0) { L.toast("Enter a valid price and quantity.", "error"); return; }
    var btn = L.$("#add-stock-btn"); L.setBusy(btn, true, "Adding...");
    var res = await L.sb.from("inventory").insert({
      shop_id: shop.id, product_id: selectedProduct.id, price: Math.round(price * 100) / 100, stock_quantity: qty, is_available: true
    });
    L.setBusy(btn, false);
    if (res.error) { L.toast(L.errMsg(res.error), "error"); return; }
    L.toast(selectedProduct.name + " added to your shop.", "success");
    selectedProduct = null;
    L.$("#add-stock-card").hidden = true;
    L.$("#cat-search").value = ""; L.$("#cat-results").innerHTML = "";
    loadInventory();
  }

  async function createProduct(e) {
    e.preventDefault();
    var btn = L.$("#np-btn"); L.setBusy(btn, true, "Creating...");
    try {
      var data = {
        product_name: L.$("#np-name").value.trim(),
        brand: L.$("#np-brand").value.trim(),
        unit: L.$("#np-unit").value.trim(),
        category_id: Number(L.$("#np-category").value) || null,
        description: L.$("#np-desc").value.trim()
      };
      if (!data.category_id) throw new Error("Choose a category.");
      var file = L.$("#np-image").files[0];
      if (file) data.image_url = await L.uploadImage(file);
      var res = await L.sb.from("products").insert(data).select("id,product_name,brand,unit").single();
      if (res.error) throw res.error;
      L.$("#new-product-form").reset();
      L.toast("Product created. Now set your price and stock.", "success");
      selectProduct({ id: res.data.id, name: [res.data.brand, res.data.product_name, res.data.unit].filter(Boolean).join(" ") });
      L.$("#add-stock-card").scrollIntoView({ behavior: "smooth", block: "center" });
    } catch (err) {
      L.toast(L.errMsg(err), "error");
    } finally {
      L.setBusy(btn, false);
    }
  }

  /* ---------------- enquiries ---------------- */
  async function loadEnquiries() {
    var res = await L.sb.from("enquiries").select("id,message,contact_phone,status,reply,created_at,products(product_name,brand,unit)")
      .eq("shop_id", shop.id).order("created_at", { ascending: false }).limit(100);
    var box = L.$("#enquiries");
    if (res.error) { box.innerHTML = '<div class="notice notice-error">' + L.esc(L.errMsg(res.error)) + "</div>"; return; }
    var list = res.data || [];
    var n = list.filter(function (q) { return q.status === "new"; }).length;
    L.$("#enq-count").textContent = n ? "(" + n + ")" : "";
    renderStats({ enq: n });
    if (!list.length) { box.innerHTML = L.emptyState("No enquiries yet."); return; }
    box.innerHTML = list.map(function (q) {
      var prod = q.products ? [q.products.brand, q.products.product_name, q.products.unit].filter(Boolean).join(" ") : "General question";
      var tel = L.telHref(q.contact_phone);
      return '<div class="list-item"><div class="top"><strong>' + L.esc(prod) + '</strong><span class="badge badge-' + L.esc(q.status) + '">' + L.esc(q.status) + "</span></div>" +
        "<p>" + L.esc(q.message) + "</p>" +
        '<p class="muted small">' + L.esc(L.fmtDate(q.created_at)) + (tel ? ' &middot; <a href="' + L.esc(tel) + '">Call ' + L.esc(q.contact_phone) + "</a>" : "") + "</p>" +
        '<form data-reply="' + L.esc(q.id) + '"><div class="field"><label for="reply-' + L.esc(q.id) + '">Your reply</label>' +
        '<textarea id="reply-' + L.esc(q.id) + '" maxlength="1000" required>' + L.esc(q.reply) + "</textarea></div>" +
        '<div class="btn-row"><button class="btn btn-small" type="submit">Send reply</button>' +
        (q.status !== "closed" ? '<button class="btn btn-small btn-ghost" type="button" data-close="' + L.esc(q.id) + '">Mark closed</button>' : "") + "</div></form></div>";
    }).join("");
  }

  async function onReply(e) {
    var f = e.target.closest("form[data-reply]"); if (!f) return;
    e.preventDefault();
    var reply = L.$("textarea", f).value.trim();
    if (!reply) return;
    var res = await L.sb.from("enquiries").update({ reply: reply, status: "replied" }).eq("id", Number(f.dataset.reply));
    if (res.error) { L.toast(L.errMsg(res.error), "error"); return; }
    L.toast("Reply sent.", "success");
    loadEnquiries();
  }

  async function onEnquiryClick(e) {
    var b = e.target.closest("[data-close]"); if (!b) return;
    var res = await L.sb.from("enquiries").update({ status: "closed" }).eq("id", Number(b.dataset.close));
    if (res.error) { L.toast(L.errMsg(res.error), "error"); return; }
    loadEnquiries();
  }

  /* ---------------- stock reports ---------------- */
  async function loadReports() {
    var res = await L.sb.from("stock_reports")
      .select("id,reason,note,status,created_at,inventory!inner(shop_id,products(product_name,brand,unit))")
      .eq("inventory.shop_id", shop.id).order("created_at", { ascending: false }).limit(100);
    var box = L.$("#reports");
    if (res.error) { box.innerHTML = '<div class="notice notice-error">' + L.esc(L.errMsg(res.error)) + "</div>"; return; }
    var list = res.data || [];
    var open = list.filter(function (r) { return r.status === "open"; }).length;
    L.$("#rep-count").textContent = open ? "(" + open + ")" : "";
    renderStats({ rep: open });
    if (!list.length) { box.innerHTML = L.emptyState("No stock reports. Keep it that way by updating stock daily."); return; }
    var reasons = { out_of_stock: "Product was not available", wrong_price: "Price was different", shop_closed: "Shop was closed", other: "Other" };
    box.innerHTML = list.map(function (r) {
      var p = r.inventory && r.inventory.products ? [r.inventory.products.brand, r.inventory.products.product_name, r.inventory.products.unit].filter(Boolean).join(" ") : "Product";
      return '<div class="list-item"><div class="top"><strong>' + L.esc(p) + '</strong><span class="badge badge-' + L.esc(r.status) + '">' + L.esc(r.status) + "</span></div>" +
        "<p>" + L.esc(reasons[r.reason] || r.reason) + (r.note ? ": " + L.esc(r.note) : "") + '</p><p class="muted small">' + L.esc(L.fmtDate(r.created_at)) + "</p></div>";
    }).join("");
  }
})();
