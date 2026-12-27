// "New …" button with a list of the existing items beside it. With no items, only the button shows.
import { escapeHtml } from "./core.js";
import { icon } from "./icons.js";

export function mountNewItem(slot, { label, items, onNew, onPick, listLabel }) {
  if (!slot) return;
  const has = items.length > 0;
  slot.innerHTML = `<div class="ni"><button type="button" class="primary-button ni-new">${icon("plus", 16)}<span>${escapeHtml(label)}</span></button>${has ? `<div class="ni-list"><button type="button" class="ni-toggle" aria-haspopup="listbox" aria-expanded="false"><span>${escapeHtml(listLabel)} <b>${items.length}</b></span>${icon("chevron-down", 16)}</button><ul class="ni-pop hidden" role="listbox">${items.map((it, i) => `<li><button type="button" role="option" data-i="${i}">${escapeHtml(it.name)}</button></li>`).join("")}</ul></div>` : ""}</div>`;
  slot.querySelector(".ni-new").addEventListener("click", onNew);
  if (!has) return;
  const toggle = slot.querySelector(".ni-toggle"), pop = slot.querySelector(".ni-pop");
  const close = () => { pop.classList.add("hidden"); toggle.setAttribute("aria-expanded", "false"); };
  toggle.addEventListener("click", (e) => { e.stopPropagation(); const open = pop.classList.toggle("hidden") === false; toggle.setAttribute("aria-expanded", String(open)); });
  pop.addEventListener("click", (e) => { const b = e.target.closest("[data-i]"); if (b) { close(); onPick(items[Number(b.dataset.i)]); } });
  document.addEventListener("click", function away(e) { if (!slot.isConnected) { document.removeEventListener("click", away); return; } if (!e.target.closest?.(".ni-list")) close(); });
}
