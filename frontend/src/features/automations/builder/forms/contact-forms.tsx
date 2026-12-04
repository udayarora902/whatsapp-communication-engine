'use client';

import { KeyValueInput, SelectInput, TextInput, type FormProps } from './fields';

export function TagForm({ config, set, errors }: FormProps) {
  return <TextInput label="Tag" value={config.tag} onChange={(v) => set({ tag: v })} error={errors.tag} hint="At most 64 characters." />;
}

export function UpdateContactForm({ config, set, errors }: FormProps) {
  return (
    <div className="grid gap-3">
      <KeyValueInput
        label="Attributes"
        value={config.attributes}
        onChange={(v) => set({ attributes: v })}
        error={errors.attributes}
        hint="Values may use templates such as {{event.payload.city}}."
      />
      <SelectInput
        label="Opt in status"
        value={config.optInStatus}
        onChange={(v) => set({ optInStatus: v })}
        placeholder="Leave unchanged"
        error={errors.optInStatus}
        options={[
          { value: 'OPTED_IN', label: 'Opted in' },
          { value: 'OPTED_OUT', label: 'Opted out' },
          { value: 'UNKNOWN', label: 'Unknown' },
        ]}
      />
    </div>
  );
}

export function AssignForm({ config, set, errors }: FormProps) {
  return (
    <div className="grid gap-3">
      <TextInput label="Team id" value={config.teamId} onChange={(v) => set({ teamId: v })} error={errors.teamId} hint="From Settings, Teams. Use a team, a member or both." />
      <TextInput label="Member id" value={config.assigneeId} onChange={(v) => set({ assigneeId: v })} error={errors.assigneeId} />
    </div>
  );
}
