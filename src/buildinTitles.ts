// A possible copy prefix is ambiguous; only propose it for explicit review, never on import.
export function suggestBuildinCopyTitle(value: string) {
  const match = /^(?:\s*副本[\s_:\-–—]*)+(.+)$/su.exec(value)
  return match && /[\p{Script=Latin}\p{Script=Cyrillic}]/u.test(match[1]) && !/\p{Script=Han}/u.test(match[1]) ? match[1] : value
}
