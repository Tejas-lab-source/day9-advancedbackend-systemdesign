// Every line starts with the same tag, so the story is easy to follow (and to grep).
export function log(message: string): void {
  if (process.env.LOG_SILENT === '1') return; // keeps the test output readable
  const time = new Date().toISOString().slice(11, 23);
  console.log(`[WEBHOOKS] ${time} PROVIDER ${message}`);
}
