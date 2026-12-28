/**
 * Where people reach the maker of Screen Snap. The Microsoft Store asks for a way to report what an AI answered (policy 11.16). As long as this is empty, nothing in
 * the app offers it.
 */
export const SUPPORT_EMAIL = ''

/** Opens a new message in the mail program. It says which version it is about and nothing else; what the person asked or was answered is not put in. */
export function reportMail(version: string, to = SUPPORT_EMAIL): string {
  if (!/^[^\s@?&]+@[^\s@?&]+\.[^\s@?&]+$/.test(to)) return ''
  const body = `What did you ask, and what was wrong with the answer?\n\n\n\nScreen Snap ${version}`
  return `mailto:${to}?subject=${encodeURIComponent('Screen Snap: an answer of Ask AI')}&body=${encodeURIComponent(body)}`
}
