import { GroupLabel } from './GroupLabel'
import { SettingsSelect } from './SettingsSelect'
import { Eye, EyeOff } from 'lucide-react'
import { boardGroups } from './boardGroups'
import type { BoardGrouping, Field, Row } from './model'

export function BoardGroupSettings({ fields, field, rows, value, secondary, clearable, collapseGroups, change }: {
  fields: Field[]
  field?: Field
  rows: Row[]
  value?: BoardGrouping
  secondary?: boolean
  clearable?: boolean
  collapseGroups?: (keys: string[]) => void
  change: (value: BoardGrouping) => void
}) {
  const update = (patch: BoardGrouping) => change({ ...value, ...patch })
  const groups = field ? boardGroups(rows, field, value) : []
  const hidden = value?.hiddenKeys ?? []
  return <div className="board-group-settings">
    <label className="settings-line">Поле<SettingsSelect aria-label="Поле группировки" value={field?.id ?? ''} onChange={event => change({
      fieldId: event.target.value || undefined,
    })}>
      {(secondary || clearable) && <option value="">{secondary ? "Без подгрупп" : "Без группировки"}</option>}
      {fields.map(item => <option value={item.id} key={item.id}>{item.name}</option>)}
    </SettingsSelect></label>
    {field && <>
      {field.kind === 'date' && <label className="settings-line">Группировать даты<SettingsSelect label="Группировать даты" value={value?.dateMode ?? 'relative'}
        onChange={event => update({ dateMode: event.target.value === 'exact' ? 'exact' : 'relative', hiddenKeys: [], collapsedKeys: [] })}>
        <option value="relative">Относительные даты</option><option value="exact">Календарные даты</option>
      </SettingsSelect></label>}
      <label className="settings-line">Порядок<SettingsSelect label="Порядок" value={value?.order ?? ''} onChange={event => update({
        order: event.target.value === 'asc' ? 'asc' : event.target.value === 'desc' ? 'desc' : undefined,
      })}><option value="">По умолчанию</option><option value="asc">По возрастанию</option><option value="desc">По убыванию</option></SettingsSelect></label>
      <label className="settings-line">Скрывать пустые<input type="checkbox" role="switch" checked={!!value?.hideEmpty} onChange={event => update({ hideEmpty: event.target.checked })} /></label>
      {collapseGroups && <div className="settings-group-toolbar">
        <button type="button" className="button ghost small" onClick={() => collapseGroups(groups.map(group => group.key))}>Свернуть все группы</button>
        <button type="button" className="button ghost small" disabled={!value?.collapsedKeys?.length} onClick={() => collapseGroups([])}>Развернуть все</button>
      </div>}
      <div className="settings-group-toolbar"><strong>Видимость групп</strong><button type="button" className="button ghost small" onClick={() => update({
        hiddenKeys: hidden.length ? [] : groups.map(group => group.key),
      })}>{hidden.length ? 'Показать все' : 'Скрыть все'}</button></div>
      <div className="group-visibility">
        {groups.map(group => {
          const visible = !hidden.includes(group.key)
          return <button type="button" className="settings-visibility-row" key={group.key} aria-pressed={visible}
            aria-label={(visible ? 'Скрыть ' : 'Показать ') + group.label}
            onClick={() => update({ hiddenKeys: visible ? [...hidden, group.key] : hidden.filter(key => key !== group.key) })}>
            <GroupLabel field={field} group={group}/><small>{group.rows.length}</small>{visible ? <Eye size={16} /> : <EyeOff size={16} />}
          </button>
        })}
      </div>
    </>}
  </div>
}
