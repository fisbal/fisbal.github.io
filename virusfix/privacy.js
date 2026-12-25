"use strict";
{ const c = window.VF_ACCOUNT || {}; if (c.officer && c.contact) for (const e of document.querySelectorAll("[data-officer]")) e.textContent = `${c.officer}, ${c.contact}`; }
