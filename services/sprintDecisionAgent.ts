export type Metrics = {
  views: number | null;
  comments: number | null;
  retention3: number | null;
  retention15: number | null;
  visits: number;
  starts: number;
  initial: number;
};
export function decideSprint(m: Metrics) {
  const flags: string[] = [];
  if (m.starts >= 10 && m.initial === 0)
    flags.push("audit_stripe_checkout_and_objections");
  if (m.visits >= 100 && m.starts === 0) flags.push("audit_offer_page");
  if (m.views == null || m.views < 300) return [...flags, "collect_more_data"];
  if (m.retention3 != null && m.retention3 < 50) flags.push("recut_hook");
  if (m.retention15 != null && m.retention15 < 30)
    flags.push("move_payoff_forward");
  if (m.comments != null && m.comments >= 10 && m.visits / m.comments < 0.1)
    flags.push("check_dm_template_transition");
  if (m.retention3 == null || m.retention15 == null || m.comments == null)
    flags.push("collect_more_data");
  else if (
    m.retention3 >= 50 &&
    m.retention15 >= 30 &&
    m.comments / m.views < 0.005
  )
    flags.push("sharpen_comment_cta");
  return flags;
}
