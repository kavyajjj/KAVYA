/* Customer account: profile, saved shops, enquiries and replies */
(function () {
  "use strict";
  var L, me;

  document.addEventListener("DOMContentLoaded", async function () {
    L = window.LSF;
    await L.ready;
    if (!L.configured) return;
    me = await L.requireRole(null);
    if (!me) return;

    L.$("#p-email").value = me.email || "";
    L.$("#p-name").value = me.full_name || "";
    L.$("#p-phone").value = me.phone || "";
    L.$("#p-role").textContent = { customer: "Customer", shop_owner: "Shop owner", admin: "Administrator" }[me.role] || me.role;
    L.$("#profile-form").addEventListener("submit", saveProfile);
    L.$("#favs").addEventListener("click", removeFav);
    loadFavs();
    loadEnquiries();
  });

  async function saveProfile(e) {
    e.preventDefault();
    var btn = L.$("#p-save"); L.setBusy(btn, true, "Saving...");
    var res = await L.sb.from("profiles").update({
      full_name: L.$("#p-name").value.trim(), phone: L.$("#p-phone").value.trim()
    }).eq("id", me.id);
    L.setBusy(btn, false);
    if (res.error) { L.toast(L.errMsg(res.error), "error"); return; }
    L.toast("Profile saved.", "success");
  }

  async function loadFavs() {
    var res = await L.sb.from("favourites").select("shop_id, shops(id,shop_name,locality,verification_status)").eq("user_id", me.id).order("created_at", { ascending: false });
    var box = L.$("#favs");
    if (res.error) { box.innerHTML = '<div class="notice notice-error">' + L.esc(L.errMsg(res.error)) + "</div>"; return; }
    var list = (res.data || []).filter(function (f) { return f.shops; });
    if (!list.length) { box.innerHTML = L.emptyState("No saved shops yet. Open a shop and tap \"Save shop\"."); return; }
    box.innerHTML = list.map(function (f) {
      return '<div class="pick"><a href="shop.html?id=' + encodeURIComponent(f.shops.id) + '"><strong>' + L.esc(f.shops.shop_name) +
        '</strong></a><span class="muted small">' + L.esc(f.shops.locality) + '</span>' +
        '<button type="button" class="btn btn-small btn-ghost" data-unfav="' + L.esc(f.shop_id) + '">Remove</button></div>';
    }).join("");
  }

  async function removeFav(e) {
    var b = e.target.closest("[data-unfav]"); if (!b) return;
    var res = await L.sb.from("favourites").delete().eq("user_id", me.id).eq("shop_id", Number(b.dataset.unfav));
    if (res.error) { L.toast(L.errMsg(res.error), "error"); return; }
    loadFavs();
  }

  async function loadEnquiries() {
    var res = await L.sb.from("enquiries").select("id,message,reply,status,created_at,updated_at,shops(id,shop_name),products(product_name,brand,unit)")
      .eq("customer_id", me.id).order("created_at", { ascending: false }).limit(50);
    var box = L.$("#enquiries");
    if (res.error) { box.innerHTML = '<div class="notice notice-error">' + L.esc(L.errMsg(res.error)) + "</div>"; return; }
    if (!res.data.length) { box.innerHTML = L.emptyState("You have not sent any enquiries yet."); return; }
    box.innerHTML = res.data.map(function (q) {
      var prod = q.products ? [q.products.brand, q.products.product_name, q.products.unit].filter(Boolean).join(" ") : "General question";
      return '<div class="list-item"><div class="top"><div><strong>' +
        (q.shops ? '<a href="shop.html?id=' + encodeURIComponent(q.shops.id) + '">' + L.esc(q.shops.shop_name) + "</a>" : "Shop removed") +
        '</strong> &middot; <span class="muted">' + L.esc(prod) + '</span></div><span class="badge badge-' + L.esc(q.status) + '">' + L.esc(q.status) + "</span></div>" +
        "<p>" + L.esc(q.message) + '</p><p class="muted small">Sent ' + L.esc(L.fmtDate(q.created_at)) + "</p>" +
        (q.reply ? '<div class="notice notice-ok"><strong>Shop reply:</strong> ' + L.esc(q.reply) + "</div>" : '<p class="muted small">Waiting for the shop to reply.</p>') +
      "</div>";
    }).join("");
  }
})();
