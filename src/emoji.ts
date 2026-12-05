const segmenter = new Intl.Segmenter()
const emojiSequence = /^(?:(?:\p{Extended_Pictographic}|\p{Regional_Indicator}|\d|[#*])[\p{Extended_Pictographic}\p{Emoji_Component}\p{Regional_Indicator}\uFE0F\u200D]*)$/u

export function standaloneEmoji(value: string | undefined) {
  const emoji = value?.trim()
  if (!emoji || emoji.length > 32 || !emojiSequence.test(emoji) ||
      !/[\p{Extended_Pictographic}\p{Regional_Indicator}\u20e3]/u.test(emoji)) return undefined
  const parts = segmenter.segment(emoji)[Symbol.iterator]()
  parts.next()
  return parts.next().done ? emoji : undefined
}
