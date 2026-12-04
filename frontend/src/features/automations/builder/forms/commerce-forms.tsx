'use client';

import { ListInput, NumberInput, SelectInput, TextInput, type FormProps } from './fields';

function OrderTarget({ config, set, errors }: FormProps) {
  return (
    <>
      <TextInput label="Store id" value={config.integrationId} onChange={(v) => set({ integrationId: v })} error={errors.integrationId} hint="Optional. Defaults to the order's store, then your only connected store." />
      <TextInput label="Order id" value={config.orderId} onChange={(v) => set({ orderId: v })} error={errors.orderId} hint="Optional. Defaults to the order that started the flow." />
    </>
  );
}

export function ShopifyTagForm(props: FormProps) {
  const { config, set, errors } = props;
  return (
    <div className="grid gap-3">
      <ListInput label="Tags" value={config.tags} onChange={(v) => set({ tags: v })} error={errors.tags} hint="One per line, up to 10, no commas." />
      <OrderTarget {...props} />
    </div>
  );
}

export function ShopifyCancelForm(props: FormProps) {
  const { config, set, errors } = props;
  return (
    <div className="grid gap-3">
      <SelectInput
        label="Reason"
        value={config.reason}
        onChange={(v) => set({ reason: v })}
        error={errors.reason}
        placeholder="Not given"
        options={['customer', 'inventory', 'fraud', 'declined', 'other'].map((r) => ({ value: r, label: r }))}
      />
      <ListInput label="Tags to add" value={config.tags} onChange={(v) => set({ tags: v })} error={errors.tags} hint="Optional, one per line." />
      <OrderTarget {...props} />
    </div>
  );
}

export function ShopifyNoteForm(props: FormProps) {
  const { config, set, errors } = props;
  return (
    <div className="grid gap-3">
      <TextInput label="Note" multiline value={config.note} onChange={(v) => set({ note: v })} error={errors.note} />
      <OrderTarget {...props} />
    </div>
  );
}

export function ShopifyDiscountForm({ config, set, errors }: FormProps) {
  const kind = config.fixedAmount !== undefined ? 'fixed' : 'percent';
  return (
    <div className="grid gap-3">
      <TextInput label="Title" value={config.title} onChange={(v) => set({ title: v })} error={errors.title} />
      <SelectInput
        label="Discount"
        value={kind}
        onChange={(v) => set(v === 'fixed' ? { fixedAmount: 100, percentage: undefined } : { percentage: 10, fixedAmount: undefined })}
        options={[
          { value: 'percent', label: 'Percentage off' },
          { value: 'fixed', label: 'Fixed amount off' },
        ]}
      />
      {kind === 'percent' ? (
        <NumberInput label="Percentage" value={config.percentage} onChange={(v) => set({ percentage: v })} error={errors.percentage} />
      ) : (
        <NumberInput label="Amount" value={config.fixedAmount} onChange={(v) => set({ fixedAmount: v })} error={errors.fixedAmount} />
      )}
      <NumberInput label="Expires after (hours)" value={config.expiresInHours} onChange={(v) => set({ expiresInHours: v })} error={errors.expiresInHours} />
      <TextInput label="Code prefix" value={config.prefix} onChange={(v) => set({ prefix: v })} error={errors.prefix} placeholder="WA" />
      <TextInput label="Save code as" value={config.saveAs} onChange={(v) => set({ saveAs: v })} error={errors.saveAs} hint="Later messages read it as context.<name>.code." />
      <TextInput label="Store id" value={config.integrationId} onChange={(v) => set({ integrationId: v })} error={errors.integrationId} hint="Optional. Defaults to your only connected store." />
    </div>
  );
}

export function RazorpayForm(props: FormProps) {
  const { config, set, errors } = props;
  return (
    <div className="grid gap-3">
      <TextInput label="Amount" value={config.amount} onChange={(v) => set({ amount: v })} error={errors.amount} hint="Optional template. Defaults to the order total." />
      <TextInput label="Currency" value={config.currency} onChange={(v) => set({ currency: v })} error={errors.currency} placeholder="INR" />
      <NumberInput label="Prepaid discount (%)" value={config.discountPercent} onChange={(v) => set({ discountPercent: v })} error={errors.discountPercent} hint="0 to 90. Rewards switching from cash on delivery." />
      <TextInput label="Description" value={config.description} onChange={(v) => set({ description: v })} error={errors.description} />
      <NumberInput label="Expires after (hours)" value={config.expiresInHours} onChange={(v) => set({ expiresInHours: v })} error={errors.expiresInHours} />
      <TextInput label="Callback URL" value={config.callbackUrl} onChange={(v) => set({ callbackUrl: v })} error={errors.callbackUrl} placeholder="https://" />
      <TextInput label="Save link as" value={config.saveAs} onChange={(v) => set({ saveAs: v })} error={errors.saveAs} hint="Later messages read it as context.<name>.shortUrl." />
      <OrderTarget {...props} />
    </div>
  );
}
