import { pageMeta, renderSection, t } from "../core.js";

export function render() {
  const [titleKey, icon] = pageMeta["monitoring"];
  renderSection("monitoring", t(titleKey), icon);
}
