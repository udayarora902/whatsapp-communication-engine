'use client';

import { useQuery } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/states';
import { ApiError, apiFetch } from '@/lib/api/client';
import { useCreateChannel, type SignupConfig } from '../api';
import { FormError } from '../shared';

interface FbLoginResponse {
  authResponse?: { code?: string } | null;
  status?: string;
}

interface FacebookSdk {
  init(opts: { appId: string; autoLogAppEvents: boolean; xfbml: boolean; version: string }): void;
  login(cb: (res: FbLoginResponse) => void, opts: Record<string, unknown>): void;
}

declare global {
  interface Window {
    FB?: FacebookSdk;
    fbAsyncInit?: () => void;
  }
}

const SDK_SRC = 'https://connect.facebook.net/en_US/sdk.js';

// The SDK is injected only while this component is mounted, so no other page loads Facebook code.
function useFacebookSdk(config: SignupConfig | undefined): 'idle' | 'loading' | 'ready' | 'failed' {
  const [state, setState] = useState<'idle' | 'loading' | 'ready' | 'failed'>('idle');
  useEffect(() => {
    if (!config?.appId) return;
    const init = () => {
      window.FB?.init({ appId: config.appId as string, autoLogAppEvents: true, xfbml: false, version: config.graphApiVersion });
      setState('ready');
    };
    if (window.FB) {
      queueMicrotask(init);
      return;
    }
    window.fbAsyncInit = init;
    const script = document.createElement('script');
    script.src = SDK_SRC;
    script.async = true;
    script.crossOrigin = 'anonymous';
    script.onerror = () => setState('failed');
    document.body.appendChild(script);
    return () => {
      script.remove();
      window.fbAsyncInit = undefined;
    };
  }, [config?.appId, config?.graphApiVersion]);
  return config?.appId && state === 'idle' ? 'loading' : state;
}

export function EmbeddedSignup() {
  const router = useRouter();
  const config = useQuery({
    queryKey: ['channels', 'embedded-signup-config'],
    queryFn: () => apiFetch<SignupConfig>('/channels/meta-cloud/embedded-signup/config'),
    staleTime: Infinity,
  });
  const sdk = useFacebookSdk(config.data);
  const session = useRef<{ wabaId?: string; phoneNumberId?: string }>({});
  const [code, setCode] = useState<string | null>(null);
  const [pin, setPin] = useState('');
  const [pinError, setPinError] = useState<string | null>(null);
  const complete = useCreateChannel<Record<string, string | undefined>>('/meta-cloud/embedded-signup');

  // Meta posts the chosen WABA and phone number to the opener window while the dialog runs.
  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (!/^https:\/\/([a-z0-9-]+\.)?facebook\.com$/.test(event.origin)) return;
      try {
        const data = typeof event.data === 'string' ? JSON.parse(event.data) : event.data;
        if (data?.type === 'WA_EMBEDDED_SIGNUP' && data.data) {
          session.current = { wabaId: data.data.waba_id, phoneNumberId: data.data.phone_number_id };
        }
      } catch {
        // Other Facebook frames post non JSON messages; they are not ours.
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, []);

  const needsPin = complete.error instanceof ApiError && ['TWO_STEP_PIN_REQUIRED', 'TWO_STEP_PIN_INVALID'].includes(complete.error.code);

  const submit = (authCode: string, withPin?: string) => {
    complete.mutate(
      { code: authCode, ...session.current, pin: withPin },
      { onSuccess: (channel) => router.push(`/settings/channels/${channel.id}`) },
    );
  };

  const launch = () => {
    window.FB?.login(
      (res) => {
        const authCode = res.authResponse?.code;
        if (!authCode) return;
        setCode(authCode);
        submit(authCode);
      },
      {
        config_id: config.data?.configId,
        response_type: 'code',
        override_default_response_type: true,
        extras: { setup: {}, featureType: '', sessionInfoVersion: '3' },
      },
    );
  };

  if (config.isPending) return <Skeleton className="h-24 w-full" />;
  if (config.isError) return <FormError error={config.error} />;
  if (!config.data.appId || !config.data.configId) {
    return (
      <p className="text-sm text-ink-soft">
        Embedded Signup is not configured on this server (Meta app id and signup configuration id are missing). Use the manual form below with a system user token.
      </p>
    );
  }

  return (
    <div className="grid gap-3">
      <p className="max-w-[65ch] text-sm text-ink-soft">
        Sign in with Facebook, choose or create a WhatsApp Business account and verify your number. WhatsApp Communication Engine registers the number and subscribes it to webhooks for you.
      </p>
      <div>
        <Button variant="primary" onClick={launch} disabled={sdk !== 'ready'} loading={complete.isPending || sdk === 'loading'}>
          Continue with Facebook
        </Button>
      </div>
      {sdk === 'failed' ? <p role="alert" className="text-sm text-critical">The Facebook SDK did not load. Check that connect.facebook.net is not blocked, then reload.</p> : null}
      {needsPin && code ? (
        <form
          className="grid max-w-xs gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (!/^\d{6}$/.test(pin)) return setPinError('Enter the six digit PIN');
            setPinError(null);
            submit(code, pin);
          }}
        >
          <Field label="Two step verification PIN" hint="This number already has a PIN. Enter it to finish within ten minutes." error={pinError ?? (complete.error instanceof ApiError && complete.error.code === 'TWO_STEP_PIN_INVALID' ? 'That PIN is incorrect' : undefined)}>
            <Input inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))} />
          </Field>
          <div>
            <Button type="submit" variant="primary" loading={complete.isPending}>Finish connecting</Button>
          </div>
        </form>
      ) : complete.isError ? (
        <FormError error={complete.error} />
      ) : null}
    </div>
  );
}
