/* Admin dashboard: verification, moderation, users, catalogue, logs */
(function () {
  "use strict";
  var L, me, allShops = [], users = [], prodTimer = null;

  document.addEventListener("DOMContentLoaded", async function () {
    L = window.LSF;
    await L.ready;
    if (!L.configured) return;
    me = await L.requireRole(["admin"]);
    if (!me) return;
    L.$("#admin").hidden = false;

    L.$all(".tab").forEach(function (t) { t.addEventListener("click", function () { openTab(t.dataset.tab); }); });
    L.$("#pending").addEventListener("click", onShopAction);
    L.$("#shops").addEventListener("click", onShopAction);
    L.$("#shop-filter").addEventListener("input", renderShops);
    L.$("#reports").addEventListener("click", onReportAction);
    L.$("#report-filter").addEventListener("change", loadReports);
    L.$("#users").addEventListener("click", onUserAction);
    L.$("#users").addEventListener("change", onRoleChange);
    L.$("#user-filter").addEventListener("input", renderUsers);
    L.$("#cat-form").addEventListener("submit", addCategory);
    L.$("#categories").addEventListener("click", deleteCategory);
    L.$("#prod-filter").addEventListener("input", function () { clearTimeout(prodTimer); prodTimer = setTimeout(loadProducts, 300); });
    L.$("#products").addEventListener("click", deleteProduct);

    refreshAll();
  });

  function refreshAll() { loadStats(); loadShops(); loadReports(); loadUsers(); loadCategories(); loadProducts(); loadLogs(); }

  function openTab(name) {
    L.$all(".tab").forEach(function (t) { t.classList.toggle("active", t.dataset.tab === name); });
    L.$all("[data-panel]").forEach(function (p) { p.hidden = p.dataset.panel !== name; });
  }

  function errBox(sel, error) { L.$(sel).innerHTML = '<div class="notice notice-error">' + L.esc(L.errMsg(error)) + "</div>"; }

  async function loadStats() {
    var res = await L.sb.rpc("admin_stats");
    if (res.error) { errBox("#stats", res.error); return; }
    var s = res.data || {};
    var cards = [
      ["Total shops", s.total_shops], ["Pending verification", s.pending_shops, s.pending_shops > 0],
      ["Approved shops", s.approved_shops], ["Catalogue products", s.total_products],
      ["Inventory listings", s.inventory_rows], ["Stale listings (3+ days)", s.stale_inventory, s.stale_inventory > 0],
      ["Customers", s.customers], ["Shop owners", s.shop_owners],
      ["Open stock reports", s.open_reports, s.open_reports > 0], ["Enquiries sent", s.total_enquiries]
    ];
    L.$("#stats").innerHTML = cards.map(function (c) {
      return '<div class="stat' + (c[2] ? " alert" : "") + '"><div class="num">' + L.esc(c[1] == null ? 0 : c[1]) + '</div><div class="lbl">' + L.esc(c[0]) + "</div></div>";
    }).join("");
    L.$("#pending-count").textContent = s.pending_shops ? "(" + s.pending_shops + ")" : "";
    L.$("#report-count").textContent = s.open_reports ? "(" + s.open_reports + ")" : "";
  }

  /* ---------------- shops ---------------- */
  async function loadShops() {
    var res = await L.sb.from("shops").select("*").order("created_at", { ascending: false });
    if (res.error) { errBox("#pending", res.error); errBox("#shops", res.error); return; }
    allShops = res.data || [];
    var pending = allShops.filter(function (s) { return s.verification_status === "pending"; });
    L.$("#pending").innerHTML = pending.length ? pending.map(shopCard).join("") : L.emptyState("No shops waiting for verification.");
    renderShops();
  }

  function renderShops() {
    var f = L.$("#shop-filter").value.trim().toLowerCase();
    var list = allShops.filter(function (s) { return !f || (s.shop_name + " " + s.locality).toLowerCase().indexOf(f) !== -1; });
    L.$("#shops").innerHTML = list.length ? list.map(shopCard).join("") : L.emptyState("No shops found.");
  }

  function shopCard(s) {
    var tel = L.telHref(s.phone_number);
    var map = s.latitude != null ? "https://www.google.com/maps/search/?api=1&query=" + encodeURIComponent(s.latitude + "," + s.longitude) : "";
    var st = s.verification_status;
    var btns = [];
    if (st !== "approved") btns.push('<button type="button" class="btn btn-small" data-act="approved" data-id="' + s.id + '">Approve</button>');
    if (st === "pending") btns.push('<button type="button" class="btn btn-small btn-warn" data-act="rejected" data-id="' + s.id + '">Reject</button>');
    if (st === "approved") btns.push('<button type="button" class="btn btn-small btn-warn" data-act="suspended" data-id="' + s.id + '">Suspend</button>');
    btns.push('<button type="button" class="btn btn-small btn-danger" data-act="delete" data-id="' + s.id + '">Delete</button>');
    btns.push('<a class="btn btn-small btn-ghost" href="shop.html?id=' + s.id + '">Open</a>');
    return '<div class="list-item"><div class="top"><div><strong>' + L.esc(s.shop_name) + "</strong> &middot; " + L.esc(s.locality) + ", " + L.esc(s.city) + "</div>" +
      '<span class="badge badge-' + L.esc(st) + '">' + L.esc(st) + "</span></div>" +
      '<p class="small">' + L.esc(s.address) + "<br>Phone: " + (tel ? '<a href="' + L.esc(tel) + '">' + L.esc(s.phone_number) + "</a>" : L.esc(s.phone_number)) +
      (s.opening_hours ? " &middot; " + L.esc(s.opening_hours) : "") +
      (map ? ' &middot; <a href="' + L.esc(map) + '" target="_blank" rel="noopener noreferrer">Map</a>' : " &middot; <span class=\"muted\">No GPS location</span>") + "</p>" +
      (s.description ? '<p class="small muted">' + L.esc(s.description) + "</p>" : "") +
      (s.status_reason ? '<p class="small"><strong>Note:</strong> ' + L.esc(s.status_reason) + "</p>" : "") +
      '<p class="hint">Registered ' + L.esc(L.fmtDate(s.created_at)) + "</p>" +
      '<div class="btn-row">' + btns.join("") + "</div></div>";
  }

  async function onShopAction(e) {
    var b = e.target.closest("[data-act]"); if (!b) return;
    var id = Number(b.dataset.id), act = b.dataset.act, res;
    if (act === "delete") {
      if (!window.confirm("Permanently delete this shop and all its inventory? This cannot be undone.")) return;
      res = await L.sb.rpc("admin_delete_shop", { p_shop_id: id });
    } else {
      var reason = "";
      if (act !== "approved") {
        reason = window.prompt("Reason (shown to the shop owner):", act === "rejected" ? "Could not verify shop details." : "");
        if (reason === null) return;
      }
      res = await L.sb.rpc("admin_set_shop_status", { p_shop_id: id, p_status: act, p_reason: reason.slice(0, 300) });
    }
    if (res.error) { L.toast(L.errMsg(res.error), "error"); return; }
    L.toast("Done.", "success");
    loadShops(); loadStats(); loadLogs();
  }

  /* ---------------- reports ---------------- */
  async function loadReports() {
    var q = L.sb.from("stock_reports")
      .select("id,reason,note,status,created_at,inventory(id,stock_quantity,price,last_updated,shops(id,shop_name,phone_number),products(product_name,brand,unit))")
      .order("created_at", { ascending: false }).limit(200);
    if (L.$("#report-filter").value === "open") q = q.eq("status", "open");
    var res = await q;
    if (res.error) { errBox("#reports", res.error); return; }
    var reasons = { out_of_stock: "Not available", wrong_price: "Wrong price", shop_closed: "Shop closed", other: "Other" };
    var list = res.data || [];
    // Count reports per shop to spot repeat offenders
    var perShop = {};
    list.forEach(function (r) { var s = r.inventory && r.inventory.shops; if (s) perShop[s.id] = (perShop[s.id] || 0) + 1; });
    L.$("#reports").innerHTML = list.length ? list.map(function (r) {
      var inv = r.inventory || {}, s = inv.shops || {}, p = inv.products || {};
      var name = [p.brand, p.product_name, p.unit].filter(Boolean).join(" ") || "Deleted product";
      return '<div class="list-item"><div class="top"><div><strong>' + L.esc(name) + "</strong> at " +
        (s.id ? '<a href="shop.html?id=' + s.id + '">' + L.esc(s.shop_name) + "</a>" : "deleted shop") +
        (perShop[s.id] > 1 ? ' <span class="badge badge-open">' + perShop[s.id] + " reports</span>" : "") + "</div>" +
        '<span class="badge badge-' + L.esc(r.status) + '">' + L.esc(r.status) + "</span></div>" +
        "<p>" + L.esc(reasons[r.reason] || r.reason) + (r.note ? ": " + L.esc(r.note) : "") + "</p>" +
        '<p class="small muted">Listed: qty ' + L.esc(inv.stock_quantity) + ", " + L.esc(L.money(inv.price)) + ", updated " + L.esc(L.timeAgo(inv.last_updated)) +
        " &middot; Reported " + L.esc(L.fmtDate(r.created_at)) + (s.phone_number ? " &middot; Shop phone " + L.esc(s.phone_number) : "") + "</p>" +
        (r.status === "open" ? '<div class="btn-row"><button type="button" class="btn btn-small" data-rep="resolved" data-id="' + r.id + '">Mark resolved</button>' +
          '<button type="button" class="btn btn-small btn-ghost" data-rep="dismissed" data-id="' + r.id + '">Dismiss</button></div>' : "") + "</div>";
    }).join("") : L.emptyState("No reports.");
  }

  async function onReportAction(e) {
    var b = e.target.closest("[data-rep]"); if (!b) return;
    var res = await L.sb.rpc("admin_set_report_status", { p_report_id: Number(b.dataset.id), p_status: b.dataset.rep });
    if (res.error) { L.toast(L.errMsg(res.error), "error"); return; }
    loadReports(); loadStats(); loadLogs();
  }

  /* ---------------- users ---------------- */
  async function loadUsers() {
    var res = await L.sb.rpc("admin_list_users");
    if (res.error) { errBox("#users", res.error); return; }
    users = res.data || [];
    renderUsers();
  }

  function renderUsers() {
    var f = L.$("#user-filter").value.trim().toLowerCase();
    var list = users.filter(function (u) { return !f || ((u.email || "") + " " + (u.full_name || "")).toLowerCase().indexOf(f) !== -1; });
    if (!list.length) { L.$("#users").innerHTML = L.emptyState("No users found."); return; }
    L.$("#users").innerHTML = '<div class="table-wrap"><table><thead><tr><th>User</th><th>Phone</th><th>Role</th><th>Status</th><th></th></tr></thead><tbody>' +
      list.map(function (u) {
        var self = u.id === me.id;
        var roleSel = self ? L.esc(u.role) : '<select data-role="' + L.esc(u.id) + '" aria-label="Role">' + ["customer", "shop_owner", "admin"].map(function (r) {
          return '<option value="' + r + '"' + (u.role === r ? " selected" : "") + ">" + r + "</option>";
        }).join("") + "</select>";
        return "<tr><td><strong>" + L.esc(u.full_name || "-") + '</strong><div class="hint">' + L.esc(u.email) + "</div></td>" +
          "<td>" + L.esc(u.phone || "-") + "</td><td>" + roleSel + "</td>" +
          "<td>" + (u.is_suspended ? '<span class="badge badge-suspended">suspended</span>' : '<span class="badge badge-approved">active</span>') + "</td>" +
          "<td>" + (self ? '<span class="muted small">You</span>' : '<button type="button" class="btn btn-small ' + (u.is_suspended ? "" : "btn-danger") + '" data-suspend="' + L.esc(u.id) + '" data-val="' + (!u.is_suspended) + '">' + (u.is_suspended ? "Unsuspend" : "Suspend") + "</button>") + "</td></tr>";
      }).join("") + "</tbody></table></div>";
  }

  async function onUserAction(e) {
    var b = e.target.closest("[data-suspend]"); if (!b) return;
    var val = b.dataset.val === "true";
    if (val && !window.confirm("Suspend this user? If they own a shop, it will be hidden from customers.")) return;
    var res = await L.sb.rpc("admin_set_user_suspended", { p_user_id: b.dataset.suspend, p_suspended: val });
    if (res.error) { L.toast(L.errMsg(res.error), "error"); return; }
    L.toast(val ? "User suspended." : "User unsuspended. Re-approve their shop manually if needed.", "success");
    loadUsers(); loadShops(); loadStats(); loadLogs();
  }

  async function onRoleChange(e) {
    var s = e.target.closest("[data-role]"); if (!s) return;
    if (!window.confirm("Change this user's role to " + s.value + "?")) { renderUsers(); return; }
    var res = await L.sb.rpc("admin_set_user_role", { p_user_id: s.dataset.role, p_role: s.value });
    if (res.error) { L.toast(L.errMsg(res.error), "error"); renderUsers(); return; }
    L.toast("Role updated.", "success");
    loadUsers(); loadLogs();
  }

  /* ---------------- catalogue ---------------- */
  async function loadCategories() {
    var res = await L.sb.from("categories").select("id,name").order("name");
    if (res.error) { errBox("#categories", res.error); return; }
    L.$("#categories").innerHTML = (res.data || []).map(function (c) {
      return '<div class="pick"><span>' + L.esc(c.name) + '</span><button type="button" class="btn btn-small btn-ghost" data-delcat="' + c.id + '">Delete</button></div>';
    }).join("") || L.emptyState("No categories.");
  }

  async function addCategory(e) {
    e.preventDefault();
    var name = L.$("#cat-name").value.trim();
    var res = await L.sb.from("categories").insert({ name: name });
    if (res.error) { L.toast(/duplicate|unique/i.test(res.error.message) ? "That category already exists." : L.errMsg(res.error), "error"); return; }
    L.$("#cat-name").value = "";
    loadCategories();
  }

  async function deleteCategory(e) {
    var b = e.target.closest("[data-delcat]"); if (!b) return;
    if (!window.confirm("Delete this category? Products in it become uncategorised.")) return;
    var res = await L.sb.from("categories").delete().eq("id", Number(b.dataset.delcat));
    if (res.error) { L.toast(L.errMsg(res.error), "error"); return; }
    loadCategories();
  }

  async function loadProducts() {
    var f = L.$("#prod-filter").value.trim().replace(/[%_\\,()."']/g, " ").trim();
    var q = L.sb.from("products").select("id,product_name,brand,unit,categories(name)").order("product_name").limit(100);
    if (f) q = q.or("product_name.ilike.%" + f + "%,brand.ilike.%" + f + "%");
    var res = await q;
    if (res.error) { errBox("#products", res.error); return; }
    L.$("#products").innerHTML = (res.data || []).map(function (p) {
      return '<div class="pick"><span>' + L.esc([p.brand, p.product_name, p.unit].filter(Boolean).join(" ")) +
        ' <span class="hint">' + L.esc(p.categories ? p.categories.name : "Uncategorised") + "</span></span>" +
        '<button type="button" class="btn btn-small btn-danger" data-delprod="' + p.id + '">Delete</button></div>';
    }).join("") || L.emptyState("No products.");
  }

  async function deleteProduct(e) {
    var b = e.target.closest("[data-delprod]"); if (!b) return;
    if (!window.confirm("Delete this product from the catalogue? It will be removed from EVERY shop's inventory.")) return;
    var res = await L.sb.rpc("admin_delete_product", { p_product_id: Number(b.dataset.delprod) });
    if (res.error) { L.toast(L.errMsg(res.error), "error"); return; }
    L.toast("Product deleted.", "success");
    loadProducts(); loadStats(); loadLogs();
  }

  /* ---------------- logs ---------------- */
  async function loadLogs() {
    var res = await L.sb.from("admin_logs").select("*").order("created_at", { ascending: false }).limit(100);
    if (res.error) { errBox("#logs", res.error); return; }
    var list = res.data || [];
    L.$("#logs").innerHTML = list.length ? '<div class="table-wrap"><table><thead><tr><th>When</th><th>Action</th><th>Target</th><th>Details</th></tr></thead><tbody>' +
      list.map(function (l) {
        return "<tr><td>" + L.esc(L.fmtDate(l.created_at)) + "</td><td>" + L.esc(l.action) + "</td><td>" + L.esc(l.target_type + " #" + l.target_id) + "</td><td>" + L.esc(l.details) + "</td></tr>";
      }).join("") + "</tbody></table></div>" : L.emptyState("No admin actions yet.");
  }
})();
