/* =====================================================================
   LocalShop Finder - configuration
   1. Supabase Dashboard -> Project Settings -> API
   2. Copy "Project URL" and the "anon public" key below.
   NEVER put the service_role key here. This file is public.
   ===================================================================== */
window.LSF_CONFIG = {
  SUPABASE_URL: "https://pibtowfrywfybpnpltwo.supabase.co",
  SUPABASE_ANON_KEY: "sb_publishable_OVsL6NRhDyDlUyTgROY6PA_rew6l2YY",

  SITE_NAME: "LocalShop Finder",
  DEFAULT_CITY: "Mangaluru",

  /* Availability business rules (configurable, not universal standards) */
  LIMITED_STOCK_MAX: 5,      // 1..5 = "Limited stock", above = "In stock"
  STALE_AFTER_HOURS: 72,     // older than this = "Needs confirmation"

  /* Image uploads */
  MAX_IMAGE_MB: 2
};
