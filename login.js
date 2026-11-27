/* Login, registration and password reset */
(function () {
  "use strict";
  var L;
  var forms = ["login-form", "register-form", "forgot-form", "reset-form"];

  function show(id) {
    forms.forEach(function (f) { L.$("#" + f).hidden = f !== id; });
    L.$("#tab-login").classList.toggle("active", id === "login-form");
    L.$("#tab-register").classList.toggle("active", id === "register-form");
    L.$("#auth-msg").innerHTML = "";
  }

  function msg(text, type) {
    L.$("#auth-msg").innerHTML = '<div class="notice notice-' + (type || "error") + '">' + L.esc(text) + "</div>";
  }

  document.addEventListener("DOMContentLoaded", async function () {
    L = window.LSF;
    await L.ready;
    if (!L.configured) { msg("The website is not connected to the database yet. See README.md."); return; }

    var isRecovery = /type=recovery/.test(location.hash) || L.param("mode") === "reset";
    L.sb.auth.onAuthStateChange(function (event) {
      if (event === "PASSWORD_RECOVERY") { isRecovery = true; show("reset-form"); }
    });

    L.$("#tab-login").addEventListener("click", function () { show("login-form"); });
    L.$("#tab-register").addEventListener("click", function () { show("register-form"); });
    L.$("#forgot-link").addEventListener("click", function () { show("forgot-form"); });
    L.$("#forgot-back").addEventListener("click", function () { show("login-form"); });

    if (L.param("mode") === "register") show("register-form");
    var roleParam = L.param("role");
    if (roleParam === "shop_owner" || roleParam === "customer") {
      L.$all('input[name="role"]').forEach(function (r) { r.checked = r.value === roleParam; });
    }

    var user = await L.getUser();
    if (isRecovery && user) { show("reset-form"); }
    else if (user) { await redirectAfterLogin(); return; }

    L.$("#login-form").addEventListener("submit", onLogin);
    L.$("#register-form").addEventListener("submit", onRegister);
    L.$("#forgot-form").addEventListener("submit", onForgot);
    L.$("#reset-form").addEventListener("submit", onReset);
  });

  async function redirectAfterLogin() {
    var p = await L.getProfile(true);
    if (!p) { msg("Your profile could not be loaded. Please contact support."); return; }
    if (p.is_suspended) { await L.sb.auth.signOut(); msg("Your account is suspended. Contact the administrator."); return; }
    location.replace(L.safeNext(L.param("next"), L.homeFor(p.role)));
  }

  async function onLogin(e) {
    e.preventDefault();
    var btn = L.$("#login-btn"); L.setBusy(btn, true, "Logging in...");
    var res = await L.sb.auth.signInWithPassword({
      email: L.$("#login-email").value.trim(), password: L.$("#login-password").value
    });
    L.setBusy(btn, false);
    if (res.error) { msg(L.errMsg(res.error)); return; }
    await redirectAfterLogin();
  }

  async function onRegister(e) {
    e.preventDefault();
    var pwd = L.$("#reg-password").value;
    if (!/[A-Za-z]/.test(pwd) || !/[0-9]/.test(pwd)) { msg("Password must contain at least one letter and one number."); return; }
    var roleEl = L.$('input[name="role"]:checked');
    var role = roleEl && roleEl.value === "shop_owner" ? "shop_owner" : "customer";
    var btn = L.$("#register-btn"); L.setBusy(btn, true, "Creating account...");
    var res = await L.sb.auth.signUp({
      email: L.$("#reg-email").value.trim(),
      password: pwd,
      options: {
        emailRedirectTo: location.origin + "/login.html",
        data: { full_name: L.$("#reg-name").value.trim(), phone: L.$("#reg-phone").value.trim(), role: role }
      }
    });
    L.setBusy(btn, false);
    if (res.error) { msg(L.errMsg(res.error)); return; }
    // Supabase returns a user with no identities when the email is already registered
    if (res.data && res.data.user && Array.isArray(res.data.user.identities) && res.data.user.identities.length === 0) {
      msg("This email is already registered. Log in instead."); return;
    }
    if (res.data && res.data.session) { await redirectAfterLogin(); return; }
    show("login-form");
    msg("Account created. Check your email and click the confirmation link, then log in.", "ok");
  }

  async function onForgot(e) {
    e.preventDefault();
    var btn = L.$("#forgot-btn"); L.setBusy(btn, true, "Sending...");
    var res = await L.sb.auth.resetPasswordForEmail(L.$("#forgot-email").value.trim(), {
      redirectTo: location.origin + "/login.html?mode=reset"
    });
    L.setBusy(btn, false);
    if (res.error) { msg(L.errMsg(res.error)); return; }
    msg("If this email is registered, a reset link has been sent.", "ok");
  }

  async function onReset(e) {
    e.preventDefault();
    var pwd = L.$("#new-password").value;
    if (!/[A-Za-z]/.test(pwd) || !/[0-9]/.test(pwd)) { msg("Password must contain at least one letter and one number."); return; }
    var btn = L.$("#reset-btn"); L.setBusy(btn, true, "Saving...");
    var res = await L.sb.auth.updateUser({ password: pwd });
    L.setBusy(btn, false);
    if (res.error) { msg(L.errMsg(res.error)); return; }
    L.toast("Password updated.", "success");
    history.replaceState(null, "", "login.html");
    await redirectAfterLogin();
  }
})();
