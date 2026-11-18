import { buildWidgetScript, safeJsonForScript } from './widget-script';
import { DEFAULT_WIDGET_SETTINGS, resolveWidgetSettings, toPublicConfig } from './widget-settings';

function configWith(greetingText: string) {
  const settings = resolveWidgetSettings({}, { greetingText });
  return toPublicConfig(settings, 'https://wa.me/15551234567?text=hi', 'https://api.test/opt-in');
}

describe('safeJsonForScript', () => {
  it('escapes script terminators, ampersands and line separators', () => {
    const out = safeJsonForScript({
      a: '</script><script>alert(1)</script>',
      b: 'x\u2028y\u2029z&',
    });
    expect(out).not.toContain('</script');
    expect(out).not.toContain('<');
    expect(out).not.toContain('\u2028');
    expect(out).not.toContain('\u2029');
    expect(out).toContain('\\u003c/script\\u003e');
    expect(JSON.parse(out)).toEqual({
      a: '</script><script>alert(1)</script>',
      b: 'x\u2028y\u2029z&',
    });
  });
});

describe('buildWidgetScript', () => {
  it('produces syntactically valid JavaScript with hostile text', () => {
    const script = buildWidgetScript(configWith('</script><img src=x onerror=alert(1)>\u2028$&'));
    expect(script).not.toMatch(/<\/script/i);
    expect(script).not.toContain('\u2028');
    expect(() => new Function(script)).not.toThrow();
    expect(script.split('\n').length).toBeLessThan(150);
  });

  it('embeds the configuration without tenant identifiers', () => {
    const script = buildWidgetScript(configWith('Hello'));
    expect(script).toContain('"greetingText":"Hello"');
    expect(script).toContain('"waUrl":"https://wa.me/15551234567?text=hi"');
    expect(script).not.toContain('organizationId');
    expect(script).not.toContain('tagNames');
  });

  it('replaces a non hex brand color before it reaches inline styles', () => {
    const config = configWith('Hi');
    const script = buildWidgetScript({ ...config, brandColor: 'red;background:url(x)' });
    expect(script).toContain('"brandColor":"#25D366"');
  });
});

describe('resolveWidgetSettings', () => {
  it('falls back to defaults for invalid stored values', () => {
    const settings = resolveWidgetSettings({
      position: 'top',
      brandColor: 'blue',
      delaySeconds: 9999,
      optInForm: { enabled: true, fields: ['name', 'ssn'] },
    });
    expect(settings.position).toBe('right');
    expect(settings.brandColor).toBe(DEFAULT_WIDGET_SETTINGS.brandColor);
    expect(settings.delaySeconds).toBe(120);
    expect(settings.optInForm.fields).toEqual(['name']);
    expect(settings.optInForm.consentText).toBe(DEFAULT_WIDGET_SETTINGS.optInForm.consentText);
  });

  it('merges a patch over stored settings including the nested form', () => {
    const stored = resolveWidgetSettings({}, { optInForm: { enabled: true, consentText: 'Yes' } });
    const next = resolveWidgetSettings(stored, { optInForm: { fields: ['email'] } });
    expect(next.optInForm).toEqual({ enabled: true, fields: ['email'], consentText: 'Yes' });
  });

  it('only exposes the opt-in URL when the form is enabled', () => {
    const off = toPublicConfig(resolveWidgetSettings({}), 'w', 'o');
    expect(off.optInUrl).toBeNull();
  });
});
