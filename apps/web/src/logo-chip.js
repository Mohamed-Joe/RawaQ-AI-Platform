// A provider's official logo (or the generated mark when no logo exists), used on every page that shows a provider.
import { providerLogos, darkLogos } from "./provider-logos.js";
import { logoKey } from "./provider-catalog.js";
import { brandMark, escapeHtml } from "./core.js";

export function providerLogo(name, size = 28) {
  const src = providerLogos[logoKey(name)];
  const label = escapeHtml(name);
  return src
    ? `<span class="logo-chip${darkLogos.has(src) ? " lg-dark" : ""}" data-s="${size}" title="${label}"><img src="${src}" alt="${label}" width="${size}" height="${size}" loading="lazy"/></span>`
    : `<span class="logo-chip" data-s="${size}" title="${label}">${brandMark(name)}</span>`;
}
