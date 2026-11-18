import { HEX_COLOR_PATTERN, PublicWidgetConfig } from './widget-settings';

// JSON is valid JavaScript, but a string containing </script or the line separators U+2028 and
// U+2029 could break out of the literal in older engines or an inline script tag, so they are
// escaped as unicode sequences.
export function safeJsonForScript(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

const ICON_PATH =
  'M16 3C8.8 3 3 8.6 3 15.5c0 2.5.8 4.8 2.1 6.8L3.6 29l6.9-1.8c1.7.9 3.6 1.4 5.5 1.4 ' +
  '7.2 0 13-5.6 13-12.5S23.2 3 16 3z';

// Kept as a plain template so it ships without a build step. All user text is assigned through
// textContent, never innerHTML, and only the escaped configuration literal is interpolated.
const TEMPLATE = `(function () {
  'use strict';
  if (window.__qrWaWidget) { return; }
  window.__qrWaWidget = true;
  var c = __CONFIG__;
  var mobile = /Mobi|Android|iPhone|iPad/i.test(navigator.userAgent);
  if ((mobile && !c.showOnMobile) || (!mobile && !c.showOnDesktop)) { return; }
  var side = c.position === 'left' ? 'left' : 'right';
  function el(tag, css, text) {
    var e = document.createElement(tag);
    if (css) { e.style.cssText = css; }
    if (text) { e.textContent = text; }
    return e;
  }
  function openChat() { window.open(c.waUrl, '_blank', 'noopener'); }
  function input(name, type, label, required) {
    var i = el('input', 'display:block;width:100%;box-sizing:border-box;margin:6px 0;padding:8px;border:1px solid #ccc;border-radius:6px;font:inherit;');
    i.name = name; i.type = type; i.placeholder = label; i.required = !!required;
    return i;
  }
  function buildForm(pop) {
    var form = el('form', '');
    var fields = [input('phone', 'tel', 'WhatsApp number', true)];
    if (c.optInForm.fields.indexOf('name') >= 0) { fields.push(input('name', 'text', 'Name', false)); }
    if (c.optInForm.fields.indexOf('email') >= 0) { fields.push(input('email', 'email', 'Email', false)); }
    fields.forEach(function (f) { form.appendChild(f); });
    var label = el('label', 'display:flex;gap:6px;font-size:12px;margin:6px 0;');
    var box = el('input', ''); box.type = 'checkbox'; box.required = true;
    label.appendChild(box); label.appendChild(el('span', '', c.optInForm.consentText));
    form.appendChild(label);
    var status = el('div', 'font-size:12px;color:#b00020;min-height:14px;');
    form.appendChild(status);
    form.appendChild(el('button', 'width:100%;padding:10px;border:0;border-radius:6px;color:#fff;cursor:pointer;background:' + c.brandColor, c.ctaLabel));
    form.addEventListener('submit', function (ev) {
      ev.preventDefault();
      var body = new URLSearchParams();
      fields.forEach(function (f) { if (f.value) { body.append(f.name, f.value); } });
      body.append('consent', 'true');
      fetch(c.optInUrl, { method: 'POST', body: body, credentials: 'omit' }).then(function (r) {
        if (!r.ok) { throw new Error('rejected'); }
        status.textContent = '';
        pop.style.display = 'none';
        openChat();
      }).catch(function () { status.textContent = 'Please check your number and try again.'; });
    });
    return form;
  }
  function mount() {
    var root = el('div', 'position:fixed;bottom:20px;' + side + ':20px;z-index:2147483000;font-family:system-ui,sans-serif;');
    var pop = el('div', 'display:none;position:absolute;bottom:72px;' + side + ':0;width:280px;background:#fff;color:#111;border-radius:12px;box-shadow:0 8px 24px rgba(0,0,0,.2);padding:16px;');
    var close = el('button', 'float:right;border:0;background:none;font-size:18px;cursor:pointer;', 'x');
    close.setAttribute('aria-label', 'Close');
    close.addEventListener('click', function () { pop.style.display = 'none'; });
    pop.appendChild(close);
    if (c.greetingText) { pop.appendChild(el('p', 'margin:0 0 10px;font-size:14px;', c.greetingText)); }
    if (c.optInForm.enabled && c.optInUrl) {
      pop.appendChild(buildForm(pop));
    } else {
      var cta = el('button', 'width:100%;padding:10px;border:0;border-radius:6px;color:#fff;cursor:pointer;background:' + c.brandColor, c.ctaLabel);
      cta.addEventListener('click', openChat);
      pop.appendChild(cta);
    }
    var btn = el('button', 'width:56px;height:56px;border-radius:50%;border:0;cursor:pointer;box-shadow:0 4px 12px rgba(0,0,0,.25);background:' + c.brandColor);
    btn.setAttribute('aria-label', c.ctaLabel);
    var svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 32 32'); svg.setAttribute('width', '28'); svg.setAttribute('height', '28');
    var path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', '__ICON__'); path.setAttribute('fill', '#fff');
    svg.appendChild(path); btn.appendChild(svg);
    btn.addEventListener('click', function () {
      if (!c.greetingText && !c.optInForm.enabled) { openChat(); return; }
      pop.style.display = pop.style.display === 'none' ? 'block' : 'none';
    });
    root.appendChild(pop); root.appendChild(btn);
    document.body.appendChild(root);
  }
  function start() { setTimeout(mount, c.delaySeconds * 1000); }
  if (document.readyState === 'loading') { document.addEventListener('DOMContentLoaded', start); } else { start(); }
})();
`;

export function buildWidgetScript(config: PublicWidgetConfig): string {
  // The color is concatenated into inline styles, so anything but a hex value is replaced.
  const safe: PublicWidgetConfig = {
    ...config,
    brandColor: HEX_COLOR_PATTERN.test(config.brandColor) ? config.brandColor : '#25D366',
  };
  return TEMPLATE.replace('__ICON__', ICON_PATH).replace('__CONFIG__', () =>
    safeJsonForScript(safe),
  );
}
