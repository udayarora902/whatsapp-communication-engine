'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import type { WidgetSettings } from './api';

// The live preview loads the real embed script into a srcdoc iframe. The iframe inherits this
// app's Content Security Policy, so when the API origin is not an allowed script source the load
// fails; the preview then falls back to a static rendering of the same settings.
function liveDoc(scriptUrl: string): string {
  const url = JSON.stringify(scriptUrl).replace(/</g, '\\u003c');
  return `<!doctype html><html><head><meta charset="utf-8"></head><body style="margin:0;min-height:100vh;background:#eef0f2;font-family:sans-serif">
<script>(function(){var s=document.createElement('script');s.src=${url};s.async=true;
s.onload=function(){parent.postMessage({widgetPreview:'loaded'},'*')};
s.onerror=function(){parent.postMessage({widgetPreview:'blocked'},'*')};document.body.appendChild(s)})();</script></body></html>`;
}

function StaticPreview({ settings }: { settings: WidgetSettings }) {
  const side = settings.position === 'left' ? 'left-3 items-start' : 'right-3 items-end';
  return (
    <div className="relative h-full min-h-64 overflow-hidden bg-paper-sunk" aria-label="Static widget preview">
      <div className="grid gap-2 p-4" aria-hidden>
        <div className="h-3 w-1/2 bg-rule" />
        <div className="h-2 w-3/4 bg-rule" />
        <div className="h-2 w-2/3 bg-rule" />
      </div>
      <div className={`absolute bottom-3 flex flex-col gap-2 ${side}`}>
        {settings.greetingText ? <p className="max-w-56 rounded-panel border border-rule bg-sheet px-3 py-2 text-sm shadow-pop">{settings.greetingText}</p> : null}
        <span className="inline-flex h-10 items-center rounded-full px-4 text-sm font-semibold text-white shadow-pop" style={{ backgroundColor: settings.brandColor }}>
          {settings.ctaLabel}
        </span>
      </div>
    </div>
  );
}

export function WidgetPreview({ scriptUrl, settings }: { scriptUrl: string | null; settings: WidgetSettings }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [mode, setMode] = useState<'trying' | 'live' | 'static'>(scriptUrl ? 'trying' : 'static');
  const doc = useMemo(() => (scriptUrl ? liveDoc(scriptUrl) : ''), [scriptUrl]);

  useEffect(() => {
    if (!scriptUrl) return;
    const onMessage = (e: MessageEvent) => {
      if (e.source !== frame.current?.contentWindow) return;
      const state = (e.data as { widgetPreview?: string } | null)?.widgetPreview;
      if (state === 'loaded') setMode('live');
      if (state === 'blocked') setMode('static');
    };
    window.addEventListener('message', onMessage);
    const timer = window.setTimeout(() => setMode((m) => (m === 'trying' ? 'static' : m)), 5_000);
    return () => {
      window.removeEventListener('message', onMessage);
      window.clearTimeout(timer);
    };
  }, [scriptUrl]);

  return (
    <figure className="grid gap-1">
      <figcaption className="label-caps">{mode === 'live' ? 'Live preview' : 'Preview'}</figcaption>
      <div className="relative h-72 border border-rule">
        {mode !== 'static' && scriptUrl ? (
          <iframe ref={frame} title="Widget live preview" srcDoc={doc} className={`size-full ${mode === 'trying' ? 'invisible' : ''}`} />
        ) : null}
        {mode !== 'live' ? <div className="absolute inset-0"><StaticPreview settings={settings} /></div> : null}
      </div>
      {mode === 'static' && scriptUrl ? (
        <figcaption className="text-2xs text-ink-muted">Static rendering of these settings. The live script cannot load inside the app because of its content security policy; it runs normally on your site.</figcaption>
      ) : null}
    </figure>
  );
}
