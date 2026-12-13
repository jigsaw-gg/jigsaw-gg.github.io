export function withClientId(url: string, clientId: string): string {
  const parsed = new URL(url)
  parsed.searchParams.set('client_id', clientId)
  return parsed.toString()
}
