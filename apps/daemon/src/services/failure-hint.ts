/** Append a classifier hint unless the message already carries guidance. */
export function withFailureHint(message: string, hint: string | undefined): string {
  if (!hint || message.includes(hint)) return message;
  return `${message}\n${hint}`;
}
