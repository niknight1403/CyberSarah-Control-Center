// Only the owned production service may replace the retired public origin.
// Preview hosts and other deployments must keep their own configuration.
export const renderOrigin = "https://cybersarah-control-center-hmlc.onrender.com";

export function configureRenderOrigin(env: Record<string, string | undefined>) {
  if (env.RENDER_EXTERNAL_URL?.trim().replace(/\/+$/, "") !== renderOrigin) return;
  const legacy = "https://app.cybersarah-ki.com";
  const current = env.APP_BASE_URL?.trim().replace(/\/+$/, "");
  if (current && current !== legacy && current !== renderOrigin) return;
  env.APP_BASE_URL = renderOrigin;
  const origins = (env.APP_ALLOWED_ORIGINS ?? "").split(",").map(s => s.trim())
    .filter(value => value && value !== legacy);
  env.APP_ALLOWED_ORIGINS = [...new Set([...origins, renderOrigin])].join(",");
  if (env.OUTREACH_UNSUBSCRIBE_BASE_URL?.startsWith(legacy + "/")) {
    env.OUTREACH_UNSUBSCRIBE_BASE_URL = renderOrigin + env.OUTREACH_UNSUBSCRIBE_BASE_URL.slice(legacy.length);
  }
}
configureRenderOrigin(process.env);
