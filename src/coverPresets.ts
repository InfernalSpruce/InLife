export const coverPresets = {
  dusk: 'Сумерки', mist: 'Туман', forest: 'Хвоя', clay: 'Глина', tide: 'Прилив', paper: 'Бумага',
  alpine: 'Горный хребет', reef: 'Риф', cosmos: 'Туманность', autumn: 'Осенний лес',
  linen: 'Лён', snow: 'Снег', cove: 'Бухта', graphite: 'Графит',
} as const

export function isCoverPreset(value: string) {
  return value.startsWith('preset:') && Object.hasOwn(coverPresets, value.slice(7))
}
