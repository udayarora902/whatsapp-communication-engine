import { api, check, get, post, request } from '../lib/http.mjs';
import { step } from '../lib/report.mjs';

// Marketing puts a click to chat link on Instagram, prints its QR code and embeds the chat
// widget on the shop.
export async function growth(state) {
  await step('create an entry link and /w/:slug redirects to wa.me', async () => {
    const link = await post(api('/growth/links'), {
      name: 'Instagram bio',
      channelId: state.channelId,
      prefilledText: 'Hi, I saw your spring sale on Instagram',
      tagNames: ['instagram'],
      utm: { source: 'instagram', medium: 'social' },
    }, state.owner, 201);
    check(link.slug, 'entry link has no slug', link);
    state.entryLink = link;
    const res = await request('GET', `/w/${link.slug}`);
    check(res.status === 302 || res.status === 301, `redirect returned ${res.status}`, res);
    const location = res.headers.location ?? '';
    check(location.startsWith('https://wa.me/15550104242?text='), `redirected to ${location}`, res);
    check(decodeURIComponent(location).includes('I saw your spring sale'), 'prefilled text is missing', res);
  });

  await step('fetch the QR code SVG of the entry link', async () => {
    const res = await request('GET', api(`/growth/links/${state.entryLink.id}/qr.svg`), { as: state.owner, expect: 200 });
    check(res.headers['content-type']?.startsWith('image/svg+xml'), `content type ${res.headers['content-type']}`, res);
    check(/^<\?xml|^<svg/.test(res.text.trim()) && res.text.includes('</svg>'), 'response is not an SVG document', res);
  });

  await step('create a website widget and fetch /widget/v1.js with its key', async () => {
    const widget = await post(api('/growth/widgets'), {
      name: 'Shop chat button',
      channelId: state.channelId,
      allowedOrigins: ['https://shop.example.com'],
      settings: { greetingText: 'Questions about your order?', ctaLabel: 'Chat with us' },
    }, state.owner, 201);
    check(widget.publicKey, 'widget has no public key', widget);
    const res = await request('GET', `/widget/v1.js?key=${encodeURIComponent(widget.publicKey)}`, { expect: 200 });
    check(res.headers['content-type']?.startsWith('application/javascript'), `content type ${res.headers['content-type']}`, res);
    check(res.text.includes(widget.publicKey) || res.text.includes('Chat with us'), 'script does not carry the widget config', res);
    const missing = await request('GET', '/widget/v1.js?key=wgt_does_not_exist');
    check(missing.status === 404 || (missing.status === 200 && !missing.text.includes('Chat with us')), `unknown key returned ${missing.status}`, missing);
  });

  await step('the widget config is served to the allowed origin only', async () => {
    const widgets = await get(api('/growth/widgets'), state.owner);
    const widget = (widgets.items ?? widgets)[0];
    const path = api(`/growth/widgets/public/${widget.publicKey}/config`);
    const allowed = await request('GET', path, { headers: { origin: 'https://shop.example.com' }, expect: 200 });
    check(allowed.text.includes('Chat with us'), 'public config misses the widget settings', allowed);
    const foreign = await request('GET', path, { headers: { origin: 'https://evil.example.net' } });
    check(foreign.status === 403, `foreign origin got ${foreign.status}`, foreign);
  });
}
