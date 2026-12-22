export function isLegacyShareSchemaError(error: { code?: string; message?: string } | null) {
  return !!error && ['42703', 'PGRST204'].includes(error.code ?? '') &&
    /\b(selected_children|password_protected)\b/i.test(error.message ?? '')
}

export async function readCompatibleShare<M extends { error: { code?: string; message?: string } | null }, L>(
  modern: () => PromiseLike<M>, legacy: () => PromiseLike<L>,
) {
  const result = await modern()
  return isLegacyShareSchemaError(result.error) ? { legacy: true, result: await legacy() } : { legacy: false, result }
}
