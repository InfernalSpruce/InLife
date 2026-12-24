import { formattedNumber } from './fieldValues'
import { dateCellText, isChoice, optionColor, type Cell, type Field, type Row } from './model'

export function ViewProperties({ row, fields, value, names }: {
  row: Row; fields: Field[]; value: (row: Row, field: Field) => Cell | undefined; names?: boolean
}) {
  const values = fields.flatMap(field => {
    const cell = value(row, field)
    if (cell === undefined || cell === '' || Array.isArray(cell) && !cell.length) return []
    const text = field.kind === 'date' ? dateCellText(cell, field.showTime, field.dateFormat)
      : typeof cell === 'boolean' ? cell ? 'Да' : 'Нет' : typeof cell === 'number' ? formattedNumber(cell, field)
        : Array.isArray(cell) ? cell.join(', ') : cell
    return [<div key={field.id} title={field.name + ': ' + text}>
      {names && <dt>{field.name}</dt>}
      <dd>{isChoice(field.kind) ? (Array.isArray(cell) ? cell : [String(cell)]).map(option =>
        <span key={option} className="option-chip" data-color={optionColor(field, option)}>{option}</span>) : text}</dd>
    </div>]
  })
  return values.length ? <dl className="view-card-properties" data-property-names={!!names}>{values}</dl> : null
}
