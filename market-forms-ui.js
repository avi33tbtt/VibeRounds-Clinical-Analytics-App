// Forms from VCEI, in the Marketplace card (administrators). Talks to /api/market/forms (market-forms.js). PROTOTYPE. Synthetic data only.
// Text only (textContent). Nothing is stored in the browser. Nothing installs by itself. The same file is used by the Case and Cohort apps.
(function () {
'use strict';
document.addEventListener('DOMContentLoaded', () => {
  const card = document.getElementById('mkCard');
  if (!card) return;
  const node = (tag, text) => { const n = document.createElement(tag); if (text !== undefined) n.textContent = text; return n; };
  const button = (text, fn) => { const b = node('button', text); b.type = 'button'; b.style.marginRight = '8px'; b.addEventListener('click', fn); return b; };
  const msg = node('span'), list = node('div');
  msg.setAttribute('role', 'status');
  let busy = false;

  async function call(action, id) {
    if (busy) return;
    busy = true; msg.textContent = ' Working...';
    try {
      const r = await fetch('/api/market/forms' + (action ? '/' + action : ''), action ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id }) } : {});
      const j = await r.json().catch(() => null);
      if (!r.ok || !j || !j.success) throw new Error((j && j.error) || `HTTP ${r.status}`);
      draw(j);
      msg.textContent = j.synced ? '' : ' Sync from the Marketplace to see what is offered.';
    } catch (e) { msg.textContent = ' ' + e.message; }
    finally { busy = false; }
  }

  function draw(j) {
    list.textContent = '';
    if (!j.forms.length) list.appendChild(node('p', 'No forms are offered or installed.'));
    for (const f of j.forms) {
      const box = node('div');
      box.style.cssText = 'border-top:1px solid #cfd8dc;padding:6px 0;overflow-wrap:anywhere';
      box.appendChild(node('h4', `Form: ${f.title} (${f.draft ? 'draft' : 'reviewed'})`));
      box.appendChild(node('p', `version ${f.version || 'unknown'}; ${f.installed ? (f.on ? 'installed, on' : 'installed, off') : 'not installed'}.`));
      if (f.connected) box.appendChild(node('p', f.connected));
      if (f.problem) box.appendChild(node('p', f.problem));
      if (f.newerOffered) box.appendChild(node('p', 'The Marketplace now offers a different version. It is not applied until you choose Update.'));
      if (f.fields) {
        const d = node('details'); d.appendChild(node('summary', `${f.fields.length} fields, ${f.rules.length} alert rules`));
        const fl = node('ul'); for (const x of f.fields) fl.appendChild(node('li', x.text + (x.unit ? ` (${x.unit})` : ''))); d.appendChild(fl);
        const rl = node('ul'); for (const x of f.rules) rl.appendChild(node('li', x)); d.appendChild(rl);
        for (const name of f.files) { const a = node('a', `Download ${name}`); a.href = `/api/market/forms/file?id=${encodeURIComponent(f.id)}&name=${encodeURIComponent(name)}`; a.style.marginRight = '12px'; d.appendChild(a); }
        box.appendChild(d);
      }
      const p = node('p');
      if (!f.installed) { if (!f.problem) p.appendChild(button('Install', () => call('install', f.id))); }
      else {
        if (f.newerOffered) p.appendChild(button('Update', () => call('install', f.id)));
        p.appendChild(button(f.on ? 'Off' : 'On', () => call(f.on ? 'off' : 'on', f.id)));
        const rm = button('Remove', () => { if (rm.textContent === 'Remove') rm.textContent = 'Yes, remove'; else call('remove', f.id); });
        p.appendChild(rm);
      }
      box.appendChild(p);
      list.appendChild(box);
    }
  }

  const section = node('div');
  section.id = 'mkForms';
  section.appendChild(node('h3', 'Forms from VCEI'));
  section.appendChild(node('p', 'Installing a form also installs the analytics connected to it for this app.'));
  const bar = node('p'); bar.appendChild(button('Show forms', () => call())); bar.appendChild(msg);
  section.appendChild(bar); section.appendChild(list);
  card.appendChild(section);
});
})();
