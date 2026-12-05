import { isChoice, optionColor, type Field } from './model'

export function GroupLabel({ field, group }: { field: Field; group: { key: string; label: string } }) {
  return isChoice(field.kind) && group.key
    ? <span className="option-chip" data-color={optionColor(field, group.key)}>{group.label}</span>
    : <span>{group.label}</span>
}
