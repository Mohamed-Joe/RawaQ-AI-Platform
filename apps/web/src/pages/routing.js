import { pageMeta, renderSection, t } from "../core.js";

export function render() {
  const [titleKey, icon] = pageMeta["routing"];
  renderSection("routing", t(titleKey), icon);
}
